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

function looksLikeTokenUrl(urlStr: string): boolean {
  if (!urlStr) return false;
  if (/[?&](token|auth|hash|sig|md5|hmac|wmsAuthSign|hdnea|expires)=/i.test(urlStr)) return true;
  if (/\/token\/[^/]+\//i.test(urlStr)) return true;
  return false;
}

export function extractUrlCredentials(urlStr: string): { username: string; password: string } | null {
  if (!urlStr) return null;
  try {
    const parsed = new URL(urlStr);

    // 1. Check query params (?username=...&password=... or ?user=...&pass=...)
    const qUser = parsed.searchParams.get('username') || parsed.searchParams.get('user') || parsed.searchParams.get('u');
    const qPass = parsed.searchParams.get('password') || parsed.searchParams.get('pass') || parsed.searchParams.get('p');
    if (qUser && qPass) {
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

    if (segs.length >= 4 && ['live', 'movie', 'series', 'play', 'stream', 'hls', 'ch', 'tv'].includes(segs[0].toLowerCase())) {
      const user = segs[1];
      const pass = segs[2];
      if (user && pass) {
        return { username: user, password: pass };
      }
    }

    // 3. Path without prefix: /username/password/1234 or /username/password/1234.ts or /username/password/1234.m3u8
    if (segs.length >= 3) {
      const last = segs[segs.length - 1];
      const maybeUser = segs[segs.length - 3];
      const maybePass = segs[segs.length - 2];
      const isStreamTail = /^[a-z0-9_-]+(?:\.[a-z0-9]+)?$/i.test(last);
      const reserved = new Set(['live', 'movie', 'series', 'token', 'auth', 'hls', 'play', 'stream', 'get.php']);
      if (isStreamTail && maybeUser && maybePass && !reserved.has(maybeUser.toLowerCase())) {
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
  const hasTokenFinal = looksLikeTokenUrl(finalUrl);

  // Filter for non-token hops whose domain/hostname differs from the main login/original host
  const shiftedNonTokenHops = hops.filter(h => {
    if (looksLikeTokenUrl(h)) return false;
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

/**
 * Fetch with fallback mechanism
 */
export async function fetchApiData(url: string, useCache: boolean = true): Promise<any> {
  // 1. Check Cache
  if (useCache) {
    const cached = localStorage.getItem(CACHE_PREFIX + url);
    if (cached) {
      const parsed: CachedData = JSON.parse(cached);
      if (Date.now() - parsed.timestamp < CACHE_EXPIRY) {
        console.log('[PROXY] Serving from cache:', url);
        return parsed.data;
      }
    }
  }

  // Auto-upgrade insecure URLs if current page is secure
  let targetUrl = url;
  if (window.location.protocol === 'https:' && targetUrl.startsWith('http:')) {
    // If it has port 80, remove it when upgrading to https
    targetUrl = url.replace('http:', 'https:').replace(':80', '');
  }

  const encodedUrl = encodeTargetUrl(targetUrl);
  const fallbacks = [
    // Step 1: Direct (Might fail CORS or Protocol in browser)
    async (u: string) => {
      console.log('[PROXY] Attempting Direct Fetch...', u);
      const response = await fetch(u);
      if (!response.ok) throw new Error('Direct fetch failed');
      const text = await response.text();
      try { return JSON.parse(text); } catch (e) { return text; }
    },
    // Step 1.1: Direct Original (if upgrade was attempted)
    ...(targetUrl !== url ? [
      async (u: string) => {
        console.log('[PROXY] Attempting Direct Original Fetch...', url);
        const response = await fetch(url);
        if (!response.ok) throw new Error('Direct Original fetch failed');
        const text = await response.text();
        try { return JSON.parse(text); } catch (e) { return text; }
      }
    ] : []),
    // Step 2: CodeTabs Proxy
    async (u: string) => {
      console.log('[PROXY] Attempting CodeTabs...');
      const encoded = encodeTargetUrl(u);
      const response = await fetch(`https://api.codetabs.com/v1/proxy/?quest=${encoded}`);
      if (!response.ok) throw new Error('CodeTabs failed');
      const text = await response.text();
      try { return JSON.parse(text); } catch (e) { return text; }
    },
    // Step 3: AllOrigins Proxy
    async (u: string) => {
      console.log('[PROXY] Attempting AllOrigins...');
      const encoded = encodeTargetUrl(u);
      const response = await fetch(`https://api.allorigins.win/raw?url=${encoded}`);
      if (!response.ok) throw new Error('AllOrigins failed');
      const text = await response.text();
      try { return JSON.parse(text); } catch (e) { return text; }
    },
    // Step 4: CORSProxy.io
    async (u: string) => {
      console.log('[PROXY] Attempting CORSProxy.io...');
      const encoded = encodeTargetUrl(u);
      const response = await fetch(`https://corsproxy.io/?${encoded}`);
      if (!response.ok) throw new Error('CORSProxy.io failed');
      const text = await response.text();
      try { return JSON.parse(text); } catch (e) { return text; }
    }
  ];

  let lastError: any = null;
  // We try each fallback with both the upgraded URL (targetUrl) and the original URL (url) if they differ
  const targetUrlsToTry = targetUrl !== url ? [targetUrl, url] : [url];

  for (const tUrl of targetUrlsToTry) {
    for (const attempt of fallbacks) {
      try {
        const data = await attempt(tUrl);
        
        // If it's a string (M3U), don't try to parse as JSON if it's already a string
        let processedData = data;
        if (typeof data === 'string') {
          try {
            processedData = JSON.parse(data);
          } catch (e) {
            // Keep as string (likely M3U content)
          }
        }

        // Save to Cache (use original URL as key)
        if (useCache) {
          localStorage.setItem(CACHE_PREFIX + url, JSON.stringify({
            data: processedData,
            timestamp: Date.now()
          }));
        }
        
        return processedData;
      } catch (err) {
        console.warn(`[PROXY] Attempt for ${tUrl} failed, moving to next...`, err);
        lastError = err;
      }
    }
  }

  throw lastError || new Error('All proxy attempts failed');
}
