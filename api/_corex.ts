/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response, NextFunction } from 'express';
import {
  clearSchemaCache,
  inspectCorexSchema,
  runTurboBulkSeriesAndEpisodes,
  runTurboBulkStreams,
  runTurboCompare,
  type TurboLiveInput,
  type TurboMovieInput,
  type TurboSeriesInput
} from './_corexTurboSql.ts';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface SavedCategoryLinkRecord {
  sourceCatId: string;
  sourceCatName: string;
  mediaType: 'movie' | 'series' | 'live';
  corexCatId: number;
  corexCatName: string;
  updatedAt: string;
}

const LINKS_STORE_DIR = path.resolve(process.cwd(), '.corex-data');
const LINKS_STORE_FILE = path.join(LINKS_STORE_DIR, 'category-links.json');
const VALID_SOURCE_KEY_RE = /^[a-zA-Z0-9._:@\-]{3,160}$/;
const VALID_MEDIA_TYPES = new Set(['movie', 'series', 'live']);

let linksStoreCache: Record<string, SavedCategoryLinkRecord[]> | null = null;

function loadLinksStore(): Record<string, SavedCategoryLinkRecord[]> {
  if (linksStoreCache) return linksStoreCache;
  try {
    if (fs.existsSync(LINKS_STORE_FILE)) {
      const raw = fs.readFileSync(LINKS_STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        linksStoreCache = parsed;
        return linksStoreCache;
      }
    }
  } catch {
    // ignore corrupt/unreadable store and start fresh
  }
  linksStoreCache = {};
  return linksStoreCache;
}

function persistLinksStore(store: Record<string, SavedCategoryLinkRecord[]>): void {
  linksStoreCache = store;
  try {
    if (!fs.existsSync(LINKS_STORE_DIR)) {
      fs.mkdirSync(LINKS_STORE_DIR, { recursive: true });
    }
    const tmp = `${LINKS_STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, LINKS_STORE_FILE);
  } catch {
    // keep in-memory store if filesystem is read-only
  }
}

function sanitizeLinkRecord(raw: any): SavedCategoryLinkRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const sourceCatId = String(raw.sourceCatId ?? '').trim().slice(0, 80);
  const sourceCatName = String(raw.sourceCatName ?? '').trim().slice(0, 180);
  const mediaType = String(raw.mediaType ?? '').trim().toLowerCase();
  const corexCatId = Number(raw.corexCatId);
  const corexCatName = String(raw.corexCatName ?? '').trim().slice(0, 180);
  if (!sourceCatId || !VALID_MEDIA_TYPES.has(mediaType) || !Number.isFinite(corexCatId) || corexCatId <= 0) {
    return null;
  }
  return {
    sourceCatId,
    sourceCatName: sourceCatName || `Category #${sourceCatId}`,
    mediaType: mediaType as 'movie' | 'series' | 'live',
    corexCatId,
    corexCatName: corexCatName || `Corex #${corexCatId}`,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 40) : new Date().toISOString()
  };
}

const ALLOWED_COREX_ACTIONS = new Set([
  'user_info',
  'get_servers',
  'get_categories',
  'get_category',
  'create_category',
  'get_bouquets',
  'get_movies',
  'get_movie',
  'get_streams',
  'get_stream',
  'get_series_list',
  'get_series',
  'get_episodes',
  'get_episode',
  'create_movie',
  'edit_movie',
  'create_stream',
  'create_series',
  'edit_series',
  'create_episode',
  'edit_episode',
  'reload_cache'
]);

const READ_ACTIONS = new Set([
  'user_info',
  'get_servers',
  'get_categories',
  'get_category',
  'get_bouquets',
  'get_movies',
  'get_movie',
  'get_streams',
  'get_stream',
  'get_series_list',
  'get_series',
  'get_episodes',
  'get_episode'
]);

interface ClaimedPassword {
  salt: string;
  hash: string;
}

interface CorexRuntimeConfig {
  baseUrl: string;
  apiKey: string;
}

// In-memory server state (never written to plaintext files; env vars always take precedence)
let claimedPassword: ClaimedPassword | null = null;
let runtimePanelConfig: CorexRuntimeConfig | null = null;
const activeSessions = new Map<string, number>();

