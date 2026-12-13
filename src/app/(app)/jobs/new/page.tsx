import { Suspense } from "react";
import { LoadingState } from "@/components/layout/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent } from "@/components/ui/card";
import { NewJobForm, jobImportEnabled, listMyJobFacets } from "@/features/job-intake";
import { requireUser } from "@/features/identity/server";

export const metadata = { title: "Add a job · JobPilot" };

export default function NewJobPage() {
  return (
    <PageShell>
      <PageHeader
        breadcrumbs={[{ label: "My jobs", href: "/jobs" }, { label: "Add a job" }]}
        title="Add a job"
        description="Save a posting by pasting its details, or import it from a supported job link."
      />
      <Suspense fallback={<LoadingState label="Loading…" />}>
        <NewJobContent />
      </Suspense>
    </PageShell>
  );
}

// Signed-out visitors are redirected here too; the proxy is only the first, optimistic check.
async function NewJobContent() {
  const user = await requireUser();
  const { category } = await listMyJobFacets(user);
  return (
    <Card>
      <CardContent>
        <NewJobForm categories={category.map((c) => c.value)} importEnabled={jobImportEnabled()} />
      </CardContent>
    </Card>
  );
}
