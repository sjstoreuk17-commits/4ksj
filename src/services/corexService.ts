/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type CorexMediaType = 'movie' | 'series' | 'live';

export interface CorexAuthStatus {
  needsSetup: boolean;
  envPasswordConfigured: boolean;
  envPanelConfigured: boolean;
  panelConfigured: boolean;
  panelHost: string | null;
}

export interface CorexServer {
  id: number;
  server_name: string;
  server_ip?: string;
  status?: number | string;
}

export interface CorexCategory {
  id: number;
  category_name: string;
  category_type: string;
  count?: number;
}

export interface CorexBouquet {
  id: number;
  bouquet_name: string;
}

export interface CorexUploadSettings {
  serverId: number;
  bouquetIds: number[];
  directSource: boolean;
  redirectStream: boolean;
  hideSource: boolean;
  autoEncode: boolean;
  resolve302: boolean;
  skipDuplicates: boolean;
  concurrency?: number; // 2 = Safe, 8 = Fast, 14 = Turbo API
  engineMode?: 'sql_turbo' | 'api_parallel'; // sql_turbo = multi-row MySQL bulk engine (100x faster)
  existingSeriesMode?: 'skip' | 'recent_30d' | 'all_eps'; // skip = instant skip existing series (default)
}

export interface CorexTurboStatus {
  supported: boolean;
  episodesTable: string | null;
  reason?: string | null;
  hasTemplates?: {
    movie: boolean;
    episode: boolean;
    series: boolean;
    live: boolean;
  };
}

export interface CorexExistingMovie {
  id: number;
  stream_display_name: string;
  category_id: number;
  stream_source?: string[];
}

export interface CorexExistingSeries {
  id: number;
  title: string;
  category_id: number;
  category_ids?: number[];
  tmdb_id?: number;
}

export interface CorexExistingEpisode {
  id: number;
  stream_display_name: string;
  title?: string;
  series_id?: number;
  season_num: number;
  episode_num?: number;
}

export interface CorexExistingLive {
  id: number;
  stream_display_name: string;
  category_id: number;
  stream_source?: string[];
}

export interface CorexCreateResult {
  outcome: 'created' | 'duplicate' | 'error';
  id?: number;
  categoryId?: number;
  categoryIds?: number[];
  inTargetCategory?: boolean;
  retriedDuplicate?: boolean;
  categoryRepaired?: boolean;
  warnings?: string[];
  errorCode?: string;
  field?: string;
  hint?: string;
  message?: string;
}

export interface SavedCategoryLink {
  sourceCatId: string;
  sourceCatName: string;
  mediaType: CorexMediaType;
  corexCatId: number;
  corexCatName: string;
  updatedAt: string;
}

export interface CorexCategoryMatchCandidate {
  category: CorexCategory;
  score: number; // 0-100
  reason: 'exact' | 'similar';
}

/**
 * Normalizes movie/series/channel titles for accurate cross-server matching
 */
