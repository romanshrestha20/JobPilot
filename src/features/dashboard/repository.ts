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
};

export function createDashboardRepository(db: PostgresJsDatabase) {
  return guardRepository({
    async getForUser(userId: string): Promise<DashboardStats> {
      const [total, statuses, followUps, deadlines, interviews, recent, interviewQueue] =
        await Promise.all([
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
        ]);

      return {
        totalJobs: Number(total[0]?.count ?? 0),
        statusCounts: Object.fromEntries(statuses.map((row) => [row.status, Number(row.count)])),
        followUpsDue: Number(followUps[0]?.count ?? 0),
        deadlinesSoon: Number(deadlines[0]?.count ?? 0),
        upcomingInterviews: Number(interviews[0]?.count ?? 0),
        recentJobs: recent,
        interviewQueue,
      };
    },
  });
}
