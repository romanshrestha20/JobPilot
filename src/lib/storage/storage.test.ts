import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConfiguredStorage } from "./index";
import { createCloudinaryStorage } from "./cloudinary";
import { createLocalStorage } from "./local";
import { createS3Storage } from "./s3";
import { StorageError, isValidObjectKey } from "./types";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("isValidObjectKey", () => {
  it("accepts generated keys only", () => {
    expect(isValidObjectKey("cv/user_1/0d9f6a3e-1111-4111-8111-111111111111")).toBe(true);
    for (const key of [
      "",
      "../etc/passwd",
      "cv/../x",
      "/abs",
      "cv//x",
      "cv/x.pdf",
      "cv/a b",
      "cv/%2e%2e",
    ]) {
      expect(isValidObjectKey(key), key).toBe(false);
    }
  });
});

describe("local storage", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "jobpilot-storage-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("stores, reads and deletes an object, owner-readable only", async () => {
    const storage = createLocalStorage(dir);
    await storage.put("cv/u1/doc1", bytes("hello"), "application/pdf");
    expect(new TextDecoder().decode((await storage.get("cv/u1/doc1", 100)) ?? undefined)).toBe(
      "hello",
    );
    expect((await stat(join(dir, "cv/u1/doc1"))).mode & 0o777).toBe(0o600);
    await storage.delete("cv/u1/doc1");
    await storage.delete("cv/u1/doc1"); // idempotent
    expect(await storage.get("cv/u1/doc1", 100)).toBeNull();
  });

  it("refuses traversal keys, oversized reads and overwriting", async () => {
    const storage = createLocalStorage(dir);
    await expect(storage.put("../escape", bytes("x"), "text/plain")).rejects.toMatchObject({
      reason: "invalid_key",
    });
    await storage.put("cv/u1/doc2", bytes("0123456789"), "application/pdf");
    await expect(storage.get("cv/u1/doc2", 5)).rejects.toMatchObject({ reason: "too_large" });
    await expect(
      storage.put("cv/u1/doc2", bytes("again"), "application/pdf"),
    ).rejects.toBeInstanceOf(StorageError);
    expect(await readdir(dir)).toEqual(["cv"]);
  });
});

describe("S3 storage", () => {
  const config = {
    endpoint: "https://s3.example.com",
    region: "eu-north-1",
    bucket: "jobpilot-cvs",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "secret-key-marker",
    now: () => new Date("2026-12-03T10:00:00Z"),
  };

  it("sends a signed, path-style PUT with the body's hash and refuses redirects", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 200 }));
    await createS3Storage({ ...config, fetch }).put("cv/u1/doc1", bytes("pdf"), "application/pdf");

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe("https://s3.example.com/jobpilot-cvs/cv/u1/doc1");
    expect(init?.method).toBe("PUT");
    expect(init?.redirect).toBe("error");
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261203\/eu-north-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(headers["x-amz-content-sha256"]).toMatch(/^[0-9a-f]{64}$/);
    expect(headers.host).toBeUndefined();
    expect(JSON.stringify(init)).not.toContain("secret-key-marker");
  });

  it("returns null for a missing object, caps reads and treats a missing delete as done", async () => {
    const notFound = vi.fn<typeof globalThis.fetch>(
      async () => new Response("<Error/>", { status: 404 }),
    );
    const storage = createS3Storage({ ...config, fetch: notFound });
    expect(await storage.get("cv/u1/doc1", 10)).toBeNull();
    await expect(storage.delete("cv/u1/doc1")).resolves.toBeUndefined();

    const big = vi.fn<typeof globalThis.fetch>(
      async () => new Response("x".repeat(50), { status: 200 }),
    );
    await expect(
      createS3Storage({ ...config, fetch: big }).get("cv/u1/doc1", 10),
    ).rejects.toMatchObject({
      reason: "too_large",
    });
  });

  it("never puts a provider message or the key into its errors", async () => {
    const failing = vi.fn<typeof globalThis.fetch>(
      async () => new Response("<Error>AccessDenied for cv/u1/doc1</Error>", { status: 403 }),
    );
    const error = await createS3Storage({ ...config, fetch: failing })
      .put("cv/u1/doc1", bytes("x"), "application/pdf")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageError);
    expect(String(error)).not.toMatch(/AccessDenied|cv\/u1/);

    const down = vi.fn<typeof globalThis.fetch>(async () => {
      throw new Error("getaddrinfo ENOTFOUND s3.example.com");
    });
    await expect(
      createS3Storage({ ...config, fetch: down }).get("cv/u1/doc1", 10),
    ).rejects.toMatchObject({
      reason: "unavailable",
    });
  });
});

describe("createConfiguredStorage", () => {
  it("is off without a provider", () => {
    expect(createConfiguredStorage({ STORAGE_LOCAL_DIR: ".data/uploads" })).toBeNull();
    expect(
      createConfiguredStorage({ STORAGE_PROVIDER: "local", STORAGE_LOCAL_DIR: "x" })?.name,
    ).toBe("local");
    expect(
      createConfiguredStorage({
        STORAGE_PROVIDER: "cloudinary",
        STORAGE_LOCAL_DIR: "x",
        CLOUDINARY_CLOUD_NAME: "cloud",
        CLOUDINARY_API_KEY: "key",
        CLOUDINARY_API_SECRET: "secret",
      })?.name,
    ).toBe("cloudinary");
  });
});

describe("Cloudinary storage", () => {
  const config = {
    cloudName: "jobpilot-test",
    apiKey: "123456",
    apiSecret: "secret-key-marker",
    now: () => new Date("2026-12-03T10:00:00Z"),
  };

  it("uploads an authenticated raw asset and never sends the API secret", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify({ public_id: "cv/u1/doc1" }), { status: 200 }),
    );
    await createCloudinaryStorage({ ...config, fetch }).put(
      "cv/u1/doc1",
      bytes("pdf"),
      "application/pdf",
    );

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe("https://api.cloudinary.com/v1_1/jobpilot-test/raw/upload");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(String(init?.body)).not.toContain("secret-key-marker");
  });

  it("gets through a signed authenticated URL and deletes idempotently", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(bytes("pdf"), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: "not found" }), { status: 200 }),
      );
    const storage = createCloudinaryStorage({ ...config, fetch });
    expect(new TextDecoder().decode((await storage.get("cv/u1/doc1", 10)) ?? undefined)).toBe(
      "pdf",
    );
    await storage.delete("cv/u1/doc1");
    expect(String(fetch.mock.calls[0][0])).toMatch(
      /^https:\/\/res\.cloudinary\.com\/jobpilot-test\/raw\/authenticated\/s--[A-Za-z0-9_-]{8}--\/cv\/u1\/doc1$/,
    );
    expect(String(fetch.mock.calls[1][0])).toBe(
      "https://api.cloudinary.com/v1_1/jobpilot-test/raw/destroy",
    );
  });

  it("hides provider error bodies", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response("AccessDenied cv/u1/doc1", { status: 403 }),
    );
    const error = await createCloudinaryStorage({ ...config, fetch })
      .get("cv/u1/doc1", 10)
      .catch((value: unknown) => value);
    expect(error).toBeInstanceOf(StorageError);
    expect(String(error)).not.toMatch(/AccessDenied|cv\/u1/);
  });
});
