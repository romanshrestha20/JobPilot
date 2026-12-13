import { addJobTagAction, removeJobTagAction } from "./organization-actions";

export function JobTagForm({ jobId, tags }: { jobId: string; tags: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {tags.map((label) => (
        <form key={label} action={removeJobTagAction}>
          <input type="hidden" name="jobId" value={jobId} />
          <input type="hidden" name="label" value={label} />
          <button
            type="submit"
            className="rounded-full border border-border px-2 py-0.5 text-caption text-muted-foreground hover:bg-accent"
            aria-label={`Remove tag ${label}`}
          >
            {label} ×
          </button>
        </form>
      ))}
      <form action={addJobTagAction} className="flex items-center gap-1">
        <input type="hidden" name="jobId" value={jobId} />
        <label className="sr-only" htmlFor={`tag-${jobId}`}>
          Add tag
        </label>
        <input
          id={`tag-${jobId}`}
          name="label"
          maxLength={60}
          placeholder="Add tag"
          className="h-7 w-24 rounded-md border border-border bg-background px-2 text-caption"
        />
        <button type="submit" className="text-caption text-muted-foreground hover:text-foreground">
          Add
        </button>
      </form>
    </div>
  );
}
