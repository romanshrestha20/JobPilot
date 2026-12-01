import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { deleteInterviewAction } from "../actions";
import {
  INTERVIEW_KIND_LABELS,
  INTERVIEW_OUTCOME_LABELS,
  type InterviewDto,
  TRACKING_LIMITS,
} from "../validation";
import { AddInterviewForm } from "./add-interview-form";
import { InterviewOutcomeForm } from "./interview-outcome-form";

/** A calendar day (`YYYY-MM-DD`) in words, read as the same day in every time zone. */
const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });

/**
 * The interview rounds of one application, by date, each with its result. These are records
 * alongside the job status; the status itself is changed in the Status section.
 */
export function InterviewsSection({
  jobId,
  interviews,
}: {
  jobId: string;
  interviews: InterviewDto[];
}) {
  return (
    <div className="flex flex-col gap-4">
      {interviews.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">No interviews recorded yet.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {interviews.map((interview) => {
            const label = `${INTERVIEW_KIND_LABELS[interview.kind]} interview on ${formatDay(interview.scheduledOn)}`;
            return (
              <li
                key={interview.id}
                className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-body font-medium">
                    {INTERVIEW_KIND_LABELS[interview.kind]} ·{" "}
                    <time dateTime={interview.scheduledOn}>{formatDay(interview.scheduledOn)}</time>
                  </p>
                  <Badge>{INTERVIEW_OUTCOME_LABELS[interview.outcome]}</Badge>
                </div>
                {interview.notes ? (
                  // Untrusted text: plain text only, never HTML.
                  <p className="whitespace-pre-wrap wrap-anywhere text-body-sm">
                    {interview.notes}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <InterviewOutcomeForm
                    jobId={jobId}
                    interviewId={interview.id}
                    outcome={interview.outcome}
                    label={label}
                  />
                  <form action={deleteInterviewAction}>
                    <input type="hidden" name="jobId" value={jobId} />
                    <input type="hidden" name="interviewId" value={interview.id} />
                    <Button type="submit" variant="ghost" size="sm">
                      Delete interview
                      <span className="sr-only"> ({label})</span>
                    </Button>
                  </form>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {interviews.length < TRACKING_LIMITS.interviewsPerJob ? (
        <AddInterviewForm jobId={jobId} />
      ) : (
        <p className="text-body-sm text-muted-foreground">
          This job has the maximum of {TRACKING_LIMITS.interviewsPerJob} interviews. Delete one to
          add another.
        </p>
      )}
    </div>
  );
}
