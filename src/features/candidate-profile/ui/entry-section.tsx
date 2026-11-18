"use client";

import { type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { LinkedSkill } from "../entry-fields";
import type { EntryFormState, EntryFormValues } from "../entry-form";

type FormAction = (state: EntryFormState, formData: FormData) => Promise<EntryFormState>;

export type EntryFieldsProps = {
  idPrefix: string;
  values: EntryFormValues;
  errors: Record<string, string>;
  autoFocus: boolean;
  /** The candidate's skills, for sections that link skills to an entry. */
  skills: LinkedSkill[];
};

/** Everything that differs between experience, education and projects. */
export type EntrySectionConfig<Dto extends { id: string }> = {
  /** Element id of the section; the profile checklist links to it. */
  id: string;
  title: string;
  description: string;
  addLabel: string;
  emptyText: string;
  maxEntries: number;
  emptyValues: EntryFormValues;
  toValues: (entry: Dto) => EntryFormValues;
  titleOf: (entry: Dto) => string;
  Fields: (props: EntryFieldsProps) => ReactNode;
  View: (props: { entry: Dto }) => ReactNode;
  addAction: FormAction;
  updateAction: FormAction;
  deleteAction: (formData: FormData) => Promise<void>;
};

/**
 * A profile section of independent entries. Each entry saves on its own (add, edit or remove one
 * at a time), so there is no long form to lose and every section can be skipped. A failed save
 * keeps every entered value and shows the error beside its field.
 */
export function EntrySection<Dto extends { id: string }>({
  entries,
  config,
  skills = [],
}: {
  entries: Dto[];
  config: EntrySectionConfig<Dto>;
  skills?: LinkedSkill[];
}) {
  const headingId = `${config.id}-heading`;
  const atLimit = entries.length >= config.maxEntries;

  return (
    <Card id={config.id} role="region" aria-labelledby={headingId} className="scroll-mt-4">
      <CardHeader>
        <CardTitle id={headingId} tabIndex={-1} className="outline-none">
          {config.title}
        </CardTitle>
        <CardDescription>
          {config.description}
          <span className="ml-1 whitespace-nowrap font-mono">
            ({entries.length} of {config.maxEntries})
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {entries.length === 0 ? (
          <p className="text-body-sm text-muted-foreground">{config.emptyText}</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label={`Your ${config.title.toLowerCase()}`}>
            {entries.map((entry) => (
              <EntryItem
                key={entry.id}
                entry={entry}
                config={config}
                headingId={headingId}
                skills={skills}
              />
            ))}
          </ul>
        )}
        {atLimit ? (
          <Alert variant="info">
            You have reached the limit of {config.maxEntries}. Remove one to add another.
          </Alert>
        ) : (
          <AddEntry config={config} skills={skills} />
        )}
      </CardContent>
    </Card>
  );
}

function AddEntry<Dto extends { id: string }>({
  config,
  skills,
}: {
  config: EntrySectionConfig<Dto>;
  skills: LinkedSkill[];
}) {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<EntryFormState | null>(null);
  const [state, formAction, pending] = useActionState<EntryFormState, FormData>(config.addAction, {
    status: "idle",
    values: config.emptyValues,
  });

  // Close the form once the save succeeded (derived from the action result, not an effect).
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state.status === "success") setOpen(false);
  }

  const toggleRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // Closing the form would drop keyboard focus on <body>; return it to the button that opens it.
  useEffect(() => {
    if (wasOpen.current && !open) toggleRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // A failed attempt that was cancelled is not shown again when the form reopens.
  const failed = state.status === "error" && state !== dismissed ? state : null;

  return (
    <div className="flex flex-col gap-4">
      <div aria-live="polite" className="empty:hidden">
        {state.status === "success" && !open && <Alert variant="success">{state.message}</Alert>}
      </div>
      {open ? (
        <form
          action={formAction}
          className="flex flex-col gap-4 rounded-md border border-border p-4"
          aria-label={config.addLabel}
        >
          <config.Fields
            idPrefix={`new-${config.id}`}
            values={failed ? failed.values : config.emptyValues}
            errors={failed ? failed.fieldErrors : {}}
            autoFocus
            skills={skills}
          />
          <div aria-live="polite" className="empty:hidden">
            {failed && (
              <Alert variant="destructive">
                {failed.formError ?? "Please fix the highlighted fields."}
              </Alert>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDismissed(state);
                setOpen(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <Button ref={toggleRef} variant="secondary" onClick={() => setOpen(true)}>
            {config.addLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

/** One entry: a read view with Edit and a two-step Remove, or the inline edit form. */
function EntryItem<Dto extends { id: string }>({
  entry,
  config,
  headingId,
  skills,
}: {
  entry: Dto;
  config: EntrySectionConfig<Dto>;
  headingId: string;
  skills: LinkedSkill[];
}) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [dismissed, setDismissed] = useState<EntryFormState | null>(null);
  const [state, formAction, pending] = useActionState<EntryFormState, FormData>(
    config.updateAction,
    { status: "idle", values: config.toValues(entry) },
  );
  const title = config.titleOf(entry);

  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state.status === "success") setEditing(false);
  }

  const editRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deleteSubmitted = useRef(false);
  const wasEditing = useRef(false);
  const wasConfirming = useRef(false);

  // Swapping controls would drop keyboard focus on <body>; send it to the control that replaces
  // the one just used. Comparing with the previous value keeps this from firing on mount.
  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  useEffect(() => {
    if (wasConfirming.current !== confirmingDelete) {
      (confirmingDelete ? cancelDeleteRef : deleteRef).current?.focus();
    }
    wasConfirming.current = confirmingDelete;
  }, [confirmingDelete]);

  // Once a delete went through, this item unmounts; hand focus to the section heading.
  useEffect(
    () => () => {
      if (deleteSubmitted.current) document.getElementById(headingId)?.focus();
    },
    [headingId],
  );

  if (editing) {
    // A previous failed attempt is not shown again after Cancel and Edit.
    const failed = state.status === "error" && state !== dismissed ? state : null;
    return (
      <li className="rounded-md border border-border p-4">
        <form action={formAction} className="flex flex-col gap-4" aria-label={`Edit ${title}`}>
          <input type="hidden" name="id" value={entry.id} />
          <config.Fields
            idPrefix={`${config.id}-${entry.id}`}
            values={failed ? failed.values : config.toValues(entry)}
            errors={failed ? failed.fieldErrors : {}}
            autoFocus
            skills={skills}
          />
          <div aria-live="polite" className="empty:hidden">
            {failed && (
              <Alert variant="destructive">
                {failed.formError ?? "Please fix the highlighted fields."}
              </Alert>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDismissed(state);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-4">
      <config.View entry={entry} />
      {state.status === "success" && (
        <p role="status" className="text-body-sm text-success">
          {state.message}
        </p>
      )}

      {confirmingDelete ? (
        <form
          action={config.deleteAction}
          onSubmit={() => {
            deleteSubmitted.current = true;
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input type="hidden" name="id" value={entry.id} />
          <p role="alert" className="text-body-sm text-destructive wrap-anywhere">
            Remove {title} from your profile?
          </p>
          <Button type="submit" variant="destructive" size="sm">
            Yes, remove
          </Button>
          <Button
            ref={cancelDeleteRef}
            variant="ghost"
            size="sm"
            onClick={() => setConfirmingDelete(false)}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            ref={editRef}
            variant="secondary"
            size="sm"
            aria-label={`Edit ${title}`}
            onClick={() => setEditing(true)}
          >
            Edit
          </Button>
          <Button
            ref={deleteRef}
            variant="ghost"
            size="sm"
            aria-label={`Remove ${title}`}
            onClick={() => setConfirmingDelete(true)}
          >
            Remove
          </Button>
        </div>
      )}
    </li>
  );
}

/** Shared read-view pieces. */
export function EntryHeading({ title, meta }: { title: string; meta: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 className="min-w-0 text-h3 wrap-anywhere">{title}</h3>
      {meta && <p className="text-body-sm text-muted-foreground wrap-anywhere">{meta}</p>}
    </div>
  );
}

export function EntryText({ label, text }: { label?: string; text: string | null }) {
  if (!text) return null;
  return (
    <p className="text-body-sm wrap-anywhere whitespace-pre-line">
      {label && <span className="font-medium">{label}: </span>}
      {text}
    </p>
  );
}
