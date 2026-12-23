import Link from "next/link";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  DRAFT_KINDS,
  DRAFT_KIND_LABELS,
  EDITED_TEXT_MAX,
  type DraftDto,
  type DraftKind,
  type KindView,
} from "@/features/job-drafts";
import { DraftEditor } from "./draft-editor";
import { DraftPoller } from "./draft-poller";
import {
  AI_ASSISTED_NOTICE,
  FAILURE_MESSAGES,
  OWN_PARAGRAPH_NOTICE,
  OWN_SUMMARY_NOTICE,
  PRIVACY_NOTICE,
  modelProblemMessage,
  usesOwnParagraph,
  usesOwnSummary,
} from "./messages";
import { RequestDraftForm } from "./request-form";
import { getDraftService } from "./server";

const GENERATE_LABELS: Record<DraftKind, string> = {
  cv_tailoring: "Tailor my CV text",
  cover_letter: "Write a cover letter",
};

const DESCRIPTIONS: Record<DraftKind, string> = {
  cv_tailoring:
    "A professional summary for this job, your skills with the most relevant first, and bullets rebuilt from the evidence you wrote.",
  cover_letter:
    "A short letter for this job, signed [Your name]. Replace that placeholder yourself.",
};

function Progress({ draft }: { draft: DraftDto }) {
  const retrying = draft.attempts > 1;
  return (
    <div className="flex items-center gap-3 text-body" role="status" aria-live="polite">
      <Spinner label="" />
      <span>
        {draft.status === "pending"
          ? retrying
            ? "Waiting to retry the draft…"
            : "Waiting to start the draft…"
          : retrying
            ? `Writing the draft (attempt ${draft.attempts} of 3)…`
            : "Writing the draft…"}
      </span>
    </div>
  );
}

function Finished({ draft, label }: { draft: DraftDto; label: string }) {
  if (!draft.text) return null;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info">AI-assisted</Badge>
        {draft.outdated ? <Badge tone="warning">Out of date</Badge> : null}
        {draft.editedText !== null ? <Badge tone="neutral">Edited by you</Badge> : null}
        {draft.completedAt ? (
          <span className="text-body-sm text-muted-foreground">
            {draft.completedAt.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}
            {draft.model ? ` · ${draft.model}` : ""}
          </span>
        ) : null}
      </div>
      <p className="text-body-sm text-muted-foreground">{AI_ASSISTED_NOTICE}</p>
      {draft.droppedUnsupported > 0 ? (
        <p className="text-body-sm text-muted-foreground">
          {draft.droppedUnsupported === 1
            ? "1 sentence was removed because your profile did not support it."
            : `${draft.droppedUnsupported} sentences were removed because your profile did not support them.`}
        </p>
      ) : null}
      {usesOwnSummary(draft.promptVersion) ? (
        <p className="text-body-sm text-muted-foreground">{OWN_SUMMARY_NOTICE}</p>
      ) : null}
      {usesOwnParagraph(draft.promptVersion) ? (
        <p className="text-body-sm text-muted-foreground">{OWN_PARAGRAPH_NOTICE}</p>
      ) : null}
      {draft.content?.kind === "cv_tailoring" && draft.content.bullets.length === 0 ? (
        <Alert variant="info">
          No experience bullets could be written, because none of your skills has evidence. Add
          evidence to a skill on your profile to get bullets.
        </Alert>
      ) : null}
      {draft.outdated ? (
        <Alert variant="warning">
          Your profile, or this job&apos;s title, company or requirements, changed after this draft
          was written. Generate it again to bring it up to date.
        </Alert>
      ) : null}
      <DraftEditor
        key={draft.id}
        draftId={draft.id}
        label={label}
        generatedText={draft.text}
        editedText={draft.editedText}
        maxLength={EDITED_TEXT_MAX}
      />
    </div>
  );
}

function KindSection({
  kind,
  view,
  jobId,
  canGenerate,
}: {
  kind: DraftKind;
  view: KindView;
  jobId: string;
  canGenerate: boolean;
}) {
  const { latest, current } = view;
  const label = DRAFT_KIND_LABELS[kind];
  const active = latest?.status === "pending" || latest?.status === "processing";
  const headingId = `draft-${kind}-heading`;

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <h3 id={headingId} className="text-h3">
        {label}
      </h3>
      <p className="text-body-sm text-muted-foreground">{DESCRIPTIONS[kind]}</p>

      {latest && active ? <Progress draft={latest} /> : null}

      {latest?.status === "failed" ? (
        <Alert variant="destructive">
          <AlertTitle>Draft failed</AlertTitle>
          <p>{latest.failureCode ? FAILURE_MESSAGES[latest.failureCode] : "The draft failed."}</p>
        </Alert>
      ) : null}

      {current ? <Finished draft={current} label={label} /> : null}

      {!active && canGenerate ? (
        <RequestDraftForm
          jobId={jobId}
          kind={kind}
          label={current ? `Generate ${label.toLowerCase()} again` : GENERATE_LABELS[kind]}
          variant={current ? "secondary" : "primary"}
        />
      ) : null}
    </section>
  );
}

/**
 * The "Drafts" region of the job page. Rendered on the server for the signed-in user through the
 * owner-scoped service, so a foreign job never gets here. The privacy notice is always shown
 * before a button that generates anything. While a run is queued or running it mounts the poller.
 */
export async function DraftsPanel({ userId, jobId }: { userId: string; jobId: string }) {
  const view = await getDraftService().getView({ id: userId }, jobId);
  if (!view) return null;
  const canGenerate = view.model.ok && view.hasAnalysis && view.hasProfile;
  const active = DRAFT_KINDS.some((kind) => {
    const status = view.kinds[kind].latest?.status;
    return status === "pending" || status === "processing";
  });

  return (
    <div role="region" aria-labelledby="drafts-heading" className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="drafts-heading" className="text-h2">
          Drafts
        </h2>
        <Badge tone="info">AI-assisted</Badge>
      </div>

      <Alert variant="info">
        <AlertTitle>Before you generate</AlertTitle>
        <p>{PRIVACY_NOTICE}</p>
      </Alert>

      {!view.model.ok ? (
        <Alert variant="warning">{modelProblemMessage(view.model.problem)}</Alert>
      ) : null}
      {view.model.ok && !view.hasAnalysis ? (
        <Alert variant="info">
          Analyse this job first (see Job requirements), so drafts can use what it asks for.
        </Alert>
      ) : null}
      {view.model.ok && view.hasAnalysis && !view.hasProfile ? (
        <Alert variant="info">
          <p>Your profile has nothing to write from yet. Add a headline, a summary or skills.</p>
          <Link href="/profile" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Open my profile
          </Link>
        </Alert>
      ) : null}

      <DraftPoller key={active ? "active" : "inactive"} active={active} />

      <div className="grid gap-8 lg:grid-cols-2">
        {DRAFT_KINDS.map((kind) => (
          <KindSection
            key={kind}
            kind={kind}
            view={view.kinds[kind]}
            jobId={jobId}
            canGenerate={canGenerate}
          />
        ))}
      </div>
    </div>
  );
}
