import { describe, expect, it, vi } from "vitest";
import { AiError } from "./errors";
import { GROQ_API_BASE, MAX_RESPONSE_CHARS, createGroqProvider } from "./groq-provider";
import type { ProviderRequest } from "./types";

const KEY = "test-groq-key-not-real";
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

const answer = (content: string, finish_reason = "stop") =>
  JSON.stringify({ choices: [{ finish_reason, message: { role: "assistant", content } }] });

const json = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "application/json" } });

function fakeFetch(respond: () => Response | Promise<Response>) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
    return respond();
  });
}

const provider = (fetchImpl: ReturnType<typeof fakeFetch>) =>
  createGroqProvider({ apiKey: KEY, model: "openai/gpt-oss-20b", fetch: fetchImpl as never });

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiError);
    expect((error as Error).message).not.toMatch(/SECRET-BODY|test-groq-key/);
    return (error as AiError).code;
  }
  return "no error";
}

describe("groq provider: request", () => {
  it("returns parsed JSON and sends one guarded request", async () => {
    const fetchMock = fakeFetch(() => json(answer('{"ok":true}')));
    expect(await provider(fetchMock).generateStructured(request())).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${GROQ_API_BASE}/chat/completions`);
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    expect(init.redirect).toBe("error");
    expect(url).not.toContain(KEY);
  });

  it("sends only system and user prompts with the schema and generation settings", async () => {
    const fetchMock = fakeFetch(() => json(answer('{"ok":true}')));
    await provider(fetchMock).generateStructured(
      request({ temperature: 0.3, maxOutputTokens: 700 }),
    );
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.messages).toEqual([
      { role: "system", content: "SYSTEM TEXT" },
      { role: "user", content: "USER TEXT" },
    ]);
    expect(JSON.stringify(body)).not.toContain("SOURCE");
    expect(body.response_format.json_schema).toMatchObject({
      name: "jobpilot_extract_job_requirements",
      strict: true,
      schema: SCHEMA,
    });
    expect(body).toMatchObject({ temperature: 0.3, max_tokens: 700 });
  });
});

describe("groq provider: sanitized failures", () => {
  it("maps provider statuses without exposing response bodies", async () => {
    for (const [status, code] of [
      [429, "rate_limited"],
      [404, "model_unavailable"],
      [500, "provider_unavailable"],
    ] as const) {
      expect(
        await failureOf(
          provider(fakeFetch(() => json("SECRET-BODY", status))).generateStructured(request()),
        ),
        String(status),
      ).toBe(code);
    }
  });

  it("maps network and aborted calls", async () => {
    expect(
      await failureOf(
        provider(
          fakeFetch(() => {
            throw new TypeError("SECRET-BODY");
          }),
        ).generateStructured(request()),
      ),
    ).toBe("provider_unavailable");
    const controller = new AbortController();
    controller.abort();
    expect(
      await failureOf(
        provider(fakeFetch(() => json(answer('{"ok":true}')))).generateStructured(
          request({ signal: controller.signal }),
        ),
      ),
    ).toBe("timeout");
  });

  it("rejects incomplete, malformed and oversized answers", async () => {
    for (const body of [
      answer('{"ok":true}', "length"),
      answer("not json"),
      JSON.stringify({ choices: [] }),
    ]) {
      expect(
        await failureOf(provider(fakeFetch(() => json(body))).generateStructured(request())),
      ).toBe("invalid_output");
    }
    const oversized = answer(JSON.stringify({ ok: true, pad: "x".repeat(MAX_RESPONSE_CHARS) }));
    expect(
      await failureOf(provider(fakeFetch(() => json(oversized))).generateStructured(request())),
    ).toBe("invalid_output");
  });
});
