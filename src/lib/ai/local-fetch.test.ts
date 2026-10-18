import { EventEmitter } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalOnlyFetch, LocalOnlyError } from "./local-fetch";
import { LocalModelRequiredError, createLocalOllamaGateway } from "./local-gateway";

const SECRET = "LOCAL-FETCH-SECRET-MARKER-5d1b";

type Hit = { method?: string; url?: string; body: string };
const servers: http.Server[] = [];

async function listen(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, hit: Hit) => void,
) {
  const hits: Hit[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const hit = { method: req.method, url: req.url, body: Buffer.concat(chunks).toString() };
      hits.push(hit);
      handler(req, res, hit);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { hits, port: (server.address() as AddressInfo).port };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

describe("createLocalOnlyFetch against a real loopback server", () => {
  it("sends a POST body and returns the response", async () => {
    const { hits, port } = await listen((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    const localFetch = createLocalOnlyFetch();
    const response = await localFetch(`http://127.0.0.1:${port}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hello: SECRET }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(hits).toEqual([{ method: "POST", url: "/api/chat", body: `{"hello":"${SECRET}"}` }]);
  });

  it("reaches localhost, after checking what the name resolves to", async () => {
    const { hits, port } = await listen((_req, res) => res.end("{}"));
    const localFetch = createLocalOnlyFetch({
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    });
    const response = await localFetch(`http://localhost:${port}/x`, { method: "POST", body: "{}" });
    expect(response.status).toBe(200);
    expect(hits).toHaveLength(1);
  });

  it("does not follow a redirect: the 3xx is returned and the target is never contacted", async () => {
    const target = await listen((_req, res) => res.end("target"));
    const { port } = await listen((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${target.port}/` });
      res.end();
    });
    const response = await createLocalOnlyFetch()(`http://127.0.0.1:${port}/`, {
      method: "POST",
      body: SECRET,
    });
    expect(response.status).toBe(302);
    expect(target.hits).toEqual([]);
  });

  it("stops reading an oversized response", async () => {
    const { port } = await listen((_req, res) => res.end("x".repeat(5_000)));
    await expect(
      createLocalOnlyFetch({ maxResponseBytes: 1_000 })(`http://127.0.0.1:${port}/`, {
        method: "POST",
        body: "{}",
      }),
    ).rejects.toMatchObject({ name: "LocalOnlyError", reason: "response" });
  });

  it("honours an abort signal", async () => {
    const { port } = await listen(() => {
      // never answers
    });
    const controller = new AbortController();
    const pending = createLocalOnlyFetch()(`http://127.0.0.1:${port}/`, {
      method: "POST",
      body: "{}",
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 30);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      createLocalOnlyFetch()(`http://127.0.0.1:${port}/`, { signal: AbortSignal.abort() }),
    ).rejects.toBeTruthy();
  });
});

describe("createLocalOnlyFetch refusals", () => {
  it("refuses a remote or malformed endpoint before any connection is attempted", async () => {
    let attempts = 0;
    const localFetch = createLocalOnlyFetch({
      request: (() => {
        attempts += 1;
        throw new Error("must not connect");
      }) as unknown as typeof http.request,
    });
    for (const url of [
      "http://example.com/api/chat",
      "http://192.168.1.2:11434/api/chat",
      "https://localhost:11434/api/chat",
      "http://localhost@example.com/",
      "not a url",
    ]) {
      await expect(localFetch(url, { method: "POST", body: SECRET })).rejects.toMatchObject({
        name: "LocalOnlyError",
        reason: "endpoint",
      });
    }
    expect(attempts).toBe(0);
  });

  it("refuses a name that resolves to a non-loopback address (DNS rebinding) and sends nothing", async () => {
    const { hits, port } = await listen((_req, res) => res.end("{}"));
    for (const answers of [
      [{ address: "93.184.216.34", family: 4 }],
      [
        { address: "127.0.0.1", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ], // a mixed answer is refused as a whole
      [],
    ]) {
      const localFetch = createLocalOnlyFetch({ resolve: async () => answers });
      await expect(
        localFetch(`http://localhost:${port}/api/chat`, { method: "POST", body: SECRET }),
      ).rejects.toBeTruthy();
    }
    expect(hits).toEqual([]);
  });

  it("refuses when the resolver itself fails", async () => {
    const localFetch = createLocalOnlyFetch({
      resolve: async () => {
        throw new Error("resolver down");
      },
    });
    await expect(
      localFetch("http://localhost:9/api/chat", { method: "POST", body: SECRET }),
    ).rejects.toBeTruthy();
  });

  it("destroys the connection and writes nothing when the connected peer is not loopback", async () => {
    const written: unknown[] = [];
    const socket = Object.assign(new EventEmitter(), {
      remoteAddress: "203.0.113.9",
      connecting: false,
    });
    let destroyed = false;
    const fakeRequest = Object.assign(new EventEmitter(), {
      end: (body?: unknown) => written.push(body),
      destroy: () => {
        destroyed = true;
      },
    });
    const localFetch = createLocalOnlyFetch({
      request: (() => {
        queueMicrotask(() => fakeRequest.emit("socket", socket));
        return fakeRequest;
      }) as unknown as typeof http.request,
    });
    await expect(
      localFetch("http://127.0.0.1:11434/api/chat", { method: "POST", body: SECRET }),
    ).rejects.toMatchObject({ name: "LocalOnlyError", reason: "peer" });
    expect(written).toEqual([]);
    expect(destroyed).toBe(true);
  });

  it("waits for the connection before checking the peer", async () => {
    const written: unknown[] = [];
    const socket = Object.assign(new EventEmitter(), {
      remoteAddress: undefined as string | undefined,
      connecting: true,
    });
    const fakeRequest = Object.assign(new EventEmitter(), {
      end: (body?: unknown) => written.push(body),
      destroy: () => undefined,
    });
    const localFetch = createLocalOnlyFetch({
      request: (() => {
        queueMicrotask(() => fakeRequest.emit("socket", socket));
        return fakeRequest;
      }) as unknown as typeof http.request,
    });
    const pending = localFetch("http://127.0.0.1:11434/api/chat", { method: "POST", body: "{}" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(written).toEqual([]); // still connecting: nothing written yet
    socket.remoteAddress = "127.0.0.1";
    socket.emit("connect");
    expect(written).toEqual(["{}"]);
    pending.catch(() => undefined);
  });
});

describe("createLocalOllamaGateway", () => {
  it("fails closed, naming no value, for a remote endpoint or a missing model", () => {
    for (const [ollamaUrl, model] of [
      ["http://ollama.example.com:11434", "m"],
      ["http://10.1.2.3:11434", "m"],
      ["http://localhost:11434", undefined],
      ["https://localhost:11434", "m"],
    ] as const) {
      expect(() => createLocalOllamaGateway({ ollamaUrl, model, timeoutMs: 1000 })).toThrow(
        LocalModelRequiredError,
      );
    }
    try {
      createLocalOllamaGateway({
        ollamaUrl: `http://secret-${SECRET}.example.com`,
        model: "m",
        timeoutMs: 1,
      });
    } catch (error) {
      expect(String(error)).not.toContain(SECRET);
    }
  });

  it("talks to a local server through the guarded transport and sends the request body there only", async () => {
    const { hits, port } = await listen((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          message: { content: '{"answer":"ok"}' },
          done_reason: "stop",
          prompt_eval_count: 10,
          eval_count: 5,
        }),
      );
    });
    const { z } = await import("zod");
    const gateway = createLocalOllamaGateway({
      ollamaUrl: `http://127.0.0.1:${port}`,
      model: "test-model",
      timeoutMs: 5_000,
    });
    const result = await gateway.generateStructured({
      task: "draft_cover_letter",
      system: "s",
      user: SECRET,
      sourceText: "",
      schema: z.object({ answer: z.string() }),
    });
    expect(result).toMatchObject({
      ok: true,
      data: { answer: "ok" },
      meta: { provider: "ollama" },
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].body).toContain(SECRET);
  });

  it("reports an unreachable local model as a provider failure, never as another provider", async () => {
    const { port } = await listen((_req, res) => res.end("{}"));
    await new Promise((resolve) => servers[0].close(resolve));
    const { z } = await import("zod");
    const gateway = createLocalOllamaGateway({
      ollamaUrl: `http://127.0.0.1:${port}`,
      model: "m",
      timeoutMs: 2_000,
    });
    const result = await gateway.generateStructured({
      task: "draft_cover_letter",
      system: "s",
      user: "u",
      sourceText: "",
      schema: z.object({}),
    });
    expect(result).toMatchObject({ ok: false, code: "provider_unavailable" });
  });
});

describe("LocalOnlyError", () => {
  it("has a fixed message", () => {
    expect(new LocalOnlyError("peer").message).toBe(
      "Request refused: the endpoint is not verified local (peer).",
    );
  });
});
