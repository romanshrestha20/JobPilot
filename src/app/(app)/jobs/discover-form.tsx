"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  acceptDiscoveredJobsAction,
  searchDiscoveryAction,
  type DiscoveryAcceptState,
  type DiscoveryLoadState,
} from "./discover-actions";
import { DISCOVERY_PROVIDERS } from "@/features/job-discovery/types";

export function DiscoverForm() {
  const [loadState, loadAction, loading] = useActionState<DiscoveryLoadState, FormData>(
    searchDiscoveryAction,
    { status: "idle" },
  );
  const [acceptState, acceptAction, accepting] = useActionState<DiscoveryAcceptState, FormData>(
    acceptDiscoveredJobsAction,
    { status: "idle" },
  );
  const jobs = loadState.status === "ready" ? loadState.jobs : [];
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Discover jobs</CardTitle>
          <CardDescription>
            Search Arbeitnow’s Europe-focused public feed, then review before saving.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={loadAction} className="flex flex-wrap items-end gap-3">
            <label
              className="flex min-w-48 flex-1 flex-col gap-1 text-label text-foreground"
              htmlFor="discover-provider"
            >
              Source
              <select
                id="discover-provider"
                name="provider"
                defaultValue="arbeitnow"
                className="h-10 rounded-md border border-input bg-background px-3 text-body-sm"
              >
                {DISCOVERY_PROVIDERS.map((provider) => (
                  <option key={provider} value={provider}>
                    {provider === "arbeitnow" ? "Arbeitnow" : "Remotive"}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="flex min-w-48 flex-1 flex-col gap-1 text-label text-foreground"
              htmlFor="discover-query"
            >
              Keywords
              <Input id="discover-query" name="query" placeholder="backend engineer" />
            </label>
            <label
              className="flex min-w-48 flex-1 flex-col gap-1 text-label text-foreground"
              htmlFor="discover-location"
            >
              Location
              <Input id="discover-location" name="location" placeholder="Finland" />
            </label>
            <label className="flex items-center gap-2 pb-2 text-label text-foreground">
              <input type="checkbox" name="remote" value="true" /> Remote
            </label>
            <Button type="submit" loading={loading}>
              Search
            </Button>
          </form>
          {loadState.status === "error" ? (
            <Alert variant="warning" className="mt-4">
              {loadState.message}
            </Alert>
          ) : null}
        </CardContent>
      </Card>
      {jobs.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Review results</CardTitle>
            <CardDescription>
              Select jobs to save into your normal JobPilot workflow.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={acceptAction} className="flex flex-col gap-4">
              <input type="hidden" name="jobs" value={JSON.stringify(jobs)} readOnly />
              <ul className="flex flex-col gap-3">
                {jobs.map((job, index) => (
                  <li
                    key={`${job.provider}:${job.providerId}`}
                    className="rounded-md border border-border p-3"
                  >
                    <label className="flex gap-3">
                      <input type="checkbox" name="selected" value={index} defaultChecked />
                      <span>
                        <span className="block font-medium text-foreground">{job.title}</span>
                        <span className="block text-body-sm text-muted-foreground">
                          {job.company} · {job.location || "Location not provided"}
                          {job.remote ? " · Remote" : ""}
                        </span>
                        <span className="block text-caption text-muted-foreground">
                          {job.tags.join(" · ")}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <Button type="submit" loading={accepting}>
                Save selected jobs
              </Button>
              {acceptState.status === "error" ? (
                <Alert variant="warning">{acceptState.message}</Alert>
              ) : null}
              {acceptState.status === "done" ? (
                <Alert variant="success">
                  Saved {acceptState.added} job(s).{" "}
                  {acceptState.skipped
                    ? `${acceptState.skipped} skipped as duplicates or invalid.`
                    : ""}
                </Alert>
              ) : null}
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
