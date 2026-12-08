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

const TOKEN_QUERY_REGEX = /[?&](token|auth|hash|sig|md5|hmac|wmsAuthSign|hdnea|expires)=/i;

function looksLikeTokenUrl(urlStr: string): boolean {
  if (TOKEN_QUERY_REGEX.test(urlStr)) return true;
  if (/\/token\/[^/]+\//i.test(urlStr)) return true;
  return false;
}

export async function inspectRedirectChain(rawUrl: string, maxHops: number = 6): Promise<RedirectInspectionResult> {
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
    'Accept': '*/*'
  };

  const visited = new Set<string>([cleanUrl]);
  const hops: string[] = [];
  const hopStatuses: number[] = [];

  try {
    for (let step = 0; step < maxHops; step++) {
      const current = hops.length === 0 ? cleanUrl : hops[hops.length - 1];

      // Stop before probing a tokenized edge stream URL
      if (hops.length > 0 && looksLikeTokenUrl(current)) {
        break;
      }

      let nextLocation: string | null = null;
      let statusCode = 0;

      // 1. Try HEAD with redirect: manual
      try {
        const headRes = await fetch(current, {
          method: 'HEAD',
          redirect: 'manual',
          headers: customHeaders,
          signal: AbortSignal.timeout(5000)
        });
        statusCode = headRes.status;
        const loc = headRes.headers.get('location');
        if (headRes.status >= 300 && headRes.status < 400 && loc) {
          nextLocation = new URL(loc, current).toString();
        }
      } catch {
        // Fallback to GET below
      }

      // 2. Fallback to GET with redirect: manual if HEAD didn't yield a redirect
      if (!nextLocation) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        try {
          const getRes = await fetch(current, {
            method: 'GET',
            redirect: 'manual',
            headers: { ...customHeaders, 'Range': 'bytes=0-10' },
            signal: controller.signal
          });
          statusCode = getRes.status;
          const loc = getRes.headers.get('location');

          if (getRes.status >= 300 && getRes.status < 400 && loc) {
            nextLocation = new URL(loc, current).toString();
            try { await getRes.body?.cancel(); } catch {}
          } else if (getRes.status === 200) {
            // Check if response is an .m3u8 playlist pointing to a shifted sub-playlist URL
            const contentType = (getRes.headers.get('content-type') || '').toLowerCase();
            if (current.toLowerCase().includes('.m3u8') || contentType.includes('mpegurl')) {
              try {
                const reader = getRes.body?.getReader();
                if (reader) {
                  const { value } = await reader.read();
                  const snippet = value ? new TextDecoder().decode(value).slice(0, 4096) : '';
                  try { await reader.cancel(); } catch {}
                  if (snippet.includes('#EXTM3U')) {
                    const lines = snippet.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                    const targetLine = lines.find(l => !l.startsWith('#') && !/\.ts(\?|$)/i.test(l));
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
          clearTimeout(timeout);
        } catch {
          clearTimeout(timeout);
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

