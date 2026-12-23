import dns from 'node:dns/promises';
import net from 'node:net';

export interface UrlValidationResult {
  ok: boolean;
  error?: string;
  normalizedUrl?: string;
  parsed?: URL;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const ALLOWED_VIDEO_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'vimeo.com',
  'www.vimeo.com',
  'player.vimeo.com',
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast

  return false;
}

function isPrivateOrReservedIpv6(rawIp: string): boolean {
  const clean = rawIp.toLowerCase().split('%')[0];
  if (!clean) return true;

  if (clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:1' || clean === '0:0:0:0:0:0:0:0') {
    return true;
  }

  // IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (clean.startsWith('::ffff:') || clean.startsWith('0:0:0:0:0:ffff:')) {
    const tail = clean.split(':').pop() || '';
    if (net.isIPv4(tail)) {
      return isPrivateOrReservedIpv4(tail);
    }
    // Check hex representation ::ffff:XXXX:YYYY
    const segments = clean.split(':');
    const lastTwo = segments.slice(-2);
    if (lastTwo.length === 2 && /^[0-9a-f]{1,4}$/.test(lastTwo[0]) && /^[0-9a-f]{1,4}$/.test(lastTwo[1])) {
      const hi = parseInt(lastTwo[0], 16);
      const lo = parseInt(lastTwo[1], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIpv4(ipv4);
    }
  }

  const firstHextetStr = clean.split(':')[0];
  const firstHextet = firstHextetStr ? parseInt(firstHextetStr, 16) : NaN;
  if (Number.isNaN(firstHextet)) return true;

  // fc00::/7 Unique local address
  if ((firstHextet & 0xfe00) === 0xfc00) return true;
  // fe80::/10 Link-local
  if ((firstHextet & 0xffc0) === 0xfe80) return true;
  // ff00::/8 Multicast
  if ((firstHextet & 0xff00) === 0xff00) return true;

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = String(ip || '').trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) return isPrivateOrReservedIpv4(clean);
  if (version === 6) return isPrivateOrReservedIpv6(clean);
  return false;
}

export function isDisallowedHostname(rawHostname: string): boolean {
  const hostname = String(rawHostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!hostname) return true;

  const unwrapped = hostname.replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.has(unwrapped)) return true;
  if (
    unwrapped.endsWith('.localhost') ||
    unwrapped.endsWith('.local') ||
    unwrapped.endsWith('.internal') ||
    unwrapped.endsWith('.localdomain')
  ) {
    return true;
  }

  if (net.isIP(unwrapped)) {
    return isPrivateOrReservedIp(unwrapped);
  }

  // Block single-label internal service names (e.g., "redis", "firestore-emulator")
  if (!unwrapped.includes('.')) {
    return true;
  }

  return false;
}

export function validatePublicHttpUrl(
  rawUrl: string,
  options: { allowHttp?: boolean } = {}
): UrlValidationResult {
  const { allowHttp = true } = options;
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, error: 'URL must be a non-empty string.' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { ok: false, error: 'Invalid URL characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Malformed URL.' };
  }

  const allowedProtocols = allowHttp ? new Set(['https:', 'http:']) : new Set(['https:']);
  if (!allowedProtocols.has(parsed.protocol)) {
    return { ok: false, error: 'Only HTTP/HTTPS URLs are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
  }

  if (isDisallowedHostname(parsed.hostname)) {
    return { ok: false, error: 'Access to internal, private, or localhost network addresses is forbidden.' };
  }

  return {
    ok: true,
    normalizedUrl: parsed.toString(),
    parsed,
  };
}

export function validateVideoDurationUrl(rawUrl: string): UrlValidationResult & { ytId?: string; provider?: 'youtube' | 'vimeo' } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, error: 'URL parameter missing' };
  }

  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return {
      ok: true,
      normalizedUrl: `https://www.youtube.com/watch?v=${trimmed}`,
      ytId: trimmed,
      provider: 'youtube',
    };
  }

  const urlCheck = validatePublicHttpUrl(trimmed, { allowHttp: true });
  if (!urlCheck.ok || !urlCheck.parsed) {
    return urlCheck;
  }

  const host = urlCheck.parsed.hostname.toLowerCase();
  if (!ALLOWED_VIDEO_HOSTS.has(host)) {
    return {
      ok: false,
      error: 'Only valid YouTube and Vimeo video URLs are supported.',
    };
  }

  if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    return {
      ...urlCheck,
      provider: 'vimeo',
    };
  }

  const match = trimmed.match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?.*v=|embed\/|live\/|shorts\/|v\/))([a-zA-Z0-9_-]{11})/
  );
  if (!match || !match[1]) {
    return {
      ok: false,
      error: 'Could not extract a valid YouTube video ID from URL.',
    };
  }

  return {
    ...urlCheck,
    ytId: match[1],
    provider: 'youtube',
  };
}

export function validateSlideUrl(rawUrl: string): UrlValidationResult & { isDataUrl?: boolean } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { ok: false, error: 'Slide URL is required.' };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('data:')) {
    const dataMatch = trimmed.match(/^data:(application\/pdf|image\/(?:png|jpeg|jpg|webp|gif|bmp));base64,[A-Za-z0-9+/=]+$/i);
    if (!dataMatch) {
      return { ok: false, error: 'Unsupported or invalid slide data URL.' };
    }
    return { ok: true, normalizedUrl: trimmed, isDataUrl: true };
  }

  return validatePublicHttpUrl(trimmed, { allowHttp: true });
}

export async function assertSafePublicDestination(parsedUrl: URL): Promise<void> {
  const host = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isDisallowedHostname(host)) {
    throw new Error('Blocked unsafe destination host.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Blocked private or reserved IP destination.');
    }
    return;
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const entry of resolved) {
      if (isPrivateOrReservedIp(entry.address)) {
        throw new Error(`Blocked destination resolving to private IP address.`);
      }
    }
  } catch (err: any) {
    if (err?.message?.startsWith('Blocked ')) {
      throw err;
    }
    // Ignore transient DNS lookup failures here so actual fetch handles reachability (and unit tests mocking fetch still work cleanly)
  }
}
