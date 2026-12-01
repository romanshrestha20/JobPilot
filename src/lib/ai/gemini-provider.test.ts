import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AiError } from "./errors";
import { GEMINI_API_BASE, MAX_RESPONSE_CHARS, createGeminiProvider } from "./gemini-provider";
import type { ProviderRequest } from "./types";

// These tests run the real AI SDK and Google provider code against a fake `fetch` that plays
// Google's API. Nothing here reaches the network, and every value is synthetic.
const KEY = "test-key-not-real-0123456789";
const SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
};

const request = (overrides: Partial<ProviderRequest> = {}): ProviderRequest => ({
  task: "extract_job_requirements",
  system: "SYSTEM TEXT",
  user: "USER TEXT",
  sourceText: "SOURCE",
  jsonSchema: SCHEMA,
  signal: new AbortController().signal,
  ...overrides,
});

const answer = (text: string, finishReason = "STOP", extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    candidates: [
      { content: { role: "model", parts: [{ text }] }, finishReason, index: 0, ...extra },
    ],
    usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 8, totalTokenCount: 128 },
  });

const googleError = (status: number) =>
  new Response(
    JSON.stringify({ error: { code: status, message: "SECRET-BODY-DETAIL", status: "X" } }),
    { status, headers: { "content-type": "application/json" } },
  );

const json = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "application/json" } });

function fakeFetch(respond: () => Response | Promise<Response>) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    return respond();
  });
}

const provider = (fetchImpl: ReturnType<typeof fakeFetch>) =>
  createGeminiProvider({ apiKey: KEY, model: "gemini-test-model", fetch: fetchImpl as never });

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiError);
    // Fixed message only: no provider body, status text or key.
    expect((error as Error).message).not.toMatch(/SECRET-BODY-DETAIL|test-key/);
    return (error as AiError).code;
  }
  return "no error";
}

describe("gemini provider: request", () => {
  it("returns the parsed JSON object of a complete answer", async () => {
    const fetchMock = fakeFetch(() => json(answer('{"ok":true}')));
    expect(await provider(fetchMock).generateStructured(request())).toEqual({ ok: true });
    expect(provider(fetchMock)).toMatchObject({ name: "gemini", model: "gemini-test-model" });
  });

  it("sends one request to Google's API host, with the key in a header and never in the URL", async () => {
    const fetchMock = fakeFetch(() => json(answer('{"ok":true}')));
    await provider(fetchMock).generateStructured(request());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url).startsWith(`${GEMINI_API_BASE}/`)).toBe(true);
    expect(String(url)).toContain("gemini-test-model:generateContent");
    expect(String(url)).not.toContain(KEY);
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe(KEY);
    expect(init.redirect).toBe("error");
  });

  it("sends the system and user prompts, the schema as structured output and temperature 0", async () => {
    const fetchMock = fakeFetch(() => json(answer('{"ok":true}')));
    await provider(fetchMock).generateStructured(request());

    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(JSON.stringify(body.systemInstruction)).toContain("SYSTEM TEXT");
    expect(JSON.stringify(body.contents)).toContain("USER TEXT");
    // The untrusted source text is not part of the prompt; only system and user are sent.
    expect(JSON.stringify(body)).not.toContain("SOURCE");
    expect(body.generationConfig).toMatchObject({
      responseMimeType: "application/json",
      temperature: 0,
    });
    expect(body.generationConfig.responseJsonSchema).toMatchObject({
      type: "object",
      required: ["ok"],
    });
  });

  it("passes temperature and the output cap when the caller sets them", async () => {
    const fetchMock = fakeFetch(() => json(answer('{"ok":true}')));
    await provider(fetchMock).generateStructured(
      request({ temperature: 0.4, maxOutputTokens: 900 }),
    );
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.generationConfig).toMatchObject({ temperature: 0.4, maxOutputTokens: 900 });
  });

  it("has no token budget of its own; the gateway's character limit applies", () => {
    expect(provider(fakeFetch(() => json(answer("{}")))).promptTokenBudget).toBeNull();
  });
});

