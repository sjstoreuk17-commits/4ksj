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
