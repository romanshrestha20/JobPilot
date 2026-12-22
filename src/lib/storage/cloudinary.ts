import { createHash } from "node:crypto";
import { StorageError, type StorageProvider, isValidObjectKey } from "./types";

export type CloudinaryConfig = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
};

const sha1Hex = (value: string) => createHash("sha1").update(value).digest("hex");

function signatureOf(parameters: Record<string, string>, apiSecret: string): string {
  const payload = Object.entries(parameters)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  return sha1Hex(`${payload}${apiSecret}`);
}

function deliverySignature(publicId: string, apiSecret: string): string {
  return createHash("sha1").update(`${publicId}${apiSecret}`).digest("base64url").slice(0, 8);
}

function encodedPublicId(publicId: string): string {
  return publicId
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

/**
 * Cloudinary-backed private storage for CV originals. Files are raw authenticated assets, so they
 * are not publicly readable and are fetched only through a short-lived server-side signed URL.
 * The application key is also the Cloudinary public id. Raw uploads must not use a synthetic file
 * extension in the public id because Cloudinary rejects unsupported raw-resource extensions.
 */
export function createCloudinaryStorage(config: CloudinaryConfig): StorageProvider {
  const doFetch = config.fetch ?? fetch;
  const now = config.now ?? (() => new Date());
  const timeoutMs = config.timeoutMs ?? 15_000;
  const uploadBase = `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/raw`;
  const deliveryBase = `https://res.cloudinary.com/${encodeURIComponent(config.cloudName)}/raw/authenticated`;

  const publicIdOf = (key: string) => {
    if (!isValidObjectKey(key)) throw new StorageError("invalid_key");
    return key;
  };

  async function request(url: URL, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new StorageError("unavailable");
    }
  }

  async function upload(key: string, body: Uint8Array, contentType: string): Promise<void> {
    const publicId = publicIdOf(key);
    const timestamp = String(Math.floor(now().getTime() / 1000));
    const parameters = { public_id: publicId, timestamp, type: "authenticated" };
    const form = new FormData();
    // Node's type definitions currently model Uint8Array's buffer as ArrayBufferLike, while Blob
    // requires ArrayBuffer in the DOM definitions. The runtime accepts the bytes without copying.
    form.set("file", new Blob([body as unknown as BlobPart], { type: contentType }), publicId);
    form.set("public_id", publicId);
    form.set("timestamp", timestamp);
    form.set("type", "authenticated");
    form.set("api_key", config.apiKey);
    form.set("signature", signatureOf(parameters, config.apiSecret));

    const response = await request(new URL(`${uploadBase}/upload`), { method: "POST", body: form });
    const result = await response.text();
    if (!response.ok) throw new StorageError(response.status >= 500 ? "unavailable" : "rejected");
    let parsed: unknown;
    try {
      parsed = JSON.parse(result);
    } catch {
      throw new StorageError("rejected");
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as Record<string, unknown>).public_id !== publicId
    ) {
      throw new StorageError("rejected");
    }
  }

  async function get(key: string, maxBytes: number): Promise<Uint8Array | null> {
    const publicId = publicIdOf(key);
    const signature = deliverySignature(publicId, config.apiSecret);
    const url = new URL(`${deliveryBase}/s--${signature}--/${encodedPublicId(publicId)}`);
    const response = await request(url, { method: "GET" });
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
  }

  async function remove(key: string): Promise<void> {
    const publicId = publicIdOf(key);
    const timestamp = String(Math.floor(now().getTime() / 1000));
    const parameters = { public_id: publicId, timestamp, type: "authenticated" };
    const form = new URLSearchParams({
      public_id: publicId,
      timestamp,
      type: "authenticated",
      api_key: config.apiKey,
      signature: signatureOf(parameters, config.apiSecret),
    });
    const response = await request(new URL(`${uploadBase}/destroy`), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const result = await response.text();
    if (!response.ok) {
      throw new StorageError(response.status >= 500 ? "unavailable" : "rejected");
    }
    if (!result.includes('"result":"ok"') && !result.includes('"result":"not found"')) {
      throw new StorageError("rejected");
    }
  }

  return { name: "cloudinary", put: upload, get, delete: remove };
}
