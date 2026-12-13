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
import { Select } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import {
  DEADLINE_SOON_DAYS,
  FACET_FIELDS,
  type FacetField,
  type JobFacets,
  JOB_STATUSES,
  JOB_STATUS_LABELS,
  JobStatusBadge,
  listMyJobFacets,
  listMyJobs,
  parseDeadlineFilter,
  parseFacetValue,
  parseFollowUpFilter,
  parseJobStatus,
  parsePage,
  parseSearchQuery,
  TRACKING_LIMITS,
  type JobListFilter,
  listMySavedSearches,
  listMyJobTags,
} from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";
import { SavedSearchForm } from "./saved-search-form";
import { deleteSavedSearchAction } from "./saved-search-actions";
import { bulkJobAction } from "./organization-actions";
import { ExportJobsButton } from "./export-button";
import { JobTagForm } from "./tag-form";

export const metadata = { title: "Saved jobs · JobPilot" };

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const FACET_LABELS: Record<FacetField, string> = {
  company: "Company",
  location: "Location",
  category: "Category",
};

/** `/jobs` URL for a filter and page. Changing the filter never carries a page over. */
function jobsHref(filter: JobListFilter, page?: number) {
  const { status, followUp, deadline, query } = filter;
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (followUp) params.set("followUp", followUp);
  if (deadline) params.set("deadline", deadline);
  for (const field of FACET_FIELDS) {
    const value = filter[field];
    if (value) params.set(field, value);
  }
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
          <div className="flex flex-wrap gap-2">
            <ExportJobsButton />
            <Link href="/jobs/discover" className={buttonVariants({ variant: "secondary" })}>
              Discover jobs
            </Link>
            <Link href="/jobs/new" className={buttonVariants()}>
              Add job
            </Link>
          </div>
        }
      />
      <Suspense fallback={<LoadingState label="Loading your jobs…" />}>
        <JobsContent searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

/** The company, location and category part of a filter (kept when the status changes). */
const facetsOf = (filter: JobListFilter): JobListFilter => ({
  company: filter.company,
  location: filter.location,
  category: filter.category,
});

