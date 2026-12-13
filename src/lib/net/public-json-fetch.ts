import dns from "node:dns";
import https from "node:https";
import { isIP } from "node:net";
import { isPublicAddress } from "./public-address";

/** Why a request was refused or failed. Carries no URL, address or response text. */
export class PublicFetchError extends Error {
  readonly reason:
    | "host"
    | "resolution"
    | "blocked_address"
    | "status"
    | "not_found"
    | "too_large"
    | "type"
    | "timeout"
    | "network"
    | "json";
  constructor(reason: PublicFetchError["reason"]) {
    super(`Request failed (${reason}).`);
    this.name = "PublicFetchError";
    this.reason = reason;
  }
}

export type PublicFetchOptions = {
  /** Exact host names this fetcher may contact; anything else is refused before any lookup. */
  allowedHosts: readonly string[];
  timeoutMs?: number;
  maxBytes?: number;
  /** Test seams. */
  resolve?: (hostname: string) => Promise<{ address: string; family: number }[]>;
  request?: typeof https.request;
};

const osResolve: NonNullable<PublicFetchOptions["resolve"]> = (hostname) =>
  dns.promises.lookup(hostname, { all: true });

/**
 * GET a JSON document from an approved public API (ADR 0018). The host must be on the fixed
 * allowlist and use https; every DNS answer must be a public address, and the connection uses
 * the checked answer (our own `lookup`), so a rebinding answer cannot slip in between check and
 * connect. No redirect is followed, no cookie or credential is sent, the body is capped and read
 * as a stream, and only `application/json` is accepted.
 */
export function createPublicJsonFetch(options: PublicFetchOptions) {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  const resolve = options.resolve ?? osResolve;
  const doRequest = options.request ?? https.request;
  const allowed = new Set(options.allowedHosts.map((host) => host.toLowerCase()));

  const lookup: NonNullable<https.RequestOptions["lookup"]> = (
    hostname,
    lookupOptions,
    callback,
  ) => {
    void (async () => {
      try {
        const answers = isIP(hostname) ? [] : await resolve(hostname);
        if (answers.length === 0) {
          callback(new PublicFetchError("resolution") as NodeJS.ErrnoException, "", 0);
          return;
        }
        // Any non-public answer refuses the whole host (DNS rebinding); logged as its own code.
        if (!answers.every((a) => isPublicAddress(a.address))) {
          callback(new PublicFetchError("blocked_address") as NodeJS.ErrnoException, "", 0);
          return;
        }
        const wantsAll =
          typeof lookupOptions === "object" && lookupOptions !== null && lookupOptions.all === true;
        if (wantsAll) (callback as unknown as (e: null, a: typeof answers) => void)(null, answers);
        else callback(null, answers[0].address, answers[0].family);
      } catch {
        callback(new PublicFetchError("resolution") as NodeJS.ErrnoException, "", 0);
      }
    })();
  };

  return function getJson(target: URL): Promise<unknown> {
    if (
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      (target.port && target.port !== "443") ||
      !allowed.has(target.hostname.toLowerCase())
    ) {
      return Promise.reject(new PublicFetchError("host"));
    }
    return new Promise((resolvePromise, reject) => {
      const agent = new https.Agent({ keepAlive: false });
      let settled = false;
      const finish = (error: PublicFetchError | null, value?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        agent.destroy();
        if (error) reject(error);
        else resolvePromise(value);
      };
      const request = doRequest({
        agent,
        lookup,
        protocol: "https:",
        hostname: target.hostname,
        port: 443,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        headers: { accept: "application/json", "user-agent": "JobPilot job import" },
      });
      const timer = setTimeout(() => {
        request.destroy();
        finish(new PublicFetchError("timeout"));
      }, timeoutMs);
      request.on("error", (error) =>
        finish(error instanceof PublicFetchError ? error : new PublicFetchError("network")),
      );
      request.on("response", (response) => {
        const status = response.statusCode ?? 0;
        if (status === 404) {
          response.resume();
          return finish(new PublicFetchError("not_found"));
        }
        if (status !== 200) {
          response.resume();
          return finish(new PublicFetchError("status"));
        }
        const type = String(response.headers["content-type"] ?? "").toLowerCase();
        if (!type.startsWith("application/json")) {
          response.resume();
          return finish(new PublicFetchError("type"));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            response.destroy();
            request.destroy();
            finish(new PublicFetchError("too_large"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", () => finish(new PublicFetchError("network")));
        response.on("end", () => {
          try {
            finish(null, JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            finish(new PublicFetchError("json"));
          }
        });
      });
      request.end();
    });
  };
}
