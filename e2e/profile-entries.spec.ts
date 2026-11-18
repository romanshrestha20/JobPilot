import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { addSkill, signInViaApi as signIn } from "./support";

const section = (page: Page, name: "Experience" | "Projects" | "Education") =>
  page.getByRole("region", { name, exact: true });
const checklist = (page: Page) => page.getByRole("region", { name: "Profile checklist" });

/** Submits a form and waits for the Server Action's response, so later checks cannot race it. */
async function submit(page: Page, button: Locator) {
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/profile")),
    button.click(),
  ]);
}

async function openAdd(page: Page, name: "Experience" | "Projects" | "Education", label: string) {
  await section(page, name).getByRole("button", { name: label }).click();
  return page.getByRole("form", { name: label });
}

async function addExperience(
  page: Page,
  entry: {
    kind?: string;
    title: string;
    organisation: string;
    start: string;
    end?: string;
    text?: string;
  },
) {
  const form = await openAdd(page, "Experience", "Add experience");
  if (entry.kind) await form.getByLabel("Type").selectOption({ label: entry.kind });
  await form.getByLabel("Role or title").fill(entry.title);
  await form.getByLabel("Organisation").fill(entry.organisation);
  await form.getByLabel("Start month").fill(entry.start);
  if (entry.end) await form.getByLabel("End month").fill(entry.end);
  if (entry.text) await form.getByLabel("What you did").fill(entry.text);
  await submit(page, form.getByRole("button", { name: "Save" }));
  return form;
}

async function noHorizontalOverflow(page: Page, label: string) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `${label}: page scrolls horizontally`).toBeLessThanOrEqual(clientWidth);
  const outside = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    return [...document.querySelectorAll("main *")]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && (box.right > limit + 1 || box.left < -1);
      })
      .map((el) => el.tagName.toLowerCase());
  });
  expect(outside, `${label}: elements outside the viewport`).toEqual([]);
}

test.describe("profile entries", () => {
  test("adds experience with every field, keeps it after reload and updates the checklist", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/profile");
    await expect(checklist(page)).toContainText("0 of 7 done");
    await expect(section(page, "Experience")).toContainText("No experience yet.");

    await addExperience(page, {
      kind: "Internship",
      title: "Developer intern",
      organisation: "Acme Oy",
      start: "2024-05",
      end: "2024-08",
      text: "Built the booking API.\nWrote integration tests.",
    });

    const list = page.getByRole("list", { name: "Your experience" });
    await expect(section(page, "Experience").getByText("Added Developer intern.")).toBeVisible();
    await expect(list.getByRole("heading", { name: "Developer intern, Acme Oy" })).toBeVisible();
    await expect(list).toContainText("Internship · May 2024 – Aug 2024");
    await expect(list).toContainText("Wrote integration tests.");
    // Focus returns to the button that opens the form.
    await expect(
      section(page, "Experience").getByRole("button", { name: "Add experience" }),
    ).toBeFocused();
    await expect(checklist(page)).toContainText("2 of 7 done");

    await page.reload();
    await expect(list.getByRole("heading", { name: "Developer intern, Acme Oy" })).toBeVisible();
    await expect(checklist(page)).toContainText("2 of 7 done");
  });

  test("a failed save keeps every value and marks the field", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/profile");

    const form = await addExperience(page, {
      title: "Support engineer",
      organisation: "Helpdesk Ltd",
      start: "2024-05",
      end: "2024-01",
      text: "Answered tickets.",
    });

    await expect(form.getByText("The end month cannot be before the start month.")).toBeVisible();
    await expect(form.getByLabel("End month")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("Role or title")).toHaveValue("Support engineer");
    await expect(form.getByLabel("Organisation")).toHaveValue("Helpdesk Ltd");
    await expect(form.getByLabel("Start month")).toHaveValue("2024-05");
    await expect(form.getByLabel("What you did")).toHaveValue("Answered tickets.");

    await page.reload();
    await expect(section(page, "Experience")).toContainText("No experience yet.");
  });

  test("edits and removes an entry with the keyboard alone", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/profile");
    await addExperience(page, { title: "Cashier", organisation: "Shop", start: "2021-01" });
    await expect(section(page, "Experience")).toContainText("Job · Jan 2021 – Present");

    await page.getByRole("button", { name: "Edit Cashier, Shop" }).focus();
    await page.keyboard.press("Enter");
    const editForm = page.getByRole("form", { name: "Edit Cashier, Shop" });
    await expect(editForm.getByLabel("Role or title")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Shift lead");
    await editForm.getByLabel("End month").fill("2022-03");
    await editForm.getByRole("button", { name: "Save" }).focus();
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/profile")),
      page.keyboard.press("Enter"),
    ]);
    await expect(section(page, "Experience")).toContainText("Job · Jan 2021 – Mar 2022");
    await expect(page.getByRole("button", { name: "Edit Shift lead, Shop" })).toBeFocused();

    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Remove Shift lead, Shop" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("alert").filter({ hasText: "Remove Shift lead, Shop" }),
    ).toBeVisible();
    await expect(section(page, "Experience").getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/profile")),
      page.keyboard.press("Enter"),
    ]);
    await expect(section(page, "Experience")).toContainText("No experience yet.");
    await expect(page.getByRole("heading", { name: "Experience", exact: true })).toBeFocused();
  });

  test("projects keep the contribution apart and show the link safely", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/profile");

    let form = await openAdd(page, "Projects", "Add project");
    await form.getByLabel("Project name").fill("Route planner");
    await form.getByLabel("Your contribution").fill("Wrote the routing service.");
    await form.getByLabel("About the project").fill("A bike route planner for Helsinki.");
    // A javascript: link passes the browser's URL check, so only the server stops it.
    await form.getByLabel("Link").fill("javascript:alert(1)");
    await submit(page, form.getByRole("button", { name: "Save" }));
    await expect(form.getByText(/Enter a full link that starts with https:\/\//)).toBeVisible();
    await expect(form.getByLabel("Project name")).toHaveValue("Route planner");

    await form.getByLabel("Link").fill("https://github.com/example/route-planner");
    await submit(page, form.getByRole("button", { name: "Save" }));

    const list = page.getByRole("list", { name: "Your projects" });
    await expect(list).toContainText("Your contribution: Wrote the routing service.");
    await expect(list).toContainText("A bike route planner for Helsinki.");
    const link = list.getByRole("link", { name: /github\.com\/example\/route-planner/ });
    await expect(link).toHaveAttribute("href", "https://github.com/example/route-planner");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
    await expect(link).toHaveAttribute("target", "_blank");

    // Education needs only the institution.
    form = await openAdd(page, "Education", "Add education");
    await form.getByLabel("School or institution").fill("Aalto University");
    await submit(page, form.getByRole("button", { name: "Save" }));
    await expect(
      page
        .getByRole("list", { name: "Your education" })
        .getByRole("heading", { name: "Aalto University" }),
    ).toBeVisible();
  });

  test("links the candidate's own skills to a project and keeps them on edit", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await addSkill(registeredUser.email, "TypeScript");
    await addSkill(registeredUser.email, "PostgreSQL");
    await signIn(page, registeredUser, origin);
    await page.goto("/profile");

    const form = await openAdd(page, "Projects", "Add project");
    const picker = form.getByRole("group", { name: "Skills you used (optional)" });
    await picker.getByLabel("TypeScript").check();
    await form.getByLabel("Project name").fill("Route planner");
    await submit(page, form.getByRole("button", { name: "Save" }));

    const list = page.getByRole("list", { name: "Your projects" });
    await expect(list).toContainText("Skills used: TypeScript");
    await expect(list).not.toContainText("PostgreSQL");

    await page.getByRole("button", { name: "Edit Route planner" }).click();
    const edit = page.getByRole("form", { name: "Edit Route planner" });
    await expect(edit.getByLabel("TypeScript")).toBeChecked();
    await edit.getByLabel("PostgreSQL").check();
    await submit(page, edit.getByRole("button", { name: "Save" }));
    await expect(list).toContainText("Skills used: PostgreSQL, TypeScript");
  });

  test("the checklist links to the section that completes an item", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/profile");
    await checklist(page).getByRole("link", { name: "Go to Skills" }).click();
    await expect(page).toHaveURL(/#skills$/);
    await expect(page.getByRole("region", { name: "Skills" })).toBeInViewport();
  });

  test("keeps each user's entries private", async ({ page, registeredUser, request, origin }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/profile");
    await addExperience(page, {
      title: "Private role",
      organisation: "User A Ltd",
      start: "2020-01",
    });
    await expect(section(page, "Experience").getByText("Added Private role.")).toBeVisible();

    const other = {
      name: "Other",
      email: `e2e-other-${Date.now()}-${Math.random().toString(16).slice(2)}@example.invalid`,
      password: "other-password-123",
    };
    await request.post("/api/auth/sign-up/email", { data: other, headers: { origin } });
    // Leave the page before clearing the session (see skills.spec.ts).
    await page.goto("about:blank");
    await page.context().clearCookies();
    await signIn(page, other, origin);
    await page.goto("/profile");

    await expect(section(page, "Experience")).toContainText("No experience yet.");
    await expect(page.getByText("Private role")).toHaveCount(0);
  });
});

