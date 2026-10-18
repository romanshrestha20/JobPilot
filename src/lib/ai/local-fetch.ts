import dns from "node:dns";
import http from "node:http";
import { isIP } from "node:net";
import { checkLocalEndpoint, isLoopbackAddress } from "./local-endpoint";

/** Why a request was refused. Carries no URL, address or payload. */
export class LocalOnlyError extends Error {
  readonly reason: "endpoint" | "resolution" | "peer" | "response";
  constructor(reason: LocalOnlyError["reason"]) {
    super(`Request refused: the endpoint is not verified local (${reason}).`);
    this.name = "LocalOnlyError";
    this.reason = reason;
  }
}

export type LocalFetchDeps = {
  /** Test seam; defaults to `node:http`. */
  request?: typeof http.request;
  /** Test seam; defaults to the operating system resolver. */
  resolve?: (hostname: string) => Promise<{ address: string; family: number }[]>;
  maxResponseBytes?: number;
};

const DEFAULT_MAX_RESPONSE_BYTES = 512 * 1024;

const osResolve: NonNullable<LocalFetchDeps["resolve"]> = (hostname) =>
  dns.promises.lookup(hostname, { all: true });

/**
 * A `fetch` that can only talk to this machine. It exists because the global `fetch` offers no
 * way to look at the connected peer before the request body is sent, and the body is the
 * candidate's profile data.
 *
 * - The URL must pass `checkLocalEndpoint` (plain http, loopback or `localhost`).
 * - Names are resolved by our own lookup, which accepts only loopback answers, so a name that
 *   resolves elsewhere (including a rebinding answer) cannot be connected to.
 * - Once the socket is connected, its peer address must be loopback **before** anything is
 *   written; otherwise the connection is destroyed and the body is never sent.
 * - No proxy (an own agent), and no redirect is followed: a 3xx is returned as it is.
 * - The response is size-bounded.
 *
 * It implements only what the Ollama provider uses (a request with a string body, a signal and
 * a complete response). It cannot establish that a loopback listener is not a tunnel to another
 * machine; see docs/security.md.
 */
export function createLocalOnlyFetch(deps: LocalFetchDeps = {}): typeof fetch {
  const doRequest = deps.request ?? http.request;
  const resolve = deps.resolve ?? osResolve;
  const maxBytes = deps.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

  const lookup: NonNullable<http.RequestOptions["lookup"]> = (hostname, options, callback) => {
    void (async () => {
      try {
        const answers = isIP(hostname)
          ? [{ address: hostname, family: isIP(hostname) }]
          : await resolve(hostname);
        if (answers.length === 0 || !answers.every((a) => isLoopbackAddress(a.address))) {
          callback(new LocalOnlyError("resolution") as NodeJS.ErrnoException, "", 0);
          return;
        }
        const wantsAll = typeof options === "object" && options !== null && options.all === true;
        if (wantsAll) (callback as unknown as (e: null, a: typeof answers) => void)(null, answers);
        else callback(null, answers[0].address, answers[0].family);
      } catch {
        callback(new LocalOnlyError("resolution") as NodeJS.ErrnoException, "", 0);
      }
    })();
  };

  return async function localOnlyFetch(input, init) {
    const target =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const checked = checkLocalEndpoint(target);
    if (!checked.ok) throw new LocalOnlyError("endpoint");
    const { url } = checked;

    const signal = init?.signal ?? undefined;
    signal?.throwIfAborted();
    const body = typeof init?.body === "string" ? init.body : undefined;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    if (body !== undefined) headers["content-length"] = String(Buffer.byteLength(body));

    return new Promise<Response>((resolveResponse, reject) => {
      const agent = new http.Agent({ keepAlive: false });
      const fail = (error: unknown) => {
        agent.destroy();
        reject(error);
      };
      const request = doRequest({
        agent,
        lookup,
        protocol: "http:",
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || 80,
        path: `${url.pathname}${url.search}`,
        method: init?.method ?? "GET",
        headers,
      });

      const onAbort = () => {
        request.destroy();
        fail(signal?.reason ?? new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      const done = () => signal?.removeEventListener("abort", onAbort);

      request.on("error", (error) => {
        done();
        fail(error);
      });

      request.on("socket", (socket) => {
        const verifyPeerThenSend = () => {
          // Nothing has been written yet: the body goes out only after this check.
          if (!socket.remoteAddress || !isLoopbackAddress(socket.remoteAddress)) {
            request.destroy();
            done();
            fail(new LocalOnlyError("peer"));
            return;
          }
          request.end(body);
        };
        if (socket.connecting) socket.once("connect", verifyPeerThenSend);
        else verifyPeerThenSend();
      });

      request.on("response", (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            response.destroy();
            request.destroy();
            done();
            fail(new LocalOnlyError("response"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", (error) => {
          done();
          fail(error);
        });
        response.on("end", () => {
          done();
          agent.destroy();
          const status = response.statusCode ?? 502;
          // A body is not allowed with these statuses.
          const empty = status < 200 || status === 204 || status === 205 || status === 304;
          try {
            resolveResponse(
              new Response(empty ? null : Buffer.concat(chunks), {
                status: status >= 200 && status <= 599 ? status : 502,
              }),
            );
          } catch (error) {
            fail(error);
          }
        });
      });
    });
  };
}
