import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { PortfolioImportForm } from "../portfolio-form";

export const metadata = { title: "Import portfolio · JobPilot" };

export default function PortfolioImportPage() {
  return (
    <PageShell>
      <PageHeader
        breadcrumbs={[{ label: "My profile", href: "/profile" }, { label: "Import portfolio" }]}
        title="Import portfolio"
        description="Bring public project metadata into your profile for review."
      />
      <PortfolioImportForm />
    </PageShell>
  );
}
