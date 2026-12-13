import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageShell } from "@/components/layout/page-shell";
import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { getMyDashboard } from "@/features/dashboard";
import { JOB_STATUS_LABELS } from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";

export default async function Home() {
  const user = await requireUser();
  const stats = await getMyDashboard(user);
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
    </PageShell>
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
