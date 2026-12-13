"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createMyDiscoveredJob } from "@/features/job-intake";
import {
  createArbeitnowProvider,
  discoveredJobSchema,
  type DiscoveredJob,
} from "@/features/job-discovery";
import { requireUser } from "@/features/identity/server";
import { env } from "@/lib/env";

export type DiscoveryLoadState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "ready"; jobs: DiscoveredJob[] };
export type DiscoveryAcceptState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "done"; added: number; skipped: number };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function searchArbeitnowAction(
  _previous: DiscoveryLoadState,
  form: FormData,
): Promise<DiscoveryLoadState> {
  await requireUser();
  if (!env.JOB_DISCOVERY_PROVIDERS.includes("arbeitnow")) {
    return { status: "error", message: "This job source is not enabled." };
  }
  try {
    const result = await createArbeitnowProvider().search({
      query: text(form, "query") || undefined,
      location: text(form, "location") || undefined,
      remote: form.get("remote") === "true" ? true : undefined,
      page: 1,
    });
    return { status: "ready", jobs: result.jobs };
  } catch {
    return { status: "error", message: "The job source could not be reached right now." };
  }
}

export async function acceptDiscoveredJobsAction(
  _previous: DiscoveryAcceptState,
  form: FormData,
): Promise<DiscoveryAcceptState> {
  const user = await requireUser();
  if (!env.JOB_DISCOVERY_PROVIDERS.includes("arbeitnow")) {
    return { status: "error", message: "This job source is not enabled." };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text(form, "jobs"));
  } catch {
    return { status: "error", message: "The search results expired. Search again." };
  }
  const parsed = z.array(discoveredJobSchema).max(100).safeParse(raw);
  if (!parsed.success)
    return { status: "error", message: "The search results are invalid. Search again." };
  const selected = new Set(
    form.getAll("selected").filter((value): value is string => typeof value === "string"),
  );
  let added = 0;
  let skipped = 0;
  for (const [index, job] of parsed.data.entries()) {
    if (!selected.has(String(index))) continue;
    const result = await createMyDiscoveredJob(user, job);
    if (result.ok) added += 1;
    else skipped += 1;
  }
  revalidatePath("/jobs");
  return { status: "done", added, skipped };
}
