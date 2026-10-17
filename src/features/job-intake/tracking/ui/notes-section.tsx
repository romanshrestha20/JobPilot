import { Button } from "@/components/ui/button";
import { deleteNoteAction } from "../actions";
import type { NoteDto } from "../validation";
import { AddNoteForm } from "./add-note-form";

const formatWhen = (date: Date) =>
  date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

/** Free-text notes on one application, newest first. */
export function NotesSection({ jobId, notes }: { jobId: string; notes: NoteDto[] }) {
  return (
    <div className="flex flex-col gap-4">
      <AddNoteForm jobId={jobId} />
      {notes.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {notes.map((note) => (
            <li key={note.id} className="rounded-md border border-border p-3">
              {/* Untrusted text: plain text only, never HTML. */}
              <p className="whitespace-pre-wrap wrap-anywhere text-body-sm">{note.body}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <time
                  dateTime={note.createdAt.toISOString()}
                  className="text-caption text-muted-foreground"
                >
                  {formatWhen(note.createdAt)}
                </time>
                <form action={deleteNoteAction}>
                  <input type="hidden" name="jobId" value={jobId} />
                  <input type="hidden" name="noteId" value={note.id} />
                  <Button type="submit" variant="ghost" size="sm">
                    Delete note
                    <span className="sr-only"> from {formatWhen(note.createdAt)}</span>
                  </Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
