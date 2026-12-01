import dns from "node:dns";

/**
 * Some local networks have an IPv6 path that silently blackholes (SYN
 * dropped) while IPv4 works. curl still connects because it implements
 * Happy Eyeballs (RFC 8305) and races both families; Node's fetch/net
 * connect takes the first address from getaddrinfo (IPv6 by RFC 6724
 * preference) and hangs until UND_ERR_CONNECT_TIMEOUT. CI runners have a
 * working dual-stack path, so this only affects such local networks.
 *
 * DANTE_FORCE_IPV4=1 pins DNS resolution to A records. Off by default:
 * nothing changes on healthy networks or in CI.
 */
export function forceIpv4IfRequested(): void {
  if (process.env.DANTE_FORCE_IPV4 !== "1") return;
  const original = dns.lookup.bind(dns);
  (dns as unknown as { lookup: typeof dns.lookup }).lookup = ((
    hostname: string,
    options: dns.LookupOptions | number | ((...args: unknown[]) => void),
    callback?: (...args: unknown[]) => void,
  ) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "object" ? options : {};
    return (original as (...a: unknown[]) => void)(hostname, { ...opts, family: 4 }, cb);
  }) as typeof dns.lookup;
}
