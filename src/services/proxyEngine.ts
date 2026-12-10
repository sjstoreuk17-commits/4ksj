/**
 * Bulletproof Proxy Engine
 * Fallback chain: Direct -> CodeTabs -> AllOrigins -> CORSProxy.io
 */

const CACHE_PREFIX = 'iptv_cache_';
const CACHE_EXPIRY = 5 * 60 * 1000; // 5 minutes

interface CachedData {
  data: any;
  timestamp: number;
}

/**
 * Encodes URL strictly as per user requirement
 */
function encodeTargetUrl(url: string): string {
  return encodeURIComponent(url);
}

/**
 * Resolves 302/301 redirects to obtain the direct original CDN source URL.
 */
export async function resolveDirectMediaUrl(url: string): Promise<string> {
  if (!url) return url;

  // Strip any existing corsproxy wrapper
  let cleanUrl = url;
  if (cleanUrl.includes('corsproxy.io/?')) {
    cleanUrl = decodeURIComponent(cleanUrl.split('corsproxy.io/?')[1]);
  }

  console.log('[PROXY] Resolving direct media source for:', cleanUrl);

  // 1. Primary: Use our Express backend 302 resolver API route
  try {
    const res = await fetch(`/api/resolve-direct?url=${encodeURIComponent(cleanUrl)}`);
    if (res.ok) {
      const data = await res.json();
      if (data.resolvedUrl && typeof data.resolvedUrl === 'string' && !data.resolvedUrl.includes('corsproxy.io')) {
        console.log('[PROXY] Resolved direct URL via server API:', data.resolvedUrl);
        return data.resolvedUrl;
      }
    }
  } catch (e) {
    console.warn('[PROXY] Server resolve-direct API failed, attempting client direct fetch...', e);
  }

  // 2. Client-side fetch fallback (if backend unavailable)
  try {
    const res = await fetch(cleanUrl, { method: 'HEAD', redirect: 'follow' });
    if (res.url && res.url !== cleanUrl && !res.url.includes('corsproxy.io')) {
      console.log('[PROXY] Resolved direct URL via client response.url:', res.url);
      return res.url;
    }
  } catch (e) {
    // Ignore direct HEAD errors
  }

  // Always return the clean raw URL, never wrap in corsproxy
  return cleanUrl;
}

/**
 * Resolves batch of 302/301 redirects to obtain direct original CDN source URLs.
 */
export async function resolveDirectMediaUrlsBatch(urls: string[]): Promise<string[]> {
  if (!urls || urls.length === 0) return [];

  const cleanUrls = urls.map(u => {
    if (u && u.includes('corsproxy.io/?')) {
      return decodeURIComponent(u.split('corsproxy.io/?')[1]);
    }
    return u;
  });

  try {
    const res = await fetch('/api/resolve-direct-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: cleanUrls })
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.resolvedUrls) && data.resolvedUrls.length === cleanUrls.length) {
        return data.resolvedUrls.map((r: string, idx: number) => {
          if (!r || typeof r !== 'string' || r.includes('corsproxy.io')) return cleanUrls[idx];
          return r;
        });
      }
    }
  } catch (e) {
    console.warn('[PROXY] Batch server resolve failed, falling back to serial resolve:', e);
  }

  // Fallback to serial resolve
  const results: string[] = [];
  for (const u of cleanUrls) {
    results.push(await resolveDirectMediaUrl(u));
  }
  return results;
}

export interface RedirectInspectionResult {
  originalUrl: string;
  hops: string[];
  hopStatuses: number[];
  error?: string;
}

export interface CenterLinkAnalysis {
  originalUrl: string;
  originalHost: string;
  hops: string[];
  hopStatuses: number[];
  centerLink: string | null;
  centerHost: string | null;
  centerUsername: string | null;
  centerPassword: string | null;
  credsChanged: boolean;
  finalUrl: string;
  finalHost: string;
  hasTokenFinal: boolean;
  hasUserPassInCenter: boolean;
  domainChanged: boolean;
  status: 'center_shifted' | 'token_only' | 'same_domain' | 'error';
  error?: string;
}

