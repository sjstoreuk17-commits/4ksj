/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import { inspectRedirectChain } from './api/_resolver.ts';
import { registerCorexRoutes } from './api/_corex.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Middleware for JSON parsing
  app.use(express.json({ limit: '10mb' }));

  // Authenticated Corex Xtream-Masters Server Upload & Sync routes
  registerCorexRoutes(app);

// In-memory cache for Xtream data
let xtreamCache: Record<string, any> = {};
let lastFetch: number = 0;

// API Proxy Route to bypass CORS/Mixed-Content for both HTTP and HTTPS IPTV servers
app.get('/api/proxy', async (req, res) => {
  const targetUrl = (req.query.url as string || '').trim();
  const useCache = req.query.cache === 'true';

  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return res.status(400).json({ error: 'Unsupported protocol' });
    }
  } catch {
    return res.status(400).json({ error: 'Invalid target URL' });
  }

  // Check cache (ttl 1 hour)
  const now = Date.now();
  if (useCache && xtreamCache[targetUrl] && (now - lastFetch < 3600000)) {
    console.log(`[CACHE_HIT] ${targetUrl}`);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.send(xtreamCache[targetUrl]);
  }

  try {
    console.log(`[PROXY] Fetching: ${targetUrl}`);
    const response = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'VLC/3.0.18 LibVLC/3.0.18',
        'Accept': '*/*'
      },
      signal: AbortSignal.timeout(45000)
    });
    
    if (!response.ok) {
      return res.status(response.status).json({ 
        error: `External server responded with status: ${response.status}` 
      });
    }

    const content = await response.text();
    const trimmed = content.trim().toLowerCase();
    const isHtmlBlock = trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');

    // Simple caching for large valid lists (live/vod)
    if (!isHtmlBlock && (useCache || content.length > 100000)) {
      xtreamCache[targetUrl] = content;
      lastFetch = now;
    }

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(content);
  } catch (error: any) {
    console.error(`[PROXY_ERROR]: ${error.message}`);
    res.status(502).json({ error: 'Failed to fetch external URL', details: error.message });
  }
});

// Helper to inspect 302/301 redirects and return direct original CDN media URL
async function resolve302Url(rawUrl: string): Promise<string> {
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
      signal: AbortSignal.timeout(8000)
    });

    let loc = res.headers.get('location');
    if (loc) {
      const resolved = new URL(loc, cleanUrl).toString();
      console.log(`[302_RESOLVER] HEAD Location header: ${resolved}`);
      return resolved;
    }

    // 2. Try GET with redirect: manual and Range header
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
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
        console.log(`[302_RESOLVER] GET Location header: ${resolved}`);
        return resolved;
      }
    } catch (e) {
      clearTimeout(timeout);
    }

    // 3. Try GET with redirect: follow and quick abort
    const controllerFollow = new AbortController();
    const timeoutFollow = setTimeout(() => controllerFollow.abort(), 8000);
    try {
      res = await fetch(cleanUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: { ...customHeaders, 'Range': 'bytes=0-10' },
        signal: controllerFollow.signal
      });
      clearTimeout(timeoutFollow);

      if (res.url && res.url !== cleanUrl && !res.url.includes('corsproxy.io')) {
        console.log(`[302_RESOLVER] Followed redirect to: ${res.url}`);
        return res.url;
      }
    } catch (e) {
      clearTimeout(timeoutFollow);
    }

    return cleanUrl;
  } catch (err: any) {
    console.warn(`[302_RESOLVER_WARN] Failed for ${cleanUrl}: ${err.message}`);
    return cleanUrl;
  }
}

// Single URL 302 Direct Source Resolver Route
app.get('/api/resolve-direct', async (req, res) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }
  const resolved = await resolve302Url(targetUrl);
  res.json({ resolvedUrl: resolved, originalUrl: targetUrl });
});

// Batch 302 Direct Source Resolver Route
app.post('/api/resolve-direct-batch', async (req, res) => {
  const { urls } = req.body;
  if (!Array.isArray(urls)) {
    return res.status(400).json({ error: 'urls must be an array' });
  }

  console.log(`[RESOLVE_BATCH] Resolving 302 redirects for ${urls.length} URLs...`);

  const results: string[] = [];
  const chunkSize = 5;
  for (let i = 0; i < urls.length; i += chunkSize) {
    const chunk = urls.slice(i, i + chunkSize);
    const chunkResults = await Promise.all(chunk.map(u => resolve302Url(u)));
    results.push(...chunkResults);
  }

  res.json({ resolvedUrls: results });
});

// Single URL Multi-Hop Redirect Chain Inspector Route
app.get('/api/inspect-redirects', async (req, res) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }
  const result = await inspectRedirectChain(targetUrl);
  res.json(result);
});

// Batch Multi-Hop Redirect Chain Inspector Route
app.post('/api/inspect-redirects-batch', async (req, res) => {
  const { urls } = req.body;
  if (!Array.isArray(urls)) {
    return res.status(400).json({ error: 'urls must be an array' });
  }

  console.log(`[INSPECT_BATCH] Inspecting redirect chains for ${urls.length} URLs...`);

  const results = [];
  const chunkSize = 20;
  for (let i = 0; i < urls.length; i += chunkSize) {
    const chunk = urls.slice(i, i + chunkSize);
    const chunkResults = await Promise.all(chunk.map((u: string) => inspectRedirectChain(u)));
    results.push(...chunkResults);
  }

  res.json({ results });
});

// Image Proxy Route to safely proxy and cache external IPTV posters
app.get('/api/image-proxy', async (req, res) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).send('Missing url parameter');
  }

  // Clean target URL: upgrade to https and strip custom ports if present
  let cleanUrl = targetUrl;
  try {
    const parsed = new URL(cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`);
    parsed.protocol = 'https:';
    parsed.port = '';
    cleanUrl = parsed.toString();
  } catch (e) {
    cleanUrl = targetUrl.replace(/^http:\/\//i, 'https://').replace(/^(https?:\/\/[^\/:]+)(?::\d+)(\/.*)?$/i, '$1$2');
  }

  try {
    const response = await fetch(cleanUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Referer': cleanUrl
      },
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
      // Fallback attempt: if https failed, try original URL or weserv proxy
      const weservUrl = `https://images.weserv.nl/?url=${encodeURIComponent(targetUrl)}&w=600&fit=cover&output=jpg`;
      const weservRes = await fetch(weservUrl, { signal: AbortSignal.timeout(8000) });
      if (weservRes.ok) {
        const ct = weservRes.headers.get('content-type') || 'image/jpeg';
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        const buffer = await weservRes.arrayBuffer();
        return res.send(Buffer.from(buffer));
      }
      return res.status(response.status).send('Failed to fetch image');
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');

    const buffer = await response.arrayBuffer();
    res.send(Buffer.from(buffer));
  } catch (error: any) {
    // Try weserv fallback on fetch failure
    try {
      const weservUrl = `https://images.weserv.nl/?url=${encodeURIComponent(targetUrl)}&w=600&fit=cover&output=jpg`;
      const weservRes = await fetch(weservUrl, { signal: AbortSignal.timeout(8000) });
      if (weservRes.ok) {
        const ct = weservRes.headers.get('content-type') || 'image/jpeg';
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        const buffer = await weservRes.arrayBuffer();
        return res.send(Buffer.from(buffer));
      }
    } catch (e) {}

    res.status(500).send(`Image proxy error: ${error.message}`);
  }
});

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`CORS Proxy active at http://localhost:${PORT}/api/proxy`);
  });
}

startServer();
