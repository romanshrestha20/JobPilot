import { JOB_STATUS_LABELS } from "../../validation";
import type { StatusChangeDto } from "../validation";

/** Every recorded status change of one job, newest first. */
export function StatusHistory({ history }: { history: StatusChangeDto[] }) {
  if (history.length === 0) {
    return <p className="text-body-sm text-muted-foreground">No status changes recorded yet.</p>;
  }
  return (
    <ol className="flex flex-col gap-2">
      {history.map((change) => (
        <li key={change.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-body-sm">
            {JOB_STATUS_LABELS[change.fromStatus]} <span aria-hidden="true">→</span>
            <span className="sr-only"> changed to </span> {JOB_STATUS_LABELS[change.toStatus]}
          </span>
          <time
            dateTime={change.createdAt.toISOString()}
            className="text-caption text-muted-foreground"
          >
            {change.createdAt.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}
          </time>
        </li>
      ))}
    </ol>
  );
}
