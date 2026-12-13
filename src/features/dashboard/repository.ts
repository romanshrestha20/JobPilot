import { and, asc, count, eq, gte, isNotNull, lte, ne, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { applicationInterview, jobPosting } from "@/features/job-intake/schema";
import { guardRepository } from "@/lib/db-error";

export type DashboardStats = {
  totalJobs: number;
  statusCounts: Record<string, number>;
  followUpsDue: number;
  deadlinesSoon: number;
  upcomingInterviews: number;
  recentJobs: Array<{
    id: string;
    title: string;
    company: string;
    status: string;
    createdAt: Date;
  }>;
  interviewQueue: Array<{
    jobId: string;
    title: string;
    company: string;
    scheduledOn: string;
    kind: string;
  }>;
  weeklyActivity: Array<{ day: string; added: number }>;
  conversion: {
    applied: number;
    interviewing: number;
    offered: number;
    applicationRate: number;
    interviewRate: number;
    offerRate: number;
  };
  requestedSkills: Array<{ name: string; count: number }>;
  recommendedActions: Array<{ label: string; href: string }>;
};

export function createDashboardRepository(db: PostgresJsDatabase) {
  return guardRepository({
    async getForUser(userId: string): Promise<DashboardStats> {
      const [
        total,
        statuses,
        followUps,
        deadlines,
        interviews,
        recent,
        interviewQueue,
        weekly,
        skills,
      ] = await Promise.all([
        db.select({ count: count() }).from(jobPosting).where(eq(jobPosting.userId, userId)),
        db
          .select({ status: jobPosting.status, count: count() })
          .from(jobPosting)
          .where(eq(jobPosting.userId, userId))
          .groupBy(jobPosting.status),
        db
          .select({ count: count() })
          .from(jobPosting)
          .where(
            and(
              eq(jobPosting.userId, userId),
              isNotNull(jobPosting.followUpOn),
              lte(jobPosting.followUpOn, sql`CURRENT_DATE`),
              ne(jobPosting.status, "rejected"),
              ne(jobPosting.status, "withdrawn"),
            ),
          ),
        db
          .select({ count: count() })
          .from(jobPosting)
          .where(
            and(
              eq(jobPosting.userId, userId),
              eq(jobPosting.status, "saved"),
              isNotNull(jobPosting.deadlineOn),
              gte(jobPosting.deadlineOn, sql`CURRENT_DATE`),
              lte(jobPosting.deadlineOn, sql`CURRENT_DATE + INTERVAL '14 days'`),
            ),
          ),
        db
          .select({ count: count() })
          .from(applicationInterview)
          .where(
            and(
              eq(applicationInterview.userId, userId),
              gte(applicationInterview.scheduledOn, sql`CURRENT_DATE`),
            ),
          ),
        db
          .select({
            id: jobPosting.id,
            title: jobPosting.title,
            company: jobPosting.company,
            status: jobPosting.status,
            createdAt: jobPosting.createdAt,
          })
          .from(jobPosting)
          .where(eq(jobPosting.userId, userId))
          .orderBy(sql`${jobPosting.createdAt} desc`)
          .limit(5),
        db
          .select({
            jobId: applicationInterview.jobId,
            title: jobPosting.title,
            company: jobPosting.company,
            scheduledOn: applicationInterview.scheduledOn,
            kind: applicationInterview.kind,
          })
          .from(applicationInterview)
          .innerJoin(
            jobPosting,
            and(
              eq(jobPosting.id, applicationInterview.jobId),
              eq(jobPosting.userId, applicationInterview.userId),
            ),
          )
          .where(
            and(
              eq(applicationInterview.userId, userId),
              gte(applicationInterview.scheduledOn, sql`CURRENT_DATE`),
            ),
          )
          .orderBy(asc(applicationInterview.scheduledOn))
          .limit(5),
        db.execute(sql`
            SELECT to_char(day::date, 'YYYY-MM-DD') AS day,
                   count(job.id)::int AS added
            FROM generate_series(
              current_date - interval '6 days', current_date, interval '1 day'
            ) AS day
            LEFT JOIN job_posting AS job
              ON job.user_id = ${userId} AND job.created_at::date = day::date
            GROUP BY day
            ORDER BY day
          `),
        db.execute(sql`
            WITH latest_analysis AS (
              SELECT DISTINCT ON (analysis.job_id) analysis.job_id, analysis.requirements
              FROM job_analysis AS analysis
              WHERE analysis.user_id = ${userId}
                AND analysis.status = 'completed'
              ORDER BY analysis.job_id, analysis.created_at DESC
            )
            SELECT requested.name, count(*)::int AS count
            FROM (
              SELECT DISTINCT analysis.job_id, skill->>'name' AS name
              FROM latest_analysis AS analysis
              CROSS JOIN LATERAL jsonb_array_elements(
                COALESCE(analysis.requirements->'requiredSkills', '[]'::jsonb) ||
                COALESCE(analysis.requirements->'preferredSkills', '[]'::jsonb)
              ) AS skill
              WHERE skill->>'name' IS NOT NULL
            ) AS requested
            GROUP BY requested.name
            ORDER BY count(*) DESC, requested.name ASC
            LIMIT 8
          `),
      ]);

      const statusCounts = Object.fromEntries(
        statuses.map((row) => [row.status, Number(row.count)]),
      );
      const totalJobs = Number(total[0]?.count ?? 0);
      const applied = statusCounts.applied ?? 0;
      const interviewing = statusCounts.interviewing ?? 0;
      const offered = statusCounts.offered ?? 0;
      const recommendedActions: Array<{ label: string; href: string }> = [];
      if (followUps[0] && Number(followUps[0].count) > 0) {
        recommendedActions.push({
          label: `Complete ${Number(followUps[0].count)} overdue follow-up${Number(followUps[0].count) === 1 ? "" : "s"}`,
          href: "/jobs?followUp=due",
        });
      }
      if (deadlines[0] && Number(deadlines[0].count) > 0) {
        recommendedActions.push({
          label: `Review ${Number(deadlines[0].count)} closing-soon job${Number(deadlines[0].count) === 1 ? "" : "s"}`,
          href: "/jobs?deadline=soon",
        });
      }
      if (interviews[0] && Number(interviews[0].count) > 0) {
        recommendedActions.push({
          label: `Prepare for ${Number(interviews[0].count)} upcoming interview${Number(interviews[0].count) === 1 ? "" : "s"}`,
          href: "/jobs?status=interviewing",
        });
      }
      if (recommendedActions.length === 0) {
        recommendedActions.push(
          totalJobs === 0
            ? { label: "Add your first job", href: "/jobs/new" }
            : { label: "Add another job", href: "/jobs/new" },
        );
      }

      return {
        totalJobs,
        statusCounts,
        followUpsDue: Number(followUps[0]?.count ?? 0),
        deadlinesSoon: Number(deadlines[0]?.count ?? 0),
        upcomingInterviews: Number(interviews[0]?.count ?? 0),
        recentJobs: recent,
        interviewQueue,
        weeklyActivity: Array.from(weekly as Iterable<{ day: string; added: number | string }>).map(
          (row) => ({ day: row.day, added: Number(row.added) }),
        ),
        conversion: {
          applied,
          interviewing,
          offered,
          applicationRate: totalJobs ? Math.round((applied / totalJobs) * 100) : 0,
          interviewRate: applied ? Math.round((interviewing / applied) * 100) : 0,
          offerRate: applied ? Math.round((offered / applied) * 100) : 0,
        },
        requestedSkills: Array.from(
          skills as Iterable<{ name: string | null; count: number | string }>,
        )
          .filter((row): row is { name: string; count: number | string } => Boolean(row.name))
          .map((row) => ({ name: row.name, count: Number(row.count) })),
        recommendedActions,
      };
    },
  });
}
