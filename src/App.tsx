/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Terminal, 
  Search, 
  Download, 
  Film, 
  Tv, 
  Activity, 
  Home, 
  Cpu, 
  Monitor, 
  Skull, 
  Eye, 
  ChevronRight,
  Loader2,
  RefreshCcw,
  Zap,
  Filter,
  Lock,
  User,
  Globe,
  ArrowRight,
  BarChart3,
  Clock,
  Layers,
  Bell,
  Radio,
  Image as ImageIcon,
  ExternalLink,
  Shield,
  ShieldCheck,
  ShieldAlert,
  FileWarning,
  Database,
  X,
  Copy,
  QrCode,
  Key,
  Plus,
  FileText,
  ChevronLeft,
  ArrowLeft,
  Folder,
  Type,
  Hash,
  GitBranch,
  Pencil,
  Trash2,
  Check,
  Upload
} from 'lucide-react';
import { XtreamService } from './lib/xtreamService';
import JSZip from 'jszip';
import { XtreamAuth, XtreamCategory, XtreamStream, XtreamSeries, XtreamSeriesInfo, XtreamEpisode, M3UEntry, M3UPlaylist } from './types';
import { copyToClipboard, parseM3U } from './lib/m3uParser';
import { normalizeImageUrl, handleImageFallbackError } from './lib/imageUtils';
import { fetchApiData, resolveDirectMediaUrl, resolveDirectMediaUrlsBatch } from './services/proxyEngine';
import { MergerService, MergedSeriesItem } from './services/mergerService';
import { PosterGenerator } from './services/posterGenerator';
import { MasterSyncService, SyncReport } from './services/masterSyncService';
import { auth as fbAuth, db } from './lib/firebase';
import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { doc, updateDoc, collection, addDoc, getDocs, query, deleteDoc, limit } from 'firebase/firestore';

import { HackingLoader } from './components/HackingLoader';
import { RecentPosterModal } from './components/RecentPosterModal';
import { LiveCenterScannerModal } from './components/LiveCenterScannerModal';
import { CategoryIdPickerModal, CategoryPickerTab } from './components/CategoryIdPickerModal';
import { CorexUploadModal } from './components/CorexUploadModal';
import { CorexMediaType } from './services/corexService';
import { sequenceItemsWithGrouping, smartChunkGroupedItems } from './lib/titleGrouping';
import dragonEmblemUrl from './assets/images/dragon_vip_emblem_1798314918795.jpg';

type AuthMode = 'gateway' | 'xtream' | 'm3u' | 'admin' | 'master';

