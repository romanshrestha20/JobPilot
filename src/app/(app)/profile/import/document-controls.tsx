"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { type DocumentActionState, deleteCvAction, dismissCvSuggestionsAction } from "./actions";

/** "Dismiss all" (for a CV awaiting review) and "Delete" (always). */
export function CvDocumentControls({
  documentId,
  displayName,
  canDismiss,
}: {
  documentId: string;
  displayName: string;
  canDismiss: boolean;
}) {
  const [deleteState, deleteAction, deleting] = useActionState<DocumentActionState, FormData>(
    deleteCvAction,
    { status: "idle" },
  );
  const [dismissState, dismissAction, dismissing] = useActionState<DocumentActionState, FormData>(
    dismissCvSuggestionsAction,
    { status: "idle" },
  );
  const error =
    deleteState.status === "error"
      ? deleteState.message
      : dismissState.status === "error"
        ? dismissState.message
        : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {canDismiss ? (
          <form action={dismissAction}>
            <input type="hidden" name="documentId" value={documentId} />
            <Button type="submit" variant="secondary" size="sm" loading={dismissing}>
              Dismiss all suggestions
            </Button>
          </form>
        ) : null}
        <form action={deleteAction}>
          <input type="hidden" name="documentId" value={documentId} />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            loading={deleting}
            aria-label={`Delete ${displayName} and everything read from it`}
          >
            Delete file and data
          </Button>
        </form>
      </div>
      {error ? (
        <Alert variant="destructive" role="alert">
          {error}
        </Alert>
      ) : null}
    </div>
  );
}