function getEnvPassword(): string {
  return (process.env.COREX_UPLOAD_PASSWORD || '').trim();
}

function getEffectivePanelConfig(): CorexRuntimeConfig | null {
  const envUrl = (process.env.COREX_API_BASE_URL || '').trim();
  const envKey = (process.env.COREX_API_KEY || '').trim();
  if (envUrl && envKey) {
    return { baseUrl: envUrl, apiKey: envKey };
  }
  return runtimePanelConfig;
}

function safeCompareString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function hashPassword(password: string): ClaimedPassword {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyClaimedPassword(password: string, record: ClaimedPassword): boolean {
  const derived = crypto.scryptSync(password, record.salt, 64);
  const stored = Buffer.from(record.hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function issueSessionToken(): string {
  const now = Date.now();
  for (const [tok, exp] of activeSessions.entries()) {
    if (exp <= now) activeSessions.delete(tok);
  }
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, now + SESSION_TTL_MS);
  return token;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function requireCorexAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const expiresAt = activeSessions.get(token);
  if (!expiresAt || expiresAt <= Date.now()) {
    activeSessions.delete(token);
    return res.status(401).json({ error: 'Session expired. Please unlock again.' });
  }
  next();
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === 'metadata.google.internal' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local / CGNAT ranges
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 unique local / link-local
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true;
  }

  return false;
}

function validateCorexBaseUrl(rawUrl: string): { valid: true; normalizedUrl: string; host: string } | { valid: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Corex Admin API URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format. Example: http://host:8080/ACCESS_CODE/admin/index.php' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only http:// and https:// URLs are allowed.' };
  }

  if (isBlockedHostname(parsed.hostname)) {
    return { valid: false, error: 'Private or loopback host addresses are not allowed.' };
  }

  // Strip any query/hash if user pasted a sample test link with ?api_key=...
  parsed.search = '';
  parsed.hash = '';

  if (!parsed.pathname.toLowerCase().endsWith('/admin/index.php')) {
    return {
      valid: false,
      error: 'Admin API endpoint must end with /admin/index.php (e.g., http://host:8080/CODE/admin/index.php).'
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    host: parsed.host
  };
}

async function callCorexUpstream(
  config: CorexRuntimeConfig,
  action: string,
  params: Record<string, string | number | boolean | null | undefined> = {}
): Promise<any> {
  if (!ALLOWED_COREX_ACTIONS.has(action)) {
    throw new Error(`Action "${action}" is not permitted.`);
  }

  const sanitized = new URLSearchParams();
  sanitized.set('api_key', config.apiKey);
  sanitized.set('action', action);

  for (const [key, value] of Object.entries(params)) {
    if (key === 'api_key' || key === 'action') continue;
    if (value === undefined || value === null || value === '') continue;
    // Allow simple param names and bracketed search keys like search[value]
    if (!/^[a-zA-Z0-9_[\]-]{1,64}$/.test(key)) continue;
    sanitized.set(key, String(value));
  }

  const isRead = READ_ACTIONS.has(action);
  const response = isRead
    ? await fetch(`${config.baseUrl}?${sanitized.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(30000)
      })
    : await fetch(config.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json'
        },
        body: sanitized.toString(),
        signal: AbortSignal.timeout(30000)
      });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Corex panel returned HTTP ${response.status}`);
  }

  try {
    return JSON.parse(text);
  } catch {
    const snippet = text.trim().slice(0, 140);
    throw new Error(`Corex panel returned non-JSON response: ${snippet || 'empty body'}`);
  }
}

