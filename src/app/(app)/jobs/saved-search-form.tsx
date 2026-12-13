"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveSearchAction, type SavedSearchActionState } from "./saved-search-actions";

export function SavedSearchForm({ filter }: { filter: Record<string, string | undefined> }) {
  const [state, action, pending] = useActionState<SavedSearchActionState, FormData>(
    saveSearchAction,
    { status: "idle" },
  );
  return (
    <form
      action={action}
      className="flex flex-wrap items-end gap-2 rounded-md border border-border p-3"
    >
      <label
        className="flex min-w-48 flex-1 flex-col gap-1.5 text-label text-foreground"
        htmlFor="saved-search-name"
      >
        Save this search
        <Input
          id="saved-search-name"
          name="name"
          placeholder="e.g. Finland backend roles"
          required
          maxLength={80}
        />
      </label>
      {Object.entries(filter).map(([key, value]) =>
        value ? <input key={key} type="hidden" name={key} value={value} /> : null,
      )}
      <Button type="submit" variant="secondary" loading={pending}>
        Save search
      </Button>
      {state.status === "error" ? (
        <span className="text-body-sm text-destructive">{state.message}</span>
      ) : null}
      {state.status === "done" ? (
        <span className="text-body-sm text-muted-foreground">Search saved.</span>
      ) : null}
    </form>
  );
}
