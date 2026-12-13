import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LoadingState } from "@/components/layout/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DeleteJobForm,
  JOB_SOURCE_LABELS,
  JobStatusBadge,
  JobStatusForm,
  InterviewsSection,
  NotesSection,
  StatusHistory,
  TrackingDatesForm,
  getMyJob,
  getMyJobTracking,
} from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";
import { linkClass } from "@/components/ui/link";
import { AnalysisPanel } from "./_analysis/analysis-panel";
import { DraftsPanel } from "./_drafts/drafts-panel";
import { MatchPanel } from "./_analysis/match-panel";

export const metadata = { title: "Job · JobPilot" };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export default function JobPage({ params, searchParams }: Props) {
  return (
    <PageShell width="wide">
      <Suspense fallback={<LoadingState label="Loading job…" />}>
        <JobContent params={params} searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

async function JobContent({ params, searchParams }: Props) {
  const user = await requireUser();
  const { id } = await params;
  const { saved, updated } = await searchParams;
  // Scoped to the signed-in user in SQL; a missing and a foreign job are both a plain 404.
  const job = await getMyJob(user, id);
  if (!job) notFound();
  const tracking = await getMyJobTracking(user, job.id);

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "My jobs", href: "/jobs" }, { label: job.title }]}
        title={job.title}
        description={[job.company, job.location].filter(Boolean).join(" · ")}
        actions={
          <Link href={`/jobs/${job.id}/edit`} className={buttonVariants()}>
            Edit job
          </Link>
        }
      />
      {(saved === "1" || updated === "1") && (
        <div className="mb-6">
          <Alert variant="success">{updated === "1" ? "Job updated." : "Job saved."}</Alert>
        </div>
      )}
      {/* One column up to xl; from xl the job sits beside its analysis and match. */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-6">
              <section aria-labelledby="status-heading" className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="status-heading" className="text-h2">
                    Application status
                  </h2>
                  <JobStatusBadge status={job.status} />
                </div>
                <JobStatusForm jobId={job.id} status={job.status} />
              </section>
              <dl className="grid gap-2 text-body sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-4">
                <dt className="text-muted-foreground">Saved</dt>
                <dd>
                  {job.createdAt.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}
                </dd>
                {job.updatedAt.getTime() - job.createdAt.getTime() > 1000 ? (
                  <>
                    <dt className="text-muted-foreground">Updated</dt>
                    <dd>
                      {job.updatedAt.toLocaleString("en", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </dd>
                  </>
                ) : null}
                {job.deadlineOn ? (
                  <>
                    <dt className="text-muted-foreground">Application deadline</dt>
                    <dd>
                      {new Date(`${job.deadlineOn}T00:00:00Z`).toLocaleDateString("en", {
                        dateStyle: "medium",
                        timeZone: "UTC",
                      })}
                    </dd>
                  </>
                ) : null}
                {job.category ? (
                  <>
                    <dt className="text-muted-foreground">Category</dt>
                    <dd className="wrap-anywhere">
                      <Link
                        href={`/jobs?category=${encodeURIComponent(job.category)}`}
                        className={linkClass}
                      >
                        {job.category}
                      </Link>
                    </dd>
                  </>
                ) : null}
                {job.importSource && job.importedAt ? (
                  <>
                    <dt className="text-muted-foreground">Imported</dt>
                    <dd>
                      From{" "}
                      {job.importSource === "arbeitnow"
                        ? "Arbeitnow"
                        : job.importSource === "remotive"
                          ? "Remotive"
                          : JOB_SOURCE_LABELS[job.importSource]}{" "}
                      on{" "}
                      {job.importedAt.toLocaleDateString("en", {
                        dateStyle: "medium",
                        timeZone: "UTC",
                      })}
                      . This is your copy: check it against the original posting and edit it if the
                      posting changed.
                    </dd>
                  </>
                ) : null}
                {job.sourceUrl ? (
                  <>
                    <dt className="text-muted-foreground">Original posting</dt>
                    <dd className="wrap-anywhere">
                      <a
                        href={job.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className={linkClass}
                      >
                        {job.sourceUrl}
                      </a>
                    </dd>
                  </>
                ) : null}
              </dl>
              <section aria-labelledby="description-heading" className="flex flex-col gap-3">
                <h2 id="description-heading" className="text-h2">
                  Description
                </h2>
                {/* Untrusted text: rendered as plain text (React escapes it), never as HTML. */}
                <p className="whitespace-pre-wrap wrap-anywhere text-body leading-7">
                  {job.description}
                </p>
              </section>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-6">
              <section aria-labelledby="tracking-heading" className="flex flex-col gap-3">
                <h2 id="tracking-heading" className="text-h2">
                  Dates
                </h2>
                <TrackingDatesForm
                  jobId={job.id}
                  appliedOn={job.appliedOn}
                  followUpOn={job.followUpOn}
                />
              </section>
              <section aria-labelledby="interviews-heading" className="flex flex-col gap-3">
                <h2 id="interviews-heading" className="text-h2">
                  Interviews
                </h2>
                <InterviewsSection jobId={job.id} interviews={tracking.interviews} />
              </section>
              <section aria-labelledby="notes-heading" className="flex flex-col gap-3">
                <h2 id="notes-heading" className="text-h2">
                  Notes
                </h2>
                <NotesSection jobId={job.id} notes={tracking.notes} />
              </section>
              <section aria-labelledby="history-heading" className="flex flex-col gap-3">
                <h2 id="history-heading" className="text-h2">
                  Status history
                </h2>
                <StatusHistory history={tracking.history} />
              </section>
            </CardContent>
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardContent>
              <Suspense fallback={<LoadingState label="Loading analysis…" />}>
                <AnalysisPanel userId={user.id} jobId={job.id} />
              </Suspense>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <Suspense fallback={<LoadingState label="Loading match…" />}>
                <MatchPanel userId={user.id} jobId={job.id} />
              </Suspense>
            </CardContent>
          </Card>
        </div>
      </div>
      <Card className="mt-6">
        <CardContent>
          <Suspense fallback={<LoadingState label="Loading drafts…" />}>
            <DraftsPanel userId={user.id} jobId={job.id} />
          </Suspense>
        </CardContent>
      </Card>
      <div className="mt-6">
        <DeleteJobForm jobId={job.id} />
      </div>
    </>
  );
}
