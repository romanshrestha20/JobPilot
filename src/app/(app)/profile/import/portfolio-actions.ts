"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { listMyProjects } from "@/features/candidate-profile";
import { requireUser } from "@/features/identity/server";
import { db } from "@/lib/db";
import {
  createPortfolioImportRepository,
  excludeExistingProjects,
  fetchGithubPortfolio,
  githubProfileInput,
  portfolioSuggestionSchema,
  type PortfolioSuggestion,
} from "@/features/portfolio-import";

export type PortfolioLoadState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "ready"; suggestions: PortfolioSuggestion[] };

export type PortfolioAcceptState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "done"; added: number; updated: number; skipped: number };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function loadGithubPortfolioAction(
  _previous: PortfolioLoadState,
  form: FormData,
): Promise<PortfolioLoadState> {
  const user = await requireUser();
  const parsed = githubProfileInput.safeParse(text(form, "username"));
  if (!parsed.success)
    return {
      status: "error",
      message: parsed.error.issues[0]?.message ?? "Invalid GitHub profile.",
    };
  try {
    const [suggestions, existing, imported] = await Promise.all([
      fetchGithubPortfolio(parsed.data),
      listMyProjects(user),
      createPortfolioImportRepository(db).listByUserId(user.id),
    ]);
    const existingSourceIds = new Set(
      imported.map((record) => `${record.source}:${record.sourceId}`),
    );
    return {
      status: "ready",
      suggestions: suggestions.filter(
        (suggestion) =>
          existingSourceIds.has(`${suggestion.source}:${suggestion.sourceId}`) ||
          excludeExistingProjects([suggestion], existing).length > 0,
      ),
    };
  } catch {
    return {
      status: "error",
      message: "GitHub could not be imported right now. Check the profile and try again.",
    };
  }
}

export async function acceptGithubPortfolioAction(
  _previous: PortfolioAcceptState,
  form: FormData,
): Promise<PortfolioAcceptState> {
  const user = await requireUser();
  let raw: unknown;
  try {
    raw = JSON.parse(text(form, "suggestions"));
  } catch {
    return {
      status: "error",
      message: "The import suggestions are no longer valid. Search GitHub again.",
    };
  }
  const parsed = z.array(portfolioSuggestionSchema).max(30).safeParse(raw);
  if (!parsed.success)
    return {
      status: "error",
      message: "The import suggestions are no longer valid. Search GitHub again.",
    };
  const selected = new Set(
    form.getAll("selected").filter((value): value is string => typeof value === "string"),
  );
  const repository = createPortfolioImportRepository(db);
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const [index, suggestion] of parsed.data.entries()) {
    if (!selected.has(String(index))) continue;
    const result = await repository.accept(user.id, suggestion);
    if (result.ok) {
      added += 1;
      continue;
    }
    if (result.reason === "already_imported") {
      const reimported = await repository.reimport(user.id, suggestion);
      if (reimported.ok && reimported.changed) updated += 1;
      else skipped += 1;
    } else skipped += 1;
  }
  revalidatePath("/profile");
  return { status: "done", added, updated, skipped };
}
