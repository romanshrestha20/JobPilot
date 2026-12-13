"use server";

import { revalidatePath } from "next/cache";
import {
  createMySavedSearch,
  removeMySavedSearch,
  savedSearchInputSchema,
} from "@/features/job-intake/saved-search";
import { requireUser } from "@/features/identity/server";

export type SavedSearchActionState =
  { status: "idle" } | { status: "error"; message: string } | { status: "done" };

const value = (form: FormData, key: string) => {
  const raw = form.get(key);
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
};

export async function saveSearchAction(
  _previous: SavedSearchActionState,
  form: FormData,
): Promise<SavedSearchActionState> {
  const user = await requireUser();
  const parsed = savedSearchInputSchema.safeParse({
    name: value(form, "name") ?? "",
    query: value(form, "query"),
    status: value(form, "status"),
    followUp: value(form, "followUp"),
    deadline: value(form, "deadline"),
    company: value(form, "company"),
    location: value(form, "location"),
    category: value(form, "category"),
  });
  if (!parsed.success)
    return {
      status: "error",
      message: parsed.error.issues[0]?.message ?? "Enter a valid search name.",
    };
  try {
    await createMySavedSearch(user, parsed.data);
    revalidatePath("/jobs");
    return { status: "done" };
  } catch (error) {
    if (error instanceof Error && error.name === "DatabaseError") {
      return { status: "error", message: "A saved search with that name already exists." };
    }
    return { status: "error", message: "The search could not be saved." };
  }
}

export async function deleteSavedSearchAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const id = form.get("id");
  if (typeof id === "string") await removeMySavedSearch(user, id);
  revalidatePath("/jobs");
}
