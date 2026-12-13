import { createHmac, timingSafeEqual } from "node:crypto";
import { JOB_SOURCES, type JobSource } from "./sources";

/**
 * Proof that a job form was filled by an import (ADR 0018, decision 6): an HMAC over the user,
 * the source, the posting link and the time, with a key derived from the auth secret. The form
 * carries it back; the save stores the source and time only if the proof holds, belongs to the
 * same user and link, and is at most an hour old. A form cannot claim an import that did not
 * happen.
 */
const MAX_AGE_MS = 60 * 60_000;

export type Provenance = { source: JobSource; importedAt: Date };

function keyFrom(secret: string) {
  return createHmac("sha256", secret).update("jobpilot:job-import-provenance:v1").digest();
}

function mac(key: Buffer, parts: string[]) {
  return createHmac("sha256", key).update(parts.join("\n")).digest("base64url");
}

export function createProvenanceSigner(secret: string, now: () => Date = () => new Date()) {
  const key = keyFrom(secret);
  return {
    sign(userId: string, source: JobSource, sourceUrl: string): string {
      const at = String(now().getTime());
      return `${source}.${at}.${mac(key, [userId, source, sourceUrl, at])}`;
    },

    verify(userId: string, sourceUrl: string | null, token: unknown): Provenance | null {
      if (typeof token !== "string" || token.length > 200 || !sourceUrl) return null;
      const [source, at, signature, extra] = token.split(".");
      if (extra !== undefined || !(JOB_SOURCES as readonly string[]).includes(source)) return null;
      if (!/^\d{10,16}$/.test(at ?? "") || !signature) return null;
      const time = Number(at);
      if (now().getTime() - time > MAX_AGE_MS || time > now().getTime() + 60_000) return null;
      const expected = Buffer.from(mac(key, [userId, source, sourceUrl, at]));
      const given = Buffer.from(signature);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
      return { source: source as JobSource, importedAt: new Date(time) };
    },
  };
}