function getNormalizedHost(urlStr: string): string {
  if (!urlStr) return '';
  try {
    return new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function looksLikeTokenUrl(
  urlStr: string,
  safeUser?: string,
  safePass?: string
): boolean {
  if (!urlStr) return false;
  if (/[?&](token|auth|hash|sig|md5|hmac|wmsAuthSign|hdnea|expires|play|key|session|sid)=/i.test(urlStr)) {
    return true;
  }
  if (/\/token\/[^/]+\//i.test(urlStr)) return true;

  try {
    const parsed = new URL(urlStr);
    let pathAndQuery = `${parsed.pathname}${parsed.search}`;

    // Do not flag the user's own login username/password if they happen to contain "play" (e.g. webplayer44)
    if (safeUser && safeUser.length >= 3) {
      pathAndQuery = pathAndQuery.split(safeUser).join('');
    }
    if (safePass && safePass.length >= 3) {
      pathAndQuery = pathAndQuery.split(safePass).join('');
    }

    // Any "play" text in path/query (e.g. /live/play/..., /play/..., ?play, /playlist, /player) -> NOT a center link
    if (/play/i.test(pathAndQuery)) return true;
    // Subdomain/host prefixes like play.cdn.com or play1.server.xyz
    if (/(?:^|[.-])play(?:[.-]|\d|$)/i.test(parsed.hostname)) return true;
  } catch {
    if (/(?:^|[^a-z0-9])play(?:[^a-z0-9]|$)/i.test(urlStr)) return true;
  }

  return false;
}

const RESERVED_PATH_SEGMENTS = new Set([
  'live',
  'movie',
  'movies',
  'series',
  'token',
  'auth',
  'hls',
  'play',
  'player',
  'playback',
  'playlist',
  'stream',
  'watch',
  'key',
  'cdn',
  'edge',
  'chunk',
  'chunklist',
  'index',
  'master',
  'manifest',
  'redirect',
  'get.php'
]);

function isPlausibleCredentialSegment(seg: string): boolean {
  if (!seg) return false;
  const lower = seg.toLowerCase();
  if (RESERVED_PATH_SEGMENTS.has(lower)) return false;
  if (/(?:^|[^a-z0-9])play(?:[^a-z0-9]|$)/i.test(lower)) return false;
  // Base64 / JWT / HMAC path tokens are typically very long (>= 36 chars)
  if (seg.length >= 36) return false;
  return true;
}

export function extractUrlCredentials(urlStr: string): { username: string; password: string } | null {
  if (!urlStr) return null;
  try {
    const parsed = new URL(urlStr);

    // 1. Check query params (?username=...&password=... or ?user=...&pass=...)
    const qUser = parsed.searchParams.get('username') || parsed.searchParams.get('user') || parsed.searchParams.get('u');
    const qPass = parsed.searchParams.get('password') || parsed.searchParams.get('pass') || parsed.searchParams.get('p');
    if (qUser && qPass && isPlausibleCredentialSegment(qUser) && isPlausibleCredentialSegment(qPass)) {
      return { username: qUser, password: qPass };
    }

    // 2. Check path segments
    const segs = parsed.pathname.split('/').filter(Boolean).map(s => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });

    // If URL path has a "play" segment anywhere, it is an edge play link, not user/pass center credentials
    if (segs.some(s => s.toLowerCase() === 'play' || s.toLowerCase() === 'token')) {
      return null;
    }

    if (segs.length >= 4 && ['live', 'movie', 'movies', 'vod', 'series', 'stream', 'hls', 'ch', 'tv'].includes(segs[0].toLowerCase())) {
      const user = segs[1];
      const pass = segs[2];
      if (isPlausibleCredentialSegment(user) && isPlausibleCredentialSegment(pass)) {
        return { username: user, password: pass };
      }
    }

    // 3. Path without prefix: /username/password/1234 or /username/password/1234.mkv or /username/password/1234.mp4
    if (segs.length >= 3) {
      const last = segs[segs.length - 1];
      const maybeUser = segs[segs.length - 3];
      const maybePass = segs[segs.length - 2];
      const isStreamTail = /^[a-z0-9._-]+(?:\.[a-z0-9]+)?$/i.test(last);
      if (isStreamTail && isPlausibleCredentialSegment(maybeUser) && isPlausibleCredentialSegment(maybePass)) {
        return { username: maybeUser, password: maybePass };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function analyzeCenterLink(
  inspection: RedirectInspectionResult,
  context: { loginUrl?: string; username?: string; password?: string }
): CenterLinkAnalysis {
  const originalHost = getNormalizedHost(inspection.originalUrl);
  const loginHost = getNormalizedHost(context.loginUrl || '');
  const baseHosts = new Set<string>([originalHost, loginHost].filter(Boolean));

  const originalCreds = extractUrlCredentials(inspection.originalUrl);
  const baseUsername = context.username || originalCreds?.username || '';
  const basePassword = context.password || originalCreds?.password || '';

  const hops = Array.isArray(inspection.hops) ? inspection.hops : [];
  const finalUrl = hops.length > 0 ? hops[hops.length - 1] : inspection.originalUrl;
  const finalHost = getNormalizedHost(finalUrl);
  const hasTokenFinal = looksLikeTokenUrl(finalUrl, baseUsername, basePassword);

  // Filter for non-token/non-play hops whose domain/hostname differs from the main login/original host
  const shiftedNonTokenHops = hops.filter(h => {
    if (looksLikeTokenUrl(h, baseUsername, basePassword)) return false;
    const hHost = getNormalizedHost(h);
    return !!hHost && !baseHosts.has(hHost);
  });

  // Prefer shifted non-token hop that contains ANY valid username & password (same OR changed!)
  const credShiftedHop = shiftedNonTokenHops.find(h => extractUrlCredentials(h) !== null);

  const centerLink = credShiftedHop || shiftedNonTokenHops[0] || null;
  const centerHost = centerLink ? getNormalizedHost(centerLink) : null;
  const centerCreds = centerLink ? extractUrlCredentials(centerLink) : null;
  const centerUsername = centerCreds ? centerCreds.username : null;
  const centerPassword = centerCreds ? centerCreds.password : null;
  const hasUserPassInCenter = Boolean(centerUsername && centerPassword);
  const credsChanged = Boolean(
    hasUserPassInCenter &&
      baseUsername &&
      basePassword &&
      (centerUsername !== baseUsername || centerPassword !== basePassword)
  );

  const anyDomainChanged = hops.some(h => {
    const hHost = getNormalizedHost(h);
    return !!hHost && !baseHosts.has(hHost);
  });

  let status: CenterLinkAnalysis['status'] = 'same_domain';
  if (centerLink) {
    status = 'center_shifted';
  } else if (anyDomainChanged) {
    status = 'token_only';
  } else if (inspection.error && hops.length === 0) {
    status = 'error';
  }

  return {
    originalUrl: inspection.originalUrl,
    originalHost,
    hops,
    hopStatuses: inspection.hopStatuses || [],
    centerLink,
    centerHost,
    centerUsername,
    centerPassword,
    credsChanged,
    finalUrl,
    finalHost,
    hasTokenFinal,
    hasUserPassInCenter,
    domainChanged: anyDomainChanged,
    status,
    error: inspection.error
  };
}

export async function inspectRedirectChainBatch(urls: string[]): Promise<RedirectInspectionResult[]> {
  if (!urls || urls.length === 0) return [];

  const cleanUrls = urls.map(u => {
    if (u && u.includes('corsproxy.io/?')) {
      return decodeURIComponent(u.split('corsproxy.io/?')[1]);
    }
    return u;
  });

  const res = await fetch('/api/inspect-redirects-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls: cleanUrls })
  });

  if (!res.ok) {
    throw new Error(`Redirect inspection batch failed (${res.status})`);
  }

  const data = await res.json();
  if (!Array.isArray(data.results)) {
    throw new Error('Invalid response from inspect-redirects-batch');
  }
  return data.results;
}

function parseRawOrJsonPayload(text: string): any {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Empty response from server');
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) {
    throw new Error('Received HTML challenge or error page instead of API/M3U data');
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return text;
  }
}

function toggleProtocolUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
      if (parsed.port === '80') parsed.port = '';
      return parsed.toString();
    }
    if (parsed.protocol === 'https:') {
      parsed.protocol = 'http:';
      if (parsed.port === '443') parsed.port = '';
      return parsed.toString();
    }
  } catch {
    // fallback string swap
    if (rawUrl.startsWith('http://')) {
      return rawUrl.replace(/^http:\/\//i, 'https://').replace(':80/', '/');
    }
    if (rawUrl.startsWith('https://')) {
      return rawUrl.replace(/^https:\/\//i, 'http://');
    }
  }
  return null;
}

/**
 * Fetch with server-side HTTP/HTTPS tunnel first, then public fallbacks
 */
export async function fetchApiData(url: string, useCache: boolean = true): Promise<any> {
  const cleanUrl = url.trim();

  // 1. Check Cache
  if (useCache) {
    try {
      const cached = localStorage.getItem(CACHE_PREFIX + cleanUrl);
      if (cached) {
        const parsed: CachedData = JSON.parse(cached);
        if (Date.now() - parsed.timestamp < CACHE_EXPIRY) {
          console.log('[PROXY] Serving from cache:', cleanUrl);
          return parsed.data;
        }
      }
    } catch {
      // Ignore cache read error
    }
  }

  const alternateUrl = toggleProtocolUrl(cleanUrl);
  const candidateUrls = alternateUrl && alternateUrl !== cleanUrl ? [cleanUrl, alternateUrl] : [cleanUrl];

  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';

  const attemptViaOwnServer = async (u: string) => {
    console.log('[PROXY] Attempting Server Proxy (/api/proxy):', u);
    const response = await fetch(`/api/proxy?url=${encodeTargetUrl(u)}&cache=${useCache ? 'true' : 'false'}`);
    if (!response.ok) {
      let msg = `Server proxy status ${response.status}`;
      try {
        const errJson = await response.json();
        if (errJson?.error) msg = errJson.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const text = await response.text();
    return parseRawOrJsonPayload(text);
  };

  const publicFallbacks = [
    // Direct browser fetch ONLY if it won't be blocked by Mixed Content
    async (u: string) => {
      if (isHttpsPage && u.startsWith('http://')) {
        throw new Error('Skipped direct http:// on https:// page');
      }
      console.log('[PROXY] Attempting Direct Fetch...', u);
      const response = await fetch(u);
      if (!response.ok) throw new Error('Direct fetch failed');
      const text = await response.text();
      return parseRawOrJsonPayload(text);
    },
    // CodeTabs Proxy
    async (u: string) => {
      console.log('[PROXY] Attempting CodeTabs...');
      const response = await fetch(`https://api.codetabs.com/v1/proxy/?quest=${encodeTargetUrl(u)}`);
      if (!response.ok) throw new Error('CodeTabs failed');
      const text = await response.text();
      return parseRawOrJsonPayload(text);
    },
    // AllOrigins Proxy
    async (u: string) => {
      console.log('[PROXY] Attempting AllOrigins...');
      const response = await fetch(`https://api.allorigins.win/raw?url=${encodeTargetUrl(u)}`);
      if (!response.ok) throw new Error('AllOrigins failed');
      const text = await response.text();
      return parseRawOrJsonPayload(text);
    },
    // CORSProxy.io
    async (u: string) => {
      console.log('[PROXY] Attempting CORSProxy.io...');
      const response = await fetch(`https://corsproxy.io/?${encodeTargetUrl(u)}`);
      if (!response.ok) throw new Error('CORSProxy.io failed');
      const text = await response.text();
      return parseRawOrJsonPayload(text);
    }
  ];

  let lastError: any = null;

  // Priority 1: Always try our own backend /api/proxy first (original URL first, then protocol toggle)
  for (const tUrl of candidateUrls) {
    try {
      const processedData = await attemptViaOwnServer(tUrl);
      if (useCache) {
        try {
          localStorage.setItem(CACHE_PREFIX + cleanUrl, JSON.stringify({
            data: processedData,
            timestamp: Date.now()
          }));
        } catch {
          // Ignore localStorage quota exceeded for large playlists
        }
      }
      return processedData;
    } catch (err) {
      console.warn(`[PROXY] /api/proxy failed for ${tUrl}:`, err);
      lastError = err;
    }
  }

  // Priority 2: Public fallback proxies if backend proxy couldn't reach the host
  for (const tUrl of candidateUrls) {
    for (const attempt of publicFallbacks) {
      try {
        const processedData = await attempt(tUrl);
        if (useCache) {
          try {
            localStorage.setItem(CACHE_PREFIX + cleanUrl, JSON.stringify({
              data: processedData,
              timestamp: Date.now()
            }));
          } catch {
            // Ignore localStorage quota exceeded
          }
        }
        return processedData;
      } catch (err) {
        console.warn(`[PROXY] Fallback attempt for ${tUrl} failed:`, err);
        lastError = err;
      }
    }
  }

  throw lastError || new Error('All proxy attempts failed');
}
