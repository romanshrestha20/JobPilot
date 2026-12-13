"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/**
 * Sends the file to `POST /api/cv-documents`. The consent box is unticked by default and the
 * server refuses an upload without it.
 */
export function CvUploadForm({ retentionDays }: { retentionDays: number }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setPending(true);
    try {
      const response = await fetch("/api/cv-documents", {
        method: "POST",
        body: new FormData(event.currentTarget),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (response.ok && body.ok) {
        formRef.current?.reset();
        setMessage({
          kind: "success",
          text: "Uploaded. JobPilot is checking and reading your CV.",
        });
        router.refresh();
      } else {
        setMessage({ kind: "error", text: body.message ?? "The upload failed. Please try again." });
      }
    } catch {
      setMessage({ kind: "error", text: "The upload failed. Please try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="flex flex-col gap-4"
      aria-describedby="cv-handling"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cv-file">CV file (PDF or Word .docx, up to 5 MB)</Label>
        <input
          id="cv-file"
          name="file"
          type="file"
          required
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="text-body-sm text-foreground file:mr-3 file:rounded-md file:border file:bg-secondary file:px-3 file:py-1.5 file:text-label"
        />
      </div>
      <div
        id="cv-handling"
        className="rounded-md border bg-muted/40 p-3 text-body-sm text-muted-foreground"
      >
        <p>How your CV is handled:</p>
        <ul className="mt-1 list-disc pl-5">
          <li>The file is stored privately and checked for malware before it is opened.</li>
          <li>
            It is read by the local model on this server. Nothing is sent to Google or any other
            outside AI service.
          </li>
          <li>You review every suggestion; nothing is added to your profile until you tick it.</li>
          <li>
            The file, its text and the suggestions are deleted {retentionDays} days after your
            review, or at once when you delete them.
          </li>
        </ul>
      </div>
      <Checkbox
        name="consent"
        value="yes"
        required
        label="I understand how my CV is handled and want JobPilot to read it."
      />
      {message ? (
        <Alert variant={message.kind === "error" ? "destructive" : "success"} role="status">
          {message.text}
        </Alert>
      ) : null}
      <div>
        <Button type="submit" loading={pending}>
          {pending ? "Uploading…" : "Upload CV"}
        </Button>
      </div>
    </form>
  );
}
