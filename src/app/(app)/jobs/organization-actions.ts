"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  addMyJobTag,
  deleteMyJob,
  listMyJobTags,
  removeMyJobTag,
  updateMyJobStatus,
} from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";

const id = z.uuid();
const tag = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\u0000-\u001f\u007f]+$/);

export async function addJobTagAction(form: FormData) {
  const user = await requireUser();
  const jobId = id.safeParse(form.get("jobId"));
  const label = tag.safeParse(form.get("label"));
  if (jobId.success && label.success) await addMyJobTag(user, jobId.data, label.data);
  revalidatePath("/jobs");
}

export async function removeJobTagAction(form: FormData) {
  const user = await requireUser();
  const jobId = id.safeParse(form.get("jobId"));
  const label = tag.safeParse(form.get("label"));
  if (jobId.success && label.success) await removeMyJobTag(user, jobId.data, label.data);
  revalidatePath("/jobs");
}

export async function bulkJobAction(form: FormData) {
  const user = await requireUser();
  const jobIds = form.getAll("jobId").flatMap((value) => {
    const parsed = id.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
  const action = form.get("bulkAction");
  for (const jobId of jobIds) {
    if (action === "delete") await deleteMyJob(user, jobId);
    else if (typeof action === "string") {
      const requestedStatus = action === "archive" ? "withdrawn" : action;
      const status = [
        "saved",
        "applied",
        "interviewing",
        "offered",
        "rejected",
        "withdrawn",
      ].includes(requestedStatus)
        ? (requestedStatus as
            "saved" | "applied" | "interviewing" | "offered" | "rejected" | "withdrawn")
        : null;
      if (status) await updateMyJobStatus(user, jobId, status);
    }
  }
  revalidatePath("/jobs");
}

export async function getTags(user: { id: string }, jobId: string) {
  return listMyJobTags(user, jobId);
}
