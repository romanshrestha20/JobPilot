import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  addSkill,
  createAccount,
  newTestUser,
  seedDraftEntries,
  seedDraftProfile,
  seedFailedDraft,
  signInViaApi,
  type TestUser,
} from "./support";

// Runs against the production build, the background worker and a stand-in for a local Ollama
// (e2e/fake-ollama.ts). The stand-in is not a model: these tests prove the flow, the privacy
// behaviour and the UI, and say nothing about the quality of real model output.
const FAKE_OLLAMA = "http://127.0.0.1:11499";
const DESCRIPTION = [
  "Backend engineer",
  "",
  "Requirements:",
  "- 3 years of experience with TypeScript and PostgreSQL",
  "- Kubernetes",
  "",
  "This is a remote role.",
].join("\n");

const drafts = (page: Page) => page.getByRole("region", { name: "Drafts" });

async function newAnalysedJob(page: Page, marker: string) {
  await page.goto("/jobs/new");
  await page.getByLabel("Job title").fill("Staff Backend Engineer");
  await page.getByLabel("Company").fill("Acme Oy");
  await page.getByLabel("Location (optional)").fill(`Job-location-${marker}`);
  await page.getByLabel("Job description").fill(`${DESCRIPTION}\n\nMarker ${marker}`);
  await page.getByRole("button", { name: "Save job" }).click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}\?saved=1$/);
  const path = new URL(page.url()).pathname;
  const analysis = page.getByRole("region", { name: "Job requirements" });
  await analysis.getByRole("button", { name: "Analyse job" }).click();
  await expect(analysis.getByRole("heading", { name: "Required skills" })).toBeVisible({
    timeout: 30_000,
  });
  return path;
}

/** Everything the stand-in model has been sent that belongs to the test with this tag. */
async function requestsFor(page: Page, tag: string): Promise<string[]> {
  const response = await page.request.get(`${FAKE_OLLAMA}/__requests`);
  const all = (await response.json()) as string[];
  return all.filter((body) => body.includes(tag));
}

async function setup(page: Page, user: TestUser, origin: string) {
  const tag = `ref${randomBytes(4).toString("hex")}`;
  const location = `Home-city-${tag}`;
  await seedDraftProfile(user.email, { location, tag });
  await signInViaApi(page, user, origin);
  const path = await newAnalysedJob(page, tag);
  return { tag, location, path };
}

