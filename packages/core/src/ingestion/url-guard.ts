import { DomainError } from '../services/errors.js';

export interface ParsedHttpUrl {
  scheme: 'http' | 'https';
  host: string; // lowercase hostname without brackets
  isIpv6: boolean;
  port: number | null;
  path: string;
  query: string; // without leading '?'
  fragment: string; // without leading '#'
  origin: string;
  href: string;
}

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'yclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'igsh',
  'si',
  'spm',
  'ref',
  'ref_src',
  'ref_url',
  '_hsenc',
  '_hsmi',
  'vero_id',
  'amp',
  'outputtype',
  'share',
  'ncid',
  'ocid',
  's',
]);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.localdomain', '.internal', '.home.arpa'];

/**
 * Pure RFC 3986 HTTP/HTTPS URL parser with zero dependency on global `URL`
 * (unavailable on Telegram Serverless V8 isolates).
 */
export function parseHttpUrl(raw: string): ParsedHttpUrl {
  const input = raw.trim();
  if (!input || input.length > 2048) {
    throw new DomainError('VALIDATION', 'URL must be between 1 and 2048 characters.');
  }
  if (hasControlOrWhitespace(input)) {
    throw new DomainError('VALIDATION', 'URL contains invalid whitespace or control characters.');
  }

  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(input);
  if (!schemeMatch) {
    throw new DomainError('VALIDATION', 'URL must start with http:// or https://.');
  }
  const schemeRaw = schemeMatch[1]!.toLowerCase();
  if (schemeRaw !== 'http' && schemeRaw !== 'https') {
    throw new DomainError(
      'VALIDATION',
      `Unsupported URL scheme "${schemeRaw}:". Only http/https allowed.`,
    );
  }
  const scheme: 'http' | 'https' = schemeRaw;

  const afterScheme = input.slice(schemeMatch[0].length);
  // Split authority from path/query/fragment
  let authEnd = afterScheme.length;
  for (let i = 0; i < afterScheme.length; i++) {
    const ch = afterScheme[i];
    if (ch === '/' || ch === '?' || ch === '#') {
      authEnd = i;
      break;
    }
  }
  const authority = afterScheme.slice(0, authEnd);
  const rest = afterScheme.slice(authEnd);

  if (!authority) {
    throw new DomainError('VALIDATION', 'URL is missing a hostname.');
  }
  // Reject embedded credentials (user:pass@host) — credentials belong in encrypted storage.
  if (authority.includes('@')) {
    throw new DomainError(
      'VALIDATION',
      'Embedded credentials (user:pass@host) in URLs are not allowed. Use encrypted Source Credentials instead.',
    );
  }

  let host: string;
  let isIpv6 = false;
  let portStr = '';

  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close < 2) {
      throw new DomainError('VALIDATION', 'Malformed IPv6 host in URL.');
    }
    host = authority.slice(1, close).toLowerCase();
    isIpv6 = true;
    const afterBracket = authority.slice(close + 1);
    if (afterBracket.length > 0) {
      if (!afterBracket.startsWith(':')) {
        throw new DomainError('VALIDATION', 'Malformed port after IPv6 host.');
      }
      portStr = afterBracket.slice(1);
    }
  } else {
    const colon = authority.indexOf(':');
    if (colon >= 0) {
      host = authority.slice(0, colon).toLowerCase();
      portStr = authority.slice(colon + 1);
    } else {
      host = authority.toLowerCase();
    }
  }

  if (!host || host.length > 253) {
    throw new DomainError('VALIDATION', 'URL hostname is invalid.');
  }
  if (!isIpv6 && !/^[a-z0-9.-]+$/.test(host)) {
    throw new DomainError('VALIDATION', 'URL hostname contains invalid characters.');
  }

  let port: number | null = null;
  if (portStr.length > 0) {
    if (!/^\d{1,5}$/.test(portStr)) {
      throw new DomainError('VALIDATION', 'URL port is invalid.');
    }
    const p = Number(portStr);
    if (p < 1 || p > 65535) {
      throw new DomainError('VALIDATION', 'URL port must be between 1 and 65535.');
    }
    port = p;
  }

  // Split path, query, fragment
  let fragment = '';
  let beforeFrag = rest;
  const hashIdx = rest.indexOf('#');
  if (hashIdx >= 0) {
    fragment = rest.slice(hashIdx + 1);
    beforeFrag = rest.slice(0, hashIdx);
  }
  let query = '';
  let rawPath = beforeFrag;
  const qIdx = beforeFrag.indexOf('?');
  if (qIdx >= 0) {
    query = beforeFrag.slice(qIdx + 1);
    rawPath = beforeFrag.slice(0, qIdx);
  }
  const path = normalizePath(rawPath || '/');
  const defaultPort = scheme === 'https' ? 443 : 80;
  const portPart = port !== null && port !== defaultPort ? `:${port}` : '';
  const hostPart = isIpv6 ? `[${host}]` : host;
  const origin = `${scheme}://${hostPart}${portPart}`;
  const href = `${origin}${path}${query ? `?${query}` : ''}${fragment ? `#${fragment}` : ''}`;

  return { scheme, host, isIpv6, port, path, query, fragment, origin, href };
}

