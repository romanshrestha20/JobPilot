"use client";

import { useActionState } from "react";
import Link from "next/link";
import type { Proposal } from "@/features/cv-import";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { linkClass } from "@/components/ui/link";
import { Textarea } from "@/components/ui/textarea";
import { applyCvSuggestionsAction, type ReviewState } from "./actions";

export type CurrentProfile = {
  headline: string | null;
  summary: string | null;
  location: string | null;
  skillNames: string[];
};

/**
 * Every suggestion from one CV, unticked, editable, next to what the profile holds today. Only
 * ticked items are sent, and each is checked again on the server by the profile's own rules.
 */
export function CvReviewForm({
  documentId,
  proposal,
  current,
}: {
  documentId: string;
  proposal: Proposal;
  current: CurrentProfile;
}) {
  const [state, action, pending] = useActionState<ReviewState, FormData>(applyCvSuggestionsAction, {
    status: "idle",
  });

  if (state.status === "done") {
    return (
      <div className="flex flex-col gap-3" role="status">
        <Alert variant={state.problems.length ? "warning" : "success"}>
          Added {state.added} {state.added === 1 ? "item" : "items"} to your profile.
          {state.problems.length ? " Some items could not be added:" : ""}
        </Alert>
        {state.problems.length ? (
          <ul className="list-disc pl-5 text-body-sm text-foreground">
            {state.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        <Link href="/profile" className={linkClass}>
          Go to your profile
        </Link>
      </div>
    );
  }

  const known = new Set(current.skillNames.map((name) => name.toLowerCase()));
  const textField = (
    field: "headline" | "summary" | "location",
    label: string,
    multiline = false,
  ) => {
    const value = proposal[field];
    if (value === null) return null;
    return (
      <fieldset className="flex flex-col gap-2 rounded-md border p-3">
        <legend className="px-1 text-label text-foreground">{label}</legend>
        <p className="text-caption text-muted-foreground">
          Now on your profile: {current[field] ? `“${current[field]}”` : "nothing"}. Ticking
          replaces it.
        </p>
        <Checkbox name={`${field}.accept`} label={`Use this ${label.toLowerCase()}`} />
        <FormField id={`${field}-value`} label={`Suggested ${label.toLowerCase()}`}>
          {(control) =>
            multiline ? (
              <Textarea {...control} name={`${field}.value`} defaultValue={value} rows={4} />
            ) : (
              <Input {...control} name={`${field}.value`} defaultValue={value} />
            )
          }
        </FormField>
      </fieldset>
    );
  };

  return (
    <form action={action} className="flex flex-col gap-5" aria-describedby="cv-review-guidance">
      <input type="hidden" name="documentId" value={documentId} />
      <p id="cv-review-guidance" className="text-body-sm text-muted-foreground">
        Everything below was found in your CV. Nothing is added until you tick it. Check each item;
        you can edit it first.
        {proposal.dropped > 0
          ? ` ${proposal.dropped} suggested ${proposal.dropped === 1 ? "item was" : "items were"} left out because ${proposal.dropped === 1 ? "it does" : "they do"} not appear in your CV.`
          : ""}
      </p>
      {textField("headline", "Headline")}
      {textField("summary", "Summary", true)}
      {textField("location", "Location")}

      {proposal.skills.length > 0 ? (
        <fieldset className="flex flex-col gap-2 rounded-md border p-3">
          <legend className="px-1 text-label text-foreground">Skills</legend>
          <ul className="grid gap-2 sm:grid-cols-2">
            {proposal.skills.map((skill, i) => (
              <li key={`${skill}-${i}`} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name={`skill.${i}.accept`}
                  id={`skill-${i}`}
                  className="size-4 accent-primary"
                  aria-label={`Add skill ${skill}`}
                />
                <Input
                  name={`skill.${i}.name`}
                  defaultValue={skill}
                  aria-label={`Skill name ${i + 1}`}
                />
                {known.has(skill.toLowerCase()) ? (
                  <span className="shrink-0 text-caption text-muted-foreground">already added</span>
                ) : null}
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      {proposal.experience.map((entry, i) => (
        <fieldset key={`exp-${i}`} className="flex flex-col gap-2 rounded-md border p-3">
          <legend className="px-1 text-label text-foreground">
            Role: {entry.title} at {entry.organisation}
          </legend>
          <Checkbox name={`exp.${i}.accept`} label="Add this role" />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id={`exp-${i}-title`} label="Title">
              {(c) => <Input {...c} name={`exp.${i}.title`} defaultValue={entry.title} />}
            </FormField>
            <FormField id={`exp-${i}-organisation`} label="Organisation">
              {(c) => (
                <Input {...c} name={`exp.${i}.organisation`} defaultValue={entry.organisation} />
              )}
            </FormField>
            <FormField
              id={`exp-${i}-start`}
              label="Start month"
              hint={entry.startMonth ? undefined : "Not in the CV; fill it in."}
            >
              {(c) => (
                <Input
                  {...c}
                  type="month"
                  name={`exp.${i}.startMonth`}
                  defaultValue={entry.startMonth ?? ""}
                />
              )}
            </FormField>
            <FormField id={`exp-${i}-end`} label="End month (empty if ongoing)">
              {(c) => (
                <Input
                  {...c}
                  type="month"
                  name={`exp.${i}.endMonth`}
                  defaultValue={entry.endMonth ?? ""}
                />
              )}
            </FormField>
          </div>
          <FormField id={`exp-${i}-description`} label="Description">
            {(c) => (
              <Textarea
                {...c}
                name={`exp.${i}.description`}
                defaultValue={entry.description ?? ""}
                rows={3}
              />
            )}
          </FormField>
        </fieldset>
      ))}

      {proposal.education.map((entry, i) => (
        <fieldset key={`edu-${i}`} className="flex flex-col gap-2 rounded-md border p-3">
          <legend className="px-1 text-label text-foreground">
            Education: {entry.institution}
          </legend>
          <Checkbox name={`edu.${i}.accept`} label="Add this education" />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField id={`edu-${i}-institution`} label="Institution">
              {(c) => (
                <Input {...c} name={`edu.${i}.institution`} defaultValue={entry.institution} />
              )}
            </FormField>
            <FormField id={`edu-${i}-qualification`} label="Qualification">
              {(c) => (
                <Input
                  {...c}
                  name={`edu.${i}.qualification`}
                  defaultValue={entry.qualification ?? ""}
                />
              )}
            </FormField>
            <FormField id={`edu-${i}-field`} label="Field of study">
              {(c) => (
                <Input
                  {...c}
                  name={`edu.${i}.fieldOfStudy`}
                  defaultValue={entry.fieldOfStudy ?? ""}
                />
              )}
            </FormField>
            <FormField id={`edu-${i}-start`} label="Start month">
              {(c) => (
                <Input
                  {...c}
                  type="month"
                  name={`edu.${i}.startMonth`}
                  defaultValue={entry.startMonth ?? ""}
                />
              )}
            </FormField>
            <FormField id={`edu-${i}-end`} label="End month">
              {(c) => (
                <Input
                  {...c}
                  type="month"
                  name={`edu.${i}.endMonth`}
                  defaultValue={entry.endMonth ?? ""}
                />
              )}
            </FormField>
          </div>
        </fieldset>
      ))}

      {proposal.projects.map((entry, i) => (
        <fieldset key={`proj-${i}`} className="flex flex-col gap-2 rounded-md border p-3">
          <legend className="px-1 text-label text-foreground">Project: {entry.name}</legend>
          <Checkbox name={`proj.${i}.accept`} label="Add this project" />
          <FormField id={`proj-${i}-name`} label="Name">
            {(c) => <Input {...c} name={`proj.${i}.name`} defaultValue={entry.name} />}
          </FormField>
          <FormField id={`proj-${i}-description`} label="What the project is">
            {(c) => (
              <Textarea
                {...c}
                name={`proj.${i}.description`}
                defaultValue={entry.description ?? ""}
                rows={2}
              />
            )}
          </FormField>
        </fieldset>
      ))}

      {state.status === "error" ? (
        <div className="flex flex-col gap-2">
          <Alert variant="destructive" role="alert">
            {state.message}
          </Alert>
          <Link href="/profile/import" className={linkClass}>
            Reload CV suggestions
          </Link>
        </div>
      ) : null}
      <div>
        <Button type="submit" loading={pending}>
          {pending ? "Adding…" : "Add ticked items to my profile"}
        </Button>
      </div>
    </form>
  );
}
