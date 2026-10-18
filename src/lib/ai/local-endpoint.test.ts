import { describe, expect, it } from "vitest";
import { checkLocalEndpoint, isLoopbackAddress } from "./local-endpoint";
import { checkDraftModel } from "./local-gateway";

describe("isLoopbackAddress", () => {
  it("accepts IPv4 127/8, ::1 and the mapped forms", () => {
    for (const address of [
      "127.0.0.1",
      "127.1.2.3",
      "127.255.255.254",
      "::1",
      "0:0:0:0:0:0:0:1",
      "[::1]",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:7f00:0001",
    ]) {
      expect(isLoopbackAddress(address), address).toBe(true);
    }
  });

  it("refuses everything else, including addresses that merely look local", () => {
    for (const address of [
      "0.0.0.0",
      "10.0.0.1",
      "192.168.1.5",
      "172.16.0.1",
      "169.254.169.254",
      "8.8.8.8",
      "126.255.255.255",
      "128.0.0.1",
      "::",
      "::2",
      "fe80::1",
      "fd00::1",
      "2001:db8::1",
      "::ffff:10.0.0.1",
      "::ffff:808:808",
      "::127.0.0.1", // IPv4-compatible, deprecated, not loopback
      "127.0.0.1.example.com",
      "localhost",
      "",
      "not an address",
    ]) {
      expect(isLoopbackAddress(address), address).toBe(false);
    }
  });
});

describe("checkLocalEndpoint", () => {
  it("accepts localhost and loopback literals over http, with a port or path", () => {
    for (const url of [
      "http://localhost:11434",
      "http://LOCALHOST:11434/",
      "http://localhost.:11434",
      "http://127.0.0.1:11434",
      "http://127.5.5.5",
      "http://[::1]:11434",
      "http://[::ffff:127.0.0.1]:11434",
      "http://2130706433:11434", // decimal spelling of 127.0.0.1, normalized by the URL parser
      "http://0x7f.0.0.1:11434",
      "http://127.1:11434",
    ]) {
      expect(checkLocalEndpoint(url).ok, url).toBe(true);
    }
  });

  it("refuses remote hosts and names that only contain a local one", () => {
    for (const url of [
      "http://example.com:11434",
      "http://localhost.example.com:11434",
      "http://127.0.0.1.example.com:11434",
      "http://localhostevil.com",
      "http://notlocalhost",
      "http://192.168.1.10:11434",
      "http://10.0.0.5:11434",
      "http://host.docker.internal:11434",
      "http://0.0.0.0:11434",
      "http://[::]:11434",
      "http://[fe80::1]:11434",
      "http://8.8.8.8",
      "http://[::ffff:8.8.8.8]",
      "http://2130706434", // 127.0.0.2? no: 128.0.0.2-style decimal outside 127/8 check below
    ]) {
      const result = checkLocalEndpoint(url);
      // 2130706434 is 127.0.0.2, which is loopback; everything else must be refused.
      if (url.endsWith("2130706434")) expect(result.ok).toBe(true);
      else expect(result.ok, url).toBe(false);
    }
  });

  it("refuses credentials, so a host before an @ cannot disguise the real one", () => {
    expect(checkLocalEndpoint("http://localhost@example.com:11434")).toMatchObject({ ok: false });
    expect(checkLocalEndpoint("http://127.0.0.1:x@example.com")).toMatchObject({ ok: false });
    expect(checkLocalEndpoint("http://user:pass@localhost:11434")).toEqual({
      ok: false,
      problem: "has_credentials",
    });
  });

  it("refuses other schemes and malformed values", () => {
    expect(checkLocalEndpoint("https://localhost:11434")).toEqual({
      ok: false,
      problem: "not_http",
    });
    expect(checkLocalEndpoint("ftp://localhost")).toEqual({ ok: false, problem: "not_http" });
    expect(checkLocalEndpoint("localhost:11434")).toMatchObject({ ok: false });
    expect(checkLocalEndpoint("")).toEqual({ ok: false, problem: "invalid_url" });
    expect(checkLocalEndpoint("http://")).toEqual({ ok: false, problem: "invalid_url" });
  });
});

describe("checkDraftModel", () => {
  it("needs a model and a local endpoint, and ignores everything else", () => {
    expect(checkDraftModel({ ollamaUrl: "http://localhost:11434", model: "llama3.2" })).toEqual({
      ok: true,
      baseUrl: "http://localhost:11434",
      model: "llama3.2",
    });
    expect(checkDraftModel({ ollamaUrl: "http://localhost:11434", model: undefined })).toEqual({
      ok: false,
      problem: "no_model",
    });
    expect(checkDraftModel({ ollamaUrl: "http://ollama.internal:11434", model: "m" })).toEqual({
      ok: false,
      problem: "not_loopback",
    });
  });
});