function hasControlOrWhitespace(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(str);
}

function normalizePath(path: string): string {
  const leadingSlash = path.startsWith('/');
  const trailingSlash = path.length > 1 && path.endsWith('/');
  const segments = path.split('/');
  const out: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      out.pop();
    } else {
      out.push(seg);
    }
  }
  if (out.length === 0) return '/';
  return `${leadingSlash ? '/' : ''}${out.join('/')}${trailingSlash ? '/' : ''}`;
}

/** Resolve a possibly relative URL reference against an absolute HTTP(S) base URL. */
export function resolveHttpUrl(baseUrl: string, reference: string): string | null {
  const ref = reference.trim();
  if (!ref) return null;
  if (/^(?:javascript|data|mailto|tel|vbscript|file):/i.test(ref)) return null;

  try {
    if (/^https?:\/\//i.test(ref)) {
      return parseHttpUrl(ref).href;
    }
    const base = parseHttpUrl(baseUrl);
    if (ref.startsWith('//')) {
      return parseHttpUrl(`${base.scheme}:${ref}`).href;
    }
    if (ref.startsWith('#')) {
      return parseHttpUrl(`${base.origin}${base.path}${base.query ? `?${base.query}` : ''}${ref}`)
        .href;
    }
    if (ref.startsWith('?')) {
      return parseHttpUrl(`${base.origin}${base.path}${ref}`).href;
    }
    if (ref.startsWith('/')) {
      return parseHttpUrl(`${base.origin}${ref}`).href;
    }
    const lastSlash = base.path.lastIndexOf('/');
    const baseDir = lastSlash >= 0 ? base.path.slice(0, lastSlash + 1) : '/';
    return parseHttpUrl(`${base.origin}${baseDir}${ref}`).href;
  } catch {
    return null;
  }
}

/**
 * Canonicalize an HTTP(S) URL for deterministic cross-poll deduplication:
 * strips tracking query params, sorts remaining params, strips fragment & trailing slash.
 */
export function canonicalizeUrl(raw: string): string {
  const parsed = parseHttpUrl(raw);
  let path = parsed.path;
  if (path.length > 1 && path.endsWith('/')) {
    path = path.slice(0, -1);
  }
  const keptParams: string[] = [];
  if (parsed.query) {
    for (const pair of parsed.query.split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const rawKey = eq >= 0 ? pair.slice(0, eq) : pair;
      const keyLower = rawKey.toLowerCase();
      if (keyLower.startsWith('utm_') || TRACKING_PARAMS.has(keyLower)) continue;
      keptParams.push(pair);
    }
    keptParams.sort();
  }
  const q = keptParams.length > 0 ? `?${keptParams.join('&')}` : '';
  return `${parsed.origin}${path}${q}`;
}

// ---------------------------------------------------------------------------
// SSRF IP & Host Validation (IPv4 including decimal/octal/hex + full IPv6)
// ---------------------------------------------------------------------------

/** Parse IPv4 address (standard dotted, shorthand, octal, hex, or 32-bit decimal) -> unsigned 32-bit int or null. */
export function parseIpv4ToUint32(input: string): number | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed || !/^[0-9a-fx.]+$/.test(trimmed)) return null;
  const parts = trimmed.split('.');
  if (parts.length < 1 || parts.length > 4) return null;

  const nums: number[] = [];
  for (const p of parts) {
    if (!p) return null;
    let val: number;
    if (p.startsWith('0x')) {
      if (p.length <= 2 || !/^0x[0-9a-f]+$/.test(p)) return null;
      val = Number.parseInt(p.slice(2), 16);
    } else if (p.length > 1 && p.startsWith('0')) {
      if (!/^0[0-7]+$/.test(p)) return null;
      val = Number.parseInt(p, 8);
    } else {
      if (!/^\d+$/.test(p)) return null;
      val = Number.parseInt(p, 10);
    }
    if (!Number.isSafeInteger(val) || val < 0) return null;
    nums.push(val);
  }

  // POSIX inet_aton rules: last part holds remaining host bits
  let result = 0;
  for (let i = 0; i < nums.length - 1; i++) {
    if (nums[i]! > 255) return null;
    result = ((result << 8) | nums[i]!) >>> 0;
  }
  const last = nums[nums.length - 1]!;
  const maxLast = 2 ** (8 * (5 - nums.length)) - 1;
  if (last > maxLast) return null;
  if (nums.length === 1) return last >>> 0;
  if (nums.length === 2) return ((nums[0]! << 24) | last) >>> 0;
  if (nums.length === 3) return ((nums[0]! << 24) | (nums[1]! << 16) | last) >>> 0;
  return ((nums[0]! << 24) | (nums[1]! << 16) | (nums[2]! << 8) | last) >>> 0;
}