function Filters({ filter, facets }: { filter: JobListFilter; facets: JobFacets }) {
  const { status, followUp, deadline, query } = filter;
  const grouped = FACET_FIELDS.some((field) => filter[field]);
  const link = (label: string, next: JobListFilter, active: boolean) => (
    <Link
      key={label}
      href={jobsHref({ ...next, ...facetsOf(filter), query })}
      aria-current={active ? "page" : undefined}
      className={buttonVariants({ variant: active ? "primary" : "secondary", size: "sm" })}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Filter by status" className="flex flex-wrap gap-2">
        {link("All", {}, !status && !followUp && !deadline)}
        {JOB_STATUSES.map((value) =>
          link(JOB_STATUS_LABELS[value], { status: value }, status === value),
        )}
        {link("Follow-up due", { followUp: "due" }, followUp === "due")}
        {link("Closing soon", { deadline: "soon" }, deadline === "soon")}
      </nav>
      {/* A plain GET form: the search works without JavaScript and keeps the chosen filter. */}
      <form action="/jobs" method="get" role="search" className="flex flex-wrap items-end gap-2">
        {status ? <input type="hidden" name="status" value={status} /> : null}
        {followUp ? <input type="hidden" name="followUp" value={followUp} /> : null}
        {deadline ? <input type="hidden" name="deadline" value={deadline} /> : null}
        {FACET_FIELDS.map((field) => {
          const options = facets[field];
          const current = filter[field];
          // A value no longer among the options (the last job with it was changed) stays selectable.
          const known = options.some((o) => o.value.toLowerCase() === current?.toLowerCase());
          if (options.length === 0 && !current) return null;
          return (
            <div key={field} className="flex min-w-0 flex-col gap-1.5 sm:w-44">
              <Label htmlFor={`job-filter-${field}`}>{FACET_LABELS[field]}</Label>
              <Select
                id={`job-filter-${field}`}
                name={field}
                defaultValue={
                  options.find((o) => o.value.toLowerCase() === current?.toLowerCase())?.value ??
                  current ??
                  ""
                }
              >
                <option value="">Any</option>
                {current && !known ? <option value={current}>{current}</option> : null}
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.value} ({option.count})
                  </option>
                ))}
              </Select>
            </div>
          );
        })}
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
        {query || grouped ? (
          <Link
            href={jobsHref({ status, followUp, deadline })}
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
    deadline: parseDeadlineFilter(first(params.deadline)),
    query: parseSearchQuery(first(params.q)),
    company: parseFacetValue(first(params.company)),
    location: parseFacetValue(first(params.location)),
    category: parseFacetValue(first(params.category)),
  };
  const { status, followUp, deadline, query } = filter;
  const grouped = FACET_FIELDS.some((field) => filter[field]);
  const [{ jobs, page, hasMore }, facets, savedSearches] = await Promise.all([
    listMyJobs(user, parsePage(first(params.page)), filter),
    listMyJobFacets(user),
    listMySavedSearches(user),
  ]);
  const tagsByJob = new Map(
    await Promise.all(
      jobs.map(
        async (job) =>
          [job.id, (await listMyJobTags(user, job.id)).map((tag) => tag.label)] as const,
      ),
    ),
  );

  // A page past the end (e.g. after switching filter by hand) goes back to the first page.
  if (jobs.length === 0 && page > 1) redirect(jobsHref(filter));

  const deleted = params.deleted === "1" && <Alert variant="success">Job deleted.</Alert>;

  if (jobs.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {deleted}
        <Filters filter={filter} facets={facets} />
        <SavedSearchForm filter={filter} />
        {savedSearches.length ? (
          <section aria-labelledby="saved-searches-heading" className="flex flex-col gap-2">
            <h2 id="saved-searches-heading" className="text-heading-sm text-foreground">
              Saved searches
            </h2>
            <ul className="flex flex-wrap gap-2">
              {savedSearches.map((saved) => {
                const href = jobsHref({
                  status: saved.status as JobListFilter["status"],
                  followUp: saved.followUp as "due" | undefined,
                  deadline: saved.deadline as "soon" | undefined,
                  query: saved.query ?? undefined,
                  company: saved.company ?? undefined,
                  location: saved.location ?? undefined,
                  category: saved.category ?? undefined,
                });
                return (
                  <li
                    key={saved.id}
                    className="flex items-center gap-1 rounded-md border border-border px-2 py-1"
                  >
                    <Link href={href} className="text-body-sm text-foreground hover:underline">
                      {saved.name}
                    </Link>
                    <form action={deleteSavedSearchAction}>
                      <input type="hidden" name="id" value={saved.id} />
                      <button
                        type="submit"
                        className="text-caption text-muted-foreground hover:text-destructive"
                        aria-label={`Delete saved search ${saved.name}`}
                      >
                        ×
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {status || followUp || deadline || query || grouped ? (
          <EmptyState
            title={
              query || grouped
                ? "No jobs match your search"
                : followUp
                  ? "No follow-ups due"
                  : deadline
                    ? "Nothing closing soon"
                    : `No ${JOB_STATUS_LABELS[status!].toLowerCase()} jobs`
            }
            description={
              followUp
                ? "A job appears here from its follow-up date, until it is rejected or withdrawn."
                : deadline
                  ? `Saved jobs you have not applied for yet appear here when their deadline is in the next ${DEADLINE_SOON_DAYS} days.`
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
      <Filters filter={filter} facets={facets} />
      <SavedSearchForm filter={filter} />
      {savedSearches.length ? (
        <section aria-labelledby="saved-searches-heading" className="flex flex-col gap-2">
          <h2 id="saved-searches-heading" className="text-heading-sm text-foreground">
            Saved searches
          </h2>
          <ul className="flex flex-wrap gap-2">
            {savedSearches.map((saved) => {
              const href = jobsHref({
                status: saved.status as JobListFilter["status"],
                followUp: saved.followUp as "due" | undefined,
                deadline: saved.deadline as "soon" | undefined,
                query: saved.query ?? undefined,
                company: saved.company ?? undefined,
                location: saved.location ?? undefined,
                category: saved.category ?? undefined,
              });
              return (
                <li
                  key={saved.id}
                  className="flex items-center gap-1 rounded-md border border-border px-2 py-1"
                >
                  <Link href={href} className="text-body-sm text-foreground hover:underline">
                    {saved.name}
                  </Link>
                  <form action={deleteSavedSearchAction}>
                    <input type="hidden" name="id" value={saved.id} />
                    <button
                      type="submit"
                      className="text-caption text-muted-foreground hover:text-destructive"
                      aria-label={`Delete saved search ${saved.name}`}
                    >
                      ×
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <form
        id="bulk-jobs-form"
        action={bulkJobAction}
        className="flex flex-wrap items-end gap-2 rounded-md border border-border p-3"
      >
        <label className="flex flex-col gap-1 text-label text-foreground" htmlFor="bulk-action">
          Bulk action
          <select
            id="bulk-action"
            name="bulkAction"
            className="h-10 rounded-md border border-border bg-background px-3 text-body"
          >
            <option value="saved">Mark saved</option>
            <option value="applied">Mark applied</option>
            <option value="interviewing">Mark interviewing</option>
            <option value="offered">Mark offered</option>
            <option value="rejected">Mark rejected</option>
            <option value="withdrawn">Mark withdrawn</option>
            <option value="archive">Archive</option>
            <option value="delete">Delete</option>
          </select>
        </label>
        <Button type="submit" variant="secondary">
          Apply to selected
        </Button>
        <span className="text-caption text-muted-foreground">Select jobs below.</span>
      </form>
      <ul className="flex flex-col gap-6">
        {jobs.map((job) => (
          <li key={job.id}>
            <Card>
              <CardContent className="flex flex-col gap-1 wrap-anywhere">
                <label className="flex items-center gap-2 text-caption text-muted-foreground">
                  <input type="checkbox" name="jobId" value={job.id} form="bulk-jobs-form" />
                  Select for bulk action
                </label>
                <h2 className="text-h3">
                  <Link href={`/jobs/${job.id}`} className="underline-offset-4 hover:underline">
                    {job.title}
                  </Link>
                </h2>
                <p className="text-body text-foreground">
                  <Link
                    href={jobsHref({ company: job.company })}
                    className="underline-offset-4 hover:underline"
                    aria-label={`Show jobs at ${job.company}`}
                  >
                    {job.company}
                  </Link>
                  {job.category ? (
                    <span className="text-muted-foreground"> · {job.category}</span>
                  ) : null}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <JobStatusBadge status={job.status} />
                  <p className="text-body-sm text-muted-foreground">
                    {[
                      job.location,
                      `Saved ${job.createdAt.toLocaleDateString("en", { dateStyle: "medium" })}`,
                      job.appliedOn ? `Applied ${formatDay(job.appliedOn)}` : null,
                      job.followUpOn ? `Follow up ${formatDay(job.followUpOn)}` : null,
                      job.deadlineOn ? `Apply by ${formatDay(job.deadlineOn)}` : null,
                      job.importSource ? `Imported from ${job.importSource}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <JobTagForm jobId={job.id} tags={tagsByJob.get(job.id) ?? []} />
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
