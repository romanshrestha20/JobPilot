import { SAMPLE_CV_LINES, makePdf } from "@/features/cv-import/fixtures.testkit";
import { expect, test } from "./fixtures";
import { signInViaApi as signIn } from "./support";

// Expanded P0 (ADRs 0016 to 0019) through the browser: CV upload, review and deletion with the
// worker, the local-model stand-in and the S3 stand-in; the Account page; job import refusing an
// unsupported link without any request.

test.describe("CV import", () => {
  test("uploads a CV, shows grounded suggestions, and adds only ticked items to the profile", async ({
    page,
    registeredUser,
    origin,
  }) => {
    test.setTimeout(90_000);
    await signIn(page, registeredUser, origin);
    await page.goto("/profile/import");
    await expect(
      page.getByRole("heading", { level: 1, name: "Import from your CV" }),
    ).toBeVisible();

    await page.getByLabel("CV file (PDF or Word .docx, 5 MB safety bound)").setInputFiles({
      name: "alex-cv.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(makePdf([SAMPLE_CV_LINES])),
    });
    // Without consent the browser and the server both refuse.
    await page.getByLabel("I understand how my CV is handled").check();
    await page.getByRole("button", { name: "Upload CV" }).click();
    await expect(
      page.getByText("Uploaded. JobPilot is checking and reading your CV."),
    ).toBeVisible();

    const card = page.getByRole("region", { name: "alex-cv.pdf" });
    await expect(card.getByText("Ready for review")).toBeVisible({ timeout: 60_000 });
    // COBOL is in the model's answer but not in the CV: grounding left it out.
    await expect(card.getByText(/1 suggested item was left out/)).toBeVisible();
    await expect(card.getByLabel("Add skill COBOL")).toHaveCount(0);

    // The review form fits a phone screen and every suggestion control has a name.
    await page.setViewportSize({ width: 375, height: 800 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, "horizontal scroll at 375px").toBeLessThanOrEqual(0);
    const unnamed = await card.locator("input, textarea").evaluateAll(
      (elements) =>
        elements
          .filter((el) => (el as HTMLInputElement).type !== "hidden")
          .filter((el) => {
            const labelled = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby");
            const byFor = el.id && document.querySelector(`label[for="${el.id}"]`);
            return !labelled && !byFor && !el.closest("label");
          }).length,
    );
    expect(unnamed, "review controls without an accessible name").toBe(0);
    await page.setViewportSize({ width: 1280, height: 800 });

    await card.getByLabel("Add skill TypeScript").check();
    await card.getByLabel("Add this role").check();
    await card.getByRole("button", { name: "Add ticked items to my profile" }).click();
    await expect(page.getByText("Added 2 items to your profile.")).toBeVisible();

    await page.goto("/profile");
    await expect(page.getByText("TypeScript").first()).toBeVisible();
    await expect(page.getByText("Acme Payments").first()).toBeVisible();
    // Unticked suggestions were not added.
    await expect(page.getByText("Kubernetes")).toHaveCount(0);
  });

  test.describe("refused upload", () => {
    // The refused upload's 400 is logged by the browser; it is the expected answer.
    test.use({ allowedConsoleErrors: ["status of 400"] });

    test("refuses a file that is not a PDF or DOCX, and deletes a CV with its data", async ({
      page,
      registeredUser,
      origin,
    }) => {
      test.setTimeout(90_000);
      await signIn(page, registeredUser, origin);
      await page.goto("/profile/import");
      await page.getByLabel("CV file (PDF or Word .docx, 5 MB safety bound)").setInputFiles({
        name: "cv.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("<html><script>alert(1)</script></html>"),
      });
      await page.getByLabel("I understand how my CV is handled").check();
      await page.getByRole("button", { name: "Upload CV" }).click();
      await expect(page.getByText(/Choose a PDF or Word \(\.docx\) file/)).toBeVisible();

      await page.getByLabel("CV file (PDF or Word .docx, 5 MB safety bound)").setInputFiles({
        name: "to-delete.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(makePdf([SAMPLE_CV_LINES])),
      });
      await page.getByLabel("I understand how my CV is handled").check();
      await page.getByRole("button", { name: "Upload CV" }).click();
      const card = page.getByRole("region", { name: "to-delete.pdf" });
      await expect(card.getByText("Ready for review")).toBeVisible({ timeout: 60_000 });
      await card
        .getByRole("button", { name: "Delete to-delete.pdf and everything read from it" })
        .click();
      await expect(page.getByRole("region", { name: "to-delete.pdf" })).toHaveCount(0);
      await expect(page.getByText("No CV uploaded")).toBeVisible();
    });
  });

  test("the upload route refuses a request from another origin or none", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    // `page.request` shares the signed-in session cookie.
    const crossSite = await page.request.post(`${origin}/api/cv-documents`, {
      headers: { origin: "https://evil.example" },
      multipart: { consent: "yes" },
    });
    expect(crossSite.status()).toBe(403);
    const noOrigin = await page.request.post(`${origin}/api/cv-documents`, {
      multipart: { consent: "yes" },
    });
    expect(noOrigin.status()).toBe(403);
  });
});

test.describe("Account settings", () => {
  test("lists the sign-in methods and offers no provider that is not configured", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/account");
    await expect(page.getByRole("heading", { level: 1, name: "Account settings" })).toBeVisible();
    const methods = page.getByRole("list", { name: "Sign-in methods" });
    await expect(methods.getByText("Email and password")).toBeVisible();
    await expect(methods.getByText("Set up.")).toBeVisible();
    // The e2e server has no Google or LinkedIn credentials.
    await expect(page.getByRole("button", { name: /Connect (Google|LinkedIn)/ })).toHaveCount(0);
    await expect(page.getByText("Your only way to sign in cannot be disconnected.")).toBeVisible();
  });

  test("shows a fixed message for an OAuth error code and never echoes the code", async ({
    page,
  }) => {
    await page.goto("/sign-in?error=account_not_linked");
    await expect(page.getByText(/connect this provider from Account settings/)).toBeVisible();
    await page.goto("/sign-in?error=Call%20555-0100%20to%20unlock");
    await expect(
      page.getByText("The sign-in could not be completed. Please try again."),
    ).toBeVisible();
    await expect(page.getByText("555-0100")).toHaveCount(0);
  });
});

test.describe("Job import from a link", () => {
  test("answers 'not supported yet' for other sites and keeps the manual form", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signIn(page, registeredUser, origin);
    await page.goto("/jobs/new");
    await page
      .getByLabel("Link to the job posting")
      .fill("https://www.linkedin.com/jobs/view/123456");
    await page.getByRole("button", { name: "Fill the form from this link" }).click();
    await expect(page.getByText(/This job source is not supported yet/)).toBeVisible();
    await expect(page.getByLabel("Job title")).toHaveValue("");
    await expect(page.getByRole("button", { name: /Save/ }).first()).toBeVisible();
  });
});