test.describe("profile entries layout", () => {
  const LONG = "W".repeat(120);
  const LONG_TEXT = "T".repeat(1000);
  const LONG_URL = `https://example.com/${"p".repeat(300)}`;

  for (const { width, label } of [
    { width: 375, label: "375px" },
    { width: 1280, label: "1280px" },
  ]) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`long unbroken text does not overflow at ${label} (${colorScheme})`, async ({
        page,
        registeredUser,
        origin,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme });
        await signIn(page, registeredUser, origin);
        await page.goto("/profile");
        await expect(section(page, "Experience")).toBeVisible();
        await noHorizontalOverflow(page, `${label} empty`);

        await addExperience(page, {
          title: LONG,
          organisation: LONG,
          start: "2020-01",
          text: LONG_TEXT,
        });
        await expect(page.getByRole("list", { name: "Your experience" })).toContainText(LONG_TEXT);

        const form = await openAdd(page, "Projects", "Add project");
        await form.getByLabel("Project name").fill(LONG);
        await form.getByLabel("Link").fill(LONG_URL);
        await submit(page, form.getByRole("button", { name: "Save" }));
        await expect(page.getByRole("list", { name: "Your projects" })).toContainText(LONG_URL);
        await noHorizontalOverflow(page, `${label} list`);

        await page.getByRole("button", { name: `Edit ${LONG}, ${LONG}` }).click();
        await expect(page.getByRole("form", { name: `Edit ${LONG}, ${LONG}` })).toBeVisible();
        await noHorizontalOverflow(page, `${label} edit`);
        await page.getByRole("button", { name: "Cancel" }).click();

        // A failed add: the error and the echoed values stay inside the viewport.
        await addExperience(page, {
          title: LONG,
          organisation: LONG,
          start: "2020-05",
          end: "2020-01",
        });
        await expect(
          page.getByText("The end month cannot be before the start month."),
        ).toBeVisible();
        await noHorizontalOverflow(page, `${label} error`);
      });
    }
  }
});
