import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { createAccount, newTestUser, seedJobs, signInViaApi } from "./support";

// Next keeps previously visited routes mounted but hidden (Cache Components), so assertions about
// what the user sees only consider visible elements.

async function addJob(page: Page, title: string) {
  await page.goto("/jobs/new");
  await page.getByLabel("Job title").fill(title);
  await page.getByLabel("Company").fill("Tracking Co");
  await page.getByLabel("Job description").fill("A job to track.");
  await page.getByRole("button", { name: "Save job" }).click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}\?saved=1$/);
  return new URL(page.url()).pathname;
}

const notesSection = (page: Page) => page.getByRole("region", { name: "Notes" });

test.describe("application tracking", () => {
  test("keeps notes, dates and a status history on a job", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await addJob(page, "Tracked engineer");
    await expect(page.getByText("No notes yet.")).toBeVisible();
    await expect(page.getByText("No status changes recorded yet.")).toBeVisible();

    // A note: added, shown as plain text, then deleted.
    await page.getByLabel("Add a note").fill("Spoke to Sam <b>not bold</b>\nsecond line");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Note added.")).toBeVisible();
    await expect(notesSection(page).getByText("Spoke to Sam <b>not bold</b>")).toBeVisible();
    await expect(notesSection(page).locator("b")).toHaveCount(0);
    await expect(page.getByLabel("Add a note")).toHaveValue("");

    // Status change: recorded in the history, and the applied date is filled in.
    await expect(page.getByLabel("Applied on")).toHaveValue("");
    await page.getByLabel("Change status").selectOption({ label: "Applied" });
    await page.getByRole("button", { name: "Update status" }).click();
    await expect(page.getByText("Status changed to Applied.")).toBeVisible();
    await expect(page.getByText(/Saved\s*→\s*changed to\s*Applied/)).toBeVisible();
    await expect(page.getByLabel("Applied on")).not.toHaveValue("");

    // Dates: saved, and then shown in the list with the follow-up filter.
    await page.getByLabel("Applied on").fill("2026-01-05");
    await page.getByLabel("Follow up on").fill("2026-01-12");
    await page.getByRole("button", { name: "Save dates" }).click();
    await expect(page.getByText("Dates saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Applied on")).toHaveValue("2026-01-05");
    await expect(page.getByLabel("Follow up on")).toHaveValue("2026-01-12");

    await page.goto("/jobs");
    await page.getByRole("link", { name: "Follow-up due" }).click();
    await expect(page).toHaveURL(/followUp=due/);
    await expect(page.getByRole("link", { name: "Tracked engineer" })).toBeVisible();
    await expect(page.getByText(/Applied Jan 5, 2026/)).toBeVisible();
    await expect(page.getByText(/Follow up Jan 12, 2026/)).toBeVisible();

    // Delete the note.
    await page.getByRole("link", { name: "Tracked engineer" }).click();
    await page.getByRole("button", { name: /Delete note/ }).click();
    await expect(page.getByText("No notes yet.")).toBeVisible();
  });

  test("clearing the follow-up date takes the job out of the follow-up filter", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    const path = await addJob(page, "Follow-up cleared");
    await page.getByLabel("Follow up on").fill("2026-01-12");
    await page.getByRole("button", { name: "Save dates" }).click();
    await expect(page.getByText("Dates saved.")).toBeVisible();
    await page.goto("/jobs?followUp=due");
    await expect(page.getByRole("link", { name: "Follow-up cleared" })).toBeVisible();

    await page.goto(path);
    await page.getByLabel("Follow up on").fill("");
    await page.getByRole("button", { name: "Save dates" }).click();
    await expect(page.getByText("Dates saved.")).toBeVisible();
    await page.goto("/jobs?followUp=due");
    await expect(page.getByText("No follow-ups due")).toBeVisible();
  });

  test("rejects an empty note with a message and keeps the page usable", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await addJob(page, "Empty note");
    await page.getByLabel("Add a note").fill("   ");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Write a note before adding it.")).toBeVisible();
    await expect(page.getByLabel("Add a note")).toHaveAttribute("aria-invalid", "true");
  });

  test("searches title and company, keeping the chosen status filter", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await seedJobs(registeredUser.email, [
      { title: "Alpha platform engineer", status: "applied", minutesAgo: 1 },
      { title: "Beta data engineer", status: "applied", minutesAgo: 2 },
      { title: "Alpha designer", status: "saved", minutesAgo: 3 },
    ]);
    await signInViaApi(page, registeredUser, origin);
    await page.goto("/jobs");

    await page.getByLabel("Search saved jobs").fill("alpha");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/q=alpha/);
    await expect(page.getByRole("link", { name: "Alpha platform engineer" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Alpha designer" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Beta data engineer" })).toBeHidden();

    // The search stays when a status is chosen, and the status stays when searching again.
    await page.getByRole("link", { name: "Applied", exact: true }).click();
    await expect(page).toHaveURL(/status=applied/);
    await expect(page).toHaveURL(/q=alpha/);
    await expect(page.getByRole("link", { name: "Alpha platform engineer" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Alpha designer" })).toBeHidden();

    await page.getByRole("link", { name: "Clear search" }).click();
    await expect(page).not.toHaveURL(/q=/);
    await expect(page.getByRole("link", { name: "Beta data engineer" })).toBeVisible();

    await page.getByLabel("Search saved jobs").fill("no such job");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("No jobs match your search")).toBeVisible();
  });

  test("treats a search term as text: wildcards and markup match literally", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await seedJobs(registeredUser.email, [
      { title: "100% remote", minutesAgo: 1 },
      { title: "1000 remote", minutesAgo: 2 },
    ]);
    await signInViaApi(page, registeredUser, origin);
    await page.goto("/jobs?q=100%25");
    await expect(page.getByRole("link", { name: "100% remote" })).toBeVisible();
    await expect(page.getByRole("link", { name: "1000 remote" })).toBeHidden();
    await page.goto(`/jobs?q=${encodeURIComponent("<script>alert(1)</script>")}`);
    await expect(page.getByText("No jobs match your search")).toBeVisible();
  });

  test("another user cannot add notes or change dates on a job, even with a forged job id", async ({
    page,
    registeredUser,
    request,
    origin,
    allowedConsoleErrors,
  }) => {
    // The forged requests are answered with a real HTTP 404, which Chrome logs as an error.
    allowedConsoleErrors.push("status of 404");
    await signInViaApi(page, registeredUser, origin);
    const alicePath = await addJob(page, "Alice private job");
    const aliceId = alicePath.split("/").pop()!;
    await page.getByLabel("Add a note").fill("Alice's own note");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Note added.")).toBeVisible();

    const bob = newTestUser();
    await createAccount(request, bob, origin);
    await page.context().clearCookies();
    await signInViaApi(page, bob, origin);

    // Bob cannot even open Alice's job.
    const foreign = await page.goto(alicePath);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByText("Alice's own note")).toHaveCount(0);
    // ...and gets exactly the answer a job that does not exist gets.
    const missing = await page.goto("/jobs/00000000-0000-4000-8000-000000000000");
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    expect(foreign?.status()).toBe(missing?.status());

    // Bob's own page, with the job id of both tracking forms pointed at Alice's job.
    const bobPath = await addJob(page, "Bob job");
    await page.goto(bobPath);
    await page.waitForLoadState("networkidle");
    await page.evaluate((id) => {
      for (const field of document.querySelectorAll<HTMLInputElement>("form input[name=jobId]")) {
        field.value = id;
      }
    }, aliceId);

    await page.getByLabel("Add a note").fill("Bob was here");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(
      page.getByRole("heading", { name: "This page could not be found." }),
    ).toBeVisible();

    await page.goto(bobPath);
    await page.waitForLoadState("networkidle");
    await page.evaluate((id) => {
      for (const field of document.querySelectorAll<HTMLInputElement>("form input[name=jobId]")) {
        field.value = id;
      }
    }, aliceId);
    await page.getByLabel("Follow up on").fill("2026-02-02");
    await page.getByRole("button", { name: "Save dates" }).click();
    await expect(
      page.getByRole("heading", { name: "This page could not be found." }),
    ).toBeVisible();

    // Alice's job is exactly as she left it.
    await page.context().clearCookies();
    await signInViaApi(page, registeredUser, origin);
    await page.goto(alicePath);
    await expect(page.getByText("Alice's own note")).toBeVisible();
    await expect(page.getByText("Bob was here")).toHaveCount(0);
    await expect(page.getByLabel("Follow up on")).toHaveValue("");
  });

  for (const width of [375, 1280]) {
    test(`a long unbroken note does not overflow at ${width}px`, async ({
      page,
      registeredUser,
      origin,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await signInViaApi(page, registeredUser, origin);
      await addJob(page, "Layout job");
      await page.getByLabel("Add a note").fill("x".repeat(600));
      await page.getByRole("button", { name: "Add note" }).click();
      await expect(page.getByText("Note added.")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

const interviewsSection = (page: Page) => page.getByRole("region", { name: "Interviews" });

test.describe("interview records", () => {
  test("records interviews by date with their results, apart from the job status", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await addJob(page, "Interviewed engineer");
    const section = interviewsSection(page);
    await expect(section.getByText("No interviews recorded yet.")).toBeVisible();

    // A first round, with notes.
    await section.getByLabel("Interview date").fill("2026-03-09");
    await section.getByLabel("Kind").selectOption({ label: "Technical" });
    await section.getByLabel("Interview notes (optional)").fill("Live coding <i>pairing</i>");
    await section.getByRole("button", { name: "Add interview" }).click();
    await expect(page.getByText("Interview added.")).toBeVisible();

    // A second, earlier round with its result already known; it is listed first.
    await section.getByLabel("Interview date").fill("2026-03-02");
    await section.getByLabel("Kind").selectOption({ label: "Screening" });
    await section.getByLabel("Result", { exact: true }).selectOption({ label: "Passed" });
    await section.getByRole("button", { name: "Add interview" }).click();
    await expect(section.getByRole("listitem")).toHaveCount(2);
    await expect(section.getByRole("listitem").nth(0)).toContainText("Screening · Mar 2, 2026");
    await expect(section.getByRole("listitem").nth(0)).toContainText("Passed");
    await expect(section.getByRole("listitem").nth(1)).toContainText("Technical · Mar 9, 2026");
    await expect(section.getByRole("listitem").nth(1)).toContainText("Awaiting result");
    // Notes are plain text.
    await expect(section.getByText("Live coding <i>pairing</i>")).toBeVisible();
    await expect(section.locator("i")).toHaveCount(0);

    // The result of one round changes; the job status does not.
    const technical = "Technical interview on Mar 9, 2026";
    await section.getByLabel(`Result of ${technical}`).selectOption({ label: "Not passed" });
    await section.getByRole("button", { name: `Save result of ${technical}` }).click();
    await expect(section.getByText("Result saved.")).toBeVisible();
    await page.reload();
    await expect(interviewsSection(page).getByRole("listitem").nth(1)).toContainText("Not passed");
    await expect(page.getByLabel("Change status")).toHaveValue("saved");

    // Delete one round.
    await interviewsSection(page)
      .getByRole("button", { name: `Delete interview (${technical})` })
      .click();
    await expect(interviewsSection(page).getByRole("listitem")).toHaveCount(1);
  });

  test("an interview with long unbroken notes does not overflow at 375px", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await signInViaApi(page, registeredUser, origin);
    await addJob(page, "Narrow interview");
    const section = interviewsSection(page);
    await section.getByLabel("Interview date").fill("2026-05-04");
    await section.getByLabel("Kind").selectOption({ label: "Behavioural" });
    await section.getByLabel("Interview notes (optional)").fill("y".repeat(600));
    await section.getByRole("button", { name: "Add interview" }).click();
    await expect(section.getByRole("listitem")).toHaveCount(1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("an interview is added by keyboard alone", async ({ page, registeredUser, origin }) => {
    await signInViaApi(page, registeredUser, origin);
    await addJob(page, "Keyboard interview");
    const section = interviewsSection(page);
    // Date fields take keys in the browser locale's order and Tab moves between their parts, so
    // the date is filled; everything after it is reached and submitted with the keyboard.
    await section.getByLabel("Interview date").fill("2026-04-01");
    await section.getByLabel("Kind").focus();
    await page.keyboard.press("Tab"); // Result
    await page.keyboard.press("Tab"); // Notes
    await page.keyboard.type("Panel");
    await page.keyboard.press("Tab"); // Add interview
    await page.keyboard.press("Enter");
    await expect(section.getByRole("listitem")).toHaveCount(1);
    await expect(section.getByRole("listitem").nth(0)).toContainText("Screening · Apr 1, 2026");
  });
});
