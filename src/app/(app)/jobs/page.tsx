import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoadingState } from "@/components/layout/loading-state";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  JOB_STATUSES,
  JOB_STATUS_LABELS,
  JobStatusBadge,
  listMyJobs,
  parseFollowUpFilter,
  parseJobStatus,
  parsePage,
  parseSearchQuery,
  TRACKING_LIMITS,
  type JobListFilter,
} from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";

export const metadata = { title: "Saved jobs · JobPilot" };

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** `/jobs` URL for a filter and page. Changing the filter never carries a page over. */
function jobsHref({ status, followUp, query }: JobListFilter, page?: number) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (followUp) params.set("followUp", followUp);
  if (query) params.set("q", query);
  if (page && page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/jobs?${search}` : "/jobs";
}

const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });

export default function JobsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <PageShell>
      <PageHeader
        title="Saved jobs"
        actions={
          <Link href="/jobs/new" className={buttonVariants()}>
            Add job
          </Link>
        }
      />
      <Suspense fallback={<LoadingState label="Loading your jobs…" />}>
        <JobsContent searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

function Filters({ filter }: { filter: JobListFilter }) {
  const { status, followUp, query } = filter;
  const link = (label: string, next: JobListFilter, active: boolean) => (
    <Link
      key={label}
      href={jobsHref({ ...next, query })}
      aria-current={active ? "page" : undefined}
      className={buttonVariants({ variant: active ? "primary" : "secondary", size: "sm" })}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Filter by status" className="flex flex-wrap gap-2">
        {link("All", {}, !status && !followUp)}
        {JOB_STATUSES.map((value) =>
          link(JOB_STATUS_LABELS[value], { status: value }, status === value),
        )}
        {link("Follow-up due", { followUp: "due" }, followUp === "due")}
      </nav>
      {/* A plain GET form: the search works without JavaScript and keeps the chosen filter. */}
      <form action="/jobs" method="get" role="search" className="flex flex-wrap items-end gap-2">
        {status ? <input type="hidden" name="status" value={status} /> : null}
        {followUp ? <input type="hidden" name="followUp" value={followUp} /> : null}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-sm">
          <Label htmlFor="job-search">Search saved jobs</Label>
          <Input
            id="job-search"
            type="search"
            name="q"
            placeholder="Title or company"
            defaultValue={query ?? ""}
            maxLength={TRACKING_LIMITS.searchQuery}
          />
        </div>
        <Button type="submit" variant="secondary">
          Search
        </Button>
        {query ? (
          <Link
            href={jobsHref({ status, followUp })}
            className={buttonVariants({ variant: "ghost" })}
          >
            Clear search
          </Link>
        ) : null}
      </form>
    </div>
  );
}

// Reads the session, so it streams in behind the Suspense boundary (Cache Components).
async function JobsContent({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await searchParams;
  // An unknown ?status= is treated as "all", never passed to the database.
  // The filter is built field by field from parsed values; it is the only thing passed on.
  const filter: JobListFilter = {
    status: parseJobStatus(first(params.status)),
    followUp: parseFollowUpFilter(first(params.followUp)),
    query: parseSearchQuery(first(params.q)),
  };
  const { status, followUp, query } = filter;
  const { jobs, page, hasMore } = await listMyJobs(user, parsePage(first(params.page)), filter);

  // A page past the end (e.g. after switching filter by hand) goes back to the first page.
  if (jobs.length === 0 && page > 1) redirect(jobsHref(filter));

  const deleted = params.deleted === "1" && <Alert variant="success">Job deleted.</Alert>;

  if (jobs.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {deleted}
        <Filters filter={filter} />
        {status || followUp || query ? (
          <EmptyState
            title={
              query
                ? "No jobs match your search"
                : followUp
                  ? "No follow-ups due"
                  : `No ${JOB_STATUS_LABELS[status!].toLowerCase()} jobs`
            }
            description={
              followUp
                ? "A job appears here from its follow-up date, until it is rejected or withdrawn."
                : "Change a job's status from its page, or show every job."
            }
            action={
              <Link href={jobsHref({})} className={buttonVariants({ variant: "secondary" })}>
                Show all jobs
              </Link>
            }
          />
        ) : (
          <EmptyState
            title="No saved jobs yet"
            description="Paste a job posting to keep it here with its full description."
            action={
              <Link href="/jobs/new" className={buttonVariants()}>
                Add your first job
              </Link>
            }
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {deleted}
      <Filters filter={filter} />
      <ul className="flex flex-col gap-6">
        {jobs.map((job) => (
          <li key={job.id}>
            <Card>
              <CardContent className="flex flex-col gap-1 wrap-anywhere">
                <h2 className="text-h3">
                  <Link href={`/jobs/${job.id}`} className="underline-offset-4 hover:underline">
                    {job.title}
                  </Link>
                </h2>
                <p className="text-body text-foreground">{job.company}</p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <JobStatusBadge status={job.status} />
                  <p className="text-body-sm text-muted-foreground">
                    {[
                      job.location,
                      `Saved ${job.createdAt.toLocaleDateString("en", { dateStyle: "medium" })}`,
                      job.appliedOn ? `Applied ${formatDay(job.appliedOn)}` : null,
                      job.followUpOn ? `Follow up ${formatDay(job.followUpOn)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
      {(page > 1 || hasMore) && (
        <nav aria-label="Pagination" className="flex items-center justify-between">
          {page > 1 ? (
            <Link
              href={jobsHref(filter, page - 1)}
              className={buttonVariants({ variant: "secondary" })}
            >
              Newer
            </Link>
          ) : (
            <span />
          )}
          {hasMore ? (
            <Link
              href={jobsHref(filter, page + 1)}
              className={buttonVariants({ variant: "secondary" })}
            >
              Older
            </Link>
          ) : null}
        </nav>
      )}
    </div>
  );
}
