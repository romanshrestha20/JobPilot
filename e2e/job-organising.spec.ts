import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { signInViaApi } from "./support";

// Deadlines, categories, the duplicate warning and the company / location / category filters.

const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function addJob(
  page: Page,
  job: {
    title: string;
    company: string;
    location?: string;
    url?: string;
    category?: string;
    deadline?: string;
  },
) {
  await page.goto("/jobs/new");
  await page.getByLabel("Job title").fill(job.title);
  await page.getByLabel("Company").fill(job.company);
  if (job.location) await page.getByLabel("Location (optional)").fill(job.location);
  if (job.url) await page.getByLabel("Original posting link (optional)").fill(job.url);
  if (job.category) await page.getByLabel("Category (optional)").fill(job.category);
  if (job.deadline) await page.getByLabel("Application deadline (optional)").fill(job.deadline);
  await page.getByLabel("Job description").fill("About the role.");
  await page.getByRole("button", { name: "Save job" }).click();
}

test.describe("organising jobs", () => {
  test("saves a deadline and a category and shows them", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await addJob(page, {
      title: "Data engineer",
      company: "Fjord Data",
      category: "Data",
      deadline: "2030-03-15",
    });
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}\?saved=1$/, { timeout: 15_000 });
    await expect(page.getByText("Mar 15, 2030")).toBeVisible();
    await expect(page.getByRole("link", { name: "Data", exact: true })).toBeVisible();

    await page.goto("/jobs");
    const row = page.getByRole("listitem").filter({ hasText: "Data engineer" });
    await expect(row.getByText(/Apply by Mar 15, 2030/)).toBeVisible();
    await expect(row.getByText("· Data")).toBeVisible();
  });

  test("warns about a job saved before, and saves it only when asked", async ({
    page,
    registeredUser,
    origin,
  }) => {
    await signInViaApi(page, registeredUser, origin);
    await addJob(page, {
      title: "Platform engineer",
      company: "Acme Oy",
      url: "https://careers.example.com/jobs/42",
    });
    await expect(page).toHaveURL(/\?saved=1$/, { timeout: 15_000 });

    // Same link with a tracking parameter, different title: still the same posting.
    await addJob(page, {
      title: "Platform engineer (re-posted)",
      company: "Acme",
      url: "https://www.careers.example.com/jobs/42?utm_source=newsletter",
    });
    const warning = page.getByRole("status").filter({ hasText: "looks the same" });
    await expect(warning).toBeVisible();
    await expect(warning.getByRole("link", { name: "Platform engineer at Acme Oy" })).toBeVisible();
    await expect(warning.getByText("same link")).toBeVisible();
    await expect(page).toHaveURL("/jobs/new");

    // The form keeps what was typed; "Save anyway" stores it as a second job.
    await expect(page.getByLabel("Job title")).toHaveValue("Platform engineer (re-posted)");
    await page.getByRole("button", { name: "Save anyway" }).click();
    await expect(page).toHaveURL(/\?saved=1$/, { timeout: 15_000 });

    await page.goto("/jobs");
    await expect(page.getByRole("heading", { level: 2 })).toHaveCount(2);
  });

  test("filters by company, category and closing deadline", async ({
    page,
    registeredUser,
    origin,
  }) => {
    test.setTimeout(90_000);
    await signInViaApi(page, registeredUser, origin);
    const jobs = [
      { title: "Soon backend", company: "Acme", category: "Backend", deadline: inDays(3) },
      { title: "Later backend", company: "Bolt", category: "Backend", deadline: inDays(40) },
      { title: "Data role", company: "acme", category: "Data", location: "Oulu" },
    ];
    for (const job of jobs) {
      await addJob(page, job);
      await expect(page).toHaveURL(/\?saved=1$/, { timeout: 15_000 });
    }

    await page.goto("/jobs");
    const titles = page.getByRole("heading", { level: 2 });
    await expect(titles).toHaveCount(3);

    // Company: "Acme" and "acme" are one value, both jobs counted, shown as last written.
    await page.getByLabel("Company", { exact: true }).selectOption({ label: "acme (2)" });
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/company=/);
    await expect(titles).toHaveText(["Data role", "Soon backend"]);

    // Adding the category narrows further (AND); the status links keep both.
    await page.getByLabel("Category", { exact: true }).selectOption({ label: "Backend (2)" });
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(titles).toHaveText(["Soon backend"]);
    await page.getByRole("link", { name: "Saved", exact: true }).click();
    await expect(page).toHaveURL(/status=saved&company=.+&category=Backend/);
    await expect(titles).toHaveText(["Soon backend"]);

    await page.getByRole("link", { name: "Clear search" }).click();
    await page.getByRole("link", { name: "Closing soon" }).click();
    await expect(titles).toHaveText(["Soon backend"]);

    // A company name in a row is a link to that company's jobs.
    await page.goto("/jobs");
    await page.getByRole("link", { name: "Show jobs at Bolt" }).click();
    await expect(titles).toHaveText(["Later backend"]);
  });
});
