"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  acceptGithubPortfolioAction,
  loadGithubPortfolioAction,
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
            <label
              className="flex min-w-64 flex-1 flex-col gap-1 text-label text-foreground"
              htmlFor="github-username"
            >
              GitHub username or profile URL
              <input
                id="github-username"
                name="username"
                required
                className="h-10 rounded-md border border-border bg-background px-3 text-body"
                placeholder="octocat"
              />
            </label>
            <Button type="submit" loading={loading}>
              Find projects
            </Button>
          </form>
          {loadState.status === "error" ? (
            <Alert variant="warning" className="mt-4">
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
                ? "Choose projects to add or update in your profile."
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
                <ul className="flex flex-col gap-3">
                  {suggestions.map((suggestion, index) => (
                    <li
                      key={`${suggestion.source}:${suggestion.sourceId}`}
                      className="rounded-md border border-border p-3"
                    >
                      <label className="flex gap-3">
                        <input type="checkbox" name="selected" value={index} defaultChecked />
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="font-medium text-foreground">{suggestion.name}</span>
                          {suggestion.description ? (
                            <span className="text-body-sm text-muted-foreground">
                              {suggestion.description}
                            </span>
                          ) : null}
                          <span className="text-caption text-muted-foreground">
                            {suggestion.skills.join(" · ") || "No detected technologies"}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <Button type="submit" loading={accepting}>
                  Add or update selected projects
                </Button>
                {acceptState.status === "error" ? (
                  <Alert variant="warning">{acceptState.message}</Alert>
                ) : null}
                {acceptState.status === "done" ? (
                  <Alert variant="success">
                    Added {acceptState.added} project(s) and updated {acceptState.updated}.{" "}
                    {acceptState.skipped ? `${acceptState.skipped} left unchanged.` : ""}
                  </Alert>
                ) : null}
              </form>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
