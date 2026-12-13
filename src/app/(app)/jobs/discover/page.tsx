import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { DiscoverForm } from "../discover-form";

export const metadata = { title: "Discover jobs · JobPilot" };

export default function DiscoverPage() {
  return (
    <PageShell>
      <PageHeader
        breadcrumbs={[{ label: "Saved jobs", href: "/jobs" }, { label: "Discover jobs" }]}
        title="Discover jobs"
        description="Search an approved public provider and review every result before saving."
      />
      <DiscoverForm />
    </PageShell>
  );
}
