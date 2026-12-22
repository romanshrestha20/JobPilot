import { Suspense } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageShell } from "@/components/layout/page-shell";
import { PageHeader } from "@/components/layout/page-header";
import { LoadingState } from "@/components/layout/loading-state";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { getMyDashboard } from "@/features/dashboard";
import { JOB_STATUS_LABELS } from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";

export const instant = false;

export default async function Home({
  searchParams,
}: {
  searchParams?: Promise<{ onboarding?: string }>;
}) {
  const query = await searchParams;
  return (
    <PageShell>
      <PageHeader
        title="Job search dashboard"
        description="A focused view of the applications, follow-ups, and interviews that need your attention."
        actions={
          <Link href="/jobs/new" className={buttonVariants()}>
            Add a job
          </Link>
        }
      />
      <Suspense fallback={<LoadingState label="Loading your dashboard…" />}>
        <DashboardContent onboardingCompleted={query?.onboarding === "complete"} />
      </Suspense>
    </PageShell>
  );
}

async function DashboardContent({ onboardingCompleted }: { onboardingCompleted: boolean }) {
  const user = await requireUser();
  const stats = await getMyDashboard(user);
  return (
    <>
      {onboardingCompleted ? (
        <Alert variant="success" className="mb-6">
          Your profile is saved. Use the dashboard to choose the next job-search action.
        </Alert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric title="Saved jobs" value={stats.totalJobs} href="/jobs" />
        <Metric title="Follow-ups due" value={stats.followUpsDue} href="/jobs?followUp=due" />
        <Metric title="Closing soon" value={stats.deadlinesSoon} href="/jobs?deadline=soon" />
        <Metric
          title="Upcoming interviews"
          value={stats.upcomingInterviews}
          href="/jobs?status=interviewing"
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Application pipeline</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {Object.entries(JOB_STATUS_LABELS).map(([status, label]) => (
              <Link
                key={status}
                href={`/jobs?status=${status}`}
                className="rounded-md border border-border p-3 hover:bg-accent"
              >
                <span className="block text-caption text-muted-foreground">{label}</span>
                <span className="text-heading-sm text-foreground">
                  {stats.statusCounts[status] ?? 0}
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Upcoming interviews</CardTitle>
          </CardHeader>
          <CardContent>
            {stats.interviewQueue.length ? (
              <ul className="flex flex-col gap-3">
                {stats.interviewQueue.map((interview) => (
                  <li key={`${interview.jobId}:${interview.scheduledOn}:${interview.kind}`}>
                    <Link
                      href={`/jobs/${interview.jobId}`}
                      className="block rounded-md border border-border p-3 hover:bg-accent"
                    >
                      <span className="block font-medium text-foreground">{interview.title}</span>
                      <span className="block text-body-sm text-muted-foreground">
                        {interview.company} · {interview.scheduledOn} · {interview.kind}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm text-muted-foreground">No upcoming interviews.</p>
            )}
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Conversion</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-3 text-center">
            <InsightMetric label="Applied" value={`${stats.conversion.applicationRate}%`} />
            <InsightMetric label="Interview" value={`${stats.conversion.interviewRate}%`} />
            <InsightMetric label="Offer" value={`${stats.conversion.offerRate}%`} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Last 7 days</CardTitle>
          </CardHeader>
          <CardContent>
            <div
              className="grid grid-cols-7 items-end gap-2"
              aria-label="Jobs added in the last 7 days"
            >
              {stats.weeklyActivity.map((day) => (
                <div key={day.day} className="flex flex-col items-center gap-1">
                  <span className="text-caption text-muted-foreground">{day.added}</span>
                  <span
                    className="w-full rounded-sm bg-primary"
                    style={{ height: `${Math.max(4, Math.min(64, day.added * 12))}px` }}
                    aria-hidden="true"
                  />
                  <span className="text-[10px] text-muted-foreground">{day.day.slice(5)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recommended next actions</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {stats.recommendedActions.map((action) => (
                <li key={action.href}>
                  <Link href={action.href} className="text-body-sm text-primary underline">
                    {action.label}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Most requested skills</CardTitle>
        </CardHeader>
        <CardContent>
          {stats.requestedSkills.length ? (
            <div className="flex flex-wrap gap-2">
              {stats.requestedSkills.map((skill) => (
                <span
                  key={skill.name}
                  className="rounded-full border border-border px-3 py-1 text-body-sm"
                >
                  {skill.name} · {skill.count}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-body-sm text-muted-foreground">
              Analyze a few jobs to see the skills employers request most often.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recently added</CardTitle>
        </CardHeader>
        <CardContent>
          {stats.recentJobs.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {stats.recentJobs.map((job) => (
                <li key={job.id}>
                  <Link
                    href={`/jobs/${job.id}`}
                    className="block rounded-md border border-border p-3 hover:bg-accent"
                  >
                    <span className="block font-medium text-foreground">{job.title}</span>
                    <span className="block text-body-sm text-muted-foreground">
                      {job.company} ·{" "}
                      {JOB_STATUS_LABELS[job.status as keyof typeof JOB_STATUS_LABELS] ??
                        job.status}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-muted-foreground">
              Add your first job to start building your dashboard.
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function Metric({ title, value, href }: { title: string; value: number; href: string }) {
  return (
    <Link
      href={href}
      className="rounded-lg border border-border bg-card p-4 shadow-sm hover:bg-accent"
    >
      <span className="block text-caption text-muted-foreground">{title}</span>
      <span className="text-display-sm text-foreground">{value}</span>
    </Link>
  );
}

function InsightMetric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className="block text-caption text-muted-foreground">{label}</span>
      <span className="text-heading-sm text-foreground">{value}</span>
    </div>
  );
}
