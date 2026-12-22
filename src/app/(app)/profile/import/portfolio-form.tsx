"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { linkClass } from "@/components/ui/link";
import {
  acceptGithubPortfolioAction,
  loadGithubPortfolioAction,
  type PortfolioReviewSuggestion,
  type PortfolioAcceptState,
  type PortfolioLoadState,
} from "./portfolio-actions";

const initialLoad: PortfolioLoadState = { status: "idle" };
const initialAccept: PortfolioAcceptState = { status: "idle" };

export function PortfolioImportForm() {
  const [loadState, loadAction, loading] = useActionState(loadGithubPortfolioAction, initialLoad);
  const [acceptState, acceptAction, accepting] = useActionState(
    acceptGithubPortfolioAction,
    initialAccept,
  );
  const suggestions = loadState.status === "ready" ? loadState.suggestions : [];

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Import from GitHub</CardTitle>
          <CardDescription>
            Only public repository metadata is read. Nothing is added until you review it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={loadAction} className="flex flex-wrap items-end gap-3">
            <FormField
              id="github-username"
              label="GitHub username or profile URL"
              hint="Public repository metadata only; GitHub content is never fetched."
              className="min-w-64 flex-1"
            >
              {(control) => (
                <Input
                  {...control}
                  name="username"
                  required
                  placeholder="octocat"
                  autoComplete="off"
                />
              )}
            </FormField>
            <Button type="submit" loading={loading}>
              Find projects
            </Button>
          </form>
          {loadState.status === "error" ? (
            <Alert variant="warning" className="mt-4" role="alert">
              {loadState.message}
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      {loadState.status === "ready" ? (
        <Card>
          <CardHeader>
            <CardTitle>Review GitHub projects</CardTitle>
            <CardDescription>
              {suggestions.length
                ? "Review each repository, edit the details you want to keep, then select only the projects to add or update."
                : "No projects were found."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {suggestions.length ? (
              <form action={acceptAction} className="flex flex-col gap-4">
                <input
                  type="hidden"
                  name="suggestions"
                  value={JSON.stringify(suggestions)}
                  readOnly
                />
                <ul className="flex flex-col gap-4" aria-label="GitHub project suggestions">
                  {suggestions.map((suggestion, index) => (
                    <ProjectSuggestionCard
                      key={`${suggestion.source}:${suggestion.sourceId}`}
                      suggestion={suggestion}
                      index={index}
                    />
                  ))}
                </ul>
                <Button type="submit" loading={accepting}>
                  {accepting ? "Applying…" : "Apply selected projects"}
                </Button>
                {acceptState.status === "error" ? (
                  <Alert variant="destructive" role="alert">
                    {acceptState.message}
                  </Alert>
                ) : null}
                {acceptState.status === "done" ? (
                  <div className="flex flex-col gap-2" role="status" aria-live="polite">
                    <Alert
                      variant={
                        acceptState.conflicts || acceptState.duplicates ? "warning" : "success"
                      }
                    >
                      Added {acceptState.added} project(s) and updated {acceptState.updated}.{" "}
                      {acceptState.skipped ? `${acceptState.skipped} left unchanged. ` : ""}
                      {acceptState.duplicates
                        ? `${acceptState.duplicates} matched existing projects. `
                        : ""}
                      {acceptState.conflicts
                        ? `${acceptState.conflicts} could not be applied.`
                        : ""}
                    </Alert>
                    <Link href="/profile#projects" className={linkClass}>
                      Review projects on your profile
                    </Link>
                  </div>
                ) : null}
              </form>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function ProjectSuggestionCard({
  suggestion,
  index,
}: {
  suggestion: PortfolioReviewSuggestion;
  index: number;
}) {
  const matchTone =
    suggestion.match.kind === "new"
      ? "success"
      : suggestion.match.kind === "already-imported"
        ? "info"
        : "warning";
  const matchLabel =
    suggestion.match.kind === "new"
      ? "New project"
      : suggestion.match.kind === "already-imported"
        ? "Previously imported · update available"
        : "Possible duplicate · compare before adding";
  const current = suggestion.match.current;
  return (
    <li className="rounded-lg border border-border bg-card p-4 shadow-sm">
      <fieldset className="flex flex-col gap-4">
        <legend className="sr-only">GitHub project suggestion {index + 1}</legend>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Checkbox
            name="selected"
            value={index}
            label={
              suggestion.match.kind === "already-imported" ? "Review update" : "Add this project"
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={matchTone}>{matchLabel}</Badge>
            <Badge tone="tag">GitHub</Badge>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-md bg-muted p-3">
            <p className="text-eyebrow text-muted-foreground">CURRENT PROFILE</p>
            {current ? (
              <div className="mt-2 space-y-1 text-body-sm">
                <p className="font-medium">{current.name}</p>
                <p className="text-muted-foreground">
                  {current.description || "No description saved."}
                </p>
                <p className="break-all text-caption text-muted-foreground">
                  {current.url || "No project link saved."}
                </p>
              </div>
            ) : (
              <p className="mt-2 text-body-sm text-muted-foreground">No matching project found.</p>
            )}
          </div>
          <div className="space-y-3">
            <p className="text-eyebrow text-primary-strong">SUGGESTED FROM GITHUB</p>
            <FormField id={`github-${index}-name`} label="Project name">
              {(control) => (
                <Input
                  {...control}
                  name={`suggestion.${index}.name`}
                  defaultValue={suggestion.name}
                />
              )}
            </FormField>
            <FormField id={`github-${index}-description`} label="Description">
              {(control) => (
                <Textarea
                  {...control}
                  name={`suggestion.${index}.description`}
                  defaultValue={suggestion.description ?? ""}
                  rows={3}
                />
              )}
            </FormField>
            <FormField id={`github-${index}-contribution`} label="Your contribution">
              {(control) => (
                <Input
                  {...control}
                  name={`suggestion.${index}.contribution`}
                  defaultValue={suggestion.contribution ?? ""}
                />
              )}
            </FormField>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-caption text-muted-foreground">
          <span>
            {suggestion.skills.length
              ? `Technologies: ${suggestion.skills.join(" · ")}`
              : "No detected technologies"}
            {suggestion.sourceUpdatedAt
              ? ` · Updated ${new Date(suggestion.sourceUpdatedAt).toLocaleDateString("en", { dateStyle: "medium" })}`
              : ""}
          </span>
          <a
            href={suggestion.sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-primary-strong underline underline-offset-4"
          >
            View GitHub source
          </a>
        </div>
      </fieldset>
    </li>
  );
}