export default function App() {
  const [authMode, setAuthMode] = useState<AuthMode>('gateway');
  const [adminPass, setAdminPass] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [adminKeys, setAdminKeys] = useState<{id: string, key: string, createdAt: any, updatedAt?: string}[]>([]);
  const [isAdminSession, setIsAdminSession] = useState(false);
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editingKeyValue, setEditingKeyValue] = useState('');
  const [isUpdatingKey, setIsUpdatingKey] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [copiedAdminKeyId, setCopiedAdminKeyId] = useState<string | null>(null);
  const cloudDbReachableRef = useRef<'unknown' | 'online' | 'offline'>('unknown');
  
  const [auth, setAuth] = useState<XtreamAuth>({ 
    url: '', 
    username: '', 
    password: '' 
  });

  const [exportAuth] = useState<XtreamAuth>({
    url: 'https://sjstorestar4k.store',
    username: 'mXoK4b6xEf',
    password: 'immaculate5visit'
  });

  const adminAuth: XtreamAuth = {
    url: 'https://sjstorestar4k.store',
    username: '928373838', 
    password: '827338833'
  };

  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loginProgress, setLoginProgress] = useState(0);
  const [loadingStep, setLoadingStep] = useState('');
  const [isGeneratingKey, setIsGeneratingKey] = useState(false);
  const [customKeyName, setCustomKeyName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [vodCats, setVodCats] = useState<XtreamCategory[]>([]);
  const [seriesCats, setSeriesCats] = useState<XtreamCategory[]>([]);
  const [liveCats, setLiveCats] = useState<XtreamCategory[]>([]);
  const [currentStreams, setCurrentStreams] = useState<XtreamStream[]>([]);
  const [currentSeries, setCurrentSeries] = useState<XtreamSeries[]>([]);
  const [currentLive, setCurrentLive] = useState<XtreamStream[]>([]);
  
  // Data extraction checkboxes: Movies, Web Series, Live TV
  const [syncScope, setSyncScope] = useState<{ movies: boolean; series: boolean; live: boolean }>({
    movies: true,
    series: true,
    live: true
  });
  
  const [currentView, setCurrentView] = useState<'home' | 'movies' | 'series' | 'live' | 'admin_panel'>('home');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categorySearchQuery, setCategorySearchQuery] = useState('');
  const [logs, setLogs] = useState<string[]>(['[SYS] NEURAL INTERFACE ONLINE...']);
  const [renderLimit, setRenderLimit] = useState(100);
  const [showMobileCats, setShowMobileCats] = useState(false);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  
  const [selectedSeriesForDetail, setSelectedSeriesForDetail] = useState<XtreamSeries | null>(null);
  const [selectedMediaDetail, setSelectedMediaDetail] = useState<{ item: XtreamStream | XtreamSeries, type: 'movie' | 'series' | 'live' } | null>(null);
  const [sortBy, setSortBy] = useState<'top_added' | 'old_added' | 'alphabetical'>('top_added');

  // Direct Source Extraction Option (Resolves 302 redirects to actual CDN source URLs)
  const [resolveDirectSource, setResolveDirectSource] = useState(false);

  // M3U Data Mode State
  const [isM3UMode, setIsM3UMode] = useState(false);
  const [m3uPlaylist, setM3uPlaylist] = useState<M3UPlaylist | null>(null);

  // Multi-Series Merger State
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedSeries, setSelectedSeries] = useState<Map<number, XtreamSeries>>(new Map());
  const [episodeRegistry, setEpisodeRegistry] = useState<Map<number, number>>(new Map());
  const [iconRegistry, setIconRegistry] = useState<Map<number, string>>(new Map());
  const [showMergerModal, setShowMergerModal] = useState(false);

  // Time-Based Hourly Poster Generation State
  const [showRecentPosterModal, setShowRecentPosterModal] = useState(false);
  const [recentPosterInitialType, setRecentPosterInitialType] = useState<'movie' | 'series'>('series');

  const openRecentPosterGenerator = (type: 'movie' | 'series' = 'series') => {
    setRecentPosterInitialType(type);
    setShowRecentPosterModal(true);
  };

  // Universal Center-Link Redirect Scanner State (Live TV, Movies, Web Series)
  const [showCenterScanner, setShowCenterScanner] = useState(false);
  const [centerScannerMediaType, setCenterScannerMediaType] = useState<'live' | 'movies' | 'series'>('live');
  const [centerScannerCatId, setCenterScannerCatId] = useState<string | null>(null);

  const openCenterScanner = (
    mediaType: 'live' | 'movies' | 'series' = 'live',
    catId: string | null = null
  ) => {
    setCenterScannerMediaType(mediaType);
    setCenterScannerCatId(catId);
    setShowCenterScanner(true);
  };

  // Multi-Select Category ID Picker State (Movies, Web Series, Both, Live)
  const [showCategoryIdPicker, setShowCategoryIdPicker] = useState(false);
  const [categoryPickerInitialTab, setCategoryPickerInitialTab] = useState<CategoryPickerTab>('both');

  const openCategoryIdPicker = (tab: CategoryPickerTab = 'both') => {
    setCategoryPickerInitialTab(tab);
    setShowCategoryIdPicker(true);
  };

  // Password-Protected Corex Server Upload & Multi-Category Smart Sync State
  const [showCorexModal, setShowCorexModal] = useState(false);
  const [corexInitialMediaType, setCorexInitialMediaType] = useState<CorexMediaType>('movie');
  const [corexInitialCatId, setCorexInitialCatId] = useState<string | null>(null);
  const [corexSessionToken, setCorexSessionToken] = useState<string | null>(null);

  const openCorexUpload = (
    mediaType: CorexMediaType = 'movie',
    catId: string | null = null
  ) => {
    setCorexInitialMediaType(mediaType);
    setCorexInitialCatId(catId && catId !== 'all' && catId !== 'recently_added' ? catId : null);
    setShowCorexModal(true);
  };

  // Global Sync Results
  const [activeSyncReport, setActiveSyncReport] = useState<{ report: SyncReport, name: string } | null>(null);
  const [syncProgress, setSyncProgress] = useState<{ active: boolean; step: string; details: string; name: string }>({ active: false, step: '', details: '', name: '' });

  const simulateProgress = async (steps: { msg: string, delay: number, weight: number }[]) => {
    let current = loginProgress;
    for (const step of steps) {
      setLoadingStep(step.msg);
      const iterations = Math.max(1, step.delay / 20);
      const inc = step.weight / iterations;

      for (let i = 0; i < iterations; i++) {
        current += inc;
        setLoginProgress(Math.min(Math.round(current), 95));
        await new Promise(r => setTimeout(r, 20));
      }
    }
  };

  const finalizeLoading = async () => {
    setLoadingStep('SYSTEM_READY_INITIALIZING');
    setLoginProgress(100);
    await new Promise(r => setTimeout(r, 1200)); 
    setLoading(false);
  };

  const xtream = useMemo(() => {
    if (!isLoggedIn || isM3UMode) return null;
    return new XtreamService(auth);
  }, [isLoggedIn, auth, isM3UMode]);

  const addLog = useCallback((msg: string) => {
    setLogs(prev => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 30));
  }, []);

  const isCloudTransientOrServiceError = (err: unknown): boolean => {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    return (
      msg.includes('firestore_timeout') ||
      msg.includes('permission denied on the service') ||
      msg.includes('the client is offline') ||
      msg.includes('unavailable') ||
      msg.includes('network') ||
      msg.includes('failed-precondition') ||
      msg.includes('resource-exhausted')
    );
  };

  const logFirestoreFailure = (err: unknown, operationType: 'create' | 'update' | 'delete' | 'list' | 'get' | 'write', path: string) => {
    if (isCloudTransientOrServiceError(err)) {
      return;
    }
    const info = {
      error: err instanceof Error ? err.message : String(err),
      operationType,
      path,
      authInfo: {
        userId: fbAuth.currentUser?.uid || null,
        isAnonymous: fbAuth.currentUser?.isAnonymous ?? null
      }
    };
    console.error('Firestore Error:', JSON.stringify(info));
  };

  const LOCAL_KEYS_STORAGE = 'ns_license_keys_vault_v1';
  const LOCAL_KEYS_INIT_FLAG = 'ns_license_keys_initialized_v1';

  const withFirestoreTimeout = async <T,>(promise: Promise<T>, ms = 3500): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), ms);
    });
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      clearTimeout(timer!);
    }
  };

  useEffect(() => {
    let active = true;
    const probeCloudDb = async () => {
      try {
        await withFirestoreTimeout(
          getDocs(query(collection(db, 'license_keys'), limit(1))),
          2500
        );
        if (active) {
          cloudDbReachableRef.current = 'online';
        }
      } catch (err) {
        if (active) {
          cloudDbReachableRef.current = 'offline';
        }
        logFirestoreFailure(err, 'list', 'license_keys');
      }
    };
    void probeCloudDb();
    return () => {
      active = false;
    };
  }, []);

  const readLocalKeys = (): { id: string; key: string; createdAt: string; updatedAt?: string }[] => {
    try {
      const initialized = localStorage.getItem(LOCAL_KEYS_INIT_FLAG);
      const raw = localStorage.getItem(LOCAL_KEYS_STORAGE);
      if (!initialized && !raw) {
        const defaultVault = [
          { id: 'local_filex', key: 'FILEX', createdAt: new Date().toISOString() }
        ];
        localStorage.setItem(LOCAL_KEYS_STORAGE, JSON.stringify(defaultVault));
        localStorage.setItem(LOCAL_KEYS_INIT_FLAG, '1');
        return defaultVault;
      }
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [{ id: 'local_filex', key: 'FILEX', createdAt: new Date().toISOString() }];
    }
  };

  const writeLocalKeys = (keys: { id: string; key: string; createdAt: any; updatedAt?: string }[]) => {
    try {
      localStorage.setItem(LOCAL_KEYS_STORAGE, JSON.stringify(keys));
      localStorage.setItem(LOCAL_KEYS_INIT_FLAG, '1');
    } catch {
      // ignore storage write failures
    }
  };

  const checkAccessKey = async (): Promise<boolean> => {
    const trimmedKey = accessKey.trim();
    if (!trimmedKey) {
      setError('ACCESS_DENIED: TERMINAL_KEY_REQUIRED');
      addLog('SECURITY_ALERT: ACCESS_KEY_MISSING');
      return false;
    }

    const normalizedInput = trimmedKey.toUpperCase();

    if (cloudDbReachableRef.current !== 'offline') {
      try {
        const q = query(collection(db, 'license_keys'), limit(100));
        const querySnapshot = await withFirestoreTimeout(getDocs(q), 3500);
        cloudDbReachableRef.current = 'online';

        if (!querySnapshot.empty) {
          const cloudKeys = querySnapshot.docs.map(d => ({
            id: d.id,
            key: String((d.data() as any).key || ''),
            createdAt: (d.data() as any).createdAt || '',
            updatedAt: (d.data() as any).updatedAt
          }));
          writeLocalKeys(cloudKeys);

          const matched = cloudKeys.some(k => k.key.trim().toUpperCase() === normalizedInput);
          if (!matched) {
            setError('ACCESS_DENIED: INVALID_TERMINAL_KEY');
            addLog('SECURITY_ALERT: INVALID_TERMINAL_KEY_DETECTED');
            return false;
          }
          addLog('TERMINAL_KEY_VALIDATED. SECURITY_SHIELD_READY.');
          return true;
        }
      } catch (e: any) {
        if (isCloudTransientOrServiceError(e)) {
          cloudDbReachableRef.current = 'offline';
        }
        logFirestoreFailure(e, 'list', 'license_keys');
      }
    }

    // Fallback when cloud DB has no keys yet or cloud service is unreachable/restricted
    const localKeys = readLocalKeys();
    const localMatch = localKeys.some(k => String(k.key || '').trim().toUpperCase() === normalizedInput);
    if (!localMatch) {
      setError('ACCESS_DENIED: INVALID_TERMINAL_KEY');
      addLog('SECURITY_ALERT: INVALID_TERMINAL_KEY_DETECTED');
      return false;
    }

    addLog('TERMINAL_KEY_VALIDATED (LOCAL VAULT). SECURITY_SHIELD_READY.');
    return true;
  };

  const normalizeServerInputUrl = (raw: string, stripApiSuffix: boolean = false): string => {
    let cleaned = raw.trim();
    if (!cleaned) return cleaned;
    if (!/^https?:\/\//i.test(cleaned)) {
      cleaned = `http://${cleaned}`;
    }
    if (stripApiSuffix) {
      cleaned = cleaned.replace(/\/(player_api\.php|get\.php)(\?.*)?$/i, '').replace(/\/+$/, '');
    }
    return cleaned;
  };

  const handleM3ULogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!m3uUrl.trim()) return;

    const cleanM3uUrl = normalizeServerInputUrl(m3uUrl);
    if (cleanM3uUrl !== m3uUrl) {
      setM3uUrl(cleanM3uUrl);
    }

    setLoading(true);
    setLoginProgress(0);
    setError(null);
    addLog(`VALIDATING TERMINAL KEY & M3U PIPELINE [${cleanM3uUrl.startsWith('http://') ? 'HTTP_TUNNEL' : 'HTTPS_TUNNEL'}]...`);

    const isKeyValid = await checkAccessKey();
    if (!isKeyValid) {
      setLoading(false);
      return;
    }

    try {
      setLoadingStep('INITIATING_GATEWAY_HANDSHAKE');
      await simulateProgress([
        { msg: 'REMOTE_SOURCE_CONNECT', delay: 1000, weight: 15 },
        { msg: 'PARSING_DATA_DIRECTIVES', delay: 1200, weight: 25 },
        { msg: 'MAP_RECONSTRUCTION', delay: 800, weight: 20 },
      ]);

      // 1. Try Xtream Tunneling first (standard Xtream M3U links have creds in params)
      try {
        const urlObj = new URL(cleanM3uUrl);
        const username = urlObj.searchParams.get('username');
        const password = urlObj.searchParams.get('password');
        const serverUrl = `${urlObj.protocol}//${urlObj.host}`;

        if (username && password) {
          addLog('XTREAM_CREDENTIALS DETECTED. UPGRADING SESSION...');
          const newAuth = { url: serverUrl, username, password };
          setAuth(newAuth);
          const xtreamSuccess = await handleLogin(newAuth, { silentFallback: true, skipKeyCheck: true });
          if (xtreamSuccess) {
            return;
          }
          addLog('XTREAM API UNAVAILABLE. FALLING BACK TO RAW M3U STREAM...');
        }
      } catch (urlErr) {
        // Not a standard URL or parsing failed, fallback to raw fetch
      }

      // 2. Raw M3U Fallback (Standard M3U files & HTTP get.php links)
      addLog('RAW_M3U DETECTED. ANALYZING DATA STRUCTURE...');
      const content = await fetchApiData(cleanM3uUrl, false);
      if (content && typeof content === 'object' && content.error) {
        throw new Error(content.error);
      }

      const rawText = typeof content === 'string' ? content : JSON.stringify(content);
      const playlist = parseM3U(rawText, cleanM3uUrl);
      if (!playlist.entries || playlist.entries.length === 0) {
        throw new Error('No playable streams found in M3U response');
      }
      
      setM3uPlaylist(playlist);
      setIsM3UMode(true);
      setCurrentView('home');
      setIsLoggedIn(true);
      
      const activeScope = (syncScope.movies || syncScope.series || syncScope.live) 
        ? syncScope 
        : { movies: true, series: true, live: true };

      // Movies extraction
      if (activeScope.movies) {
        const movieCats: XtreamCategory[] = playlist.categories
          .filter(c => playlist.entries.some(e => e.group === c && (e.type === 'movie' || (playlist.entries.filter(x => x.type !== 'unknown').length === 0 && e.type === 'unknown'))))
          .map(c => ({ category_id: c, category_name: c, parent_id: 0 }));
        setVodCats(movieCats);

        const movies: XtreamStream[] = playlist.entries
          .filter(e => e.type === 'movie' || (playlist.entries.filter(x => x.type !== 'unknown').length === 0 && e.type === 'unknown'))
          .map((e, i) => {
            const urlExtMatch = e.url.split('?')[0].match(/\.(mp4|mkv|avi|mov|wmv|flv|mpg|mpeg|m4v|webm|ts|m3u8)$/i);
            return {
              num: i + 1,
              name: e.name,
              stream_type: 'movie',
              stream_id: e.id,
              stream_icon: normalizeImageUrl(e.logo || '', m3uUrl),
              category_id: e.group,
              container_extension: urlExtMatch ? urlExtMatch[1].toLowerCase() : '',
              direct_source: e.url,
              rating: '', rating_5_0: 0, added: '',
              custom_sid: ''
            };
          });
        setCurrentStreams(movies);
      } else {
        setVodCats([]);
        setCurrentStreams([]);
      }

      // Series extraction
      if (activeScope.series) {
        const seriesCats: XtreamCategory[] = playlist.categories
          .filter(c => playlist.entries.some(e => e.group === c && e.type === 'series'))
          .map(c => ({ category_id: c, category_name: c, parent_id: 0 }));
        setSeriesCats(seriesCats);

        // Map & GROUP Series for M3U to enable EXTRACT_EPISODES for raw playlists
        const seriesEntries = playlist.entries.filter(e => e.type === 'series');
        const seriesMap = new Map<string, XtreamSeries & { localEpisodes?: XtreamEpisode[] }>();

        seriesEntries.forEach(e => {
          const baseName = e.name.replace(/\s*[sS]\d+\s*[eE]\d+|\s*[sS]eason\s*\d+\s*[eE]pisode\s*\d+/i, '').trim() || e.name;
          
          if (!seriesMap.has(baseName)) {
            seriesMap.set(baseName, {
              num: 0,
              name: baseName,
              series_id: Math.floor(Math.random() * 1000000),
              cover: normalizeImageUrl(e.logo || '', m3uUrl),
              plot: 'M3U_SYNTHETIC_GROUP',
              cast: '', director: '', genre: e.group, releaseDate: '', last_modified: '', rating: '', rating_5_0: 0,
              backdrop_path: [], youtube_trailer: '', episode_run_time: '',
              category_id: e.group,
              localEpisodes: []
            });
          }
          
          const series = seriesMap.get(baseName)!;
          const epMatch = e.name.match(/[eE](\d+)/);
          const epNum = epMatch ? parseInt(epMatch[1]) : series.localEpisodes!.length + 1;
          
          const urlExtMatch = e.url.split('?')[0].match(/\.(mp4|mkv|avi|mov|wmv|flv|mpg|mpeg|m4v|webm|ts|m3u8)$/i);
          series.localEpisodes!.push({
            id: e.id,
            episode_num: epNum,
            season: 1,
            title: e.name,
            container_extension: urlExtMatch ? urlExtMatch[1].toLowerCase() : '',
            info: { duration: '', movie_image: normalizeImageUrl(e.logo || '', m3uUrl), plot: '', rating: '', release_date: '' },
            raw_url: e.url
          } as any);
        });

        setCurrentSeries(Array.from(seriesMap.values()));
      } else {
        setSeriesCats([]);
        setCurrentSeries([]);
      }

      // Live TV Channels extraction
      if (activeScope.live) {
        const liveCategories: XtreamCategory[] = playlist.categories
          .filter(c => playlist.entries.some(e => e.group === c && e.type === 'live'))
          .map(c => ({ category_id: c, category_name: c, parent_id: 0 }));
        setLiveCats(liveCategories);

        const liveStreams: XtreamStream[] = playlist.entries
          .filter(e => e.type === 'live')
          .map((e, i) => ({
            num: i + 1,
            name: e.name,
            stream_type: 'live',
            stream_id: e.id,
            stream_icon: normalizeImageUrl(e.logo || '', m3uUrl),
            category_id: e.group,
            container_extension: 'ts',
            direct_source: e.url,
            rating: '', rating_5_0: 0, added: '',
            custom_sid: ''
          }));
        setCurrentLive(liveStreams);
      } else {
        setLiveCats([]);
        setCurrentLive([]);
      }

      // Pick starting view based on active scope
      if (activeScope.movies) {
        setCurrentView('home');
      } else if (activeScope.series) {
        setCurrentView('series');
      } else if (activeScope.live) {
        setCurrentView('live');
      } else {
        setCurrentView('home');
      }

      setIsM3UMode(true);
      setIsLoggedIn(true);
      setIsDataLoaded(true);

      addLog(`M3U_PIPELINE_COMPLETE: ${playlist.entries.length} TOTAL ITEMS EXTRACTED.`);
      await finalizeLoading();
    } catch (err: any) {
      setError(`Login failed: ${err.message}`);
      addLog(`ERR: M3U_TUNNEL_FAILURE - ${err.message}`);
      setLoading(false);
    }
  };

  const handleMasterAccess = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!accessKey) return;

    setLoading(true);
    setLoginProgress(0);
    setError(null);
    
    try {
      setLoadingStep('VALIDATING_MASTER_KEY');
      const isValid = await checkAccessKey();
      if (!isValid) {
        setLoading(false);
        return;
      }

      await simulateProgress([
        { msg: 'CONNECTING_TO_ROOT_NODE', delay: 1200, weight: 15 },
        { msg: 'OVERRIDING_SECURITY_PROTOCOLS', delay: 1500, weight: 25 },
        { msg: 'DECRYPTING_CLOUD_REPOSITORIES', delay: 1200, weight: 25 },
        { msg: 'MOUNTING_MASTER_FILESYSTEM', delay: 1000, weight: 15 },
      ]);

      const masterAuth = { url: "https://4kott.online", username: "webplayer44", password: "62246624" };
      setAuth(masterAuth);
      await handleLogin(masterAuth, { skipKeyCheck: true });
    } catch (err: any) {
      setError(`MASTER_ACCESS_FAILED: ${err.message}`);
      addLog(`ERR: MASTER_AUTH_LINK_FAILURE`);
      setLoading(false);
    }
  };

  const fetchAdminKeys = async (forceCloudRetry = false) => {
    if (forceCloudRetry) {
      cloudDbReachableRef.current = 'unknown';
    }

    if (cloudDbReachableRef.current === 'offline') {
      const localKeys = readLocalKeys();
      setAdminKeys(localKeys);
      addLog(`FETCH_COMPLETE: ${localKeys.length} LOCAL VAULT KEYS_READY`);
      return;
    }

    try {
      addLog("FETCHING_KEYS...");
      const q = query(collection(db, 'license_keys'), limit(100));
      const snapshot = await withFirestoreTimeout(getDocs(q), 3500);
      cloudDbReachableRef.current = 'online';
      const cloudKeys = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as any));
      cloudKeys.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      if (cloudKeys.length > 0) {
        setAdminKeys(cloudKeys);
        writeLocalKeys(cloudKeys);
        addLog(`FETCH_COMPLETE: ${cloudKeys.length} CLOUD KEYS_FOUND`);
        return;
      }

      const localKeys = readLocalKeys();
      setAdminKeys(localKeys);
      addLog(`FETCH_COMPLETE: ${localKeys.length} LOCAL KEYS_READY`);
    } catch (e: any) {
      if (isCloudTransientOrServiceError(e)) {
        cloudDbReachableRef.current = 'offline';
      }
      logFirestoreFailure(e, 'list', 'license_keys');
      const localKeys = readLocalKeys();
      setAdminKeys(localKeys);
      setAdminFeedback({
        type: 'success',
        msg: `LOCAL KEY VAULT ACTIVE (${localKeys.length} KEYS) — CREATE, CHANGE & DELETE READY.`
      });
      addLog(`CLOUD_FALLBACK_ACTIVE: ${localKeys.length} LOCAL KEYS LOADED`);
    }
  };

  const generateNewKey = async () => {
    if (isGeneratingKey) return;
    setAdminFeedback(null);

    const keyName = customKeyName.trim();
    if (keyName && keyName.length < 4) {
      setAdminFeedback({ type: 'error', msg: 'KEY TOO SHORT (MINIMUM 4 CHARACTERS REQUIRED).' });
      addLog('ERR: NAME_TOO_SHORT (MIN 4 CHARS)');
      return;
    }

    setIsGeneratingKey(true);
    addLog("INIT_SECURE_GENERATION...");

    const newKey = keyName
      ? keyName.toUpperCase()
      : Math.random().toString(36).substring(2, 10).toUpperCase() + '-' + Math.random().toString(36).substring(2, 10).toUpperCase();
    const nowIso = new Date().toISOString();

    const saveKeyToLocalVault = () => {
      const localEntry = { id: `local_${Date.now()}`, key: newKey, createdAt: nowIso };
      const updatedLocal = [localEntry, ...readLocalKeys().filter(k => k.key.toUpperCase() !== newKey)];
      writeLocalKeys(updatedLocal);
      setAdminKeys(updatedLocal);
      setCustomKeyName('');
      setAdminFeedback({ type: 'success', msg: `NEW KEY CREATED: [${newKey}]` });
      addLog(`SUCCESS: LOCAL_KEY_REGISTERED [${newKey}]`);
    };

    if (cloudDbReachableRef.current === 'offline') {
      saveKeyToLocalVault();
      setIsGeneratingKey(false);
      return;
    }

    try {
      const colRef = collection(db, 'license_keys');
      await withFirestoreTimeout(
        addDoc(colRef, {
          key: newKey,
          createdAt: nowIso
        }),
        3500
      );

      cloudDbReachableRef.current = 'online';
      await fetchAdminKeys();
      setCustomKeyName('');
      setAdminFeedback({ type: 'success', msg: `NEW KEY CREATED: [${newKey}]` });
      addLog(`SUCCESS: KEY_REGISTERED [${newKey}]`);
    } catch (e: any) {
      if (isCloudTransientOrServiceError(e)) {
        cloudDbReachableRef.current = 'offline';
      }
      logFirestoreFailure(e, 'create', 'license_keys');
      saveKeyToLocalVault();
    } finally {
      setIsGeneratingKey(false);
    }
  };

  const updateLicenseKey = async (id: string, existingCreatedAt?: any) => {
    const trimmed = editingKeyValue.trim().toUpperCase();
    if (trimmed.length < 4 || trimmed.length > 100) {
      setAdminFeedback({ type: 'error', msg: 'KEY MUST BE BETWEEN 4 AND 100 CHARACTERS.' });
      return;
    }

    setIsUpdatingKey(true);
    setAdminFeedback(null);
    const nowIso = new Date().toISOString();

    const updateKeyInLocalVault = () => {
      const updatedLocal = readLocalKeys().map(k =>
        k.id === id ? { ...k, key: trimmed, updatedAt: nowIso } : k
      );
      writeLocalKeys(updatedLocal);
      setAdminKeys(updatedLocal);
      setEditingKeyId(null);
      setEditingKeyValue('');
      setAdminFeedback({ type: 'success', msg: `KEY UPDATED TO: [${trimmed}]` });
      addLog(`SUCCESS: LOCAL_KEY_UPDATED [${trimmed}]`);
    };

    if (cloudDbReachableRef.current === 'offline') {
      updateKeyInLocalVault();
      setIsUpdatingKey(false);
      return;
    }

    try {
      if (id.startsWith('local_')) {
        try {
          const docRef = await withFirestoreTimeout(
            addDoc(collection(db, 'license_keys'), {
              key: trimmed,
              createdAt: existingCreatedAt || nowIso,
              updatedAt: nowIso
            }),
            3500
          );
          cloudDbReachableRef.current = 'online';
          const updatedLocal = readLocalKeys().map(k =>
            k.id === id ? { ...k, id: docRef.id, key: trimmed, updatedAt: nowIso } : k
          );
          writeLocalKeys(updatedLocal);
          await fetchAdminKeys();
        } catch (err) {
          if (isCloudTransientOrServiceError(err)) {
            cloudDbReachableRef.current = 'offline';
          }
          updateKeyInLocalVault();
          return;
        }
      } else {
        await withFirestoreTimeout(
          updateDoc(doc(db, 'license_keys', id), {
            key: trimmed,
            createdAt: existingCreatedAt || nowIso,
            updatedAt: nowIso
          }),
          3500
        );
        cloudDbReachableRef.current = 'online';
        await fetchAdminKeys();
      }

      setEditingKeyId(null);
      setEditingKeyValue('');
      setAdminFeedback({ type: 'success', msg: `KEY UPDATED TO: [${trimmed}]` });
      addLog(`SUCCESS: KEY_UPDATED [${trimmed}]`);
    } catch (e: any) {
      if (isCloudTransientOrServiceError(e)) {
        cloudDbReachableRef.current = 'offline';
      }
      logFirestoreFailure(e, 'update', `license_keys/${id}`);
      updateKeyInLocalVault();
    } finally {
      setIsUpdatingKey(false);
    }
  };

  const deleteKey = async (id: string, keyLabel?: string) => {
    setAdminFeedback(null);
    const removeLocal = () => {
      const nextLocal = readLocalKeys().filter(k => k.id !== id && (!keyLabel || k.key !== keyLabel));
      writeLocalKeys(nextLocal);
      setAdminKeys(nextLocal);
    };

    if (cloudDbReachableRef.current === 'offline' || id.startsWith('local_')) {
      removeLocal();
      if (editingKeyId === id) {
        setEditingKeyId(null);
        setEditingKeyValue('');
      }
      setAdminFeedback({ type: 'success', msg: `KEY DELETED${keyLabel ? `: [${keyLabel}]` : ''}` });
      addLog('LOCAL_KEY_TERMINATED_SUCCESSFULLY');
      return;
    }

    try {
      await withFirestoreTimeout(deleteDoc(doc(db, 'license_keys', id)), 3500);
      cloudDbReachableRef.current = 'online';
      removeLocal();
      await fetchAdminKeys();
      if (editingKeyId === id) {
        setEditingKeyId(null);
        setEditingKeyValue('');
      }
      setAdminFeedback({ type: 'success', msg: `KEY DELETED${keyLabel ? `: [${keyLabel}]` : ''}` });
      addLog('KEY_TERMINATED_SUCCESSFULLY');
    } catch (e: any) {
      if (isCloudTransientOrServiceError(e)) {
        cloudDbReachableRef.current = 'offline';
      }
      logFirestoreFailure(e, 'delete', `license_keys/${id}`);
      removeLocal();
      if (editingKeyId === id) {
        setEditingKeyId(null);
        setEditingKeyValue('');
      }
      setAdminFeedback({ type: 'success', msg: `KEY DELETED${keyLabel ? `: [${keyLabel}]` : ''}` });
      addLog('LOCAL_KEY_TERMINATED_SUCCESSFULLY');
    }
  };

  const handleAdminAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setLoginProgress(0);
    setError(null);
    setAdminFeedback(null);

    try {
      await simulateProgress([
        { msg: 'ADMIN_CHALLENGE_INVOKED', delay: 300, weight: 30 },
        { msg: 'VERIFYING_ROOT_CREDENTIALS', delay: 300, weight: 35 },
        { msg: 'UNLOCKING_KEY_CONTROL_VAULT', delay: 250, weight: 25 },
      ]);

      if (adminPass.trim().toLowerCase() === 'sajid122') {
        setIsAdminSession(true);
        setIsM3UMode(false);
        setIsDataLoaded(false);
        setAuth({ url: 'ROOT_ADMIN', username: 'ROOT_ADMIN', password: '' });
        setCurrentView('admin_panel');
        setIsLoggedIn(true);
        addLog('ROOT_ADMIN_VAULT UNLOCKED (STANDALONE MODE).');
        void fetchAdminKeys();
        await finalizeLoading();
      } else {
        setError('INVALID_MAINFRAME_KEY');
        addLog('AUTH_FAILURE: UNAUTHORIZED_ADMIN_ATTEMPT_DETECTED');
        setLoading(false);
      }
    } catch (err: any) {
      setError('ADMIN_LINK_ERR: ' + err.message);
      setLoading(false);
    }
  };

  const handleLogin = useCallback(async (providedAuth?: XtreamAuth, options?: { silentFallback?: boolean; skipKeyCheck?: boolean }): Promise<boolean> => {
    const rawTarget = providedAuth || auth;
    if (!rawTarget.url || !rawTarget.username || !rawTarget.password) {
      return false;
    }

    const targetAuth: XtreamAuth = {
      ...rawTarget,
      url: normalizeServerInputUrl(rawTarget.url, true),
      username: rawTarget.username.trim(),
      password: rawTarget.password.trim()
    };
    
    setAuth(targetAuth);
    setLoading(true);
    setLoginProgress(0);
    setError(null);

    if (!options?.skipKeyCheck) {
      const isKeyValid = await checkAccessKey();
      if (!isKeyValid) {
        setLoading(false);
        return false;
      }
    }

    addLog(`HANDSHAKE INITIATED WITH REMOTE SERVER [${targetAuth.url.startsWith('http://') ? 'HTTP' : 'HTTPS'}]...`);

    try {
      await simulateProgress([
        { msg: 'ESTABLISHING_TLS_HANDSHAKE', delay: 1000, weight: 15 },
        { msg: 'RECOGNIZING_API_PATTERN', delay: 1200, weight: 15 },
        { msg: 'SYNCING_USER_PROFILE', delay: 800, weight: 10 },
      ]);
      
      const service = new XtreamService(targetAuth);
      setLoadingStep('BYPASSING_SECURITY_FIREWALL');
      await service.testConnection();
      
      const activeScope = (syncScope.movies || syncScope.series || syncScope.live) 
        ? syncScope 
        : { movies: true, series: true, live: true };

      addLog(`ACCESS GRANTED. FETCHING SCHEMAS [${activeScope.movies ? 'MOVIES ' : ''}${activeScope.series ? 'SERIES ' : ''}${activeScope.live ? 'LIVE_TV' : ''}]...`);
      setLoadingStep('EXTRACTING_CATEGORY_DATA');

      const catPromises: Promise<any>[] = [];
      if (activeScope.movies) catPromises.push(service.getVodCategories()); else catPromises.push(Promise.resolve([]));
      if (activeScope.series) catPromises.push(service.getSeriesCategories()); else catPromises.push(Promise.resolve([]));
      if (activeScope.live) catPromises.push(service.getLiveCategories()); else catPromises.push(Promise.resolve([]));

      const [vCats, sCats, lCats] = await Promise.all(catPromises);

      setVodCats(Array.isArray(vCats) ? vCats : []);
      setSeriesCats(Array.isArray(sCats) ? sCats : []);
      setLiveCats(Array.isArray(lCats) ? lCats : []);
      setLoginProgress(75);
      
      addLog('FETCHING TARGET CONTENT DATABASE...');
      setLoadingStep('SYNCHRONIZING_DATABASE_CHUNKS');

      const streamPromises: Promise<any>[] = [];
      if (activeScope.movies) streamPromises.push(service.getVodStreams()); else streamPromises.push(Promise.resolve([]));
      if (activeScope.series) streamPromises.push(service.getSeries()); else streamPromises.push(Promise.resolve([]));
      if (activeScope.live) streamPromises.push(service.getLiveStreams()); else streamPromises.push(Promise.resolve([]));

      const [streams, series, live] = await Promise.all(streamPromises);
      
      setCurrentStreams(Array.isArray(streams) ? streams : []);
      setCurrentSeries(Array.isArray(series) ? series : []);
      setCurrentLive(Array.isArray(live) ? live : []);

      // Default active view based on selected scope
      if (activeScope.movies) {
        setCurrentView('home');
      } else if (activeScope.series) {
        setCurrentView('series');
      } else if (activeScope.live) {
        setCurrentView('live');
      } else {
        setCurrentView('home');
      }

      setIsDataLoaded(true);
      setIsLoggedIn(true);
      setIsM3UMode(false);
      
      addLog('CONNECTION SECURE. TARGET CONTENT SYNCED.');
      await finalizeLoading();
      return true;
    } catch (err: any) {
      addLog(`ERR: CONNECTION_REJECTED - ${err.message}`);
      if (!options?.silentFallback) {
        setError(err?.message || 'Invalid credentials or Server Unreachable');
        setLoading(false);
      }
      return false;
    }
  }, [auth, exportAuth, addLog, syncScope]);

  const toggleSelection = (s: any) => {
    const id = s.series_id || s.stream_id;
    setSelectedSeries(prev => {
      const next = new Map(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.set(id, s);
      }
      return next;
    });
  };

  const handleLogout = () => {
    setIsLoggedIn(false);
    setIsAdminSession(false);
    setIsDataLoaded(false);
    setAdminPass('');
    setEditingKeyId(null);
    setEditingKeyValue('');
    setAdminFeedback(null);
    setError(null);
    setAuthMode('gateway');
    setIsM3UMode(false);
    setM3uPlaylist(null);
    setVodCats([]);
    setSeriesCats([]);
    setLiveCats([]);
    setCurrentStreams([]);
    setCurrentSeries([]);
    setCurrentLive([]);
    setAuth({ url: '', username: '', password: '' });
    setCorexSessionToken(null);
    setShowCorexModal(false);
    localStorage.removeItem('xtream_auth_active');
    addLog('SESSION TERMINATED.');
  };

  // Derived dashboard data
  const recentlyAddedMovies = useMemo(() => {
    return [...currentStreams].sort((a, b) => {
      const timeA = !isNaN(Number(a.added)) ? Number(a.added) : new Date(a.added).getTime() / 1000;
      const timeB = !isNaN(Number(b.added)) ? Number(b.added) : new Date(b.added).getTime() / 1000;
      return (timeB || 0) - (timeA || 0);
    });
  }, [currentStreams]);

  const recentlyAddedSeries = useMemo(() => {
    return [...currentSeries].sort((a, b) => {
      const timeA = !isNaN(Number(a.last_modified)) ? Number(a.last_modified) : new Date(a.last_modified).getTime() / 1000;
      const timeB = !isNaN(Number(b.last_modified)) ? Number(b.last_modified) : new Date(b.last_modified).getTime() / 1000;
      return (timeB || 0) - (timeA || 0);
    });
  }, [currentSeries]);

  // Pre-calculated category item counts for both movies and series
  const categoryCounts = useMemo(() => {
    const movieCounts = new Map<string, number>();
    for (const s of currentStreams) {
      const cid = String(s.category_id || '');
      movieCounts.set(cid, (movieCounts.get(cid) || 0) + 1);
    }

    const seriesCounts = new Map<string, number>();
    for (const s of currentSeries) {
      const cid = String(s.category_id || '');
      seriesCounts.set(cid, (seriesCounts.get(cid) || 0) + 1);
    }

    const liveCounts = new Map<string, number>();
    for (const s of currentLive) {
      const cid = String(s.category_id || '');
      liveCounts.set(cid, (liveCounts.get(cid) || 0) + 1);
    }

    return {
      movies: movieCounts,
      series: seriesCounts,
      live: liveCounts
    };
  }, [currentStreams, currentSeries, currentLive]);

  const getCategoryCount = useCallback((catId: string, view: 'movies' | 'series' | 'live' = currentView === 'series' ? 'series' : currentView === 'live' ? 'live' : 'movies') => {
    if (catId === 'all') {
      return view === 'movies' ? currentStreams.length : view === 'series' ? currentSeries.length : currentLive.length;
    }
    if (catId === 'recently_added') {
      return view === 'movies' ? Math.min(100, currentStreams.length) : view === 'series' ? Math.min(50, currentSeries.length) : Math.min(100, currentLive.length);
    }
    const strId = String(catId);
    if (view === 'movies') return categoryCounts.movies.get(strId) || 0;
    if (view === 'series') return categoryCounts.series.get(strId) || 0;
    return categoryCounts.live.get(strId) || 0;
  }, [currentStreams.length, currentSeries.length, currentLive.length, categoryCounts, currentView]);

  const onCheckOnMaster = async (series: XtreamSeries) => {
    setSyncProgress({ active: true, step: 'INITIALIZING', details: 'Establishing secure link to Master Cloud...', name: series.name });
    addLog(`MASTER_SYNC_INITIATED: SCANNING [${series.name}]...`);
    
    try {
      const xtreamSvc = new XtreamService(auth); 
      
      setSyncProgress(p => ({ ...p, step: 'METADATA_FETCH', details: `Fetching local episode map for ${series.name}...` }));
      const info = await xtreamSvc.getSeriesInfo(series.series_id);
      const allEpisodes = Object.values(info.episodes).flat() as XtreamEpisode[];
      
      setSyncProgress(p => ({ ...p, step: 'MASTER_HANDSHAKE', details: 'Connecting to Master server [4kott.online]...' }));
      const syncService = new MasterSyncService();
      
      setSyncProgress(p => ({ ...p, step: 'CROSS_COMPARISON', details: `Analyzing ${allEpisodes.length} packets against master library...` }));
      const report = await syncService.checkSeriesSync(series.name, allEpisodes, xtreamSvc);
      
      setSyncProgress(p => ({ ...p, active: false }));
      setActiveSyncReport({ report, name: series.name });
      
      if (report.found) {
        if (report.missingEpisodes.length > 0) {
          addLog(`SYNC_SCAN_COMPLETE: [${series.name}] FOUND. ${report.missingEpisodes.length} PACKETS MISSED.`);
        } else {
          addLog(`SYNC_SCAN_COMPLETE: [${series.name}] SYNCHRONIZED.`);
        }
      } else {
        addLog(`SYNC_SCAN_COMPLETE: [${series.name}] NOT ON MASTER.`);
      }
    } catch (e) {
      setSyncProgress(p => ({ ...p, active: false }));
      addLog('ERR: MASTER_SYNC_UNAVAILABLE');
    }
  };

  const displayList = useMemo(() => {
    const list = currentView === 'movies' ? currentStreams : currentView === 'series' ? currentSeries : currentLive;
    let items = [...list];
    
    if (selectedCategory === 'recently_added') {
      if (currentView === 'movies') {
        items = recentlyAddedMovies;
      } else if (currentView === 'series') {
        items = recentlyAddedSeries;
      } else {
        items = [...currentLive];
      }
    } else if (selectedCategory === 'all') {
      // Identity mapping for 'all' category
      items = [...list];
    } else if (selectedCategory) {
      items = list.filter(i => String(i.category_id) === String(selectedCategory));
      
      // Apply Sorting for other categories
      items.sort((a, b) => {
        if (sortBy === 'top_added' || sortBy === 'old_added') {
          // Determine time based on item type
          const getTime = (item: any) => {
            const val = item.added || item.last_modified;
            if (!val) return 0;
            return !isNaN(Number(val)) ? Number(val) : new Date(val).getTime() / 1000;
          };
          
          const timeA = getTime(a);
          const timeB = getTime(b);
          
          return sortBy === 'top_added' ? (timeB || 0) - (timeA || 0) : (timeA || 0) - (timeB || 0);
        } else if (sortBy === 'alphabetical') {
          return a.name.localeCompare(b.name);
        }
        return 0;
      });
    }

    // Support searching by name OR directly by Stream / Channel ID!
    const query = searchQuery.trim().toLowerCase();
    const cleanIdQuery = query.replace(/^#/, '').replace(/^id:\s*/i, '');
    
    // When searching by ID or keyword, search across the entire catalog (list) so any channel ID is instantly found
    const sourceList = query ? list : items;

    const filtered = sourceList.filter(i => {
      if (!query) return true;
      const itemIdStr = String(('stream_id' in i ? i.stream_id : ('series_id' in i ? (i as any).series_id : (i as any).id)) || '');
      // Match exact, starts-with, or contains ID
      if (cleanIdQuery && (itemIdStr === cleanIdQuery || itemIdStr.startsWith(cleanIdQuery) || itemIdStr.includes(cleanIdQuery))) {
        return true;
      }
      return i.name.toLowerCase().includes(query);
    });

    return filtered.slice(0, renderLimit);
  }, [currentStreams, currentSeries, currentLive, currentView, searchQuery, renderLimit, selectedCategory, recentlyAddedMovies, recentlyAddedSeries, sortBy]);

  const [categorySelection, setCategorySelection] = useState<{ id: string, name: string } | null>(null);

  const downloadFullCategory = async (catId: string, catName: string) => {
    if (!xtream && !isM3UMode) return;
    addLog(`DUMP_INITIATED: CATEGORY [${catName}]...`);
    setLoading(true);
    
    try {
      const items = selectedCategory === 'recently_added' 
        ? (currentView === 'movies' ? recentlyAddedMovies : currentView === 'series' ? recentlyAddedSeries : currentLive) 
        : (selectedCategory === 'all' 
          ? (currentView === 'movies' ? currentStreams : currentView === 'series' ? currentSeries : currentLive)
          : (currentView === 'movies' 
              ? currentStreams.filter(s => s.category_id === catId) 
              : currentView === 'series'
                ? currentSeries.filter(s => s.category_id === catId)
                : currentLive.filter(s => s.category_id === catId)
            )
        );
      
      let m3u = "";
      if (isM3UMode) {
        m3u = "#EXTM3U\r\n";
        items.forEach(item => {
          const icon = 'stream_icon' in item ? item.stream_icon : item.cover;
          const url = (item as any).direct_source || '';
          // Force http for extraction compatibility as requested by user
          const forcedUrl = url.replace(/https:\/\//g, 'http://');
          m3u += `#EXTINF:-1 tvg-id="" tvg-name="${item.name}" tvg-logo="${icon}" group-title="${catName}",${item.name}\r\n${forcedUrl}\r\n`;
        });
      } else if (xtream) {
        if (currentView === 'series' && items.length > 0) {
          addLog(`PREPARING_SERIES_METADATA [${items.length} SHOWS] ${resolveDirectSource ? '[RESOLVING DIRECT CDN SOURCES]' : ''}...`);
          m3u = await xtream.getBatchSeriesEpisodes(items as XtreamSeries[], resolveDirectSource);
        } else if (currentView === 'live') {
          m3u = await xtream.generateCategoryM3U(items, 'live', resolveDirectSource);
        } else {
          m3u = await xtream.generateCategoryM3U(items, 'movie', resolveDirectSource);
        }
      }
      
      if (!m3u) throw new Error("Empty Payload");

      // Final safety check to ensure all links in M3U are http
      const finalM3u = m3u.replace(/https:\/\//g, 'http://');

      const blob = new Blob([finalM3u], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      // Use standard category name for filename
      const cleanName = catName.replace(/[^\w\s]/gi, '').replace(/\s+/g, '_');
      a.download = `${cleanName}.m3u`;
      a.click();
      URL.revokeObjectURL(url);
      addLog(`DUMP_COMPLETE: ${catName} EXPORTED SUCCESSFULLY.`);
    } catch (e) {
      addLog(`ERR: EXPORT_FAILED [${catName}]`);
    } finally {
      setLoading(false);
    }
  };

  const augmentedVodCats = useMemo(() => [
    { category_id: 'all', category_name: '★ ALL MOVIES' },
    { category_id: 'recently_added', category_name: '★ RECENTLY ADDED 100' },
    ...vodCats
  ], [vodCats]);

  const augmentedSeriesCats = useMemo(() => [
    { category_id: 'all', category_name: '★ ALL WEB SERIES' },
    { category_id: 'recently_added', category_name: '★ RECENTLY ADDED 50' },
    ...seriesCats
  ], [seriesCats]);

  const augmentedLiveCats = useMemo(() => [
    { category_id: 'all', category_name: '★ ALL LIVE CHANNELS' },
    ...liveCats
  ], [liveCats]);

  if (!isLoggedIn) {
    return (
      <div className="min-h-screen bg-[#050505] text-[#00FF00] font-mono flex items-center justify-center p-4 relative overflow-hidden">
        {/* Hacker Aesthetic Background Layers */}
        <MatrixRain />
        <TerminalBootLog />
        
        {/* Scanning Line Effect */}
        <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden">
          <div className="w-full h-[100px] bg-gradient-to-b from-transparent via-[#00FF00]/10 to-transparent absolute animate-[scan_6s_linear_infinite]" />
        </div>
        
        {/* CRT Flicker Overlay */}
        <div className="absolute inset-0 pointer-events-none z-20 opacity-[0.03] bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.25)_50%),linear-gradient(90deg,rgba(255,0,0,0.06),rgba(0,255,0,0.02),rgba(0,0,255,0.06))] bg-[length:100%_2px,3px_100%]" />

        <div className="max-w-md w-full space-y-12 relative z-30">
          <div className="text-center space-y-4">
            <motion.div
              initial={{ scale: 0.5, opacity: 0, filter: 'blur(10px)' }}
              animate={{ scale: 1, opacity: 1, filter: 'blur(0px)' }}
              transition={{ type: "spring", stiffness: 100, bounce: 0.5 }}
              className="relative inline-block"
            >
              <Skull className="w-24 h-24 mx-auto mb-2 text-[#00FF00] drop-shadow-[0_0_20px_rgba(0,255,0,0.6)] animate-pulse" />
              <div className="absolute -inset-4 border border-[#00FF00]/20 rounded-full animate-[spin_10s_linear_infinite] border-dashed" />
              <div className="absolute -inset-8 border border-[#00FF00]/10 rounded-full animate-[spin_15s_linear_reverse_infinite] border-dotted" />
            </motion.div>
            
            <div className="space-y-1">
              <h1 className="text-5xl font-black tracking-[0.5em] glow-text uppercase relative">
                <span className="relative z-10">NEURAL-SHIELD</span>
                <span className="absolute inset-0 text-red-500 opacity-20 blur-[2px] animate-[glitch_2s_infinite]">NEURAL-SHIELD</span>
                <span className="absolute inset-0 text-blue-500 opacity-20 blur-[2px] animate-[glitch_2.5s_infinite_reverse]">NEURAL-SHIELD</span>
              </h1>
              <div className="flex items-center justify-center gap-2">
                <div className="h-[1px] w-8 bg-[#00FF00]/40" />
                <p className="text-[10px] opacity-40 uppercase tracking-[0.4em] font-black">CORTEX_OS // v3.4.1_SECURE</p>
                <div className="h-[1px] w-8 bg-[#00FF00]/40" />
              </div>
            </div>
          </div>

          <AnimatePresence mode="wait">
            {authMode === 'gateway' && (
              <motion.div 
                key="gateway"
                initial={{ opacity: 0, filter: 'blur(20px)' }}
                animate={{ opacity: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, scale: 1.1, filter: 'blur(20px)' }}
                className="grid gap-6"
              >
                {[
                  { id: 'xtream', icon: QrCode, label: 'Login with Xtream', sub: 'SYNC_API_INTERFACE' },
                  { id: 'm3u', icon: FileText, label: 'Login with M3U', sub: 'EXTRACT_PAYLOAD_CONFIG' },
                  { id: 'master', icon: ShieldCheck, label: 'Master Sync Cloud', sub: 'ROOT_SERVER_ACCESS' }
                ].map((btn, idx) => (
                  <motion.button 
                    key={btn.id}
                    initial={{ x: idx % 2 === 0 ? -50 : 50, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    transition={{ delay: 0.2 + idx * 0.1 }}
                    onClick={() => setAuthMode(btn.id as any)}
                    className="w-full group hacker-border-next bg-black/60 p-6 flex items-center gap-6 hover:bg-[#00FF00]/10 transition-all border-[#00FF00]/20 hover:border-[#00FF00] overflow-hidden relative"
                  >
                    <div className="absolute inset-0 bg-gradient-to-r from-transparent via-[#00FF00]/5 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000" />
                    
                    <div className="p-4 bg-[#00FF00]/5 border border-[#00FF00]/20 rounded group-hover:bg-[#00FF00]/20 transition-all group-hover:scale-110">
                      <btn.icon className="w-8 h-8" />
                    </div>
                    <div className="text-left relative z-10">
                      <div className="text-sm font-black uppercase tracking-[0.2em]">{btn.label}</div>
                      <div className="text-[9px] opacity-30 font-bold uppercase mt-1 tracking-widest">{btn.sub}</div>
                    </div>
                    <div className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity">
                      <div className="flex gap-1">
                        <div className="w-1 h-1 bg-[#00FF00] animate-pulse" />
                        <div className="w-1 h-1 bg-[#00FF00] animate-pulse [animation-delay:0.2s]" />
                        <div className="w-1 h-1 bg-[#00FF00] animate-pulse [animation-delay:0.4s]" />
                      </div>
                    </div>
                  </motion.button>
                ))}

                <div className="pt-8 text-center">
                  <motion.button 
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 0.4 }}
                    whileHover={{ opacity: 1, scale: 1.05 }}
                    onClick={() => { setAuthMode('admin'); setError(null); }}
                    className="flex items-center gap-2 mx-auto text-[10px] uppercase font-black tracking-widest px-4 py-2 border border-[#00FF00]/10 hover:border-[#00FF00]/40 transition-all"
                  >
                    <Shield className="w-3 h-3 text-red-500" /> [ROOT_TERMINAL_ACCESS]
                  </motion.button>
                </div>
              </motion.div>
            )}

            {authMode === 'xtream' && (
              <motion.div 
                key="xtream"
                initial={{ x: 20, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -20, opacity: 0 }}
              >
                <form onSubmit={(e) => { e.preventDefault(); handleLogin(); }} className="hacker-border bg-black/40 p-8 space-y-6">
                  <div className="flex items-center gap-3 mb-6">
                    <button onClick={() => setAuthMode('gateway')} className="p-2 hover:bg-[#00FF00]/10 rounded-full transition-colors">
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <span className="text-xs uppercase font-black tracking-widest">Xtream Configuration</span>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <Globe className="w-3 h-3" /> Server Protocol
                      </label>
                      <input 
                        type="text" 
                        value={auth.url} 
                        onChange={e => setAuth({...auth, url: e.target.value})}
                        placeholder="http://server.url:8080 or https://server.url"
                        className="w-full bg-black/60 border border-[#00FF00]/20 p-3 text-xs outline-none focus:border-[#00FF00] transition-all"
                        required
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <User className="w-3 h-3" /> Identity Code
                      </label>
                      <input 
                        type="text" 
                        value={auth.username} 
                        onChange={e => setAuth({...auth, username: e.target.value})}
                        placeholder="Username"
                        className="w-full bg-black/60 border border-[#00FF00]/20 p-3 text-xs outline-none focus:border-[#00FF00] transition-all"
                        required
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <Lock className="w-3 h-3" /> Decryption Key
                      </label>
                      <input 
                        type="password" 
                        value={auth.password} 
                        onChange={e => setAuth({...auth, password: e.target.value})}
                        placeholder="Password"
                        className="w-full bg-black/60 border border-[#00FF00]/20 p-3 text-xs outline-none focus:border-[#00FF00] transition-all"
                        required
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <Zap className="w-3 h-3 text-yellow-500" /> Terminal Access Key
                      </label>
                      <input 
                        type="text" 
                        value={accessKey} 
                        onChange={e => setAccessKey(e.target.value)}
                        placeholder="XXXX-XXXX-XXXX-XXXX"
                        className="w-full bg-black/60 border border-yellow-500/20 p-3 text-xs outline-none focus:border-yellow-500 transition-all"
                        required
                      />
                    </div>

                    {/* Content Extraction Scope: 3 Columns (Movies, Web Series, Live TV) */}
                    <div className="space-y-2 pt-2 border-t border-[#00FF00]/10">
                      <div className="flex items-center justify-between px-1">
                        <label className="text-[10px] font-mono font-black uppercase text-[#00FF00] tracking-wider flex items-center gap-1.5">
                          <Filter className="w-3 h-3 text-[#00FF00]" />
                          <span>CHOOSE EXTRACTION DATA:</span>
                        </label>
                        <span className="text-[8px] font-mono opacity-50 uppercase text-white">SELECT 1 OR ALL 3</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {/* Column 1: Movies */}
                        <div
                          onClick={() => setSyncScope(prev => ({ ...prev, movies: !prev.movies }))}
                          className={`p-3 border rounded-lg flex flex-col items-center justify-center text-center cursor-pointer transition-all select-none ${
                            syncScope.movies
                              ? 'bg-[#00FF00]/15 border-[#00FF00] text-[#00FF00] shadow-[0_0_12px_rgba(0,255,0,0.25)] font-black'
                              : 'bg-black/50 border-white/10 opacity-50 hover:opacity-100 hover:border-white/30 text-white'
                          }`}
                        >
                          <Film className={`w-5 h-5 mb-1.5 ${syncScope.movies ? 'text-[#00FF00]' : 'text-white/60'}`} />
                          <span className="text-[10px] font-mono uppercase font-black tracking-wider leading-tight">MOVIES</span>
                          <span className={`text-[7.5px] font-mono mt-1 px-1.5 py-0.5 rounded ${syncScope.movies ? 'bg-[#00FF00] text-black font-black' : 'bg-white/10 text-white/50'}`}>
                            {syncScope.movies ? 'MARKED' : 'SKIP'}
                          </span>
                        </div>

                        {/* Column 2: Web Series */}
                        <div
                          onClick={() => setSyncScope(prev => ({ ...prev, series: !prev.series }))}
                          className={`p-3 border rounded-lg flex flex-col items-center justify-center text-center cursor-pointer transition-all select-none ${
                            syncScope.series
                              ? 'bg-blue-500/15 border-blue-400 text-blue-400 shadow-[0_0_12px_rgba(59,130,246,0.25)] font-black'
                              : 'bg-black/50 border-white/10 opacity-50 hover:opacity-100 hover:border-white/30 text-white'
                          }`}
                        >
                          <Tv className={`w-5 h-5 mb-1.5 ${syncScope.series ? 'text-blue-400' : 'text-white/60'}`} />
                          <span className="text-[10px] font-mono uppercase font-black tracking-wider leading-tight">WEB SERIES</span>
                          <span className={`text-[7.5px] font-mono mt-1 px-1.5 py-0.5 rounded ${syncScope.series ? 'bg-blue-400 text-black font-black' : 'bg-white/10 text-white/50'}`}>
                            {syncScope.series ? 'MARKED' : 'SKIP'}
                          </span>
                        </div>

                        {/* Column 3: Live TV */}
                        <div
                          onClick={() => setSyncScope(prev => ({ ...prev, live: !prev.live }))}
                          className={`p-3 border rounded-lg flex flex-col items-center justify-center text-center cursor-pointer transition-all select-none ${
                            syncScope.live
                              ? 'bg-yellow-400/15 border-yellow-400 text-yellow-400 shadow-[0_0_12px_rgba(250,204,21,0.25)] font-black'
                              : 'bg-black/50 border-white/10 opacity-50 hover:opacity-100 hover:border-white/30 text-white'
                          }`}
                        >
                          <Radio className={`w-5 h-5 mb-1.5 ${syncScope.live ? 'text-yellow-400' : 'text-white/60'}`} />
                          <span className="text-[10px] font-mono uppercase font-black tracking-wider leading-tight">LIVE TV</span>
                          <span className={`text-[7.5px] font-mono mt-1 px-1.5 py-0.5 rounded ${syncScope.live ? 'bg-yellow-400 text-black font-black' : 'bg-white/10 text-white/50'}`}>
                            {syncScope.live ? 'MARKED' : 'SKIP'}
                          </span>
                        </div>
                      </div>
                      {!syncScope.movies && !syncScope.series && !syncScope.live && (
                        <p className="text-[8px] font-mono text-yellow-400 text-center uppercase animate-pulse">
                          * Please mark at least 1 column to extract data
                        </p>
                      )}
                    </div>

                    {/* Direct Source Toggle Option */}
                    <div className="p-3 bg-black/80 border border-[#00FF00]/30 rounded flex items-center justify-between gap-3 cursor-pointer hover:border-[#00FF00] transition-all" onClick={() => setResolveDirectSource(!resolveDirectSource)}>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[10px] font-black uppercase text-[#00FF00] flex items-center gap-1.5">
                          <Zap className="w-3 h-3 text-[#00FF00]" />
                          DIRECT SOURCE EXTRACTOR (302 RESOLVER)
                        </span>
                        <span className="text-[8px] opacity-50 uppercase">
                          Auto-resolve 302 redirects to extract raw CDN storage links
                        </span>
                      </div>
                      <input 
                        type="checkbox"
                        checked={resolveDirectSource}
                        onChange={e => setResolveDirectSource(e.target.checked)}
                        className="w-4 h-4 accent-[#00FF00] cursor-pointer"
                        onClick={e => e.stopPropagation()}
                      />
                    </div>
                  </div>

                  <button 
                    type="submit" 
                    disabled={loading}
                    className="w-full btn-hacker flex items-center justify-center gap-2 py-4 group"
                  >
                    {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Key className="w-5 h-5" />}
                    {loading ? 'BYPASSING_SECURITY...' : 'INITIALIZE_SYNC'}
                  </button>

                  {error && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-red-500 text-[10px] text-center uppercase font-bold mt-2">
                       ACCESS_ERROR: {error}
                    </motion.div>
                  )}
                </form>
              </motion.div>
            )}

            {authMode === 'm3u' && (
              <motion.div 
                key="m3u"
                initial={{ x: 20, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -20, opacity: 0 }}
              >
                <form onSubmit={handleM3ULogin} className="hacker-border bg-black/40 p-8 space-y-6">
                  <div className="flex items-center gap-3 mb-6">
                    <button onClick={() => setAuthMode('gateway')} className="p-2 hover:bg-[#00FF00]/10 rounded-full transition-colors">
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <span className="text-xs uppercase font-black tracking-widest">M3U Data Tunneling</span>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <Globe className="w-3 h-3" /> M3U URL / SOURCE
                      </label>
                      <input 
                        type="text" 
                        value={m3uUrl} 
                        onChange={e => setM3uUrl(e.target.value)}
                        placeholder="http://iptv.provider:8080/get.php?... or https://..."
                        className="w-full bg-black/60 border border-[#00FF00]/20 p-3 text-xs outline-none focus:border-[#00FF00] transition-all"
                        required
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <Zap className="w-3 h-3 text-yellow-500" /> Terminal Access Key
                      </label>
                      <input 
                        type="text" 
                        value={accessKey} 
                        onChange={e => setAccessKey(e.target.value)}
                        placeholder="XXXX-XXXX-XXXX-XXXX"
                        className="w-full bg-black/60 border border-yellow-500/20 p-3 text-xs outline-none focus:border-yellow-500 transition-all"
                        required
                      />
                    </div>

                    {/* Content Extraction Scope: 3 Columns (Movies, Web Series, Live TV) */}
                    <div className="space-y-2 pt-2 border-t border-[#00FF00]/10">
                      <div className="flex items-center justify-between px-1">
                        <label className="text-[10px] font-mono font-black uppercase text-[#00FF00] tracking-wider flex items-center gap-1.5">
                          <Filter className="w-3 h-3 text-[#00FF00]" />
                          <span>CHOOSE EXTRACTION DATA:</span>
                        </label>
                        <span className="text-[8px] font-mono opacity-50 uppercase text-white">SELECT 1 OR ALL 3</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {/* Column 1: Movies */}
                        <div
                          onClick={() => setSyncScope(prev => ({ ...prev, movies: !prev.movies }))}
                          className={`p-3 border rounded-lg flex flex-col items-center justify-center text-center cursor-pointer transition-all select-none ${
                            syncScope.movies
                              ? 'bg-[#00FF00]/15 border-[#00FF00] text-[#00FF00] shadow-[0_0_12px_rgba(0,255,0,0.25)] font-black'
                              : 'bg-black/50 border-white/10 opacity-50 hover:opacity-100 hover:border-white/30 text-white'
                          }`}
                        >
                          <Film className={`w-5 h-5 mb-1.5 ${syncScope.movies ? 'text-[#00FF00]' : 'text-white/60'}`} />
                          <span className="text-[10px] font-mono uppercase font-black tracking-wider leading-tight">MOVIES</span>
                          <span className={`text-[7.5px] font-mono mt-1 px-1.5 py-0.5 rounded ${syncScope.movies ? 'bg-[#00FF00] text-black font-black' : 'bg-white/10 text-white/50'}`}>
                            {syncScope.movies ? 'MARKED' : 'SKIP'}
                          </span>
                        </div>

                        {/* Column 2: Web Series */}
                        <div
                          onClick={() => setSyncScope(prev => ({ ...prev, series: !prev.series }))}
                          className={`p-3 border rounded-lg flex flex-col items-center justify-center text-center cursor-pointer transition-all select-none ${
                            syncScope.series
                              ? 'bg-blue-500/15 border-blue-400 text-blue-400 shadow-[0_0_12px_rgba(59,130,246,0.25)] font-black'
                              : 'bg-black/50 border-white/10 opacity-50 hover:opacity-100 hover:border-white/30 text-white'
                          }`}
                        >
                          <Tv className={`w-5 h-5 mb-1.5 ${syncScope.series ? 'text-blue-400' : 'text-white/60'}`} />
                          <span className="text-[10px] font-mono uppercase font-black tracking-wider leading-tight">WEB SERIES</span>
                          <span className={`text-[7.5px] font-mono mt-1 px-1.5 py-0.5 rounded ${syncScope.series ? 'bg-blue-400 text-black font-black' : 'bg-white/10 text-white/50'}`}>
                            {syncScope.series ? 'MARKED' : 'SKIP'}
                          </span>
                        </div>

                        {/* Column 3: Live TV */}
                        <div
                          onClick={() => setSyncScope(prev => ({ ...prev, live: !prev.live }))}
                          className={`p-3 border rounded-lg flex flex-col items-center justify-center text-center cursor-pointer transition-all select-none ${
                            syncScope.live
                              ? 'bg-yellow-400/15 border-yellow-400 text-yellow-400 shadow-[0_0_12px_rgba(250,204,21,0.25)] font-black'
                              : 'bg-black/50 border-white/10 opacity-50 hover:opacity-100 hover:border-white/30 text-white'
                          }`}
                        >
                          <Radio className={`w-5 h-5 mb-1.5 ${syncScope.live ? 'text-yellow-400' : 'text-white/60'}`} />
                          <span className="text-[10px] font-mono uppercase font-black tracking-wider leading-tight">LIVE TV</span>
                          <span className={`text-[7.5px] font-mono mt-1 px-1.5 py-0.5 rounded ${syncScope.live ? 'bg-yellow-400 text-black font-black' : 'bg-white/10 text-white/50'}`}>
                            {syncScope.live ? 'MARKED' : 'SKIP'}
                          </span>
                        </div>
                      </div>
                      {!syncScope.movies && !syncScope.series && !syncScope.live && (
                        <p className="text-[8px] font-mono text-yellow-400 text-center uppercase animate-pulse">
                          * Please mark at least 1 column to extract data
                        </p>
                      )}
                    </div>

                    {/* Direct Source Toggle Option */}
                    <div className="p-3 bg-black/80 border border-[#00FF00]/30 rounded flex items-center justify-between gap-3 cursor-pointer hover:border-[#00FF00] transition-all" onClick={() => setResolveDirectSource(!resolveDirectSource)}>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[10px] font-black uppercase text-[#00FF00] flex items-center gap-1.5">
                          <Zap className="w-3 h-3 text-[#00FF00]" />
                          DIRECT SOURCE EXTRACTOR (302 RESOLVER)
                        </span>
                        <span className="text-[8px] opacity-50 uppercase">
                          Auto-resolve 302 redirects to extract raw CDN storage links
                        </span>
                      </div>
                      <input 
                        type="checkbox"
                        checked={resolveDirectSource}
                        onChange={e => setResolveDirectSource(e.target.checked)}
                        className="w-4 h-4 accent-[#00FF00] cursor-pointer"
                        onClick={e => e.stopPropagation()}
                      />
                    </div>

                    <p className="text-[8px] opacity-30 uppercase text-center leading-relaxed">
                      Provider must support CORS extraction. If blocked, local file injection is required.
                    </p>
                  </div>

                  <button 
                    type="submit" 
                    disabled={loading}
                    className="w-full btn-hacker flex items-center justify-center gap-2 py-4 group"
                  >
                    {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Activity className="w-5 h-5" />}
                    {loading ? 'EXTRACTING_PAYLOAD...' : 'START_EXTRACTION'}
                  </button>

                  {error && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-red-500 text-[10px] text-center uppercase font-bold mt-2">
                       PAYLOAD_ERROR: {error}
                    </motion.div>
                  )}
                </form>
              </motion.div>
            )}

            {authMode === 'master' && (
              <motion.div 
                key="master"
                initial={{ x: 20, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -20, opacity: 0 }}
              >
                <div className="hacker-border bg-black/40 p-8 space-y-6">
                  <div className="flex items-center gap-3 mb-6">
                    <button onClick={() => setAuthMode('gateway')} className="p-2 hover:bg-[#00FF00]/10 rounded-full transition-colors">
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <span className="text-xs uppercase font-black tracking-widest text-[#00FF00]">MASTER_SYNC // CLOUD_ACCESS</span>
                  </div>

                  <div className="space-y-4">
                    <div className="p-4 bg-[#00FF00]/5 border border-[#00FF00]/20 text-center">
                       <ShieldCheck className="w-12 h-12 text-[#00FF00] mx-auto mb-2 animate-pulse" />
                       <p className="text-[10px] opacity-60 uppercase">System requires a valid authorization key to bypass server security.</p>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <Key className="w-3 h-3 text-[#00FF00]" /> CRYPTOGRAPHIC_ACCESS_KEY
                      </label>
                      <input 
                        type="text" 
                        value={accessKey}
                        onChange={e => setAccessKey(e.target.value)}
                        placeholder="ENTER_MASTER_KEY"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleMasterAccess();
                        }}
                        className="w-full bg-black/60 border border-[#00FF00]/40 p-4 text-sm font-black tracking-widest outline-none focus:border-[#00FF00] transition-all text-center placeholder:opacity-20"
                        autoFocus
                      />
                    </div>

                    <button 
                      onClick={() => handleMasterAccess()}
                      disabled={loading || !accessKey}
                      className="w-full py-4 bg-[#00FF00] text-black font-black uppercase tracking-[0.2em] text-xs hover:bg-[#00FF00]/90 transition-all flex items-center justify-center gap-2 group disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {loading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <>
                          <Cpu className="w-4 h-4 group-hover:rotate-90 transition-transform" />
                          SYSTEM_ENTER
                        </>
                      )}
                    </button>
                    
                    <p className="text-[8px] opacity-20 uppercase text-center mt-4">
                      AUTHORIZED PERSONNEL ONLY. ALL ATTEMPTS LOGGED.
                    </p>
                  </div>

                  {error && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-red-500 text-[10px] text-center uppercase font-bold mt-2">
                       {error}
                    </motion.div>
                  )}
                </div>
              </motion.div>
            )}

            {authMode === 'admin' && (
              <motion.div 
                key="admin"
                initial={{ x: 20, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -20, opacity: 0 }}
              >
                <form onSubmit={handleAdminAuth} className="hacker-border bg-black/40 p-8 space-y-6">
                  <div className="flex items-center gap-3 mb-6">
                    <button onClick={() => setAuthMode('gateway')} className="p-2 hover:bg-[#00FF00]/10 rounded-full transition-colors">
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <span className="text-xs uppercase font-black tracking-widest text-red-500">ROOT // ADMIN CRYPT</span>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase opacity-50 flex items-center gap-2 px-1">
                        <ShieldAlert className="w-3 h-3 text-red-500" /> Administrative Keypad
                      </label>
                      <input 
                        type="password" 
                        value={adminPass} 
                        onChange={e => setAdminPass(e.target.value)}
                        placeholder="ENTER_ROOT_KEY"
                        className="w-full bg-black/60 border border-red-500/20 p-3 text-xs outline-none focus:border-red-500 transition-all text-red-500"
                        required
                        autoFocus
                      />
                    </div>
                  </div>

                  <button 
                    type="submit" 
                    disabled={loading}
                    className="w-full border border-red-500/40 bg-red-500/10 hover:bg-red-500 hover:text-black text-red-500 font-black uppercase text-xs transition-all flex items-center justify-center gap-2 py-4"
                  >
                    {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Lock className="w-5 h-5" />}
                    {loading ? 'OVERRIDING_PROTOCOL...' : 'EXECUTE_ROOT_ACCESS'}
                  </button>

                  {error && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-red-500 text-[10px] text-center uppercase font-bold mt-2">
                       ACCESS_DENIED: {error}
                    </motion.div>
                  )}
                </form>
              </motion.div>
            )}
          </AnimatePresence>

          {loading && (
            <HackingLoader 
              progress={loginProgress} 
              step={loadingStep} 
            />
          )}

          <footer className="text-center opacity-20 text-[9px] uppercase tracking-tighter">
            Neural Tunnel Status: {loading ? 'DIVERGING' : 'STANDBY'} // Protocol: SECURE
          </footer>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#020202] text-[#00FF00] font-mono flex flex-col pb-16 lg:pb-0">
      {/* Top Header */}
      <header className="h-16 border-b border-[#00FF00]/10 px-4 lg:px-6 flex items-center justify-between bg-black/80 backdrop-blur-md sticky top-0 z-50">
        <div className="flex items-center gap-3 lg:gap-4">
          <Terminal className="w-5 h-5 lg:w-6 h-6 text-[#00FF00]" />
          <div>
            <h2 className="text-[10px] lg:text-sm font-black uppercase tracking-widest glow-text">NEURAL // COMMAND</h2>
            <div className="flex items-center gap-2 text-[7px] lg:text-[8px] opacity-40 uppercase tracking-widest">
              SYSTEM: ONLINE | SESSION: {(isAdminSession && !isDataLoaded) ? 'ROOT_ADMIN' : (auth.username || 'GUEST').toUpperCase()}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 lg:gap-6">
          {!isAdminSession || isDataLoaded ? (
            <>
              {/* Upload & Sync to Corex Server Quick Action */}
              <button
                id="topbar-corex-upload-btn"
                onClick={() => openCorexUpload(currentView === 'series' ? 'series' : currentView === 'live' ? 'live' : 'movie', selectedCategory)}
                className="text-[8px] lg:text-[10px] uppercase font-bold border border-fuchsia-400/70 bg-fuchsia-500/15 hover:bg-fuchsia-400 hover:text-black text-fuchsia-300 px-2 lg:px-3 py-1 transition-all flex items-center gap-1 shadow-[0_0_12px_rgba(232,121,249,0.2)]"
                title="Upload categories or smart-sync missing content to Corex Server"
              >
                <Upload className="w-3 h-3" />
                <span className="hidden sm:inline">UPLOAD COREX</span>
                <span className="sm:hidden">COREX</span>
              </button>

              {/* Multi-Select Category IDs Quick Action */}
              <button
                id="topbar-category-ids-btn"
                onClick={() => openCategoryIdPicker(currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : currentView === 'live' ? 'live' : 'both')}
                className="text-[8px] lg:text-[10px] uppercase font-bold border border-[#00FF00]/50 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black text-[#00FF00] px-2 lg:px-3 py-1 transition-all flex items-center gap-1"
                title="Multi-Select & Copy Movies / Web Series Category IDs"
              >
                <Hash className="w-3 h-3" />
                <span>CAT IDs</span>
              </button>

              {/* Hourly Recent Poster Machine Quick Action */}
              <button 
                id="topbar-hourly-poster-btn"
                onClick={() => openRecentPosterGenerator(currentView === 'movies' ? 'movie' : 'series')}
                className="text-[8px] lg:text-[10px] uppercase font-bold border border-yellow-400/50 bg-yellow-400/10 hover:bg-yellow-400 hover:text-black text-yellow-400 px-2.5 lg:px-3 py-1 transition-all flex items-center gap-1.5 shadow-[0_0_10px_rgba(250,204,21,0.15)]"
                title="Generate Time-Based Posters (Last 24h, 48h, etc.)"
              >
                <Clock className="w-3.5 h-3.5 text-yellow-400 animate-pulse" />
                <span className="hidden sm:inline">HOURLY POSTERS</span>
                <span className="sm:hidden">POSTERS</span>
              </button>

              {/* Direct Source Quick Toggle */}
              <button 
                onClick={() => setResolveDirectSource(!resolveDirectSource)}
                className={`text-[8px] lg:text-[10px] uppercase font-bold border px-2.5 lg:px-3 py-1 transition-all flex items-center gap-1.5 ${
                  resolveDirectSource 
                    ? 'border-[#00FF00] bg-[#00FF00]/20 text-[#00FF00] shadow-[0_0_10px_rgba(0,255,0,0.3)]' 
                    : 'border-yellow-500/40 text-yellow-500/80 hover:border-yellow-500 hover:text-yellow-500'
                }`}
                title="Toggle 302 Direct Source Link Resolver"
              >
                <Zap className={`w-3 h-3 ${resolveDirectSource ? 'text-[#00FF00] animate-pulse' : 'text-yellow-500'}`} />
                <span>302 DIRECT SOURCE: {resolveDirectSource ? 'ON' : 'OFF'}</span>
              </button>
            </>
          ) : null}

          <div className="hidden lg:flex items-center gap-4 border-l border-[#00FF00]/10 pl-4">
            <Stat label="STATUS" val={isAdminSession && !isDataLoaded ? 'ADMIN_VAULT' : 'CONNECTED'} />
            <Stat label="CORE" val="STABLE" />
          </div>
          <button 
            onClick={handleLogout}
            className="text-[8px] lg:text-[10px] uppercase font-bold border border-red-500/30 px-2 lg:px-3 py-1 hover:bg-red-500 hover:text-black transition-all"
          >
            {isAdminSession && !isDataLoaded ? 'Exit Admin' : 'Kill Session'}
          </button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden relative">
        {/* Navigation Rail (Desktop Only) */}
        <aside className="hidden lg:flex w-20 lg:w-64 border-r border-[#00FF00]/10 flex-col bg-black/40">
          <div className="flex-1 py-6 flex flex-col gap-2">
            {(!isAdminSession || isDataLoaded) && (
              <>
                <SidebarBtn 
                  icon={<Home />} 
                  label="Overview" 
                  active={currentView === 'home'} 
                  onClick={() => { setCurrentView('home'); setSelectedCategory(null); }} 
                />
                <SidebarBtn 
                  icon={<Film />} 
                  label="Movie Archive" 
                  active={currentView === 'movies'} 
                  onClick={() => { setCurrentView('movies'); setSelectedCategory(null); }} 
                />
                <SidebarBtn 
                  icon={<Tv />} 
                  label="Series Vault" 
                  active={currentView === 'series'} 
                  onClick={() => { setCurrentView('series'); setSelectedCategory(null); }} 
                />
                <SidebarBtn 
                  icon={<Radio className="text-yellow-400" />} 
                  label="Live TV Archive" 
                  active={currentView === 'live'} 
                  onClick={() => { setCurrentView('live'); setSelectedCategory(null); }} 
                />

                <SidebarBtn 
                  icon={<Clock className="text-yellow-400" />} 
                  label="Hourly Posters" 
                  active={false} 
                  onClick={() => openRecentPosterGenerator(currentView === 'movies' ? 'movie' : 'series')} 
                />
                <SidebarBtn 
                  icon={<Hash className="text-[#00FF00]" />} 
                  label="Category IDs" 
                  active={showCategoryIdPicker} 
                  onClick={() => openCategoryIdPicker(currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : currentView === 'live' ? 'live' : 'both')} 
                />
                <SidebarBtn 
                  icon={<Upload className="text-fuchsia-400" />} 
                  label="Upload to Corex" 
                  active={showCorexModal} 
                  onClick={() => openCorexUpload(currentView === 'series' ? 'series' : currentView === 'live' ? 'live' : 'movie', selectedCategory)} 
                />
              </>
            )}

            {(isAdminSession || auth.username === adminAuth.username) && (
              <SidebarBtn 
                icon={<Shield className="text-red-500" />} 
                label="Key Control" 
                active={currentView === 'admin_panel'} 
                onClick={() => { setCurrentView('admin_panel'); setSelectedCategory(null); }} 
              />
            )}

            {isAdminSession && !isDataLoaded && (
              <SidebarBtn
                icon={<Key className="text-[#00FF00]" />}
                label="Login Gateway"
                active={false}
                onClick={handleLogout}
              />
            )}

            <div className="my-6 px-6">
              <div className="h-[1px] bg-[#00FF00]/10 w-full" />
            </div>

            <div className="px-6 mb-4 flex items-center justify-between">
              <span className="text-[9px] uppercase opacity-40 font-bold tracking-tighter">DATA_SCHEMAS</span>
              {selectedCategory && (
                <button onClick={() => downloadFullCategory(selectedCategory, "Category")} className="text-[#00FF00] hover:scale-110 transition-transform">
                  <Download className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-4 space-y-1 custom-scrollbar">
              {(currentView === 'movies' ? augmentedVodCats : currentView === 'series' ? augmentedSeriesCats : augmentedLiveCats).map(cat => {
                const count = getCategoryCount(cat.category_id, currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : 'live');
                const itemLabel = currentView === 'movies' ? (count === 1 ? 'MOV' : 'MOVIES') : currentView === 'series' ? 'SERIES' : (count === 1 ? 'CH' : 'CHANNELS');
                const isSelected = selectedCategory === cat.category_id;

                return (
                  <button
                    key={cat.category_id}
                    onClick={() => setCategorySelection({ id: cat.category_id, name: cat.category_name })}
                    className={`w-full text-left text-[10px] p-2 hover:bg-[#00FF00]/5 transition-all truncate uppercase flex items-center justify-between gap-1.5 group ${
                      isSelected ? 'bg-[#00FF00] text-black font-bold' : 'opacity-60'
                    }`}
                  >
                    <span className="truncate">&gt; {cat.category_name}</span>
                    <div className="flex flex-col items-end flex-shrink-0">
                      <span className={`text-[8px] font-mono px-1 py-0.2 rounded border ${
                        isSelected ? 'border-black text-black bg-black/10' : 'border-[#00FF00]/30 text-[#00FF00] bg-black/60'
                      }`}>
                        ID:{cat.category_id}
                      </span>
                      <span className={`text-[7px] font-mono mt-0.5 font-bold ${
                        isSelected ? 'text-black font-black' : 'text-[#00FF00]/80'
                      }`}>
                        {count.toLocaleString()} {itemLabel}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 border-t border-[#00FF00]/10 bg-black/60 h-40 overflow-hidden hidden lg:block">
             <div className="flex items-center gap-2 text-[9px] opacity-40 uppercase mb-2">
               <Activity className="w-3 h-3" /> Live Feed
             </div>
             <div className="space-y-1 text-[8px] opacity-30 font-mono">
               {logs.map((log, i) => <div key={i} className="truncate">{log}</div>)}
             </div>
          </div>
        </aside>

        {/* Mobile Categories Overlay */}
        <AnimatePresence>
          {showMobileCats && (
            <motion.div 
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              className="lg:hidden fixed inset-y-0 left-0 w-4/5 max-w-xs bg-[#050505] z-50 p-6 flex flex-col hacker-border border-r border-[#00FF00]/30 shadow-[0_0_20px_rgba(0,255,0,0.2)]"
            >
               <div className="flex items-center justify-between mb-8">
                 <h3 className="text-sm font-black uppercase tracking-widest text-[#00FF00]">Categories</h3>
                 <button onClick={() => setShowMobileCats(false)} className="text-[#00FF00]/40"><RefreshCcw className="w-5 h-5 rotate-45" /></button>
               </div>

               <div className="flex-1 overflow-y-auto space-y-2 custom-scrollbar">
                 {(currentView === 'movies' ? augmentedVodCats : currentView === 'series' ? augmentedSeriesCats : augmentedLiveCats).map(cat => {
                   const count = getCategoryCount(cat.category_id, currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : 'live');
                   const itemLabel = currentView === 'movies' ? (count === 1 ? 'MOVIE' : 'MOVIES') : currentView === 'series' ? 'SERIES' : (count === 1 ? 'CHANNEL' : 'CHANNELS');
                   const isSelected = selectedCategory === cat.category_id;

                   return (
                     <button
                       key={cat.category_id}
                       onClick={() => setCategorySelection({ id: cat.category_id, name: cat.category_name })}
                       className={`w-full text-left text-[11px] p-3 border transition-all truncate uppercase flex items-center justify-between gap-2 ${
                         isSelected ? 'border-[#00FF00] bg-[#00FF00]/10 text-[#00FF00] font-bold' : 'border-[#00FF00]/10 opacity-60'
                       }`}
                     >
                       <span className="truncate">{cat.category_name}</span>
                       <div className="flex flex-col items-end flex-shrink-0">
                         <span className="text-[9px] font-mono px-2 py-0.5 bg-black/80 text-[#00FF00] border border-[#00FF00]/50 rounded flex-shrink-0">
                           ID: {cat.category_id}
                         </span>
                         <span className="text-[8px] font-mono mt-1 text-[#00FF00]/90 font-bold">
                           {count.toLocaleString()} {itemLabel}
                         </span>
                       </div>
                     </button>
                   );
                 })}
               </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Content Console */}
        <main className="flex-1 overflow-y-auto custom-scrollbar bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-[#0a0a0a] to-black">
          <div className="max-w-7xl mx-auto p-4 lg:p-8 space-y-8 lg:space-y-12">
            
            {loading ? (
              <div className="h-[60vh] flex flex-col items-center justify-center space-y-4">
                <Loader2 className="w-12 h-12 text-[#00FF00] animate-spin" />
                <p className="text-xs uppercase tracking-[0.5em] animate-pulse">Synchronizing Neural Path...</p>
              </div>
            ) : (
              <AnimatePresence mode="wait">
                <motion.div
                  key={currentView + selectedCategory}
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.2 }}
                >
                  {currentView === 'admin_panel' ? (
                    <div className="space-y-6">
                       <header className="border-b border-red-500/20 pb-6 flex flex-col xl:flex-row xl:items-center justify-between gap-6">
                         <div className="flex items-center gap-4">
                           <Shield className="w-8 h-8 text-red-500 flex-shrink-0" />
                           <div>
                             <h2 className="text-xl md:text-2xl font-black uppercase italic tracking-tighter text-red-500">
                               Terminal Access Control
                             </h2>
                             <p className="text-[10px] opacity-60 uppercase font-black">
                               Standalone Admin Vault — Create, Change &amp; Delete Terminal Access Keys
                             </p>
                           </div>
                         </div>
                         
                         <div className="flex flex-col sm:flex-row gap-3 w-full xl:w-auto">
                           <div className="relative group flex-1 xl:w-64">
                             <input 
                               type="text"
                               value={customKeyName}
                               onChange={(e) => setCustomKeyName(e.target.value)}
                               placeholder="NEW_KEY_NAME (MIN 4 CHARS OR AUTO)"
                               className="w-full bg-black border border-red-500/30 p-3 text-[10px] uppercase font-bold outline-none focus:border-red-500 transition-all placeholder:opacity-30"
                             />
                             <div className="absolute top-0 right-3 h-full flex items-center pointer-events-none">
                               <Key className="w-3 h-3 opacity-20" />
                             </div>
                           </div>
                           <button 
                             onClick={generateNewKey}
                             disabled={isGeneratingKey}
                             className="bg-red-500 text-black px-6 py-3 font-black uppercase text-xs hover:bg-red-600 transition-all shadow-[0_0_20px_rgba(239,68,68,0.3)] disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
                           >
                             {isGeneratingKey ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                             {isGeneratingKey ? 'CREATING...' : 'CREATE_KEY'}
                           </button>
                           <button
                             type="button"
                             onClick={() => fetchAdminKeys(true)}
                             className="border border-white/20 hover:border-[#00FF00] text-white/80 hover:text-[#00FF00] px-4 py-3 font-black uppercase text-xs flex items-center justify-center gap-2 transition-all"
                             title="Refresh keys and retry cloud sync"
                           >
                             <RefreshCcw className="w-3.5 h-3.5" />
                             <span>REFRESH</span>
                           </button>
                         </div>
                       </header>

                       {adminFeedback && (
                         <div
                           className={`p-3 border rounded text-[11px] font-mono font-bold uppercase flex items-center justify-between gap-3 ${
                             adminFeedback.type === 'success'
                               ? 'bg-[#00FF00]/10 border-[#00FF00]/50 text-[#00FF00]'
                               : 'bg-red-500/10 border-red-500/50 text-red-400'
                           }`}
                         >
                           <span>{adminFeedback.msg}</span>
                           <button onClick={() => setAdminFeedback(null)} className="opacity-60 hover:opacity-100">
                             <X className="w-3.5 h-3.5" />
                           </button>
                         </div>
                       )}

                       <div className="grid gap-4">
                         {adminKeys.length === 0 ? (
                           <div className="h-64 border border-dashed border-white/10 flex flex-col items-center justify-center gap-2 opacity-40 uppercase text-xs italic tracking-widest">
                             <span>No_Active_Keys_In_Database</span>
                             <span className="text-[9px] not-italic">Create a Terminal Access Key above to enable Xtream / M3U / Master logins</span>
                           </div>
                         ) : (
                           adminKeys.map(k => {
                             const isEditingThis = editingKeyId === k.id;
                             return (
                               <div key={k.id} className="hacker-border bg-black/40 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                                 <div className="flex items-center gap-4 md:gap-6 flex-1 min-w-0">
                                   <div className="w-10 h-10 bg-red-500/10 border border-red-500/20 rounded flex items-center justify-center flex-shrink-0">
                                     <Zap className="w-5 h-5 text-yellow-500" />
                                   </div>
                                   <div className="space-y-1 min-w-0 flex-1">
                                     {isEditingThis ? (
                                       <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                         <input
                                           type="text"
                                           value={editingKeyValue}
                                           onChange={(e) => setEditingKeyValue(e.target.value)}
                                           placeholder="ENTER NEW KEY (MIN 4 CHARS)"
                                           className="flex-1 bg-black border border-[#00FF00] px-3 py-2 text-xs md:text-sm font-black tracking-widest uppercase text-[#00FF00] outline-none"
                                           autoFocus
                                         />
                                         <div className="flex items-center gap-2">
                                           <button
                                             type="button"
                                             disabled={isUpdatingKey}
                                             onClick={() => updateLicenseKey(k.id, k.createdAt)}
                                             className="px-3 py-2 bg-[#00FF00] text-black font-black text-[10px] uppercase flex items-center gap-1 hover:bg-[#00FF00]/80 disabled:opacity-50"
                                           >
                                             {isUpdatingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                                             <span>SAVE KEY</span>
                                           </button>
                                           <button
                                             type="button"
                                             onClick={() => {
                                               setEditingKeyId(null);
                                               setEditingKeyValue('');
                                             }}
                                             className="px-3 py-2 border border-white/20 text-white/70 hover:text-white text-[10px] font-black uppercase"
                                           >
                                             CANCEL
                                           </button>
                                         </div>
                                       </div>
                                     ) : (
                                       <div className="text-sm md:text-lg font-black tracking-[0.2em] text-white truncate select-all">
                                         [{k.key}]
                                       </div>
                                     )}
                                     <div className="text-[8px] opacity-40 uppercase font-bold tracking-widest truncate">
                                       UID: {k.id} // SECURE_ACCESS_LICENSE {k.updatedAt ? `// UPDATED` : ''}
                                     </div>
                                   </div>
                                 </div>

                                 {!isEditingThis && (
                                   <div className="flex items-center gap-2 justify-end flex-shrink-0">
                                     <button 
                                       onClick={() => {
                                         copyToClipboard(k.key);
                                         setCopiedAdminKeyId(k.id);
                                         addLog(`COPIED_KEY: ${k.key}`);
                                         setTimeout(() => setCopiedAdminKeyId(null), 1500);
                                       }}
                                       className="px-3 py-2 border border-white/15 hover:border-white/50 text-white/70 hover:text-white text-[10px] font-black uppercase flex items-center gap-1.5 transition-all"
                                       title="Copy Key"
                                     >
                                       {copiedAdminKeyId === k.id ? <Check className="w-3.5 h-3.5 text-[#00FF00]" /> : <Copy className="w-3.5 h-3.5" />}
                                       <span>{copiedAdminKeyId === k.id ? 'COPIED' : 'COPY'}</span>
                                     </button>
                                     <button 
                                       onClick={() => {
                                         setEditingKeyId(k.id);
                                         setEditingKeyValue(k.key);
                                         setAdminFeedback(null);
                                       }}
                                       className="px-3 py-2 border border-cyan-400/40 bg-cyan-500/10 hover:bg-cyan-400 text-cyan-300 hover:text-black text-[10px] font-black uppercase flex items-center gap-1.5 transition-all"
                                       title="Change / Edit Key"
                                     >
                                       <Pencil className="w-3.5 h-3.5" />
                                       <span>CHANGE</span>
                                     </button>
                                     <button 
                                       onClick={() => deleteKey(k.id, k.key)}
                                       className="px-3 py-2 border border-red-500/30 hover:border-red-500 bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-black text-[10px] font-black uppercase flex items-center gap-1.5 transition-all"
                                       title="Delete Key"
                                     >
                                       <Trash2 className="w-3.5 h-3.5" />
                                       <span>DELETE</span>
                                     </button>
                                   </div>
                                 )}
                               </div>
                             );
                           })
                         )}
                       </div>
                    </div>
                  ) : currentView === 'home' ? (
                    <div className="grid grid-cols-1 gap-8 lg:gap-12">
                      <div className="space-y-6">
                        <header className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#00FF00]/20 pb-4 gap-3">
                          <div className="flex items-center gap-3">
                            <Zap className="w-5 h-5 lg:w-6 lg:h-6 text-yellow-400" />
                            <h3 className="text-sm lg:text-xl font-bold uppercase italic tracking-tighter">Recently Cracked Movies (Unlimited)</h3>
                          </div>
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <button
                              onClick={() => openCategoryIdPicker('movies')}
                              className="text-[8px] lg:text-[10px] uppercase font-black flex items-center gap-1 border border-[#00FF00]/50 bg-black hover:bg-[#00FF00] hover:text-black px-2.5 py-1 text-[#00FF00] transition-all"
                              title="Multi-select and copy Movie Category IDs"
                            >
                              <Hash className="w-3 h-3" /> Copy Cat IDs
                            </button>
                            <button
                              onClick={() => openCenterScanner('movies', 'all')}
                              className="text-[8px] lg:text-[10px] uppercase font-black flex items-center gap-1.5 border border-[#00FF00]/60 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black px-2.5 py-1 text-[#00FF00] transition-all"
                            >
                              <GitBranch className="w-3 h-3" /> Center Link Scanner
                            </button>
                            <button
                              id="home-movie-hourly-poster-btn"
                              onClick={() => openRecentPosterGenerator('movie')}
                              className="text-[8px] lg:text-[10px] uppercase font-bold border border-yellow-400/50 bg-yellow-400/10 hover:bg-yellow-400 hover:text-black text-yellow-400 px-2.5 py-1 transition-all flex items-center gap-1.5 shadow-[0_0_10px_rgba(250,204,21,0.15)]"
                              title="Generate Movie Poster by Hours (e.g. Last 24 Hours)"
                            >
                              <Clock className="w-3.5 h-3.5 text-yellow-400 animate-pulse" />
                              <span>HOURLY MOVIE POSTER</span>
                            </button>
                            <button 
                              onClick={() => {
                                setCurrentView('movies');
                                setCategorySelection({ id: 'recently_added', name: 'Recently Cracked Movies' });
                              }} 
                              className="text-[8px] lg:text-[10px] uppercase font-bold opacity-50 hover:opacity-100 flex items-center gap-1.5 border border-white/10 px-2 py-1"
                            >
                               Full Archive <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                        </header>
                        <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 lg:gap-4">
                          {recentlyAddedMovies.slice(0, 100).map(item => (
                            <React.Fragment key={item.stream_id}>
                              <ContentCard 
                                item={item} 
                                type="movie" 
                                xtream={xtream!} 
                                addLog={addLog} 
                                categories={vodCats}
                                episodeRegistry={episodeRegistry}
                                setEpisodeRegistry={setEpisodeRegistry}
                                iconRegistry={iconRegistry}
                                setIconRegistry={setIconRegistry}
                                onSelectDetail={(item, type) => setSelectedMediaDetail({ item, type })}
                                isM3UMode={isM3UMode}
                                resolveDirectSource={resolveDirectSource}
                              />
                            </React.Fragment>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-6">
                        <header className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#00FF00]/20 pb-4 gap-3 text-blue-400">
                          <div className="flex items-center gap-3">
                            <BarChart3 className="w-5 h-5 lg:w-6 lg:h-6" />
                            <h3 className="text-sm lg:text-xl font-bold uppercase italic tracking-tighter">Recently Added Web Series (Unlimited)</h3>
                          </div>
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <button
                              onClick={() => openCategoryIdPicker('series')}
                              className="text-[8px] lg:text-[10px] uppercase font-black flex items-center gap-1 border border-cyan-400/50 bg-black hover:bg-cyan-400 hover:text-black px-2.5 py-1 text-cyan-300 transition-all"
                              title="Multi-select and copy Web Series Category IDs"
                            >
                              <Hash className="w-3 h-3" /> Copy Cat IDs
                            </button>
                            <button
                              onClick={() => openCenterScanner('series', 'all')}
                              className="text-[8px] lg:text-[10px] uppercase font-black flex items-center gap-1.5 border border-cyan-400/60 bg-cyan-400/10 hover:bg-cyan-400 hover:text-black px-2.5 py-1 text-cyan-300 transition-all"
                            >
                              <GitBranch className="w-3 h-3" /> Center Link Scanner
                            </button>
                            <button
                              id="home-series-hourly-poster-btn"
                              onClick={() => openRecentPosterGenerator('series')}
                              className="text-[8px] lg:text-[10px] uppercase font-bold border border-[#00FF00]/50 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black text-[#00FF00] px-2.5 py-1 transition-all flex items-center gap-1.5 shadow-[0_0_10px_rgba(0,255,0,0.15)]"
                              title="Generate Web Series Poster by Hours (e.g. Last 24 Hours)"
                            >
                              <Clock className="w-3.5 h-3.5 text-[#00FF00] animate-pulse" />
                              <span>HOURLY SERIES POSTER</span>
                            </button>
                            <button 
                              onClick={() => {
                                setCurrentView('series');
                                setCategorySelection({ id: 'recently_added', name: 'Recently Added Web Series' });
                              }} 
                              className="text-[8px] lg:text-[10px] uppercase font-bold opacity-50 hover:opacity-100 flex items-center gap-1.5 border border-white/10 px-2 py-1 text-white/70"
                            >
                               Full Archive <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                        </header>
                        <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 lg:gap-4">
                          {recentlyAddedSeries.slice(0, 100).map(item => (
                            <React.Fragment key={item.series_id}>
                              <ContentCard 
                                item={item} 
                                type="series" 
                                xtream={xtream!} 
                                addLog={addLog} 
                                categories={seriesCats}
                                episodeRegistry={episodeRegistry}
                                setEpisodeRegistry={setEpisodeRegistry}
                                iconRegistry={iconRegistry}
                                setIconRegistry={setIconRegistry}
                                onOpenSeries={(s) => setSelectedSeriesForDetail(s)}
                                onCheckOnMaster={onCheckOnMaster}
                                onSelectDetail={(item, type) => setSelectedMediaDetail({ item, type })}
                                isM3UMode={isM3UMode}
                                resolveDirectSource={resolveDirectSource}
                              />
                            </React.Fragment>
                          ))}
                        </div>
                      </div>

                      {/* Live TV Channels Overview Section */}
                      {currentLive.length > 0 && (
                        <div className="space-y-6">
                          <header className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#00FF00]/20 pb-4 gap-3 text-yellow-400">
                            <div className="flex items-center gap-3">
                              <Radio className="w-5 h-5 lg:w-6 lg:h-6" />
                              <h3 className="text-sm lg:text-xl font-bold uppercase italic tracking-tighter">Live TV Broadcast Channels ({currentLive.length.toLocaleString()})</h3>
                            </div>
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <button
                                onClick={() => openCenterScanner('live', 'all')}
                                className="text-[8px] lg:text-[10px] uppercase font-black flex items-center gap-1.5 border border-[#00FF00]/60 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black px-2.5 py-1 text-[#00FF00] transition-all"
                              >
                                <GitBranch className="w-3 h-3" /> Center Link Scanner
                              </button>
                              <button 
                                onClick={() => {
                                  setCurrentView('live');
                                  setSelectedCategory('all');
                                }} 
                                className="text-[8px] lg:text-[10px] uppercase font-bold opacity-70 hover:opacity-100 flex items-center gap-1.5 border border-yellow-400/40 px-2 py-1 text-yellow-400"
                              >
                                Full Live TV Archive <ChevronRight className="w-3 h-3" />
                              </button>
                            </div>
                          </header>
                          <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 lg:gap-4">
                            {currentLive.slice(0, 100).map(item => (
                              <React.Fragment key={item.stream_id}>
                                <ContentCard 
                                  item={item} 
                                  type="live" 
                                  xtream={xtream!} 
                                  addLog={addLog} 
                                  categories={liveCats}
                                  episodeRegistry={episodeRegistry}
                                  setEpisodeRegistry={setEpisodeRegistry}
                                  iconRegistry={iconRegistry}
                                  setIconRegistry={setIconRegistry}
                                  onSelectDetail={(item, type) => setSelectedMediaDetail({ item, type })}
                                  isM3UMode={isM3UMode}
                                  resolveDirectSource={resolveDirectSource}
                                />
                              </React.Fragment>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-6 lg:space-y-8">
                      {!selectedCategory ? (
                        <div className="space-y-8">
                          <header className="flex flex-col md:flex-row md:items-center justify-between border-b border-[#00FF00]/20 pb-4 gap-4">
                            <h3 className="text-lg lg:text-2xl font-black uppercase italic tracking-tight glow-text flex items-center gap-4">
                              <Database className="w-5 h-5 lg:w-6 lg:h-6" />
                              Select {currentView === 'movies' ? 'Movie' : currentView === 'series' ? 'Series' : 'Live TV'} Category
                            </h3>
                            
                            <div className="flex flex-wrap items-center gap-2.5">
                              {(currentView === 'live' || currentView === 'movies' || currentView === 'series') && (
                                <>
                                  <button
                                    onClick={() => openCorexUpload(currentView === 'movies' ? 'movie' : currentView, null)}
                                    className="btn-hacker py-1.5 px-3 text-[9px] lg:text-[10px] flex items-center gap-1.5 border-fuchsia-400/80 bg-fuchsia-500/15 text-fuchsia-300 hover:bg-fuchsia-400 hover:text-black whitespace-nowrap shadow-[0_0_12px_rgba(232,121,249,0.2)]"
                                    title="Upload whole categories or smart-sync missing items to Corex Server"
                                  >
                                    <Upload className="w-3.5 h-3.5" /> UPLOAD_TO_COREX
                                  </button>
                                  <button
                                    onClick={() => openCategoryIdPicker(currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : 'live')}
                                    className="btn-hacker py-1.5 px-3 text-[9px] lg:text-[10px] flex items-center gap-1.5 border-cyan-400/70 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-400 hover:text-black whitespace-nowrap"
                                    title="Select multiple categories and copy only their Category IDs"
                                  >
                                    <Hash className="w-3.5 h-3.5" /> COPY_CATEGORY_IDs
                                  </button>
                                  <button
                                    onClick={() => openCenterScanner(currentView, 'all')}
                                    className="btn-hacker py-1.5 px-3 text-[9px] lg:text-[10px] flex items-center gap-1.5 border-[#00FF00] bg-[#00FF00]/15 text-[#00FF00] hover:bg-[#00FF00] hover:text-black whitespace-nowrap shadow-[0_0_12px_rgba(0,255,0,0.2)]"
                                  >
                                    <GitBranch className="w-3.5 h-3.5" /> CENTER_LINK_SCANNER
                                  </button>
                                </>
                              )}
                              <div className="relative hacker-border px-3 py-1 bg-black/40 flex items-center gap-2">
                                <Filter className="w-3 h-3 opacity-40 text-[#00FF00]" />
                                <input 
                                  value={categorySearchQuery}
                                  onChange={e => setCategorySearchQuery(e.target.value)}
                                  placeholder="FILTER_CATEGORIES..."
                                  className="bg-transparent border-none outline-none text-[9px] lg:text-[10px] uppercase w-full lg:w-48 text-[#00FF00]"
                                />
                              </div>
                            </div>
                          </header>

                          <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 lg:gap-4">
                            {(currentView === 'movies' ? augmentedVodCats : currentView === 'series' ? augmentedSeriesCats : augmentedLiveCats)
                              .filter(cat => cat.category_name.toLowerCase().includes(categorySearchQuery.toLowerCase()))
                              .map(cat => {
                                const count = getCategoryCount(cat.category_id, currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : 'live');
                                const itemLabel = currentView === 'movies' ? (count === 1 ? 'MOVIE' : 'MOVIES') : currentView === 'series' ? 'SERIES' : (count === 1 ? 'CHANNEL' : 'CHANNELS');

                                return (
                                  <div
                                    key={cat.category_id}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => {
                                      setCategorySelection({ id: cat.category_id, name: cat.category_name });
                                      setCategorySearchQuery(''); // Reset search when category selection is initiated
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        setCategorySelection({ id: cat.category_id, name: cat.category_name });
                                        setCategorySearchQuery('');
                                      }
                                    }}
                                    className="hacker-border bg-black/40 hover:bg-[#00FF00]/10 p-6 flex flex-col items-center justify-center text-center group transition-all relative overflow-hidden pt-8 pb-5 cursor-pointer"
                                  >
                                    {/* Category ID Badge on Top */}
                                    <div className="absolute top-2 left-2 z-10 flex items-center gap-1">
                                      <span className="px-1.5 py-0.5 text-[8px] font-mono font-black text-[#00FF00] bg-black/90 border border-[#00FF00]/60 rounded shadow-sm flex items-center gap-0.5">
                                        <Hash className="w-2 h-2 text-[#00FF00]" />
                                        <span>ID: {cat.category_id}</span>
                                      </span>
                                    </div>

                                    {/* Quantity Badge on Top Right */}
                                    <div className="absolute top-2 right-2 z-10">
                                      <span className="px-1.5 py-0.5 text-[7.5px] font-mono font-black text-black bg-[#00FF00] rounded shadow-sm">
                                        {count.toLocaleString()} {currentView === 'movies' ? 'MOV' : currentView === 'series' ? 'SER' : 'LIVE'}
                                      </span>
                                    </div>

                                    {cat.category_id === 'recently_added' ? (
                                      <Zap className="w-8 h-8 mb-3 text-yellow-500 group-hover:scale-125 transition-transform" />
                                    ) : currentView === 'live' ? (
                                      <Radio className="w-8 h-8 mb-3 text-yellow-400 group-hover:scale-110 transition-transform" />
                                    ) : (
                                      <Layers className="w-8 h-8 mb-3 opacity-40 group-hover:opacity-100 group-hover:scale-110 transition-all text-[#00FF00]" />
                                    )}
                                    <span className="text-[10px] font-black uppercase tracking-tight line-clamp-2 text-white group-hover:text-[#00FF00] transition-colors">{cat.category_name}</span>
                                    
                                    {/* Category ID and immediately below it: Total Quantity */}
                                    <div className="mt-1.5 flex flex-col items-center gap-0.5 w-full">
                                      <span className="text-[8px] font-mono font-bold text-[#00FF00]/70">#ID_{cat.category_id}</span>
                                      <span className="mt-0.5 px-2 py-0.5 text-[9px] font-mono font-black text-[#00FF00] bg-black/90 border border-[#00FF00]/40 rounded shadow-sm tracking-tight">
                                        TOTAL: <span className="text-white font-bold">{count.toLocaleString()}</span> {itemLabel}
                                      </span>
                                    </div>

                                    {/* Direct Single-Category Scan & Corex Upload Actions for Live TV, Movies & Web Series */}
                                    {(currentView === 'live' || currentView === 'movies' || currentView === 'series') && (
                                      <div className="mt-2.5 w-full flex flex-col gap-1.5">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            openCenterScanner(currentView, cat.category_id);
                                          }}
                                          className="w-full py-1 px-2 border border-[#00FF00]/60 bg-[#00FF00]/10 hover:bg-[#00FF00] text-[#00FF00] hover:text-black rounded text-[8.5px] font-mono font-black uppercase flex items-center justify-center gap-1 transition-all"
                                          title={`Scan ${cat.category_name} for shifted center links`}
                                        >
                                          <GitBranch className="w-2.5 h-2.5" />
                                          <span>
                                            {cat.category_id === 'all'
                                              ? `SCAN ALL ${currentView === 'movies' ? 'MOVIES' : currentView === 'series' ? 'SERIES' : 'LIVE'}`
                                              : 'SCAN CATEGORY'}
                                          </span>
                                        </button>
                                        {cat.category_id !== 'all' && cat.category_id !== 'recently_added' && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              openCorexUpload(currentView === 'movies' ? 'movie' : currentView, cat.category_id);
                                            }}
                                            className="w-full py-1 px-2 border border-fuchsia-400/70 bg-fuchsia-500/15 hover:bg-fuchsia-400 text-fuchsia-300 hover:text-black rounded text-[8.5px] font-mono font-black uppercase flex items-center justify-center gap-1 transition-all"
                                            title={`Upload ${cat.category_name} directly to Corex Server`}
                                          >
                                            <Upload className="w-2.5 h-2.5" />
                                            <span>UPLOAD COREX</span>
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                            })}
                          </div>
                        </div>
                      ) : (
                        <>
                          <header className="flex flex-col md:flex-row md:items-center justify-between border-b border-[#00FF00]/20 pb-4 gap-4">
                            <div className="flex items-center gap-4">
                              <button 
                                onClick={() => setSelectedCategory(null)}
                                className="text-[#00FF00]/40 hover:text-[#00FF00] flex items-center gap-2 text-[10px] uppercase font-black"
                              >
                                &lt; BACK
                              </button>
                              <div className="h-6 w-[1px] bg-[#00FF00]/10 mx-2" />
                              <Database className="w-5 h-5 lg:w-6 lg:h-6" />
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-lg lg:text-2xl font-black uppercase italic tracking-tight glow-text">
                                  {(currentView === 'movies' ? augmentedVodCats : currentView === 'series' ? augmentedSeriesCats : augmentedLiveCats).find(c => c.category_id === selectedCategory)?.category_name}
                                </h3>
                                <span className="px-2 py-0.5 text-xs font-mono font-black text-[#00FF00] bg-black/90 border border-[#00FF00]/60 rounded flex items-center gap-1 shadow-sm">
                                  <Hash className="w-3 h-3 text-[#00FF00]" />
                                  <span>CATEGORY ID: {selectedCategory}</span>
                                </span>
                                {selectedCategory && (
                                  <span className="px-2.5 py-0.5 text-xs font-mono font-black text-black bg-[#00FF00] rounded flex items-center gap-1 shadow-[0_0_10px_rgba(0,255,0,0.3)]">
                                    <span>
                                      TOTAL: {getCategoryCount(selectedCategory, currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : 'live').toLocaleString()} {currentView === 'movies' ? (getCategoryCount(selectedCategory, 'movies') === 1 ? 'MOVIE' : 'MOVIES') : currentView === 'series' ? 'SERIES' : (getCategoryCount(selectedCategory, 'live') === 1 ? 'CHANNEL' : 'CHANNELS')}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 lg:gap-4">
                              {(currentView === 'live' || currentView === 'movies' || currentView === 'series') && (
                                <>
                                  <button
                                    id="cat-corex-upload-btn"
                                    onClick={() => openCorexUpload(currentView === 'movies' ? 'movie' : currentView, selectedCategory)}
                                    className="btn-hacker py-1 px-3 text-[8px] lg:text-[10px] flex items-center gap-1.5 border-fuchsia-400/80 bg-fuchsia-500/15 text-fuchsia-300 hover:bg-fuchsia-400 hover:text-black whitespace-nowrap shadow-[0_0_12px_rgba(232,121,249,0.2)]"
                                    title="Upload this category or smart-sync missing content to Corex Server"
                                  >
                                    <Upload className="w-3 h-3" /> UPLOAD_TO_COREX
                                  </button>
                                  <button
                                    id="cat-center-scanner-btn"
                                    onClick={() => openCenterScanner(currentView, selectedCategory)}
                                    className="btn-hacker py-1 px-3 text-[8px] lg:text-[10px] flex items-center gap-1.5 border-[#00FF00] bg-[#00FF00]/15 text-[#00FF00] hover:bg-[#00FF00] hover:text-black whitespace-nowrap shadow-[0_0_12px_rgba(0,255,0,0.2)]"
                                    title="Scan this category or full catalog for shifted center links"
                                  >
                                    <GitBranch className="w-3 h-3" />{' '}
                                    {selectedCategory === 'all'
                                      ? `SCAN_ALL_${currentView.toUpperCase()}`
                                      : 'SCAN_THIS_CATEGORY'}
                                  </button>
                                </>
                              )}
                              {currentView !== 'live' && (
                                <button
                                  id="cat-hourly-poster-btn"
                                  onClick={() => openRecentPosterGenerator(currentView === 'movies' ? 'movie' : 'series')}
                                  className="btn-hacker py-1 px-3 text-[8px] lg:text-[10px] flex items-center gap-1.5 border-yellow-400/50 text-yellow-400 hover:bg-yellow-400 hover:text-black whitespace-nowrap shadow-[0_0_10px_rgba(250,204,21,0.15)]"
                                  title="Open Hourly Poster Machine (Last 24h, 48h, etc.)"
                                >
                                  <Clock className="w-3 h-3 text-yellow-400 animate-pulse" /> HOURLY_POSTERS
                                </button>
                              )}
                              {(currentView === 'series' || currentView === 'movies') && selectedCategory && (
                                  <button 
                                    onClick={() => {
                                      setSelectionMode(!selectionMode);
                                      if (selectionMode) setSelectedSeries(new Map());
                                    }}
                                    className={`btn-hacker py-1 px-3 text-[8px] lg:text-[10px] flex items-center gap-2 whitespace-nowrap ${selectionMode ? 'bg-[#00FF00] text-black border-[#00FF00]' : 'opacity-60'}`}
                                  >
                                    <Layers className="w-3 h-3" /> {selectionMode ? 'CANCEL' : 'MULTI_SELECT'}
                                  </button>
                               )}
                               {selectionMode && selectedSeries.size > 0 && (
                                 <button 
                                   onClick={() => setShowMergerModal(true)}
                                   className="btn-hacker py-1 px-3 text-[8px] lg:text-[10px] flex items-center gap-2 bg-blue-500 text-white border-blue-400 hover:bg-blue-600 animate-pulse transition-all shadow-[0_0_15px_rgba(59,130,246,0.5)] whitespace-nowrap"
                                 >
                                   <Zap className="w-3 h-3" /> EXPORT_{selectedSeries.size}
                                 </button>
                               )}
                               {selectedCategory && selectedCategory !== 'all' && selectedCategory !== 'recently_added' && (
                                 <div className="relative hacker-border px-3 py-1 bg-black/40 flex items-center gap-2 whitespace-nowrap">
                                   <Filter className="w-3 h-3 opacity-40 text-[#00FF00]" />
                                   <select 
                                     value={sortBy}
                                     onChange={(e) => setSortBy(e.target.value as any)}
                                     className="bg-transparent border-none outline-none text-[9px] lg:text-[10px] uppercase text-[#00FF00] cursor-pointer appearance-none px-1"
                                   >
                                     <option value="top_added" className="bg-black text-[#00FF00]">TOP ADDED</option>
                                     <option value="old_added" className="bg-black text-[#00FF00]">OLD ADDED</option>
                                     <option value="alphabetical" className="bg-black text-[#00FF00]">ALPHABETICAL</option>
                                   </select>
                                 </div>
                               )}
                               <div className="relative flex-1 min-w-[150px] hacker-border px-3 py-2 bg-black/40 flex items-center gap-2">
                                 <Search className="w-3 h-3 opacity-40" />
                                 <input 
                                   value={searchQuery}
                                   onChange={e => setSearchQuery(e.target.value)}
                                   placeholder="SEARCH..."
                                   className="bg-transparent border-none outline-none text-[9px] lg:text-[10px] uppercase w-full"
                                 />
                               </div>
                               <button 
                                 onClick={() => {
                                   const catName = (currentView === 'movies' ? augmentedVodCats : currentView === 'series' ? augmentedSeriesCats : augmentedLiveCats).find(c => c.category_id === selectedCategory)?.category_name || "Category";
                                   downloadFullCategory(selectedCategory!, catName);
                                 }} 
                                 className="btn-hacker py-1 px-3 text-[8px] lg:text-[10px] flex items-center gap-2 whitespace-nowrap ml-auto lg:ml-0"
                               >
                                 <Download className="w-3 h-3" /> DUMP
                               </button>
                            </div>
                          </header>

                          <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 lg:gap-4">
                            {displayList.map(item => (
                                <React.Fragment key={(item as any).stream_id || (item as any).series_id}>
                                  <ContentCard 
                                    item={item} 
                                    type={currentView === 'movies' ? 'movie' : currentView === 'live' ? 'live' : 'series'} 
                                    xtream={xtream!} 
                                    addLog={addLog} 
                                    categories={currentView === 'movies' ? vodCats : currentView === 'live' ? liveCats : seriesCats}
                                    episodeRegistry={episodeRegistry}
                                    setEpisodeRegistry={setEpisodeRegistry}
                                    iconRegistry={iconRegistry}
                                    setIconRegistry={setIconRegistry}
                                    onOpenSeries={(s) => setSelectedSeriesForDetail(s)}
                                    onCheckOnMaster={onCheckOnMaster}
                                    onSelectDetail={(item, type) => setSelectedMediaDetail({ item, type })}
                                    isM3UMode={isM3UMode}
                                    isSelectionMode={selectionMode}
                                    isSelected={selectedSeries.has((item as any).series_id || (item as any).stream_id)}
                                    onToggleSelection={() => toggleSelection(item as any)}
                                    resolveDirectSource={resolveDirectSource}
                                  />
                                </React.Fragment>
                              ))
                            }
                          </div>

                          {(displayList.length >= 100) && (
                            <div className="flex justify-center pt-8">
                              <button 
                                onClick={() => setRenderLimit(prev => prev + 100)}
                                className="btn-hacker py-3 flex items-center gap-2 group"
                              >
                                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                                LOAD_MORE_PACKETS
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            )}
            
          </div>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 h-16 bg-black border-t border-[#00FF00]/20 flex items-center justify-around px-2 z-[60] backdrop-blur-lg">
         {(!isAdminSession || isDataLoaded) && (
           <>
             <MobileNavBtn 
               active={currentView === 'home'} 
               icon={<Home className="w-5 h-5" />} 
               label="Home" 
               onClick={() => { setCurrentView('home'); setSelectedCategory(null); }} 
             />
             <MobileNavBtn 
               active={currentView === 'movies'} 
               icon={<Film className="w-5 h-5" />} 
               label="Movies" 
               onClick={() => { setCurrentView('movies'); setSelectedCategory(null); }} 
             />
             <MobileNavBtn 
               active={currentView === 'series'} 
               icon={<Tv className="w-5 h-5" />} 
               label="Series" 
               onClick={() => { setCurrentView('series'); setSelectedCategory(null); }} 
             />
             <MobileNavBtn 
               active={currentView === 'live'} 
               icon={<Radio className="w-5 h-5 text-yellow-400" />} 
               label="Live TV" 
               onClick={() => { setCurrentView('live'); setSelectedCategory(null); }} 
             />
             <MobileNavBtn 
               active={showMobileCats} 
               icon={<Filter className="w-5 h-5" />} 
               label="Filter" 
               onClick={() => setShowMobileCats(!showMobileCats)} 
               disabled={currentView === 'home' || currentView === 'admin_panel'}
             />
           </>
         )}
         {(isAdminSession || auth.username === adminAuth.username) && (
           <MobileNavBtn 
             active={currentView === 'admin_panel'} 
             icon={<Shield className="w-5 h-5 text-red-500" />} 
             label="Keys" 
             onClick={() => { setCurrentView('admin_panel'); setSelectedCategory(null); }} 
           />
         )}
         {isAdminSession && !isDataLoaded && (
           <MobileNavBtn 
             active={false} 
             icon={<Key className="w-5 h-5 text-[#00FF00]" />} 
             label="Login" 
             onClick={handleLogout} 
           />
         )}
      </nav>

      {/* Category Action Prompt Modal */}
      <AnimatePresence>
        {categorySelection && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-6">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="w-full max-w-sm hacker-border bg-[#0a0a0a] p-8 space-y-6"
            >
              <div className="text-center space-y-2">
                <div className="text-[10px] uppercase opacity-40 font-black tracking-[0.3em] overflow-hidden truncate px-4">{categorySelection.name}</div>
                <div className="flex items-center justify-center gap-2">
                  <span className="px-2.5 py-1 text-[11px] font-mono font-black text-[#00FF00] bg-black/90 border border-[#00FF00]/60 rounded shadow-md flex items-center gap-1">
                    <Hash className="w-3 h-3 text-[#00FF00]" />
                    <span>CATEGORY ID: {categorySelection.id}</span>
                  </span>
                  <button
                    onClick={() => {
                      copyToClipboard(String(categorySelection.id));
                      addLog(`CATEGORY_ID_COPIED: ${categorySelection.id}`);
                    }}
                    className="px-2 py-1 bg-[#00FF00]/20 hover:bg-[#00FF00] hover:text-black text-[#00FF00] border border-[#00FF00]/40 rounded transition-all text-[9px] font-black flex items-center gap-1"
                    title="Copy Category ID"
                  >
                    <Copy className="w-3 h-3" />
                    <span>COPY_ID</span>
                  </button>
                </div>
                {/* Total Quantity directly below Category ID */}
                <div className="flex items-center justify-center pt-1">
                  <span className="px-3 py-1 text-xs font-mono font-black text-black bg-[#00FF00] rounded shadow-[0_0_12px_rgba(0,255,0,0.3)] flex items-center gap-1.5">
                    <span>TOTAL:</span>
                    <span>
                      {getCategoryCount(categorySelection.id, currentView === 'movies' ? 'movies' : currentView === 'series' ? 'series' : 'live').toLocaleString()} {currentView === 'movies' ? (getCategoryCount(categorySelection.id, 'movies') === 1 ? 'MOVIE' : 'MOVIES') : currentView === 'series' ? 'SERIES' : (getCategoryCount(categorySelection.id, 'live') === 1 ? 'CHANNEL' : 'CHANNELS')}
                    </span>
                  </span>
                </div>
                <h3 className="text-sm font-black uppercase text-[#00FF00] pt-1">Choose Action</h3>
              </div>

              <div className="grid gap-3">
                <button 
                  onClick={() => {
                    setSelectedCategory(categorySelection.id);
                    setCategorySelection(null);
                    setShowMobileCats(false);
                  }}
                  className="w-full btn-hacker flex items-center justify-center gap-3 py-4 group"
                >
                  <Eye className="w-5 h-5 group-hover:scale-110 transition-transform" />
                  <span>OPEN_CATEGORY</span>
                </button>
                
                <button 
                  onClick={() => {
                    downloadFullCategory(categorySelection.id, categorySelection.name);
                    setCategorySelection(null);
                    setShowMobileCats(false);
                  }}
                  className="w-full border border-[#00FF00]/40 bg-[#00FF00]/5 hover:bg-[#00FF00] hover:text-black py-4 font-black uppercase text-xs flex items-center justify-center gap-3 transition-all"
                >
                  <Download className="w-5 h-5" />
                  <span>DOWNLOAD_ALL_M3U</span>
                </button>

                <button 
                  onClick={() => setCategorySelection(null)}
                  className="w-full py-3 text-[10px] uppercase font-black opacity-30 hover:opacity-100 transition-opacity"
                >
                  [ CANCEL_OPERATION ]
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {selectedMediaDetail && (
          <MediaDetailPageModal
            item={selectedMediaDetail.item}
            type={selectedMediaDetail.type}
            xtream={xtream}
            categories={selectedMediaDetail.type === 'movie' ? vodCats : selectedMediaDetail.type === 'series' ? seriesCats : liveCats}
            categoryItemCount={getCategoryCount(selectedMediaDetail.item.category_id, selectedMediaDetail.type === 'movie' ? 'movies' : selectedMediaDetail.type === 'series' ? 'series' : 'live')}
            addLog={addLog}
            onClose={() => setSelectedMediaDetail(null)}
            onOpenSeries={(s) => {
              setSelectedMediaDetail(null);
              setSelectedSeriesForDetail(s);
            }}
            onCheckOnMaster={onCheckOnMaster}
            resolveDirectSource={resolveDirectSource}
            isM3UMode={isM3UMode}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {selectedSeriesForDetail && (
          <SeriesDetailModal 
            series={selectedSeriesForDetail} 
            xtream={xtream!} 
            onClose={() => setSelectedSeriesForDetail(null)} 
            addLog={addLog}
            resolveDirectSource={resolveDirectSource}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showMergerModal && (
          <BulkExporterModal
            selectedItems={Array.from(selectedSeries.values())}
            type={currentView === 'movies' ? 'movie' : currentView === 'live' ? 'live' : 'series'}
            xtream={xtream!}
            episodeRegistry={episodeRegistry}
            iconRegistry={iconRegistry}
            categories={currentView === 'movies' ? vodCats : currentView === 'live' ? liveCats : seriesCats}
            onClose={() => setShowMergerModal(false)}
            addLog={addLog}
            onComplete={() => {
              setShowMergerModal(false);
              setSelectionMode(false);
              setSelectedSeries(new Map());
            }}
          />
        )}
        {activeSyncReport && (
          <SyncResultsModal 
            report={activeSyncReport.report} 
            seriesName={activeSyncReport.name} 
            onClose={() => setActiveSyncReport(null)} 
            addLog={addLog}
          />
        )}
        {syncProgress.active && (
          <SyncProcessingModal 
            step={syncProgress.step}
            details={syncProgress.details}
            name={syncProgress.name}
          />
        )}
        {showRecentPosterModal && (
          <RecentPosterModal
            isOpen={showRecentPosterModal}
            onClose={() => setShowRecentPosterModal(false)}
            movies={currentStreams}
            series={currentSeries}
            vodCats={vodCats}
            seriesCats={seriesCats}
            xtream={xtream}
            addLog={addLog}
            iconRegistry={iconRegistry}
            initialType={recentPosterInitialType}
          />
        )}
        {showCenterScanner && (
          <LiveCenterScannerModal
            isOpen={showCenterScanner}
            onClose={() => setShowCenterScanner(false)}
            initialMediaType={centerScannerMediaType}
            initialCategoryId={centerScannerCatId}
            channels={currentLive}
            categories={liveCats}
            movies={currentStreams}
            vodCategories={vodCats}
            seriesList={currentSeries}
            seriesCategories={seriesCats}
            xtream={xtream}
            auth={auth}
            m3uUrl={m3uUrl}
            isM3UMode={isM3UMode}
            addLog={addLog}
          />
        )}
        {showCategoryIdPicker && (
          <CategoryIdPickerModal
            isOpen={showCategoryIdPicker}
            onClose={() => setShowCategoryIdPicker(false)}
            initialTab={categoryPickerInitialTab}
            vodCats={vodCats}
            seriesCats={seriesCats}
            liveCats={liveCats}
            movieCounts={categoryCounts.movies}
            seriesCounts={categoryCounts.series}
            liveCounts={categoryCounts.live}
            addLog={addLog}
          />
        )}
        {showCorexModal && (
          <CorexUploadModal
            isOpen={showCorexModal}
            onClose={() => setShowCorexModal(false)}
            sessionToken={corexSessionToken}
            onSessionTokenChange={setCorexSessionToken}
            initialMediaType={corexInitialMediaType}
            initialSourceCategoryId={corexInitialCatId}
            vodCats={vodCats}
            seriesCats={seriesCats}
            liveCats={liveCats}
            movies={currentStreams}
            seriesList={currentSeries}
            liveStreams={currentLive}
            xtream={xtream}
            auth={auth}
            m3uUrl={m3uUrl}
            isM3UMode={isM3UMode}
            addLog={addLog}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

const MobileNavBtn = ({ active, icon, label, onClick, disabled }: { active: boolean, icon: any, label: string, onClick: () => void, disabled?: boolean }) => (
  <button 
    onClick={onClick}
    disabled={disabled}
    className={`flex flex-col items-center justify-center gap-1 transition-all flex-1 relative ${
      disabled ? 'opacity-10' : (active ? 'text-[#00FF00]' : 'text-[#00FF00]/30')
    }`}
  >
    {icon}
    <span className="text-[8px] uppercase font-bold tracking-widest">{label}</span>
    {active && <div className="absolute top-0 w-8 h-[1px] bg-[#00FF00] shadow-[0_0_5px_#00FF00]" />}
  </button>
);

const Stat = ({ label, val }: { label: string, val: string }) => (
  <div className="flex flex-col items-end">
    <span className="text-[8px] opacity-30 font-bold uppercase tracking-widest">{label}</span>
    <span className="text-[10px] font-black">{val}</span>
  </div>
);

const TerminalBootLog = () => {
  const [lines, setLines] = useState<string[]>([]);
  const allLines = [
    "> INITIALIZING_NEURAL_LINK...",
    "> BYPASSING_FIREWALLS...",
    "> HARVESTING_PACKETS...",
    "> DECRYPTING_XTREAM_V3...",
    "> CORTEX_SYSTEM_ONLINE.",
    "> WAITING_FOR_AUTH_TOKEN..."
  ];

  useEffect(() => {
    let current = 0;
    const interval = setInterval(() => {
      if (current < allLines.length) {
        setLines(prev => [...prev, allLines[current]]);
        current++;
      } else {
        clearInterval(interval);
      }
    }, 400);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="absolute top-4 left-4 font-mono text-[8px] text-[#00FF00]/40 space-y-1 pointer-events-none z-40 hidden lg:block">
      {lines.map((line, i) => (
        <motion.div 
          key={i}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
        >
          {line}
        </motion.div>
      ))}
    </div>
  );
};

const MatrixRain = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$%^&*()*&^%';
    const fontSize = 14;
    const columns = Math.floor(width / fontSize);
    const drops: number[] = Array(columns).fill(1);

    const draw = () => {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#0F0';
      ctx.font = fontSize + 'px monospace';

      for (let i = 0; i < drops.length; i++) {
        const text = letters.charAt(Math.floor(Math.random() * letters.length));
        ctx.fillText(text, i * fontSize, drops[i] * fontSize);
        if (drops[i] * fontSize > height && Math.random() > 0.975) {
          drops[i] = 0;
        }
        drops[i]++;
      }
    };

    const interval = setInterval(draw, 33);
    const handleResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', handleResize);

    return () => {
      clearInterval(interval);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return <canvas ref={canvasRef} className="fixed inset-0 z-0 opacity-20 pointer-events-none" />;
};

const openM3UTextInTab = (m3uContent: string, title: string) => {
  const contentStr = typeof m3uContent === 'string' ? m3uContent : String(m3uContent || '');
  // Downgrade https for extraction as requested
  let processed = contentStr.replace(/https:\/\//g, 'http://');

  // Strip any corsproxy.io prefix
  processed = processed.replace(/https?:\/\/corsproxy\.io\/\?([^ \r\n\t"]+)/g, (match, encodedTarget) => {
    try {
      return decodeURIComponent(encodedTarget);
    } catch (e) {
      return match;
    }
  });
  
  // ONLY inject :80 if it's the specific admin domain and no port is specified
  processed = processed.replace(/(http:\/\/sjstorestar4k\.store)([^\/\s\r\n]*)?/g, (match, origin, path) => {
    if (!origin.includes(':', 7) && !(path && path.startsWith(':'))) {
      return origin + ':80' + (path || '');
    }
    return match;
  });

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>TERMINAL // M3U_EXTRACTOR // ${title}</title>
      <style>
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700;800&display=swap');
        
        :root {
          --neon: #00FF00;
          --neon-dim: rgba(0, 255, 0, 0.2);
          --bg: #050505;
        }

        body { 
          background: var(--bg); 
          color: var(--neon); 
          font-family: 'JetBrains Mono', monospace; 
          padding: 40px; 
          font-size: 13px; 
          line-height: 1.5; 
          margin: 0; 
          overflow-x: hidden;
          background-image: 
            radial-gradient(circle at 2px 2px, rgba(0, 255, 0, 0.05) 1px, transparent 0);
          background-size: 40px 40px;
        }

        /* Matrix Rain Effect Simple */
        canvas {
          position: fixed;
          top: 0;
          left: 0;
          z-index: -1;
          opacity: 0.15;
        }

        .container {
          max-width: 1200px;
          margin: 0 auto;
          position: relative;
          z-index: 1;
        }

        .header { 
          border-left: 4px solid var(--neon); 
          padding-left: 20px; 
          margin-bottom: 30px;
          position: relative;
          animation: slideIn 0.5s cubic-bezier(0.23, 1, 0.32, 1);
        }

        @keyframes slideIn {
          from { transform: translateX(-50px); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }

        .meta { 
          font-size: 10px; 
          opacity: 0.5; 
          letter-spacing: 3px; 
          font-weight: 800; 
          margin-bottom: 8px;
          text-shadow: 0 0 5px var(--neon);
        }

        .title { 
          font-weight: 800; 
          letter-spacing: 1px; 
          text-transform: uppercase; 
          font-size: 24px;
          margin: 0;
        }

        .toolbar {
          display: flex;
          gap: 15px;
          margin-bottom: 20px;
          animation: fadeIn 1s ease 0.3s both;
        }

        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        .btn {
          background: transparent;
          border: 1px solid var(--neon);
          color: var(--neon);
          padding: 10px 20px;
          font-family: inherit;
          font-weight: 800;
          font-size: 11px;
          text-transform: uppercase;
          cursor: pointer;
          transition: all 0.2s;
          display: flex;
          align-items: center;
          gap: 8px;
          letter-spacing: 1px;
          position: relative;
          overflow: hidden;
        }

        .btn:hover {
          background: var(--neon);
          color: black;
          box-shadow: 0 0 20px var(--neon-dim);
        }

        .btn:active {
          transform: scale(0.95);
        }

        .btn.copy-btn {
          background: var(--neon-dim);
        }

        .btn::after {
          content: '';
          position: absolute;
          top: -50%;
          left: -50%;
          width: 200%;
          height: 200%;
          background: linear-gradient(45deg, transparent, rgba(0,255,0,0.1), transparent);
          transform: rotate(45deg);
          transition: 0.5s;
        }

        .btn:hover::after {
          left: 100%;
        }

        .code-wrapper {
          position: relative;
          animation: expandUp 0.6s cubic-bezier(0.23, 1, 0.32, 1) 0.1s both;
        }

        @keyframes expandUp {
          from { transform: translateY(30px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }

        pre { 
          background: rgba(0, 10, 0, 0.8); 
          padding: 30px; 
          border: 1px solid rgba(0, 255, 0, 0.3); 
          white-space: pre; 
          overflow-x: auto; 
          cursor: text;
          box-shadow: 0 10px 40px rgba(0,0,0,0.5);
          max-height: 70vh;
          scrollbar-width: thin;
          scrollbar-color: var(--neon) transparent;
        }

        pre::-webkit-scrollbar { width: 6px; height: 6px; }
        pre::-webkit-scrollbar-thumb { background: var(--neon); }

        .toast {
          position: fixed;
          top: 20px;
          right: 20px;
          background: var(--neon);
          color: black;
          padding: 12px 25px;
          font-weight: 800;
          font-size: 12px;
          transform: translateY(-100px);
          transition: transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);
          z-index: 1000;
          box-shadow: 0 0 30px var(--neon);
        }

        .toast.active { transform: translateY(0); }

        .footer { 
          margin-top: 30px; 
          font-size: 9px; 
          opacity: 0.3; 
          display: flex;
          justify-content: space-between;
          align-items: center;
        }

        .pulse {
          width: 8px;
          height: 8px;
          background: var(--neon);
          border-radius: 50%;
          display: inline-block;
          margin-right: 10px;
          animation: pulse-glow 2s infinite;
        }

        @keyframes pulse-glow {
          0% { box-shadow: 0 0 0 0px rgba(0, 255, 0, 0.7); }
          100% { box-shadow: 0 0 0 10px rgba(0, 255, 0, 0); }
        }
      </style>
    </head>
    <body>
      <canvas id="matrix"></canvas>
      <div id="toast" class="toast">LINK_BATCH_COPIED_TO_CLIPBOARD</div>

      <div class="container">
        <div class="header">
          <div class="meta">XTREAM_CORE // SYSTEM_DUMP // R-TYPE: M3U_PLAYLIST</div>
          <h1 class="title">${title}</h1>
        </div>

        <div class="toolbar">
          <button class="btn copy-btn" onclick="copyAll()">
            <span class="pulse"></span>
            COPY_ALL_DATA
          </button>
          <button class="btn" onclick="window.close()">
            TERMINATE_SESSION
          </button>
        </div>

        <div class="code-wrapper">
          <pre id="m3u-content">${processed}</pre>
        </div>

        <div class="footer">
          <span>ENCRYPTED STREAM LINKS - AUTHENTICATION ATTACHED - (C) 2026 NEURAL COMMAND</span>
          <span>OS_VERSION: 9.2.0-STABLE // BUILD: 0X8273F</span>
        </div>
      </div>

      <script>
        const canvas = document.getElementById('matrix');
        const ctx = canvas.getContext('2d');

        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;

        const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$%^&*()*&^%';
        const fontSize = 14;
        const columns = canvas.width / fontSize;
        const drops = Array(Math.floor(columns)).fill(1);

        function draw() {
          ctx.fillStyle = 'rgba(5, 5, 5, 0.05)';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = '#0F0';
          ctx.font = fontSize + 'px monospace';

          for (let i = 0; i < drops.length; i++) {
            const text = letters.charAt(Math.floor(Math.random() * letters.length));
            ctx.fillText(text, i * fontSize, drops[i] * fontSize);
            if (drops[i] * fontSize > canvas.height && Math.random() > 0.975) {
              drops[i] = 0;
            }
            drops[i]++;
          }
        }

        setInterval(draw, 33);

        function copyAll() {
          const content = document.getElementById('m3u-content').innerText;
          navigator.clipboard.writeText(content).then(() => {
            const toast = document.getElementById('toast');
            toast.classList.add('active');
            setTimeout(() => toast.classList.remove('active'), 2500);
          });
        }

        window.onresize = () => {
          canvas.width = window.innerWidth;
          canvas.height = window.innerHeight;
        };
      </script>
    </body>
    </html>
  `;
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
};

const BulkExporterModal = ({ 
  selectedItems, 
  type,
  xtream, 
  episodeRegistry,
  iconRegistry,
  categories,
  onClose, 
  addLog, 
  onComplete 
}: { 
  selectedItems: (any)[], 
  type: 'movie' | 'series' | 'live',
  xtream: XtreamService, 
  episodeRegistry: Map<number, number>,
  iconRegistry: Map<number, string>,
  categories: XtreamCategory[],
  onClose: () => void, 
  addLog: (m: string) => void,
  onComplete: () => void
}) => {
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [posterMode, setPosterMode] = React.useState<'single' | 'split'>('single');
  const [useDragonTheme, setUseDragonTheme] = React.useState<boolean>(() => {
    try {
      return localStorage.getItem('dragon_poster_theme') === '1';
    } catch {
      return false;
    }
  });
  const [dragonBrandName, setDragonBrandName] = React.useState<string>(() => {
    try {
      return localStorage.getItem('dragon_poster_brand') || 'DRAGON';
    } catch {
      return 'DRAGON';
    }
  });

  React.useEffect(() => {
    try {
      localStorage.setItem('dragon_poster_theme', useDragonTheme ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [useDragonTheme]);

  React.useEffect(() => {
    try {
      localStorage.setItem('dragon_poster_brand', dragonBrandName);
    } catch {
      // ignore storage errors
    }
  }, [dragonBrandName]);

  const handleExport = async (mode: 'download' | 'text' | 'frame') => {
    setIsProcessing(true);
    addLog(`INITIATING_BULK_EXPORT: PROCESSING ${selectedItems.length} ITEMS...`);

    try {
      if (mode === 'frame') {
        addLog("POSTER_FRAME: FETCHING METADATA SYNC...");
        
        // Sync enriched metadata from registry and category list into the items being passed to generator
        const enrichedItems = selectedItems.map(item => {
          const sid = item.series_id || item.stream_id;
          const regCount = episodeRegistry.get(Number(sid));
          const cachedIcon = iconRegistry.get(Number(sid));
          const cat = categories.find(c => String(c.category_id) === String(item.category_id));
          
          return { 
            ...item, 
            cover: normalizeImageUrl(cachedIcon || item.cover, xtream?.['auth']?.url),
            stream_icon: normalizeImageUrl(cachedIcon || item.stream_icon, xtream?.['auth']?.url),
            final_episode_count: regCount,
            total_episodes: regCount,
            category_name: cat ? cat.category_name : ''
          };
        });

        // Sequence multi-language variants (Hindi, Turkish, etc.) together
        const sequencedEnrichedItems = sequenceItemsWithGrouping(
          enrichedItems,
          item => item.name || '',
          item => (item.added || item.last_modified || 0)
        ).sequencedItems;

        const themeOptions = {
          theme: (useDragonTheme ? 'dragon' : 'default') as 'dragon' | 'default',
          brandName: dragonBrandName.trim() || 'DRAGON'
        };
        const filePrefix = useDragonTheme
          ? `${(dragonBrandName.trim() || 'DRAGON').toUpperCase().replace(/\s+/g, '_')}_VIP_`
          : '';

        if (posterMode === 'split') {
          const chunks = smartChunkGroupedItems(
            sequencedEnrichedItems,
            item => item.name || '',
            item => (item.added || item.last_modified || 0),
            12
          );
          const totalChunks = chunks.length;
          addLog(`POSTER_FRAME: SPLIT_MODE ENABLED (${totalChunks} COLLAGES · ${useDragonTheme ? 'DRAGON_4K_VIP' : 'STANDARD'})...`);

          const zip = new JSZip();
          const itemBaseName = selectedItems[0]?.name?.replace(/\s+/g, '_') || 'EXPORT';

          for (let i = 0; i < totalChunks; i++) {
            const chunk = chunks[i];
            const partNum = i + 1;
            addLog(`POSTER_FRAME: GENERATING PART ${partNum}/${totalChunks} (${chunk.length} ITEMS)...`);
            
            const posterType: 'movie' | 'series' = type === 'series' ? 'series' : 'movie';
            const dataUrl = await PosterGenerator.generateCollage(
              chunk, 
              posterType, 
              (msg) => addLog(`[PART ${partNum}] ${msg}`),
              undefined,
              undefined,
              { pageNumber: partNum, totalPages: totalChunks, ...themeOptions }
            );

            // Extract the base64-encoded image string from the data URL
            const base64Data = dataUrl.split(',')[1];
            const fileName = `${filePrefix}${itemBaseName}_POSTER_${partNum}.jpg`;
            zip.file(fileName, base64Data, { base64: true });
            addLog(`POSTER_FRAME: PART ${partNum} ADDED TO ZIP.`);
          }

          addLog("POSTER_FRAME: COMPRESSING ALL COLLAGE IMAGES INTO A ZIP ARCHIVE...");
          const zipContent = await zip.generateAsync({ type: 'blob' });
          const zipFileName = `${filePrefix}${itemBaseName}_POSTER_COLLECTION.zip`;

          const a = document.createElement('a');
          a.href = URL.createObjectURL(zipContent);
          a.download = zipFileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          addLog(`POSTER_FRAME: ZIP FILE [${zipFileName}] DOWNLOAD SUCCESSFULLY TRIGGERED.`);
        } else {
          addLog(`POSTER_FRAME: GENERATING ${useDragonTheme ? 'VIP DRAGON 4K OTT' : 'LUXURY'} COLLAGE (GROUPED VARIANTS)...`);
          const posterType: 'movie' | 'series' = type === 'series' ? 'series' : 'movie';
          const dataUrl = await PosterGenerator.generateCollage(
            sequencedEnrichedItems,
            posterType,
            (msg) => addLog(msg),
            undefined,
            undefined,
            themeOptions
          );
          const a = document.createElement('a');
          a.href = dataUrl;
          const fileName = `${filePrefix}${selectedItems[0].name.replace(/\s+/g, '_')}_POSTER_FRAME.jpg`;
          a.download = fileName;
          a.click();
          addLog(`POSTER_FRAME: DOWNLOADED AS [${fileName}].`);
        }
        setIsProcessing(false);
        return;
      }

      if (type === 'movie' || type === 'live') {
        // Simple Movie / Live TV M3U Export
        let m3u = "#EXTM3U\r\n";
        selectedItems.forEach(item => {
          const streamId = item.stream_id || item.id;
          const ext = item.container_extension || (type === 'live' ? 'ts' : 'mp4');
          const url = xtream.generateM3ULink(streamId, ext, type);
          const icon = item.stream_icon || item.icon || '';
          m3u += `#EXTINF:-1 tvg-id="" tvg-name="${item.name}" tvg-logo="${icon}" group-title="${item.name}",${item.name}\r\n${url}\r\n`;
        });

        if (mode === 'download') {
          // Force http for extraction compatibility as requested by user
          const blob = new Blob([m3u.replace(/https:\/\//g, 'http://')], { type: 'text/plain' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const fileName = selectedItems[0].name.replace(/\s+/g, '_');
          a.download = `${fileName}.m3u`;
          a.click();
          URL.revokeObjectURL(url);
        } else {
          openM3UTextInTab(m3u, `${selectedItems[0].name} + ${selectedItems.length - 1} OTHER ${type === 'live' ? 'CHANNELS' : 'MOVIES'}`);
        }
      } else {
        const merger = new MergerService(xtream);
        const items: MergedSeriesItem[] = selectedItems.map(s => ({
          series: s,
          language: ""
        }));

        const m3u = await merger.generateMergedM3U("Bulk_Export", items, addLog);
        
        if (mode === 'download') {
          // Force http for extraction compatibility as requested by user
          const blob = new Blob([m3u.replace(/https:\/\//g, 'http://')], { type: 'text/plain' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const fileName = selectedItems[0].name.replace(/\s+/g, '_');
          a.download = `${fileName}.m3u`;
          a.click();
          URL.revokeObjectURL(url);
          addLog(`EXPORT_COMPLETE: DOWNLOADED AS [${fileName}.m3u].`);
        } else {
          openM3UTextInTab(m3u, `${selectedItems[0].name} + ${selectedItems.length - 1} OTHER SERIES`);
          addLog(`EXPORT_COMPLETE: OPENED TERMINAL VIEW.`);
        }
      }
      
      onComplete();
    } catch (err) {
      addLog("ERR: BULK_EXPORT_FAILED");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/95 backdrop-blur-md"
    >
      <div className="w-full max-w-2xl hacker-border bg-[#050505] p-6 lg:p-10 space-y-8 overflow-y-auto max-h-[90vh]">
        <div className="space-y-2 border-b border-[#00FF00]/20 pb-6 text-center">
          <h2 className="text-xl font-black uppercase text-[#00FF00] glow-text flex items-center justify-center gap-3 text-2xl">
             <Zap className="w-8 h-8" /> BULK_ITEM_MACHINE
          </h2>
          <p className="text-[10px] opacity-40 uppercase font-black tracking-[0.3em] mt-2">Selected Matrix: {selectedItems.length} Components</p>
        </div>

        <div className="space-y-8">
           <div className="grid grid-cols-4 sm:grid-cols-6 gap-3">
             {selectedItems.map((s, idx) => {
               const imgSrc = normalizeImageUrl(s.cover || s.stream_icon, xtream?.['auth']?.url);
               return (
                 <div key={idx} className="aspect-square hacker-border overflow-hidden relative group">
                   <img 
                     src={imgSrc} 
                     className="w-full h-full object-cover opacity-80" 
                     referrerPolicy="no-referrer" 
                     onError={(e) => handleImageFallbackError(e, imgSrc)}
                   />
                   <div className="absolute inset-0 bg-[#00FF00]/10" />
                 </div>
               );
             })}
           </div>
        </div>

        {/* Poster Layout Options */}
        <div className="p-5 bg-black/60 border border-[#00FF00]/10 rounded-md space-y-3">
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-purple-500 animate-pulse" />
            <span className="text-[10px] uppercase font-black tracking-widest text-[#00FF00]">
              Poster Layout Engine Setup
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setPosterMode('single')}
              className={`py-3 px-4 border text-left flex flex-col gap-1 transition-all rounded ${
                posterMode === 'single'
                  ? 'border-[#00FF00] bg-[#00FF00]/10 text-[#00FF00] shadow-[0_0_15px_rgba(0,255,0,0.15)]'
                  : 'border-white/10 hover:border-purple-500/40 text-white/60 bg-black/40'
              }`}
            >
              <span className="text-xs font-black uppercase tracking-wider">Single Long Poster</span>
              <span className="text-[9px] opacity-70">
                Place all {selectedItems.length} selected items inside 1 continuous high-res collage poster.
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPosterMode('split')}
              className={`py-3 px-4 border text-left flex flex-col gap-1 transition-all rounded ${
                posterMode === 'split'
                  ? 'border-[#00FF00] bg-[#00FF00]/10 text-[#00FF00] shadow-[0_0_15px_rgba(0,255,0,0.15)]'
                  : 'border-white/10 hover:border-purple-500/40 text-white/60 bg-black/40'
              }`}
            >
              <span className="text-xs font-black uppercase tracking-wider">Split into Parts (ZIP Download)</span>
              <span className="text-[9px] opacity-70">
                Divide into {Math.ceil(selectedItems.length / 12)} posters (max 12 items each) bundled inside a single ZIP file.
              </span>
            </button>
          </div>

          {/* Separate Dragon Theme VIP 4K OTT Mark Box (Checkbox) */}
          <div
            className={`mt-3 p-3.5 rounded border transition-all ${
              useDragonTheme
                ? 'border-amber-400/80 bg-gradient-to-br from-[#1b1109] via-[#120b09] to-[#1e0b0a] shadow-[0_0_22px_rgba(245,184,65,0.22)]'
                : 'border-amber-500/25 bg-[#0c0a08]/90 hover:border-amber-400/50'
            }`}
          >
            <label
              htmlFor="bulk-dragon-theme-checkbox"
              className="flex items-start gap-3 cursor-pointer select-none min-h-[44px]"
            >
              <input
                id="bulk-dragon-theme-checkbox"
                type="checkbox"
                checked={useDragonTheme}
                onChange={(e) => setUseDragonTheme(e.target.checked)}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={`mt-0.5 w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-all ${
                  useDragonTheme
                    ? 'bg-amber-400 border-amber-300 text-black shadow-[0_0_10px_rgba(251,191,36,0.55)]'
                    : 'border-amber-400/60 bg-black/60 text-transparent'
                }`}
              >
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 fill-none stroke-current stroke-[2.8]">
                  <path d="M3 8.5l3.2 3.2L13 4.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>

              <img
                src={dragonEmblemUrl}
                alt="Dragon crest emblem"
                className="w-10 h-10 object-contain shrink-0 mix-blend-screen"
              />

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-amber-300">
                    Dragon Theme
                  </span>
                  <span className="text-[10px] font-mono text-amber-200/80 whitespace-nowrap">
                    {useDragonTheme ? 'ON · 4K OTT VIP' : 'OFF'}
                  </span>
                </div>
                <p className="text-[10px] text-amber-100/65 leading-snug mt-0.5">
                  Apply molten-gold Dragon crest, dragon-scale backdrop &amp; VIP 4K frame to every single or 12-item poster.
                </p>
              </div>
            </label>

            {useDragonTheme && (
              <div className="mt-3 pt-2.5 border-t border-amber-400/20 flex items-center gap-2">
                <label htmlFor="bulk-dragon-brand-input" className="text-[10px] uppercase font-bold text-amber-300/80 shrink-0">
                  Service Name:
                </label>
                <input
                  id="bulk-dragon-brand-input"
                  type="text"
                  maxLength={24}
                  value={dragonBrandName}
                  onChange={(e) => setDragonBrandName(e.target.value)}
                  placeholder="DRAGON"
                  className="flex-1 min-w-0 bg-black/80 border border-amber-400/45 px-2.5 py-1.5 text-xs font-bold uppercase tracking-widest text-amber-200 outline-none focus:border-amber-300 rounded"
                />
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-6 pt-6">
           <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
             <button 
                onClick={() => handleExport('download')}
                disabled={isProcessing}
                className="btn-hacker py-6 flex items-center justify-center gap-3 bg-blue-600 text-white border-blue-400 group transition-all hover:scale-[1.02]"
             >
               {isProcessing ? <Loader2 className="w-6 h-6 animate-spin" /> : <Download className="w-6 h-6 group-hover:scale-125 transition-transform" />}
               <span className="font-black text-sm">DOWNLOAD_M3U_FILE</span>
             </button>

             <button 
                onClick={() => handleExport('text')}
                disabled={isProcessing}
                className="btn-hacker py-6 flex items-center justify-center gap-3 bg-[#00FF00] text-black border-[#00FF00] group transition-all hover:scale-[1.02]"
             >
               {isProcessing ? <Loader2 className="w-6 h-6 animate-spin" /> : <ExternalLink className="w-6 h-6 group-hover:scale-125 transition-transform" />}
               <span className="font-black text-sm">OPEN_M3U_TEXT</span>
             </button>

             <button 
                onClick={() => handleExport('frame')}
                disabled={isProcessing}
                className={`col-span-1 sm:col-span-2 btn-hacker py-6 flex items-center justify-center gap-3 group transition-all hover:scale-[1.02] ${
                  useDragonTheme
                    ? 'bg-gradient-to-r from-amber-600 via-yellow-400 to-amber-600 text-black border-amber-300 shadow-[0_0_26px_rgba(245,184,65,0.45)]'
                    : 'bg-purple-600 text-white border-purple-400 shadow-[0_0_20px_rgba(168,85,247,0.3)]'
                }`}
             >
               {isProcessing ? <Loader2 className="w-6 h-6 animate-spin" /> : <ImageIcon className="w-6 h-6 group-hover:scale-125 transition-transform" />}
               <span className="font-black text-sm uppercase">
                 {posterMode === 'single'
                   ? `${useDragonTheme ? 'DRAGON VIP · ' : ''}GENERATE_SINGLE_POSTER_FRAME`
                   : `${useDragonTheme ? 'DRAGON VIP · ' : ''}GENERATE_SPLIT_POSTER_FRAMES (${Math.ceil(selectedItems.length / 12)} PARTS)`}
               </span>
             </button>
           </div>

           <button 
             onClick={onClose}
             className="w-full py-4 text-[12px] uppercase font-black opacity-30 hover:opacity-100 transition-opacity tracking-[0.5em]"
           >
             [ ABORT_OPERATION ]
           </button>
        </div>
      </div>
    </motion.div>
  );
};

const SeriesDetailModal = ({ series, xtream, onClose, addLog, resolveDirectSource }: { series: XtreamSeries & { localEpisodes?: any[] }, xtream: XtreamService | null, onClose: () => void, addLog: (m: string) => void, resolveDirectSource?: boolean }) => {
  const [info, setInfo] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeSeason, setActiveSeason] = useState<string | null>(null);

  useEffect(() => {
    const fetchInfo = async () => {
      if (series.localEpisodes) {
        setInfo({
          info: { ...series },
          episodes: { "1": series.localEpisodes }
        });
        setActiveSeason("1");
        setLoading(false);
        return;
      }
      
      if (!xtream) return;
      
      try {
        const data = await xtream.getSeriesInfo(series.series_id);
        setInfo(data);
        const seasons = Object.keys(data.episodes);
        if (seasons.length > 0) setActiveSeason(seasons[0]);
      } catch (err) {
        addLog('ERR: FETCH_SERIES_INFO_FAILED');
      } finally {
        setLoading(false);
      }
    };
    fetchInfo();
  }, [series]);

  const handleCopySeason = async (season: string) => {
    if (!info || !xtream) return;
    const episodes = info.episodes[season];
    const m3u = await xtream.generateSeriesM3U(series.name, series.cover, episodes, resolveDirectSource);
    copyToClipboard(m3u);
    addLog(`SEASON_${season}_LINK_COPIED: ${series.name.substring(0, 15)}... ${resolveDirectSource ? '[DIRECT CDN RESOLVED]' : ''}`);
  };

  const handleDownloadSeason = async (season: string) => {
    if (!info || !xtream) return;
    const episodes = info.episodes[season];
    const m3u = await xtream.generateSeriesM3U(series.name, series.cover, episodes, resolveDirectSource);
    const blob = new Blob([m3u], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${series.name}_Season_${season}${resolveDirectSource ? '_DIRECT' : ''}.m3u`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    addLog(`SEASON_${season}_DOWNLOAD_STARTED: ${series.name.substring(0, 15)}...`);
  };

  const copyEpisode = async (ep: any, forceDirect: boolean = false) => {
    let link = "";
    if (ep.raw_url) {
      link = ep.raw_url;
    } else if (xtream) {
      link = xtream.generateM3ULink(ep.id, ep.container_extension, 'series');
    }
    
    if (!link) return;

    if (resolveDirectSource || forceDirect) {
      addLog(`RESOLVING DIRECT CDN SOURCE FOR [${ep.title.substring(0, 15)}...]`);
      try {
        link = await resolveDirectMediaUrl(link);
      } catch (e) {
        // fallback
      }
    }
    
    const normalizedCover = normalizeImageUrl(series.cover);
    const m3u = `#EXTM3U\r\n#EXTINF:-1 tvg-id="" tvg-name="${ep.title}" tvg-logo="${normalizedCover}" group-title="${series.name}",${ep.title}\r\n${link}\r\n`;
    copyToClipboard(m3u);
    addLog(`EPISODE_LINK_COPIED: ${ep.title.substring(0, 20)}... ${forceDirect || resolveDirectSource ? '[DIRECT SOURCE]' : ''}`);
  };

  const normalizedCover = normalizeImageUrl(series.cover);

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 lg:p-12 bg-black/90 backdrop-blur-xl"
    >
      <div className="w-full max-w-5xl h-full lg:h-auto lg:max-h-[85vh] bg-[#050505] border border-[#00FF00]/40 flex flex-col overflow-hidden shadow-[0_0_50px_rgba(0,255,0,0.1)]">
        {/* Header */}
        <div className="p-4 lg:p-6 border-b border-[#00FF00]/20 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={onClose} className="p-2 hover:bg-[#00FF00]/10 text-[#00FF00]/60 hover:text-[#00FF00]">
              <ChevronRight className="w-6 h-6 rotate-180" />
            </button>
            <h2 className="text-sm lg:text-xl font-black uppercase tracking-widest glow-text line-clamp-1">{series.name}</h2>
            <button 
              onClick={() => { 
                const sId = String(series.series_id || (series as any).id);
                copyToClipboard(sId); 
                addLog(`SERIES_ID_COPIED: ${sId}`); 
              }}
              className="px-2 py-0.5 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black border border-[#00FF00]/40 text-[#00FF00] font-mono text-[10px] font-black rounded flex items-center gap-1 transition-all"
              title="Click to copy Series ID"
            >
              <Hash className="w-3 h-3" />
              <span>ID: {series.series_id || (series as any).id}</span>
            </button>
          </div>
          <button onClick={onClose} className="text-[10px] font-black uppercase opacity-40 hover:opacity-100 px-3 py-1 border border-white/20 hover:border-red-500 hover:text-red-500 transition-all">
            Close_Link
          </button>
        </div>

        <div className="flex-1 overflow-hidden flex flex-col lg:flex-row">
          {/* Cover & Info Sidebar */}
          <div className="w-full lg:w-72 p-6 border-r border-[#00FF00]/10 flex flex-col gap-4 overflow-y-auto hidden lg:flex">
            <img 
              src={normalizedCover} 
              className="w-full aspect-[2/3] object-cover hacker-border shadow-lg" 
              referrerPolicy="no-referrer" 
              onError={(e) => handleImageFallbackError(e, normalizedCover)} 
            />
            
            <div className="space-y-4">
              <div className="space-y-1">
                <span className="text-[8px] uppercase opacity-40 font-black">SERIES ID</span>
                <div className="flex items-center justify-between bg-black/60 p-2 border border-[#00FF00]/20">
                  <span className="text-[11px] font-mono font-black text-[#00FF00]">#{series.series_id || (series as any).id}</span>
                  <button 
                    onClick={() => { 
                      const sId = String(series.series_id || (series as any).id);
                      copyToClipboard(sId); 
                      addLog(`SERIES_ID_COPIED: ${sId}`); 
                    }}
                    className="px-2 py-1 text-[8px] font-black uppercase bg-[#00FF00]/20 hover:bg-[#00FF00] hover:text-black border border-[#00FF00]/40 transition-all flex items-center gap-1"
                  >
                    <Copy className="w-2.5 h-2.5" />
                    <span>Copy_ID</span>
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-[8px] uppercase opacity-40 font-black">GENRE</span>
                <p className="text-[10px] font-bold uppercase">{series.genre || 'N/A'}</p>
              </div>
              <div className="space-y-1">
                <span className="text-[8px] uppercase opacity-40 font-black">RATING</span>
                <p className="text-[10px] font-bold text-yellow-500">{series.rating || 'N/A'}</p>
              </div>
              <div className="space-y-2">
                <span className="text-[8px] uppercase opacity-40 font-black">STORY_PATH</span>
                <p className="text-[10px] opacity-70 leading-relaxed text-justify h-32 overflow-y-auto custom-scrollbar pr-2">{series.plot}</p>
              </div>
              <button 
                onClick={() => { copyToClipboard(normalizedCover); addLog(`POSTER_URL_COPIED: ${series.name.substring(0, 15)}...`); }}
                className="w-full flex items-center justify-center gap-2 p-2 border border-[#00FF00]/20 hover:border-[#00FF00] hover:bg-[#00FF00]/5 transition-all"
              >
                <ImageIcon className="w-3 h-3" />
                <span className="text-[8px] font-black uppercase tracking-tighter">Copy_Poster_URL</span>
              </button>
            </div>
          </div>

          {/* Episode Browser */}
          <div className="flex-1 flex flex-col overflow-hidden">
            {loading ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-4">
                <Loader2 className="w-12 h-12 animate-spin text-[#00FF00]" />
                <span className="text-[10px] uppercase animate-pulse">DECRYPTING_EPISODES...</span>
              </div>
            ) : info && (
               <>
                 {/* Season Selector */}
                 <div className="flex gap-4 p-4 overflow-x-auto custom-scrollbar border-b border-[#00FF00]/10 bg-black/40">
                    {Object.keys(info.episodes).map(s => (
                       <div key={s} className="flex flex-col gap-2 min-w-fit">
                          <button 
                            onClick={() => setActiveSeason(s)}
                            className={`px-6 py-2 text-[10px] font-black uppercase border transition-all whitespace-nowrap ${activeSeason === s ? 'bg-[#00FF00] text-black border-[#00FF00]' : 'border-white/10 hover:border-[#00FF00]/40'}`}
                          >
                            Season {s}
                          </button>
                          <div className="flex gap-1">
                             <button 
                               onClick={(e) => { e.stopPropagation(); handleCopySeason(s); }}
                               className="flex-1 py-1 px-2 bg-[#00FF00]/5 hover:bg-[#00FF00] hover:text-black border border-[#00FF00]/10 transition-all flex items-center justify-center gap-1"
                               title="Copy Season M3U"
                             >
                               <Copy className="w-2.5 h-2.5" />
                               <span className="text-[7px] font-black uppercase">COPY</span>
                             </button>
                             <button 
                               onClick={(e) => { e.stopPropagation(); handleDownloadSeason(s); }}
                               className="flex-1 py-1 px-2 bg-[#00FF00]/5 hover:bg-[#00FF00] hover:text-black border border-[#00FF00]/10 transition-all flex items-center justify-center gap-1"
                               title="Download Season M3U"
                             >
                               <Download className="w-2.5 h-2.5" />
                               <span className="text-[7px] font-black uppercase">DLOAD</span>
                             </button>
                          </div>
                       </div>
                    ))}
                 </div>
                 
                 {/* Episode List */}
                 <div className="flex-1 overflow-y-auto p-4 lg:p-6 custom-scrollbar">
                    <div className="space-y-3">
                      {activeSeason && info.episodes[activeSeason].map(ep => (
                        <div 
                          key={ep.id}
                          className="flex items-center justify-between p-3 lg:p-4 bg-[#00FF00]/5 border border-[#00FF00]/10 hover:border-[#00FF00]/40 group transition-all"
                        >
                          <div className="flex items-center gap-4">
                            <span className="text-xs font-black opacity-20 group-hover:opacity-100 transition-all">#{ep.episode_num}</span>
                            <div className="flex flex-col">
                              <span className="text-[10px] lg:text-xs font-bold uppercase tracking-wide group-hover:text-[#00FF00] transition-all">{ep.title}</span>
                              <div className="flex items-center gap-2">
                                <span className="text-[8px] font-mono font-bold text-[#00FF00] uppercase">ID: {ep.id || ep.stream_id}</span>
                                <span className="text-[8px] opacity-20">|</span>
                                <span className="text-[8px] opacity-40 uppercase">EXT: {ep.container_extension}</span>
                                {ep.info?.duration && (
                                  <>
                                    <span className="text-[8px] opacity-20">|</span>
                                    <span className="text-[8px] opacity-40 uppercase flex items-center gap-1">
                                      <Clock className="w-2 h-2" /> {ep.info.duration}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          
                          <div className="flex items-center gap-2">
                             <button 
                               onClick={() => {
                                 const epId = String(ep.id || ep.stream_id);
                                 copyToClipboard(epId);
                                 addLog(`EPISODE_ID_COPIED: ${epId}`);
                               }}
                               className="px-3 py-2 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black border border-[#00FF00]/20 transition-all text-[8px] font-black uppercase flex items-center gap-1"
                               title="Copy Episode ID"
                             >
                               <Hash className="w-3 h-3" />
                               <span>Copy_ID</span>
                             </button>
                             <button 
                               onClick={() => copyEpisode(ep, false)}
                               className="px-3 py-2 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black border border-[#00FF00]/20 transition-all group/btn flex items-center gap-1.5"
                               title="Copy Standard M3U Link"
                             >
                               <Copy className="w-3 h-3 group-hover/btn:scale-110 transition-transform" />
                               <span className="text-[8px] font-black uppercase">Copy_M3U</span>
                             </button>
                             <button 
                               onClick={() => copyEpisode(ep, true)}
                               className="px-3 py-2 bg-yellow-500/10 hover:bg-yellow-500 hover:text-black text-yellow-500 border border-yellow-500/30 transition-all group/btn flex items-center gap-1.5"
                               title="Resolve and Copy Direct Original CDN Source URL"
                             >
                               <Zap className="w-3 h-3 group-hover/btn:scale-110 transition-transform text-yellow-500 group-hover:text-black" />
                               <span className="text-[8px] font-black uppercase">Direct_Source</span>
                             </button>
                          </div>
                        </div>
                      ))}
                    </div>
                 </div>
               </>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
};

const SyncProcessingModal = ({ step, details, name }: { step: string; details: string; name: string }) => (
  <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md">
    <motion.div 
      initial={{ scale: 0.9, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      className="w-full max-w-md bg-[#050505] border border-[#00FF00]/40 p-8 flex flex-col items-center text-center shadow-[0_0_100px_rgba(0,255,0,0.1)] hacker-border"
    >
      <div className="relative mb-8">
        <div className="w-24 h-24 border-4 border-[#00FF00]/10 rounded-full" />
        <motion.div 
          animate={{ rotate: 360 }}
          transition={{ duration: 2, repeat: Infinity, ease: "linear" }}
          className="absolute inset-0 w-24 h-24 border-4 border-t-[#00FF00] border-r-transparent border-b-transparent border-l-transparent rounded-full shadow-[0_0_20px_rgba(0,255,0,0.4)]"
        />
        <Shield className="absolute inset-0 m-auto w-8 h-8 text-[#00FF00] animate-pulse" />
      </div>

      <div className="space-y-4 w-full">
        <div className="space-y-1">
          <h2 className="text-xs font-black uppercase tracking-[0.3em] text-[#00FF00] glow-text">Master_Link_Syncing</h2>
          <p className="text-[10px] font-bold opacity-60 uppercase">{name}</p>
        </div>

        <div className="py-4 border-y border-white/5 space-y-2">
          <div className="flex justify-between items-center text-[7px] font-black uppercase tracking-tighter opacity-40">
            <span>Current_Phase</span>
            <span className="text-[#00FF00]">{step}</span>
          </div>
          <div className="text-[9px] font-mono text-[#00FF00]/80 h-8 flex items-center justify-center bg-white/5 px-4 mt-2">
            {details}
          </div>
        </div>

        <div className="flex items-center gap-1 justify-center">
          {[...Array(5)].map((_, i) => (
            <motion.div 
              key={i}
              animate={{ opacity: [0.2, 1, 0.2] }}
              transition={{ duration: 1, repeat: Infinity, delay: i * 0.1 }}
              className="w-1.5 h-1.5 bg-[#00FF00]/80 rounded-full"
            />
          ))}
        </div>
      </div>
    </motion.div>
  </div>
);

const SyncResultsModal = ({ report, onClose, seriesName, addLog }: { report: SyncReport, onClose: () => void, seriesName: string, addLog: (m: string) => void }) => {
  const [copiedAll, setCopiedAll] = useState(false);

  const handleCopyAll = () => {
    copyToClipboard(report.missingM3U);
    setCopiedAll(true);
    addLog(`MASTER_SYNC: ${seriesName} M3U_MANIFEST_COPIED`);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const handleDownloadM3U = () => {
    const blob = new Blob([report.missingM3U], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${seriesName}_MASTER_SYNC.m3u`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    addLog(`MASTER_SYNC: ${seriesName} M3U_DOWNLOAD_STARTED`);
  };

  return (
    <div className="fixed inset-0 z-[250] flex items-center justify-center p-3 sm:p-6 bg-black/95 backdrop-blur-2xl">
      <motion.div 
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="w-full max-w-2xl bg-[#090909] border border-[#00FF00]/50 shadow-[0_0_60px_rgba(0,255,0,0.3)] flex flex-col max-h-[90vh] rounded-lg overflow-hidden"
      >
        <div className="p-6 border-b border-[#00FF00]/20 flex items-center justify-between bg-black/40">
          <div>
            <h2 className="text-sm font-black uppercase tracking-[0.2em] text-[#00FF00] drop-shadow-[0_0_8px_rgba(0,255,0,0.5)]">Sync_Manifest // {seriesName}</h2>
            <p className="text-[8px] opacity-40 uppercase tracking-widest mt-1">Found on Master: {report.found ? 'TRUE' : 'FALSE'} | Status: {report.found ? (report.missingEpisodes.length > 0 ? 'BEHIND_MASTER' : 'SYNCHRONIZED') : 'NOT_FOUND_ON_MASTER'}</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/5 transition-colors">
            <X className="w-5 h-5 text-red-500" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
          {report.found ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-3 bg-white/5 border border-white/10 flex flex-col items-center">
                  <span className="text-[7px] opacity-40 uppercase mb-1">Match_Count</span>
                  <span className="text-sm font-black text-[#00FF00]">{report.matchCount}</span>
                </div>
                <div className="p-3 bg-white/5 border border-white/10 flex flex-col items-center">
                  <span className="text-[7px] opacity-40 uppercase mb-1">Master_Total</span>
                  <span className="text-sm font-black">{report.totalMasterEpisodes}</span>
                </div>
                <div className="p-3 bg-white/5 border border-white/10 flex flex-col items-center">
                  <span className="text-[7px] opacity-40 uppercase mb-1">Current_Total</span>
                  <span className="text-sm font-black">{report.totalCurrentEpisodes}</span>
                </div>
                <div className="p-3 bg-white/5 border border-white/10 flex flex-col items-center">
                  <span className="text-[7px] opacity-40 uppercase mb-1">Missing_Items</span>
                  <span className={`text-sm font-black ${report.missingEpisodes.length > 0 ? 'text-red-500' : 'text-[#00FF00]'}`}>
                    {report.missingEpisodes.length}
                  </span>
                </div>
              </div>

              <div>
                <h3 className="text-[10px] font-black uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Database className="w-3 h-3 text-[#00FF00]" />
                  Seasons_Sector_Breakdown
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {report.seasonsReport.map((s, i) => (
                    <div key={i} className="flex items-center justify-between p-3 bg-black border border-[#00FF00]/10 hover:border-[#00FF00]/40 transition-colors group">
                      <div className="flex items-center gap-3">
                        <span className="text-[10px] font-black opacity-40">S{s.season.padStart(2, '0')}</span>
                        <div className={`w-1 h-4 ${s.status === 'match' ? 'bg-[#00FF00]' : s.status === 'missing' ? 'bg-red-500' : 'bg-yellow-500'}`} />
                      </div>
                      <div className="text-right">
                        <div className="text-[8px] font-bold opacity-60">EP: {s.currentCount} / {s.masterCount}</div>
                        <div className={`text-[7px] font-black uppercase ${s.status === 'match' ? 'text-[#00FF00]' : 'text-red-500'}`}>{s.status}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {report.missingEpisodes.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-[10px] font-black uppercase tracking-widest flex items-center gap-2">
                      <FileWarning className="w-3 h-3 text-red-500" />
                      Detected_Miss_Packets
                    </h3>
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={handleDownloadM3U}
                        className="flex items-center gap-2 px-3 py-1 bg-[#00FF00]/10 border border-[#00FF00]/30 hover:bg-[#00FF00] hover:text-black transition-all text-[8px] font-black"
                      >
                        <Download className="w-3 h-3" />
                        DOWNLOAD_M3U
                      </button>
                      <button 
                        onClick={handleCopyAll}
                        className="flex items-center gap-2 px-3 py-1 bg-[#00FF00]/10 border border-[#00FF00]/30 hover:bg-[#00FF00] hover:text-black transition-all text-[8px] font-black"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedAll ? 'COPIED' : 'COPY_M3U'}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    {report.missingEpisodes.map((ep, idx) => (
                      <div key={idx} className="flex items-center justify-between p-2 bg-white/5 hover:bg-white/10 border border-white/5 transition-colors group">
                        <div className="flex items-center gap-4">
                          <span className="text-[8px] font-mono opacity-40 group-hover:opacity-100 transition-opacity">S{String(ep.season).padStart(2, '0')} E{String(ep.episode).padStart(2, '0')}</span>
                          <span className="text-[9px] font-black uppercase text-red-500 truncate max-w-[200px] sm:max-w-md">{ep.title}</span>
                        </div>
                        <button 
                          onClick={() => { copyToClipboard(`S${ep.season}E${ep.episode} - ${ep.title}`); addLog('EPISODE_METADATA_COPIED'); }}
                          className="p-1 opacity-0 group-hover:opacity-100 transition-opacity hover:text-[#00FF00]"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <ShieldAlert className="w-16 h-16 text-red-600 mb-4 animate-bounce" />
              <h3 className="text-xl font-black uppercase tracking-widest text-red-500 mb-2 underline">NOT FOUND ANY WEB SERIES</h3>
              <p className="text-[10px] opacity-40 uppercase max-w-sm mb-8">The series entity [${seriesName}] was not detected in the master cloud repository. Synchronization is currently impossible.</p>
              
              <div className="grid grid-cols-2 gap-4 w-full max-w-md">
                <button 
                  onClick={handleCopyAll}
                  className="flex flex-col items-center gap-3 p-6 bg-[#00FF00]/5 border border-[#00FF00]/20 hover:border-[#00FF00] hover:bg-[#00FF00]/10 transition-all group"
                >
                  <Copy className="w-8 h-8 text-[#00FF00] group-hover:scale-110 transition-transform" />
                  <span className="text-[10px] font-black uppercase tracking-widest">Copy_Complete_Series</span>
                </button>
                <button 
                  onClick={handleDownloadM3U}
                  className="flex flex-col items-center gap-3 p-6 bg-blue-500/5 border border-blue-500/20 hover:border-blue-500 hover:bg-blue-500/10 transition-all group"
                >
                  <Download className="w-8 h-8 text-blue-500 group-hover:scale-110 transition-transform" />
                  <span className="text-[10px] font-black uppercase tracking-widest">Download_Complete_M3U</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="p-6 border-t border-[#00FF00]/20 bg-black/40 flex justify-end">
          <button 
            onClick={onClose}
            className="px-8 py-2 border border-[#00FF00]/40 text-[#00FF00] font-black uppercase tracking-widest text-[10px] hover:bg-[#00FF00] hover:text-black transition-all hover:shadow-[0_0_20px_rgba(0,255,0,0.3)]"
          >
            Acknowledge_Link
          </button>
        </div>
      </motion.div>
    </div>
  );
};

const SidebarBtn = ({ icon, label, active, onClick }: { icon: any, label: string, active: boolean, onClick: () => void }): React.ReactElement => (
  <button 
    onClick={onClick}
    className={`flex items-center gap-4 px-6 py-4 border-l-2 transition-all relative group ${
      active ? 'border-[#00FF00] bg-[#00FF00]/5 text-[#00FF00]' : 'border-transparent text-[#00FF00]/40 hover:text-[#00FF00]'
    }`}
  >
    <div className={`transition-all duration-300 ${active ? 'scale-110 drop-shadow-[0_0_8px_rgba(0,255,0,0.5)]' : 'group-hover:scale-110'}`}>
      {icon}
    </div>
    <span className="hidden lg:inline text-[11px] font-black uppercase tracking-widest">{label}</span>
  </button>
);

const MediaDetailPageModal = ({
  item,
  type,
  xtream,
  categories,
  addLog,
  onClose,
  onOpenSeries,
  onCheckOnMaster,
  resolveDirectSource,
  isM3UMode,
  categoryItemCount
}: {
  item: XtreamStream | XtreamSeries,
  type: 'movie' | 'series' | 'live',
  xtream: XtreamService | null,
  categories: XtreamCategory[],
  addLog: (m: string) => void,
  onClose: () => void,
  onOpenSeries?: (s: XtreamSeries) => void,
  onCheckOnMaster?: (s: XtreamSeries) => void,
  resolveDirectSource?: boolean,
  isM3UMode?: boolean,
  categoryItemCount?: number
}) => {
  const [copiedId, setCopiedId] = useState(false);
  const [copiedName, setCopiedName] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPoster, setCopiedPoster] = useState(false);
  const [exporting, setExporting] = useState(false);
  
  // Range Extractor State
  const [availableEpisodes, setAvailableEpisodes] = useState<XtreamEpisode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [startRange, setStartRange] = useState(1);
  const [endRange, setEndRange] = useState(1);

  const name = item.name;
  const movie = item as any;
  const rawIcon = movie.stream_icon || movie.movie_image || movie.icon || movie.cover || (type === 'series' ? (item as XtreamSeries).cover : '');
  const icon = normalizeImageUrl(rawIcon, xtream ? (xtream as any).auth?.url : undefined);
  const id = ('stream_id' in item ? item.stream_id : ('series_id' in item ? item.series_id : (item as any).id)) || (item as any).stream_id || (item as any).series_id || 'N/A';
  const extension = 'container_extension' in item ? item.container_extension : 'mp4';

  // Category identification
  const cat = categories.find(c => String(c.category_id) === String(item.category_id));
  const categoryName = cat ? cat.category_name : ((item as any).category_name || 'GENERAL CATEGORY');
  const categoryId = item.category_id || (cat ? cat.category_id : 'N/A');

  const streamUrl = isM3UMode ? (item as any).direct_source : (xtream ? xtream.generateM3ULink(id, extension, type) : '');

  useEffect(() => {
    if (type === 'series') {
      const seriesObj = item as any;
      if (seriesObj.localEpisodes) {
        setAvailableEpisodes(seriesObj.localEpisodes);
        setStartRange(1);
        setEndRange(seriesObj.localEpisodes.length);
      } else if (xtream && !isM3UMode) {
        setLoadingEpisodes(true);
        xtream.getSeriesInfo((item as XtreamSeries).series_id).then(info => {
          const all = Object.values(info.episodes).flat().sort((a, b) => {
            if (a.season !== b.season) return a.season - b.season;
            return a.episode_num - b.episode_num;
          });
          setAvailableEpisodes(all);
          setStartRange(1);
          setEndRange(all.length || 1);
        }).catch(() => {
          addLog(`ERR: FETCH_EPISODES_FAILED [${name}]`);
        }).finally(() => {
          setLoadingEpisodes(false);
        });
      }
    }
  }, [item, type, xtream, isM3UMode]);

  const handleCopyId = () => {
    copyToClipboard(String(id));
    setCopiedId(true);
    addLog(`ID_COPIED: ${id} [${name.substring(0, 15)}...]`);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const handleCopyName = () => {
    copyToClipboard(name);
    setCopiedName(true);
    addLog(`TITLE_COPIED: ${name}`);
    setTimeout(() => setCopiedName(false), 2000);
  };

  const handleCopyLink = async () => {
    let finalUrl = streamUrl;
    if (resolveDirectSource && finalUrl) {
      try {
        finalUrl = await resolveDirectMediaUrl(finalUrl);
      } catch (e) {}
    }
    copyToClipboard(finalUrl);
    setCopiedLink(true);
    addLog(`STREAM_LINK_COPIED: ${name.substring(0, 15)}...`);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyPoster = () => {
    if (icon) {
      copyToClipboard(icon);
      setCopiedPoster(true);
      addLog(`POSTER_URL_COPIED: ${name.substring(0, 15)}...`);
      setTimeout(() => setCopiedPoster(false), 2000);
    }
  };

  const handleDownloadM3u = async () => {
    if (type === 'series' && !isM3UMode) {
      try {
        setExporting(true);
        addLog(`EXTRACTING M3U: ${name.substring(0, 15)}...`);
        if (!xtream) return;
        const info = await xtream.getSeriesInfo((item as XtreamSeries).series_id);
        const allEpisodes = Object.values(info.episodes).flat();
        const m3u = await xtream.generateSeriesM3U(name, icon, allEpisodes, resolveDirectSource);
        const blob = new Blob([m3u], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${name.replace(/\s+/g, '_')}_all_episodes.m3u`;
        a.click();
        URL.revokeObjectURL(url);
        addLog(`DUMP_COMPLETE: ${name} DOWNLOADED.`);
      } catch (e) {
        addLog(`ERR: DOWNLOAD_FAILED [${name}]`);
      } finally {
        setExporting(false);
      }
    } else {
      let finalUrl = streamUrl;
      if (resolveDirectSource && finalUrl) {
        try {
          finalUrl = await resolveDirectMediaUrl(finalUrl);
        } catch (e) {}
      }
      const m3u = `#EXTM3U\r\n#EXTINF:-1 tvg-id="" tvg-name="${name}" tvg-logo="${icon}" group-title="${categoryName}",${name}\r\n${finalUrl}\r\n`;
      const blob = new Blob([m3u], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name.replace(/[^\w\s]/gi, '').replace(/\s+/g, '_')}.m3u`;
      a.click();
      URL.revokeObjectURL(url);
      addLog(`DUMP_INITIATED: ${name.substring(0, 15)}...`);
    }
  };

  const handleRangeExport = async (mode: 'all' | 'range') => {
    let episodesToExport = availableEpisodes;
    if (mode === 'range') {
      episodesToExport = availableEpisodes.slice(startRange - 1, endRange);
    }
    
    let m3uContent = "";
    if (isM3UMode) {
      let rawUrls = episodesToExport.map(ep => (ep as any).raw_url || streamUrl);
      let finalUrls = rawUrls;
      if (resolveDirectSource) {
        try {
          finalUrls = await resolveDirectMediaUrlsBatch(rawUrls);
        } catch (e) {}
      }
      m3uContent = "#EXTM3U\r\n";
      episodesToExport.forEach((ep, idx) => {
        let url = finalUrls[idx] || (ep as any).raw_url || streamUrl;
        const seasonPrefix = ep.season < 10 ? `S0${ep.season}` : `S${ep.season}`;
        const episodePrefix = ep.episode_num < 10 ? `E0${ep.episode_num}` : `E${ep.episode_num}`;
        const epName = `${name} ${seasonPrefix}${episodePrefix}`;
        m3uContent += `#EXTINF:-1 tvg-id="" tvg-name="${epName}" tvg-logo="${icon}" group-title="${name}",${epName}\r\n${url}\r\n`;
      });
    } else if (xtream) {
      m3uContent = await xtream.generateSeriesM3U(name, icon, episodesToExport, resolveDirectSource);
    }
    
    if (!m3uContent) return;
    
    addLog(`RANGE_EXTRACT_COMPLETE: [${episodesToExport.length} EPs]`);
    openM3UTextInTab(m3uContent, `${name} (${mode === 'all' ? 'ALL' : `EP ${startRange}-${endRange}`})`);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 20 }}
      className="fixed inset-0 z-[110] bg-black/95 backdrop-blur-2xl overflow-y-auto flex flex-col"
    >
      {/* Sticky Mobile Header Navigation */}
      <div className="sticky top-0 z-30 bg-[#050505]/95 border-b border-[#00FF00]/40 p-3 sm:p-4 flex items-center justify-between gap-3 shadow-[0_4px_20px_rgba(0,0,0,0.8)]">
        <button
          onClick={onClose}
          className="flex items-center gap-2 px-3.5 py-2.5 bg-[#00FF00] text-black font-black text-xs sm:text-sm uppercase rounded hover:bg-[#00FF00]/80 transition-all shadow-[0_0_15px_rgba(0,255,0,0.4)]"
        >
          <ArrowLeft className="w-4 h-4 stroke-[3]" />
          <span>BACK TO CATALOG</span>
        </button>

        <div className="text-right">
          <span className="text-[10px] sm:text-xs font-mono font-black text-[#00FF00] tracking-widest block uppercase">
            {type === 'series' ? 'WEB SERIES DETAILS' : type === 'live' ? 'LIVE TV BROADCAST DETAILS' : 'MOVIE DETAILS'}
          </span>
          <span className="text-[8px] font-mono opacity-50 block text-white uppercase">NEURAL_EXTRACTOR</span>
        </div>
      </div>

      {/* Main Container */}
      <div className="w-full max-w-5xl mx-auto p-4 sm:p-6 md:p-8 space-y-6 flex-1">
        
        {/* PROMINENT CATEGORY NAME BANNER */}
        <div className="w-full bg-[#00FF00]/10 border border-[#00FF00]/60 rounded-xl p-3.5 sm:p-5 text-center shadow-[0_0_25px_rgba(0,255,0,0.15)] flex flex-col sm:flex-row items-center justify-center gap-2.5">
          <span className="text-xs sm:text-sm font-mono font-black text-[#00FF00] uppercase tracking-widest flex items-center gap-1.5">
            <Folder className="w-4 h-4 text-[#00FF00]" />
            <span>CATEGORY:</span>
          </span>
          <span className="text-base sm:text-2xl font-black uppercase text-white tracking-wider glow-text">
            {categoryName}
          </span>
          <div className="flex items-center gap-2 flex-wrap justify-center">
            <span className="px-3 py-1 text-xs font-mono font-black bg-black text-[#00FF00] border border-[#00FF00]/60 rounded-md shadow-sm">
              ID: #{categoryId}
            </span>
            {categoryItemCount !== undefined && (
              <span className="px-3 py-1 text-xs font-mono font-black bg-[#00FF00] text-black rounded-md shadow-sm">
                TOTAL: {categoryItemCount.toLocaleString()} {type === 'movie' ? (categoryItemCount === 1 ? 'MOVIE' : 'MOVIES') : type === 'series' ? 'SERIES' : (categoryItemCount === 1 ? 'CHANNEL' : 'CHANNELS')}
              </span>
            )}
          </div>
        </div>

        {/* Hero Section: Poster + Title + Options */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 bg-[#0a0a0a] border border-[#00FF00]/30 rounded-xl p-4 sm:p-6 shadow-xl">
          
          {/* Poster Column */}
          <div className="flex flex-col items-center justify-center">
            <div className="relative aspect-[2/3] w-full max-w-[240px] rounded-lg overflow-hidden border-2 border-[#00FF00]/50 shadow-[0_0_30px_rgba(0,255,0,0.2)]">
              {icon ? (
                <img 
                  src={icon} 
                  alt={name} 
                  className="w-full h-full object-cover" 
                  referrerPolicy="no-referrer" 
                  onError={(e) => handleImageFallbackError(e, icon)} 
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-gray-950 text-gray-600 p-4 text-center">
                  <Database className="w-12 h-12 mb-2" />
                  <span className="text-xs uppercase font-mono">NO IMAGE AVAILABLE</span>
                </div>
              )}
              <div className="absolute top-2 left-2 px-2.5 py-1 bg-black/90 text-[#00FF00] border border-[#00FF00]/60 rounded font-mono font-black text-xs shadow-md flex items-center gap-1">
                <Hash className="w-3 h-3" />
                <span>ID: {id}</span>
              </div>
            </div>
          </div>

          {/* Info & Primary Action Buttons Column */}
          <div className="md:col-span-2 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-1 bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40 rounded text-[10px] font-mono font-black uppercase">
                  {type === 'series' ? 'WEB SERIES' : type === 'live' ? 'LIVE TV CHANNEL' : 'MOVIE VOD'}
                </span>
                <span className="px-2.5 py-1 bg-white/10 text-white/90 border border-white/20 rounded text-[10px] font-mono font-bold uppercase">
                  ID: #{id}
                </span>
                {availableEpisodes.length > 0 && (
                  <span className="px-2.5 py-1 bg-blue-500/20 text-blue-400 border border-blue-500/40 rounded text-[10px] font-mono font-bold uppercase">
                    {availableEpisodes.length} EPISODES
                  </span>
                )}
              </div>

              <h1 className="text-xl sm:text-2xl md:text-3xl font-black uppercase text-white tracking-wide leading-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.8)]">
                {name}
              </h1>

              {/* ID Box with 1-click Copy */}
              <div className="flex items-center justify-between gap-3 p-3 bg-black/90 border border-[#00FF00]/40 rounded-lg">
                <div className="font-mono text-xs text-[#00FF00]">
                  <span className="opacity-50">SERIES_ID:</span> <strong className="text-white text-sm">#{id}</strong>
                </div>
                <button
                  onClick={handleCopyId}
                  className={`px-3 py-1.5 rounded font-black text-xs transition-all flex items-center gap-1.5 ${
                    copiedId ? 'bg-[#00FF00] text-black' : 'bg-[#00FF00]/20 hover:bg-[#00FF00] text-[#00FF00] hover:text-black border border-[#00FF00]/50'
                  }`}
                >
                  <Hash className="w-3.5 h-3.5" />
                  <span>{copiedId ? 'COPIED!' : 'COPY ID'}</span>
                </button>
              </div>
            </div>

            {/* Options & Features Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              
              {type === 'series' && (
                <button
                  onClick={() => {
                    onOpenSeries?.(item as XtreamSeries);
                  }}
                  className="col-span-1 sm:col-span-2 py-3.5 px-4 bg-[#00FF00] text-black hover:bg-[#00FF00]/80 transition-all font-black text-xs sm:text-sm uppercase rounded-lg flex items-center justify-center gap-2.5 shadow-[0_0_20px_rgba(0,255,0,0.3)]"
                >
                  <Monitor className="w-5 h-5" />
                  <span>OPEN SERIES (SEASONS & EPISODES)</span>
                </button>
              )}

              {type === 'series' && onCheckOnMaster && (
                <button
                  onClick={() => onCheckOnMaster(item as XtreamSeries)}
                  className="py-3 px-4 bg-blue-600/20 hover:bg-blue-600 text-blue-400 hover:text-white border border-blue-500/50 transition-all font-black text-xs uppercase rounded-lg flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>CHECK ON MASTER</span>
                </button>
              )}

              <button
                onClick={handleCopyName}
                className="py-3 px-4 bg-black/80 hover:bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40 transition-all font-black text-xs uppercase rounded-lg flex items-center justify-center gap-2"
              >
                <Type className="w-4 h-4" />
                <span>{copiedName ? 'TITLE COPIED!' : 'COPY TITLE NAME'}</span>
              </button>

              <button
                onClick={handleCopyLink}
                className="py-3 px-4 bg-black/80 hover:bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40 transition-all font-black text-xs uppercase rounded-lg flex items-center justify-center gap-2"
              >
                <Copy className="w-4 h-4" />
                <span>{copiedLink ? 'LINK COPIED!' : 'COPY STREAM LINK'}</span>
              </button>

              <button
                onClick={handleDownloadM3u}
                disabled={exporting}
                className="py-3 px-4 bg-black/80 hover:bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40 transition-all font-black text-xs uppercase rounded-lg flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span>{exporting ? 'EXPORTING...' : 'DOWNLOAD M3U FILE'}</span>
              </button>

              <button
                onClick={handleCopyPoster}
                className="py-3 px-4 bg-black/80 hover:bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40 transition-all font-black text-xs uppercase rounded-lg flex items-center justify-center gap-2"
              >
                <ImageIcon className="w-4 h-4" />
                <span>{copiedPoster ? 'POSTER URL COPIED!' : 'COPY POSTER URL'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Range Extractor Section for Series */}
        {type === 'series' && (
          <div className="bg-[#0a0a0a] border border-[#00FF00]/30 rounded-xl p-4 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#00FF00]/20 pb-3">
              <h3 className="text-sm sm:text-base font-black uppercase text-[#00FF00] flex items-center gap-2">
                <Layers className="w-4 h-4" />
                <span>BULK EPISODE RANGE EXTRACTOR</span>
              </h3>
              {loadingEpisodes && (
                <span className="text-xs font-mono text-[#00FF00] flex items-center gap-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> FETCHING EPISODES...
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 items-end">
              <div>
                <label className="text-[10px] font-mono uppercase text-[#00FF00]/70 block mb-1">Start Episode #</label>
                <input
                  type="number"
                  min={1}
                  max={availableEpisodes.length || 999}
                  value={startRange}
                  onChange={(e) => setStartRange(Math.max(1, Number(e.target.value)))}
                  className="w-full bg-black border border-[#00FF00]/50 rounded-lg p-2.5 text-[#00FF00] font-mono text-sm focus:border-[#00FF00] outline-none"
                />
              </div>

              <div>
                <label className="text-[10px] font-mono uppercase text-[#00FF00]/70 block mb-1">End Episode #</label>
                <input
                  type="number"
                  min={1}
                  max={availableEpisodes.length || 999}
                  value={endRange}
                  onChange={(e) => setEndRange(Number(e.target.value))}
                  className="w-full bg-black border border-[#00FF00]/50 rounded-lg p-2.5 text-[#00FF00] font-mono text-sm focus:border-[#00FF00] outline-none"
                />
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => handleRangeExport('range')}
                  className="flex-1 py-2.5 px-3 bg-[#00FF00] text-black font-black text-xs uppercase rounded-lg hover:bg-[#00FF00]/80 transition-all"
                >
                  EXTRACT {startRange}-{endRange}
                </button>
                <button
                  onClick={() => handleRangeExport('all')}
                  className="py-2.5 px-3 bg-black border border-[#00FF00]/50 text-[#00FF00] font-black text-xs uppercase rounded-lg hover:bg-[#00FF00]/20 transition-all"
                >
                  EXTRACT ALL
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </motion.div>
  );
};

const ContentCard = ({ 
  item, 
  type, 
  xtream, 
  addLog, 
  categories, 
  episodeRegistry,
  setEpisodeRegistry,
  iconRegistry,
  setIconRegistry,
  onOpenSeries, 
  onCheckOnMaster,
  onSelectDetail,
  isM3UMode,
  isSelectionMode,
  isSelected,
  onToggleSelection,
  resolveDirectSource
}: { 
  item: XtreamStream | XtreamSeries, 
  type: 'movie' | 'series' | 'live', 
  xtream: XtreamService | null, 
  addLog: (m: string) => void, 
  categories: XtreamCategory[], 
  episodeRegistry: Map<number, number>,
  setEpisodeRegistry: React.Dispatch<React.SetStateAction<Map<number, number>>>,
  iconRegistry?: Map<number, string>,
  setIconRegistry?: React.Dispatch<React.SetStateAction<Map<number, string>>>,
  onOpenSeries?: (s: XtreamSeries) => void,
  onCheckOnMaster?: (s: XtreamSeries) => void,
  onSelectDetail?: (item: XtreamStream | XtreamSeries, type: 'movie' | 'series' | 'live') => void,
  isM3UMode?: boolean,
  isSelectionMode?: boolean,
  isSelected?: boolean,
  onToggleSelection?: () => void,
  resolveDirectSource?: boolean
}): React.ReactElement => {
  const [copiedId, setCopiedId] = useState(false);
  const [episodeCount, setEpisodeCount] = useState<number | null>(null);
  const [movieDuration, setMovieDuration] = useState<string | null>(null);

  const name = item.name;
  const movie = item as any;
  const rawInitialIcon = movie.stream_icon || movie.movie_image || movie.icon || movie.cover || (type === 'series' ? (item as XtreamSeries).cover : '');
  const initialIcon = normalizeImageUrl(rawInitialIcon, xtream ? (xtream as any).auth?.url : undefined);
  const [icon, setIcon] = useState(initialIcon);
  const id = ('stream_id' in item ? item.stream_id : ('series_id' in item ? item.series_id : (item as any).id)) || (item as any).stream_id || (item as any).series_id || 'N/A';
  const numId = Number(id);

  const handleCopyId = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const idStr = String(id);
    copyToClipboard(idStr);
    setCopiedId(true);
    addLog(`ID_COPIED: ${idStr} [${name.substring(0, 15)}...]`);
    setTimeout(() => setCopiedId(false), 2000);
  };

  useEffect(() => {
    const cached = iconRegistry?.get(numId);
    if (cached) {
      const normalizedCached = normalizeImageUrl(cached, xtream ? (xtream as any).auth?.url : undefined);
      if (normalizedCached !== icon) {
        setIcon(normalizedCached);
      }
    }
  }, [numId, iconRegistry]);

  useEffect(() => {
    setIcon(initialIcon);
  }, [initialIcon]);

  const categoryName = categories.find(c => String(c.category_id) === String(item.category_id))?.category_name || (item as any).category_name || 'UNKNOWN_SECTOR';

  const duration = useMemo(() => {
    if (type === 'series') {
      const series = item as any;
      const count = episodeCount || series.total_episodes || series.episodes_count || series.episode_count || series.num_episodes || series.total_eps;
      if (count) return `${count} EPISODES`;
      return null;
    }
    
    const movie = item as any;
    const durRaw = movieDuration || movie.duration || movie.info?.duration || movie.duration_secs || movie.run_time || movie.runtime;
    if (!durRaw) return null;
    const num = Number(durRaw);
    if (!isNaN(num) && num > 0) {
      if (num > 500) {
        const h = Math.floor(num / 3600);
        const m = Math.floor((num % 3600) / 60);
        return h > 0 ? `${h}H ${m}M` : `${m}M`;
      } else {
        const h = Math.floor(num / 60);
        const m = num % 60;
        return h > 0 ? `${h}H ${m}M` : `${m}M`;
      }
    }
    const strDur = String(durRaw).toUpperCase();
    if (strDur === '0' || strDur === '00:00:00' || strDur === 'NULL') return null;
    return strDur;
  }, [item, type, episodeCount, movieDuration]);

  useEffect(() => {
    if (xtream && !isM3UMode) {
      if (type === 'series' && !episodeCount) {
        const series = item as any;
        const sid = Number(series.series_id);
        const existingCount = series.total_episodes || series.episodes_count || series.episode_count || series.num_episodes || series.total_eps;
        
        if (existingCount) {
          setEpisodeCount(Number(existingCount));
          setEpisodeRegistry(prev => new Map(prev).set(sid, Number(existingCount)));
        } else {
          xtream.getSeriesInfo(sid).then(info => {
            const count = Object.values(info.episodes).flat().length;
            setEpisodeCount(count);
            setEpisodeRegistry(prev => new Map(prev).set(sid, count));
          }).catch(() => {});
        }
      } else if (type === 'movie') {
        const movieObj = item as any;
        const needsDuration = !movieDuration && (!movieObj.duration || movieObj.duration === '0' || movieObj.duration === '00:00:00');
        const needsIcon = !icon || icon === '';

        if (needsDuration || needsIcon) {
          const streamId = Number((item as XtreamStream).stream_id);
          if (!isNaN(streamId)) {
            xtream.getVodInfo(streamId).then(info => {
              const rawFetchedIcon = info.movie_data?.movie_image || info.info?.movie_image || info.movie_data?.stream_icon || info.info?.stream_icon;
              const fetchedIcon = normalizeImageUrl(rawFetchedIcon, xtream ? (xtream as any).auth?.url : undefined);
              if (fetchedIcon && !icon) {
                setIcon(fetchedIcon);
                setIconRegistry?.(prev => new Map(prev).set(numId, fetchedIcon));
              }
              const fetchedDur = info.movie_data?.duration || info.info?.duration || info.duration;
              if (fetchedDur && needsDuration) setMovieDuration(fetchedDur);
            }).catch(() => {});
          }
        }
      }
    }
  }, [type, item, xtream, isM3UMode, episodeCount, movieDuration, icon]);

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      onClick={() => {
        if (isSelectionMode) {
          onToggleSelection?.();
        } else {
          if (onSelectDetail) {
            onSelectDetail(item, type);
          } else if (type === 'series' && onOpenSeries) {
            onOpenSeries(item as XtreamSeries);
          }
        }
      }}
      className={`hacker-border aspect-[2/3] group relative overflow-hidden flex flex-col cursor-pointer transition-all hover:scale-[1.02] ${
        isSelected ? 'border-[#00FF00] scale-95 shadow-[0_0_20px_rgba(0,255,0,0.3)] bg-[#00FF00]/10' : 'bg-gray-900 hover:border-[#00FF00]/60 hover:shadow-[0_0_15px_rgba(0,255,0,0.2)]'
      }`}
    >
      {/* Top Left ID Badge & Duration - Always Visible & Clickable to Copy */}
      <div className="absolute top-2 left-2 z-30 flex flex-col items-start gap-1 pointer-events-auto">
        <button
          type="button"
          onClick={handleCopyId}
          title="Click to copy ID"
          className={`px-2 py-0.5 text-[9px] font-mono font-black tracking-wider flex items-center gap-1 transition-all rounded shadow-[0_2px_10px_rgba(0,0,0,0.9)] ${
            copiedId 
              ? 'bg-[#00FF00] text-black border border-[#00FF00]' 
              : 'bg-black/90 hover:bg-[#00FF00] hover:text-black text-[#00FF00] border border-[#00FF00]/60'
          }`}
        >
          <Hash className="w-2.5 h-2.5" />
          <span>{copiedId ? 'COPIED!' : `ID: ${id}`}</span>
        </button>
        {duration && (
          <span className="px-1.5 py-0.5 bg-black/85 text-white/90 border border-white/20 rounded text-[7.5px] font-mono font-bold uppercase shadow-sm">
            {duration}
          </span>
        )}
      </div>

      {isSelectionMode && (
        <div className="absolute top-2 right-2 z-50">
          <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
            isSelected ? 'bg-[#00FF00] border-[#00FF00]' : 'bg-black/50 border-white/40'
          }`}>
            {isSelected && <Zap className="w-3 h-3 text-black" />}
          </div>
        </div>
      )}

      <div className={`absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-all z-10 ${isSelected ? 'bg-black/40' : ''}`} />
      
      {icon ? (
        <img 
          src={icon} 
          alt={name} 
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" 
          referrerPolicy="no-referrer" 
          onError={(e) => handleImageFallbackError(e, icon)} 
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center opacity-20">
          <Database className="w-12 h-12 mb-2" />
          <span className="text-[8px] uppercase font-mono">NO_IMAGE</span>
        </div>
      )}

      {/* Persistent Title Overlay */}
      <div className="absolute inset-x-0 bottom-0 pt-8 pb-2.5 px-2 bg-gradient-to-t from-black via-black/80 to-transparent z-20 pointer-events-none">
        <div className="relative space-y-1">
          <div className="absolute -left-1 top-0 bottom-0 w-[2.5px] bg-[#00FF00] shadow-[0_0_10px_rgba(0,255,0,0.5)]" />
          <h4 className="text-[9px] sm:text-[11px] font-black uppercase line-clamp-2 leading-tight tracking-[0.05em] pl-2 text-[#00FF00] drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]">
            {name}
          </h4>
          <div className="pl-2 flex items-center gap-1 text-[7.5px] font-mono text-white/70 group-hover:text-[#00FF00] transition-colors">
            <span>TAP TO VIEW OPTIONS</span>
            <ChevronRight className="w-2.5 h-2.5" />
          </div>
        </div>
      </div>

      {/* Category Corner Badge */}
      <div className="absolute top-2 right-2 z-20 flex flex-col gap-1 items-end group-hover:opacity-0 transition-opacity duration-300">
         <div className="text-[6px] px-1 py-0.5 border border-white/20 text-white/80 font-black uppercase bg-black/80 max-w-[90px] truncate shadow-sm flex items-center gap-0.5">
           <span className="truncate">{categoryName}</span>
         </div>
      </div>
    </motion.div>
  );
};