describe("gemini provider: failures are codes, never provider text", () => {
  it("429 is rate_limited, and the SDK does not retry it", async () => {
    const fetchMock = fakeFetch(() => googleError(429));
    expect(await failureOf(provider(fetchMock).generateStructured(request()))).toBe("rate_limited");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("5xx, 401 and 403 are provider_unavailable, each after exactly one request", async () => {
    for (const status of [500, 503, 401, 403]) {
      const fetchMock = fakeFetch(() => googleError(status));
      expect(await failureOf(provider(fetchMock).generateStructured(request())), `${status}`).toBe(
        "provider_unavailable",
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("404 (unknown model) is model_unavailable", async () => {
    expect(
      await failureOf(provider(fakeFetch(() => googleError(404))).generateStructured(request())),
    ).toBe("model_unavailable");
  });

  it("a network error is provider_unavailable", async () => {
    const fetchMock = fakeFetch(() => {
      throw new TypeError("fetch failed SECRET-BODY-DETAIL");
    });
    expect(await failureOf(provider(fetchMock).generateStructured(request()))).toBe(
      "provider_unavailable",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("an aborted call is a timeout", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchMock = fakeFetch(() => json(answer('{"ok":true}')));
    expect(
      await failureOf(
        provider(fetchMock).generateStructured(request({ signal: controller.signal })),
      ),
    ).toBe("timeout");
  });

  it("an answer that stopped for any reason but STOP is invalid_output", async () => {
    for (const reason of ["MAX_TOKENS", "SAFETY", "RECITATION", "OTHER"]) {
      const fetchMock = fakeFetch(() => json(answer('{"ok":true}', reason)));
      expect(await failureOf(provider(fetchMock).generateStructured(request())), reason).toBe(
        "invalid_output",
      );
    }
  });

  it("text that is not JSON, or no candidate at all, is invalid_output", async () => {
    for (const body of [answer("not json"), JSON.stringify({ candidates: [] })]) {
      expect(
        await failureOf(provider(fakeFetch(() => json(body))).generateStructured(request())),
      ).toBe("invalid_output");
    }
  });

  it("an oversized answer is invalid_output", async () => {
    const big = JSON.stringify({ ok: true, pad: "x".repeat(MAX_RESPONSE_CHARS) });
    expect(
      await failureOf(provider(fakeFetch(() => json(answer(big)))).generateStructured(request())),
    ).toBe("invalid_output");
  });

  it("an automatic continuation is refused: one call never becomes several billed requests", async () => {
    const fetchMock = fakeFetch(() =>
      json(answer('{"ok":', "CONTINUATION", { continuationToken: "tok" })),
    );
    expect(await failureOf(provider(fetchMock).generateStructured(request()))).toBe(
      "invalid_output",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("gemini provider: SDK boundary", () => {
  it("disables SDK retries and telemetry explicitly", () => {
    const source = readFileSync(join(__dirname, "gemini-provider.ts"), "utf8");
    expect(source).toMatch(/maxRetries:\s*0/);
    expect(source).toMatch(/telemetry:\s*\{\s*isEnabled:\s*false/);
  });

  it("only gemini-provider.ts imports the AI SDK, and never by a plain model-name string", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
      }
    };
    for (const root of ["src", "scripts"]) walk(join(process.cwd(), root));
    const importers = files.filter((file) =>
      /from\s+["'](ai|@ai-sdk\/[^"']+)["']/.test(readFileSync(file, "utf8")),
    );
    expect(importers.map((file) => file.slice(process.cwd().length + 1))).toEqual([
      "src/lib/ai/gemini-provider.ts",
    ]);
    // A string model id would route through the hosted AI Gateway; only a Google model object
    // built from `createGoogleGenerativeAI` is ever passed.
    const source = readFileSync(join(__dirname, "gemini-provider.ts"), "utf8");
    expect(source).not.toMatch(/model:\s*["'`]/);
  });
});
