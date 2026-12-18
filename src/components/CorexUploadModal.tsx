/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'motion/react';
import {
  X,
  Lock,
  Unlock,
  Upload,
  Server,
  Film,
  Tv,
  Radio,
  Check,
  Plus,
  Trash2,
  RefreshCcw,
  Play,
  Pause,
  Square,
  Search,
  Layers,
  GitCompare,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Shield,
  Loader2,
  ArrowRight,
  FolderPlus,
  EyeOff,
  Zap,
  GitBranch,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Link2,
  Unlink,
  BookmarkCheck
} from 'lucide-react';
import { XtreamCategory, XtreamStream, XtreamSeries, XtreamAuth } from '../types';
import { XtreamService } from '../lib/xtreamService';
import { resolveDirectMediaUrl } from '../services/proxyEngine';
import {
  CorexMediaType,
  CorexAuthStatus,
  CorexServer,
  CorexCategory,
  CorexBouquet,
  CorexUploadSettings,
  CorexTurboStatus,
  CorexExistingSeries,
  SavedCategoryLink,
  getCorexAuthStatus,
  setupCorexVault,
  unlockCorexVault,
  lockCorexVault,
  configureCorexPanel,
  fetchCorexMetadata,
  getCorexTurboStatus,
  runCorexTurboCompare,
  turboImportMoviesToCorex,
  turboImportLiveToCorex,
  turboImportSeriesBatchToCorex,
  fetchSourceEpisodesBatchServer,
  createCorexCategory,
  fetchCorexMoviesInCategory,
  fetchCorexSeriesInCategory,
  fetchCorexLiveInCategory,
  uploadEpisodeToCorex,
  uploadMoviesChunkToCorex,
  uploadSeriesChunkToCorex,
  uploadEpisodesChunkToCorex,
  uploadLiveChunkToCorex,
  reloadCorexCache,
  verifyCorexCategoryCount,
  normalizeMediaTitle,
  normalizeTitleWithoutYear,
  normalizeCategoryName,
  findBestCorexCategoryMatches,
  buildSourceProfileKey,
  loadSavedCategoryLinks,
  saveCategoryLinks,
  deleteSavedCategoryLink
} from '../services/corexService';

interface CorexUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionToken: string | null;
  onSessionTokenChange: (token: string | null) => void;
  initialMediaType?: CorexMediaType;
  initialSourceCategoryId?: string | null;
  vodCats: XtreamCategory[];
  seriesCats: XtreamCategory[];
  liveCats: XtreamCategory[];
  movies: XtreamStream[];
  seriesList: XtreamSeries[];
  liveStreams: XtreamStream[];
  xtream: XtreamService | null;
  auth: XtreamAuth;
  m3uUrl?: string;
  isM3UMode: boolean;
  addLog: (msg: string) => void;
}

interface SyncMappingRow {
  rowId: string;
  sourceCatId: string;
  corexCatId: number | '';
  linkSource?: 'saved' | 'suggested' | 'manual' | 'none';
  matchScore?: number;
  suggestedCorexCatId?: number;
  suggestedCorexName?: string;
  status: 'idle' | 'comparing' | 'compared' | 'syncing' | 'done' | 'error';
  sourceCount: number;
  corexCount: number;
  missingCount: number;
  existingSeriesCount?: number;
  uploadedCount: number;
  episodesUploadedCount?: number;
  skippedCount: number;
  failedCount: number;
  errorMsg?: string;
  missingMovies?: XtreamStream[];
  missingLive?: XtreamStream[];
  seriesSyncPlan?: {
    sourceSeries: XtreamSeries;
    existingCorexSeriesId?: number;
    existingEpisodeKeys?: Set<string>;
  }[];
}

interface UploadLogItem {
  id: string;
  time: string;
  level: 'info' | 'success' | 'skip' | 'error';
  text: string;
}

