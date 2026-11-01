import { describe, expect, it } from "vitest";
import { PROMPT_VERSIONS } from "../domain/prompt";
import {
  DRAFT_EVAL_VERSION,
  buildProvenance,
  lookupModelIdentity,
  resultHash,
} from "./draft-provenance";

const tags = (models: unknown[]): typeof fetch =>
  (async () => new Response(JSON.stringify({ models }), { status: 200 })) as typeof fetch;

describe("model identity", () => {
  const listed = [
    { name: "llama3.2:latest", digest: "sha256:abc123", size: 2_000, modified_at: "2026-01-01" },
    { name: "qwen2.5:7b-instruct", digest: "sha256:def456" },
  ];

  it("finds a model by exact name and by its implicit latest tag", async () => {
    const byTag = await lookupModelIdentity(
      "http://localhost:11434",
      "qwen2.5:7b-instruct",
      tags(listed),
    );
    expect(byTag).toMatchObject({ lookup: "found", digest: "sha256:def456" });
    const implicit = await lookupModelIdentity("http://localhost:11434", "llama3.2", tags(listed));
    expect(implicit).toMatchObject({ lookup: "found", digest: "sha256:abc123", sizeBytes: 2_000 });
  });

  it("says not_found when the model is not installed", async () => {
    expect(await lookupModelIdentity("http://localhost:11434", "mistral", tags(listed))).toEqual({
      name: "mistral",
      lookup: "not_found",
      digest: null,
      sizeBytes: null,
      modifiedAt: null,
    });
  });

  it.each([
    [
      "a network error",
      (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
    ],
    ["an error status", (async () => new Response("", { status: 500 })) as typeof fetch],
    [
      "a body that is not JSON",
      (async () => new Response("<html>", { status: 200 })) as typeof fetch,
    ],
    [
      "a body of the wrong shape",
      (async () => new Response('{"x":1}', { status: 200 })) as typeof fetch,
    ],
  ])("never throws on %s", async (_name, fetchImpl) => {
    const identity = await lookupModelIdentity("http://localhost:11434", "llama3.2", fetchImpl);
    expect(identity).toMatchObject({ lookup: "unreachable", digest: null });
  });

  it("asks only for the model list", async () => {
    const calls: string[] = [];
    const spy = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method} ${String(input)}`);
      return new Response('{"models":[]}', { status: 200 });
    }) as typeof fetch;
    await lookupModelIdentity("http://localhost:11434/", "m", spy);
    expect(calls).toEqual(["GET http://localhost:11434/api/tags"]);
  });
});

describe("provenance", () => {
  const base = {
    startedAt: new Date("2026-10-29T12:00:00Z"),
    model: {
      name: "m",
      lookup: "found" as const,
      digest: "sha256:1",
      sizeBytes: 1,
      modifiedAt: null,
    },
    caseSetHash: "hash",
    caseIds: ["a", "b"],
    runsPerCase: 3,
    timeoutMs: 60_000,
    gitCommit: "abc",
    dirty: false,
    nodeVersion: "v22.0.0",
  };

  it("records the versions, fixtures, options and code revision", () => {
    const p = buildProvenance(base);
    expect(p).toMatchObject({
      evalVersion: DRAFT_EVAL_VERSION,
      startedAt: "2026-10-29T12:00:00.000Z",
      promptVersions: PROMPT_VERSIONS,
      caseSetHash: "hash",
      caseIds: ["a", "b"],
      options: {
        runsPerCase: 3,
        temperature: 0,
        retryTemperature: 0.4,
        maxOutputTokens: 1_500,
        maxAttempts: 3,
        timeoutMs: 60_000,
      },
      code: { gitCommit: "abc", dirty: false },
      caveats: [],
    });
  });

  it("says in words why a run cannot be repeated exactly", () => {
    const p = buildProvenance({
      ...base,
      model: { ...base.model, digest: null },
      gitCommit: null,
      dirty: true,
    });
    expect(p.caveats).toHaveLength(3);
    expect(buildProvenance({ ...base, model: null }).caveats).toEqual(["No model was used."]);
  });

  it("hashes results without timings, and changes when a measured value changes", () => {
    const a = {
      completion: { cv: 3 },
      latencyMs: { p50: 10 },
      scenarios: [{ boundedMs: 5, ok: true }],
    };
    const b = {
      completion: { cv: 3 },
      latencyMs: { p50: 999 },
      scenarios: [{ boundedMs: 77, ok: true }],
    };
    const c = {
      completion: { cv: 2 },
      latencyMs: { p50: 10 },
      scenarios: [{ boundedMs: 5, ok: true }],
    };
    expect(resultHash(a)).toBe(resultHash(b));
    expect(resultHash(a)).not.toBe(resultHash(c));
    expect(resultHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});
