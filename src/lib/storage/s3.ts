import { EMPTY_PAYLOAD_HASH, sha256Hex, signS3Request } from "./sigv4";
import { StorageError, type StorageProvider, isValidObjectKey } from "./types";

export type S3Config = {
  /** An origin only (`https://s3.eu-north-1.amazonaws.com`); checked by `env-schema.ts`. */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Test seam. */
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
};

/**
 * Any S3-compatible service, path-style (`{endpoint}/{bucket}/{key}`), with a private bucket. The
 * bucket must deny public access and encrypt at rest by default (docs/deployment.md); nothing
 * here can make an object public. The endpoint is configuration, never user input; redirects are
 * refused anyway, and no response text reaches an error.
 */
export function createS3Storage(config: S3Config): StorageProvider {
  const doFetch = config.fetch ?? fetch;
  const now = config.now ?? (() => new Date());
  const timeoutMs = config.timeoutMs ?? 15_000;
  const base = new URL(config.endpoint);

  const urlOf = (key: string) => {
    if (!isValidObjectKey(key)) throw new StorageError("invalid_key");
    return new URL(`/${config.bucket}/${key}`, base);
  };

  async function send(
    method: "GET" | "PUT" | "DELETE",
    key: string,
    body?: Uint8Array,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const url = urlOf(key);
    const headers = signS3Request({
      method,
      url,
      headers: extraHeaders,
      payloadHash: body ? sha256Hex(body) : EMPTY_PAYLOAD_HASH,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      date: now(),
    });
    // `host` is set by fetch itself from the URL and must not be passed.
    delete headers.host;
    try {
      return await doFetch(url, {
        method,
        headers,
        body: body ? Buffer.from(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new StorageError("unavailable");
    }
  }

  return {
    name: "s3",

    async put(key, body, contentType) {
      const response = await send("PUT", key, body, { "content-type": contentType });
      await response.body?.cancel();
      if (!response.ok) throw new StorageError(response.status >= 500 ? "unavailable" : "rejected");
    },

    async get(key, maxBytes) {
      const response = await send("GET", key);
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new StorageError(response.status >= 500 ? "unavailable" : "rejected");
      }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body.cancel();
        throw new StorageError("too_large");
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw new StorageError("too_large");
        }
        chunks.push(value);
      }
      return new Uint8Array(Buffer.concat(chunks));
    },

    async delete(key) {
      const response = await send("DELETE", key);
      await response.body?.cancel();
      if (!response.ok && response.status !== 404) {
        throw new StorageError(response.status >= 500 ? "unavailable" : "rejected");
      }
    },
  };
}
