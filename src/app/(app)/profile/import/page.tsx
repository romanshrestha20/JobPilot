import { Suspense } from "react";
import { EmptyState } from "@/components/layout/empty-state";
import { LoadingState } from "@/components/layout/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getMyProfile, listMySkills } from "@/features/candidate-profile";
import {
  CV_STATUS_LABELS,
  RETENTION_DAYS,
  type CvDocumentDto,
  cvErrorMessage,
  getMyCvSuggestions,
  isCvImportConfigured,
  listMyCvDocuments,
} from "@/features/cv-import";
import { requireUser } from "@/features/identity/server";
import { CvDocumentControls } from "./document-controls";
import { CvPoller } from "./cv-poller";
import { CvReviewForm } from "./review-form";
import { CvUploadForm } from "./upload-form";

export const metadata = { title: "Import from your CV · JobPilot" };

export default function CvImportPage() {
  return (
    <PageShell>
      <PageHeader
        breadcrumbs={[{ label: "My profile", href: "/profile" }, { label: "Import from your CV" }]}
        title="Import from your CV"
        description="Upload your CV and choose which of its details to add to your profile."
      />
      <Suspense fallback={<LoadingState label="Loading…" />}>
        <CvImportContent />
      </Suspense>
    </PageShell>
  );
}

const day = (date: Date | null) =>
  date ? date.toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" }) : "";

async function CvImportContent() {
  const user = await requireUser();
  if (!isCvImportConfigured()) {
    return <Alert variant="info">CV upload is not set up on this server.</Alert>;
  }
  const [documents, profile, skills] = await Promise.all([
    listMyCvDocuments(user),
    getMyProfile(user),
    listMySkills(user),
  ]);
  const active = documents.some((d) => ["pending", "scanning", "extracting"].includes(d.status));
  return (
    <div className="flex flex-col gap-6">
      {active ? <CvPoller /> : null}
      <Card role="region" aria-labelledby="upload-heading">
        <CardHeader>
          <CardTitle id="upload-heading">Upload a CV</CardTitle>
          <CardDescription>You can keep up to 3 CVs here at a time.</CardDescription>
        </CardHeader>
        <CardContent>
          <CvUploadForm retentionDays={RETENTION_DAYS} />
        </CardContent>
      </Card>

      <section aria-labelledby="documents-heading" className="flex flex-col gap-4">
        <h2 id="documents-heading" className="text-heading-sm text-foreground">
          Your uploaded CVs
        </h2>
        {documents.length === 0 ? (
          <EmptyState title="No CV uploaded" description="Upload a CV above to get suggestions." />
        ) : (
          <ul className="flex flex-col gap-4" aria-live="polite">
            {documents.map((document) => (
              <li key={document.id}>
                <DocumentCard
                  document={document}
                  current={{
                    headline: profile?.headline ?? null,
                    summary: profile?.summary ?? null,
                    location: profile?.location ?? null,
                    skillNames: skills.map((s) => s.name),
                  }}
                  userId={user.id}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

async function DocumentCard({
  document,
  current,
  userId,
}: {
  document: CvDocumentDto;
  current: Parameters<typeof CvReviewForm>[0]["current"];
  userId: string;
}) {
  const awaitingReview = document.status === "ready" && !document.reviewedAt;
  const suggestions = awaitingReview ? await getMyCvSuggestions({ id: userId }, document.id) : null;
  const headingId = `cv-${document.id}`;
  return (
    <Card role="region" aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle id={headingId} className="wrap-anywhere">
          {document.displayName}
        </CardTitle>
        <CardDescription>
          <Badge>
            {document.reviewOutcome === "applied"
              ? "Reviewed: items added"
              : document.reviewOutcome === "dismissed"
                ? "Reviewed: dismissed"
                : CV_STATUS_LABELS[document.status]}
          </Badge>{" "}
          Uploaded {day(document.createdAt)}.
          {document.purgeAfter ? ` Deleted automatically on ${day(document.purgeAfter)}.` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {document.failureCode ? (
          <Alert variant="warning">{cvErrorMessage(document.failureCode)}</Alert>
        ) : null}
        {suggestions ? (
          <CvReviewForm
            documentId={document.id}
            proposal={suggestions.proposal}
            current={current}
          />
        ) : null}
        <CvDocumentControls
          documentId={document.id}
          displayName={document.displayName}
          canDismiss={Boolean(suggestions)}
        />
      </CardContent>
    </Card>
  );
}
