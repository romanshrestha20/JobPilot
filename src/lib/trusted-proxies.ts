import { isIP } from "node:net";

/**
 * `AUTH_TRUSTED_PROXIES`: the addresses of the reverse proxies allowed to tell the application
 * who the client is (through `X-Forwarded-For`). Comma-separated IPv4/IPv6 addresses or CIDR
 * ranges. Forwarding headers are never trusted unless this is set.
 *
 * Better Auth only logs a warning for a malformed entry and then ignores it, which would leave
 * the operator believing a proxy is trusted. A typo must stop startup instead.
 */
export function invalidTrustedProxyEntries(value: string | undefined): string[] {
  return entries(value).filter((entry) => !isValidEntry(entry));
}

/** The validated entries; throws (naming the setting, never echoing the value) if any is invalid. */
export function parseTrustedProxies(value: string | undefined): string[] {
  const list = entries(value);
  if (list.some((entry) => !isValidEntry(entry))) {
    throw new Error(
      "AUTH_TRUSTED_PROXIES must be a comma-separated list of IP addresses or CIDR ranges",
    );
  }
  return list;
}

function entries(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Narrowest allowed range size: /8 (for example 10.0.0.0/8 or fd00::/8) and anything smaller. */
const MIN_PREFIX_LENGTH = 8;

function isValidEntry(entry: string): boolean {
  const slash = entry.indexOf("/");
  if (slash === -1) return isIP(entry) !== 0;
  const family = isIP(entry.slice(0, slash));
  const prefix = entry.slice(slash + 1);
  if (family === 0 || !/^\d{1,3}$/.test(prefix)) return false;
  // A very wide range is unsafe, not just useless: if a real client's address falls inside it, the
  // client is taken for a proxy and the address it put in the header is believed instead.
  return Number(prefix) >= MIN_PREFIX_LENGTH && Number(prefix) <= (family === 4 ? 32 : 128);
}
