import { expect, test } from "./fixtures";
import { seedPendingOnboardingTurn, signInViaApi } from "./support";

test.describe("manual onboarding accessibility and responsive behavior", () => {
  test("does not repeatedly navigate when a stale session cookie reaches onboarding", async ({
    page,
    origin,
  }) => {
    await page.context().addCookies([
      {
        name: "better-auth.session_token",
        value: "stale-session-token",
        url: origin,
      },
    ]);

    const documentNavigations: string[] = [];
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) documentNavigations.push(frame.url());
    });

    await page.goto("/profile/onboarding");
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.waitForTimeout(5_000);

    const distinctNavigations = documentNavigations.filter(
      (url, index) => index === 0 || url !== documentNavigations[index - 1],
    );
    expect(distinctNavigations).toEqual([`${origin}/profile/onboarding`, `${origin}/sign-in`]);
  });

  test("does not document-navigate while an AI turn is pending", async ({
    page,
    registeredUser,
    origin,
  }) => {
    const sessionId = await seedPendingOnboardingTurn(registeredUser.email);
    await signInViaApi(page, registeredUser, origin);

    const documentRequests: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) documentRequests.push(request.url());
    });

    await page.goto(`/profile/onboarding?session=${sessionId}`);
    await expect(page.getByRole("heading", { name: "AI conversation" })).toBeVisible();
    documentRequests.length = 0;
    await page.waitForTimeout(10_000);

    expect(documentRequests).toEqual([]);
    await expect(page).toHaveURL(new RegExp(`/profile/onboarding\\?session=${sessionId}$`));
  });

  test("starts, pauses and resumes without horizontal overflow", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await page.goto("/profile/onboarding");
    await page.getByRole("button", { name: "Start manual onboarding" }).click();
    await expect(page).toHaveURL(/\/profile\/onboarding\?session=[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Progress" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();

    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
    await expect(page.getByRole("button", { name: "Set current" }).first()).toBeVisible();

    await page.getByRole("button", { name: "Pause" }).click();
    await expect(page).toHaveURL(/\/profile$/);
  });

  test("keeps the active journey usable across acceptance viewports and themes", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await page.goto("/profile/onboarding");
    await page.getByRole("button", { name: "Start manual onboarding" }).click();
    await expect(page).toHaveURL(/\/profile\/onboarding\?session=[0-9a-f-]{36}$/, {
      timeout: 15_000,
    });

    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of [320, 375, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.reload();
        await expect(page.getByRole("heading", { name: "Progress" })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        const sectionButton = page.getByRole("button", { name: /Set current/ }).first();
        await sectionButton.focus();
        await expect(sectionButton).toBeFocused();
      }
    }
  });

  test("gives the conversation input an accessible name when AI onboarding is enabled", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await page.goto("/profile/onboarding");
    await page.getByRole("button", { name: "Start AI onboarding" }).click();
    await expect(page.getByRole("heading", { name: "Progress" })).toBeVisible();
    await expect(page.getByLabel("Your message")).toBeVisible();
    await expect(page.getByLabel("Onboarding conversation")).toHaveAttribute("aria-live", "polite");
  });
});