function isPrivateIpv4Uint32(ip: number): boolean {
  const a = (ip >>> 24) & 0xff;
  const b = (ip >>> 16) & 0xff;
  const c = (ip >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT RFC 6598)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
  return false;
}

/** Parse IPv6 address (with optional :: compression and embedded IPv4) into 8 16-bit groups. */
function parseIpv6Groups(raw: string): number[] | null {
  // Strip optional zone ID (e.g. fe80::1%eth0)
  const zoneIdx = raw.indexOf('%');
  let addr = (zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw).toLowerCase();
  if (addr.startsWith('[') && addr.endsWith(']')) addr = addr.slice(1, -1);
  if (!addr.includes(':')) return null;

  // Handle embedded dotted-quad IPv4 suffix (e.g. ::ffff:127.0.0.1)
  const lastColon = addr.lastIndexOf(':');
  const tail = addr.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4ToUint32(tail);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dbl = addr.split('::');
  if (dbl.length > 2) return null;
  const left = dbl[0] ? dbl[0].split(':') : [];
  const right = dbl.length === 2 && dbl[1] ? dbl[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if ((dbl.length === 1 && missing !== 0) || (dbl.length === 2 && missing < 1)) return null;

  const parts = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (parts.length !== 8) return null;

  const groups: number[] = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    groups.push(Number.parseInt(p, 16));
  }
  return groups;
}

/** Returns true if an IPv4 or IPv6 address belongs to a private, loopback, link-local, or reserved range. */
export function isPrivateOrReservedIp(ip: string): boolean {
  const v4 = parseIpv4ToUint32(ip);
  if (v4 !== null) return isPrivateIpv4Uint32(v4);

  const g = parseIpv6Groups(ip);
  if (!g) return false;

  const g0 = g[0]!;
  const g1 = g[1]!;
  const g2 = g[2]!;
  const g3 = g[3]!;
  const g4 = g[4]!;
  const g5 = g[5]!;
  const g6 = g[6]!;
  const g7 = g[7]!;

  const allZeroPrefix6 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix6 && g6 === 0 && (g7 === 0 || g7 === 1)) return true;
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const mappedV4 = ((g6 << 16) | g7) >>> 0;
    return isPrivateIpv4Uint32(mappedV4);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix embedding IPv4)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    const mappedV4 = ((g6 << 16) | g7) >>> 0;
    return isPrivateIpv4Uint32(mappedV4);
  }
  // 100::/64 (discard-only)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // fc00::/7 (Unique Local Addresses)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local) and fec0::/10 (Site-local deprecated)
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (Documentation)
  if (g0 === 0x2001 && g1 === 0x0db8) return true;
  // 2002::/16 (6to4 — inspect embedded IPv4)
  if (g0 === 0x2002) {
    const embedded = ((g1 << 16) | g2) >>> 0;
    return isPrivateIpv4Uint32(embedded);
  }
  return false;
}

/**
 * Validate that a URL is safe for outbound public HTTP(S) fetching (SSRF syntactic guard).
 * On Node runtimes, pair this with DNS resolution IP checking on every redirect hop.
 */
export function assertPublicHttpUrl(raw: string, opts?: { allowPrivate?: boolean }): ParsedHttpUrl {
  const parsed = parseHttpUrl(raw);
  if (opts?.allowPrivate) return parsed;

  const host = parsed.host.replace(/\.$/, ''); // strip trailing DNS root dot
  if (!host) {
    throw new DomainError('VALIDATION', 'URL hostname is empty.');
  }

  if (BLOCKED_HOSTNAMES.has(host)) {
    throw new DomainError('VALIDATION', `Blocked internal hostname "${host}".`);
  }
  for (const suffix of BLOCKED_SUFFIXES) {
    if (host.endsWith(suffix)) {
      throw new DomainError('VALIDATION', `Blocked internal domain "${host}".`);
    }
  }

  // Check IPv6 literal or IPv4 literal (including obfuscated hex/octal/decimal forms)
  if (parsed.isIpv6) {
    if (!parseIpv6Groups(host)) {
      throw new DomainError('VALIDATION', 'Invalid IPv6 address in URL.');
    }
    if (isPrivateOrReservedIp(host)) {
      throw new DomainError('VALIDATION', 'Private or reserved IPv6 addresses are blocked.');
    }
    return parsed;
  }

  const ipv4 = parseIpv4ToUint32(host);
  if (ipv4 !== null) {
    if (isPrivateIpv4Uint32(ipv4)) {
      throw new DomainError('VALIDATION', 'Private or reserved IPv4 addresses are blocked.');
    }
    return parsed;
  }

  // Reject single-label hostnames (e.g., "redis", "postgres", "metadata", "db")
  if (!host.includes('.')) {
    throw new DomainError('VALIDATION', 'Host must be a valid public domain name.');
  }

  return parsed;
}