export function registerCorexRoutes(app: Express) {
  // 1. Check whether Corex upload password & panel config are initialized
  app.get('/api/corex/auth/status', (_req, res) => {
    const envPassConfigured = getEnvPassword().length > 0;
    const needsSetup = !envPassConfigured && claimedPassword === null;
    const panel = getEffectivePanelConfig();
    let panelHost: string | null = null;
    if (panel) {
      try {
        panelHost = new URL(panel.baseUrl).host;
      } catch {
        panelHost = null;
      }
    }
    res.json({
      needsSetup,
      envPasswordConfigured: envPassConfigured,
      envPanelConfigured: Boolean(
        (process.env.COREX_API_BASE_URL || '').trim() && (process.env.COREX_API_KEY || '').trim()
      ),
      panelConfigured: Boolean(panel),
      panelHost
    });
  });

  // 2. First-run one-time setup route (locked immediately once claimed or when env password exists)
  app.post('/api/corex/auth/setup', async (req, res) => {
    if (getEnvPassword().length > 0 || claimedPassword !== null) {
      return res.status(409).json({ error: 'Corex upload vault is already initialized. Please unlock with your password.' });
    }

    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
    }

    const rawBaseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
    const rawApiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';

    let validatedConfig: CorexRuntimeConfig | null = null;
    if (rawBaseUrl || rawApiKey) {
      const urlCheck = validateCorexBaseUrl(rawBaseUrl);
      if ('error' in urlCheck) {
        return res.status(400).json({ error: urlCheck.error });
      }
      if (!rawApiKey || rawApiKey.length < 8) {
        return res.status(400).json({ error: 'Valid Corex Admin API key is required.' });
      }
      // Verify connectivity before locking in config
      try {
        const probe = await callCorexUpstream({ baseUrl: urlCheck.normalizedUrl, apiKey: rawApiKey }, 'user_info');
        if (!probe || probe.status !== 'STATUS_SUCCESS') {
          return res.status(400).json({
            error: probe?.error || 'Corex panel rejected the API key or endpoint.'
          });
        }
        validatedConfig = { baseUrl: urlCheck.normalizedUrl, apiKey: rawApiKey };
      } catch (err: any) {
        return res.status(502).json({ error: `Could not reach Corex panel: ${err?.message || 'connection failed'}` });
      }
    }

    claimedPassword = hashPassword(password);
    if (validatedConfig && !getEffectivePanelConfig()) {
      runtimePanelConfig = validatedConfig;
    }

    const token = issueSessionToken();
    const effective = getEffectivePanelConfig();
    let panelHost: string | null = null;
    if (effective) {
      try {
        panelHost = new URL(effective.baseUrl).host;
      } catch {
        panelHost = null;
      }
    }

    res.json({
      token,
      panelConfigured: Boolean(effective),
      panelHost
    });
  });

  // 3. Unlock with password (server-side verification)
  app.post('/api/corex/auth/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (!password) {
      return res.status(400).json({ error: 'Password is required.' });
    }

    const envPass = getEnvPassword();
    let valid = false;

    if (envPass.length > 0) {
      valid = safeCompareString(password, envPass);
    } else if (claimedPassword) {
      valid = verifyClaimedPassword(password, claimedPassword);
    } else {
      return res.status(409).json({ error: 'Vault not initialized yet. Complete first-run setup.' });
    }

    if (!valid) {
      return res.status(401).json({ error: 'INVALID_COREX_PASSWORD' });
    }

    const token = issueSessionToken();
    const effective = getEffectivePanelConfig();
    let panelHost: string | null = null;
    if (effective) {
      try {
        panelHost = new URL(effective.baseUrl).host;
      } catch {
        panelHost = null;
      }
    }

    res.json({
      token,
      panelConfigured: Boolean(effective),
      panelHost
    });
  });

  // 4. Logout / Lock session
  app.post('/api/corex/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      activeSessions.delete(token);
    }
    res.json({ ok: true });
  });

  // 5. Configure/Connect Corex Panel Endpoint & API Key (authenticated only)
  app.post('/api/corex/config', requireCorexAuth, async (req, res) => {
    const rawBaseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
    const rawApiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';

    const urlCheck = validateCorexBaseUrl(rawBaseUrl);
    if ('error' in urlCheck) {
      return res.status(400).json({ error: urlCheck.error });
    }
    if (!rawApiKey || rawApiKey.length < 8) {
      return res.status(400).json({ error: 'Valid Corex Admin API key is required.' });
    }

    try {
      const candidate: CorexRuntimeConfig = {
        baseUrl: urlCheck.normalizedUrl,
        apiKey: rawApiKey
      };
      const probe = await callCorexUpstream(candidate, 'user_info');
      if (!probe || probe.status !== 'STATUS_SUCCESS') {
        return res.status(400).json({
          error: probe?.error || 'Corex panel authentication failed.'
        });
      }

      runtimePanelConfig = candidate;
      clearSchemaCache();
      res.json({
        ok: true,
        panelHost: urlCheck.host,
        adminUser: probe.data?.username || 'admin'
      });
    } catch (err: any) {
      res.status(502).json({ error: `Failed to connect to Corex panel: ${err?.message || 'network error'}` });
    }
  });

  // 6. Execute allowlisted Xtream-Masters Admin API actions (authenticated only)
  app.post('/api/corex/action', requireCorexAuth, async (req, res) => {
    const config = getEffectivePanelConfig();
    if (!config) {
      return res.status(400).json({ error: 'Corex server is not connected yet. Configure panel URL and key first.' });
    }

    const action = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    if (!ALLOWED_COREX_ACTIONS.has(action)) {
      return res.status(403).json({ error: `Action "${action}" is not allowed.` });
    }

    const params = req.body?.params && typeof req.body.params === 'object' ? req.body.params : {};

    try {
      const result = await callCorexUpstream(config, action, params);
      res.json(result);
    } catch (err: any) {
      res.status(502).json({
        status: 'STATUS_FAILURE',
        error: err?.message || 'Corex upstream request failed'
      });
    }
  });

  // 6b. High-speed chunked parallel batch execution of allowlisted Corex actions (authenticated only)
  app.post('/api/corex/batch', requireCorexAuth, async (req, res) => {
    const config = getEffectivePanelConfig();
    if (!config) {
      return res.status(400).json({ error: 'Corex server is not connected yet. Configure panel URL and key first.' });
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0 || rawItems.length > 80) {
      return res.status(400).json({ error: 'Batch items must be an array of 1 to 80 actions.' });
    }

    // Validate all actions up-front against the strict allowlist
    const sanitizedItems: { action: string; params: Record<string, string | number | boolean | null | undefined> }[] = [];
    for (const item of rawItems) {
      const action = typeof item?.action === 'string' ? item.action.trim() : '';
      if (!ALLOWED_COREX_ACTIONS.has(action)) {
        return res.status(403).json({ error: `Action "${action}" is not allowed in batch.` });
      }
      const params = item?.params && typeof item.params === 'object' ? item.params : {};
      sanitizedItems.push({ action, params });
    }

    const requestedConc = Number(req.body?.concurrency);
    const concurrency = Math.min(16, Math.max(1, Number.isFinite(requestedConc) ? Math.trunc(requestedConc) : 8));
    const results: any[] = new Array(sanitizedItems.length);
    let cursor = 0;

    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= sanitizedItems.length) break;
        const { action, params } = sanitizedItems[idx];
        try {
          results[idx] = await callCorexUpstream(config, action, params);
        } catch (err: any) {
          results[idx] = {
            status: 'STATUS_FAILURE',
            error: err?.message || 'Corex upstream request failed'
          };
        }
      }
    };

    const workerCount = Math.min(concurrency, sanitizedItems.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    res.json({ results });
  });

  // 6c. Inspect Corex live MySQL schema & check whether Turbo SQL Engine is available (authenticated only)
  app.get('/api/corex/turbo-status', requireCorexAuth, async (req, res) => {
    const config = getEffectivePanelConfig();
    if (!config) {
      return res.status(400).json({ supported: false, reason: 'Corex server not connected.' });
    }
    const forceRefresh = req.query?.refresh === '1';
    try {
      const snap = await inspectCorexSchema(config, forceRefresh);
      res.json({
        supported: snap.supported,
        episodesTable: snap.episodesTable,
        reason: snap.reason || null,
        hasTemplates: {
          movie: Boolean(snap.templates.movie),
          episode: Boolean(snap.templates.episode),
          series: Boolean(snap.templates.series),
          live: Boolean(snap.templates.live)
        }
      });
    } catch (err: any) {
      res.json({
        supported: false,
        episodesTable: null,
        reason: err?.message || 'Turbo SQL probe failed'
      });
    }
  });

  // 6d. 1-Query Ultra-Fast Compare across multiple Corex categories (authenticated only)
  app.post('/api/corex/turbo-compare', requireCorexAuth, async (req, res) => {
    const config = getEffectivePanelConfig();
    if (!config) {
      return res.status(400).json({ error: 'Corex server is not connected yet.' });
    }

    const mediaType = typeof req.body?.mediaType === 'string' ? req.body.mediaType.trim().toLowerCase() : '';
    if (!VALID_MEDIA_TYPES.has(mediaType)) {
      return res.status(400).json({ error: 'Invalid mediaType.' });
    }

    const rawCatIds = Array.isArray(req.body?.categoryIds) ? req.body.categoryIds : [];
    const categoryIds = rawCatIds
      .map((id: any) => Math.trunc(Number(id)))
      .filter((id: number) => Number.isFinite(id) && id > 0)
      .slice(0, 500);

    if (categoryIds.length === 0) {
      return res.status(400).json({ error: 'At least one valid categoryId is required.' });
    }

    const includeEpisodes = Boolean(req.body?.includeEpisodes);

    try {
      const result = await runTurboCompare(
        config,
        mediaType as 'movie' | 'series' | 'live',
        categoryIds,
        includeEpisodes
      );
      res.json(result);
    } catch (err: any) {
      res.status(422).json({
        fallbackToApi: true,
        error: err?.message || 'Turbo compare unavailable'
      });
    }
  });

  // 6e. Server-Side Typed Bulk SQL Turbo Import (NO raw SQL from client; authenticated only)
  app.post('/api/corex/turbo-import', requireCorexAuth, async (req, res) => {
    const config = getEffectivePanelConfig();
    if (!config) {
      return res.status(400).json({ error: 'Corex server is not connected yet.' });
    }

    const mediaType = typeof req.body?.mediaType === 'string' ? req.body.mediaType.trim().toLowerCase() : '';
    if (!VALID_MEDIA_TYPES.has(mediaType)) {
      return res.status(400).json({ error: 'Invalid mediaType.' });
    }

    const categoryId = Math.trunc(Number(req.body?.categoryId));
    const serverId = Math.trunc(Number(req.body?.serverId));
    if (!Number.isFinite(categoryId) || categoryId <= 0 || !Number.isFinite(serverId) || serverId <= 0) {
      return res.status(400).json({ error: 'Valid categoryId and serverId are required.' });
    }

    const bouquetIds: number[] = Array.isArray(req.body?.bouquetIds)
      ? req.body.bouquetIds
          .map((b: any) => Math.trunc(Number(b)))
          .filter((b: number) => Number.isFinite(b) && b > 0)
          .slice(0, 100)
      : [];

    const options = {
      categoryId,
      serverId,
      directSource: Boolean(req.body?.directSource),
      redirectStream: Boolean(req.body?.redirectStream),
      hideSource: Boolean(req.body?.hideSource),
      bouquetIds
    };

    try {
      if (mediaType === 'movie') {
        const rawMovies = Array.isArray(req.body?.movies) ? req.body.movies : [];
        if (rawMovies.length === 0 || rawMovies.length > 300) {
          return res.status(400).json({ error: 'movies must contain 1 to 300 items per chunk.' });
        }
        const movies: TurboMovieInput[] = [];
        for (const m of rawMovies) {
          const name = typeof m?.name === 'string' ? m.name.trim() : '';
          const streamSource = typeof m?.streamSource === 'string' ? m.streamSource.trim() : '';
          if (!name || !streamSource) continue;
          movies.push({
            name,
            streamSource,
            icon: typeof m.icon === 'string' ? m.icon.trim() : undefined,
            container: typeof m.container === 'string' ? m.container.trim() : undefined,
            plot: typeof m.plot === 'string' ? m.plot.trim() : undefined,
            rating: m.rating,
            releaseDate: typeof m.releaseDate === 'string' ? m.releaseDate.trim() : undefined,
            tmdbId: Number.isFinite(Number(m.tmdbId)) ? Math.trunc(Number(m.tmdbId)) : undefined
          });
        }
        const result = await runTurboBulkStreams(config, 'movie', movies, options);
        return res.json(result);
      }

      if (mediaType === 'live') {
        const rawLive = Array.isArray(req.body?.live) ? req.body.live : [];
        if (rawLive.length === 0 || rawLive.length > 300) {
          return res.status(400).json({ error: 'live must contain 1 to 300 items per chunk.' });
        }
        const live: TurboLiveInput[] = [];
        for (const ch of rawLive) {
          const name = typeof ch?.name === 'string' ? ch.name.trim() : '';
          const streamSource = typeof ch?.streamSource === 'string' ? ch.streamSource.trim() : '';
          if (!name || !streamSource) continue;
          live.push({
            name,
            streamSource,
            icon: typeof ch.icon === 'string' ? ch.icon.trim() : undefined
          });
        }
        const result = await runTurboBulkStreams(config, 'live', live, options);
        return res.json(result);
      }

      // Series + Episodes batch
      const rawSeries = Array.isArray(req.body?.seriesBatch) ? req.body.seriesBatch : [];
      if (rawSeries.length === 0 || rawSeries.length > 60) {
        return res.status(400).json({ error: 'seriesBatch must contain 1 to 60 series per chunk.' });
      }
      const seriesBatch: TurboSeriesInput[] = [];
      for (const s of rawSeries) {
        const clientKey = typeof s?.clientKey === 'string' ? s.clientKey.trim().slice(0, 80) : '';
        const title = typeof s?.title === 'string' ? s.title.trim() : '';
        if (!clientKey || !title) continue;
        const existingId = Number.isFinite(Number(s?.existingCorexSeriesId)) && Number(s.existingCorexSeriesId) > 0
          ? Math.trunc(Number(s.existingCorexSeriesId))
          : undefined;
        const rawEps = Array.isArray(s?.episodes) ? s.episodes : [];
        const episodes = rawEps
          .slice(0, 1500)
          .map((ep: any) => ({
            seasonNum: Math.max(0, Math.trunc(Number(ep?.seasonNum ?? 1)) || 0),
            episodeNum: Math.max(1, Math.trunc(Number(ep?.episodeNum ?? 1)) || 1),
            streamSource: typeof ep?.streamSource === 'string' ? ep.streamSource.trim() : '',
            displayName: typeof ep?.displayName === 'string' ? ep.displayName.trim() : `${title}`,
            container: typeof ep?.container === 'string' ? ep.container.trim() : 'mp4',
            image: typeof ep?.image === 'string' ? ep.image.trim() : undefined,
            plot: typeof ep?.plot === 'string' ? ep.plot.trim() : undefined,
            rating: ep?.rating,
            releaseDate: typeof ep?.releaseDate === 'string' ? ep.releaseDate.trim() : undefined
          }))
          .filter((ep: any) => Boolean(ep.streamSource));

        seriesBatch.push({
          clientKey,
          existingCorexSeriesId: existingId,
          title,
          cover: typeof s.cover === 'string' ? s.cover.trim() : undefined,
          plot: typeof s.plot === 'string' ? s.plot.trim() : undefined,
          cast: typeof s.cast === 'string' ? s.cast.trim() : undefined,
          director: typeof s.director === 'string' ? s.director.trim() : undefined,
          genre: typeof s.genre === 'string' ? s.genre.trim() : undefined,
          rating: s.rating,
          releaseDate: typeof s.releaseDate === 'string' ? s.releaseDate.trim() : undefined,
          backdropPath: Array.isArray(s.backdropPath) ? s.backdropPath.slice(0, 5).map(String) : undefined,
          youtubeTrailer: typeof s.youtubeTrailer === 'string' ? s.youtubeTrailer.trim() : undefined,
          episodeRunTime: Number.isFinite(Number(s.episodeRunTime)) ? Math.trunc(Number(s.episodeRunTime)) : undefined,
          tmdbId: Number.isFinite(Number(s.tmdbId)) ? Math.trunc(Number(s.tmdbId)) : undefined,
          episodes
        });
      }

      const result = await runTurboBulkSeriesAndEpisodes(config, seriesBatch, options);
      return res.json(result);
    } catch (err: any) {
      res.status(422).json({
        fallbackToApi: true,
        error: err?.message || 'Turbo SQL bulk import failed'
      });
    }
  });

  // 6f. High-Speed Server-Side Parallel Source Series Episode Batch Fetcher (authenticated only, SSRF-protected)
  app.post('/api/corex/fetch-source-episodes', requireCorexAuth, async (req, res) => {
    const rawSourceUrl = typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    const rawIds = Array.isArray(req.body?.seriesIds) ? req.body.seriesIds : [];

    if (!rawSourceUrl || !username || !password || rawIds.length === 0) {
      return res.status(400).json({ error: 'sourceUrl, username, password, and seriesIds are required.' });
    }

    let parsedSource: URL;
    try {
      const normalized = rawSourceUrl.startsWith('http://') || rawSourceUrl.startsWith('https://')
        ? rawSourceUrl
        : `http://${rawSourceUrl}`;
      parsedSource = new URL(normalized);
    } catch {
      return res.status(400).json({ error: 'Invalid sourceUrl.' });
    }

    if (parsedSource.protocol !== 'http:' && parsedSource.protocol !== 'https:') {
      return res.status(400).json({ error: 'Only http:// and https:// source URLs are allowed.' });
    }

    if (isBlockedHostname(parsedSource.hostname)) {
      return res.status(400).json({ error: 'Private or loopback source hosts are not allowed.' });
    }

    const baseSourceUrl = `${parsedSource.protocol}//${parsedSource.host}${parsedSource.pathname.replace(/\/+$/, '')}`;
    const seriesIds = rawIds
      .map((id: any) => Math.trunc(Number(id)))
      .filter((id: number) => Number.isFinite(id) && id > 0)
      .slice(0, 50);

    if (seriesIds.length === 0) {
      return res.status(400).json({ error: 'No valid numeric seriesIds provided.' });
    }

    const requestedConc = Number(req.body?.concurrency);
    const concurrency = Math.min(20, Math.max(2, Number.isFinite(requestedConc) ? Math.trunc(requestedConc) : 16));

    const results: Record<
      string,
      {
        episodes: {
          seasonNum: number;
          episodeNum: number;
          url: string;
          title: string;
          ext: string;
          image?: string;
          plot?: string;
          rating?: string;
          releaseDate?: string;
        }[];
        error?: string;
      }
    > = {};

    let cursor = 0;
    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= seriesIds.length) break;
        const sid = seriesIds[idx];
        try {
          const params = new URLSearchParams({
            username,
            password,
            action: 'get_series_info',
            series_id: String(sid)
          });
          const apiRes = await fetch(`${baseSourceUrl}/player_api.php?${params.toString()}`, {
            method: 'GET',
            headers: {
              'User-Agent': 'VLC/3.0.18 LibVLC/3.0.18',
              Accept: 'application/json, */*'
            },
            signal: AbortSignal.timeout(25000)
          });

          if (!apiRes.ok) {
            results[String(sid)] = { episodes: [], error: `Source HTTP ${apiRes.status}` };
            continue;
          }

          const info: any = await apiRes.json().catch(() => null);
          const eps: {
            seasonNum: number;
            episodeNum: number;
            url: string;
            title: string;
            ext: string;
            image?: string;
            plot?: string;
            rating?: string;
            releaseDate?: string;
          }[] = [];

          const seriesCover = typeof info?.info?.cover === 'string' ? info.info.cover : '';
          const seriesName = typeof info?.info?.name === 'string' ? info.info.name : `Series #${sid}`;

          if (info && info.episodes && typeof info.episodes === 'object') {
            for (const [seasonKey, epList] of Object.entries(info.episodes)) {
              if (!Array.isArray(epList)) continue;
              for (const ep of epList as any[]) {
                const epId = ep?.id;
                if (!epId) continue;
                const seasonNum = Math.max(0, Math.trunc(Number(ep.season ?? seasonKey ?? 1)) || 0);
                const episodeNum = Math.max(1, Math.trunc(Number(ep.episode_num ?? 1)) || 1);
                const ext = String(ep.container_extension || 'mp4').replace(/^\./, '') || 'mp4';
                const url = `${baseSourceUrl}/series/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${epId}.${ext}`;
                eps.push({
                  seasonNum,
                  episodeNum,
                  url,
                  title:
                    String(ep.title || '').trim() ||
                    `${seriesName} - S${String(seasonNum).padStart(2, '0')}E${String(episodeNum).padStart(2, '0')}`,
                  ext,
                  image: typeof ep.info?.movie_image === 'string' && ep.info.movie_image ? ep.info.movie_image : seriesCover || undefined,
                  plot: typeof ep.info?.plot === 'string' ? ep.info.plot : undefined,
                  rating: ep.info?.rating !== undefined ? String(ep.info.rating) : undefined,
                  releaseDate: typeof ep.info?.release_date === 'string' ? ep.info.release_date : undefined
                });
              }
            }
          }

          results[String(sid)] = { episodes: eps };
        } catch (err: any) {
          results[String(sid)] = { episodes: [], error: err?.message || 'Fetch timeout' };
        }
      }
    };

    const workerCount = Math.min(concurrency, seriesIds.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    res.json({ results });
  });

  // 7. Get saved category links for a logged-in source profile (authenticated only)
  app.get('/api/corex/links', requireCorexAuth, (req, res) => {
    const sourceKey = typeof req.query?.sourceKey === 'string' ? req.query.sourceKey.trim() : '';
    if (!VALID_SOURCE_KEY_RE.test(sourceKey)) {
      return res.status(400).json({ error: 'Invalid sourceKey parameter.' });
    }
    const store = loadLinksStore();
    res.json({ links: store[sourceKey] || [] });
  });

  // 8. Upsert saved category links for a logged-in source profile (authenticated only)
  app.post('/api/corex/links', requireCorexAuth, (req, res) => {
    const sourceKey = typeof req.body?.sourceKey === 'string' ? req.body.sourceKey.trim() : '';
    if (!VALID_SOURCE_KEY_RE.test(sourceKey)) {
      return res.status(400).json({ error: 'Invalid sourceKey parameter.' });
    }
    const incoming = Array.isArray(req.body?.links) ? req.body.links : [];
    if (incoming.length > 500) {
      return res.status(400).json({ error: 'Too many links in a single batch.' });
    }

    const store = loadLinksStore();
    const existingList = store[sourceKey] || [];
    const byKey = new Map<string, SavedCategoryLinkRecord>();
    for (const item of existingList) {
      byKey.set(`${item.mediaType}:${item.sourceCatId}`, item);
    }

    for (const raw of incoming) {
      const clean = sanitizeLinkRecord(raw);
      if (clean) {
        byKey.set(`${clean.mediaType}:${clean.sourceCatId}`, clean);
      }
    }

    const merged = Array.from(byKey.values()).slice(0, 1000);
    store[sourceKey] = merged;
    persistLinksStore(store);
    res.json({ links: merged });
  });

  // 9. Remove a saved category link for a logged-in source profile (authenticated only)
  app.delete('/api/corex/links', requireCorexAuth, (req, res) => {
    const sourceKey = typeof req.body?.sourceKey === 'string' ? req.body.sourceKey.trim() : '';
    const mediaType = typeof req.body?.mediaType === 'string' ? req.body.mediaType.trim().toLowerCase() : '';
    const sourceCatId = String(req.body?.sourceCatId ?? '').trim();

    if (!VALID_SOURCE_KEY_RE.test(sourceKey) || !VALID_MEDIA_TYPES.has(mediaType) || !sourceCatId) {
      return res.status(400).json({ error: 'Invalid unlink request parameters.' });
    }

    const store = loadLinksStore();
    const filtered = (store[sourceKey] || []).filter(
      item => !(item.mediaType === mediaType && item.sourceCatId === sourceCatId)
    );
    store[sourceKey] = filtered;
    persistLinksStore(store);
    res.json({ links: filtered });
  });
}
