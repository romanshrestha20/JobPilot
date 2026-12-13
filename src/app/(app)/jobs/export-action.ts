"use server";

import { listMyJobs } from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";

const csv = (value: unknown) => {
  const text = value == null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export async function exportMyJobsAction(): Promise<string> {
  const user = await requireUser();
  const rows = [];
  for (let page = 1; page <= 50; page += 1) {
    const result = await listMyJobs(user, page, {});
    rows.push(...result.jobs);
    if (!result.hasMore) break;
  }
  const header = [
    "title",
    "company",
    "location",
    "category",
    "status",
    "appliedOn",
    "followUpOn",
    "deadlineOn",
    "sourceUrl",
    "createdAt",
  ];
  return [
    header.join(","),
    ...rows.map((job) =>
      [
        job.title,
        job.company,
        job.location,
        job.category,
        job.status,
        job.appliedOn,
        job.followUpOn,
        job.deadlineOn,
        job.sourceUrl,
        job.createdAt.toISOString(),
      ]
        .map(csv)
        .join(","),
    ),
  ].join("\n");
}
