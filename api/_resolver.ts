export async function resolve302Url(rawUrl: string): Promise<string> {
  if (!rawUrl) return rawUrl;
  let cleanUrl = rawUrl;
  if (cleanUrl.includes('corsproxy.io/?')) {
    cleanUrl = decodeURIComponent(cleanUrl.split('corsproxy.io/?')[1]);
  }

  try {
    new URL(cleanUrl);
  } catch {
    return rawUrl;
  }

  const customHeaders = {
    'User-Agent': 'VLC/3.0.18 LibVLC/3.0.18',
    'Accept': '*/*'
  };

  try {
    // 1. Try HEAD with redirect: manual
    let res = await fetch(cleanUrl, {
      method: 'HEAD',
      redirect: 'manual',
      headers: customHeaders,
      signal: AbortSignal.timeout(6000)
    });

    let loc = res.headers.get('location');
    if (loc) {
      const resolved = new URL(loc, cleanUrl).toString();
      console.log(`[302_RESOLVER_VERCEL] HEAD Location header: ${resolved}`);
      return resolved;
    }

    // 2. Try GET with redirect: manual and Range header
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      res = await fetch(cleanUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: { ...customHeaders, 'Range': 'bytes=0-10' },
        signal: controller.signal
      });
      clearTimeout(timeout);

      loc = res.headers.get('location');
      if (loc) {
        const resolved = new URL(loc, cleanUrl).toString();
        console.log(`[302_RESOLVER_VERCEL] GET Location header: ${resolved}`);
        return resolved;
      }
    } catch (e) {
      clearTimeout(timeout);
    }

    // 3. Try GET with redirect: follow and quick abort
    const controllerFollow = new AbortController();
    const timeoutFollow = setTimeout(() => controllerFollow.abort(), 6000);
    try {
      res = await fetch(cleanUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: { ...customHeaders, 'Range': 'bytes=0-10' },
        signal: controllerFollow.signal
      });
      clearTimeout(timeoutFollow);

      if (res.url && res.url !== cleanUrl && !res.url.includes('corsproxy.io')) {
        console.log(`[302_RESOLVER_VERCEL] Followed redirect to: ${res.url}`);
        return res.url;
      }
    } catch (e) {
      clearTimeout(timeoutFollow);
    }

    return cleanUrl;
  } catch (err: any) {
    console.warn(`[302_RESOLVER_VERCEL_WARN] Failed for ${cleanUrl}: ${err.message}`);
    return cleanUrl;
  }
}

export interface RedirectInspectionResult {
  originalUrl: string;
  hops: string[];
  hopStatuses: number[];
  error?: string;
}

const TOKEN_QUERY_REGEX = /[?&](token|auth|hash|sig|md5|hmac|wmsAuthSign|hdnea|expires|play|key|session|sid)=/i;

function looksLikeTokenUrl(urlStr: string): boolean {
  if (!urlStr) return false;
  if (TOKEN_QUERY_REGEX.test(urlStr)) return true;
  if (/\/token\/[^/]+\//i.test(urlStr)) return true;
  try {
    const parsed = new URL(urlStr);
    const pathAndQuery = `${parsed.pathname}${parsed.search}`;
    if (/(?:^|[^a-z0-9])play(?:[^a-z0-9]|$)/i.test(pathAndQuery)) return true;
    if (/\/play/i.test(parsed.pathname)) return true;
    if (/(?:^|[.-])play(?:[.-]|\d|$)/i.test(parsed.hostname)) return true;
  } catch {
    if (/(?:^|[^a-z0-9])play(?:[^a-z0-9]|$)/i.test(urlStr)) return true;
  }
  return false;
}

export async function inspectRedirectChain(rawUrl: string, maxHops: number = 4): Promise<RedirectInspectionResult> {
  if (!rawUrl) {
    return { originalUrl: rawUrl, hops: [], hopStatuses: [], error: 'Empty URL' };
  }

  let cleanUrl = rawUrl;
  if (cleanUrl.includes('corsproxy.io/?')) {
    cleanUrl = decodeURIComponent(cleanUrl.split('corsproxy.io/?')[1]);
  }

  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { originalUrl: cleanUrl, hops: [], hopStatuses: [], error: 'Unsupported protocol' };
    }
  } catch {
    return { originalUrl: rawUrl, hops: [], hopStatuses: [], error: 'Invalid URL' };
  }

  const customHeaders = {
    'User-Agent': 'VLC/3.0.18 LibVLC/3.0.18',
    'Accept': '*/*',
    'Range': 'bytes=0-10'
  };

  const visited = new Set<string>([cleanUrl]);
  const hops: string[] = [];
  const hopStatuses: number[] = [];

  try {
    for (let step = 0; step < maxHops; step++) {
      const current = hops.length === 0 ? cleanUrl : hops[hops.length - 1];

      // Stop immediately before hitting a tokenized edge stream URL
      if (hops.length > 0 && looksLikeTokenUrl(current)) {
        break;
      }

      let nextLocation: string | null = null;
      let statusCode = 0;

      // Single fast GET with redirect: manual (avoids double HEAD+GET latency & timeouts)
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      try {
        const getRes = await fetch(current, {
          method: 'GET',
          redirect: 'manual',
          headers: customHeaders,
          signal: controller.signal
        });
        clearTimeout(timeout);
        statusCode = getRes.status;
        const loc = getRes.headers.get('location');

        if (getRes.status >= 300 && getRes.status < 400 && loc) {
          nextLocation = new URL(loc, current).toString();
          try { await getRes.body?.cancel(); } catch {}
        } else if (getRes.status === 200) {
          // Only inspect first 2KB if URL or content-type indicates .m3u8 playlist
          const contentType = (getRes.headers.get('content-type') || '').toLowerCase();
          if (current.toLowerCase().includes('.m3u8') || contentType.includes('mpegurl')) {
            try {
              const reader = getRes.body?.getReader();
              if (reader) {
                const { value } = await reader.read();
                const snippet = value ? new TextDecoder().decode(value).slice(0, 2048) : '';
                try { await reader.cancel(); } catch {}
                if (snippet.includes('#EXTM3U')) {
                  const lines = snippet.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                  const targetLine = lines.find(l => !l.startsWith('#') && !/\.(ts|m4s|mp4|mkv|avi|mov)(\?|$)/i.test(l));
                  if (targetLine) {
                    const resolvedLine = new URL(targetLine, current).toString();
                    if (resolvedLine !== current) {
                      nextLocation = resolvedLine;
                    }
                  }
                }
              }
            } catch {
              // Ignore snippet read errors
            }
          } else {
            try { await getRes.body?.cancel(); } catch {}
          }
        } else {
          try { await getRes.body?.cancel(); } catch {}
        }
      } catch (e: any) {
        clearTimeout(timeout);
        if (hops.length === 0) {
          return {
            originalUrl: cleanUrl,
            hops,
            hopStatuses,
            error: e?.name === 'AbortError' ? 'Timeout (2.5s)' : (e?.message || 'Fetch error')
          };
        }
      }

      if (statusCode) hopStatuses.push(statusCode);

      if (!nextLocation || visited.has(nextLocation)) {
        break;
      }

      visited.add(nextLocation);
      hops.push(nextLocation);
    }

    return { originalUrl: cleanUrl, hops, hopStatuses };
  } catch (err: any) {
    return {
      originalUrl: cleanUrl,
      hops,
      hopStatuses,
      error: err?.message || 'Inspection failed'
    };
  }
}

