"use client";

import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type DraftActionState, resetDraftEditAction, saveDraftEditAction } from "./actions";

/**
 * The draft as editable text. The textarea starts from the user's saved edit, or from the
 * generated text. Saving stores the edit; Reset removes it; Copy puts the text on the clipboard
 * from the browser. Nothing is sent anywhere else.
 */
export function DraftEditor({
  draftId,
  label,
  generatedText,
  editedText,
  maxLength,
}: {
  draftId: string;
  label: string;
  generatedText: string;
  editedText: string | null;
  /** Passed in by the server component: this file must not import the server-only feature entry. */
  maxLength: number;
}) {
  const [text, setText] = useState(editedText ?? generatedText);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const [saveState, saveAction, saving] = useActionState<DraftActionState, FormData>(
    saveDraftEditAction,
    { status: "idle" },
  );
  const [resetState, resetAction, resetting] = useActionState<DraftActionState, FormData>(
    resetDraftEditAction,
    { status: "idle" },
  );
  const textareaId = `draft-text-${draftId}`;
  const changed = text !== (editedText ?? generatedText);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={textareaId}>{`${label} text`}</Label>
        <Textarea
          id={textareaId}
          rows={16}
          maxLength={maxLength}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setCopied("idle");
          }}
          className="whitespace-pre-wrap font-sans leading-7"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={copy}>
          Copy to clipboard
        </Button>
        <form action={saveAction} className="contents">
          <input type="hidden" name="draftId" value={draftId} />
          <input type="hidden" name="text" value={text} />
          <Button type="submit" variant="secondary" loading={saving} disabled={!changed}>
            {saving ? "Saving…" : "Save my edit"}
          </Button>
        </form>
        {editedText !== null ? (
          <form
            action={(formData) => {
              // Back to the generated text at once; the server removes the saved edit.
              setText(generatedText);
              setCopied("idle");
              resetAction(formData);
            }}
            className="contents"
          >
            <input type="hidden" name="draftId" value={draftId} />
            <Button type="submit" variant="ghost" loading={resetting}>
              Reset to generated text
            </Button>
          </form>
        ) : null}
      </div>
      <div aria-live="polite" className="flex flex-col gap-2">
        {copied === "done" ? <Alert variant="success">Copied to the clipboard.</Alert> : null}
        {copied === "failed" ? (
          <Alert variant="warning">
            Your browser did not allow copying. Select the text and copy it yourself.
          </Alert>
        ) : null}
        {saveState.status === "success" && !changed ? (
          <Alert variant="success">{saveState.message}</Alert>
        ) : null}
        {saveState.status === "error" ? (
          <Alert variant="destructive">{saveState.message}</Alert>
        ) : null}
        {resetState.status === "error" ? (
          <Alert variant="destructive">{resetState.message}</Alert>
        ) : null}
      </div>
    </div>
  );
}