export function normalizeMediaTitle(raw: string): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/_(eng|hin|tel|tam|mal|kan|dub|sub|hd|4k|fhd|uhd)$/i, '')
    .replace(/\b(4k|uhd|fhd|hd|sd|1080p|720p|2160p|hevc|x265|x264|web-dl|webrip|bluray|camrip|hdrip|multi\s*audio|dual\s*audio)\b/gi, ' ')
    .replace(/[\[\]{}()|•┃★☆:;,._\-–—/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips trailing release year (e.g. "2024") as a secondary fuzzy match key
 */
export function normalizeTitleWithoutYear(raw: string): string {
  return normalizeMediaTitle(raw)
    .replace(/\b(19\d{2}|20\d{2})\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes category names across panels (ignores decorative symbols like |, ✪, ★, •, ┃, -, etc.)
 */
export function normalizeCategoryName(raw: string): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/[✪★☆●◉◆◇■□▪▫▶►•┃│¦|\[\]{}()_~`!@#$%^&*=+\\/:;,"'<>?.\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes fuzzy similarity (0-100) between a source category name and a Corex category name.
 * Handles renamed abbreviations (e.g. "MULTI" vs "MULT", "|MULTI| ✪ ENGLISH MULTISUB" vs "MULT •• ENGLISH MULTISUB").
 */
export function scoreCategorySimilarity(sourceName: string, corexName: string): number {
  const normA = normalizeCategoryName(sourceName);
  const normB = normalizeCategoryName(corexName);
  if (!normA || !normB) return 0;
  if (normA === normB) return 100;

  const tokensA = normA.split(' ').filter(t => t.length >= 2);
  const tokensB = normB.split(' ').filter(t => t.length >= 2);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  let matchedWeight = 0;
  const usedB = new Set<number>();

  for (const ta of tokensA) {
    let bestTokenScore = 0;
    let bestIdx = -1;
    for (let j = 0; j < tokensB.length; j++) {
      if (usedB.has(j)) continue;
      const tb = tokensB[j];
      if (ta === tb) {
        bestTokenScore = 1;
        bestIdx = j;
        break;
      }
      // Prefix / abbreviation match (e.g., "mult" <-> "multi", "eng" <-> "english", "orig" <-> "original")
      const minLen = Math.min(ta.length, tb.length);
      const maxLen = Math.max(ta.length, tb.length);
      if (minLen >= 3 && (ta.startsWith(tb) || tb.startsWith(ta))) {
        const ratio = minLen / maxLen;
        const score = 0.72 + ratio * 0.23;
        if (score > bestTokenScore) {
          bestTokenScore = score;
          bestIdx = j;
        }
      }
    }
    if (bestIdx >= 0 && bestTokenScore > 0) {
      usedB.add(bestIdx);
      matchedWeight += bestTokenScore;
    }
  }

  const denom = (tokensA.length + tokensB.length) / 2;
  let score = Math.round((matchedWeight / denom) * 100);

  // Small boost if one full normalized string contains the other
  if (normA.length >= 5 && normB.length >= 5 && (normA.includes(normB) || normB.includes(normA))) {
    score = Math.max(score, 80);
  }

  return Math.min(99, Math.max(0, score));
}

export function findBestCorexCategoryMatches(
  sourceName: string,
  corexCategories: CorexCategory[],
  minScore = 62
): CorexCategoryMatchCandidate[] {
  const scored: CorexCategoryMatchCandidate[] = [];
  for (const cat of corexCategories) {
    const score = scoreCategorySimilarity(sourceName, cat.category_name);
    if (score >= minScore) {
      scored.push({
        category: cat,
        score,
        reason: score === 100 ? 'exact' : 'similar'
      });
    }
  }
  return scored.sort((a, b) => b.score - a.score || (b.category.count || 0) - (a.category.count || 0));
}

/**
 * Generates a safe, password-free deterministic key identifying the currently logged-in Xtream/M3U ID
 */
export function buildSourceProfileKey(params: {
  url?: string;
  username?: string;
  isM3UMode: boolean;
  m3uUrl?: string;
}): string {
  const cleanSlug = (val: string) =>
    val
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/[^a-z0-9._:@\-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64);

  if (!params.isM3UMode && params.url && params.username) {
    let host = params.url;
    try {
      host = new URL(params.url.startsWith('http') ? params.url : `http://${params.url}`).host;
    } catch {
      // keep raw
    }
    return `xtream:${cleanSlug(host)}:${cleanSlug(params.username)}`.slice(0, 150);
  }

  const rawSource = params.m3uUrl || params.url || 'local_m3u';
  let host = 'm3u';
  try {
    host = new URL(rawSource.startsWith('http') ? rawSource : `http://${rawSource}`).host;
  } catch {
    host = 'local_m3u';
  }
  // Short deterministic FNV-1a hash of the source identifier (no credentials stored)
  let hash = 2166136261;
  for (let i = 0; i < rawSource.length; i++) {
    hash ^= rawSource.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `m3u:${cleanSlug(host)}:${hex}`.slice(0, 150);
}

const LOCAL_LINKS_PREFIX = 'corex_saved_links_v1:';

function readLocalLinks(sourceKey: string): SavedCategoryLink[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_LINKS_PREFIX}${sourceKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalLinks(sourceKey: string, links: SavedCategoryLink[]): void {
  try {
    localStorage.setItem(`${LOCAL_LINKS_PREFIX}${sourceKey}`, JSON.stringify(links));
  } catch {
    // ignore storage quota errors
  }
}

export async function loadSavedCategoryLinks(token: string, sourceKey: string): Promise<SavedCategoryLink[]> {
  const local = readLocalLinks(sourceKey);
  try {
    const res = await fetch(`/api/corex/links?sourceKey=${encodeURIComponent(sourceKey)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return local;
    const data = await res.json();
    const remote: SavedCategoryLink[] = Array.isArray(data?.links) ? data.links : [];

    // Merge local + remote (latest updatedAt wins)
    const mergedMap = new Map<string, SavedCategoryLink>();
    for (const item of [...local, ...remote]) {
      const k = `${item.mediaType}:${item.sourceCatId}`;
      const existing = mergedMap.get(k);
      if (!existing || (item.updatedAt || '') >= (existing.updatedAt || '')) {
        mergedMap.set(k, item);
      }
    }
    const merged = Array.from(mergedMap.values());
    writeLocalLinks(sourceKey, merged);
    // Backfill remote if local had links missing from server (e.g. after container restart)
    if (merged.length > remote.length && merged.length > 0) {
      void fetch('/api/corex/links', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ sourceKey, links: merged })
      }).catch(() => {});
    }
    return merged;
  } catch {
    return local;
  }
}

export async function saveCategoryLinks(
  token: string,
  sourceKey: string,
  newLinks: SavedCategoryLink[]
): Promise<SavedCategoryLink[]> {
  const existing = readLocalLinks(sourceKey);
  const byKey = new Map<string, SavedCategoryLink>();
  for (const item of existing) {
    byKey.set(`${item.mediaType}:${item.sourceCatId}`, item);
  }
  for (const item of newLinks) {
    byKey.set(`${item.mediaType}:${item.sourceCatId}`, item);
  }
  const mergedLocal = Array.from(byKey.values());
  writeLocalLinks(sourceKey, mergedLocal);

  try {
    const res = await fetch('/api/corex/links', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ sourceKey, links: newLinks })
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.links)) {
        writeLocalLinks(sourceKey, data.links);
        return data.links;
      }
    }
  } catch {
    // keep local copy if network fails
  }
  return mergedLocal;
}

export async function deleteSavedCategoryLink(
  token: string,
  sourceKey: string,
  mediaType: CorexMediaType,
  sourceCatId: string
): Promise<SavedCategoryLink[]> {
  const filteredLocal = readLocalLinks(sourceKey).filter(
    item => !(item.mediaType === mediaType && item.sourceCatId === sourceCatId)
  );
  writeLocalLinks(sourceKey, filteredLocal);

  try {
    const res = await fetch('/api/corex/links', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ sourceKey, mediaType, sourceCatId })
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.links)) {
        writeLocalLinks(sourceKey, data.links);
        return data.links;
      }
    }
  } catch {
    // keep local copy
  }
  return filteredLocal;
}

export function extractEpisodeNumberFromName(displayName: string): { season?: number; episode?: number } {
  if (!displayName) return {};
  const match = displayName.match(/S(\d{1,2})\s*E(\d{1,3})/i);
  if (match) {
    return { season: parseInt(match[1], 10), episode: parseInt(match[2], 10) };
  }
  const epOnly = displayName.match(/\b(?:Ep|Episode|E)\s*(\d{1,3})\b/i);
  if (epOnly) {
    return { episode: parseInt(epOnly[1], 10) };
  }
  return {};
}

export async function getCorexAuthStatus(): Promise<CorexAuthStatus> {
  const res = await fetch('/api/corex/auth/status');
  if (!res.ok) {
    throw new Error('Failed to check Corex vault status');
  }
  return res.json();
}

export async function setupCorexVault(payload: {
  password: string;
  baseUrl?: string;
  apiKey?: string;
}): Promise<{ token: string; panelConfigured: boolean; panelHost: string | null }> {
  const res = await fetch('/api/corex/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Corex vault setup failed');
  }
  return data;
}

export async function unlockCorexVault(
  password: string
): Promise<{ token: string; panelConfigured: boolean; panelHost: string | null }> {
  const res = await fetch('/api/corex/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Invalid Corex upload password');
  }
  return data;
}

export async function lockCorexVault(token: string): Promise<void> {
  if (!token) return;
  try {
    await fetch('/api/corex/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    });
  } catch {
    // ignore logout network errors
  }
}

export async function configureCorexPanel(
  token: string,
  baseUrl: string,
  apiKey: string
): Promise<{ ok: boolean; panelHost: string; adminUser: string }> {
  const res = await fetch('/api/corex/config', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ baseUrl, apiKey })
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to connect to Corex panel');
  }
  return data;
}

export async function callCorexAction<T = any>(
  token: string,
  action: string,
  params: Record<string, string | number | boolean | null | undefined> = {}
): Promise<{
  status: string;
  data?: T;
  total?: number;
  has_more?: boolean;
  warnings?: any[];
  error?: string;
  error_code?: string;
  field?: string;
  hint?: string;
}> {
  const res = await fetch('/api/corex/action', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ action, params })
  });

  if (res.status === 401) {
    throw new Error('SESSION_EXPIRED');
  }

  const data = await res.json();
  if (!res.ok && !data?.status) {
    throw new Error(data?.error || `Corex API failed (${res.status})`);
  }
  return data;
}

/**
 * Parses Xtream-Masters category_id values regardless of whether the panel stores/returns
 * an integer (708), numeric string ("708"), JSON array string ("[708]"), array ([708]), or CSV ("708,709").
 */
export function extractCategoryIds(rawCat: unknown, rawCatIds?: unknown): number[] {
  const out = new Set<number>();
  const ingest = (val: unknown) => {
    if (val === null || val === undefined || val === '') return;
    if (typeof val === 'number') {
      if (Number.isFinite(val) && val > 0) out.add(Math.trunc(val));
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) ingest(item);
      return;
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) return;
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            for (const item of parsed) ingest(item);
            return;
          }
        } catch {
          // fall through to regex extraction
        }
      }
      if (/^\d+$/.test(trimmed)) {
        const n = Number(trimmed);
        if (n > 0) out.add(n);
        return;
      }
      const matches = trimmed.match(/\d+/g);
      if (matches) {
        for (const m of matches) {
          const n = Number(m);
          if (Number.isFinite(n) && n > 0) out.add(n);
        }
      }
    }
  };
  ingest(rawCat);
  ingest(rawCatIds);
  return Array.from(out);
}

function extractCorexWarnings(rawWarnings: unknown): string[] {
  if (!Array.isArray(rawWarnings) || rawWarnings.length === 0) return [];
  const out: string[] = [];
  for (const w of rawWarnings) {
    if (typeof w === 'string' && w.trim()) {
      out.push(w.trim());
    } else if (w && typeof w === 'object') {
      const code = w.code ? String(w.code) : '';
      const field = w.field || w.parameter ? String(w.field || w.parameter) : '';
      const msg = w.message ? String(w.message) : '';
      const parts = [code ? `[${code}]` : '', field ? `${field}:` : '', msg].filter(Boolean);
      if (parts.length > 0) out.push(parts.join(' '));
    }
  }
  return out;
}

function formatCorexErrorMessage(
  res: { error?: string; error_code?: string; field?: string; hint?: string; status?: string },
  fallback: string
): string {
  const base = res.error || res.status || fallback;
  const extras: string[] = [];
  if (res.error_code) extras.push(`code=${res.error_code}`);
  if (res.field) extras.push(`field=${res.field}`);
  if (res.hint) extras.push(res.hint);
  return extras.length > 0 ? `${base} (${extras.join(' • ')})` : base;
}

function sanitizePositiveNumber(raw?: string | number): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const cleaned = String(raw).trim().replace(/[^0-9.]/g, '');
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return String(Math.round(n * 100) / 100);
}

function sanitizeReleaseDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return undefined;
  if (trimmed === '0000-00-00') return undefined;
  return trimmed;
}

export async function getCorexSeriesById(
  token: string,
  seriesId: number
): Promise<{ id: number; title: string; categoryIds: number[] } | null> {
  if (!Number.isFinite(seriesId) || seriesId <= 0) return null;
  try {
    const res = await callCorexAction<any>(token, 'get_series', { id: seriesId });
    if (res.status !== 'STATUS_SUCCESS' || !res.data) return null;
    const row = Array.isArray(res.data) ? res.data[0] : res.data;
    if (!row) return null;
    return {
      id: Number(row.id || seriesId),
      title: String(row.title || ''),
      categoryIds: extractCategoryIds(row.category_id, row.category_ids)
    };
  } catch {
    return null;
  }
}

export async function getCorexMovieById(
  token: string,
  movieId: number
): Promise<{ id: number; stream_display_name: string; categoryIds: number[] } | null> {
  if (!Number.isFinite(movieId) || movieId <= 0) return null;
  try {
    const res = await callCorexAction<any>(token, 'get_movie', { id: movieId });
    if (res.status !== 'STATUS_SUCCESS' || !res.data) return null;
    const row = Array.isArray(res.data) ? res.data[0] : res.data;
    if (!row) return null;
    return {
      id: Number(row.id || movieId),
      stream_display_name: String(row.stream_display_name || ''),
      categoryIds: extractCategoryIds(row.category_id, row.category_ids)
    };
  } catch {
    return null;
  }
}

export async function verifyCorexCategoryCount(
  token: string,
  mediaType: CorexMediaType,
  categoryId: number
): Promise<number | null> {
  try {
    const action = mediaType === 'movie' ? 'get_movies' : mediaType === 'series' ? 'get_series_list' : 'get_streams';
    const res = await callCorexAction<any[]>(token, action, {
      category_id: categoryId,
      start: 0,
      limit: 1
    });
    if (res.status !== 'STATUS_SUCCESS') return null;
    if (res.total !== undefined && Number.isFinite(Number(res.total))) {
      return Number(res.total);
    }
    return Array.isArray(res.data) ? res.data.length : 0;
  } catch {
    return null;
  }
}

export async function fetchCorexMetadata(token: string): Promise<{
  adminUser: string;
  servers: CorexServer[];
  categories: CorexCategory[];
  bouquets: CorexBouquet[];
}> {
  const [userRes, serversRes, liveCatsRes, movieCatsRes, seriesCatsRes, bouquetsRes] = await Promise.all([
    callCorexAction(token, 'user_info'),
    callCorexAction<any[]>(token, 'get_servers', { limit: 200 }),
    callCorexAction<any[]>(token, 'get_categories', { category_type: 'live', limit: 5000 }),
    callCorexAction<any[]>(token, 'get_categories', { category_type: 'movie', limit: 5000 }),
    callCorexAction<any[]>(token, 'get_categories', { category_type: 'series', limit: 5000 }),
    callCorexAction<any[]>(token, 'get_bouquets', { limit: 1000 })
  ]);

  if (userRes.status !== 'STATUS_SUCCESS') {
    throw new Error(userRes.error || 'Corex Admin API authentication failed');
  }

  const servers: CorexServer[] = Array.isArray(serversRes.data)
    ? serversRes.data.map((s: any) => ({
        id: Number(s.id),
        server_name: String(s.server_name || `Server #${s.id}`),
        server_ip: s.server_ip ? String(s.server_ip) : undefined,
        status: s.status
      }))
    : [];

  const categoryMap = new Map<number, CorexCategory>();
  const ingestCategories = (rows: any[] | undefined, fallbackType: CorexMediaType) => {
    if (!Array.isArray(rows)) return;
    for (const c of rows) {
      const id = Number(c.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      const rawType = String(c.category_type || fallbackType).toLowerCase();
      categoryMap.set(id, {
        id,
        category_name: String(c.category_name || `Category #${id}`),
        category_type: rawType || fallbackType,
        count: c.count !== undefined ? Number(c.count) : undefined
      });
    }
  };

  ingestCategories(movieCatsRes.data, 'movie');
  ingestCategories(seriesCatsRes.data, 'series');
  ingestCategories(liveCatsRes.data, 'live');

  const categories: CorexCategory[] = Array.from(categoryMap.values());

  const bouquets: CorexBouquet[] = Array.isArray(bouquetsRes.data)
    ? bouquetsRes.data.map((b: any) => ({
        id: Number(b.id),
        bouquet_name: String(b.bouquet_name || `Bouquet #${b.id}`)
      }))
    : [];

  return {
    adminUser: String(userRes.data?.username || 'admin'),
    servers,
    categories,
    bouquets
  };
}

export async function createCorexCategory(
  token: string,
  categoryName: string,
  categoryType: CorexMediaType
): Promise<CorexCategory> {
  const res = await callCorexAction<any>(token, 'create_category', {
    category_name: categoryName.trim(),
    category_type: categoryType
  });

  if (res.status !== 'STATUS_SUCCESS' || !res.data?.id) {
    throw new Error(res.error || 'Failed to create category on Corex');
  }

  return {
    id: Number(res.data.id),
    category_name: String(res.data.category_name || categoryName.trim()),
    category_type: String(res.data.category_type || categoryType).toLowerCase(),
    count: 0
  };
}

export async function fetchCorexMoviesInCategory(
  token: string,
  categoryId: number,
  onProgress?: (loaded: number, total: number) => void
): Promise<CorexExistingMovie[]> {
  const results: CorexExistingMovie[] = [];
  let start = 0;
  const pageSize = 1000;

  while (true) {
    const res = await callCorexAction<any[]>(token, 'get_movies', {
      category_id: categoryId,
      start,
      limit: pageSize,
      show_columns: 'id,stream_display_name,category_id,stream_source'
    });

    if (res.status !== 'STATUS_SUCCESS') {
      throw new Error(res.error || 'Failed to load movies from Corex category');
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    for (const r of rows) {
      let sources: string[] | undefined;
      if (Array.isArray(r.stream_source)) {
        sources = r.stream_source.map(String);
      } else if (typeof r.stream_source === 'string' && r.stream_source.startsWith('[')) {
        try {
          const parsed = JSON.parse(r.stream_source);
          if (Array.isArray(parsed)) sources = parsed.map(String);
        } catch {
          // ignore
        }
      }
      results.push({
        id: Number(r.id),
        stream_display_name: String(r.stream_display_name || ''),
        category_id: Number(r.category_id || categoryId),
        stream_source: sources
      });
    }

    const total = Number(res.total ?? results.length);
    if (onProgress) onProgress(results.length, total);

    if (!res.has_more || rows.length < pageSize || results.length >= 25000) {
      break;
    }
    start += rows.length;
  }

  return results;
}

export async function fetchCorexSeriesInCategory(
  token: string,
  categoryId: number,
  onProgress?: (loaded: number, total: number) => void
): Promise<{
  series: CorexExistingSeries[];
  episodesByTitle: Map<string, Set<string>>;
  episodesBySeriesId: Map<number, Set<string>>;
}> {
  const series: CorexExistingSeries[] = [];
  let start = 0;
  const pageSize = 1000;

  while (true) {
    const res = await callCorexAction<any[]>(token, 'get_series_list', {
      category_id: categoryId,
      start,
      limit: pageSize,
      show_columns: 'id,title,category_id,tmdb_id'
    });

    if (res.status !== 'STATUS_SUCCESS') {
      throw new Error(res.error || 'Failed to load series from Corex category');
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    for (const r of rows) {
      const catIds = extractCategoryIds(r.category_id, r.category_ids);
      // Safeguard: if Corex returns category_id metadata and it doesn't include categoryId, skip cross-cat rows
      if (catIds.length > 0 && !catIds.includes(categoryId)) continue;
      const id = Number(r.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      series.push({
        id,
        title: String(r.title || ''),
        category_id: catIds.includes(categoryId) ? categoryId : (catIds[0] || categoryId),
        category_ids: catIds.length > 0 ? catIds : [categoryId],
        tmdb_id: r.tmdb_id ? Number(r.tmdb_id) : undefined
      });
    }

    const total = Number(res.total ?? series.length);
    if (onProgress) onProgress(series.length, total);

    if (!res.has_more || rows.length < pageSize || series.length >= 15000) {
      break;
    }
    start += rows.length;
  }

  // Also fetch episodes in this category ONLY if there are existing series in this category
  const episodesByTitle = new Map<string, Set<string>>();
  const episodesBySeriesId = new Map<number, Set<string>>();

  if (series.length > 0) {
    const seriesIdSet = new Set(series.map(s => s.id));
    let epStart = 0;
    const epPageSize = 1000;

    while (true) {
      const res = await callCorexAction<any[]>(token, 'get_episodes', {
        category_id: categoryId,
        start: epStart,
        limit: epPageSize
      });

      if (res.status !== 'STATUS_SUCCESS') break;
      const rows = Array.isArray(res.data) ? res.data : [];
      for (const r of rows) {
        const sid = Number(r.series_id || r.series || 0);
        const seriesKey = normalizeTitleWithoutYear(String(r.title || ''));
        if (sid > 0 && !seriesIdSet.has(sid) && !seriesKey) continue;

        const parsed = extractEpisodeNumberFromName(String(r.stream_display_name || ''));
        const season = Number(r.season_num ?? r.season ?? parsed.season ?? 1);
        const rawEpNum = r.episode_num ?? r.episode;
        const episode =
          rawEpNum !== undefined && rawEpNum !== null && Number.isFinite(Number(rawEpNum)) && Number(rawEpNum) > 0
            ? Number(rawEpNum)
            : parsed.episode;

        if (episode !== undefined && Number.isFinite(season)) {
          const epKey = `${season}:${episode}`;
          if (sid > 0 && seriesIdSet.has(sid)) {
            if (!episodesBySeriesId.has(sid)) {
              episodesBySeriesId.set(sid, new Set());
            }
            episodesBySeriesId.get(sid)!.add(epKey);
          }
          if (seriesKey) {
            if (!episodesByTitle.has(seriesKey)) {
              episodesByTitle.set(seriesKey, new Set());
            }
            episodesByTitle.get(seriesKey)!.add(epKey);
          }
        }
      }

      if (!res.has_more || rows.length < epPageSize || epStart >= 20000) {
        break;
      }
      epStart += rows.length;
    }
  }

  return { series, episodesByTitle, episodesBySeriesId };
}

export async function fetchCorexLiveInCategory(
  token: string,
  categoryId: number,
  onProgress?: (loaded: number, total: number) => void
): Promise<CorexExistingLive[]> {
  const results: CorexExistingLive[] = [];
  let start = 0;
  const pageSize = 1000;

  while (true) {
    const res = await callCorexAction<any[]>(token, 'get_streams', {
      category_id: categoryId,
      start,
      limit: pageSize
    });

    if (res.status !== 'STATUS_SUCCESS') {
      throw new Error(res.error || 'Failed to load live channels from Corex category');
    }

    const rows = Array.isArray(res.data) ? res.data : [];
    for (const r of rows) {
      const catIds = extractCategoryIds(r.category_id, r.category_ids);
      if (catIds.length > 0 && !catIds.includes(categoryId)) continue;
      results.push({
        id: Number(r.id),
        stream_display_name: String(r.stream_display_name || ''),
        category_id: catIds.includes(categoryId) ? categoryId : (catIds[0] || categoryId)
      });
    }

    const total = Number(res.total ?? results.length);
    if (onProgress) onProgress(results.length, total);

    if (!res.has_more || rows.length < pageSize || results.length >= 25000) {
      break;
    }
    start += rows.length;
  }

  return results;
}

export async function uploadMovieToCorex(
  token: string,
  input: {
    name: string;
    streamSource: string;
    categoryId: number;
    icon?: string;
    container?: string;
    tmdbId?: number | string;
    plot?: string;
    rating?: string | number;
    settings: CorexUploadSettings;
    forceAllowDuplicate?: boolean;
    verifyCategory?: boolean;
  }
): Promise<CorexCreateResult> {
  if (!input.settings.serverId || input.settings.serverId <= 0) {
    return { outcome: 'error', message: 'No Corex streaming server selected.' };
  }

  const allowDup = input.forceAllowDuplicate || !input.settings.skipDuplicates ? 1 : 0;
  const params: Record<string, string | number> = {
    stream_display_name: input.name,
    stream_source: input.streamSource,
    category_id: input.categoryId,
    server_id: input.settings.serverId,
    direct_source: input.settings.directSource ? 1 : 0,
    encode: input.settings.directSource ? 0 : (input.settings.autoEncode ? 1 : 0),
    allow_duplicate: allowDup
  };

  if (input.settings.redirectStream) params.redirect_stream = 1;
  if (input.settings.hideSource) params.hide = 1;
  if (input.settings.bouquetIds.length > 0) {
    params.bouquets = input.settings.bouquetIds.join(',');
  }
  if (input.icon) params.stream_icon = input.icon;
  if (input.container) params.target_container = input.container.replace(/^\./, '');
  if (input.tmdbId && Number(input.tmdbId) > 0) params.tmdb_id = Number(input.tmdbId);
  if (input.plot) params.plot = input.plot;
  const cleanRating = sanitizePositiveNumber(input.rating);
  if (cleanRating) params.rating = cleanRating;

  const res = await callCorexAction<any>(token, 'create_movie', params);
  const warnings = extractCorexWarnings(res.warnings);

  if (res.status === 'STATUS_SUCCESS') {
    const newId = Number(res.data?.id);
    if (!Number.isFinite(newId) || newId <= 0) {
      return {
        outcome: 'error',
        warnings,
        message: 'Corex returned STATUS_SUCCESS for create_movie without a valid movie ID.'
      };
    }

    let returnedCats = extractCategoryIds(res.data?.category_id, res.data?.category_ids);
    let categoryRepaired = false;

    if (returnedCats.length === 0 || input.verifyCategory) {
      const checked = await getCorexMovieById(token, newId);
      if (checked && checked.categoryIds.length > 0) {
        returnedCats = checked.categoryIds;
      }
    }

    if (returnedCats.length > 0 && !returnedCats.includes(input.categoryId)) {
      const editRes = await callCorexAction<any>(token, 'edit_movie', {
        id: newId,
        category_id: input.categoryId
      });
      if (editRes.status === 'STATUS_SUCCESS') {
        const rechecked = await getCorexMovieById(token, newId);
        returnedCats = rechecked?.categoryIds || extractCategoryIds(editRes.data?.category_id, editRes.data?.category_ids);
        categoryRepaired = returnedCats.includes(input.categoryId);
      }
      if (!returnedCats.includes(input.categoryId)) {
        return {
          outcome: 'error',
          id: newId,
          categoryIds: returnedCats,
          inTargetCategory: false,
          warnings,
          message: `Movie #${newId} was saved in Cat #${returnedCats.join(',') || 'none'} instead of #${input.categoryId}.`
        };
      }
    }

    return {
      outcome: 'created',
      id: newId,
      categoryId: input.categoryId,
      categoryIds: returnedCats.length > 0 ? returnedCats : [input.categoryId],
      inTargetCategory: true,
      retriedDuplicate: Boolean(input.forceAllowDuplicate),
      categoryRepaired,
      warnings
    };
  }

  if (res.error_code === 'duplicate' || res.status === 'STATUS_EXISTS_SOURCE') {
    const existingId = Number(res.data?.id);
    // Verify whether the duplicate movie actually lives inside the requested target category!
    if (Number.isFinite(existingId) && existingId > 0 && !input.forceAllowDuplicate) {
      const existing = await getCorexMovieById(token, existingId);
      if (existing && existing.categoryIds.length > 0 && !existing.categoryIds.includes(input.categoryId)) {
        // Cross-category duplicate: retry with allow_duplicate=1 so it is created inside input.categoryId
        return uploadMovieToCorex(token, {
          ...input,
          forceAllowDuplicate: true,
          verifyCategory: true
        });
      }
      return {
        outcome: 'duplicate',
        id: existingId,
        categoryId: input.categoryId,
        categoryIds: existing?.categoryIds,
        inTargetCategory: existing ? existing.categoryIds.includes(input.categoryId) : true,
        warnings,
        errorCode: res.error_code,
        message: res.error
      };
    }

    return {
      outcome: 'duplicate',
      id: Number.isFinite(existingId) && existingId > 0 ? existingId : undefined,
      inTargetCategory: true,
      warnings,
      errorCode: res.error_code,
      message: res.error
    };
  }

  return {
    outcome: 'error',
    warnings,
    errorCode: res.error_code,
    field: res.field,
    hint: res.hint,
    message: formatCorexErrorMessage(res, 'Movie upload failed')
  };
}

export async function uploadSeriesToCorex(
  token: string,
  input: {
    title: string;
    categoryId: number;
    cover?: string;
    plot?: string;
    cast?: string;
    director?: string;
    genre?: string;
    rating?: string | number;
    releaseDate?: string;
    tmdbId?: number | string;
    settings: CorexUploadSettings;
    forceAllowDuplicate?: boolean;
    verifyCategory?: boolean;
  }
): Promise<CorexCreateResult> {
  const allowDup = input.forceAllowDuplicate || !input.settings.skipDuplicates ? 1 : 0;
  const params: Record<string, string | number> = {
    title: input.title,
    category_id: input.categoryId,
    allow_duplicate: allowDup
  };

  if (input.settings.bouquetIds.length > 0) {
    params.bouquets = input.settings.bouquetIds.join(',');
  }
  if (input.cover) params.cover = input.cover;
  if (input.plot) params.plot = input.plot;
  if (input.cast) params.cast = input.cast;
  if (input.director) params.director = input.director;
  if (input.genre) params.genre = input.genre;
  const cleanRating = sanitizePositiveNumber(input.rating);
  if (cleanRating) params.rating = cleanRating;
  const cleanDate = sanitizeReleaseDate(input.releaseDate);
  if (cleanDate) params.releaseDate = cleanDate;
  if (input.tmdbId && Number(input.tmdbId) > 0) params.tmdb_id = Number(input.tmdbId);

  const res = await callCorexAction<any>(token, 'create_series', params);
  const warnings = extractCorexWarnings(res.warnings);

  if (res.status === 'STATUS_SUCCESS') {
    const newId = Number(res.data?.id);
    if (!Number.isFinite(newId) || newId <= 0) {
      return {
        outcome: 'error',
        warnings,
        message: 'Corex returned STATUS_SUCCESS for create_series without a valid series ID.'
      };
    }

    let returnedCats = extractCategoryIds(res.data?.category_id, res.data?.category_ids);
    let categoryRepaired = false;

    // Verify stored category on first item in batch or whenever create_series omitted category_id
    if (returnedCats.length === 0 || input.verifyCategory) {
      const checked = await getCorexSeriesById(token, newId);
      if (checked && checked.categoryIds.length > 0) {
        returnedCats = checked.categoryIds;
      }
    }

    // If Corex saved the series with a missing or wrong category_id, repair it immediately via edit_series!
    if (returnedCats.length === 0 || !returnedCats.includes(input.categoryId)) {
      const editRes = await callCorexAction<any>(token, 'edit_series', {
        id: newId,
        category_id: input.categoryId
      });
      if (editRes.status === 'STATUS_SUCCESS') {
        const rechecked = await getCorexSeriesById(token, newId);
        returnedCats = rechecked?.categoryIds || extractCategoryIds(editRes.data?.category_id, editRes.data?.category_ids);
        categoryRepaired = returnedCats.includes(input.categoryId);
      }
      if (returnedCats.length > 0 && !returnedCats.includes(input.categoryId)) {
        return {
          outcome: 'error',
          id: newId,
          categoryIds: returnedCats,
          inTargetCategory: false,
          warnings,
          message: `Series #${newId} was saved in Cat #${returnedCats.join(',')} instead of #${input.categoryId}.`
        };
      }
    }

    return {
      outcome: 'created',
      id: newId,
      categoryId: input.categoryId,
      categoryIds: returnedCats.length > 0 ? returnedCats : [input.categoryId],
      inTargetCategory: true,
      retriedDuplicate: Boolean(input.forceAllowDuplicate),
      categoryRepaired,
      warnings
    };
  }

  if (res.error_code === 'duplicate' || res.status === 'STATUS_EXISTS_NAME') {
    const existingId = Number(res.data?.id);
    if (Number.isFinite(existingId) && existingId > 0) {
      // CRITICAL FIX: Verify whether existingId is actually in input.categoryId or in a DIFFERENT category!
      const existing = await getCorexSeriesById(token, existingId);
      const existingCats = existing?.categoryIds || [];
      const isSameCategory = existingCats.includes(input.categoryId);

      if (!isSameCategory && !input.forceAllowDuplicate) {
        // Corex matched an existing series in ANOTHER category (e.g. #698 instead of #708).
        // Retry with allow_duplicate=1 so Corex actually creates this series inside input.categoryId!
        return uploadSeriesToCorex(token, {
          ...input,
          forceAllowDuplicate: true,
          verifyCategory: true
        });
      }

      if (!isSameCategory && existingCats.length > 0) {
        return {
          outcome: 'error',
          id: existingId,
          categoryIds: existingCats,
          inTargetCategory: false,
          warnings,
          errorCode: res.error_code,
          message: `Corex refused creating "${input.title}" in Cat #${input.categoryId} (duplicate exists in Cat #${existingCats.join(',')}, ID #${existingId}).`
        };
      }

      return {
        outcome: 'duplicate',
        id: existingId,
        categoryId: input.categoryId,
        categoryIds: existingCats.length > 0 ? existingCats : [input.categoryId],
        inTargetCategory: true,
        warnings,
        errorCode: res.error_code,
        message: res.error
      };
    }

    // Duplicate returned without an existing ID — retry once with allow_duplicate=1 if not already retried
    if (!input.forceAllowDuplicate) {
      return uploadSeriesToCorex(token, {
        ...input,
        forceAllowDuplicate: true,
        verifyCategory: true
      });
    }

    return {
      outcome: 'error',
      warnings,
      errorCode: res.error_code,
      message: formatCorexErrorMessage(res, 'Duplicate series conflict (no ID returned)')
    };
  }

  return {
    outcome: 'error',
    warnings,
    errorCode: res.error_code,
    field: res.field,
    hint: res.hint,
    message: formatCorexErrorMessage(res, 'Series creation failed')
  };
}

export async function uploadEpisodeToCorex(
  token: string,
  input: {
    seriesId: number;
    seasonNum: number;
    episodeNum: number;
    streamSource: string;
    displayName?: string;
    container?: string;
    image?: string;
    plot?: string;
    settings: CorexUploadSettings;
  }
): Promise<CorexCreateResult> {
  if (!input.settings.serverId || input.settings.serverId <= 0) {
    return { outcome: 'error', message: 'No Corex streaming server selected.' };
  }

  const params: Record<string, string | number> = {
    series_id: input.seriesId,
    season_num: Math.max(0, Math.trunc(input.seasonNum)),
    episode_num: Math.max(1, Math.trunc(input.episodeNum)),
    stream_source: input.streamSource,
    server_id: input.settings.serverId,
    direct_source: input.settings.directSource ? 1 : 0,
    encode: input.settings.directSource ? 0 : (input.settings.autoEncode ? 1 : 0),
    allow_duplicate: input.settings.skipDuplicates ? 0 : 1
  };

  if (input.settings.redirectStream) params.redirect_stream = 1;
  if (input.settings.hideSource) params.hide = 1;
  if (input.displayName) params.stream_display_name = input.displayName;
  if (input.container) params.target_container = input.container.replace(/^\./, '');
  if (input.image) params.movie_image = input.image;
  if (input.plot) params.plot = input.plot;

  const res = await callCorexAction<any>(token, 'create_episode', params);
  const warnings = extractCorexWarnings(res.warnings);

  if (res.status === 'STATUS_SUCCESS') {
    const newId = Number(res.data?.id);
    if (!Number.isFinite(newId) || newId <= 0) {
      return {
        outcome: 'error',
        warnings,
        message: 'Corex returned STATUS_SUCCESS for create_episode without a valid episode ID.'
      };
    }
    return { outcome: 'created', id: newId, warnings };
  }
  if (res.error_code === 'duplicate' || res.status === 'STATUS_EXISTS_SOURCE') {
    const existingId = Number(res.data?.id);
    return {
      outcome: 'duplicate',
      id: Number.isFinite(existingId) && existingId > 0 ? existingId : undefined,
      warnings,
      errorCode: res.error_code,
      message: res.error
    };
  }
  return {
    outcome: 'error',
    warnings,
    errorCode: res.error_code,
    field: res.field,
    hint: res.hint,
    message: formatCorexErrorMessage(res, 'Episode upload failed')
  };
}

export async function uploadLiveToCorex(
  token: string,
  input: {
    name: string;
    streamSource: string;
    categoryId: number;
    icon?: string;
    settings: CorexUploadSettings;
  }
): Promise<CorexCreateResult> {
  if (!input.settings.serverId || input.settings.serverId <= 0) {
    return { outcome: 'error', message: 'No Corex streaming server selected.' };
  }

  const params: Record<string, string | number> = {
    stream_display_name: input.name,
    stream_source: input.streamSource,
    category_id: input.categoryId,
    server_id: input.settings.serverId,
    direct_source: input.settings.directSource ? 1 : 0,
    allow_duplicate: input.settings.skipDuplicates ? 0 : 1
  };

  if (input.settings.redirectStream) params.redirect_stream = 1;
  if (input.settings.hideSource) params.hide = 1;
  if (input.settings.bouquetIds.length > 0) {
    params.bouquets = input.settings.bouquetIds.join(',');
  }
  if (input.icon) params.stream_icon = input.icon;

  const res = await callCorexAction<any>(token, 'create_stream', params);
  const warnings = extractCorexWarnings(res.warnings);

  if (res.status === 'STATUS_SUCCESS') {
    const newId = Number(res.data?.id);
    return { outcome: 'created', id: Number.isFinite(newId) ? newId : undefined, warnings };
  }
  if (res.error_code === 'duplicate' || res.status === 'STATUS_EXISTS_SOURCE') {
    const existingId = Number(res.data?.id);
    return {
      outcome: 'duplicate',
      id: Number.isFinite(existingId) ? existingId : undefined,
      warnings,
      errorCode: res.error_code,
      message: res.error
    };
  }
  return {
    outcome: 'error',
    warnings,
    errorCode: res.error_code,
    field: res.field,
    hint: res.hint,
    message: formatCorexErrorMessage(res, 'Live channel upload failed')
  };
}

export async function reloadCorexCache(token: string): Promise<void> {
  await callCorexAction(token, 'reload_cache');
}

/**
 * High-speed chunked parallel execution via /api/corex/batch (1 HTTP round-trip per chunk of up to 50 actions,
 * executed concurrently on the server against Corex Admin API).
 */
export async function callCorexBatch(
  token: string,
  items: { action: string; params?: Record<string, string | number | boolean | null | undefined> }[],
  concurrency = 6
): Promise<
  {
    status: string;
    data?: any;
    warnings?: any[];
    error?: string;
    error_code?: string;
    field?: string;
    hint?: string;
  }[]
> {
  if (items.length === 0) return [];
  const res = await fetch('/api/corex/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ items, concurrency })
  });

  if (res.status === 401) {
    throw new Error('SESSION_EXPIRED');
  }

  const data = await res.json();
  if (!res.ok || !Array.isArray(data?.results)) {
    throw new Error(data?.error || `Corex batch API failed (${res.status})`);
  }
  return data.results;
}

export async function uploadEpisodesChunkToCorex(
  token: string,
  inputs: {
    seriesId: number;
    seasonNum: number;
    episodeNum: number;
    streamSource: string;
    displayName?: string;
    container?: string;
    image?: string;
    plot?: string;
  }[],
  settings: CorexUploadSettings
): Promise<CorexCreateResult[]> {
  if (inputs.length === 0) return [];
  if (!settings.serverId || settings.serverId <= 0) {
    return inputs.map(() => ({ outcome: 'error', message: 'No Corex streaming server selected.' }));
  }

  const conc = Math.min(10, Math.max(1, settings.concurrency || 6));
  const batchItems = inputs.map(input => {
    const params: Record<string, string | number> = {
      series_id: input.seriesId,
      season_num: Math.max(0, Math.trunc(input.seasonNum)),
      episode_num: Math.max(1, Math.trunc(input.episodeNum)),
      stream_source: input.streamSource,
      server_id: settings.serverId,
      direct_source: settings.directSource ? 1 : 0,
      encode: settings.directSource ? 0 : (settings.autoEncode ? 1 : 0),
      allow_duplicate: settings.skipDuplicates ? 0 : 1
    };
    if (settings.redirectStream) params.redirect_stream = 1;
    if (settings.hideSource) params.hide = 1;
    if (input.displayName) params.stream_display_name = input.displayName;
    if (input.container) params.target_container = input.container.replace(/^\./, '');
    if (input.image) params.movie_image = input.image;
    if (input.plot) params.plot = input.plot;
    return { action: 'create_episode', params };
  });

  const rawResults = await callCorexBatch(token, batchItems, conc);
  return rawResults.map(res => {
    const warnings = extractCorexWarnings(res?.warnings);
    if (res?.status === 'STATUS_SUCCESS') {
      const newId = Number(res.data?.id);
      if (!Number.isFinite(newId) || newId <= 0) {
        return {
          outcome: 'error',
          warnings,
          message: 'Corex returned STATUS_SUCCESS for create_episode without a valid episode ID.'
        };
      }
      return { outcome: 'created', id: newId, warnings };
    }
    if (res?.error_code === 'duplicate' || res?.status === 'STATUS_EXISTS_SOURCE') {
      const existingId = Number(res.data?.id);
      return {
        outcome: 'duplicate',
        id: Number.isFinite(existingId) && existingId > 0 ? existingId : undefined,
        warnings,
        errorCode: res.error_code,
        message: res.error
      };
    }
    return {
      outcome: 'error',
      warnings,
      errorCode: res?.error_code,
      field: res?.field,
      hint: res?.hint,
      message: formatCorexErrorMessage(res || {}, 'Episode upload failed')
    };
  });
}

export async function uploadMoviesChunkToCorex(
  token: string,
  inputs: {
    name: string;
    streamSource: string;
    categoryId: number;
    icon?: string;
    container?: string;
    tmdbId?: number | string;
    plot?: string;
    rating?: string | number;
  }[],
  settings: CorexUploadSettings,
  verifyFirst = false
): Promise<CorexCreateResult[]> {
  if (inputs.length === 0) return [];
  if (!settings.serverId || settings.serverId <= 0) {
    return inputs.map(() => ({ outcome: 'error', message: 'No Corex streaming server selected.' }));
  }

  const conc = Math.min(10, Math.max(1, settings.concurrency || 6));
  const buildMovieParams = (input: (typeof inputs)[number], forceAllowDup = false) => {
    const params: Record<string, string | number> = {
      stream_display_name: input.name,
      stream_source: input.streamSource,
      category_id: input.categoryId,
      server_id: settings.serverId,
      direct_source: settings.directSource ? 1 : 0,
      encode: settings.directSource ? 0 : (settings.autoEncode ? 1 : 0),
      allow_duplicate: forceAllowDup || !settings.skipDuplicates ? 1 : 0
    };
    if (settings.redirectStream) params.redirect_stream = 1;
    if (settings.hideSource) params.hide = 1;
    if (settings.bouquetIds.length > 0) params.bouquets = settings.bouquetIds.join(',');
    if (input.icon) params.stream_icon = input.icon;
    if (input.container) params.target_container = input.container.replace(/^\./, '');
    if (input.tmdbId && Number(input.tmdbId) > 0) params.tmdb_id = Number(input.tmdbId);
    if (input.plot) params.plot = input.plot;
    const cleanRating = sanitizePositiveNumber(input.rating);
    if (cleanRating) params.rating = cleanRating;
    return params;
  };

  const rawResults = await callCorexBatch(
    token,
    inputs.map(inp => ({ action: 'create_movie', params: buildMovieParams(inp, false) })),
    conc
  );

  const finalResults: CorexCreateResult[] = new Array(inputs.length);
  const dupCheckIndices: number[] = [];
  const repairIndices: { idx: number; id: number; categoryId: number }[] = [];
  let verifiedOne = !verifyFirst;

  for (let i = 0; i < inputs.length; i++) {
    const res = rawResults[i];
    const inp = inputs[i];
    const warnings = extractCorexWarnings(res?.warnings);

    if (res?.status === 'STATUS_SUCCESS') {
      const newId = Number(res.data?.id);
      if (!Number.isFinite(newId) || newId <= 0) {
        finalResults[i] = { outcome: 'error', warnings, message: 'Corex returned STATUS_SUCCESS without movie ID.' };
        continue;
      }
      let returnedCats = extractCategoryIds(res.data?.category_id, res.data?.category_ids);
      if (!verifiedOne || returnedCats.length === 0) {
        verifiedOne = true;
        const checked = await getCorexMovieById(token, newId);
        if (checked && checked.categoryIds.length > 0) returnedCats = checked.categoryIds;
      }
      if (returnedCats.length > 0 && !returnedCats.includes(inp.categoryId)) {
        repairIndices.push({ idx: i, id: newId, categoryId: inp.categoryId });
      }
      finalResults[i] = {
        outcome: 'created',
        id: newId,
        categoryId: inp.categoryId,
        categoryIds: returnedCats.length > 0 ? returnedCats : [inp.categoryId],
        inTargetCategory: true,
        warnings
      };
    } else if (res?.error_code === 'duplicate' || res?.status === 'STATUS_EXISTS_SOURCE') {
      const existingId = Number(res.data?.id);
      finalResults[i] = {
        outcome: 'duplicate',
        id: Number.isFinite(existingId) && existingId > 0 ? existingId : undefined,
        inTargetCategory: true,
        warnings,
        errorCode: res.error_code,
        message: res.error
      };
      if (Number.isFinite(existingId) && existingId > 0) {
        dupCheckIndices.push(i);
      }
    } else {
      finalResults[i] = {
        outcome: 'error',
        warnings,
        errorCode: res?.error_code,
        field: res?.field,
        hint: res?.hint,
        message: formatCorexErrorMessage(res || {}, 'Movie upload failed')
      };
    }
  }

  // Batch-check any duplicate movies to detect cross-category duplicates and retry them in target category!
  if (dupCheckIndices.length > 0) {
    const checkResponses = await callCorexBatch(
      token,
      dupCheckIndices.map(idx => ({ action: 'get_movie', params: { id: finalResults[idx].id! } })),
      conc
    );
    const crossCatRetryIndices: number[] = [];
    for (let k = 0; k < dupCheckIndices.length; k++) {
      const idx = dupCheckIndices[k];
      const chk = checkResponses[k];
      const row = Array.isArray(chk?.data) ? chk.data[0] : chk?.data;
      const existingCats = row ? extractCategoryIds(row.category_id, row.category_ids) : [];
      if (existingCats.length > 0 && !existingCats.includes(inputs[idx].categoryId)) {
        crossCatRetryIndices.push(idx);
      }
    }
    if (crossCatRetryIndices.length > 0) {
      const retryResponses = await callCorexBatch(
        token,
        crossCatRetryIndices.map(idx => ({ action: 'create_movie', params: buildMovieParams(inputs[idx], true) })),
        conc
      );
      for (let k = 0; k < crossCatRetryIndices.length; k++) {
        const idx = crossCatRetryIndices[k];
        const r = retryResponses[k];
        const warnings = extractCorexWarnings(r?.warnings);
        if (r?.status === 'STATUS_SUCCESS' && Number(r.data?.id) > 0) {
          finalResults[idx] = {
            outcome: 'created',
            id: Number(r.data.id),
            categoryId: inputs[idx].categoryId,
            inTargetCategory: true,
            retriedDuplicate: true,
            warnings
          };
        } else {
          finalResults[idx] = {
            outcome: 'error',
            inTargetCategory: false,
            warnings,
            message: formatCorexErrorMessage(r || {}, 'Cross-category duplicate retry failed')
          };
        }
      }
    }
  }

  // Batch-repair any movies saved with mismatched category_id
  if (repairIndices.length > 0) {
    const repairResponses = await callCorexBatch(
      token,
      repairIndices.map(item => ({ action: 'edit_movie', params: { id: item.id, category_id: item.categoryId } })),
      conc
    );
    for (let k = 0; k < repairIndices.length; k++) {
      const { idx, id, categoryId } = repairIndices[k];
      if (repairResponses[k]?.status === 'STATUS_SUCCESS') {
        finalResults[idx] = { ...finalResults[idx], categoryRepaired: true, inTargetCategory: true };
      } else {
        finalResults[idx] = {
          outcome: 'error',
          id,
          inTargetCategory: false,
          message: `Movie #${id} could not be moved into Cat #${categoryId}.`
        };
      }
    }
  }

  return finalResults;
}

export async function uploadSeriesChunkToCorex(
  token: string,
  inputs: {
    title: string;
    categoryId: number;
    cover?: string;
    plot?: string;
    cast?: string;
    director?: string;
    genre?: string;
    rating?: string | number;
    releaseDate?: string;
    tmdbId?: number | string;
  }[],
  settings: CorexUploadSettings,
  verifyFirst = false
): Promise<CorexCreateResult[]> {
  if (inputs.length === 0) return [];
  const conc = Math.min(10, Math.max(1, settings.concurrency || 6));

  const buildSeriesParams = (input: (typeof inputs)[number], forceAllowDup = false) => {
    const params: Record<string, string | number> = {
      title: input.title,
      category_id: input.categoryId,
      allow_duplicate: forceAllowDup || !settings.skipDuplicates ? 1 : 0
    };
    if (settings.bouquetIds.length > 0) params.bouquets = settings.bouquetIds.join(',');
    if (input.cover) params.cover = input.cover;
    if (input.plot) params.plot = input.plot;
    if (input.cast) params.cast = input.cast;
    if (input.director) params.director = input.director;
    if (input.genre) params.genre = input.genre;
    const cleanRating = sanitizePositiveNumber(input.rating);
    if (cleanRating) params.rating = cleanRating;
    const cleanDate = sanitizeReleaseDate(input.releaseDate);
    if (cleanDate) params.releaseDate = cleanDate;
    if (input.tmdbId && Number(input.tmdbId) > 0) params.tmdb_id = Number(input.tmdbId);
    return params;
  };

  const rawResults = await callCorexBatch(
    token,
    inputs.map(inp => ({ action: 'create_series', params: buildSeriesParams(inp, false) })),
    conc
  );

  const finalResults: CorexCreateResult[] = new Array(inputs.length);
  const dupCheckIndices: number[] = [];
  const repairIndices: { idx: number; id: number; categoryId: number }[] = [];
  let verifiedOne = !verifyFirst;

  for (let i = 0; i < inputs.length; i++) {
    const res = rawResults[i];
    const inp = inputs[i];
    const warnings = extractCorexWarnings(res?.warnings);

    if (res?.status === 'STATUS_SUCCESS') {
      const newId = Number(res.data?.id);
      if (!Number.isFinite(newId) || newId <= 0) {
        finalResults[i] = { outcome: 'error', warnings, message: 'Corex returned STATUS_SUCCESS without series ID.' };
        continue;
      }
      let returnedCats = extractCategoryIds(res.data?.category_id, res.data?.category_ids);
      if (!verifiedOne || returnedCats.length === 0) {
        verifiedOne = true;
        const checked = await getCorexSeriesById(token, newId);
        if (checked && checked.categoryIds.length > 0) returnedCats = checked.categoryIds;
      }
      if (returnedCats.length === 0 || !returnedCats.includes(inp.categoryId)) {
        repairIndices.push({ idx: i, id: newId, categoryId: inp.categoryId });
      }
      finalResults[i] = {
        outcome: 'created',
        id: newId,
        categoryId: inp.categoryId,
        categoryIds: returnedCats.length > 0 ? returnedCats : [inp.categoryId],
        inTargetCategory: true,
        warnings
      };
    } else if (res?.error_code === 'duplicate' || res?.status === 'STATUS_EXISTS_NAME') {
      const existingId = Number(res.data?.id);
      finalResults[i] = {
        outcome: 'duplicate',
        id: Number.isFinite(existingId) && existingId > 0 ? existingId : undefined,
        inTargetCategory: true,
        warnings,
        errorCode: res.error_code,
        message: res.error
      };
      dupCheckIndices.push(i);
    } else {
      finalResults[i] = {
        outcome: 'error',
        warnings,
        errorCode: res?.error_code,
        field: res?.field,
        hint: res?.hint,
        message: formatCorexErrorMessage(res || {}, 'Series creation failed')
      };
    }
  }

  // Batch-check any duplicate series IDs to guarantee we NEVER hijack a series in another category!
  if (dupCheckIndices.length > 0) {
    const withId = dupCheckIndices.filter(idx => Boolean(finalResults[idx].id));
    const withoutId = dupCheckIndices.filter(idx => !finalResults[idx].id);
    const crossCatRetryIndices: number[] = [...withoutId];

    if (withId.length > 0) {
      const checkResponses = await callCorexBatch(
        token,
        withId.map(idx => ({ action: 'get_series', params: { id: finalResults[idx].id! } })),
        conc
      );
      for (let k = 0; k < withId.length; k++) {
        const idx = withId[k];
        const chk = checkResponses[k];
        const row = Array.isArray(chk?.data) ? chk.data[0] : chk?.data;
        const existingCats = row ? extractCategoryIds(row.category_id, row.category_ids) : [];
        if (!existingCats.includes(inputs[idx].categoryId)) {
          crossCatRetryIndices.push(idx);
        }
      }
    }

    if (crossCatRetryIndices.length > 0) {
      const retryResponses = await callCorexBatch(
        token,
        crossCatRetryIndices.map(idx => ({ action: 'create_series', params: buildSeriesParams(inputs[idx], true) })),
        conc
      );
      for (let k = 0; k < crossCatRetryIndices.length; k++) {
        const idx = crossCatRetryIndices[k];
        const r = retryResponses[k];
        const warnings = extractCorexWarnings(r?.warnings);
        const newId = Number(r?.data?.id);
        if (r?.status === 'STATUS_SUCCESS' && Number.isFinite(newId) && newId > 0) {
          const returnedCats = extractCategoryIds(r.data?.category_id, r.data?.category_ids);
          if (returnedCats.length > 0 && !returnedCats.includes(inputs[idx].categoryId)) {
            repairIndices.push({ idx, id: newId, categoryId: inputs[idx].categoryId });
          }
          finalResults[idx] = {
            outcome: 'created',
            id: newId,
            categoryId: inputs[idx].categoryId,
            categoryIds: returnedCats.length > 0 ? returnedCats : [inputs[idx].categoryId],
            inTargetCategory: true,
            retriedDuplicate: true,
            warnings
          };
        } else {
          finalResults[idx] = {
            outcome: 'error',
            inTargetCategory: false,
            warnings,
            message: formatCorexErrorMessage(r || {}, `Could not create "${inputs[idx].title}" in Cat #${inputs[idx].categoryId}`)
          };
        }
      }
    }
  }

  // Batch-repair any series saved with mismatched category_id
  if (repairIndices.length > 0) {
    const repairResponses = await callCorexBatch(
      token,
      repairIndices.map(item => ({ action: 'edit_series', params: { id: item.id, category_id: item.categoryId } })),
      conc
    );
    for (let k = 0; k < repairIndices.length; k++) {
      const { idx, id, categoryId } = repairIndices[k];
      if (repairResponses[k]?.status === 'STATUS_SUCCESS') {
        finalResults[idx] = { ...finalResults[idx], categoryRepaired: true, inTargetCategory: true };
      } else {
        finalResults[idx] = {
          outcome: 'error',
          id,
          inTargetCategory: false,
          message: `Series #${id} could not be moved into Cat #${categoryId}.`
        };
      }
    }
  }

  return finalResults;
}

export async function uploadLiveChunkToCorex(
  token: string,
  inputs: {
    name: string;
    streamSource: string;
    categoryId: number;
    icon?: string;
  }[],
  settings: CorexUploadSettings
): Promise<CorexCreateResult[]> {
  if (inputs.length === 0) return [];
  if (!settings.serverId || settings.serverId <= 0) {
    return inputs.map(() => ({ outcome: 'error', message: 'No Corex streaming server selected.' }));
  }

  const conc = Math.min(10, Math.max(1, settings.concurrency || 6));
  const batchItems = inputs.map(input => {
    const params: Record<string, string | number> = {
      stream_display_name: input.name,
      stream_source: input.streamSource,
      category_id: input.categoryId,
      server_id: settings.serverId,
      direct_source: settings.directSource ? 1 : 0,
      allow_duplicate: settings.skipDuplicates ? 0 : 1
    };
    if (settings.redirectStream) params.redirect_stream = 1;
    if (settings.hideSource) params.hide = 1;
    if (settings.bouquetIds.length > 0) params.bouquets = settings.bouquetIds.join(',');
    if (input.icon) params.stream_icon = input.icon;
    return { action: 'create_stream', params };
  });

  const rawResults = await callCorexBatch(token, batchItems, conc);
  return rawResults.map(res => {
    const warnings = extractCorexWarnings(res?.warnings);
    if (res?.status === 'STATUS_SUCCESS') {
      const newId = Number(res.data?.id);
      return { outcome: 'created', id: Number.isFinite(newId) ? newId : undefined, warnings };
    }
    if (res?.error_code === 'duplicate' || res?.status === 'STATUS_EXISTS_SOURCE') {
      const existingId = Number(res.data?.id);
      return {
        outcome: 'duplicate',
        id: Number.isFinite(existingId) ? existingId : undefined,
        warnings,
        errorCode: res.error_code,
        message: res.error
      };
    }
    return {
      outcome: 'error',
      warnings,
      errorCode: res?.error_code,
      field: res?.field,
      hint: res?.hint,
      message: formatCorexErrorMessage(res || {}, 'Live channel upload failed')
    };
  });
}

// ============================================================================
// TURBO SQL BULK ENGINE & SERVER-SIDE PARALLEL SOURCE EPISODE FETCHER
// ============================================================================

export async function getCorexTurboStatus(token: string, refresh = false): Promise<CorexTurboStatus> {
  const res = await fetch(`/api/corex/turbo-status${refresh ? '?refresh=1' : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 401) throw new Error('SESSION_EXPIRED');
  const data = await res.json().catch(() => ({ supported: false, episodesTable: null }));
  return {
    supported: Boolean(data?.supported),
    episodesTable: data?.episodesTable || null,
    reason: data?.reason || null,
    hasTemplates: data?.hasTemplates
  };
}

export async function runCorexTurboCompare(
  token: string,
  mediaType: CorexMediaType,
  categoryIds: number[],
  includeEpisodes = false
): Promise<{
  byCategory: Record<
    number,
    {
      items: { id: number; name: string; lastModified?: string }[];
      episodesBySeriesId?: Record<number, string[]>;
    }
  >;
} | null> {
  const res = await fetch('/api/corex/turbo-compare', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ mediaType, categoryIds, includeEpisodes })
  });
  if (res.status === 401) throw new Error('SESSION_EXPIRED');
  if (res.status === 422) return null; // gracefully fall back to API compare
  const data = await res.json();
  if (!res.ok) return null;
  return data;
}

export async function turboImportMoviesToCorex(
  token: string,
  categoryId: number,
  movies: {
    name: string;
    streamSource: string;
    icon?: string;
    container?: string;
    plot?: string;
    rating?: string | number;
    releaseDate?: string;
    tmdbId?: number;
  }[],
  settings: CorexUploadSettings
): Promise<{ ok: true; inserted: number; ids: number[] } | { ok: false; fallbackToApi: boolean; error: string }> {
  const res = await fetch('/api/corex/turbo-import', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      mediaType: 'movie',
      categoryId,
      serverId: settings.serverId,
      directSource: settings.directSource,
      redirectStream: settings.redirectStream,
      hideSource: settings.hideSource,
      bouquetIds: settings.bouquetIds,
      movies
    })
  });
  if (res.status === 401) throw new Error('SESSION_EXPIRED');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, fallbackToApi: Boolean(data?.fallbackToApi || res.status === 422), error: data?.error || 'Turbo movie import failed' };
  }
  return { ok: true, inserted: Number(data?.inserted || 0), ids: Array.isArray(data?.ids) ? data.ids : [] };
}

export async function turboImportLiveToCorex(
  token: string,
  categoryId: number,
  live: { name: string; streamSource: string; icon?: string }[],
  settings: CorexUploadSettings
): Promise<{ ok: true; inserted: number; ids: number[] } | { ok: false; fallbackToApi: boolean; error: string }> {
  const res = await fetch('/api/corex/turbo-import', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      mediaType: 'live',
      categoryId,
      serverId: settings.serverId,
      directSource: settings.directSource,
      redirectStream: settings.redirectStream,
      hideSource: settings.hideSource,
      bouquetIds: settings.bouquetIds,
      live
    })
  });
  if (res.status === 401) throw new Error('SESSION_EXPIRED');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, fallbackToApi: Boolean(data?.fallbackToApi || res.status === 422), error: data?.error || 'Turbo live import failed' };
  }
  return { ok: true, inserted: Number(data?.inserted || 0), ids: Array.isArray(data?.ids) ? data.ids : [] };
}

export interface TurboSeriesPayloadItem {
  clientKey: string;
  existingCorexSeriesId?: number;
  title: string;
  cover?: string;
  plot?: string;
  cast?: string;
  director?: string;
  genre?: string;
  rating?: string | number;
  releaseDate?: string;
  backdropPath?: string[];
  youtubeTrailer?: string;
  episodeRunTime?: number;
  tmdbId?: number;
  episodes: {
    seasonNum: number;
    episodeNum: number;
    streamSource: string;
    displayName: string;
    container?: string;
    image?: string;
    plot?: string;
    rating?: string | number;
    releaseDate?: string;
  }[];
}

export async function turboImportSeriesBatchToCorex(
  token: string,
  categoryId: number,
  seriesBatch: TurboSeriesPayloadItem[],
  settings: CorexUploadSettings
): Promise<
  | {
      ok: true;
      seriesCreated: number;
      episodesInserted: number;
      seriesResults: { clientKey: string; seriesId: number; created: boolean; episodesAdded: number }[];
    }
  | { ok: false; fallbackToApi: boolean; error: string }
> {
  const res = await fetch('/api/corex/turbo-import', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      mediaType: 'series',
      categoryId,
      serverId: settings.serverId,
      directSource: settings.directSource,
      redirectStream: settings.redirectStream,
      hideSource: settings.hideSource,
      bouquetIds: settings.bouquetIds,
      seriesBatch
    })
  });
  if (res.status === 401) throw new Error('SESSION_EXPIRED');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      fallbackToApi: Boolean(data?.fallbackToApi || res.status === 422),
      error: data?.error || 'Turbo series bulk import failed'
    };
  }
  return {
    ok: true,
    seriesCreated: Number(data?.seriesCreated || 0),
    episodesInserted: Number(data?.episodesInserted || 0),
    seriesResults: Array.isArray(data?.seriesResults) ? data.seriesResults : []
  };
}

export async function fetchSourceEpisodesBatchServer(
  token: string,
  sourceUrl: string,
  username: string,
  password: string,
  seriesIds: number[],
  concurrency = 18
): Promise<
  Record<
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
  >
> {
  const res = await fetch('/api/corex/fetch-source-episodes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      sourceUrl,
      username,
      password,
      seriesIds,
      concurrency
    })
  });
  if (res.status === 401) throw new Error('SESSION_EXPIRED');
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Server source episode batch fetch failed');
  }
  return data?.results || {};
}