export const CorexUploadModal: React.FC<CorexUploadModalProps> = ({
  isOpen,
  onClose,
  sessionToken,
  onSessionTokenChange,
  initialMediaType = 'movie',
  initialSourceCategoryId = null,
  vodCats,
  seriesCats,
  liveCats,
  movies,
  seriesList,
  liveStreams,
  xtream,
  auth,
  m3uUrl = '',
  isM3UMode,
  addLog
}) => {
  // Vault Auth & Panel Setup State
  const [authStatus, setAuthStatus] = useState<CorexAuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [panelUrlInput, setPanelUrlInput] = useState('');
  const [panelKeyInput, setPanelKeyInput] = useState('');
  const [panelConfigured, setPanelConfigured] = useState(false);
  const [panelHost, setPanelHost] = useState<string | null>(null);
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  // Corex Metadata State
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [adminUser, setAdminUser] = useState('admin');
  const [servers, setServers] = useState<CorexServer[]>([]);
  const [corexCategories, setCorexCategories] = useState<CorexCategory[]>([]);
  const [bouquets, setBouquets] = useState<CorexBouquet[]>([]);
  const [turboStatus, setTurboStatus] = useState<CorexTurboStatus | null>(null);
  const [showPanelConfigEditor, setShowPanelConfigEditor] = useState(false);

  // Active Mode & Media Type
  const [workflowMode, setWorkflowMode] = useState<'import' | 'sync'>('import');
  const [mediaType, setMediaType] = useState<CorexMediaType>(initialMediaType);

  // Upload Settings (matching panel toggles: Direct Source, Redirect Stream, Hide Source)
  const [settings, setSettings] = useState<CorexUploadSettings>({
    serverId: 1,
    bouquetIds: [],
    directSource: true,
    redirectStream: true,
    hideSource: false, // Hide Source OFF by default as requested
    autoEncode: false,
    resolve302: false,
    skipDuplicates: true,
    concurrency: 10, // 10x parallel API fallback
    engineMode: 'sql_turbo', // Server-side MySQL bulk engine (100x faster, auto-fallback to API if unsupported)
    existingSeriesMode: 'skip' // Instant skip for already-added series (default — zero wasted re-checks!)
  });

  // Mode A: Single / Bulk Category Import State
  const [selectedSourceCatIds, setSelectedSourceCatIds] = useState<string[]>([]);
  const [sourceCatSearch, setSourceCatSearch] = useState('');
  const [targetCorexCatId, setTargetCorexCatId] = useState<number | ''>('');
  const [corexCatSearch, setCorexCatSearch] = useState('');
  const [showCreateCatBox, setShowCreateCatBox] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);
  const [showMobileSettings, setShowMobileSettings] = useState(false);

  // Mode B: Multi-Category Smart Link & Sync State
  const [mappingRows, setMappingRows] = useState<SyncMappingRow[]>([]);
  const [isComparing, setIsComparing] = useState(false);
  const [wizardFilter, setWizardFilter] = useState<'all' | 'linked' | 'suggested' | 'unlinked'>('all');

  // Saved Per-Login Category Links State
  const [savedLinks, setSavedLinks] = useState<SavedCategoryLink[]>([]);
  const [pickerRowId, setPickerRowId] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [inlineCreateRowId, setInlineCreateRowId] = useState<string | null>(null);
  const [inlineCreateName, setInlineCreateName] = useState('');
  const [inlineCreating, setInlineCreating] = useState(false);

  // Live Activity Hero State (Mobile-First Readable Dashboard)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [liveActivity, setLiveActivity] = useState<{
    phase: 'idle' | 'comparing' | 'compared_ready' | 'syncing' | 'done';
    catIndex: number;
    catTotal: number;
    activePairLabel: string;
    detailLine: string;
  }>({
    phase: 'idle',
    catIndex: 0,
    catTotal: 0,
    activePairLabel: '',
    detailLine: ''
  });

  // Execution State (shared between Import and Sync)
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const pauseRef = useRef(false);
  const stopRef = useRef(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, uploaded: 0, episodes: 0, skipped: 0, failed: 0, currentLabel: '' });
  const [uploadLogs, setUploadLogs] = useState<UploadLogItem[]>([]);
  const [reloadingCache, setReloadingCache] = useState(false);
  const [showFullLog, setShowFullLog] = useState(false);

  // Deterministic password-free profile key for the currently logged-in Xtream/M3U ID
  const sourceProfileKey = useMemo(
    () => buildSourceProfileKey({ url: auth.url, username: auth.username, isM3UMode, m3uUrl }),
    [auth.url, auth.username, isM3UMode, m3uUrl]
  );

  const scrollToTop = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const pushLog = (level: UploadLogItem['level'], text: string) => {
    const entry: UploadLogItem = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      time: new Date().toLocaleTimeString(),
      level,
      text
    };
    setUploadLogs(prev => [entry, ...prev].slice(0, 120));
  };

  // Sync initial selection when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setMediaType(initialMediaType);
    if (initialSourceCategoryId && initialSourceCategoryId !== 'all' && initialSourceCategoryId !== 'recently_added') {
      setSelectedSourceCatIds([initialSourceCategoryId]);
    } else {
      setSelectedSourceCatIds([]);
    }
  }, [isOpen, initialMediaType, initialSourceCategoryId]);

  // Load vault auth status on mount
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setAuthLoading(true);
    setAuthError(null);
    getCorexAuthStatus()
      .then(status => {
        if (!active) return;
        setAuthStatus(status);
        setPanelConfigured(status.panelConfigured);
        setPanelHost(status.panelHost);
      })
      .catch(err => {
        if (!active) return;
        setAuthError(err?.message || 'Failed to check server status');
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen]);

  const loadMetadata = async (token: string) => {
    setLoadingMeta(true);
    setMetaError(null);
    try {
      const [meta, turbo] = await Promise.all([
        fetchCorexMetadata(token),
        getCorexTurboStatus(token).catch(() => ({ supported: false, episodesTable: null, reason: 'Probe failed' }))
      ]);
      setAdminUser(meta.adminUser);
      setServers(meta.servers);
      setCorexCategories(meta.categories);
      setBouquets(meta.bouquets);
      setTurboStatus(turbo);
      setSettings(prev => ({
        ...prev,
        serverId:
          meta.servers.length > 0
            ? meta.servers.some(s => s.id === prev.serverId)
              ? prev.serverId
              : meta.servers[0].id
            : prev.serverId,
        engineMode: turbo.supported ? 'sql_turbo' : 'api_parallel'
      }));
      const movieCatCount = meta.categories.filter(c => ['movie', 'vod', 'movies'].includes(c.category_type)).length;
      const seriesCatCount = meta.categories.filter(c => c.category_type === 'series').length;
      const liveCatCount = meta.categories.filter(c => ['live', 'stream'].includes(c.category_type)).length;
      pushLog(
        turbo.supported ? 'success' : 'info',
        `Connected to Corex (${meta.servers.length} server, ${movieCatCount} Movie, ${seriesCatCount} Series, ${liveCatCount} Live cats) • Engine: ${
          turbo.supported ? `SQL TURBO READY (${turbo.episodesTable})` : 'API PARALLEL'
        }.`
      );
    } catch (err: any) {
      if (err?.message === 'SESSION_EXPIRED') {
        onSessionTokenChange(null);
        setAuthError('Session expired. Please unlock with your password.');
      } else {
        setMetaError(err?.message || 'Failed to load Corex panel data');
      }
    } finally {
      setLoadingMeta(false);
    }
  };

  // Automatically fetch Corex metadata & saved links once unlocked & configured
  useEffect(() => {
    if (isOpen && sessionToken && panelConfigured && servers.length === 0 && !loadingMeta) {
      void loadMetadata(sessionToken);
    }
  }, [isOpen, sessionToken, panelConfigured]);

  useEffect(() => {
    if (!isOpen || !sessionToken || !sourceProfileKey) return;
    let active = true;
    loadSavedCategoryLinks(sessionToken, sourceProfileKey)
      .then(links => {
        if (active) setSavedLinks(links);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, sessionToken, sourceProfileKey]);

  // Source categories & counts for active media type
  const activeSourceCategories = useMemo(() => {
    if (mediaType === 'movie') return vodCats;
    if (mediaType === 'series') return seriesCats;
    return liveCats;
  }, [mediaType, vodCats, seriesCats, liveCats]);

  const sourceCountsByCat = useMemo(() => {
    const counts: Record<string, number> = {};
    const list = mediaType === 'movie' ? movies : mediaType === 'series' ? seriesList : liveStreams;
    for (const item of list) {
      const cid = String(item.category_id || '');
      counts[cid] = (counts[cid] || 0) + 1;
    }
    return counts;
  }, [mediaType, movies, seriesList, liveStreams]);

  const filteredSourceCategories = useMemo(() => {
    const q = sourceCatSearch.trim().toLowerCase();
    return activeSourceCategories.filter(c => {
      if (!q) return true;
      return c.category_name.toLowerCase().includes(q) || String(c.category_id).toLowerCase().includes(q);
    });
  }, [activeSourceCategories, sourceCatSearch]);

  // Corex categories filtered by active media type
  const activeCorexCategories = useMemo(() => {
    const wanted = mediaType === 'movie' ? ['movie', 'vod', 'movies'] : mediaType === 'series' ? ['series'] : ['live', 'stream'];
    return corexCategories
      .filter(c => wanted.includes(c.category_type))
      .sort((a, b) => a.category_name.localeCompare(b.category_name));
  }, [corexCategories, mediaType]);

  // Fast normalized lookup map for existing Corex categories of current mediaType
  const corexCatByNormName = useMemo(() => {
    const map = new Map<string, CorexCategory>();
    for (const c of activeCorexCategories) {
      const key = normalizeCategoryName(c.category_name);
      if (key && !map.has(key)) {
        map.set(key, c);
      }
    }
    return map;
  }, [activeCorexCategories]);

  // Lookup map of valid saved links for the current mediaType (verifying Corex category still exists)
  const savedLinksBySourceId = useMemo(() => {
    const corexIdMap = new Map<number, CorexCategory>();
    for (const c of activeCorexCategories) corexIdMap.set(c.id, c);

    const map = new Map<string, { link: SavedCategoryLink; corexCat: CorexCategory }>();
    for (const link of savedLinks) {
      if (link.mediaType !== mediaType) continue;
      const corexCat = corexIdMap.get(link.corexCatId);
      if (corexCat) {
        map.set(String(link.sourceCatId), { link, corexCat });
      }
    }
    return map;
  }, [savedLinks, mediaType, activeCorexCategories]);

  // Saved links count for current mediaType that match categories present in current login session
  const activeSavedLinksList = useMemo(() => {
    const srcMap = new Map<string, XtreamCategory>();
    for (const s of activeSourceCategories) srcMap.set(String(s.category_id), s);

    const list: { sourceCat: XtreamCategory; corexCat: CorexCategory; link: SavedCategoryLink }[] = [];
    for (const [sid, entry] of savedLinksBySourceId.entries()) {
      const sourceCat = srcMap.get(sid);
      if (sourceCat) {
        list.push({ sourceCat, corexCat: entry.corexCat, link: entry.link });
      }
    }
    return list;
  }, [savedLinksBySourceId, activeSourceCategories]);

  // Primary selected source category (used for smart same-name/fuzzy/saved Corex detection)
  const primarySelectedSourceCat = useMemo(() => {
    if (selectedSourceCatIds.length === 0) return null;
    const firstId = selectedSourceCatIds[selectedSourceCatIds.length - 1];
    return activeSourceCategories.find(c => String(c.category_id) === firstId) || null;
  }, [selectedSourceCatIds, activeSourceCategories]);

  // Saved link OR exact/fuzzy match for the selected source category
  const primarySourceSavedLink = useMemo(() => {
    if (!primarySelectedSourceCat) return null;
    return savedLinksBySourceId.get(String(primarySelectedSourceCat.category_id)) || null;
  }, [primarySelectedSourceCat, savedLinksBySourceId]);

  const primaryFuzzyMatch = useMemo(() => {
    if (!primarySelectedSourceCat || activeCorexCategories.length === 0) return null;
    const candidates = findBestCorexCategoryMatches(primarySelectedSourceCat.category_name, activeCorexCategories, 68);
    return candidates[0] || null;
  }, [primarySelectedSourceCat, activeCorexCategories]);

  // Existing Corex category matching the selected source category (Saved link first, then exact/fuzzy match)
  const matchedExistingCorexCat = useMemo(() => {
    if (primarySourceSavedLink) return primarySourceSavedLink.corexCat;
    return primaryFuzzyMatch ? primaryFuzzyMatch.category : null;
  }, [primarySourceSavedLink, primaryFuzzyMatch]);

  // Check if typed "New Category" name already exists on Corex
  const duplicateNewCatMatch = useMemo(() => {
    const norm = normalizeCategoryName(newCatName);
    if (!norm) return null;
    return corexCatByNormName.get(norm) || null;
  }, [newCatName, corexCatByNormName]);

  const duplicateInlineCatMatch = useMemo(() => {
    const norm = normalizeCategoryName(inlineCreateName);
    if (!norm) return null;
    return corexCatByNormName.get(norm) || null;
  }, [inlineCreateName, corexCatByNormName]);

  // Selected target Corex category object
  const selectedTargetCorexCat = useMemo(() => {
    if (!targetCorexCatId) return null;
    return activeCorexCategories.find(c => c.id === Number(targetCorexCatId)) || null;
  }, [activeCorexCategories, targetCorexCatId]);

  // Pin saved/matching Corex category to the top of the Corex category list
  const filteredCorexCategories = useMemo(() => {
    const q = corexCatSearch.trim().toLowerCase();
    const matchedId = matchedExistingCorexCat?.id;
    const list = activeCorexCategories.filter(c => {
      if (!q) return true;
      return (
        c.category_name.toLowerCase().includes(q) ||
        normalizeCategoryName(c.category_name).includes(normalizeCategoryName(q)) ||
        String(c.id).includes(q)
      );
    });
    if (matchedId) {
      return [...list].sort((a, b) => {
        if (a.id === matchedId) return -1;
        if (b.id === matchedId) return 1;
        return 0;
      });
    }
    return list;
  }, [activeCorexCategories, corexCatSearch, matchedExistingCorexCat]);

  // Summary breakdown of currently selected source categories (for multi-category wizard prompt)
  const selectedCatsBreakdown = useMemo(() => {
    let saved = 0;
    let suggested = 0;
    let unlinked = 0;
    for (const sid of selectedSourceCatIds) {
      if (savedLinksBySourceId.has(sid)) {
        saved++;
      } else {
        const sc = activeSourceCategories.find(c => String(c.category_id) === sid);
        const best = sc ? findBestCorexCategoryMatches(sc.category_name, activeCorexCategories, 68)[0] : null;
        if (best) suggested++;
        else unlinked++;
      }
    }
    return { saved, suggested, unlinked };
  }, [selectedSourceCatIds, savedLinksBySourceId, activeSourceCategories, activeCorexCategories]);

  // Auto-select matching Corex category ONLY when user hasn't picked one yet
  useEffect(() => {
    if (matchedExistingCorexCat && targetCorexCatId === '') {
      setTargetCorexCatId(matchedExistingCorexCat.id);
    }
  }, [matchedExistingCorexCat?.id]);

  // Persist a single or batch of source->Corex category links for this login ID
  const persistCategoryLinks = async (
    entries: { sourceCatId: string; sourceCatName: string; corexCatId: number; corexCatName: string }[]
  ) => {
    if (!sessionToken || entries.length === 0) return;
    const now = new Date().toISOString();
    const records: SavedCategoryLink[] = entries.map(e => ({
      sourceCatId: String(e.sourceCatId),
      sourceCatName: e.sourceCatName,
      mediaType,
      corexCatId: e.corexCatId,
      corexCatName: e.corexCatName,
      updatedAt: now
    }));
    const updated = await saveCategoryLinks(sessionToken, sourceProfileKey, records);
    setSavedLinks(updated);
  };

  const handleUnlinkSavedCategory = async (sourceCatId: string, rowId?: string) => {
    if (!sessionToken) return;
    const updated = await deleteSavedCategoryLink(sessionToken, sourceProfileKey, mediaType, sourceCatId);
    setSavedLinks(updated);
    if (rowId) {
      updateMappingRow(rowId, {
        corexCatId: '',
        linkSource: 'none',
        status: 'idle',
        missingCount: 0
      });
    }
    pushLog('info', `Unlinked saved category #${sourceCatId}.`);
  };

  // Reset selections when switching media type (unless running)
  const handleSwitchMediaType = (next: CorexMediaType) => {
    if (isRunning || isComparing) return;
    setMediaType(next);
    setSelectedSourceCatIds([]);
    setTargetCorexCatId('');
    setMappingRows([]);
  };

  // Helper to build stream URL from source movie/live item
  const buildStreamUrl = async (item: XtreamStream, type: 'movie' | 'live'): Promise<string> => {
    let url = '';
    if (isM3UMode && item.direct_source) {
      url = item.direct_source;
    } else if (xtream) {
      const ext = item.container_extension || (type === 'live' ? 'ts' : 'mp4');
      url = xtream.generateM3ULink(item.stream_id, ext, type);
    } else if (auth.url && auth.username && auth.password) {
      const ext = item.container_extension || (type === 'live' ? 'ts' : 'mp4');
      const base = auth.url.replace(/\/+$/, '');
      url = `${base}/${type}/${auth.username}/${auth.password}/${item.stream_id}.${ext}`;
    }
    if (url && settings.resolve302) {
      try {
        url = await resolveDirectMediaUrl(url);
      } catch {
        // keep original URL on 302 failure
      }
    }
    return url;
  };

  // Helper to get episodes for a source series (works in both Xtream and M3U mode)
  const fetchSourceEpisodesForSeries = async (
    s: XtreamSeries
  ): Promise<{ seasonNum: number; episodeNum: number; url: string; title: string; ext: string; image?: string; plot?: string }[]> => {
    const episodes: { seasonNum: number; episodeNum: number; url: string; title: string; ext: string; image?: string; plot?: string }[] = [];

    if (isM3UMode && Array.isArray((s as any).localEpisodes)) {
      for (const ep of (s as any).localEpisodes) {
        let url = String(ep.raw_url || '');
        if (!url) continue;
        if (settings.resolve302) {
          try {
            url = await resolveDirectMediaUrl(url);
          } catch {
            // keep original
          }
        }
        episodes.push({
          seasonNum: Number(ep.season || 1),
          episodeNum: Number(ep.episode_num || 1),
          url,
          title: String(ep.title || `${s.name} S${String(ep.season || 1).padStart(2, '0')}E${String(ep.episode_num || 1).padStart(2, '0')}`),
          ext: String(ep.container_extension || 'mp4'),
          image: ep.info?.movie_image || s.cover,
          plot: ep.info?.plot || ''
        });
      }
      return episodes;
    }

    if (xtream) {
      const info = await xtream.getSeriesInfo(s.series_id);
      if (info && info.episodes && typeof info.episodes === 'object') {
        for (const [seasonKey, epList] of Object.entries(info.episodes)) {
          if (!Array.isArray(epList)) continue;
          for (const ep of epList) {
            const seasonNum = Number(ep.season || seasonKey || 1);
            const episodeNum = Number(ep.episode_num || 1);
            const ext = ep.container_extension || 'mp4';
            let url = xtream.generateM3ULink(ep.id, ext, 'series');
            if (settings.resolve302) {
              try {
                url = await resolveDirectMediaUrl(url);
              } catch {
                // keep original
              }
            }
            episodes.push({
              seasonNum,
              episodeNum,
              url,
              title: ep.title || `${s.name} - S${String(seasonNum).padStart(2, '0')}E${String(episodeNum).padStart(2, '0')}`,
              ext,
              image: ep.info?.movie_image || s.cover,
              plot: ep.info?.plot || ''
            });
          }
        }
      }
    }
    return episodes;
  };

  // Pause helper
  const waitIfPaused = async () => {
    while (pauseRef.current && !stopRef.current) {
      await new Promise(r => setTimeout(r, 250));
    }
  };

  // Handle First-Run Setup
  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsSubmittingAuth(true);
    try {
      const res = await setupCorexVault({
        password: passwordInput,
        baseUrl: panelUrlInput || undefined,
        apiKey: panelKeyInput || undefined
      });
      onSessionTokenChange(res.token);
      setPanelConfigured(res.panelConfigured);
      setPanelHost(res.panelHost);
      setPasswordInput('');
      setPanelKeyInput('');
      if (res.panelConfigured) {
        await loadMetadata(res.token);
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Setup failed');
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  // Handle Unlock Login
  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsSubmittingAuth(true);
    try {
      const res = await unlockCorexVault(passwordInput);
      onSessionTokenChange(res.token);
      setPanelConfigured(res.panelConfigured);
      setPanelHost(res.panelHost);
      setPasswordInput('');
      if (res.panelConfigured) {
        await loadMetadata(res.token);
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Invalid password');
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  // Handle Panel Endpoint Configuration (after unlock)
  const handlePanelConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken) return;
    setAuthError(null);
    setIsSubmittingAuth(true);
    try {
      const res = await configureCorexPanel(sessionToken, panelUrlInput, panelKeyInput);
      setPanelConfigured(true);
      setPanelHost(res.panelHost);
      setAdminUser(res.adminUser);
      setPanelKeyInput('');
      setShowPanelConfigEditor(false);
      await loadMetadata(sessionToken);
    } catch (err: any) {
      setAuthError(err?.message || 'Panel connection failed');
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  // Handle Lock Vault
  const handleLock = async () => {
    if (isRunning) {
      stopRef.current = true;
    }
    if (sessionToken) {
      await lockCorexVault(sessionToken);
    }
    onSessionTokenChange(null);
    setServers([]);
    setCorexCategories([]);
    setBouquets([]);
  };

  // Create New Category on Corex (blocks duplicate same-name categories & auto-saves link if single source selected)
  const handleCreateCategory = async (overrideName?: string) => {
    const finalName = (overrideName ?? newCatName).trim();
    if (!sessionToken || !finalName) return;

    const existing = corexCatByNormName.get(normalizeCategoryName(finalName));
    if (existing) {
      setTargetCorexCatId(existing.id);
      setShowCreateCatBox(false);
      setNewCatName('');
      if (primarySelectedSourceCat && selectedSourceCatIds.length === 1) {
        await persistCategoryLinks([
          {
            sourceCatId: String(primarySelectedSourceCat.category_id),
            sourceCatName: primarySelectedSourceCat.category_name,
            corexCatId: existing.id,
            corexCatName: existing.category_name
          }
        ]);
      }
      pushLog('skip', `Category "${existing.category_name}" already exists on Corex (ID: ${existing.id}). Selected & linked.`);
      return;
    }

    setCreatingCat(true);
    setMetaError(null);
    try {
      const created = await createCorexCategory(sessionToken, finalName, mediaType);
      setCorexCategories(prev => [created, ...prev]);
      setTargetCorexCatId(created.id);
      setNewCatName('');
      setShowCreateCatBox(false);
      if (primarySelectedSourceCat && selectedSourceCatIds.length === 1) {
        await persistCategoryLinks([
          {
            sourceCatId: String(primarySelectedSourceCat.category_id),
            sourceCatName: primarySelectedSourceCat.category_name,
            corexCatId: created.id,
            corexCatName: created.category_name
          }
        ]);
      }
      pushLog('success', `Created & linked Corex category "${created.category_name}" (ID: ${created.id}).`);
    } catch (err: any) {
      setMetaError(err?.message || 'Could not create category');
    } finally {
      setCreatingCat(false);
    }
  };

  // Create custom-named category directly inside a Smart Link Wizard row & save permanent link
  const handleInlineCreateAndLink = async (row: SyncMappingRow) => {
    const finalName = inlineCreateName.trim();
    if (!sessionToken || !finalName || !row.sourceCatId) return;

    const srcCat = activeSourceCategories.find(c => String(c.category_id) === row.sourceCatId);
    const existing = corexCatByNormName.get(normalizeCategoryName(finalName));
    if (existing) {
      updateMappingRow(row.rowId, {
        corexCatId: existing.id,
        linkSource: 'saved',
        corexCount: existing.count || 0,
        status: 'idle'
      });
      await persistCategoryLinks([
        {
          sourceCatId: row.sourceCatId,
          sourceCatName: srcCat?.category_name || `#${row.sourceCatId}`,
          corexCatId: existing.id,
          corexCatName: existing.category_name
        }
      ]);
      setInlineCreateRowId(null);
      setInlineCreateName('');
      pushLog('skip', `Linked to existing "${existing.category_name}" (#${existing.id}) and saved.`);
      return;
    }

    setInlineCreating(true);
    setMetaError(null);
    try {
      const created = await createCorexCategory(sessionToken, finalName, mediaType);
      setCorexCategories(prev => [created, ...prev]);
      updateMappingRow(row.rowId, {
        corexCatId: created.id,
        linkSource: 'saved',
        corexCount: 0,
        status: 'idle'
      });
      await persistCategoryLinks([
        {
          sourceCatId: row.sourceCatId,
          sourceCatName: srcCat?.category_name || `#${row.sourceCatId}`,
          corexCatId: created.id,
          corexCatName: created.category_name
        }
      ]);
      setInlineCreateRowId(null);
      setInlineCreateName('');
      pushLog('success', `Created "${created.category_name}" (#${created.id}) & saved permanent link for "${srcCat?.category_name || row.sourceCatId}".`);
    } catch (err: any) {
      setMetaError(err?.message || 'Could not create category on Corex');
    } finally {
      setInlineCreating(false);
    }
  };

  // Reload Corex Cache
  const handleReloadCache = async () => {
    if (!sessionToken) return;
    setReloadingCache(true);
    try {
      await reloadCorexCache(sessionToken);
      pushLog('success', 'Requested Corex content cache rebuild (applies within 15s).');
      addLog('COREX_CACHE_RELOAD_TRIGGERED');
    } catch (err: any) {
      pushLog('error', `Cache reload error: ${err?.message || 'failed'}`);
    } finally {
      setReloadingCache(false);
    }
  };

  // Decide whether an already-existing series on Corex should have its episodes re-checked
  const shouldCheckExistingSeries = (
    s: XtreamSeries,
    mode: 'skip' | 'recent_30d' | 'all_eps' = settings.existingSeriesMode || 'skip'
  ): boolean => {
    if (mode === 'skip') return false;
    if (mode === 'all_eps') return true;
    // 'recent_30d': only re-check existing series modified on source within the last 30 days
    const raw = String(s.last_modified || '').trim();
    if (!raw) return false;
    let tsMs = 0;
    if (/^\d{9,13}$/.test(raw)) {
      const n = Number(raw);
      tsMs = n < 10_000_000_000 ? n * 1000 : n;
    } else {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) tsMs = parsed;
    }
    if (!tsMs) return false;
    return Date.now() - tsMs <= 30 * 24 * 60 * 60 * 1000;
  };

  // High-speed batch source episode fetcher:
  // - M3U mode: 0ms in-memory read
  // - Xtream mode (no 302 resolve): 18-worker direct Express server batch fetch (10x faster than browser proxy!)
  const fetchEpisodesForSeriesBatch = async (
    token: string,
    seriesListBatch: XtreamSeries[]
  ): Promise<
    Map<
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
        error: string | null;
      }
    >
  > => {
    const out = new Map<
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
        error: string | null;
      }
    >();

    if (seriesListBatch.length === 0) return out;

    // Fast path: server-side 18-worker direct Xtream batch fetcher
    if (!isM3UMode && !settings.resolve302 && auth.url && auth.username && auth.password) {
      try {
        const ids = seriesListBatch.map(s => Number(s.series_id)).filter(id => Number.isFinite(id) && id > 0);
        if (ids.length > 0) {
          const serverMap = await fetchSourceEpisodesBatchServer(
            token,
            auth.url,
            auth.username,
            auth.password,
            ids,
            18
          );
          for (const s of seriesListBatch) {
            const key = String(s.series_id);
            const entry = serverMap[key];
            if (entry) {
              out.set(key, { episodes: entry.episodes || [], error: entry.error || null });
            } else {
              out.set(key, { episodes: [], error: null });
            }
          }
          return out;
        }
      } catch (err: any) {
        if (err?.message === 'SESSION_EXPIRED') throw err;
        // Fall through to client-side parallel fetch if server fetch fails
      }
    }

    // M3U mode or 302-resolve fallback
    await Promise.all(
      seriesListBatch.map(async s => {
        const key = String(s.series_id);
        try {
          const eps = await fetchSourceEpisodesForSeries(s);
          out.set(key, { episodes: eps, error: null });
        } catch (err: any) {
          out.set(key, { episodes: [], error: err?.message || 'Failed to fetch source episodes' });
        }
      })
    );
    return out;
  };

  // High-speed Turbo SQL + Double-Buffered Pipelined upload of items into a single Corex category
  const uploadItemsToTargetCategory = async (params: {
    token: string;
    targetCatId: number;
    targetCatName: string;
    movieItems?: XtreamStream[];
    liveItems?: XtreamStream[];
    seriesPlans?: {
      sourceSeries: XtreamSeries;
      existingCorexSeriesId?: number;
      existingEpisodeKeys?: Set<string>;
    }[];
    onItemProgress: (delta: { uploaded?: number; episodes?: number; skipped?: number; failed?: number; label: string; count?: number }) => void;
  }) => {
    const { token, targetCatId, movieItems, liveItems, seriesPlans, onItemProgress } = params;
    let useSqlTurbo = settings.engineMode === 'sql_turbo' && Boolean(turboStatus?.supported);
    const conc = Math.min(16, Math.max(1, settings.concurrency || 10));
    const loggedWarnings = new Set<string>();
    const logImportantWarnings = (contextLabel: string, warnings?: string[]) => {
      if (!warnings || warnings.length === 0) return;
      for (const w of warnings) {
        const isOptionalToggleWarning =
          w.includes('parameter_not_used') && (w.includes('redirect_stream') || w.includes('hide'));
        const dedupKey = isOptionalToggleWarning ? w : `${contextLabel}:${w}`;
        if (loggedWarnings.has(dedupKey)) continue;
        loggedWarnings.add(dedupKey);
        pushLog('info', `Corex notice (${contextLabel}): ${w}`);
      }
    };

    // 1. Movies (Turbo SQL: 150/chunk in ~0.3s! Fallback: 25/chunk parallel API)
    if (movieItems && movieItems.length > 0) {
      let verifiedFirstMovie = false;
      let offset = 0;

      while (offset < movieItems.length) {
        if (stopRef.current) break;
        await waitIfPaused();
        if (stopRef.current) break;

        const chunkSize = useSqlTurbo ? 150 : 25;
        const slice = movieItems.slice(offset, offset + chunkSize);
        offset += slice.length;

        const resolvedUrls = await Promise.all(slice.map(m => buildStreamUrl(m, 'movie').catch(() => '')));
        const validChunk: {
          movie: XtreamStream;
          input: {
            name: string;
            streamSource: string;
            categoryId: number;
            icon?: string;
            container?: string;
            rating?: string | number;
          };
        }[] = [];

        for (let i = 0; i < slice.length; i++) {
          const m = slice[i];
          const url = resolvedUrls[i];
          if (!url) {
            onItemProgress({ failed: 1, label: m.name });
            pushLog('error', `Missing URL for movie: ${m.name}`);
            continue;
          }
          validChunk.push({
            movie: m,
            input: {
              name: m.name,
              streamSource: url,
              categoryId: targetCatId,
              icon: m.stream_icon || undefined,
              container: m.container_extension || undefined,
              rating: m.rating || undefined
            }
          });
        }

        if (validChunk.length === 0) continue;

        if (useSqlTurbo) {
          const turboRes = await turboImportMoviesToCorex(
            token,
            targetCatId,
            validChunk.map(v => ({
              name: v.input.name,
              streamSource: v.input.streamSource,
              icon: v.input.icon,
              container: v.input.container,
              rating: v.input.rating
            })),
            settings
          );

          if (turboRes.ok) {
            const addedCount = turboRes.inserted || validChunk.length;
            const lastMovie = validChunk[validChunk.length - 1].movie.name;
            onItemProgress({ uploaded: addedCount, count: validChunk.length, label: lastMovie });
            pushLog('success', `⚡ SQL TURBO: +${addedCount} movies -> Cat #${targetCatId} in 1 batch!`);
            continue;
          } else {
            const failRes = turboRes as { ok: false; fallbackToApi: boolean; error: string };
            if (failRes.fallbackToApi) {
              useSqlTurbo = false;
              pushLog('info', `SQL Turbo fallback (${failRes.error}) — switching smoothly to API Parallel (${conc}x)...`);
            } else {
              onItemProgress({ failed: validChunk.length, count: validChunk.length, label: validChunk[0].movie.name });
              pushLog('error', `Turbo movie chunk failed: ${failRes.error}`);
              continue;
            }
          }
        }

        // Parallel Official API fallback
        try {
          const results = await uploadMoviesChunkToCorex(
            token,
            validChunk.map(v => v.input),
            settings,
            !verifiedFirstMovie
          );
          let chunkAdded = 0;
          let chunkSkipped = 0;
          let chunkFailed = 0;

          for (let i = 0; i < results.length; i++) {
            const m = validChunk[i].movie;
            const result = results[i];
            logImportantWarnings(m.name, result.warnings);
            if (result.outcome === 'created') {
              verifiedFirstMovie = true;
              chunkAdded++;
            } else if (result.outcome === 'duplicate') {
              chunkSkipped++;
            } else {
              chunkFailed++;
              pushLog('error', `Failed (${m.name}): ${result.message}`);
            }
          }
          onItemProgress({
            uploaded: chunkAdded,
            skipped: chunkSkipped,
            failed: chunkFailed,
            count: validChunk.length,
            label: validChunk[validChunk.length - 1].movie.name
          });
          if (chunkAdded > 0 || chunkSkipped > 0) {
            pushLog(
              'success',
              `API Batch: +${chunkAdded} movie(s) -> Cat #${targetCatId}${chunkSkipped > 0 ? `, ${chunkSkipped} existed` : ''}${chunkFailed > 0 ? `, ${chunkFailed} failed` : ''}.`
            );
          }
        } catch (err: any) {
          if (err?.message === 'SESSION_EXPIRED') throw err;
          onItemProgress({ failed: validChunk.length, count: validChunk.length, label: validChunk[0].movie.name });
          pushLog('error', `Movie chunk error: ${err?.message || 'batch failed'}`);
        }
      }
    }

    // 2. Live Channels (Turbo SQL: 150/chunk in ~0.3s! Fallback: 30/chunk parallel API)
    if (liveItems && liveItems.length > 0) {
      let offset = 0;
      while (offset < liveItems.length) {
        if (stopRef.current) break;
        await waitIfPaused();
        if (stopRef.current) break;

        const chunkSize = useSqlTurbo ? 150 : 30;
        const slice = liveItems.slice(offset, offset + chunkSize);
        offset += slice.length;

        const resolvedUrls = await Promise.all(slice.map(ch => buildStreamUrl(ch, 'live').catch(() => '')));
        const validChunk: {
          ch: XtreamStream;
          input: { name: string; streamSource: string; categoryId: number; icon?: string };
        }[] = [];

        for (let i = 0; i < slice.length; i++) {
          const ch = slice[i];
          const url = resolvedUrls[i];
          if (!url) {
            onItemProgress({ failed: 1, label: ch.name });
            continue;
          }
          validChunk.push({
            ch,
            input: {
              name: ch.name,
              streamSource: url,
              categoryId: targetCatId,
              icon: ch.stream_icon || undefined
            }
          });
        }

        if (validChunk.length === 0) continue;

        if (useSqlTurbo) {
          const turboRes = await turboImportLiveToCorex(
            token,
            targetCatId,
            validChunk.map(v => ({
              name: v.input.name,
              streamSource: v.input.streamSource,
              icon: v.input.icon
            })),
            settings
          );
          if (turboRes.ok) {
            const addedCount = turboRes.inserted || validChunk.length;
            onItemProgress({ uploaded: addedCount, count: validChunk.length, label: validChunk[validChunk.length - 1].ch.name });
            pushLog('success', `⚡ SQL TURBO: +${addedCount} live channels -> Cat #${targetCatId} in 1 batch!`);
            continue;
          } else {
            const failRes = turboRes as { ok: false; fallbackToApi: boolean; error: string };
            if (failRes.fallbackToApi) {
              useSqlTurbo = false;
              pushLog('info', `SQL Turbo fallback (${failRes.error}) — switching to API Parallel (${conc}x)...`);
            } else {
              onItemProgress({ failed: validChunk.length, count: validChunk.length, label: validChunk[0].ch.name });
              pushLog('error', `Turbo live chunk failed: ${failRes.error}`);
              continue;
            }
          }
        }

        try {
          const results = await uploadLiveChunkToCorex(
            token,
            validChunk.map(v => v.input),
            settings
          );
          let chunkAdded = 0;
          let chunkSkipped = 0;
          let chunkFailed = 0;
          for (let i = 0; i < results.length; i++) {
            const ch = validChunk[i].ch;
            const result = results[i];
            logImportantWarnings(ch.name, result.warnings);
            if (result.outcome === 'created') chunkAdded++;
            else if (result.outcome === 'duplicate') chunkSkipped++;
            else {
              chunkFailed++;
              pushLog('error', `Failed (${ch.name}): ${result.message}`);
            }
          }
          onItemProgress({
            uploaded: chunkAdded,
            skipped: chunkSkipped,
            failed: chunkFailed,
            count: validChunk.length,
            label: validChunk[validChunk.length - 1].ch.name
          });
        } catch (err: any) {
          if (err?.message === 'SESSION_EXPIRED') throw err;
          onItemProgress({ failed: validChunk.length, count: validChunk.length, label: validChunk[0].ch.name });
          pushLog('error', `Live chunk error: ${err?.message || 'batch failed'}`);
        }
      }
    }

    // 3. Web Series & Episodes — DOUBLE-BUFFERED PIPELINE (18x Server Episode Prefetch + SQL TURBO Bulk Insert!)
    if (seriesPlans && seriesPlans.length > 0) {
      let verifiedFirstSeries = false;
      const SERIES_BATCH_SIZE = useSqlTurbo ? 25 : 8;
      const EPISODE_CHUNK_SIZE = 48;

      // Split into batches
      const batches: typeof seriesPlans[] = [];
      for (let i = 0; i < seriesPlans.length; i += SERIES_BATCH_SIZE) {
        batches.push(seriesPlans.slice(i, i + SERIES_BATCH_SIZE));
      }

      // Kick off prefetch of batch #0 immediately
      let currentFetchPromise: ReturnType<typeof fetchEpisodesForSeriesBatch> | null =
        batches.length > 0
          ? fetchEpisodesForSeriesBatch(token, batches[0].map(p => p.sourceSeries))
          : null;

      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        if (stopRef.current) break;
        await waitIfPaused();
        if (stopRef.current) break;

        const batchPlans = batches[bIdx];
        const fetchedMap = currentFetchPromise ? await currentFetchPromise : new Map();

        // PIPELINE MAGIC: Start fetching batch (bIdx + 1) from source server RIGHT NOW while Corex writes batch bIdx!
        if (bIdx + 1 < batches.length && !stopRef.current) {
          currentFetchPromise = fetchEpisodesForSeriesBatch(token, batches[bIdx + 1].map(p => p.sourceSeries));
        } else {
          currentFetchPromise = null;
        }

        // ---- PATH A: SQL TURBO BULK ENGINE (25 series + ~600 episodes in ~1.5 seconds!) ----
        if (useSqlTurbo) {
          const turboPayload: {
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
          }[] = [];

          let batchPreSkipped = 0;
          let batchFetchFailed = 0;

          for (let i = 0; i < batchPlans.length; i++) {
            const plan = batchPlans[i];
            const s = plan.sourceSeries;
            const key = String(s.series_id);
            const fetched = fetchedMap.get(key);

            if (fetched?.error && plan.existingCorexSeriesId) {
              batchFetchFailed++;
              pushLog('error', `${s.name}: source episode fetch failed (${fetched.error})`);
              continue;
            }

            const rawEps = fetched?.episodes || [];
            const pendingEps = rawEps.filter(ep => {
              const epKey = `${ep.seasonNum}:${ep.episodeNum}`;
              return !(settings.skipDuplicates && plan.existingEpisodeKeys?.has(epKey));
            });

            // Existing series with 0 new episodes -> skip instantly!
            if (plan.existingCorexSeriesId && pendingEps.length === 0) {
              batchPreSkipped++;
              continue;
            }

            turboPayload.push({
              clientKey: `${bIdx}_${i}_${key}`,
              existingCorexSeriesId: plan.existingCorexSeriesId,
              title: s.name,
              cover: s.cover || undefined,
              plot: s.plot && s.plot !== 'M3U_SYNTHETIC_GROUP' ? s.plot : undefined,
              cast: s.cast || undefined,
              director: s.director || undefined,
              genre: s.genre || undefined,
              rating: s.rating || undefined,
              releaseDate: s.releaseDate || undefined,
              backdropPath: Array.isArray(s.backdrop_path) ? s.backdrop_path : undefined,
              youtubeTrailer: s.youtube_trailer || undefined,
              episodeRunTime: Number(s.episode_run_time) > 0 ? Number(s.episode_run_time) : undefined,
              episodes: pendingEps.map(ep => ({
                seasonNum: ep.seasonNum,
                episodeNum: ep.episodeNum,
                streamSource: ep.url,
                displayName: ep.title,
                container: ep.ext,
                image: ep.image,
                plot: ep.plot,
                rating: ep.rating,
                releaseDate: ep.releaseDate
              }))
            });
          }

          if (turboPayload.length === 0) {
            onItemProgress({
              skipped: batchPreSkipped,
              failed: batchFetchFailed,
              count: batchPlans.length,
              label: batchPlans[batchPlans.length - 1].sourceSeries.name
            });
            continue;
          }

          const turboRes = await turboImportSeriesBatchToCorex(token, targetCatId, turboPayload, settings);
          if (turboRes.ok) {
            const addedSeries = turboRes.seriesCreated + turboRes.seriesResults.filter(r => !r.created && r.episodesAdded > 0).length;
            const addedEps = turboRes.episodesInserted;
            const lastTitle = turboPayload[turboPayload.length - 1].title;
            onItemProgress({
              uploaded: addedSeries,
              episodes: addedEps,
              skipped: batchPreSkipped,
              failed: batchFetchFailed,
              count: batchPlans.length,
              label: `${lastTitle} (batch +${addedSeries} series)`
            });
            pushLog(
              'success',
              `⚡ SQL TURBO Batch ${bIdx + 1}/${batches.length} -> Cat #${targetCatId}: +${addedSeries} series, +${addedEps} ep(s)${batchPreSkipped > 0 ? `, ${batchPreSkipped} up-to-date` : ''}!`
            );
            continue;
          } else {
            const failRes = turboRes as { ok: false; fallbackToApi: boolean; error: string };
            if (failRes.fallbackToApi) {
              useSqlTurbo = false;
              pushLog('info', `SQL Turbo fallback (${failRes.error}) — continuing seamlessly with API Parallel (${conc}x)...`);
              // Fall through to Path B below for this exact batch so ZERO items are dropped!
            } else {
              onItemProgress({
                failed: turboPayload.length + batchFetchFailed,
                skipped: batchPreSkipped,
                count: batchPlans.length,
                label: turboPayload[0].title
              });
              pushLog('error', `Turbo series batch error: ${failRes.error}`);
              continue;
            }
          }
        }

        // ---- PATH B: PARALLEL OFFICIAL API FALLBACK (Batch Series + Cross-Series Episode Chunking!) ----
        const toCreateIndices: number[] = [];
        for (let i = 0; i < batchPlans.length; i++) {
          if (!batchPlans[i].existingCorexSeriesId) {
            toCreateIndices.push(i);
          }
        }

        const resolvedSeriesIds: (number | undefined)[] = batchPlans.map(p => p.existingCorexSeriesId);
        const createdNowFlags: boolean[] = batchPlans.map(() => false);
        const failedSeriesFlags: boolean[] = batchPlans.map(() => false);

        if (toCreateIndices.length > 0) {
          try {
            const createResults = await uploadSeriesChunkToCorex(
              token,
              toCreateIndices.map(idx => {
                const s = batchPlans[idx].sourceSeries;
                return {
                  title: s.name,
                  categoryId: targetCatId,
                  cover: s.cover || undefined,
                  plot: s.plot && s.plot !== 'M3U_SYNTHETIC_GROUP' ? s.plot : undefined,
                  cast: s.cast || undefined,
                  director: s.director || undefined,
                  genre: s.genre || undefined,
                  rating: s.rating || undefined,
                  releaseDate: s.releaseDate || undefined
                };
              }),
              settings,
              !verifiedFirstSeries
            );

            for (let k = 0; k < toCreateIndices.length; k++) {
              const idx = toCreateIndices[k];
              const s = batchPlans[idx].sourceSeries;
              const createRes = createResults[k];
              logImportantWarnings(s.name, createRes.warnings);

              if (createRes.outcome === 'created' && createRes.id) {
                resolvedSeriesIds[idx] = createRes.id;
                createdNowFlags[idx] = true;
                verifiedFirstSeries = true;
              } else if (createRes.outcome === 'duplicate' && createRes.id && createRes.inTargetCategory !== false) {
                resolvedSeriesIds[idx] = createRes.id;
              } else {
                failedSeriesFlags[idx] = true;
                onItemProgress({ failed: 1, label: s.name });
                pushLog('error', `Series failed (${s.name}): ${createRes.message || 'Could not place in target category'}`);
              }
            }
          } catch (err: any) {
            if (err?.message === 'SESSION_EXPIRED') throw err;
            for (const idx of toCreateIndices) {
              failedSeriesFlags[idx] = true;
              onItemProgress({ failed: 1, label: batchPlans[idx].sourceSeries.name });
            }
            pushLog('error', `Series batch creation error: ${err?.message || 'batch failed'}`);
          }
        }

        // Upload episodes across the batch in parallel chunks of 48
        for (let idx = 0; idx < batchPlans.length; idx++) {
          if (stopRef.current) break;
          await waitIfPaused();
          if (stopRef.current) break;
          if (failedSeriesFlags[idx]) continue;

          const corexSeriesId = resolvedSeriesIds[idx];
          if (!corexSeriesId) continue;

          const plan = batchPlans[idx];
          const s = plan.sourceSeries;
          const seriesCreatedNow = createdNowFlags[idx];
          const fetched = fetchedMap.get(String(s.series_id));
          const sourceEpisodes = fetched?.episodes || [];

          if (fetched?.error) {
            if (seriesCreatedNow) {
              onItemProgress({ uploaded: 1, episodes: 0, label: s.name });
              pushLog('error', `${s.name} created (#${corexSeriesId}), episode fetch failed: ${fetched.error}`);
            } else {
              onItemProgress({ failed: 1, label: s.name });
              pushLog('error', `${s.name}: source episode fetch failed (${fetched.error})`);
            }
            continue;
          }

          let epsUploaded = 0;
          let epsSkipped = 0;
          let epsFailed = 0;

          const pendingEpisodes = sourceEpisodes.filter(ep => {
            const epKey = `${ep.seasonNum}:${ep.episodeNum}`;
            if (settings.skipDuplicates && plan.existingEpisodeKeys?.has(epKey)) {
              epsSkipped++;
              return false;
            }
            return true;
          });

          try {
            if (pendingEpisodes.length > 0) {
              let startIdx = 0;
              if (seriesCreatedNow && pendingEpisodes.length > 1) {
                const firstEp = pendingEpisodes[0];
                const firstRes = await uploadEpisodeToCorex(token, {
                  seriesId: corexSeriesId,
                  seasonNum: firstEp.seasonNum,
                  episodeNum: firstEp.episodeNum,
                  streamSource: firstEp.url,
                  displayName: firstEp.title,
                  container: firstEp.ext,
                  image: firstEp.image,
                  plot: firstEp.plot,
                  settings
                });
                logImportantWarnings(`${s.name} S${firstEp.seasonNum}E${firstEp.episodeNum}`, firstRes.warnings);
                if (firstRes.outcome === 'created') epsUploaded++;
                else if (firstRes.outcome === 'duplicate') epsSkipped++;
                else epsFailed++;
                startIdx = 1;
              }

              for (let epOffset = startIdx; epOffset < pendingEpisodes.length; epOffset += EPISODE_CHUNK_SIZE) {
                if (stopRef.current) break;
                await waitIfPaused();
                if (stopRef.current) break;

                const epSlice = pendingEpisodes.slice(epOffset, epOffset + EPISODE_CHUNK_SIZE);
                const chunkResults = await uploadEpisodesChunkToCorex(
                  token,
                  epSlice.map(ep => ({
                    seriesId: corexSeriesId,
                    seasonNum: ep.seasonNum,
                    episodeNum: ep.episodeNum,
                    streamSource: ep.url,
                    displayName: ep.title,
                    container: ep.ext,
                    image: ep.image,
                    plot: ep.plot
                  })),
                  settings
                );

                for (let j = 0; j < chunkResults.length; j++) {
                  const epRes = chunkResults[j];
                  if (epRes.outcome === 'created') epsUploaded++;
                  else if (epRes.outcome === 'duplicate') epsSkipped++;
                  else epsFailed++;
                }
              }
            }

            if (seriesCreatedNow || epsUploaded > 0) {
              onItemProgress({ uploaded: 1, episodes: epsUploaded, label: s.name });
              pushLog('success', `${s.name} (#${corexSeriesId}): +${epsUploaded} ep(s)${epsSkipped > 0 ? `, ${epsSkipped} existed` : ''}.`);
            } else if (epsFailed > 0) {
              onItemProgress({ failed: 1, label: s.name });
              pushLog('error', `${s.name}: 0 episodes added, ${epsFailed} failed.`);
            } else {
              onItemProgress({ skipped: 1, label: s.name });
            }
          } catch (err: any) {
            if (err?.message === 'SESSION_EXPIRED') throw err;
            onItemProgress({ failed: 1, label: s.name });
            pushLog('error', `Series error (${s.name}): ${err?.message || 'failed'}`);
          }
        }
      }
    }
  };

  // MODE A: Execute Single / Bulk Category Import
  const handleStartDirectImport = async () => {
    if (!sessionToken || selectedSourceCatIds.length === 0 || !targetCorexCatId) return;

    const targetCat = activeCorexCategories.find(c => c.id === Number(targetCorexCatId));
    if (!targetCat) return;

    // Remember this custom link for this login ID if importing a single source category
    if (selectedSourceCatIds.length === 1) {
      const sc = activeSourceCategories.find(c => String(c.category_id) === selectedSourceCatIds[0]);
      if (sc) {
        await persistCategoryLinks([
          {
            sourceCatId: String(sc.category_id),
            sourceCatName: sc.category_name,
            corexCatId: targetCat.id,
            corexCatName: targetCat.category_name
          }
        ]);
      }
    }

    stopRef.current = false;
    pauseRef.current = false;
    setIsPaused(false);
    setIsRunning(true);
    scrollToTop();

    const catSet = new Set(selectedSourceCatIds.map(String));
    const selectedMovies = mediaType === 'movie' ? movies.filter(m => catSet.has(String(m.category_id))) : [];
    const selectedSeries = mediaType === 'series' ? seriesList.filter(s => catSet.has(String(s.category_id))) : [];
    const selectedLive = mediaType === 'live' ? liveStreams.filter(l => catSet.has(String(l.category_id))) : [];

    const totalItems = mediaType === 'movie' ? selectedMovies.length : mediaType === 'series' ? selectedSeries.length : selectedLive.length;
    setProgress({ current: 0, total: totalItems, uploaded: 0, episodes: 0, skipped: 0, failed: 0, currentLabel: 'Preparing...' });
    setLiveActivity({
      phase: 'syncing',
      catIndex: 1,
      catTotal: 1,
      activePairLabel: `${selectedSourceCatIds.length} Source Cat(s) → ${targetCat.category_name} (#${targetCat.id})`,
      detailLine: `Checking existing ${mediaType} items on Corex #${targetCat.id}...`
    });
    pushLog(
      'info',
      `Starting ${mediaType.toUpperCase()} import: ${totalItems} item(s) -> "${targetCat.category_name}" (#${targetCat.id}) [Direct=${settings.directSource ? 'ON' : 'OFF'}, Redirect=${settings.redirectStream ? 'ON' : 'OFF'}, Hide=${settings.hideSource ? 'ON' : 'OFF'}]`
    );

    try {
      let moviesToUpload = selectedMovies;
      let liveToUpload = selectedLive;
      let seriesPlans = selectedSeries.map(s => ({ sourceSeries: s } as {
        sourceSeries: XtreamSeries;
        existingCorexSeriesId?: number;
        existingEpisodeKeys?: Set<string>;
      }));

      // Fast pre-check against Corex target category if Skip Duplicates is ON
      const existingMode = settings.existingSeriesMode || 'skip';
      const useTurboCompare = settings.engineMode === 'sql_turbo' && Boolean(turboStatus?.supported);
      if (settings.skipDuplicates) {
        setProgress(p => ({ ...p, currentLabel: 'Checking existing items on Corex...' }));
        const turboData = useTurboCompare
          ? await runCorexTurboCompare(sessionToken, mediaType, [targetCat.id], mediaType === 'series' && existingMode !== 'skip').catch(() => null)
          : null;

        if (mediaType === 'movie') {
          const existingNames = new Set<string>();
          const existingNoYear = new Set<string>();
          if (turboData?.byCategory[targetCat.id]) {
            for (const e of turboData.byCategory[targetCat.id].items) {
              const n1 = normalizeMediaTitle(e.name);
              const n2 = normalizeTitleWithoutYear(e.name);
              if (n1) existingNames.add(n1);
              if (n2) existingNoYear.add(n2);
            }
          } else {
            const existing = await fetchCorexMoviesInCategory(sessionToken, targetCat.id);
            for (const e of existing) {
              const n1 = normalizeMediaTitle(e.stream_display_name);
              const n2 = normalizeTitleWithoutYear(e.stream_display_name);
              if (n1) existingNames.add(n1);
              if (n2) existingNoYear.add(n2);
            }
          }
          const filtered: XtreamStream[] = [];
          let preSkipped = 0;
          for (const m of selectedMovies) {
            const n1 = normalizeMediaTitle(m.name);
            const n2 = normalizeTitleWithoutYear(m.name);
            if ((n1 && existingNames.has(n1)) || (n2 && existingNoYear.has(n2))) {
              preSkipped++;
            } else {
              filtered.push(m);
            }
          }
          moviesToUpload = filtered;
          if (preSkipped > 0) {
            setProgress(p => ({ ...p, current: preSkipped, skipped: preSkipped }));
            pushLog('skip', `Pre-check skipped ${preSkipped} movie(s) already present in Corex #${targetCat.id}.`);
          }
        } else if (mediaType === 'series') {
          const byExact = new Map<string, { id: number; title: string }>();
          const byNoYear = new Map<string, { id: number; title: string }>();
          const episodesBySeriesId = new Map<number, Set<string>>();
          const episodesByTitle = new Map<string, Set<string>>();

          if (turboData?.byCategory[targetCat.id]) {
            const catData = turboData.byCategory[targetCat.id];
            for (const es of catData.items) {
              const k1 = normalizeMediaTitle(es.name);
              const k2 = normalizeTitleWithoutYear(es.name);
              if (k1) byExact.set(k1, { id: es.id, title: es.name });
              if (k2) byNoYear.set(k2, { id: es.id, title: es.name });
            }
            if (catData.episodesBySeriesId) {
              for (const [sidStr, epKeys] of Object.entries(catData.episodesBySeriesId)) {
                episodesBySeriesId.set(Number(sidStr), new Set(Array.isArray(epKeys) ? (epKeys as string[]) : []));
              }
            }
          } else {
            const fetched = await fetchCorexSeriesInCategory(sessionToken, targetCat.id);
            for (const es of fetched.series) {
              const k1 = normalizeMediaTitle(es.title);
              const k2 = normalizeTitleWithoutYear(es.title);
              if (k1) byExact.set(k1, { id: es.id, title: es.title });
              if (k2) byNoYear.set(k2, { id: es.id, title: es.title });
            }
            for (const [k, v] of fetched.episodesBySeriesId.entries()) episodesBySeriesId.set(k, v);
            for (const [k, v] of fetched.episodesByTitle.entries()) episodesByTitle.set(k, v);
          }

          const activePlans: typeof seriesPlans = [];
          let instantSkipped = 0;

          for (const s of selectedSeries) {
            const k1 = normalizeMediaTitle(s.name);
            const k2 = normalizeTitleWithoutYear(s.name);
            const match = (k1 && byExact.get(k1)) || (k2 && byNoYear.get(k2));
            if (match) {
              if (!shouldCheckExistingSeries(s, existingMode)) {
                instantSkipped++;
                continue;
              }
              activePlans.push({
                sourceSeries: s,
                existingCorexSeriesId: match.id,
                existingEpisodeKeys:
                  episodesBySeriesId.get(match.id) || episodesByTitle.get(normalizeTitleWithoutYear(match.title))
              });
            } else {
              activePlans.push({ sourceSeries: s });
            }
          }

          seriesPlans = activePlans;
          if (instantSkipped > 0) {
            setProgress(p => ({ ...p, current: instantSkipped, skipped: instantSkipped }));
            pushLog(
              'skip',
              `⚡ Instant-skipped ${instantSkipped} series already on Corex #${targetCat.id} (0ms — no pointless re-checks!).`
            );
          }
        } else {
          const existingNames = new Set<string>();
          if (turboData?.byCategory[targetCat.id]) {
            for (const e of turboData.byCategory[targetCat.id].items) {
              existingNames.add(normalizeMediaTitle(e.name));
            }
          } else {
            const existing = await fetchCorexLiveInCategory(sessionToken, targetCat.id);
            for (const e of existing) existingNames.add(normalizeMediaTitle(e.stream_display_name));
          }
          const filtered: XtreamStream[] = [];
          let preSkipped = 0;
          for (const ch of selectedLive) {
            if (existingNames.has(normalizeMediaTitle(ch.name))) {
              preSkipped++;
            } else {
              filtered.push(ch);
            }
          }
          liveToUpload = filtered;
          if (preSkipped > 0) {
            setProgress(p => ({ ...p, current: preSkipped, skipped: preSkipped }));
            pushLog('skip', `Pre-check skipped ${preSkipped} live channel(s) already on Corex.`);
          }
        }
      }

      let directUploaded = 0;
      await uploadItemsToTargetCategory({
        token: sessionToken,
        targetCatId: targetCat.id,
        targetCatName: targetCat.category_name,
        movieItems: mediaType === 'movie' ? moviesToUpload : undefined,
        liveItems: mediaType === 'live' ? liveToUpload : undefined,
        seriesPlans: mediaType === 'series' ? seriesPlans : undefined,
        onItemProgress: delta => {
          directUploaded += delta.uploaded || 0;
          const step = delta.count ?? 1;
          setProgress(prev => ({
            ...prev,
            current: Math.min(prev.total, prev.current + step),
            uploaded: prev.uploaded + (delta.uploaded || 0),
            episodes: prev.episodes + (delta.episodes || 0),
            skipped: prev.skipped + (delta.skipped || 0),
            failed: prev.failed + (delta.failed || 0),
            currentLabel: delta.label
          }));
          setLiveActivity(prev => ({
            ...prev,
            detailLine: delta.uploaded
              ? `+ Added: ${delta.label}${delta.episodes ? ` (+${delta.episodes} eps)` : ''}`
              : delta.skipped
                ? `✓ Up to date: ${delta.label}`
                : `⚠ Error on: ${delta.label}`
          }));
        }
      });

      const verifiedCount = await verifyCorexCategoryCount(sessionToken, mediaType, targetCat.id);
      if (verifiedCount !== null) {
        setCorexCategories(prev => prev.map(c => (c.id === targetCat.id ? { ...c, count: verifiedCount } : c)));
      }

      if (!stopRef.current) {
        await reloadCorexCache(sessionToken).catch(() => {});
        if (directUploaded > 0 && verifiedCount === 0) {
          setLiveActivity(prev => ({
            ...prev,
            phase: 'done',
            detailLine: `Warning: Corex reports 0 items in #${targetCat.id} after upload — check terminal log.`
          }));
          pushLog('error', `Verification warning: Corex still reports 0 items in "${targetCat.category_name}" (#${targetCat.id}) after uploading ${directUploaded} item(s).`);
        } else {
          const verifiedText = verifiedCount !== null ? ` Corex #${targetCat.id} confirmed: ${verifiedCount} item(s).` : '';
          setLiveActivity(prev => ({
            ...prev,
            phase: 'done',
            detailLine: `Import complete!${verifiedText} Cache reload triggered.`
          }));
          pushLog('success', `Import finished & Corex cache rebuild requested!${verifiedText}`);
        }
        addLog(`COREX_IMPORT_DONE: ${targetCat.category_name}`);
      } else {
        setLiveActivity(prev => ({ ...prev, phase: 'done', detailLine: 'Import stopped by user.' }));
        pushLog('info', 'Import stopped by user.');
      }
    } catch (err: any) {
      if (err?.message === 'SESSION_EXPIRED') {
        onSessionTokenChange(null);
        setAuthError('Session expired during upload. Please unlock again.');
      } else {
        pushLog('error', `Import aborted: ${err?.message || 'unexpected error'}`);
      }
    } finally {
      setIsRunning(false);
      setIsPaused(false);
    }
  };

  // MODE B: Mapping Row Helpers
  const addMappingRow = (sourceCatId = '', corexCatId: number | '' = '') => {
    setMappingRows(prev => [
      ...prev,
      {
        rowId: `row_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sourceCatId,
        corexCatId,
        linkSource: corexCatId ? 'manual' : 'none',
        status: 'idle',
        sourceCount: sourceCatId ? (sourceCountsByCat[sourceCatId] || 0) : 0,
        corexCount: 0,
        missingCount: 0,
        uploadedCount: 0,
        episodesUploadedCount: 0,
        skippedCount: 0,
        failedCount: 0
      }
    ]);
  };

  const updateMappingRow = (rowId: string, patch: Partial<SyncMappingRow>) => {
    setMappingRows(prev => prev.map(r => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const removeMappingRow = (rowId: string) => {
    setMappingRows(prev => prev.filter(r => r.rowId !== rowId));
  };

  // Build smart review rows for a list of source categories (classifying Saved Links vs Fuzzy Suggested vs Unlinked)
  const buildSmartRowsForSourceCategories = (sourcePool: XtreamCategory[]): SyncMappingRow[] => {
    return sourcePool.map((sc, idx) => {
      const sid = String(sc.category_id);
      const savedEntry = savedLinksBySourceId.get(sid);
      if (savedEntry) {
        return {
          rowId: `row_${sid}_${Date.now()}_${idx}`,
          sourceCatId: sid,
          corexCatId: savedEntry.corexCat.id,
          linkSource: 'saved',
          matchScore: 100,
          status: 'idle',
          sourceCount: sourceCountsByCat[sid] || 0,
          corexCount: savedEntry.corexCat.count || 0,
          missingCount: 0,
          uploadedCount: 0,
          episodesUploadedCount: 0,
          skippedCount: 0,
          failedCount: 0
        };
      }

      const bestMatch = findBestCorexCategoryMatches(sc.category_name, activeCorexCategories, 68)[0];
      if (bestMatch) {
        return {
          rowId: `row_${sid}_${Date.now()}_${idx}`,
          sourceCatId: sid,
          // Auto-link 100% exact matches immediately, keep 68-99% fuzzy matches as one-tap "SUGGESTED" so user confirms renamed cats!
          corexCatId: bestMatch.score === 100 ? bestMatch.category.id : '',
          linkSource: bestMatch.score === 100 ? 'manual' : 'suggested',
          matchScore: bestMatch.score,
          suggestedCorexCatId: bestMatch.category.id,
          suggestedCorexName: bestMatch.category.category_name,
          status: 'idle',
          sourceCount: sourceCountsByCat[sid] || 0,
          corexCount: bestMatch.category.count || 0,
          missingCount: 0,
          uploadedCount: 0,
          episodesUploadedCount: 0,
          skippedCount: 0,
          failedCount: 0
        };
      }

      return {
        rowId: `row_${sid}_${Date.now()}_${idx}`,
        sourceCatId: sid,
        corexCatId: '',
        linkSource: 'none',
        status: 'idle',
        sourceCount: sourceCountsByCat[sid] || 0,
        corexCount: 0,
        missingCount: 0,
        uploadedCount: 0,
        episodesUploadedCount: 0,
        skippedCount: 0,
        failedCount: 0
      };
    });
  };

  // Open Smart Link Wizard with all selected categories (e.g. 32 categories!)
  const openSmartWizardWithSelected = () => {
    const sourcePool =
      selectedSourceCatIds.length > 0
        ? activeSourceCategories.filter(c => selectedSourceCatIds.includes(String(c.category_id)))
        : activeSavedLinksList.length > 0
          ? activeSavedLinksList.map(x => x.sourceCat)
          : activeSourceCategories.slice(0, 12);

    const rows = buildSmartRowsForSourceCategories(sourcePool);
    setMappingRows(rows);
    setWizardFilter('all');
    setWorkflowMode('sync');
    scrollToTop();
  };

  // Load ALL saved category links for this login ID and optionally compare or compare+sync immediately!
  const handleLoadSavedLinksAndCheck = async (mode: 'review' | 'compare' | 'compare_and_sync') => {
    if (activeSavedLinksList.length === 0) return;
    const rows = buildSmartRowsForSourceCategories(activeSavedLinksList.map(x => x.sourceCat));
    setMappingRows(rows);
    setWizardFilter('all');
    setWorkflowMode('sync');
    scrollToTop();
    if (mode === 'compare') {
      await handleCompareMappings(rows);
    } else if (mode === 'compare_and_sync') {
      const compared = await handleCompareMappings(rows);
      if (compared && compared.some(r => r.status === 'compared')) {
        await handleRunSmartSync(compared);
      }
    }
  };

  // Approve & permanently save ALL fuzzy suggested matches in 1 tap
  const handleApproveAllSuggested = async () => {
    const toSave: { sourceCatId: string; sourceCatName: string; corexCatId: number; corexCatName: string }[] = [];
    setMappingRows(prev =>
      prev.map(r => {
        if (!r.corexCatId && r.suggestedCorexCatId && r.suggestedCorexName) {
          const sc = activeSourceCategories.find(c => String(c.category_id) === r.sourceCatId);
          toSave.push({
            sourceCatId: r.sourceCatId,
            sourceCatName: sc?.category_name || `#${r.sourceCatId}`,
            corexCatId: r.suggestedCorexCatId,
            corexCatName: r.suggestedCorexName
          });
          return {
            ...r,
            corexCatId: r.suggestedCorexCatId,
            linkSource: 'saved',
            status: 'idle'
          };
        }
        return r;
      })
    );
    if (toSave.length > 0) {
      await persistCategoryLinks(toSave);
      pushLog('success', `Confirmed & saved ${toSave.length} suggested category link(s) for this login ID.`);
    }
  };

  // Link a specific wizard row to a Corex category & save permanently
  const handleLinkRowToCorex = async (row: SyncMappingRow, corexCat: CorexCategory) => {
    const sc = activeSourceCategories.find(c => String(c.category_id) === row.sourceCatId);
    updateMappingRow(row.rowId, {
      corexCatId: corexCat.id,
      linkSource: 'saved',
      corexCount: corexCat.count || 0,
      status: 'idle',
      missingCount: 0
    });
    if (row.sourceCatId) {
      await persistCategoryLinks([
        {
          sourceCatId: row.sourceCatId,
          sourceCatName: sc?.category_name || `#${row.sourceCatId}`,
          corexCatId: corexCat.id,
          corexCatName: corexCat.category_name
        }
      ]);
      pushLog('success', `Saved link: "${sc?.category_name || row.sourceCatId}" → "${corexCat.category_name}" (#${corexCat.id}).`);
    }
    setPickerRowId(null);
    setPickerSearch('');
  };

  // Auto-add currently selected source categories OR auto-match by name
  const handleAutoMatchSelectedCategories = () => {
    const sourcePool =
      selectedSourceCatIds.length > 0
        ? activeSourceCategories.filter(c => selectedSourceCatIds.includes(String(c.category_id)))
        : activeSavedLinksList.length > 0
          ? activeSavedLinksList.map(x => x.sourceCat)
          : activeSourceCategories.slice(0, 6);

    const existingSources = new Set(mappingRows.map(r => r.sourceCatId));
    const filteredPool = sourcePool.filter(sc => !existingSources.has(String(sc.category_id)));
    const newRows = buildSmartRowsForSourceCategories(filteredPool);

    if (newRows.length > 0) {
      setMappingRows(prev => [...prev, ...newRows]);
    } else if (mappingRows.length === 0) {
      addMappingRow();
    }
  };

  // MODE B Step 1: Compare all mapped pairs against Corex Server (4 categories in parallel!)
  const handleCompareMappings = async (overrideRows?: SyncMappingRow[]): Promise<SyncMappingRow[]> => {
    if (!sessionToken) return [];
    const rowsToUse = overrideRows || mappingRows;
    const validRows = rowsToUse.filter(r => r.sourceCatId && r.corexCatId);
    if (validRows.length === 0) {
      setMetaError('Link at least one Source Category to a Corex Category first.');
      return [];
    }

    // Auto-save any newly matched links before comparing so next login remembers them!
    const toPersist = validRows
      .filter(r => !savedLinksBySourceId.has(r.sourceCatId))
      .map(r => {
        const sc = activeSourceCategories.find(c => String(c.category_id) === r.sourceCatId);
        const cc = activeCorexCategories.find(c => c.id === Number(r.corexCatId));
        return {
          sourceCatId: r.sourceCatId,
          sourceCatName: sc?.category_name || `#${r.sourceCatId}`,
          corexCatId: Number(r.corexCatId),
          corexCatName: cc?.category_name || `#${r.corexCatId}`
        };
      });
    if (toPersist.length > 0) {
      void persistCategoryLinks(toPersist);
    }

    const existingMode = settings.existingSeriesMode || 'skip';
    const useTurboCompare = settings.engineMode === 'sql_turbo' && Boolean(turboStatus?.supported);

    setMetaError(null);
    setIsComparing(true);
    scrollToTop();
    setProgress({ current: 0, total: validRows.length, uploaded: 0, episodes: 0, skipped: 0, failed: 0, currentLabel: 'Comparing categories...' });
    setLiveActivity({
      phase: 'comparing',
      catIndex: 0,
      catTotal: validRows.length,
      activePairLabel: `Scanning ${validRows.length} linked category pair(s)...`,
      detailLine: useTurboCompare
        ? '⚡ Running 1-query SQL Turbo compare across all categories...'
        : 'Fetching Corex server catalog in parallel to detect missing content...'
    });
    pushLog(
      'info',
      `Comparing ${validRows.length} linked category pair(s) via ${useTurboCompare ? 'SQL TURBO (1-query)' : 'API Parallel'}...`
    );

    let checkedCount = 0;
    let totalMissingFound = 0;
    let totalExistingFound = 0;
    let totalExistingToCheck = 0;
    let sessionExpired = false;
    const comparedByRowId = new Map<string, SyncMappingRow>();

    // FAST PATH: 1-Query SQL Turbo Compare across ALL categories in < 0.5 seconds!
    let turboCompareMap: Record<
      number,
      { items: { id: number; name: string; lastModified?: string }[]; episodesBySeriesId?: Record<number, string[]> }
    > | null = null;

    if (useTurboCompare) {
      try {
        const uniqueCorexIds: number[] = Array.from(
          new Set<number>(validRows.map(r => Number(r.corexCatId)).filter(id => id > 0))
        );
        const turboRes = await runCorexTurboCompare(
          sessionToken,
          mediaType,
          uniqueCorexIds,
          mediaType === 'series' && existingMode !== 'skip'
        );
        if (turboRes?.byCategory) {
          turboCompareMap = turboRes.byCategory;
          pushLog('success', `⚡ SQL TURBO scanned all ${validRows.length} Corex categories in 1 query!`);
        }
      } catch (err: any) {
        if (err?.message === 'SESSION_EXPIRED') {
          onSessionTokenChange(null);
          setAuthError('Session expired. Please unlock again.');
          setIsComparing(false);
          return [];
        }
        turboCompareMap = null;
      }
    }

    // Worker pool (instant in-memory when turboCompareMap loaded, else 4x parallel API)
    const COMPARE_CONCURRENCY = turboCompareMap ? 8 : 4;
    let cursor = 0;

    const compareWorker = async () => {
      while (!sessionExpired) {
        const idx = cursor++;
        if (idx >= validRows.length) break;
        const row = validRows[idx];
        const corexId = Number(row.corexCatId);
        const srcCat = activeSourceCategories.find(c => String(c.category_id) === row.sourceCatId);
        const corexCat = activeCorexCategories.find(c => c.id === corexId);
        const pairLabel = `${srcCat?.category_name || `#${row.sourceCatId}`} → ${corexCat?.category_name || `#${corexId}`} (#${corexId})`;

        if (!turboCompareMap) {
          updateMappingRow(row.rowId, { status: 'comparing', linkSource: 'saved', errorMsg: undefined });
        }

        try {
          if (mediaType === 'movie') {
            const srcMovies = movies.filter(m => String(m.category_id) === String(row.sourceCatId));
            const turboCat = turboCompareMap?.[corexId];
            const existingExact = new Set<string>();
            const existingNoYear = new Set<string>();
            let corexCount = 0;

            if (turboCat) {
              corexCount = turboCat.items.length;
              for (const m of turboCat.items) {
                const k1 = normalizeMediaTitle(m.name);
                const k2 = normalizeTitleWithoutYear(m.name);
                if (k1) existingExact.add(k1);
                if (k2) existingNoYear.add(k2);
              }
            } else {
              const corexMovies = await fetchCorexMoviesInCategory(sessionToken, corexId);
              corexCount = corexMovies.length;
              for (const m of corexMovies) {
                const k1 = normalizeMediaTitle(m.stream_display_name);
                const k2 = normalizeTitleWithoutYear(m.stream_display_name);
                if (k1) existingExact.add(k1);
                if (k2) existingNoYear.add(k2);
              }
            }

            const missing = srcMovies.filter(m => {
              const k1 = normalizeMediaTitle(m.name);
              const k2 = normalizeTitleWithoutYear(m.name);
              return !(k1 && existingExact.has(k1)) && !(k2 && existingNoYear.has(k2));
            });

            const patch: Partial<SyncMappingRow> = {
              status: 'compared',
              linkSource: 'saved',
              sourceCount: srcMovies.length,
              corexCount,
              missingCount: missing.length,
              missingMovies: missing,
              uploadedCount: 0,
              skippedCount: srcMovies.length - missing.length,
              failedCount: 0
            };
            comparedByRowId.set(row.rowId, { ...row, ...patch });
            updateMappingRow(row.rowId, patch);

            checkedCount++;
            totalMissingFound += missing.length;
            totalExistingFound += srcMovies.length - missing.length;
            setLiveActivity({
              phase: 'comparing',
              catIndex: checkedCount,
              catTotal: validRows.length,
              activePairLabel: pairLabel,
              detailLine: `Scanned ${checkedCount}/${validRows.length} categories (${totalMissingFound} missing found)...`
            });
            setProgress(prev => ({
              ...prev,
              current: checkedCount,
              uploaded: totalMissingFound,
              skipped: totalExistingFound,
              currentLabel: pairLabel
            }));
          } else if (mediaType === 'series') {
            const srcSeries = seriesList.filter(s => String(s.category_id) === String(row.sourceCatId));
            const turboCat = turboCompareMap?.[corexId];

            const byExact = new Map<string, { id: number; title: string }>();
            const byNoYear = new Map<string, { id: number; title: string }>();
            const episodesBySeriesId = new Map<number, Set<string>>();
            const episodesByTitle = new Map<string, Set<string>>();
            let corexCount = 0;

            if (turboCat) {
              corexCount = turboCat.items.length;
              for (const es of turboCat.items) {
                const k1 = normalizeMediaTitle(es.name);
                const k2 = normalizeTitleWithoutYear(es.name);
                if (k1) byExact.set(k1, { id: es.id, title: es.name });
                if (k2) byNoYear.set(k2, { id: es.id, title: es.name });
              }
              if (turboCat.episodesBySeriesId) {
                for (const [sidStr, epKeys] of Object.entries(turboCat.episodesBySeriesId)) {
                  episodesBySeriesId.set(Number(sidStr), new Set(epKeys));
                }
              }
            } else {
              const fetched = await fetchCorexSeriesInCategory(sessionToken, corexId);
              corexCount = fetched.series.length;
              for (const es of fetched.series) {
                const k1 = normalizeMediaTitle(es.title);
                const k2 = normalizeTitleWithoutYear(es.title);
                if (k1) byExact.set(k1, { id: es.id, title: es.title });
                if (k2) byNoYear.set(k2, { id: es.id, title: es.title });
              }
              for (const [k, v] of fetched.episodesBySeriesId.entries()) episodesBySeriesId.set(k, v);
              for (const [k, v] of fetched.episodesByTitle.entries()) episodesByTitle.set(k, v);
            }

            let newSeriesCount = 0;
            let existingSeriesCount = 0;
            let existingQueuedCount = 0;
            const plan: {
              sourceSeries: XtreamSeries;
              existingCorexSeriesId?: number;
              existingEpisodeKeys?: Set<string>;
            }[] = [];

            for (const s of srcSeries) {
              const k1 = normalizeMediaTitle(s.name);
              const k2 = normalizeTitleWithoutYear(s.name);
              const match = (k1 && byExact.get(k1)) || (k2 && byNoYear.get(k2));
              if (match) {
                existingSeriesCount++;
                if (shouldCheckExistingSeries(s, existingMode)) {
                  existingQueuedCount++;
                  plan.push({
                    sourceSeries: s,
                    existingCorexSeriesId: match.id,
                    existingEpisodeKeys:
                      episodesBySeriesId.get(match.id) || episodesByTitle.get(normalizeTitleWithoutYear(match.title))
                  });
                }
              } else {
                newSeriesCount++;
                plan.push({ sourceSeries: s });
              }
            }

            const patch: Partial<SyncMappingRow> = {
              status: 'compared',
              linkSource: 'saved',
              sourceCount: srcSeries.length,
              corexCount,
              missingCount: newSeriesCount,
              existingSeriesCount,
              seriesSyncPlan: plan,
              uploadedCount: 0,
              episodesUploadedCount: 0,
              skippedCount: existingSeriesCount - existingQueuedCount,
              failedCount: 0
            };
            comparedByRowId.set(row.rowId, { ...row, ...patch });
            updateMappingRow(row.rowId, patch);

            checkedCount++;
            totalMissingFound += newSeriesCount;
            totalExistingFound += existingSeriesCount;
            totalExistingToCheck += existingQueuedCount;
            setLiveActivity({
              phase: 'comparing',
              catIndex: checkedCount,
              catTotal: validRows.length,
              activePairLabel: pairLabel,
              detailLine: `Scanned ${checkedCount}/${validRows.length} categories (+${totalMissingFound} new series found)...`
            });
            setProgress(prev => ({
              ...prev,
              current: checkedCount,
              uploaded: totalMissingFound,
              skipped: totalExistingFound,
              currentLabel: pairLabel
            }));
          } else {
            const srcLive = liveStreams.filter(l => String(l.category_id) === String(row.sourceCatId));
            const turboCat = turboCompareMap?.[corexId];
            const existingNames = new Set<string>();
            let corexCount = 0;

            if (turboCat) {
              corexCount = turboCat.items.length;
              for (const c of turboCat.items) existingNames.add(normalizeMediaTitle(c.name));
            } else {
              const corexLive = await fetchCorexLiveInCategory(sessionToken, corexId);
              corexCount = corexLive.length;
              for (const c of corexLive) existingNames.add(normalizeMediaTitle(c.stream_display_name));
            }

            const missing = srcLive.filter(ch => !existingNames.has(normalizeMediaTitle(ch.name)));

            const patch: Partial<SyncMappingRow> = {
              status: 'compared',
              linkSource: 'saved',
              sourceCount: srcLive.length,
              corexCount,
              missingCount: missing.length,
              missingLive: missing,
              uploadedCount: 0,
              skippedCount: srcLive.length - missing.length,
              failedCount: 0
            };
            comparedByRowId.set(row.rowId, { ...row, ...patch });
            updateMappingRow(row.rowId, patch);

            checkedCount++;
            totalMissingFound += missing.length;
            totalExistingFound += srcLive.length - missing.length;
            setLiveActivity({
              phase: 'comparing',
              catIndex: checkedCount,
              catTotal: validRows.length,
              activePairLabel: pairLabel,
              detailLine: `Scanned ${checkedCount}/${validRows.length} categories (${totalMissingFound} missing found)...`
            });
            setProgress(prev => ({
              ...prev,
              current: checkedCount,
              uploaded: totalMissingFound,
              skipped: totalExistingFound,
              currentLabel: pairLabel
            }));
          }
        } catch (err: any) {
          if (err?.message === 'SESSION_EXPIRED') {
            sessionExpired = true;
            onSessionTokenChange(null);
            setAuthError('Session expired. Please unlock again.');
            break;
          }
          checkedCount++;
          updateMappingRow(row.rowId, { status: 'error', errorMsg: err?.message || 'Comparison failed' });
          pushLog('error', `Compare failed for Corex #${corexId}: ${err?.message}`);
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(COMPARE_CONCURRENCY, validRows.length) }, () => compareWorker())
    );

    const finalComparedRows = validRows
      .map(r => comparedByRowId.get(r.rowId))
      .filter((r): r is SyncMappingRow => Boolean(r));

    const skipNote =
      existingMode === 'skip'
        ? `${totalExistingFound.toLocaleString()} existing series will be INSTANT-SKIPPED (0ms)`
        : existingMode === 'recent_30d'
          ? `${totalExistingToCheck.toLocaleString()} recently updated series queued for episode check`
          : `${totalExistingToCheck.toLocaleString()} existing series queued for full episode check`;

    setLiveActivity(prev => ({
      ...prev,
      phase: 'compared_ready',
      catIndex: validRows.length,
      catTotal: validRows.length,
      activePairLabel: `Scan Complete (${finalComparedRows.length} Categories Checked — NOT Uploaded Yet)`,
      detailLine:
        mediaType === 'series'
          ? `Found ${totalMissingFound.toLocaleString()} new series • ${skipNote}. Tap "START UPLOAD NOW" below!`
          : `Found ${totalMissingFound.toLocaleString()} missing ${mediaType} item(s). Tap "START UPLOAD NOW" below!`
    }));
    setIsComparing(false);
    return finalComparedRows;
  };

  // MODE B Step 2: Sync Missing Content across all compared pairs (accepts overrideRows to avoid stale React state)
  const handleRunSmartSync = async (overrideRows?: SyncMappingRow[]) => {
    if (!sessionToken) return;
    const sourceRows = overrideRows || mappingRows;
    const readyRows = sourceRows.filter(r => r.status === 'compared' && r.corexCatId);
    if (readyRows.length === 0) return;

    stopRef.current = false;
    pauseRef.current = false;
    setIsPaused(false);
    setIsRunning(true);
    scrollToTop();

    const existingMode = settings.existingSeriesMode || 'skip';
    const isSqlTurbo = settings.engineMode === 'sql_turbo' && Boolean(turboStatus?.supported);

    // Build effective per-row worklists respecting current existingSeriesMode (instant-skipping existing series when mode='skip'!)
    let preSkippedTotal = 0;
    const rowWorklists = readyRows.map(r => {
      if (mediaType === 'series') {
        const rawPlan = r.seriesSyncPlan || [];
        const activePlan = rawPlan.filter(p => {
          if (!p.existingCorexSeriesId) return true;
          return shouldCheckExistingSeries(p.sourceSeries, existingMode);
        });
        const rowInstantSkipped = (r.skippedCount || 0) + (rawPlan.length - activePlan.length);
        preSkippedTotal += rowInstantSkipped;
        return { row: r, activeSeriesPlan: activePlan, rowInstantSkipped };
      }
      const rowPreSkipped = r.skippedCount || 0;
      preSkippedTotal += rowPreSkipped;
      return { row: r, activeSeriesPlan: undefined, rowInstantSkipped: rowPreSkipped };
    });

    const totalWork = rowWorklists.reduce((acc, item) => {
      if (mediaType === 'movie') return acc + (item.row.missingMovies?.length || 0);
      if (mediaType === 'live') return acc + (item.row.missingLive?.length || 0);
      return acc + (item.activeSeriesPlan?.length || 0);
    }, 0);

    const engineLabel = isSqlTurbo ? 'SQL TURBO ⚡' : `API ${settings.concurrency || 10}x`;

    setProgress({
      current: 0,
      total: totalWork,
      uploaded: 0,
      episodes: 0,
      skipped: preSkippedTotal,
      failed: 0,
      currentLabel: `Starting ${engineLabel} sync...`
    });
    setLiveActivity({
      phase: 'syncing',
      catIndex: 0,
      catTotal: readyRows.length,
      activePairLabel: `Uploading ${readyRows.length} linked categories (${engineLabel})...`,
      detailLine: `Queued ${totalWork.toLocaleString()} NEW item(s) • ${preSkippedTotal.toLocaleString()} already synced skipped in 0ms!`
    });
    pushLog(
      'success',
      `Starting ${engineLabel} across ${readyRows.length} categories: ${totalWork.toLocaleString()} item(s) to upload (${preSkippedTotal.toLocaleString()} already synced skipped immediately).`
    );

    try {
      let catIdx = 0;
      for (const { row, activeSeriesPlan, rowInstantSkipped } of rowWorklists) {
        if (stopRef.current) break;
        catIdx++;
        const corexId = Number(row.corexCatId);
        const srcCat = activeSourceCategories.find(c => String(c.category_id) === row.sourceCatId);
        const corexCat = activeCorexCategories.find(c => c.id === corexId);
        const pairLabel = `${srcCat?.category_name || `#${row.sourceCatId}`} → ${corexCat?.category_name || `#${corexId}`} (#${corexId})`;

        const itemCountForRow =
          mediaType === 'movie'
            ? row.missingMovies?.length || 0
            : mediaType === 'live'
              ? row.missingLive?.length || 0
              : activeSeriesPlan?.length || 0;

        if (itemCountForRow === 0) {
          updateMappingRow(row.rowId, { status: 'done', skippedCount: rowInstantSkipped });
          continue;
        }

        updateMappingRow(row.rowId, { status: 'syncing', uploadedCount: 0, episodesUploadedCount: 0, failedCount: 0 });
        setLiveActivity({
          phase: 'syncing',
          catIndex: catIdx,
          catTotal: readyRows.length,
          activePairLabel: pairLabel,
          detailLine: `${engineLabel}: uploading ${itemCountForRow.toLocaleString()} missing ${mediaType} item(s)...`
        });

        let rowUp = 0;
        let rowEps = 0;
        let rowSkip = rowInstantSkipped;
        let rowFail = 0;

        await uploadItemsToTargetCategory({
          token: sessionToken,
          targetCatId: corexId,
          targetCatName: corexCat?.category_name || `#${corexId}`,
          movieItems: mediaType === 'movie' ? row.missingMovies : undefined,
          liveItems: mediaType === 'live' ? row.missingLive : undefined,
          seriesPlans: mediaType === 'series' ? activeSeriesPlan : undefined,
          onItemProgress: delta => {
            rowUp += delta.uploaded || 0;
            rowEps += delta.episodes || 0;
            rowSkip += delta.skipped || 0;
            rowFail += delta.failed || 0;
            const step = delta.count ?? 1;
            updateMappingRow(row.rowId, {
              uploadedCount: rowUp,
              episodesUploadedCount: rowEps,
              skippedCount: rowSkip,
              failedCount: rowFail
            });
            setProgress(prev => ({
              ...prev,
              current: Math.min(prev.total, prev.current + step),
              uploaded: prev.uploaded + (delta.uploaded || 0),
              episodes: prev.episodes + (delta.episodes || 0),
              skipped: prev.skipped + (delta.skipped || 0),
              failed: prev.failed + (delta.failed || 0),
              currentLabel: delta.label
            }));
            setLiveActivity(prev => ({
              ...prev,
              detailLine: delta.uploaded
                ? `+ Added: ${delta.label}${delta.episodes ? ` (+${delta.episodes} eps)` : ''}`
                : delta.skipped
                  ? `✓ Already synced: ${delta.label}`
                  : `⚠ Error on: ${delta.label}`
            }));
          }
        });

        // Verify actual item count now stored inside Corex target category!
        const verifiedCount = await verifyCorexCategoryCount(sessionToken, mediaType, corexId);
        if (verifiedCount !== null) {
          setCorexCategories(prev => prev.map(c => (c.id === corexId ? { ...c, count: verifiedCount } : c)));
        }

        if (rowUp > 0 && verifiedCount === 0) {
          pushLog(
            'error',
            `Verification warning: Corex still reports 0 items in "${corexCat?.category_name || `#${corexId}`}" (#${corexId}) after uploading ${rowUp} item(s). Check terminal log above.`
          );
        } else if (verifiedCount !== null) {
          pushLog(
            'success',
            `Verified on Corex: "${corexCat?.category_name || `#${corexId}`}" (#${corexId}) now has ${verifiedCount} item(s).`
          );
        }

        updateMappingRow(row.rowId, {
          status: stopRef.current ? 'compared' : 'done',
          corexCount: verifiedCount !== null ? verifiedCount : row.corexCount,
          uploadedCount: rowUp,
          episodesUploadedCount: rowEps,
          skippedCount: rowSkip,
          failedCount: rowFail
        });
      }

      if (!stopRef.current) {
        await reloadCorexCache(sessionToken).catch(() => {});
        setLiveActivity(prev => ({
          ...prev,
          phase: 'done',
          detailLine: `All ${readyRows.length} linked categories synced & verified on Corex! Cache reload triggered.`
        }));
        pushLog('success', 'Multi-Category Smart Sync complete & Corex cache reload triggered.');
        addLog(`COREX_SMART_SYNC_COMPLETE: ${readyRows.length} CATEGORIES`);
      } else {
        setLiveActivity(prev => ({ ...prev, phase: 'done', detailLine: 'Sync stopped by user.' }));
        pushLog('info', 'Smart Sync stopped by user.');
      }
    } catch (err: any) {
      if (err?.message === 'SESSION_EXPIRED') {
        onSessionTokenChange(null);
        setAuthError('Session expired during sync. Please unlock again.');
      } else {
        pushLog('error', `Sync error: ${err?.message || 'failed'}`);
      }
    } finally {
      setIsRunning(false);
      setIsPaused(false);
    }
  };

  if (!isOpen) return null;

  const progressPct = progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 0;
  const selectedSourceTotalItems = selectedSourceCatIds.reduce((sum, id) => sum + (sourceCountsByCat[id] || 0), 0);

  // Wizard filter counts & filtered list
  const wizardCounts = {
    all: mappingRows.length,
    linked: mappingRows.filter(r => Boolean(r.corexCatId)).length,
    suggested: mappingRows.filter(r => !r.corexCatId && Boolean(r.suggestedCorexCatId)).length,
    unlinked: mappingRows.filter(r => !r.corexCatId && !r.suggestedCorexCatId).length,
    compared: mappingRows.filter(r => r.status === 'compared').length
  };

  const filteredMappingRows = mappingRows.filter(r => {
    if (wizardFilter === 'linked') return Boolean(r.corexCatId);
    if (wizardFilter === 'suggested') return !r.corexCatId && Boolean(r.suggestedCorexCatId);
    if (wizardFilter === 'unlinked') return !r.corexCatId && !r.suggestedCorexCatId;
    return true;
  });

  // Bottom-sheet Corex Category Picker active row & results
  const pickerActiveRow = pickerRowId ? mappingRows.find(r => r.rowId === pickerRowId) || null : null;
  const pickerSourceCat = pickerActiveRow
    ? activeSourceCategories.find(c => String(c.category_id) === pickerActiveRow.sourceCatId) || null
    : null;
  const pickerSuggestedCandidates = pickerSourceCat
    ? findBestCorexCategoryMatches(pickerSourceCat.category_name, activeCorexCategories, 55).slice(0, 5)
    : [];
  const pickerSuggestedIds = new Set(pickerSuggestedCandidates.map(c => c.category.id));
  const pickerFilteredCorexList = activeCorexCategories.filter(c => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return !pickerSuggestedIds.has(c.id);
    return (
      c.category_name.toLowerCase().includes(q) ||
      normalizeCategoryName(c.category_name).includes(normalizeCategoryName(q)) ||
      String(c.id).includes(q)
    );
  });

  const showLiveHero =
    isComparing ||
    isRunning ||
    liveActivity.phase === 'done' ||
    liveActivity.phase === 'compared_ready' ||
    progress.total > 0;
  const isCompareHeroView = isComparing || liveActivity.phase === 'compared_ready';
  const recentLogs = uploadLogs.slice(0, 4);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[120] bg-black/90 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
    >
      <div className="relative w-full max-w-6xl h-[100dvh] sm:h-auto sm:max-h-[94vh] bg-[#070d0c] border-0 sm:border sm:border-emerald-500/35 sm:rounded-2xl shadow-[0_0_60px_rgba(16,185,129,0.18)] flex flex-col overflow-hidden font-mono text-emerald-400">
        {/* Sticky Mobile-Friendly Header */}
        <div className="px-3.5 sm:px-5 py-3 border-b border-emerald-500/20 bg-[#040908]/95 flex items-center justify-between gap-2.5 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 bg-emerald-500/15 border border-emerald-400/40 rounded-xl flex items-center justify-center flex-shrink-0">
              <Upload className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm md:text-base font-black uppercase tracking-wide text-white truncate">
                COREX UPLOAD &amp; SYNC
              </h2>
              <p className="text-[10px] text-emerald-300/75 truncate">
                {sessionToken && panelConfigured
                  ? `${panelHost || 'COREX'} (${adminUser}) • ${activeCorexCategories.length} ${mediaType.toUpperCase()} CATS • ${activeSavedLinksList.length} SAVED`
                  : 'Protected Corex Admin Bridge'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {sessionToken && panelConfigured && (
              <button
                type="button"
                onClick={() => sessionToken && loadMetadata(sessionToken)}
                disabled={loadingMeta || isRunning}
                className="w-9 h-9 sm:w-auto sm:px-2.5 rounded-lg border border-white/15 bg-white/5 hover:border-emerald-400/60 text-white/80 hover:text-emerald-300 text-[10px] font-bold uppercase flex items-center justify-center gap-1.5 transition-all"
                title="Refresh Corex servers & categories"
              >
                <RefreshCcw className={`w-3.5 h-3.5 ${loadingMeta ? 'animate-spin text-emerald-400' : ''}`} />
                <span className="hidden sm:inline">REFRESH</span>
              </button>
            )}
            {sessionToken && (
              <button
                type="button"
                onClick={handleLock}
                className="w-9 h-9 sm:w-auto sm:px-2.5 rounded-lg border border-red-500/35 bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-black text-[10px] font-black uppercase flex items-center justify-center gap-1 transition-all"
                title="Lock Corex Upload Vault"
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">LOCK</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isRunning) stopRef.current = true;
                onClose();
              }}
              className="w-9 h-9 rounded-lg border border-white/15 bg-white/5 hover:border-red-500/60 text-white/75 hover:text-red-400 flex items-center justify-center transition-colors"
              aria-label="Close Corex Upload Modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5 space-y-3.5 sm:space-y-4"
        >
          {/* STEP 1: AUTH / FIRST-RUN SETUP GATE */}
          {authLoading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-xs uppercase opacity-75">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
              <span>CHECKING COREX VAULT STATUS...</span>
            </div>
          ) : !sessionToken ? (
            <div className="max-w-lg mx-auto my-3 sm:my-6 rounded-2xl border border-emerald-500/30 bg-[#0b1412] p-4 sm:p-6 space-y-4">
              <div className="flex items-center gap-3 border-b border-white/10 pb-3.5">
                <div className="p-2.5 bg-amber-500/15 border border-amber-400/40 rounded-xl flex-shrink-0">
                  <Shield className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <h3 className="text-xs sm:text-sm font-black uppercase text-white tracking-wide">
                    {authStatus?.needsSetup ? 'FIRST-RUN COREX VAULT SETUP' : 'COREX UPLOAD PASSWORD'}
                  </h3>
                  <p className="text-[10px] text-white/60 mt-0.5 leading-snug">
                    {authStatus?.needsSetup
                      ? 'Set your private upload password & connect your Corex Admin API'
                      : 'Enter your Corex Upload password to unlock server import & sync'}
                  </p>
                </div>
              </div>

              {authError && (
                <div className="p-3 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              {authStatus?.needsSetup ? (
                <form onSubmit={handleSetupSubmit} className="space-y-3.5">
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-emerald-300">
                      Set Corex Upload Password
                    </label>
                    <input
                      type="password"
                      value={passwordInput}
                      onChange={e => setPasswordInput(e.target.value)}
                      placeholder="Enter your Corex upload password..."
                      className="w-full rounded-xl bg-black/70 border border-emerald-500/30 px-3.5 py-3 text-sm text-white outline-none focus:border-emerald-400"
                      required
                      minLength={6}
                    />
                  </div>

                  {!authStatus.envPanelConfigured && (
                    <>
                      <div className="space-y-1">
                        <label className="text-[10px] uppercase font-bold text-cyan-300">
                          Corex Admin API Endpoint URL
                        </label>
                        <input
                          type="text"
                          value={panelUrlInput}
                          onChange={e => setPanelUrlInput(e.target.value)}
                          placeholder="http://corex4k.online:8080/ACCESS_CODE/admin/index.php"
                          className="w-full rounded-xl bg-black/70 border border-cyan-400/30 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-400"
                          required
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] uppercase font-bold text-cyan-300">
                          Corex Admin API Key
                        </label>
                        <input
                          type="password"
                          value={panelKeyInput}
                          onChange={e => setPanelKeyInput(e.target.value)}
                          placeholder="Paste your Xtream-Masters Admin API key..."
                          className="w-full rounded-xl bg-black/70 border border-cyan-400/30 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-400"
                          required
                        />
                      </div>
                    </>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmittingAuth}
                    className="w-full py-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black font-black uppercase text-xs tracking-wider flex items-center justify-center gap-2 disabled:opacity-50 transition-all"
                  >
                    {isSubmittingAuth ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                    <span>{isSubmittingAuth ? 'INITIALIZING VAULT...' : 'CLAIM PASSWORD & CONNECT COREX'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleUnlockSubmit} className="space-y-3.5">
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase font-bold text-amber-300">
                      Corex Upload Access Password
                    </label>
                    <input
                      type="password"
                      value={passwordInput}
                      onChange={e => setPasswordInput(e.target.value)}
                      placeholder="Enter Corex upload password..."
                      className="w-full rounded-xl bg-black/70 border border-amber-400/40 px-3.5 py-3 text-sm text-white outline-none focus:border-amber-400"
                      required
                      autoFocus
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmittingAuth}
                    className="w-full py-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black font-black uppercase text-xs tracking-wider flex items-center justify-center gap-2 disabled:opacity-50 transition-all"
                  >
                    {isSubmittingAuth ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                    <span>{isSubmittingAuth ? 'VERIFYING...' : 'UNLOCK COREX UPLOAD ENGINE'}</span>
                  </button>
                </form>
              )}
            </div>
          ) : !panelConfigured || showPanelConfigEditor ? (
            /* STEP 1B: CONNECT / CHANGE COREX PANEL ENDPOINT */
            <div className="max-w-lg mx-auto my-3 sm:my-6 rounded-2xl border border-cyan-400/35 bg-[#0b1416] p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div className="flex items-center gap-2.5">
                  <Server className="w-5 h-5 text-cyan-400" />
                  <h3 className="text-sm font-black uppercase text-white">CONNECT COREX ADMIN API</h3>
                </div>
                {panelConfigured && (
                  <button
                    type="button"
                    onClick={() => setShowPanelConfigEditor(false)}
                    className="text-[11px] uppercase text-white/60 hover:text-white px-2 py-1"
                  >
                    CANCEL
                  </button>
                )}
              </div>

              {authError && (
                <div className="p-3 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs font-bold">
                  {authError}
                </div>
              )}

              <form onSubmit={handlePanelConnectSubmit} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-cyan-300">
                    Corex Admin API URL
                  </label>
                  <input
                    type="text"
                    value={panelUrlInput}
                    onChange={e => setPanelUrlInput(e.target.value)}
                    placeholder="http://corex4k.online:8080/ACCESS_CODE/admin/index.php"
                    className="w-full rounded-xl bg-black/70 border border-cyan-400/30 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-400"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-cyan-300">
                    Admin API Key
                  </label>
                  <input
                    type="password"
                    value={panelKeyInput}
                    onChange={e => setPanelKeyInput(e.target.value)}
                    placeholder="Enter Xtream-Masters Admin API key..."
                    className="w-full rounded-xl bg-black/70 border border-cyan-400/30 px-3.5 py-3 text-sm text-white outline-none focus:border-cyan-400"
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingAuth}
                  className="w-full py-3.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-black font-black uppercase text-xs flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSubmittingAuth ? <Loader2 className="w-4 h-4 animate-spin" /> : <Server className="w-4 h-4" />}
                  <span>{isSubmittingAuth ? 'TESTING CONNECTION...' : 'VERIFY & CONNECT SERVER'}</span>
                </button>
              </form>
            </div>
          ) : (
            /* STEP 2: MAIN UPLOAD & MULTI-CATEGORY SYNC WORKSPACE */
            <>
              {metaError && (
                <div className="p-3 rounded-xl border border-red-500/45 bg-red-500/10 text-red-300 text-xs font-bold flex items-center justify-between gap-2">
                  <span>{metaError}</span>
                  <button type="button" onClick={() => setMetaError(null)} className="opacity-70 hover:opacity-100 p-1">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* PROMINENT TOP LIVE ACTIVITY HERO CARD (Mobile-First, Easy To Read) */}
              {showLiveHero && (
                <div
                  className={`rounded-2xl border p-3.5 sm:p-4 space-y-3 shadow-[0_0_30px_rgba(16,185,129,0.14)] ${
                    isRunning
                      ? isPaused
                        ? 'border-amber-400/60 bg-gradient-to-b from-[#171408] to-[#0a0f0e]'
                        : 'border-emerald-400/60 bg-gradient-to-b from-[#081c16] to-[#070f0d]'
                      : isCompareHeroView
                        ? 'border-cyan-400/65 bg-gradient-to-b from-[#071820] to-[#070f12]'
                        : 'border-emerald-500/40 bg-[#081310]'
                  }`}
                >
                  {/* Phase Badge + Controls Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {isRunning || isComparing ? (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                            isPaused
                              ? 'bg-amber-400 text-black'
                              : isComparing
                                ? 'bg-cyan-400 text-black'
                                : 'bg-emerald-400 text-black'
                          }`}
                        >
                          <Loader2 className={`w-3 h-3 ${isPaused ? '' : 'animate-spin'}`} />
                          <span>
                            {isPaused ? 'PAUSED' : isComparing ? 'SCANNING COREX' : `UPLOADING (${settings.concurrency || 6}x)`}
                          </span>
                        </span>
                      ) : liveActivity.phase === 'compared_ready' ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-400/60 text-amber-300 text-[10px] font-black uppercase tracking-wider">
                          <Zap className="w-3.5 h-3.5" />
                          <span>SCAN DONE — READY TO UPLOAD</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] font-black uppercase tracking-wider">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>UPLOAD COMPLETED</span>
                        </span>
                      )}

                      {liveActivity.catTotal > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-white/10 text-white text-[10px] font-black">
                          CAT {liveActivity.catIndex} / {liveActivity.catTotal}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isRunning && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              pauseRef.current = !pauseRef.current;
                              setIsPaused(pauseRef.current);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-[10px] font-black uppercase flex items-center gap-1"
                          >
                            {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                            <span>{isPaused ? 'RESUME' : 'PAUSE'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              stopRef.current = true;
                              pauseRef.current = false;
                              setIsPaused(false);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-400 text-black text-[10px] font-black uppercase flex items-center gap-1"
                          >
                            <Square className="w-3 h-3" />
                            <span>STOP</span>
                          </button>
                        </>
                      )}
                      {!isRunning && !isComparing && (
                        <button
                          type="button"
                          onClick={() => {
                            setLiveActivity({ phase: 'idle', catIndex: 0, catTotal: 0, activePairLabel: '', detailLine: '' });
                            setProgress({ current: 0, total: 0, uploaded: 0, episodes: 0, skipped: 0, failed: 0, currentLabel: '' });
                          }}
                          className="px-2.5 py-1 rounded-lg border border-white/15 bg-white/5 text-white/70 hover:text-white text-[10px] font-bold uppercase"
                        >
                          HIDE
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Active Category Pair + Human-Readable Action Line */}
                  <div className="rounded-xl bg-black/55 border border-white/10 px-3 py-2.5 space-y-1">
                    {liveActivity.activePairLabel && (
                      <div className="text-xs sm:text-sm font-black text-white leading-snug break-words">
                        {liveActivity.activePairLabel}
                      </div>
                    )}
                    <div className="text-[11px] sm:text-xs text-cyan-200 font-semibold leading-snug break-words">
                      {liveActivity.detailLine || progress.currentLabel || 'Processing...'}
                    </div>
                  </div>

                  {/* DIRECT 1-TAP UPLOAD CTA RIGHT INSIDE TOP HERO CARD WHEN SCAN IS DONE! */}
                  {liveActivity.phase === 'compared_ready' && !isRunning && !isComparing && wizardCounts.compared > 0 && (
                    <button
                      type="button"
                      onClick={() => handleRunSmartSync()}
                      className="w-full py-3.5 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black font-black uppercase text-xs sm:text-sm tracking-wide flex items-center justify-center gap-2 shadow-[0_0_28px_rgba(52,211,153,0.45)] transition-all"
                    >
                      <Upload className="w-4 h-4 flex-shrink-0" />
                      <span>
                        START UPLOAD NOW ({progress.uploaded.toLocaleString()} NEW • {wizardCounts.compared} CATS)
                      </span>
                    </button>
                  )}

                  {/* Smooth Progress Bar + Percent */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-black uppercase">
                      <span className="text-white/70">
                        {progress.current.toLocaleString()} / {progress.total.toLocaleString()}{' '}
                        {isCompareHeroView ? 'CATEGORIES SCANNED' : 'ITEMS PROCESSED'}
                      </span>
                      <span className="text-emerald-300 text-xs">{progressPct}%</span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 rounded-full ${
                          isCompareHeroView
                            ? 'bg-gradient-to-r from-cyan-400 to-amber-400'
                            : 'bg-gradient-to-r from-emerald-400 to-cyan-300'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* 2x2 High-Contrast Mobile Stat Tiles */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2.5 rounded-xl border border-white/10 bg-black/60">
                      <div className="text-[9px] font-bold uppercase text-white/55">
                        {isCompareHeroView ? 'CATS SCANNED' : 'PROGRESS'}
                      </div>
                      <div className="text-sm font-black text-white mt-0.5">
                        {progress.current.toLocaleString()}
                        <span className="text-[10px] text-white/50 font-bold"> / {progress.total.toLocaleString()}</span>
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10">
                      <div className="text-[9px] font-bold uppercase text-emerald-300/80">
                        {isCompareHeroView ? 'MISSING TO UPLOAD' : 'UPLOADED'}
                      </div>
                      <div className="text-sm font-black text-emerald-300 mt-0.5">
                        +{progress.uploaded.toLocaleString()}
                        {!isCompareHeroView && mediaType === 'series' && progress.episodes > 0 && (
                          <span className="text-[10px] text-cyan-300 font-bold ml-1">
                            (+{progress.episodes} EP)
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10">
                      <div className="text-[9px] font-bold uppercase text-amber-300/80">
                        {isCompareHeroView ? 'ALREADY ON COREX' : 'ALREADY SYNCED'}
                      </div>
                      <div className="text-sm font-black text-amber-300 mt-0.5">
                        {progress.skipped.toLocaleString()}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl border border-red-500/30 bg-red-500/10">
                      <div className="text-[9px] font-bold uppercase text-red-300/80">ERRORS</div>
                      <div className="text-sm font-black text-red-300 mt-0.5">
                        {progress.failed.toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {/* Latest 4 Compact Activity Lines + Toggle Full Log */}
                  {recentLogs.length > 0 && (
                    <div className="pt-1 border-t border-white/10 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] font-black uppercase text-white/50">LIVE FEED</span>
                        <button
                          type="button"
                          onClick={() => setShowFullLog(prev => !prev)}
                          className="text-[9.5px] font-black uppercase text-cyan-300 hover:underline"
                        >
                          {showFullLog ? 'HIDE FULL LOG' : `FULL LOG (${uploadLogs.length})`}
                        </button>
                      </div>
                      <div className="space-y-0.5 text-[10px] leading-snug">
                        {recentLogs.map(item => (
                          <div
                            key={item.id}
                            className={`truncate ${
                              item.level === 'success'
                                ? 'text-emerald-300'
                                : item.level === 'skip'
                                  ? 'text-amber-300/90'
                                  : item.level === 'error'
                                    ? 'text-red-400'
                                    : 'text-cyan-200/85'
                            }`}
                          >
                            <span className="opacity-45 mr-1">[{item.time}]</span>
                            <span>{item.text}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SAVED CATEGORY LINKS QUICK-RESUME BANNER */}
              {activeSavedLinksList.length > 0 && !isRunning && !isComparing && (
                <div className="rounded-2xl border border-emerald-400/45 bg-gradient-to-r from-emerald-950/60 via-[#081a18] to-cyan-950/50 p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center flex-shrink-0">
                      <BookmarkCheck className="w-4 h-4 text-emerald-300" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] sm:text-xs font-black uppercase text-white">
                        {activeSavedLinksList.length} SAVED {mediaType.toUpperCase()} LINK
                        {activeSavedLinksList.length > 1 ? 'S' : ''} REMEMBERED
                      </div>
                      <p className="text-[10px] text-emerald-200/75 leading-snug">
                        Is login ID ki linked categories saved hain — 1 tap mein check &amp; missing content sync karein.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 sm:flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => handleLoadSavedLinksAndCheck('review')}
                      className="px-2.5 py-2 rounded-xl border border-white/20 bg-white/5 hover:bg-white/15 text-white/90 text-[10px] font-black uppercase transition-all"
                    >
                      REVIEW
                    </button>
                    <button
                      type="button"
                      onClick={() => handleLoadSavedLinksAndCheck('compare')}
                      className="px-2.5 py-2 rounded-xl border border-cyan-400/45 bg-cyan-400/10 hover:bg-cyan-400 text-cyan-200 hover:text-black text-[10px] font-black uppercase transition-all"
                    >
                      SCAN ONLY
                    </button>
                    <button
                      type="button"
                      onClick={() => handleLoadSavedLinksAndCheck('compare_and_sync')}
                      className="px-3 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black text-[10px] font-black uppercase flex items-center justify-center gap-1 shadow-[0_0_16px_rgba(52,211,153,0.3)] transition-all"
                    >
                      <Zap className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>SYNC ALL</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Compact Mobile Settings Summary Toggle (Always Expanded on Desktop lg+) */}
              <div className="rounded-xl border border-emerald-500/25 bg-[#0b1311] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowMobileSettings(prev => !prev)}
                  className="lg:hidden w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left bg-emerald-500/5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                    <div className="text-[10px] font-bold text-white/90 truncate">
                      SRV #{settings.serverId} •{' '}
                      <span
                        className={
                          settings.engineMode === 'sql_turbo' && turboStatus?.supported
                            ? 'text-emerald-300 font-black'
                            : 'text-cyan-300'
                        }
                      >
                        {settings.engineMode === 'sql_turbo' && turboStatus?.supported
                          ? 'SQL TURBO ⚡'
                          : `API ${settings.concurrency || 10}x`}
                      </span>{' '}
                      •{' '}
                      <span className="text-amber-300">
                        EXIST:
                        {(settings.existingSeriesMode || 'skip') === 'skip'
                          ? 'SKIP'
                          : settings.existingSeriesMode === 'recent_30d'
                            ? '30D'
                            : 'ALL'}
                      </span>{' '}
                      •{' '}
                      <span className={settings.directSource ? 'text-emerald-400' : 'text-red-400'}>
                        DIRECT:{settings.directSource ? 'ON' : 'OFF'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] font-black text-emerald-400 flex-shrink-0">
                    <span>OPTIONS</span>
                    {showMobileSettings ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </div>
                </button>

                <div className={`${showMobileSettings ? 'grid' : 'hidden'} lg:grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 sm:p-4 border-t border-white/10 lg:border-t-0`}>
                  {/* Target Streaming Server */}
                  <div className="lg:col-span-4 space-y-1.5">
                    <label className="text-[10px] uppercase font-black text-emerald-400 flex items-center gap-1.5">
                      <Server className="w-3.5 h-3.5" />
                      <span>1. TARGET COREX SERVER</span>
                    </label>
                    <select
                      value={settings.serverId}
                      onChange={e => setSettings(prev => ({ ...prev, serverId: Number(e.target.value) }))}
                      disabled={isRunning || loadingMeta}
                      className="w-full rounded-lg bg-black/80 border border-emerald-500/35 px-3 py-2.5 text-xs text-white font-bold outline-none focus:border-emerald-400"
                    >
                      {servers.length === 0 ? (
                        <option value={1}>Loading servers...</option>
                      ) : (
                        servers.map(s => (
                          <option key={s.id} value={s.id}>
                            #{s.id} — {s.server_name} {s.server_ip ? `(${s.server_ip})` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* Panel Toggles matching Edit Movie/Episode screen */}
                  <div className="lg:col-span-8 space-y-1.5">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-[10px] uppercase font-black text-cyan-300">
                        2. ENGINE &amp; STREAM SETTINGS
                      </span>
                      <div className="flex items-center flex-wrap gap-1.5">
                        {/* Engine Toggle: SQL TURBO (100x faster bulk MySQL) vs API PARALLEL */}
                        <button
                          type="button"
                          disabled={isRunning || !turboStatus?.supported}
                          onClick={() =>
                            setSettings(prev => ({
                              ...prev,
                              engineMode: prev.engineMode === 'sql_turbo' ? 'api_parallel' : 'sql_turbo'
                            }))
                          }
                          className={`px-2.5 py-1 rounded-md border text-[9px] uppercase font-black flex items-center gap-1 transition-all ${
                            settings.engineMode === 'sql_turbo' && turboStatus?.supported
                              ? 'border-emerald-400 bg-emerald-400 text-black shadow-[0_0_12px_rgba(52,211,153,0.4)]'
                              : 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200 hover:bg-cyan-400 hover:text-black'
                          } disabled:opacity-50`}
                          title={
                            turboStatus?.supported
                              ? 'SQL Turbo inserts 120-150 rows per query directly via Corex MySQL (100x faster!). Tap to toggle.'
                              : turboStatus?.reason || 'SQL Turbo not enabled on this panel key; using parallel API.'
                          }
                        >
                          <Zap className="w-3 h-3" />
                          <span>
                            {settings.engineMode === 'sql_turbo' && turboStatus?.supported
                              ? 'ENGINE: SQL TURBO'
                              : `ENGINE: API ${settings.concurrency || 10}x`}
                          </span>
                        </button>

                        {/* Existing Series Re-check Mode Toggle (Default: SKIP = Instant 0ms!) */}
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() =>
                            setSettings(prev => ({
                              ...prev,
                              existingSeriesMode:
                                (prev.existingSeriesMode || 'skip') === 'skip'
                                  ? 'recent_30d'
                                  : prev.existingSeriesMode === 'recent_30d'
                                    ? 'all_eps'
                                    : 'skip'
                            }))
                          }
                          className={`px-2.5 py-1 rounded-md border text-[9px] uppercase font-black flex items-center gap-1 transition-all ${
                            (settings.existingSeriesMode || 'skip') === 'skip'
                              ? 'border-emerald-400/55 bg-emerald-400/15 text-emerald-300 hover:bg-emerald-400 hover:text-black'
                              : settings.existingSeriesMode === 'recent_30d'
                                ? 'border-cyan-400/55 bg-cyan-400/15 text-cyan-300 hover:bg-cyan-400 hover:text-black'
                                : 'border-amber-400/55 bg-amber-400/15 text-amber-300 hover:bg-amber-400 hover:text-black'
                          }`}
                          title="Skip existing series instantly (fastest), check only recent 30-day updates, or re-check all existing series episodes"
                        >
                          <span>
                            EXISTING:{' '}
                            {(settings.existingSeriesMode || 'skip') === 'skip'
                              ? 'SKIP (FAST)'
                              : settings.existingSeriesMode === 'recent_30d'
                                ? '30D UPDATES'
                                : 'CHECK ALL EPS'}
                          </span>
                        </button>

                        {!(settings.engineMode === 'sql_turbo' && turboStatus?.supported) && (
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() =>
                              setSettings(prev => ({
                                ...prev,
                                concurrency: (prev.concurrency || 10) === 4 ? 10 : (prev.concurrency || 10) === 10 ? 14 : 4
                              }))
                            }
                            className="px-2.5 py-1 rounded-md border border-cyan-400/50 bg-cyan-400/10 hover:bg-cyan-400 hover:text-black text-[9px] text-cyan-300 uppercase font-black flex items-center gap-1"
                          >
                            <span>API: {settings.concurrency || 10}x</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleReloadCache}
                          disabled={reloadingCache || isRunning}
                          className="px-2.5 py-1 rounded-md border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400 hover:text-black text-[9px] text-amber-300 uppercase font-bold flex items-center gap-1"
                        >
                          <Zap className="w-3 h-3" />
                          <span>{reloadingCache ? 'RELOADING...' : 'RELOAD CACHE'}</span>
                        </button>
                        {!authStatus?.envPanelConfigured && (
                          <button
                            type="button"
                            onClick={() => setShowPanelConfigEditor(true)}
                            disabled={isRunning}
                            className="px-2.5 py-1 rounded-md border border-cyan-400/40 bg-cyan-400/10 hover:bg-cyan-400 hover:text-black text-[9px] text-cyan-300 uppercase font-bold"
                          >
                            CHANGE PANEL
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                      {/* Direct Source Toggle */}
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          setSettings(prev => ({
                            ...prev,
                            directSource: !prev.directSource,
                            autoEncode: !prev.directSource ? false : prev.autoEncode
                          }))
                        }
                        className={`p-2 rounded-lg border text-left transition-all ${
                          settings.directSource
                            ? 'border-emerald-400 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/15 bg-black/50 text-white/60'
                        }`}
                      >
                        <div className="text-[9px] font-black uppercase flex items-center justify-between">
                          <span>DIRECT SRC</span>
                          <span className={settings.directSource ? 'text-emerald-300' : 'text-red-400'}>
                            {settings.directSource ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        <div className="text-[8px] opacity-60 mt-0.5 truncate">direct_source</div>
                      </button>

                      {/* Redirect Stream Toggle */}
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => setSettings(prev => ({ ...prev, redirectStream: !prev.redirectStream }))}
                        className={`p-2 rounded-lg border text-left transition-all ${
                          settings.redirectStream
                            ? 'border-emerald-400 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/15 bg-black/50 text-white/60'
                        }`}
                      >
                        <div className="text-[9px] font-black uppercase flex items-center justify-between">
                          <span>REDIRECT</span>
                          <span className={settings.redirectStream ? 'text-emerald-300' : 'text-red-400'}>
                            {settings.redirectStream ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        <div className="text-[8px] opacity-60 mt-0.5 truncate">redirect_stream</div>
                      </button>

                      {/* Hide Source Toggle */}
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => setSettings(prev => ({ ...prev, hideSource: !prev.hideSource }))}
                        className={`p-2 rounded-lg border text-left transition-all ${
                          settings.hideSource
                            ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                            : 'border-emerald-500/50 bg-black/60 text-white'
                        }`}
                      >
                        <div className="text-[9px] font-black uppercase flex items-center justify-between">
                          <span className="flex items-center gap-0.5">
                            <EyeOff className="w-2.5 h-2.5" /> HIDE SRC
                          </span>
                          <span className={settings.hideSource ? 'text-amber-300' : 'text-emerald-400'}>
                            {settings.hideSource ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        <div className="text-[8px] opacity-60 mt-0.5 truncate">hide={settings.hideSource ? 1 : 0}</div>
                      </button>

                      {/* Skip Duplicates Toggle */}
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => setSettings(prev => ({ ...prev, skipDuplicates: !prev.skipDuplicates }))}
                        className={`p-2 rounded-lg border text-left transition-all ${
                          settings.skipDuplicates
                            ? 'border-cyan-400 bg-cyan-400/15 text-cyan-300'
                            : 'border-white/15 bg-black/50 text-white/60'
                        }`}
                      >
                        <div className="text-[9px] font-black uppercase flex items-center justify-between">
                          <span>NO DUPES</span>
                          <span>{settings.skipDuplicates ? 'ON' : 'OFF'}</span>
                        </div>
                        <div className="text-[8px] opacity-60 mt-0.5 truncate">Skip existing</div>
                      </button>

                      {/* Auto Encode Toggle */}
                      <button
                        type="button"
                        disabled={isRunning || settings.directSource}
                        onClick={() => setSettings(prev => ({ ...prev, autoEncode: !prev.autoEncode }))}
                        className={`p-2 rounded-lg border text-left transition-all disabled:opacity-35 ${
                          settings.autoEncode && !settings.directSource
                            ? 'border-orange-400 bg-orange-400/15 text-orange-300'
                            : 'border-white/15 bg-black/50 text-white/60'
                        }`}
                      >
                        <div className="text-[9px] font-black uppercase flex items-center justify-between">
                          <span>ENCODE</span>
                          <span>{settings.directSource ? 'N/A' : settings.autoEncode ? 'ON' : 'OFF'}</span>
                        </div>
                        <div className="text-[8px] opacity-60 mt-0.5 truncate">encode</div>
                      </button>

                      {/* 302 Pre-Resolve Toggle */}
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => setSettings(prev => ({ ...prev, resolve302: !prev.resolve302 }))}
                        className={`p-2 rounded-lg border text-left transition-all ${
                          settings.resolve302
                            ? 'border-purple-400 bg-purple-400/15 text-purple-300'
                            : 'border-white/15 bg-black/50 text-white/60'
                        }`}
                      >
                        <div className="text-[9px] font-black uppercase flex items-center justify-between">
                          <span className="flex items-center gap-0.5">
                            <GitBranch className="w-2.5 h-2.5" /> 302 URL
                          </span>
                          <span>{settings.resolve302 ? 'ON' : 'OFF'}</span>
                        </div>
                        <div className="text-[8px] opacity-60 mt-0.5 truncate">Resolve hop</div>
                      </button>
                    </div>
                  </div>

                  {/* Optional Bouquets Selection */}
                  {bouquets.length > 0 && (
                    <div className="lg:col-span-12 pt-2 border-t border-white/10">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[9px] uppercase font-bold text-white/65">
                          OPTIONAL BOUQUETS ({settings.bouquetIds.length} SELECTED)
                        </span>
                        {settings.bouquetIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSettings(prev => ({ ...prev, bouquetIds: [] }))}
                            className="text-[9px] uppercase text-red-400 hover:underline"
                          >
                            CLEAR
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                        {bouquets.map(b => {
                          const active = settings.bouquetIds.includes(b.id);
                          return (
                            <button
                              key={b.id}
                              type="button"
                              disabled={isRunning}
                              onClick={() =>
                                setSettings(prev => ({
                                  ...prev,
                                  bouquetIds: active
                                    ? prev.bouquetIds.filter(id => id !== b.id)
                                    : [...prev.bouquetIds, b.id]
                                }))
                              }
                              className={`px-2.5 py-1 rounded-md text-[10px] font-bold uppercase border transition-all ${
                                active
                                  ? 'border-emerald-400 bg-emerald-400 text-black'
                                  : 'border-white/15 bg-black/50 text-white/75 hover:border-white/40'
                              }`}
                            >
                              #{b.id} {b.bouquet_name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Media Type + Workflow Mode Switcher */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                {/* Media Type Tabs */}
                <div className="grid grid-cols-3 rounded-xl overflow-hidden border border-emerald-500/30 bg-[#040908]">
                  <button
                    type="button"
                    disabled={isRunning || isComparing}
                    onClick={() => handleSwitchMediaType('movie')}
                    className={`px-2 sm:px-3 py-2.5 text-[10px] sm:text-xs font-black uppercase flex items-center justify-center gap-1.5 transition-all ${
                      mediaType === 'movie' ? 'bg-emerald-400 text-black' : 'text-white/75 hover:text-emerald-300'
                    }`}
                  >
                    <Film className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">MOVIES</span>
                  </button>
                  <button
                    type="button"
                    disabled={isRunning || isComparing}
                    onClick={() => handleSwitchMediaType('series')}
                    className={`px-2 sm:px-3 py-2.5 text-[10px] sm:text-xs font-black uppercase flex items-center justify-center gap-1.5 transition-all border-x border-white/10 ${
                      mediaType === 'series' ? 'bg-cyan-400 text-black' : 'text-white/75 hover:text-cyan-300'
                    }`}
                  >
                    <Tv className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">SERIES</span>
                  </button>
                  <button
                    type="button"
                    disabled={isRunning || isComparing}
                    onClick={() => handleSwitchMediaType('live')}
                    className={`px-2 sm:px-3 py-2.5 text-[10px] sm:text-xs font-black uppercase flex items-center justify-center gap-1.5 transition-all ${
                      mediaType === 'live' ? 'bg-amber-400 text-black' : 'text-white/75 hover:text-amber-300'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">LIVE</span>
                  </button>
                </div>

                {/* Workflow Mode Switch */}
                <div className="grid grid-cols-2 rounded-xl overflow-hidden border border-cyan-400/35 bg-[#040908]">
                  <button
                    type="button"
                    disabled={isRunning || isComparing}
                    onClick={() => setWorkflowMode('import')}
                    className={`px-3 py-2.5 text-[10px] sm:text-xs font-black uppercase flex items-center justify-center gap-1.5 transition-all ${
                      workflowMode === 'import' ? 'bg-cyan-400 text-black' : 'text-cyan-300 hover:bg-cyan-400/10'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">1-CLICK IMPORT</span>
                  </button>
                  <button
                    type="button"
                    disabled={isRunning || isComparing}
                    onClick={() => {
                      if (selectedSourceCatIds.length > 0 && mappingRows.length === 0) {
                        openSmartWizardWithSelected();
                      } else {
                        setWorkflowMode('sync');
                        if (mappingRows.length === 0) handleAutoMatchSelectedCategories();
                      }
                    }}
                    className={`px-3 py-2.5 text-[10px] sm:text-xs font-black uppercase flex items-center justify-center gap-1.5 transition-all border-l border-cyan-400/25 ${
                      workflowMode === 'sync' ? 'bg-emerald-400 text-black' : 'text-emerald-300 hover:bg-emerald-400/10'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">
                      SMART LINK &amp; SYNC{mappingRows.length > 0 ? ` (${mappingRows.length})` : ''}
                    </span>
                  </button>
                </div>
              </div>

              {/* WORKFLOW A: SINGLE / MULTI-SELECT SOURCE -> 1-CLICK OR SMART LINK WIZARD */}
              {workflowMode === 'import' ? (
                <div className="space-y-3.5">
                  {/* Multi-Category Smart Link Prompt Card (when 2+ source categories selected!) */}
                  {selectedSourceCatIds.length >= 2 && (
                    <div className="rounded-2xl border border-emerald-400/60 bg-gradient-to-br from-[#082019] via-[#09161b] to-[#081312] p-3.5 sm:p-4 space-y-3 shadow-[0_0_24px_rgba(16,185,129,0.16)]">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="space-y-1">
                          <div className="text-xs sm:text-sm font-black uppercase text-white flex items-center gap-2">
                            <Sparkles className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                            <span>{selectedSourceCatIds.length} CATEGORIES SELECTED — SMART MATCH READY</span>
                          </div>
                          <p className="text-[10.5px] text-white/75 leading-snug">
                            Smart Wizard mein har category ko apni purani Corex category se link karein ya apni marzi ke naam se new category banayein — system hamesha yaad rakhega!
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={openSmartWizardWithSelected}
                          className="w-full sm:w-auto px-4 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black font-black uppercase text-xs flex items-center justify-center gap-2 flex-shrink-0 shadow-[0_0_20px_rgba(52,211,153,0.3)] transition-all"
                        >
                          <Link2 className="w-4 h-4" />
                          <span>MATCH &amp; SYNC {selectedSourceCatIds.length} CATS</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-black uppercase">
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
                          ✓ {selectedCatsBreakdown.saved} SAVED LINKED
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-300">
                          ⚡ {selectedCatsBreakdown.suggested} SIMILAR SUGGESTED
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-cyan-300">
                          + {selectedCatsBreakdown.unlinked} NEEDS LINK / NEW
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
                    {/* Left: Select Source Categories */}
                    <div className="rounded-xl border border-emerald-500/30 bg-[#0b1311] p-3 sm:p-4 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] sm:text-xs font-black uppercase text-white flex items-center gap-1.5">
                          <Layers className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                          <span>1. SOURCE CATEGORIES ({selectedSourceCatIds.length})</span>
                        </span>
                        {selectedSourceCatIds.length > 0 && (
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => setSelectedSourceCatIds([])}
                            className="text-[10px] font-bold uppercase text-red-400 hover:underline px-1.5 py-0.5"
                          >
                            CLEAR
                          </button>
                        )}
                      </div>

                      {/* Quick Select Controls for Bulk 32+ Selection */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isRunning || filteredSourceCategories.length === 0}
                          onClick={() =>
                            setSelectedSourceCatIds(
                              Array.from(
                                new Set([
                                  ...selectedSourceCatIds,
                                  ...filteredSourceCategories.map(c => String(c.category_id))
                                ])
                              )
                            )
                          }
                          className="px-2 py-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-[9.5px] font-black uppercase"
                        >
                          + SELECT SHOWN ({filteredSourceCategories.length})
                        </button>
                        {activeSavedLinksList.length > 0 && (
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() =>
                              setSelectedSourceCatIds(
                                activeSavedLinksList.map(x => String(x.sourceCat.category_id))
                              )
                            }
                            className="px-2 py-1 rounded-md border border-cyan-400/35 bg-cyan-400/10 hover:bg-cyan-400/20 text-cyan-300 text-[9.5px] font-black uppercase"
                          >
                            SAVED ({activeSavedLinksList.length})
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() =>
                            setSelectedSourceCatIds(
                              filteredSourceCategories
                                .filter(c => !savedLinksBySourceId.has(String(c.category_id)))
                                .map(c => String(c.category_id))
                            )
                          }
                          className="px-2 py-1 rounded-md border border-white/15 bg-white/5 hover:bg-white/10 text-white/75 text-[9.5px] font-black uppercase"
                        >
                          UNLINKED ONLY
                        </button>
                      </div>

                      <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-black/70 px-3 py-2">
                        <Search className="w-4 h-4 text-emerald-400/70 flex-shrink-0" />
                        <input
                          type="text"
                          value={sourceCatSearch}
                          onChange={e => setSourceCatSearch(e.target.value)}
                          placeholder="Search source category name or ID..."
                          className="bg-transparent w-full text-sm sm:text-xs text-white outline-none placeholder:text-white/40"
                        />
                        {sourceCatSearch && (
                          <button type="button" onClick={() => setSourceCatSearch('')} className="text-white/50 hover:text-white">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="max-h-60 sm:max-h-72 overflow-y-auto overscroll-contain space-y-1.5 pr-1">
                        {filteredSourceCategories.length === 0 ? (
                          <div className="py-10 text-center text-xs text-white/45 uppercase">
                            No {mediaType} categories in current login session
                          </div>
                        ) : (
                          filteredSourceCategories.map(cat => {
                            const cid = String(cat.category_id);
                            const isSelected = selectedSourceCatIds.includes(cid);
                            const count = sourceCountsByCat[cid] || 0;
                            const savedEntry = savedLinksBySourceId.get(cid);
                            const exactOnCorex = !savedEntry
                              ? corexCatByNormName.get(normalizeCategoryName(cat.category_name))
                              : undefined;
                            const fuzzyCandidate =
                              !savedEntry && !exactOnCorex && activeCorexCategories.length > 0
                                ? findBestCorexCategoryMatches(cat.category_name, activeCorexCategories, 70)[0]
                                : undefined;

                            return (
                              <button
                                key={cid}
                                type="button"
                                disabled={isRunning}
                                onClick={() => {
                                  const nextSelected = isSelected
                                    ? selectedSourceCatIds.filter(id => id !== cid)
                                    : [...selectedSourceCatIds, cid];
                                  setSelectedSourceCatIds(nextSelected);
                                  if (!isSelected && nextSelected.length === 1) {
                                    if (savedEntry) {
                                      setTargetCorexCatId(savedEntry.corexCat.id);
                                    } else if (exactOnCorex) {
                                      setTargetCorexCatId(exactOnCorex.id);
                                    } else if (fuzzyCandidate) {
                                      setTargetCorexCatId(fuzzyCandidate.category.id);
                                    }
                                  }
                                }}
                                className={`w-full min-h-[46px] px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-all ${
                                  isSelected
                                    ? 'border-emerald-400 bg-emerald-500/15 text-white'
                                    : 'border-white/10 bg-black/45 text-white/80 hover:border-white/25'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div
                                    className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 ${
                                      isSelected ? 'bg-emerald-400 border-emerald-400 text-black' : 'border-white/30'
                                    }`}
                                  >
                                    {isSelected && <Check className="w-3 h-3" />}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold truncate">{cat.category_name}</div>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                      <span className="text-[9px] text-white/45">#{cid}</span>
                                      {savedEntry ? (
                                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 text-[8.5px] font-black truncate max-w-[180px]">
                                          ✓ LINKED #{savedEntry.corexCat.id} ({savedEntry.corexCat.category_name})
                                        </span>
                                      ) : exactOnCorex ? (
                                        <span className="px-1.5 py-0.2 rounded bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 text-[8.5px] font-black">
                                          ON COREX #{exactOnCorex.id}
                                        </span>
                                      ) : fuzzyCandidate ? (
                                        <span className="px-1.5 py-0.2 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[8.5px] font-black">
                                          SIMILAR #{fuzzyCandidate.category.id} ({fuzzyCandidate.score}%)
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                </div>
                                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-black text-[10px] flex-shrink-0">
                                  {count.toLocaleString()}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Right: Select Target Corex Category + Smart Saved / Fuzzy Detection */}
                    <div className="rounded-xl border border-cyan-400/35 bg-[#091215] p-3 sm:p-4 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] sm:text-xs font-black uppercase text-white flex items-center gap-1.5">
                          <Server className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                          <span>2. TARGET COREX ({activeCorexCategories.length})</span>
                        </span>
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => {
                            setShowCreateCatBox(prev => {
                              const next = !prev;
                              if (next && !newCatName && primarySelectedSourceCat) {
                                setNewCatName(primarySelectedSourceCat.category_name);
                              }
                              return next;
                            });
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-cyan-400/55 bg-cyan-400/15 hover:bg-cyan-400 text-cyan-300 hover:text-black text-[10px] font-black uppercase flex items-center gap-1 transition-all"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          <span>NEW CAT</span>
                        </button>
                      </div>

                      {/* Smart Saved Link / Fuzzy Match / New Detection Banner */}
                      {primarySelectedSourceCat && !loadingMeta && (
                        primarySourceSavedLink ? (
                          <div className="p-2.5 rounded-xl border border-emerald-400/55 bg-emerald-500/12 space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[10px] font-black uppercase text-emerald-300 flex items-center gap-1.5">
                                  <BookmarkCheck className="w-3.5 h-3.5 flex-shrink-0" />
                                  <span>SAVED LINK FOR THIS LOGIN ID</span>
                                </div>
                                <div className="text-xs font-bold text-white truncate mt-0.5">
                                  {primarySourceSavedLink.corexCat.category_name}{' '}
                                  <span className="text-cyan-300">(#{primarySourceSavedLink.corexCat.id})</span>
                                  {primarySourceSavedLink.corexCat.count !== undefined && (
                                    <span className="text-white/60"> • {primarySourceSavedLink.corexCat.count} items</span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 flex-shrink-0">
                                {Number(targetCorexCatId) !== primarySourceSavedLink.corexCat.id && (
                                  <button
                                    type="button"
                                    onClick={() => setTargetCorexCatId(primarySourceSavedLink.corexCat.id)}
                                    className="px-2 py-1 rounded-lg bg-emerald-400 text-black text-[10px] font-black uppercase"
                                  >
                                    USE #{primarySourceSavedLink.corexCat.id}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleUnlinkSavedCategory(String(primarySelectedSourceCat.category_id))}
                                  className="p-1.5 rounded-lg border border-red-500/35 bg-red-500/10 text-red-300 hover:bg-red-500 hover:text-black"
                                  title="Unlink saved category"
                                >
                                  <Unlink className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : primaryFuzzyMatch ? (
                          <div className="p-2.5 rounded-xl border border-amber-400/55 bg-amber-500/10 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-[10px] font-black uppercase text-amber-300 flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 flex-shrink-0" />
                                  <span>
                                    {primaryFuzzyMatch.score === 100
                                      ? 'EXACT NAME FOUND ON COREX'
                                      : `SIMILAR CATEGORY FOUND (${primaryFuzzyMatch.score}% MATCH)`}
                                  </span>
                                </div>
                                <div className="text-xs font-bold text-white truncate mt-0.5">
                                  {primaryFuzzyMatch.category.category_name}{' '}
                                  <span className="text-cyan-300">(#{primaryFuzzyMatch.category.id})</span>
                                  {primaryFuzzyMatch.category.count !== undefined && (
                                    <span className="text-white/60"> • {primaryFuzzyMatch.category.count} items</span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  setTargetCorexCatId(primaryFuzzyMatch.category.id);
                                  await persistCategoryLinks([
                                    {
                                      sourceCatId: String(primarySelectedSourceCat.category_id),
                                      sourceCatName: primarySelectedSourceCat.category_name,
                                      corexCatId: primaryFuzzyMatch.category.id,
                                      corexCatName: primaryFuzzyMatch.category.category_name
                                    }
                                  ]);
                                  pushLog(
                                    'success',
                                    `Saved link: "${primarySelectedSourceCat.category_name}" → "${primaryFuzzyMatch.category.category_name}" (#${primaryFuzzyMatch.category.id}).`
                                  );
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-[10px] font-black uppercase flex-shrink-0"
                              >
                                ✓ LINK &amp; SAVE
                              </button>
                            </div>
                            <p className="text-[9.5px] text-white/65 leading-snug">
                              Agar naam alag rakha hua tha to &quot;LINK &amp; SAVE&quot; dabain — next login pe system khud match karega.
                            </p>
                          </div>
                        ) : (
                          <div className="p-2.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[10px] font-black uppercase text-cyan-300">
                                NOT LINKED ON COREX YET
                              </div>
                              <p className="text-[10px] text-white/70 truncate">
                                &quot;{primarySelectedSourceCat.category_name}&quot; — pick any existing category or create with custom name.
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <button
                                type="button"
                                disabled={creatingCat || isRunning}
                                onClick={() => handleCreateCategory(primarySelectedSourceCat.category_name)}
                                className="px-2.5 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-black text-[10px] font-black uppercase whitespace-nowrap disabled:opacity-50"
                              >
                                {creatingCat ? 'CREATING...' : '+ SAME NAME'}
                              </button>
                              <button
                                type="button"
                                disabled={creatingCat || isRunning}
                                onClick={() => {
                                  setNewCatName(primarySelectedSourceCat.category_name);
                                  setShowCreateCatBox(true);
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-cyan-400/50 bg-black/50 text-cyan-300 text-[10px] font-black uppercase whitespace-nowrap"
                              >
                                CUSTOM NAME
                              </button>
                            </div>
                          </div>
                        )
                      )}

                      {/* Create New Category Box with Duplicate Guard */}
                      {showCreateCatBox && (
                        <div className="p-2.5 rounded-xl border border-cyan-400/45 bg-cyan-950/30 space-y-2">
                          <div className="text-[9.5px] font-bold uppercase text-cyan-300">
                            CUSTOM CATEGORY NAME (WILL AUTO-SAVE LINK)
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={newCatName}
                              onChange={e => setNewCatName(e.target.value)}
                              placeholder={`Type any custom Corex ${mediaType} category name...`}
                              className="flex-1 rounded-lg bg-black/80 border border-cyan-400/40 px-3 py-2 text-sm sm:text-xs text-white outline-none focus:border-cyan-300"
                            />
                            <button
                              type="button"
                              disabled={creatingCat || !newCatName.trim() || Boolean(duplicateNewCatMatch)}
                              onClick={() => handleCreateCategory()}
                              className="px-3.5 py-2 rounded-lg bg-cyan-400 text-black text-[10px] font-black uppercase disabled:opacity-40"
                            >
                              {creatingCat ? '...' : 'CREATE'}
                            </button>
                          </div>
                          {duplicateNewCatMatch && (
                            <div className="flex items-center justify-between gap-2 p-2 rounded-lg border border-amber-400/50 bg-amber-500/15 text-[10px]">
                              <span className="text-amber-200 font-bold truncate">
                                Already exists: &quot;{duplicateNewCatMatch.category_name}&quot; (#{duplicateNewCatMatch.id})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setTargetCorexCatId(duplicateNewCatMatch.id);
                                  setShowCreateCatBox(false);
                                  setNewCatName('');
                                }}
                                className="px-2 py-1 rounded bg-amber-400 text-black font-black uppercase flex-shrink-0"
                              >
                                SELECT #{duplicateNewCatMatch.id}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-black/70 px-3 py-2">
                        <Search className="w-4 h-4 text-cyan-400/70 flex-shrink-0" />
                        <input
                          type="text"
                          value={corexCatSearch}
                          onChange={e => setCorexCatSearch(e.target.value)}
                          placeholder={`Search all ${activeCorexCategories.length} Corex ${mediaType} categories or ID...`}
                          className="bg-transparent w-full text-sm sm:text-xs text-white outline-none placeholder:text-white/40"
                        />
                        {corexCatSearch && (
                          <button type="button" onClick={() => setCorexCatSearch('')} className="text-white/50 hover:text-white">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="max-h-56 sm:max-h-64 overflow-y-auto overscroll-contain space-y-1.5 pr-1">
                        {filteredCorexCategories.length === 0 ? (
                          <div className="py-8 text-center text-xs text-white/45 uppercase">
                            {loadingMeta ? 'Loading Corex categories...' : 'No matching Corex categories found'}
                          </div>
                        ) : (
                          filteredCorexCategories.map(cat => {
                            const isSelected = Number(targetCorexCatId) === cat.id;
                            const isSavedTarget = primarySourceSavedLink?.corexCat.id === cat.id;
                            const isFuzzyTarget = !isSavedTarget && primaryFuzzyMatch?.category.id === cat.id;
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                disabled={isRunning}
                                onClick={() => setTargetCorexCatId(cat.id)}
                                className={`w-full min-h-[44px] px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-all ${
                                  isSelected
                                    ? 'border-cyan-400 bg-cyan-400/20 text-white shadow-[0_0_12px_rgba(34,211,238,0.15)]'
                                    : isSavedTarget
                                      ? 'border-emerald-400/55 bg-emerald-500/12 text-white hover:border-emerald-400'
                                      : isFuzzyTarget
                                        ? 'border-amber-400/50 bg-amber-500/10 text-white hover:border-amber-400'
                                        : 'border-white/10 bg-black/45 text-white/80 hover:border-white/25'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <div
                                    className={`w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 ${
                                      isSelected ? 'bg-cyan-400 border-cyan-400 text-black' : 'border-white/30'
                                    }`}
                                  >
                                    {isSelected && <Check className="w-2.5 h-2.5" />}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold truncate">{cat.category_name}</div>
                                    {isSavedTarget ? (
                                      <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-emerald-400/20 text-emerald-300 text-[8.5px] font-black uppercase">
                                        SAVED LINK
                                      </span>
                                    ) : isFuzzyTarget ? (
                                      <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 text-[8.5px] font-black uppercase">
                                        {primaryFuzzyMatch?.score === 100
                                          ? 'SAME NAME MATCH'
                                          : `SIMILAR (${primaryFuzzyMatch?.score}%)`}
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 flex-shrink-0 text-[10px]">
                                  <span className="px-2 py-0.5 rounded bg-cyan-400/15 text-cyan-300 font-black">
                                    #{cat.id}
                                  </span>
                                  {cat.count !== undefined && (
                                    <span className="text-white/55 font-bold">({cat.count})</span>
                                  )}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>

                      {/* Selected Target Summary + Save Link + Start Direct Import Button */}
                      <div className="mt-auto pt-1 space-y-2">
                        {selectedTargetCorexCat && (
                          <div className="px-3 py-2 rounded-lg bg-black/60 border border-cyan-400/30 text-[10px] text-white/80 flex items-center justify-between gap-2">
                            <span className="truncate">
                              TARGET: <strong className="text-cyan-300">{selectedTargetCorexCat.category_name}</strong>{' '}
                              <span className="text-white/50">#{selectedTargetCorexCat.id}</span>
                            </span>
                            {primarySelectedSourceCat &&
                              selectedSourceCatIds.length === 1 &&
                              primarySourceSavedLink?.corexCat.id !== selectedTargetCorexCat.id && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await persistCategoryLinks([
                                      {
                                        sourceCatId: String(primarySelectedSourceCat.category_id),
                                        sourceCatName: primarySelectedSourceCat.category_name,
                                        corexCatId: selectedTargetCorexCat.id,
                                        corexCatName: selectedTargetCorexCat.category_name
                                      }
                                    ]);
                                    pushLog(
                                      'success',
                                      `Saved link: "${primarySelectedSourceCat.category_name}" → "${selectedTargetCorexCat.category_name}" (#${selectedTargetCorexCat.id}).`
                                    );
                                  }}
                                  className="px-2 py-1 rounded bg-emerald-400/20 border border-emerald-400/50 text-emerald-300 hover:bg-emerald-400 hover:text-black font-black uppercase flex items-center gap-1 flex-shrink-0"
                                >
                                  <Link2 className="w-3 h-3" />
                                  <span>SAVE LINK</span>
                                </button>
                              )}
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={isRunning || selectedSourceCatIds.length === 0 || !targetCorexCatId}
                          onClick={handleStartDirectImport}
                          className="w-full py-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black font-black uppercase text-xs tracking-wide flex items-center justify-center gap-2 disabled:opacity-40 transition-all shadow-[0_0_24px_rgba(52,211,153,0.22)]"
                        >
                          <Upload className="w-4 h-4" />
                          <span>
                            IMPORT {selectedSourceTotalItems.toLocaleString()} {mediaType.toUpperCase()} TO COREX
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* WORKFLOW B: SMART LINK & MULTI-CATEGORY DIFF SYNC WIZARD */
                <div className="rounded-2xl border border-emerald-500/35 bg-[#0a1311] p-3 sm:p-4 space-y-3.5">
                  {/* Wizard Header + Top Actions */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/10 pb-3">
                    <div>
                      <h3 className="text-xs sm:text-sm font-black uppercase text-white flex items-center gap-2">
                        <Link2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                        <span>SMART LINK &amp; MULTI-CATEGORY SYNC ({mappingRows.length})</span>
                      </h3>
                      <p className="text-[10px] text-white/65 mt-0.5 leading-snug">
                        Purani categories ko link karein (bhale naam change ho) ya custom naam se new banayein — har link is login ID ke liye save hota rahega.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {wizardCounts.suggested > 0 && (
                        <button
                          type="button"
                          disabled={isRunning || isComparing}
                          onClick={handleApproveAllSuggested}
                          className="px-2.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-[10px] font-black uppercase flex items-center gap-1"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>APPROVE {wizardCounts.suggested} SUGGESTED</span>
                        </button>
                      )}
                      {activeSavedLinksList.length > 0 && (
                        <button
                          type="button"
                          disabled={isRunning || isComparing}
                          onClick={() => handleLoadSavedLinksAndCheck('review')}
                          className="px-2.5 py-2 rounded-lg border border-cyan-400/50 bg-cyan-400/10 hover:bg-cyan-400 text-cyan-300 hover:text-black text-[10px] font-black uppercase flex items-center gap-1"
                        >
                          <BookmarkCheck className="w-3.5 h-3.5" />
                          <span>SAVED ({activeSavedLinksList.length})</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isRunning || isComparing}
                        onClick={() => addMappingRow()}
                        className="px-2.5 py-2 rounded-lg border border-emerald-400/60 bg-emerald-400/10 hover:bg-emerald-400 text-emerald-300 hover:text-black text-[10px] font-black uppercase flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>ADD</span>
                      </button>
                    </div>
                  </div>

                  {/* Mobile-Friendly Filter Pills */}
                  {mappingRows.length > 0 && (
                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'all', label: 'ALL', count: wizardCounts.all, activeCls: 'bg-white text-black border-white' },
                          { id: 'linked', label: 'LINKED', count: wizardCounts.linked, activeCls: 'bg-emerald-400 text-black border-emerald-400' },
                          { id: 'suggested', label: 'SIMILAR', count: wizardCounts.suggested, activeCls: 'bg-amber-400 text-black border-amber-400' },
                          { id: 'unlinked', label: 'NEW', count: wizardCounts.unlinked, activeCls: 'bg-cyan-400 text-black border-cyan-400' }
                        ] as const
                      ).map(tab => {
                        const active = wizardFilter === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setWizardFilter(tab.id)}
                            className={`py-2 px-1.5 rounded-lg border text-[9.5px] sm:text-[10px] font-black uppercase transition-all ${
                              active ? tab.activeCls : 'border-white/15 bg-black/45 text-white/70 hover:border-white/35'
                            }`}
                          >
                            {tab.label} ({tab.count})
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Mobile-First Category Review Cards */}
                  <div className="space-y-2.5 max-h-[420px] overflow-y-auto overscroll-contain pr-1">
                    {filteredMappingRows.length === 0 ? (
                      <div className="py-10 text-center space-y-2">
                        <div className="text-xs text-white/55 uppercase">
                          {mappingRows.length === 0
                            ? 'Select categories in 1-CLICK IMPORT tab or tap ADD / SAVED above.'
                            : 'No categories in this filter tab.'}
                        </div>
                        {mappingRows.length === 0 && (
                          <button
                            type="button"
                            onClick={() => setWorkflowMode('import')}
                            className="px-3.5 py-2 rounded-lg border border-cyan-400/50 bg-cyan-400/15 text-cyan-300 text-[10px] font-black uppercase"
                          >
                            ← SELECT SOURCE CATEGORIES
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredMappingRows.map((row, idx) => {
                        const srcCat = activeSourceCategories.find(c => String(c.category_id) === row.sourceCatId);
                        const linkedCorexCat = row.corexCatId
                          ? activeCorexCategories.find(c => c.id === Number(row.corexCatId))
                          : null;
                        const isInlineCreating = inlineCreateRowId === row.rowId;
                        const isRowActive = row.status === 'comparing' || row.status === 'syncing';

                        return (
                          <div
                            key={row.rowId}
                            className={`p-3 rounded-xl border space-y-2.5 transition-all ${
                              isRowActive
                                ? 'border-cyan-400/70 bg-cyan-950/25 shadow-[0_0_16px_rgba(34,211,238,0.14)]'
                                : row.status === 'done'
                                  ? 'border-emerald-400/50 bg-emerald-950/20'
                                  : row.corexCatId
                                    ? 'border-emerald-500/30 bg-black/55'
                                    : row.suggestedCorexCatId
                                      ? 'border-amber-400/45 bg-amber-950/15'
                                      : 'border-white/15 bg-black/55'
                            }`}
                          >
                            {/* Card Top Header: Source Category + Status Pill + Remove */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                {srcCat ? (
                                  <>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[9.5px] font-black text-white/45">#{idx + 1}</span>
                                      <span className="text-xs sm:text-[13px] font-black text-white break-words">
                                        {srcCat.category_name}
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                      <span className="text-[9.5px] text-white/55 font-bold">
                                        SRC #{srcCat.category_id} • {sourceCountsByCat[row.sourceCatId] || 0}{' '}
                                        {mediaType.toUpperCase()}
                                      </span>
                                      {row.status === 'comparing' ? (
                                        <span className="px-1.5 py-0.5 rounded bg-cyan-400/20 text-cyan-300 text-[8.5px] font-black uppercase flex items-center gap-1">
                                          <Loader2 className="w-2.5 h-2.5 animate-spin" /> CHECKING
                                        </span>
                                      ) : row.status === 'syncing' ? (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-black text-[8.5px] font-black uppercase flex items-center gap-1">
                                          <Loader2 className="w-2.5 h-2.5 animate-spin" /> SYNCING
                                        </span>
                                      ) : row.status === 'done' ? (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-400/25 text-emerald-300 text-[8.5px] font-black uppercase">
                                          ✓ SYNCED
                                        </span>
                                      ) : row.corexCatId ? (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[8.5px] font-black uppercase">
                                          {row.linkSource === 'saved' ? '✓ SAVED LINK' : 'LINKED'}
                                        </span>
                                      ) : row.suggestedCorexCatId ? (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-400/20 border border-amber-400/45 text-amber-300 text-[8.5px] font-black uppercase">
                                          {row.matchScore || 75}% MATCH
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-white/65 text-[8.5px] font-black uppercase">
                                          UNLINKED
                                        </span>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <select
                                    value={row.sourceCatId}
                                    disabled={isRunning || isComparing}
                                    onChange={e => {
                                      const sid = e.target.value;
                                      const picked = activeSourceCategories.find(c => String(c.category_id) === sid);
                                      if (!picked) {
                                        updateMappingRow(row.rowId, { sourceCatId: '', corexCatId: '', status: 'idle' });
                                        return;
                                      }
                                      const [smartRow] = buildSmartRowsForSourceCategories([picked]);
                                      updateMappingRow(row.rowId, {
                                        sourceCatId: sid,
                                        corexCatId: smartRow.corexCatId,
                                        linkSource: smartRow.linkSource,
                                        matchScore: smartRow.matchScore,
                                        suggestedCorexCatId: smartRow.suggestedCorexCatId,
                                        suggestedCorexName: smartRow.suggestedCorexName,
                                        sourceCount: smartRow.sourceCount,
                                        corexCount: smartRow.corexCount,
                                        status: 'idle'
                                      });
                                    }}
                                    className="w-full rounded-lg bg-black border border-emerald-500/40 px-2.5 py-2 text-xs text-white outline-none"
                                  >
                                    <option value="">-- Pick Source Category --</option>
                                    {activeSourceCategories.map(c => (
                                      <option key={c.category_id} value={String(c.category_id)}>
                                        [#{c.category_id}] {c.category_name} ({sourceCountsByCat[String(c.category_id)] || 0})
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>

                              <button
                                type="button"
                                disabled={isRunning || isComparing}
                                onClick={() => removeMappingRow(row.rowId)}
                                className="p-1.5 rounded-lg border border-red-500/25 text-red-400/80 hover:bg-red-500 hover:text-black transition-all disabled:opacity-35 flex-shrink-0"
                                title="Remove from sync list"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {/* Card Link Target Area */}
                            {row.sourceCatId && (
                              <>
                                {linkedCorexCat ? (
                                  <div className="rounded-lg border border-cyan-400/35 bg-cyan-950/25 px-2.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <div className="min-w-0 flex items-center gap-2">
                                      <ArrowRight className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
                                      <div className="min-w-0">
                                        <div className="text-xs font-bold text-cyan-200 truncate">
                                          {linkedCorexCat.category_name}
                                        </div>
                                        <div className="text-[9.5px] text-white/60">
                                          COREX #{linkedCorexCat.id}
                                          {linkedCorexCat.count !== undefined ? ` • ${linkedCorexCat.count} items` : ''}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-shrink-0">
                                      <button
                                        type="button"
                                        disabled={isRunning || isComparing}
                                        onClick={() => {
                                          setPickerSearch('');
                                          setPickerRowId(row.rowId);
                                        }}
                                        className="px-2.5 py-1.5 rounded-lg border border-cyan-400/45 bg-black/50 hover:bg-cyan-400 text-cyan-300 hover:text-black text-[9.5px] font-black uppercase"
                                      >
                                        CHANGE
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isRunning || isComparing}
                                        onClick={() => handleUnlinkSavedCategory(row.sourceCatId, row.rowId)}
                                        className="px-2 py-1.5 rounded-lg border border-red-500/35 bg-red-500/10 hover:bg-red-500 text-red-300 hover:text-black text-[9.5px] font-black uppercase flex items-center gap-1"
                                        title="Unlink this category"
                                      >
                                        <Unlink className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                ) : row.suggestedCorexCatId && row.suggestedCorexName && !isInlineCreating ? (
                                  <div className="rounded-lg border border-amber-400/45 bg-amber-500/10 p-2.5 space-y-2">
                                    <div className="text-[10px] text-amber-200 font-bold leading-snug">
                                      SIMILAR ON COREX ({row.matchScore || 75}%):{' '}
                                      <span className="text-white">{row.suggestedCorexName}</span>{' '}
                                      <span className="text-cyan-300">(#{row.suggestedCorexCatId})</span>
                                    </div>
                                    <div className="grid grid-cols-3 gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isRunning || isComparing}
                                        onClick={() => {
                                          const cObj = activeCorexCategories.find(c => c.id === row.suggestedCorexCatId);
                                          if (cObj) void handleLinkRowToCorex(row, cObj);
                                        }}
                                        className="py-2 px-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-[9.5px] font-black uppercase text-center"
                                      >
                                        ✓ LINK &amp; SAVE
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isRunning || isComparing}
                                        onClick={() => {
                                          setPickerSearch('');
                                          setPickerRowId(row.rowId);
                                        }}
                                        className="py-2 px-2 rounded-lg border border-cyan-400/45 bg-black/55 text-cyan-300 text-[9.5px] font-black uppercase text-center"
                                      >
                                        PICK OTHER
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isRunning || isComparing}
                                        onClick={() => {
                                          setInlineCreateRowId(row.rowId);
                                          setInlineCreateName(srcCat?.category_name || '');
                                        }}
                                        className="py-2 px-2 rounded-lg border border-emerald-400/45 bg-black/55 text-emerald-300 text-[9.5px] font-black uppercase text-center"
                                      >
                                        + NEW CAT
                                      </button>
                                    </div>
                                  </div>
                                ) : !isInlineCreating ? (
                                  <div className="grid grid-cols-2 gap-2">
                                    <button
                                      type="button"
                                      disabled={isRunning || isComparing}
                                      onClick={() => {
                                        setPickerSearch('');
                                        setPickerRowId(row.rowId);
                                      }}
                                      className="py-2.5 px-2.5 rounded-lg border border-cyan-400/50 bg-cyan-400/12 hover:bg-cyan-400 text-cyan-200 hover:text-black text-[10px] font-black uppercase flex items-center justify-center gap-1.5 transition-all"
                                    >
                                      <Search className="w-3.5 h-3.5 flex-shrink-0" />
                                      <span>LINK EXISTING</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isRunning || isComparing}
                                      onClick={() => {
                                        setInlineCreateRowId(row.rowId);
                                        setInlineCreateName(srcCat?.category_name || '');
                                      }}
                                      className="py-2.5 px-2.5 rounded-lg border border-emerald-400/50 bg-emerald-400/12 hover:bg-emerald-400 text-emerald-200 hover:text-black text-[10px] font-black uppercase flex items-center justify-center gap-1.5 transition-all"
                                    >
                                      <FolderPlus className="w-3.5 h-3.5 flex-shrink-0" />
                                      <span>+ CREATE NEW</span>
                                    </button>
                                  </div>
                                ) : null}

                                {/* Inline Custom-Name New Category Creator */}
                                {isInlineCreating && (
                                  <div className="p-2.5 rounded-lg border border-emerald-400/50 bg-emerald-950/30 space-y-2">
                                    <div className="text-[9.5px] font-black uppercase text-emerald-300">
                                      NEW COREX CATEGORY NAME (APNI MARZI KA NAAM RAKHEIN)
                                    </div>
                                    <input
                                      type="text"
                                      value={inlineCreateName}
                                      onChange={e => setInlineCreateName(e.target.value)}
                                      placeholder="Type custom Corex category name..."
                                      className="w-full rounded-lg bg-black/80 border border-emerald-400/40 px-3 py-2 text-xs text-white outline-none focus:border-emerald-300"
                                      autoFocus
                                    />
                                    {duplicateInlineCatMatch && (
                                      <div className="flex items-center justify-between gap-2 p-2 rounded-lg border border-amber-400/50 bg-amber-500/15 text-[10px]">
                                        <span className="text-amber-200 font-bold truncate">
                                          Already exists: &quot;{duplicateInlineCatMatch.category_name}&quot; (#{duplicateInlineCatMatch.id})
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => void handleLinkRowToCorex(row, duplicateInlineCatMatch)}
                                          className="px-2 py-1 rounded bg-amber-400 text-black font-black uppercase flex-shrink-0"
                                        >
                                          LINK #{duplicateInlineCatMatch.id}
                                        </button>
                                      </div>
                                    )}
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={inlineCreating || !inlineCreateName.trim()}
                                        onClick={() => handleInlineCreateAndLink(row)}
                                        className="flex-1 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black text-[10px] font-black uppercase disabled:opacity-40"
                                      >
                                        {inlineCreating ? 'CREATING...' : 'CREATE & SAVE LINK'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setInlineCreateRowId(null);
                                          setInlineCreateName('');
                                        }}
                                        className="px-3 py-2 rounded-lg border border-white/20 text-white/75 text-[10px] font-bold uppercase"
                                      >
                                        CANCEL
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </>
                            )}

                            {/* Side-by-Side Diff & Live Sync Result Strip */}
                            {row.status !== 'idle' && (
                              <div className="pt-2 border-t border-white/10 space-y-1.5">
                                {row.status === 'comparing' ? (
                                  <div className="text-[10.5px] text-cyan-300 font-bold flex items-center gap-1.5">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>Checking Source vs Corex items...</span>
                                  </div>
                                ) : row.status === 'error' ? (
                                  <div className="text-[10.5px] text-red-400 font-bold">{row.errorMsg}</div>
                                ) : (
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="px-2 py-0.5 rounded bg-white/10 text-white font-bold">
                                        SRC: {row.sourceCount}
                                      </span>
                                      <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-bold">
                                        COREX: {row.corexCount}
                                      </span>
                                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 font-black">
                                        {mediaType === 'series'
                                          ? `+${row.missingCount} NEW • ${row.existingSeriesCount || 0} CHECK EPS`
                                          : row.missingCount > 0
                                            ? `+${row.missingCount} MISSING`
                                            : '✓ UP TO DATE'}
                                      </span>
                                    </div>
                                    {(row.status === 'syncing' || row.status === 'done') && (
                                      <div className="flex items-center gap-1.5 text-emerald-300 font-black">
                                        {row.status === 'syncing' ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <CheckCircle2 className="w-3.5 h-3.5" />
                                        )}
                                        <span>
                                          +{row.uploadedCount}
                                          {mediaType === 'series' && row.episodesUploadedCount > 0
                                            ? ` (+${row.episodesUploadedCount} EP)`
                                            : ''}{' '}
                                          • SKIP {row.skippedCount}
                                          {row.failedCount > 0 ? ` • ERR ${row.failedCount}` : ''}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Step 1 Compare + Step 2 Upload Actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={isRunning || isComparing || wizardCounts.linked === 0}
                      onClick={() => handleCompareMappings()}
                      className="py-3.5 rounded-xl border border-cyan-400 bg-cyan-400/15 hover:bg-cyan-400 text-cyan-300 hover:text-black font-black uppercase text-xs flex items-center justify-center gap-2 disabled:opacity-40 transition-all"
                    >
                      {isComparing ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitCompare className="w-4 h-4" />}
                      <span>
                        {isComparing
                          ? 'SCANNING...'
                          : `1. SCAN / COMPARE (${wizardCounts.linked})`}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isRunning || isComparing || wizardCounts.linked === 0}
                      onClick={async () => {
                        if (wizardCounts.compared > 0) {
                          await handleRunSmartSync();
                        } else {
                          const compared = await handleCompareMappings();
                          if (compared.some(r => r.status === 'compared')) {
                            await handleRunSmartSync(compared);
                          }
                        }
                      }}
                      className="py-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-black font-black uppercase text-xs flex items-center justify-center gap-2 disabled:opacity-40 transition-all shadow-[0_0_24px_rgba(52,211,153,0.28)]"
                    >
                      <Upload className="w-4 h-4" />
                      <span>
                        {wizardCounts.compared > 0
                          ? `2. UPLOAD MISSING TO COREX (${wizardCounts.compared})`
                          : `⚡ SCAN & UPLOAD ALL (${wizardCounts.linked})`}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Collapsible Full Activity Console */}
              {uploadLogs.length > 0 && (!showLiveHero || showFullLog) && (
                <div className="rounded-xl border border-white/12 bg-black/75 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[9px] uppercase text-white/55 font-bold">
                    <span>COREX UPLOAD TERMINAL LOG ({uploadLogs.length})</span>
                    <button type="button" onClick={() => setUploadLogs([])} className="hover:text-white px-1">
                      CLEAR
                    </button>
                  </div>
                  <div className="max-h-40 overflow-y-auto overscroll-contain space-y-1 text-[10px] leading-relaxed">
                    {uploadLogs.map(item => (
                      <div
                        key={item.id}
                        className={
                          item.level === 'success'
                            ? 'text-emerald-300'
                            : item.level === 'skip'
                              ? 'text-amber-300/90'
                              : item.level === 'error'
                                ? 'text-red-400'
                                : 'text-cyan-300/85'
                        }
                      >
                        <span className="opacity-50 mr-1.5">[{item.time}]</span>
                        <span>{item.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* MOBILE BOTTOM-SHEET SEARCHABLE COREX CATEGORY PICKER DRAWER */}
        {pickerActiveRow && (
          <div className="absolute inset-0 z-30 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="w-full sm:max-w-lg max-h-[85dvh] bg-[#081314] border-t sm:border border-cyan-400/50 rounded-t-2xl sm:rounded-2xl shadow-[0_0_40px_rgba(34,211,238,0.25)] flex flex-col overflow-hidden">
              {/* Drawer Header */}
              <div className="px-4 py-3 border-b border-white/10 bg-[#050d0e] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-black uppercase text-cyan-300">
                    PICK COREX CATEGORY TO LINK &amp; SAVE
                  </div>
                  <div className="text-xs font-black text-white truncate mt-0.5">
                    {pickerSourceCat ? pickerSourceCat.category_name : `#${pickerActiveRow.sourceCatId}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPickerRowId(null);
                    setPickerSearch('');
                  }}
                  className="w-8 h-8 rounded-lg border border-white/15 bg-white/5 text-white/75 hover:text-white flex items-center justify-center flex-shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Search Input */}
              <div className="p-3 border-b border-white/10">
                <div className="flex items-center gap-2 rounded-xl border border-cyan-400/40 bg-black/75 px-3 py-2.5">
                  <Search className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={e => setPickerSearch(e.target.value)}
                    placeholder={`Search ${activeCorexCategories.length} Corex categories or #ID...`}
                    className="bg-transparent w-full text-sm sm:text-xs text-white outline-none placeholder:text-white/40"
                    autoFocus
                  />
                  {pickerSearch && (
                    <button type="button" onClick={() => setPickerSearch('')} className="text-white/50 hover:text-white">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Suggested + All Corex Categories List */}
              <div className="flex-1 overflow-y-auto overscroll-contain p-3 space-y-2">
                {!pickerSearch.trim() && pickerSuggestedCandidates.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[9.5px] font-black uppercase text-amber-300 px-1 flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      <span>BEST MATCHING COREX CATEGORIES</span>
                    </div>
                    {pickerSuggestedCandidates.map(cand => (
                      <button
                        key={`sug_${cand.category.id}`}
                        type="button"
                        onClick={() => void handleLinkRowToCorex(pickerActiveRow, cand.category)}
                        className="w-full min-h-[46px] px-3 py-2 rounded-xl border border-amber-400/50 bg-amber-500/12 hover:bg-amber-400/20 text-left flex items-center justify-between gap-2 transition-all"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{cand.category.category_name}</div>
                          <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 text-[8.5px] font-black">
                            {cand.score}% SIMILAR MATCH
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0 text-[10px]">
                          <span className="px-2 py-0.5 rounded bg-cyan-400/20 text-cyan-300 font-black">
                            #{cand.category.id}
                          </span>
                          {cand.category.count !== undefined && (
                            <span className="text-white/60 font-bold">({cand.category.count})</span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-[9.5px] font-black uppercase text-white/50 px-1">
                    {pickerSearch.trim() ? 'SEARCH RESULTS' : `ALL COREX ${mediaType.toUpperCase()} CATEGORIES`}
                  </div>
                  {pickerFilteredCorexList.length === 0 ? (
                    <div className="py-8 text-center text-xs text-white/45 uppercase">
                      No matching Corex categories found
                    </div>
                  ) : (
                    pickerFilteredCorexList.map(cat => {
                      const isCurrent = Number(pickerActiveRow.corexCatId) === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => void handleLinkRowToCorex(pickerActiveRow, cat)}
                          className={`w-full min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                            isCurrent
                              ? 'border-cyan-400 bg-cyan-400/20 text-white'
                              : 'border-white/10 bg-black/50 text-white/85 hover:border-cyan-400/50'
                          }`}
                        >
                          <span className="text-xs font-bold truncate">{cat.category_name}</span>
                          <div className="flex items-center gap-1.5 flex-shrink-0 text-[10px]">
                            <span className="px-2 py-0.5 rounded bg-cyan-400/15 text-cyan-300 font-black">
                              #{cat.id}
                            </span>
                            {cat.count !== undefined && (
                              <span className="text-white/55 font-bold">({cat.count})</span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Drawer Footer: Switch to Custom New Category */}
              <div className="p-3 border-t border-white/10 bg-[#050d0e]">
                <button
                  type="button"
                  onClick={() => {
                    const rowId = pickerActiveRow.rowId;
                    const defaultName = pickerSourceCat?.category_name || '';
                    setPickerRowId(null);
                    setPickerSearch('');
                    setInlineCreateRowId(rowId);
                    setInlineCreateName(defaultName);
                  }}
                  className="w-full py-2.5 rounded-xl border border-emerald-400/50 bg-emerald-500/15 hover:bg-emerald-400 text-emerald-300 hover:text-black text-[10.5px] font-black uppercase flex items-center justify-center gap-1.5 transition-all"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>+ CREATE NEW COREX CATEGORY WITH CUSTOM NAME</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
};