test.describe("job drafts", () => {
  // Each generation is a real queue round trip: worker poll, stand-in model, page poll.
  test.setTimeout(120_000);

  test("shows the privacy notice before any button, and generates nothing on its own", async ({
    page,
    registeredUser,
    origin,
  }) => {
    const { tag } = await setup(page, registeredUser, origin);
    const panel = drafts(page);
    const notice = panel.getByText(/sends part of your profile/);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("running on this computer");
    await expect(notice).toContainText("Nothing is generated until you press a button");
    const tailor = panel.getByRole("button", { name: "Tailor my CV text" });
    const letter = panel.getByRole("button", { name: "Write a cover letter" });
    await expect(tailor).toBeVisible();
    await expect(letter).toBeVisible();

    // The notice sits above the buttons.
    const noticeBox = await notice.boundingBox();
    const buttonBox = await tailor.boundingBox();
    expect(noticeBox!.y).toBeLessThan(buttonBox!.y);

    // Loading, reloading and waiting generate nothing.
    await page.reload();
    await page.waitForTimeout(4_000);
    expect(await requestsFor(page, tag)).toEqual([]);
    await expect(panel.getByText(/Waiting to start the draft|Writing the draft/)).toHaveCount(0);
  });

  test("tailors CV text, labels it AI-assisted, and sends the model only allowed data", async ({
    page,
    registeredUser,
    origin,
  }) => {
    const { tag, location } = await setup(page, registeredUser, origin);
    const panel = drafts(page);
    await panel.getByRole("button", { name: "Tailor my CV text" }).click();

    const text = panel.getByLabel("CV tailoring text");
    await expect(text).toHaveValue(/Professional summary/, { timeout: 60_000 });
    await expect(text).toHaveValue(/Skills \(most relevant first\)/);
    await expect(text).toHaveValue(/Built REST APIs in TypeScript for a payments service\./);
    // The skills in the CV are the candidate's own; Kubernetes (a job requirement) is not one.
    await expect(text).not.toHaveValue(/Kubernetes/);
    await expect(panel.getByText("AI-assisted draft. It may contain mistakes")).toBeVisible();
    await expect(panel.getByText("AI-assisted", { exact: true }).first()).toBeVisible();

    // What the model was sent.
    const sent = await requestsFor(page, tag);
    expect(sent).toHaveLength(1);
    const body = sent[0];
    expect(body).toContain("Built REST APIs in TypeScript");
    expect(body).toContain("Staff Backend Engineer");
    expect(body).toContain("Acme Oy");
    for (const forbidden of [
      registeredUser.name,
      registeredUser.email,
      location,
      `Job-location-${tag}`,
      `Marker ${tag}`,
      "hybrid", // a work mode of the profile
    ]) {
      expect(body, forbidden).not.toContain(forbidden);
    }
  });

  test("uses roles and project contributions, never a project's description, link or education", async ({
    page,
    registeredUser,
    origin,
  }) => {
    const canary = `entry-canary-${randomBytes(4).toString("hex")}`;
    // Entries are seeded before the job, so the first draft is written from them.
    const tag = `ref${randomBytes(4).toString("hex")}`;
    await seedDraftProfile(registeredUser.email, { location: `Home-city-${tag}`, tag });
    await seedDraftEntries(registeredUser.email, canary);
    await signInViaApi(page, registeredUser, origin);
    await newAnalysedJob(page, tag);

    const panel = drafts(page);
    await panel.getByRole("button", { name: "Tailor my CV text" }).click();
    const text = panel.getByLabel("CV tailoring text");
    await expect(text).toHaveValue(/Professional summary/, { timeout: 60_000 });

    const [body] = await requestsFor(page, tag);
    expect(body).toContain("Internship: Developer intern at Brightwave Oy");
    expect(body).toContain("Skills used: TypeScript");
    expect(body).toContain("Wrote the export job for the booking site.");
    expect(body).toContain("Wrote the routing service.");
    expect(body).not.toContain(canary);
    // The stand-in restates evidence facts as bullets; role evidence counts as evidence.
    await expect(text).toHaveValue(/Wrote the export job for the booking site\./);
  });

  test("writes a cover letter that greets the company and is signed [Your name]", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await setup(page, registeredUser, origin);
    const panel = drafts(page);
    await panel.getByRole("button", { name: "Write a cover letter" }).click();
    const text = panel.getByLabel("Cover letter text");
    await expect(text).toHaveValue(/^Dear Hiring Team at Acme Oy,/, { timeout: 60_000 });
    await expect(text).toHaveValue(/Sincerely,\n\[Your name\]$/);
    await expect(text).not.toHaveValue(new RegExp(registeredUser.name));
  });

  test("lets the user edit, save, reset and copy a draft", async ({
    page,
    context,
    registeredUser,
    origin,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await setup(page, registeredUser, origin);
    const panel = drafts(page);
    await panel.getByRole("button", { name: "Write a cover letter" }).click();
    const text = panel.getByLabel("Cover letter text");
    await expect(text).toHaveValue(/^Dear Hiring Team/, { timeout: 60_000 });
    const generated = await text.inputValue();

    // Saving is only offered once there is a change.
    const save = panel.getByRole("button", { name: "Save my edit" });
    await expect(save).toBeDisabled();
    await text.fill(`${generated}\n\nP.S. My own edit.`);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(panel.getByText("Your edit was saved.")).toBeVisible();

    await page.reload();
    await expect(drafts(page).getByLabel("Cover letter text")).toHaveValue(/My own edit\./);
    await expect(drafts(page).getByText("Edited by you")).toBeVisible();

    // Copy puts the current text on the clipboard.
    await drafts(page).getByRole("button", { name: "Copy to clipboard" }).click();
    await expect(drafts(page).getByText("Copied to the clipboard.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("My own edit.");

    await drafts(page).getByRole("button", { name: "Reset to generated text" }).click();
    await expect(drafts(page).getByLabel("Cover letter text")).not.toHaveValue(/My own edit\./);
    await expect(drafts(page).getByLabel("Cover letter text")).toHaveValue(generated);
  });

  test("marks a draft out of date when the profile changes", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await setup(page, registeredUser, origin);
    const panel = drafts(page);
    await panel.getByRole("button", { name: "Tailor my CV text" }).click();
    await expect(panel.getByLabel("CV tailoring text")).toHaveValue(/Professional summary/, {
      timeout: 60_000,
    });
    await expect(panel.getByText("Out of date")).toHaveCount(0);

    await addSkill(registeredUser.email, "Go");
    await page.reload();
    await expect(drafts(page).getByText("Out of date", { exact: true })).toBeVisible();
    await expect(drafts(page).getByText(/profile, or this job's title, company/)).toBeVisible();
    await expect(
      drafts(page).getByRole("button", { name: "Generate cv tailoring again" }),
    ).toBeVisible();
  });

  test("asks for an analysis first, then for a profile", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await page.goto("/jobs/new");
    await page.getByLabel("Job title").fill("Unanalysed role");
    await page.getByLabel("Company").fill("Acme Oy");
    await page.getByLabel("Job description").fill(DESCRIPTION);
    await page.getByRole("button", { name: "Save job" }).click();
    await expect(page).toHaveURL(/\?saved=1$/);
    const unanalysed = new URL(page.url()).pathname;

    await expect(drafts(page).getByText(/Analyse this job first/)).toBeVisible();
    await expect(drafts(page).getByRole("button", { name: /Tailor|cover letter/i })).toHaveCount(0);

    // Analysed, but the profile is empty.
    const analysis = page.getByRole("region", { name: "Job requirements" });
    await analysis.getByRole("button", { name: "Analyse job" }).click();
    await expect(analysis.getByRole("heading", { name: "Required skills" })).toBeVisible({
      timeout: 30_000,
    });
    await page.goto(unanalysed);
    await expect(drafts(page).getByText(/nothing to write from yet/)).toBeVisible();
    await expect(drafts(page).getByRole("link", { name: "Open my profile" })).toBeVisible();
    await expect(drafts(page).getByRole("button", { name: /Tailor|cover letter/i })).toHaveCount(0);
  });

  test("shows a fixed, safe message for a failed draft and offers another try", async ({
    page,
    registeredUser,
    origin,
  }) => {
    const { path } = await setup(page, registeredUser, origin);
    const jobId = path.split("/").pop()!;
    await seedFailedDraft(jobId, "cv_tailoring", "local_only_required");
    await page.reload();
    const panel = drafts(page);
    await expect(panel.getByText("Draft failed")).toBeVisible();
    await expect(
      panel.getByText(
        "AI drafting is currently unavailable. Cloud processing is disabled until the required privacy authorization and consent are active. Nothing was sent.",
      ),
    ).toBeVisible();
    await expect(panel.getByRole("button", { name: "Tailor my CV text" })).toBeVisible();
  });

  test("another user cannot see, request or read drafts, even with a forged job id", async ({
    page,
    registeredUser,
    request,
    origin,
    allowedConsoleErrors,
  }) => {
    allowedConsoleErrors.push("status of 404");
    const { tag, path } = await setup(page, registeredUser, origin);
    const aliceId = path.split("/").pop()!;
    await drafts(page).getByRole("button", { name: "Write a cover letter" }).click();
    await expect(drafts(page).getByLabel("Cover letter text")).toHaveValue(/^Dear Hiring Team/, {
      timeout: 60_000,
    });
    const before = (await requestsFor(page, tag)).length;

    const bob = newTestUser();
    await createAccount(request, bob, origin);
    await page.context().clearCookies();
    await signInViaApi(page, bob, origin);
    await page.goto(path);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByText("Dear Hiring Team")).toHaveCount(0);

    // Bob has a profile and an analysed job of his own, so he has a Generate button. The job id
    // in its form is pointed at Alice's job: the request must be a plain 404, with nothing queued.
    const bobTag = `ref${randomBytes(4).toString("hex")}`;
    await seedDraftProfile(bob.email, { location: `Bob-city-${bobTag}`, tag: bobTag });
    const bobPath = await newAnalysedJob(page, bobTag);
    await page.goto(bobPath);
    await page.waitForLoadState("networkidle");
    await page.evaluate((id) => {
      for (const field of document.querySelectorAll<HTMLInputElement>(
        "[role=region] form input[name=jobId]",
      )) {
        if (field.closest("form")?.querySelector("input[name=kind]")) field.value = id;
      }
    }, aliceId);
    await drafts(page).getByRole("button", { name: "Tailor my CV text" }).click();
    await expect(
      page.getByRole("heading", { name: "This page could not be found." }),
    ).toBeVisible();
    await page.waitForTimeout(3_000);
    expect((await requestsFor(page, bobTag)).length).toBe(0);
    expect((await requestsFor(page, tag)).length).toBe(before);

    // Alice's draft is untouched.
    await page.context().clearCookies();
    await signInViaApi(page, registeredUser, origin);
    await page.goto(path);
    await expect(drafts(page).getByLabel("Cover letter text")).toHaveValue(/^Dear Hiring Team/);
  });

  for (const width of [375, 1280]) {
    test(`does not overflow horizontally at ${width}px`, async ({
      page,
      registeredUser,
      origin,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await setup(page, registeredUser, origin);
      const panel = drafts(page);
      await panel.getByRole("button", { name: "Tailor my CV text" }).click();
      await expect(panel.getByLabel("CV tailoring text")).toHaveValue(/Professional summary/, {
        timeout: 60_000,
      });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
