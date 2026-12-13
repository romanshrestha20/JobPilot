"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createMyDiscoveredJob } from "@/features/job-intake";
import {
  createDiscoveryProvider,
  DISCOVERY_PROVIDERS,
  discoveredJobSchema,
  type DiscoveredJob,
} from "@/features/job-discovery";
import { createDiscoveryProof, verifyDiscoveryProof } from "@/features/job-discovery/proof";
import { requireUser } from "@/features/identity/server";
import { env } from "@/lib/env";

export type DiscoveryLoadState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "ready"; jobs: Array<DiscoveredJob & { proof: string }> };
export type DiscoveryAcceptState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "done"; added: number; skipped: number };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function searchDiscoveryAction(
  _previous: DiscoveryLoadState,
  form: FormData,
): Promise<DiscoveryLoadState> {
  await requireUser();
  const provider = text(form, "provider");
  if (!DISCOVERY_PROVIDERS.includes(provider as (typeof DISCOVERY_PROVIDERS)[number])) {
    return { status: "error", message: "Choose an approved job source." };
  }
  if (!env.JOB_DISCOVERY_PROVIDERS.includes(provider as "arbeitnow" | "remotive")) {
    return { status: "error", message: "This job source is not enabled." };
  }
  try {
    const result = await createDiscoveryProvider(provider as "arbeitnow" | "remotive").search({
      query: text(form, "query") || undefined,
      location: text(form, "location") || undefined,
      remote: form.get("remote") === "true" ? true : undefined,
      page: 1,
    });
    return {
      status: "ready",
      jobs: result.jobs.map((job) => ({
        ...job,
        proof: createDiscoveryProof(job, env.BETTER_AUTH_SECRET),
      })),
    };
  } catch {
    return { status: "error", message: "The job source could not be reached right now." };
  }
}

export const searchArbeitnowAction = searchDiscoveryAction;

export async function acceptDiscoveredJobsAction(
  _previous: DiscoveryAcceptState,
  form: FormData,
): Promise<DiscoveryAcceptState> {
  const user = await requireUser();
  let raw: unknown;
  try {
    raw = JSON.parse(text(form, "jobs"));
  } catch {
    return { status: "error", message: "The search results expired. Search again." };
  }
  const signedSchema = discoveredJobSchema.extend({ proof: z.string().length(43) });
  const parsed = z.array(signedSchema).max(100).safeParse(raw);
  if (!parsed.success)
    return { status: "error", message: "The search results are invalid. Search again." };
  if (
    parsed.data.some(
      (job) => !env.JOB_DISCOVERY_PROVIDERS.includes(job.provider as "arbeitnow" | "remotive"),
    )
  ) {
    return { status: "error", message: "One of the selected job sources is not enabled." };
  }
  const selected = new Set(
    form.getAll("selected").filter((value): value is string => typeof value === "string"),
  );
  let added = 0;
  let skipped = 0;
  for (const [index, job] of parsed.data.entries()) {
    if (!selected.has(String(index))) continue;
    if (!verifyDiscoveryProof(job, job.proof, env.BETTER_AUTH_SECRET)) {
      return { status: "error", message: "The search results were changed. Search again." };
    }
    const result = await createMyDiscoveredJob(user, job);
    if (result.ok) added += 1;
    else skipped += 1;
  }
  revalidatePath("/jobs");
  return { status: "done", added, skipped };
}
