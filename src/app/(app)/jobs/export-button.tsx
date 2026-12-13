"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { exportMyJobsAction } from "./export-action";

export function ExportJobsButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="secondary"
      loading={pending}
      onClick={() =>
        startTransition(async () => {
          const content = await exportMyJobsAction();
          const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = "jobpilot-jobs.csv";
          link.click();
          URL.revokeObjectURL(url);
        })
      }
    >
      Export CSV
    </Button>
  );
}
