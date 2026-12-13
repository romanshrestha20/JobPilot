import { EventEmitter } from "node:events";
import type https from "node:https";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { isPublicAddress } from "./public-address";
import { PublicFetchError, createPublicJsonFetch } from "./public-json-fetch";

describe("isPublicAddress", () => {
  it("refuses loopback, private, link-local, metadata, CGNAT, multicast and reserved ranges", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "ff02::1",
      "not-an-ip",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("accepts ordinary public addresses", () => {
    for (const address of ["104.18.10.1", "8.8.8.8", "2606:4700::6810:1", "::ffff:8.8.8.8"]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });
});

/** A fake `https.request` that records the call and answers with the given response. */
function fakeRequest(answer: { status: number; type?: string; body?: string }) {
  const calls: https.RequestOptions[] = [];
  const request = vi.fn((options: https.RequestOptions) => {
    calls.push(options);
    const req = Object.assign(new EventEmitter(), {
      end: () => {
        // Resolve the host through the fetcher's own lookup, as a real socket would.
        options.lookup?.(String(options.hostname), {}, (error: Error | null) => {
          if (error) return req.emit("error", error);
          const response = Object.assign(new PassThrough(), {
            statusCode: answer.status,
            headers: { "content-type": answer.type ?? "application/json" },
          });
          req.emit("response", response);
          response.end(answer.body ?? "{}");
        });
      },
      destroy: () => {},
    });
    return req;
  });
  return { request: request as unknown as typeof https.request, calls };
}

const publicDns = async () => [{ address: "104.18.10.1", family: 4 }];

describe("createPublicJsonFetch", () => {
  it("gets JSON from an allowed https host, without redirects or credentials", async () => {
    const fake = fakeRequest({ status: 200, body: '{"title":"Engineer"}' });
    const getJson = createPublicJsonFetch({
      allowedHosts: ["boards-api.greenhouse.io"],
      resolve: publicDns,
      request: fake.request,
    });
    expect(
      await getJson(new URL("https://boards-api.greenhouse.io/v1/boards/acme/jobs/1")),
    ).toEqual({
      title: "Engineer",
    });
    expect(fake.calls[0]).toMatchObject({
      method: "GET",
      port: 443,
      path: "/v1/boards/acme/jobs/1",
    });
    expect(fake.calls[0].headers).not.toHaveProperty("cookie");
  });

  it("refuses other hosts, schemes, ports and credentials before any lookup", async () => {
    const resolve = vi.fn(publicDns);
    const getJson = createPublicJsonFetch({ allowedHosts: ["api.lever.co"], resolve });
    for (const url of [
      "https://evil.example/v0/postings",
      "http://api.lever.co/v0/postings/x",
      "https://api.lever.co:8443/v0/postings/x",
      "https://user:pass@api.lever.co/v0/postings/x",
      "https://169.254.169.254/latest/meta-data",
    ]) {
      await expect(getJson(new URL(url)), url).rejects.toMatchObject({ reason: "host" });
    }
    expect(resolve).not.toHaveBeenCalled();
  });

  it("refuses a host whose DNS answer is private (rebinding) and never connects", async () => {
    const fake = fakeRequest({ status: 200 });
    const getJson = createPublicJsonFetch({
      allowedHosts: ["api.lever.co"],
      resolve: async () => [
        { address: "104.18.10.1", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ],
      request: fake.request,
    });
    await expect(getJson(new URL("https://api.lever.co/v0/postings/a/b"))).rejects.toMatchObject({
      reason: "blocked_address",
    });
  });

  it("tells an empty DNS answer apart from a blocked address", async () => {
    const fake = fakeRequest({ status: 200 });
    const getJson = createPublicJsonFetch({
      allowedHosts: ["api.lever.co"],
      resolve: async () => [],
      request: fake.request,
    });
    await expect(getJson(new URL("https://api.lever.co/v0/postings/a/b"))).rejects.toMatchObject({
      reason: "resolution",
    });
  });

  it("treats redirects, other types, 404 and oversized bodies as failures", async () => {
    const cases: [Parameters<typeof fakeRequest>[0], string][] = [
      [{ status: 301 }, "status"],
      [{ status: 200, type: "text/html", body: "<html>" }, "type"],
      [{ status: 404 }, "not_found"],
      [{ status: 200, body: "x".repeat(2000) }, "too_large"],
      [{ status: 200, body: "{not json" }, "json"],
    ];
    for (const [answer, reason] of cases) {
      const getJson = createPublicJsonFetch({
        allowedHosts: ["api.lever.co"],
        resolve: publicDns,
        request: fakeRequest(answer).request,
        maxBytes: 1000,
      });
      const error = await getJson(new URL("https://api.lever.co/v0/postings/a/b")).catch(
        (e: unknown) => e,
      );
      expect(error, reason).toBeInstanceOf(PublicFetchError);
      expect((error as PublicFetchError).reason).toBe(reason);
    }
  });
});
