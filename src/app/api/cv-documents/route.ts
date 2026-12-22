import { CV_LIMITS, uploadErrorMessage, uploadMyCv } from "@/features/cv-import";
import { hasTrustedOrigin, withUser } from "@/lib/api-auth";
import { resolveTrustedOrigins } from "@/lib/auth-config";
import { env } from "@/lib/env";
import { log } from "@/lib/log";

/** Room for the multipart envelope and the consent field around the file. */
const MAX_BODY_BYTES = CV_LIMITS.maxBytes + 64 * 1024;
const TRUSTED_ORIGINS = resolveTrustedOrigins(env.BETTER_AUTH_URL, env.BETTER_AUTH_TRUSTED_ORIGINS);

function reply(status: number, body: { ok: boolean; message?: string; id?: string }) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * CV upload (ADR 0017). A route handler rather than a Server Action so that only this route
 * accepts a body of several megabytes. Order: signed in (`withUser`), same origin, a declared
 * size within the limit, then the body read with a hard cap, then the upload use case, which
 * checks consent and the file and stores it privately. The answer carries a fixed message, never
 * the file name or anything read from the file.
 */
export const POST = withUser(async (request, user) => {
  if (!hasTrustedOrigin(request.headers, TRUSTED_ORIGINS)) {
    return reply(403, { ok: false, message: "This request did not come from JobPilot." });
  }
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declared) || declared <= 0) {
    return reply(411, { ok: false, message: "The upload is missing its size." });
  }
  if (declared > MAX_BODY_BYTES) {
    return reply(413, { ok: false, message: uploadErrorMessage("too_large") });
  }
  const body = await readCapped(request, MAX_BODY_BYTES);
  if (!body) return reply(413, { ok: false, message: uploadErrorMessage("too_large") });

  let form: FormData;
  try {
    form = await new Response(new Blob([new Uint8Array(body)]), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return reply(400, { ok: false, message: uploadErrorMessage("unsupported_file") });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    log.warn({ event: "cv.upload_rejected", code: "file_missing", userId: user.id });
    return reply(400, { ok: false, message: "Choose a file to upload." });
  }
  const result = await uploadMyCv(user, {
    fileName: file.name,
    declaredType: file.type,
    bytes: new Uint8Array(await file.arrayBuffer()),
    consent: form.get("consent") === "yes",
  });
  if (!result.ok) {
    log.warn({ event: "cv.upload_rejected", code: result.reason, userId: user.id });
    const status =
      result.reason === "not_configured" ||
      result.reason === "storage_unavailable" ||
      result.reason === "enqueue_failed"
        ? 503
        : 400;
    return reply(status, { ok: false, message: uploadErrorMessage(result.reason) });
  }
  return reply(201, { ok: true, id: result.document.id });
});

/** The body, or null as soon as it passes `limit` bytes (a lying Content-Length included). */
async function readCapped(request: Request, limit: number): Promise<Buffer | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
