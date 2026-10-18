import { isIP } from "node:net";

/**
 * Decides whether an address or URL is on this machine's loopback interface. This is the
 * check behind the "candidate data goes only to a local model" rule, so it is deliberately
 * narrow: loopback only. A private LAN address, `0.0.0.0`, `host.docker.internal` and any
 * other name are refused even when they happen to reach this machine.
 */

/** Parses an IPv6 address into its eight 16-bit groups, or null if it is not one. */
function ipv6Groups(address: string): number[] | null {
  if (isIP(address) !== 6) return null;
  let text = address.toLowerCase();
  // A dotted IPv4 tail ("::ffff:127.0.0.1") becomes two hexadecimal groups.
  const tail = text.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (tail) {
    const octets = tail[2].split(".").map(Number);
    if (octets.some((octet) => octet > 255)) return null;
    text = `${tail[1]}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === "" ? [] : part.split(":").map((g) => parseInt(g, 16)));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null;
  const groups = halves.length === 1 ? head : [...head, ...Array<number>(fill).fill(0), ...rest];
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

/** True for 127.0.0.0/8, ::1 and the IPv4-mapped form of a 127/8 address (::ffff:127.x.y.z). */
export function isLoopbackAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "").split("%")[0];
  if (isIP(bare) === 4) return bare.split(".")[0] === "127";
  const groups = ipv6Groups(bare);
  if (!groups) return false;
  const leadingZeros = groups.slice(0, 7).every((g) => g === 0);
  if (leadingZeros && groups[7] === 1) return true; // ::1
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  return mapped && groups[6] >> 8 === 127;
}

export type LocalEndpointProblem = "invalid_url" | "not_http" | "has_credentials" | "not_loopback";

export type LocalEndpointCheck =
  { ok: true; url: URL } | { ok: false; problem: LocalEndpointProblem };

/**
 * Static check of a configured endpoint. The WHATWG URL parser has already turned decimal,
 * octal and hexadecimal spellings (`http://2130706433`, `http://0x7f.1`) into dotted form, so
 * what is compared is what a connection would use. A name is accepted only if it is exactly
 * `localhost`; its resolution is checked again when connecting (`local-fetch.ts`).
 * `https:` is refused: a local Ollama speaks plain HTTP and a certificate proves nothing here.
 */
export function checkLocalEndpoint(raw: string): LocalEndpointCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, problem: "invalid_url" };
  }
  if (url.protocol !== "http:") return { ok: false, problem: "not_http" };
  if (url.username !== "" || url.password !== "") return { ok: false, problem: "has_credentials" };

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host === "localhost.") return { ok: true, url };
  if (isIP(host) !== 0 && isLoopbackAddress(host)) return { ok: true, url };
  return { ok: false, problem: "not_loopback" };
}
