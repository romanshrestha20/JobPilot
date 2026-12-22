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
import { createPortfolioProof, verifyPortfolioProof } from "@/features/portfolio-import/proof";
import { env } from "@/lib/env";

export type PortfolioLoadState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "ready"; suggestions: PortfolioReviewSuggestion[] };

export type PortfolioReviewSuggestion = PortfolioSuggestion & {
  proof: string;
  match: {
    kind: "new" | "already-imported" | "possible-duplicate";
    current: { name: string; description: string | null; url: string | null } | null;
  };
};

export type PortfolioAcceptState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "done";
      added: number;
      updated: number;
      skipped: number;
      conflicts: number;
      duplicates: number;
    };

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
    const existingById = new Map(existing.map((project) => [project.id, project]));
    const importedBySource = new Map(
      imported.map((record) => [
        `${record.source}:${record.sourceId}`,
        existingById.get(record.projectId) ?? null,
      ]),
    );
    return {
      status: "ready",
      suggestions: suggestions.map((suggestion) => {
        const sourceKey = `${suggestion.source}:${suggestion.sourceId}`;
        const importedProject = importedBySource.get(sourceKey);
        const duplicateProject =
          excludeExistingProjects([suggestion], existing).length === 0
            ? existing.find(
                (project) =>
                  project.name.trim().toLowerCase() === suggestion.name.trim().toLowerCase() ||
                  (project.url &&
                    project.url.replace(/\/$/, "") === suggestion.sourceUrl.replace(/\/$/, "")),
              )
            : undefined;
        return {
          ...suggestion,
          proof: createPortfolioProof(suggestion, env.BETTER_AUTH_SECRET),
          match: {
            kind: existingSourceIds.has(sourceKey)
              ? "already-imported"
              : duplicateProject
                ? "possible-duplicate"
                : "new",
            current:
              (importedProject ?? duplicateProject)
                ? {
                    name: (importedProject ?? duplicateProject)!.name,
                    description: (importedProject ?? duplicateProject)!.description,
                    url: (importedProject ?? duplicateProject)!.url,
                  }
                : null,
          },
        };
      }),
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
  const signedSchema = portfolioSuggestionSchema.extend({ proof: z.string().length(43) });
  const parsed = z.array(signedSchema).max(30).safeParse(raw);
  if (!parsed.success)
    return {
      status: "error",
      message: "The import suggestions are no longer valid. Search GitHub again.",
    };
  const selected = new Set(
    form.getAll("selected").filter((value): value is string => typeof value === "string"),
  );
  if (selected.size === 0) {
    return { status: "error", message: "Select at least one project to apply, or search again." };
  }
  const repository = createPortfolioImportRepository(db);
  let added = 0;
  let updated = 0;
  let skipped = 0;
  let conflicts = 0;
  let duplicates = 0;
  for (const [index, suggestion] of parsed.data.entries()) {
    if (!selected.has(String(index))) continue;
    if (!verifyPortfolioProof(suggestion, suggestion.proof, env.BETTER_AUTH_SECRET)) {
      return {
        status: "error",
        message: "The import suggestions were changed. Search GitHub again.",
      };
    }
    const edited = portfolioEditSchema.safeParse({
      ...suggestion,
      name: text(form, `suggestion.${index}.name`) || suggestion.name,
      description: nullableText(form, `suggestion.${index}.description`, suggestion.description),
      contribution: nullableText(form, `suggestion.${index}.contribution`, suggestion.contribution),
    });
    if (!edited.success) {
      conflicts += 1;
      continue;
    }
    const result = await repository.accept(user.id, edited.data);
    if (result.ok) {
      added += 1;
      continue;
    }
    if (result.reason === "already_imported") {
      const reimported = await repository.reimport(user.id, edited.data);
      if (reimported.ok && reimported.changed) updated += 1;
      else skipped += 1;
    } else if (result.reason === "duplicate_project") {
      duplicates += 1;
    } else {
      conflicts += 1;
    }
  }
  revalidatePath("/profile");
  return { status: "done", added, updated, skipped, conflicts, duplicates };
}

const nullableText = (form: FormData, key: string, fallback: string | null) => {
  const value = form.get(key);
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed || null;
};

const portfolioEditSchema = portfolioSuggestionSchema.extend({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1_000).nullable(),
  contribution: z.string().trim().max(500).nullable(),
});
