import { describe, expect, it } from "vitest";
import { invalidTrustedProxyEntries, parseTrustedProxies } from "./trusted-proxies";

describe("parseTrustedProxies", () => {
  it("returns nothing for an unset or blank value", () => {
    expect(parseTrustedProxies(undefined)).toEqual([]);
    expect(parseTrustedProxies(" , ")).toEqual([]);
  });

  it("trims entries and keeps addresses and ranges as written", () => {
    expect(parseTrustedProxies(" 10.0.0.1 ,192.168.0.0/16, fd00::/8 ")).toEqual([
      "10.0.0.1",
      "192.168.0.0/16",
      "fd00::/8",
    ]);
  });

  it("throws for any invalid entry, and the message does not contain the value", () => {
    const marker = "VALUE-MARKER-8d1c";
    expect(() => parseTrustedProxies(`10.0.0.1,${marker}`)).toThrow(/AUTH_TRUSTED_PROXIES/);
    try {
      parseTrustedProxies(marker);
    } catch (error) {
      expect((error as Error).message).not.toContain(marker);
    }
  });

  it("rejects ranges wide enough to swallow real clients, and accepts the private-network sizes", () => {
    for (const wide of ["0.0.0.0/0", "0.0.0.0/1", "128.0.0.0/7", "::/0", "2000::/4"]) {
      expect(() => parseTrustedProxies(wide)).toThrow(/AUTH_TRUSTED_PROXIES/);
    }
    expect(
      parseTrustedProxies("10.0.0.0/8,172.16.0.0/12,fd00::/8,2001:db8::/32,10.1.2.3/32"),
    ).toHaveLength(5);
  });

  it("names which entries are invalid for callers that report them", () => {
    expect(invalidTrustedProxyEntries("10.0.0.1, bad, 10.0.0.0/40")).toEqual([
      "bad",
      "10.0.0.0/40",
    ]);
  });
});
