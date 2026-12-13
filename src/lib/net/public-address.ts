import net from "node:net";

/**
 * Addresses a server-side request must never reach (ADR 0018): this machine, private networks,
 * link-local (including cloud metadata at 169.254.169.254), carrier-grade NAT, multicast,
 * documentation, benchmarking and reserved ranges, for IPv4 and IPv6 (IPv4-mapped included).
 */
const blocked = new net.BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(prefix, bits, "ipv4");
}
for (const [prefix, bits] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(prefix, bits, "ipv6");
}

// IPv4-mapped IPv6 (`::ffff:0:0/96`) is deliberately not listed: `BlockList` also matches IPv4
// addresses against mapped ranges, so it would block every IPv4 address. Mapped addresses are
// unwrapped and judged as IPv4 below instead.

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) {
    // An IPv4-mapped or -compatible address is judged by its IPv4 part.
    const mapped = address.toLowerCase().match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return net.isIP(mapped[1]) === 4 && !blocked.check(mapped[1], "ipv4");
    return !blocked.check(address, "ipv6");
  }
  return false;
}
