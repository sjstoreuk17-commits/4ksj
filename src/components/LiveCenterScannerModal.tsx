import React, { useState, useMemo, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  X,
  Radio,
  Film,
  Tv,
  Play,
  Pause,
  Square,
  Copy,
  Download,
  FileText,
  Search,
  ChevronDown,
  ChevronUp,
  Globe,
  Check,
  AlertTriangle,
  ShieldCheck,
  Layers,
  GitBranch,
  Hash,
  RotateCcw,
  SlidersHorizontal,
  FastForward
} from 'lucide-react';
import { XtreamAuth, XtreamCategory, XtreamStream, XtreamSeries, XtreamEpisode } from '../types';
import { XtreamService } from '../lib/xtreamService';
import { copyToClipboard } from '../lib/m3uParser';
import {
  inspectRedirectChainBatch,
  analyzeCenterLink,
  looksLikeTokenUrl,
  CenterLinkAnalysis
} from '../services/proxyEngine';

export type ScannerMediaType = 'live' | 'movies' | 'series';

type StreamFormatMode =
  | 'all'
  | 'all_video'
  | 'none'
  | 'm3u8'
  | 'ts'
  | 'mkv'
  | 'mp4'
  | 'native';

const ALL_VIDEO_EXTENSIONS = [
  'mkv',
  'mp4',
  'avi',
  'mov',
  'm4v',
  'webm',
  'flv',
  'mpg',
  'mpeg',
  'wmv',
  'ts',
  'm3u8'
];

const VIDEO_EXT_STRIP_REGEX = /\.(mp4|mkv|avi|mov|wmv|flv|mpg|mpeg|m4v|webm|ts|m3u8)(\?.*)?$/i;

interface VariantScanResult {
  formatLabel: string;
  analysis: CenterLinkAnalysis;
}

interface ScannedTargetMeta {
  id: string | number;
  name: string;
  icon: string;
  categoryName: string;
}

interface ScannedMediaReport {
  target: ScannedTargetMeta;
  winningFormat: string;
  analysis: CenterLinkAnalysis;
  variants: VariantScanResult[];
}

interface LiveCenterScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMediaType?: ScannerMediaType;
  initialCategoryId?: string | null;
  channels: XtreamStream[];
  categories: XtreamCategory[];
  movies?: XtreamStream[];
  vodCategories?: XtreamCategory[];
  seriesList?: XtreamSeries[];
  seriesCategories?: XtreamCategory[];
  xtream: XtreamService | null;
  auth: XtreamAuth;
  m3uUrl: string;
  isM3UMode: boolean;
  addLog: (msg: string) => void;
}

export const LiveCenterScannerModal: React.FC<LiveCenterScannerModalProps> = ({
  isOpen,
  onClose,
  initialMediaType = 'live',
  initialCategoryId,
  channels,
  categories,
  movies = [],
  vodCategories = [],
  seriesList = [],
  seriesCategories = [],
  xtream,
  auth,
  m3uUrl,
  isM3UMode,
  addLog
}) => {
  const [mediaType, setMediaType] = useState<ScannerMediaType>(initialMediaType);
  const [scanScope, setScanScope] = useState<'single_category' | 'all_items'>('all_items');
  const [selectedCatId, setSelectedCatId] = useState<string>('');
  const [streamFormat, setStreamFormat] = useState<StreamFormatMode>('all');
  const [seriesScanDepth, setSeriesScanDepth] = useState<'first_ep' | 'all_eps'>('first_ep');
  const [scanSpeed, setScanSpeed] = useState<'turbo' | 'normal' | 'safe'>('turbo');
  const [requireCredsInCenter, setRequireCredsInCenter] = useState<boolean>(true);
  const [onlyChangedCreds, setOnlyChangedCreds] = useState<boolean>(false);

  const [isScanning, setIsScanning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [totalTargetCount, setTotalTargetCount] = useState(0);
  const [scanElapsedSec, setScanElapsedSec] = useState(0);
  const [results, setResults] = useState<ScannedMediaReport[]>([]);

  const [activeTab, setActiveTab] = useState<'center' | 'domain_shifts' | 'same' | 'errors'>('center');
  const [selectedDomainFilter, setSelectedDomainFilter] = useState<string | null>(null);
  const [resultSearch, setResultSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [expandedHops, setExpandedHops] = useState<Set<string>>(new Set());

  const [startAfterInput, setStartAfterInput] = useState<string>('0');
  const [activeStartOffset, setActiveStartOffset] = useState<number>(0);
  const [savedCheckpoint, setSavedCheckpoint] = useState<number>(0);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [showAllDomains, setShowAllDomains] = useState<boolean>(false);
  const [visibleLimit, setVisibleLimit] = useState<number>(50);

  const abortFlagRef = useRef(false);
  const pauseFlagRef = useRef(false);

  const activeRawCategories = useMemo(() => {
    if (mediaType === 'movies') return vodCategories;
    if (mediaType === 'series') return seriesCategories;
    return categories;
  }, [mediaType, categories, vodCategories, seriesCategories]);

  const realCategories = useMemo(
    () => activeRawCategories.filter(c => c.category_id !== 'all' && c.category_id !== 'recently_added'),
    [activeRawCategories]
  );

  // Sync mediaType & initial category when modal opens
  useEffect(() => {
    if (!isOpen) {
      abortFlagRef.current = true;
      return;
    }

    const startType: ScannerMediaType =
      initialMediaType === 'movies' || initialMediaType === 'series' ? initialMediaType : 'live';
    setMediaType(startType);
    setStreamFormat('all');
    setShowControls(true);

    const typeCats =
      (startType === 'movies' ? vodCategories : startType === 'series' ? seriesCategories : categories).filter(
        c => c.category_id !== 'all' && c.category_id !== 'recently_added'
      );

    const validInit =
      Boolean(initialCategoryId) &&
      initialCategoryId !== 'all' &&
      (initialCategoryId === 'recently_added' ||
        typeCats.some(c => String(c.category_id) === String(initialCategoryId)));

    if (validInit && initialCategoryId) {
      setScanScope('single_category');
      setSelectedCatId(String(initialCategoryId));
    } else {
      setScanScope('all_items');
      setSelectedCatId(typeCats[0]?.category_id ? String(typeCats[0].category_id) : '');
    }

    return () => {
      abortFlagRef.current = true;
    };
  }, [isOpen, initialMediaType, initialCategoryId, categories, vodCategories, seriesCategories]);

  // Keep selectedCatId valid when user switches mediaType inside modal
  const handleSwitchMediaType = (nextType: ScannerMediaType) => {
    if (isScanning) return;
    setMediaType(nextType);
    setStreamFormat('all');
    setResults([]);
    setScannedCount(0);
    setTotalTargetCount(0);
    setScanElapsedSec(0);
    setSelectedDomainFilter(null);
    setActiveTab('center');
    setStartAfterInput('0');
    setActiveStartOffset(0);
    setVisibleLimit(50);

    const nextCats = (nextType === 'movies' ? vodCategories : nextType === 'series' ? seriesCategories : categories).filter(
      c => c.category_id !== 'all' && c.category_id !== 'recently_added'
    );
    setSelectedCatId(nextCats[0]?.category_id ? String(nextCats[0].category_id) : '');
  };

  // Track elapsed scan time
  useEffect(() => {
    if (!isScanning || isPaused) return;
    const timer = setInterval(() => {
      setScanElapsedSec(prev => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isScanning, isPaused]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleLimit(50);
  }, [activeTab, selectedDomainFilter, resultSearch]);

  // Count per category for dropdown display
  const categoryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    const sourceList = mediaType === 'movies' ? movies : mediaType === 'series' ? seriesList : channels;
    sourceList.forEach(item => {
      const cid = String(item.category_id || '');
      map.set(cid, (map.get(cid) || 0) + 1);
    });
    return map;
  }, [mediaType, channels, movies, seriesList]);

  const targetStreamItems = useMemo(() => {
    if (mediaType === 'series') return [] as XtreamStream[];
    const list = mediaType === 'movies' ? movies : channels;
    if (scanScope === 'all_items') return list;
    if (selectedCatId === 'recently_added') {
      return [...list].sort((a, b) => Number(b.added || b.stream_id || 0) - Number(a.added || a.stream_id || 0)).slice(0, 200);
    }
    return list.filter(item => String(item.category_id) === String(selectedCatId));
  }, [mediaType, channels, movies, scanScope, selectedCatId]);

  const targetSeriesItems = useMemo(() => {
    if (mediaType !== 'series') return [] as XtreamSeries[];
    if (scanScope === 'all_items') return seriesList;
    if (selectedCatId === 'recently_added') {
      return [...seriesList]
        .sort((a, b) => Number(b.last_modified || b.series_id || 0) - Number(a.last_modified || a.series_id || 0))
        .slice(0, 200);
    }
    return seriesList.filter(s => String(s.category_id) === String(selectedCatId));
  }, [mediaType, seriesList, scanScope, selectedCatId]);

  const totalScopeItemCount = mediaType === 'series' ? targetSeriesItems.length : targetStreamItems.length;

  const checkpointStorageKey = useMemo(() => {
    const rawAccount = isM3UMode ? m3uUrl : `${auth?.url || ''}_${auth?.username || ''}`;
    const safeAccount = rawAccount.replace(/[^\w.-]/g, '_').slice(0, 64) || 'default';
    const scopePart = scanScope === 'single_category' ? `cat_${selectedCatId || 'none'}` : 'all';
    return `ns_center_scan_offset::${safeAccount}::${mediaType}::${scopePart}`;
  }, [isM3UMode, m3uUrl, auth?.url, auth?.username, mediaType, scanScope, selectedCatId]);

  useEffect(() => {
    if (!isOpen || isScanning) return;
    try {
      const raw = localStorage.getItem(checkpointStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        const idx = Number(parsed?.lastIndex || 0);
        if (idx > 0 && idx < totalScopeItemCount) {
          setSavedCheckpoint(idx);
          return;
        }
      }
    } catch {
      // ignore storage read error
    }
    setSavedCheckpoint(0);
  }, [isOpen, isScanning, checkpointStorageKey, totalScopeItemCount]);

  const saveScanCheckpoint = (absoluteIndex: number) => {
    try {
      if (absoluteIndex >= totalScopeItemCount) {
        localStorage.removeItem(checkpointStorageKey);
        setSavedCheckpoint(0);
      } else if (absoluteIndex > 0) {
        localStorage.setItem(
          checkpointStorageKey,
          JSON.stringify({ lastIndex: absoluteIndex, total: totalScopeItemCount, updatedAt: Date.now() })
        );
        setSavedCheckpoint(absoluteIndex);
      }
    } catch {
      // ignore storage write error
    }
  };

  const effectiveStartOffset = useMemo(() => {
    if (totalScopeItemCount <= 0) return 0;
    const parsed = parseInt(startAfterInput.replace(/[^\d]/g, '') || '0', 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(parsed, Math.max(0, totalScopeItemCount - 1));
  }, [startAfterInput, totalScopeItemCount]);

  const remainingScopeCount = Math.max(0, totalScopeItemCount - effectiveStartOffset);

  const getCategoryName = (catId: string): string => {
    if (catId === 'recently_added') return 'RECENTLY ADDED';
    const found = activeRawCategories.find(c => String(c.category_id) === String(catId));
    if (found) return found.category_name;
    return mediaType === 'movies' ? catId || 'MOVIES' : mediaType === 'series' ? catId || 'WEB_SERIES' : catId || 'LIVE_TV';
  };

  const buildStreamUrlVariants = (
    rawOrBaseUrl: string,
    nativeExtRaw: string | undefined,
    typeForProbe: ScannerMediaType
  ): { formatLabel: string; url: string }[] => {
    if (!rawOrBaseUrl) return [];

    // Strip any trailing video extension while preserving query string
    const qIndex = rawOrBaseUrl.indexOf('?');
    const pathPart = qIndex >= 0 ? rawOrBaseUrl.slice(0, qIndex) : rawOrBaseUrl;
    const queryPart = qIndex >= 0 ? rawOrBaseUrl.slice(qIndex) : '';
    const extMatch = pathPart.match(VIDEO_EXT_STRIP_REGEX);
    const detectedUrlExt = extMatch ? extMatch[1].toLowerCase() : '';
    const baseNoExt = pathPart.replace(VIDEO_EXT_STRIP_REGEX, '');

    const cleanNativeExt = (nativeExtRaw || detectedUrlExt || '').replace(/^\./, '').toLowerCase();

    const list: { formatLabel: string; url: string }[] = [];
    const seen = new Set<string>();
    const pushVariant = (label: string, ext: string) => {
      const fullUrl = ext ? `${baseNoExt}.${ext}${queryPart}` : `${baseNoExt}${queryPart}`;
      if (!seen.has(fullUrl)) {
        seen.add(fullUrl);
        list.push({ formatLabel: label, url: fullUrl });
      }
    };

    if (typeForProbe === 'live') {
      if (streamFormat === 'all') {
        pushVariant('NO_EXT', '');
        pushVariant('.M3U8', 'm3u8');
        pushVariant('.TS', 'ts');
      } else if (streamFormat === 'none') {
        pushVariant('NO_EXT', '');
      } else if (streamFormat === 'm3u8') {
        pushVariant('.M3U8', 'm3u8');
      } else if (streamFormat === 'ts') {
        pushVariant('.TS', 'ts');
      } else {
        pushVariant('NO_EXT', '');
        pushVariant('.M3U8', 'm3u8');
        pushVariant('.TS', 'ts');
      }
      return list;
    }

    // Movies & Web Series formats
    if (streamFormat === 'all') {
      pushVariant('NO_EXT', '');
      pushVariant('.MKV', 'mkv');
      pushVariant('.MP4', 'mp4');
      if (cleanNativeExt && cleanNativeExt !== 'mkv' && cleanNativeExt !== 'mp4') {
        pushVariant(`.${cleanNativeExt.toUpperCase()}`, cleanNativeExt);
      }
      return list;
    }

    if (streamFormat === 'all_video') {
      pushVariant('NO_EXT', '');
      if (cleanNativeExt) {
        pushVariant(`.${cleanNativeExt.toUpperCase()}`, cleanNativeExt);
      }
      for (const ext of ALL_VIDEO_EXTENSIONS) {
        pushVariant(`.${ext.toUpperCase()}`, ext);
      }
      return list;
    }

    if (streamFormat === 'native') {
      if (cleanNativeExt) {
        pushVariant(`.${cleanNativeExt.toUpperCase()}`, cleanNativeExt);
      } else {
        pushVariant('NO_EXT', '');
      }
      return list;
    }

    if (streamFormat === 'none') {
      pushVariant('NO_EXT', '');
      return list;
    }

    if (streamFormat === 'mkv') {
      pushVariant('.MKV', 'mkv');
      return list;
    }

    if (streamFormat === 'mp4') {
      pushVariant('.MP4', 'mp4');
      return list;
    }

    pushVariant('NO_EXT', '');
    return list;
  };

  const getEntryVariantsForStream = (
    item: XtreamStream,
    typeForProbe: 'live' | 'movies'
  ): { formatLabel: string; url: string }[] => {
    if (isM3UMode && item.direct_source) {
      return buildStreamUrlVariants(item.direct_source, item.container_extension, typeForProbe);
    }

    const typePath = typeForProbe === 'movies' ? 'movie' : 'live';
    let baseNoExt = '';
    if (xtream) {
      const sample = xtream.generateM3ULink(item.stream_id, item.container_extension || 'mp4', typePath);
      baseNoExt = sample.replace(VIDEO_EXT_STRIP_REGEX, '');
    } else if (auth?.url && auth?.username && auth?.password) {
      const cleanBase = auth.url.replace(/\/+$/, '');
      baseNoExt = `${cleanBase}/${typePath}/${auth.username}/${auth.password}/${item.stream_id}`;
    } else if (item.direct_source) {
      baseNoExt = item.direct_source.replace(VIDEO_EXT_STRIP_REGEX, '');
    }

    if (!baseNoExt) return [];
    return buildStreamUrlVariants(baseNoExt, item.container_extension, typeForProbe);
  };

  const getEntryVariantsForEpisode = (ep: XtreamEpisode & { raw_url?: string }): { formatLabel: string; url: string }[] => {
    if (isM3UMode && ep.raw_url) {
      return buildStreamUrlVariants(ep.raw_url, ep.container_extension, 'series');
    }

    let baseNoExt = '';
    if (xtream) {
      const sample = xtream.generateM3ULink(ep.id, ep.container_extension || 'mp4', 'series');
      baseNoExt = sample.replace(VIDEO_EXT_STRIP_REGEX, '');
    } else if (auth?.url && auth?.username && auth?.password) {
      const cleanBase = auth.url.replace(/\/+$/, '');
      baseNoExt = `${cleanBase}/series/${auth.username}/${auth.password}/${ep.id}`;
    }

    if (!baseNoExt) return [];
    return buildStreamUrlVariants(baseNoExt, ep.container_extension, 'series');
  };

  const pickBestVariant = (variants: VariantScanResult[]): VariantScanResult => {
    const withCreds = variants.find(v => v.analysis.status === 'center_shifted' && v.analysis.hasUserPassInCenter);
    if (withCreds) return withCreds;
    const anyCenter = variants.find(v => v.analysis.status === 'center_shifted');
    if (anyCenter) return anyCenter;
    const tokenOnly = variants.find(v => v.analysis.status === 'token_only');
    if (tokenOnly) return tokenOnly;
    const sameDomain = variants.find(v => v.analysis.status === 'same_domain');
    if (sameDomain) return sameDomain;
    return variants[0];
  };

  const inspectUrlsChunked = async (urls: string[]) => {
    const MAX_PER_REQUEST = 24;
    if (urls.length <= MAX_PER_REQUEST) {
      return inspectRedirectChainBatch(urls);
    }
    const allResults: Awaited<ReturnType<typeof inspectRedirectChainBatch>> = [];
    for (let i = 0; i < urls.length; i += MAX_PER_REQUEST) {
      if (abortFlagRef.current) break;
      const slice = urls.slice(i, i + MAX_PER_REQUEST);
      const res = await inspectRedirectChainBatch(slice);
      allResults.push(...res);
    }
    return allResults;
  };

  const startScan = async () => {
    if (totalScopeItemCount === 0 || remainingScopeCount === 0) return;

    const startOffset = effectiveStartOffset;
    const runTargetCount = remainingScopeCount;

    abortFlagRef.current = false;
    pauseFlagRef.current = false;
    setIsScanning(true);
    setIsPaused(false);
    setResults([]);
    setScannedCount(0);
    setScanElapsedSec(0);
    setActiveStartOffset(startOffset);
    setTotalTargetCount(runTargetCount);
    setSelectedDomainFilter(null);
    setShowAllDomains(false);
    setVisibleLimit(50);
    setActiveTab('center');

    const typeLabel = mediaType === 'movies' ? 'MOVIES' : mediaType === 'series' ? 'WEB_SERIES' : 'LIVE_TV';
    const offsetNote = startOffset > 0 ? ` | AFTER #${startOffset}` : '';
    const scopeLabel =
      scanScope === 'all_items'
        ? `ALL ${typeLabel} (${runTargetCount}/${totalScopeItemCount}${offsetNote})`
        : `CATEGORY [${getCategoryName(selectedCatId)}] (${runTargetCount}/${totalScopeItemCount}${offsetNote})`;
    addLog(`CENTER_SCAN_START [${typeLabel} | ${streamFormat.toUpperCase()} | ${scanSpeed.toUpperCase()}]: ${scopeLabel}`);

    const loginContext = {
      loginUrl: isM3UMode ? m3uUrl : auth?.url || '',
      username: auth?.username || '',
      password: auth?.password || ''
    };

    const approxVariantsPerItem =
      streamFormat === 'all_video'
        ? 12
        : streamFormat === 'all'
        ? 3
        : 1;

    const targetUrlsPerBatch = scanSpeed === 'turbo' ? 24 : scanSpeed === 'normal' ? 15 : 9;
    const computedBatchSize = Math.max(1, Math.floor(targetUrlsPerBatch / approxVariantsPerItem));
    const batchSize =
      mediaType === 'series' && seriesScanDepth === 'all_eps'
        ? Math.min(computedBatchSize, 3)
        : computedBatchSize;

    const parallelWorkers = scanSpeed === 'turbo' ? 3 : scanSpeed === 'normal' ? 2 : 1;

    if (mediaType === 'series') {
      const slicedSeries = targetSeriesItems.slice(startOffset);
      const seriesChunks: XtreamSeries[][] = [];
      for (let i = 0; i < slicedSeries.length; i += batchSize) {
        seriesChunks.push(slicedSeries.slice(i, i + batchSize));
      }

      let nextChunkIdx = 0;
      let processedSeries = 0;

      const runSeriesWorker = async () => {
        while (!abortFlagRef.current) {
          while (pauseFlagRef.current && !abortFlagRef.current) {
            await new Promise(r => setTimeout(r, 200));
          }
          if (abortFlagRef.current) break;

          const chunkIdx = nextChunkIdx++;
          if (chunkIdx >= seriesChunks.length) break;

          const batch = seriesChunks[chunkIdx];

          // Resolve episodes for each series in this batch
          const resolvedBatch = await Promise.all(
            batch.map(async (s): Promise<{ series: XtreamSeries; episodes: (XtreamEpisode & { raw_url?: string })[]; errMsg?: string }> => {
              try {
                let eps: (XtreamEpisode & { raw_url?: string })[] = [];
                if (isM3UMode && Array.isArray((s as any).localEpisodes)) {
                  eps = [...(s as any).localEpisodes];
                } else if (xtream) {
                  const info = await xtream.getSeriesInfo(s.series_id);
                  if (info && info.episodes) {
                    eps = (Object.values(info.episodes) as XtreamEpisode[][]).flat();
                  }
                }
                eps.sort((a, b) => (a.season - b.season) || (a.episode_num - b.episode_num));
                if (seriesScanDepth === 'first_ep' && eps.length > 0) {
                  eps = [eps[0]];
                }
                if (eps.length === 0) {
                  return { series: s, episodes: [], errMsg: 'No episodes returned by panel' };
                }
                return { series: s, episodes: eps };
              } catch (e: any) {
                return { series: s, episodes: [], errMsg: e?.message || 'Failed to load series episodes' };
              }
            })
          );

          if (abortFlagRef.current) break;

          // Build probe targets per episode
          const episodeTargets: { meta: ScannedTargetMeta; variants: { formatLabel: string; url: string }[] }[] = [];
          const errorReports: ScannedMediaReport[] = [];

          resolvedBatch.forEach(({ series, episodes, errMsg }) => {
            const catName = getCategoryName(series.category_id);
            if (episodes.length === 0) {
              const errAnalysis: CenterLinkAnalysis = {
                originalUrl: '',
                originalHost: '',
                hops: [],
                hopStatuses: [],
                centerLink: null,
                centerHost: null,
                centerUsername: null,
                centerPassword: null,
                credsChanged: false,
                finalUrl: '',
                finalHost: '',
                hasTokenFinal: false,
                hasUserPassInCenter: false,
                domainChanged: false,
                status: 'error',
                error: errMsg || 'No episodes'
              };
              errorReports.push({
                target: {
                  id: series.series_id,
                  name: series.name,
                  icon: series.cover || '',
                  categoryName: catName
                },
                winningFormat: 'ERR',
                analysis: errAnalysis,
                variants: []
              });
              return;
            }

            episodes.forEach(ep => {
              const sTag = ep.season < 10 ? `S0${ep.season}` : `S${ep.season}`;
              const eTag = ep.episode_num < 10 ? `E0${ep.episode_num}` : `E${ep.episode_num}`;
              const epLabel = `${series.name} [${sTag}${eTag}]`;
              const variants = getEntryVariantsForEpisode(ep);
              episodeTargets.push({
                meta: {
                  id: ep.id,
                  name: epLabel,
                  icon: ep.info?.movie_image || series.cover || '',
                  categoryName: catName
                },
                variants
              });
            });
          });

          const probeTasks: { targetIdx: number; formatLabel: string; url: string }[] = [];
          episodeTargets.forEach((et, targetIdx) => {
            et.variants.forEach(v => {
              probeTasks.push({ targetIdx, formatLabel: v.formatLabel, url: v.url });
            });
          });

          const batchReports: ScannedMediaReport[] = [...errorReports];

          if (probeTasks.length > 0) {
            try {
              const inspections = await inspectUrlsChunked(probeTasks.map(t => t.url));
              const perTargetVariants: VariantScanResult[][] = episodeTargets.map(() => []);

              probeTasks.forEach((task, flatIdx) => {
                const inspection = inspections[flatIdx] || {
                  originalUrl: task.url,
                  hops: [],
                  hopStatuses: [],
                  error: 'No response'
                };
                const analysis = analyzeCenterLink(inspection, loginContext);
                perTargetVariants[task.targetIdx].push({
                  formatLabel: task.formatLabel,
                  analysis
                });
              });

              episodeTargets.forEach((et, idx) => {
                const variants = perTargetVariants[idx];
                if (variants.length === 0) return;
                const winner = pickBestVariant(variants);
                batchReports.push({
                  target: et.meta,
                  winningFormat: winner.formatLabel,
                  analysis: winner.analysis,
                  variants
                });
              });
            } catch (err: any) {
              episodeTargets.forEach(et => {
                const firstUrl = et.variants[0]?.url || '';
                const fallbackAnalysis: CenterLinkAnalysis = {
                  originalUrl: firstUrl,
                  originalHost: '',
                  hops: [],
                  hopStatuses: [],
                  centerLink: null,
                  centerHost: null,
                  centerUsername: null,
                  centerPassword: null,
                  credsChanged: false,
                  finalUrl: firstUrl,
                  finalHost: '',
                  hasTokenFinal: false,
                  hasUserPassInCenter: false,
                  domainChanged: false,
                  status: 'error',
                  error: err?.message || 'Batch request failed'
                };
                batchReports.push({
                  target: et.meta,
                  winningFormat: et.variants[0]?.formatLabel || 'ERR',
                  analysis: fallbackAnalysis,
                  variants: et.variants.map(v => ({
                    formatLabel: v.formatLabel,
                    analysis: { ...fallbackAnalysis, originalUrl: v.url, finalUrl: v.url }
                  }))
                });
              });
            }
          }

          if (batchReports.length > 0) {
            setResults(prev => [...prev, ...batchReports]);
          }
          processedSeries += batch.length;
          setScannedCount(processedSeries);
          saveScanCheckpoint(startOffset + processedSeries);
        }
      };

      const workers = Array.from(
        { length: Math.min(parallelWorkers, seriesChunks.length) },
        () => runSeriesWorker()
      );
      await Promise.all(workers);

      setIsScanning(false);
      setIsPaused(false);
      if (abortFlagRef.current) {
        addLog(`CENTER_SCAN_STOPPED: ${processedSeries}/${slicedSeries.length} SERIES SCANNED (AT #${startOffset + processedSeries}).`);
      } else {
        saveScanCheckpoint(totalScopeItemCount);
        addLog(`CENTER_SCAN_COMPLETE: PROCESSED ${processedSeries} WEB SERIES.`);
      }
      return;
    }

    // LIVE TV or MOVIES flow
    const streamType: 'live' | 'movies' = mediaType === 'movies' ? 'movies' : 'live';
    const slicedStreams = targetStreamItems.slice(startOffset);
    const itemChunks: XtreamStream[][] = [];
    for (let i = 0; i < slicedStreams.length; i += batchSize) {
      itemChunks.push(slicedStreams.slice(i, i + batchSize));
    }

    let nextChunkIdx = 0;
    let processed = 0;

    const runStreamWorker = async () => {
      while (!abortFlagRef.current) {
        while (pauseFlagRef.current && !abortFlagRef.current) {
          await new Promise(r => setTimeout(r, 200));
        }
        if (abortFlagRef.current) break;

        const chunkIdx = nextChunkIdx++;
        if (chunkIdx >= itemChunks.length) break;

        const batch = itemChunks[chunkIdx];
        const probeTasks: { chIdx: number; formatLabel: string; url: string }[] = [];

        batch.forEach((item, chIdx) => {
          const variants = getEntryVariantsForStream(item, streamType);
          variants.forEach(v => {
            probeTasks.push({ chIdx, formatLabel: v.formatLabel, url: v.url });
          });
        });

        const batchUrls = probeTasks.map(t => t.url);

        try {
          const inspections = await inspectUrlsChunked(batchUrls);

          const perItemVariants: VariantScanResult[][] = batch.map(() => []);
          probeTasks.forEach((task, flatIdx) => {
            const inspection = inspections[flatIdx] || {
              originalUrl: task.url,
              hops: [],
              hopStatuses: [],
              error: 'No response'
            };
            const analysis = analyzeCenterLink(inspection, loginContext);
            perItemVariants[task.chIdx].push({
              formatLabel: task.formatLabel,
              analysis
            });
          });

          const batchReports: ScannedMediaReport[] = batch.map((item, chIdx) => {
            const variants = perItemVariants[chIdx];
            const winner = pickBestVariant(variants);
            return {
              target: {
                id: item.stream_id,
                name: item.name,
                icon: item.stream_icon || '',
                categoryName: getCategoryName(item.category_id)
              },
              winningFormat: winner.formatLabel,
              analysis: winner.analysis,
              variants
            };
          });

          setResults(prev => [...prev, ...batchReports]);
        } catch (err: any) {
          const errorReports: ScannedMediaReport[] = batch.map(item => {
            const variants = getEntryVariantsForStream(item, streamType);
            const firstUrl = variants[0]?.url || '';
            const fallbackAnalysis: CenterLinkAnalysis = {
              originalUrl: firstUrl,
              originalHost: '',
              hops: [],
              hopStatuses: [],
              centerLink: null,
              centerHost: null,
              centerUsername: null,
              centerPassword: null,
              credsChanged: false,
              finalUrl: firstUrl,
              finalHost: '',
              hasTokenFinal: false,
              hasUserPassInCenter: false,
              domainChanged: false,
              status: 'error',
              error: err?.message || 'Batch request failed'
            };
            return {
              target: {
                id: item.stream_id,
                name: item.name,
                icon: item.stream_icon || '',
                categoryName: getCategoryName(item.category_id)
              },
              winningFormat: variants[0]?.formatLabel || 'ERR',
              analysis: fallbackAnalysis,
              variants: variants.map(v => ({
                formatLabel: v.formatLabel,
                analysis: { ...fallbackAnalysis, originalUrl: v.url, finalUrl: v.url }
              }))
            };
          });
          setResults(prev => [...prev, ...errorReports]);
        }

        processed += batch.length;
        setScannedCount(processed);
        saveScanCheckpoint(startOffset + processed);
      }
    };

    const workers = Array.from(
      { length: Math.min(parallelWorkers, itemChunks.length) },
      () => runStreamWorker()
    );
    await Promise.all(workers);

    setIsScanning(false);
    setIsPaused(false);
    if (abortFlagRef.current) {
      addLog(`CENTER_SCAN_STOPPED: ${processed}/${slicedStreams.length} ${typeLabel} SCANNED (AT #${startOffset + processed}).`);
    } else {
      saveScanCheckpoint(totalScopeItemCount);
      addLog(`CENTER_SCAN_COMPLETE: PROCESSED ${processed} ${typeLabel}.`);
    }
  };

  const togglePause = () => {
    pauseFlagRef.current = !pauseFlagRef.current;
    setIsPaused(pauseFlagRef.current);
  };

  const stopScan = () => {
    abortFlagRef.current = true;
    pauseFlagRef.current = false;
    setIsPaused(false);
    setIsScanning(false);
  };

  // Counts & Categorized Lists
  const centerShiftedItems = useMemo(() => {
    return results.filter(r => {
      if (r.analysis.status !== 'center_shifted' || !r.analysis.centerLink) return false;
      if (requireCredsInCenter && !r.analysis.hasUserPassInCenter) return false;
      if (onlyChangedCreds && !r.analysis.credsChanged) return false;
      return true;
    });
  }, [results, requireCredsInCenter, onlyChangedCreds]);

  const allDomainShiftItems = useMemo(
    () => results.filter(r => r.analysis.status === 'center_shifted' || r.analysis.status === 'token_only'),
    [results]
  );

  const sameDomainItems = useMemo(
    () => results.filter(r => r.analysis.status === 'same_domain'),
    [results]
  );

  const errorItems = useMemo(
    () => results.filter(r => r.analysis.status === 'error'),
    [results]
  );

  const discoveredCenterDomains = useMemo(() => {
    const map = new Map<string, number>();
    centerShiftedItems.forEach(item => {
      const host = item.analysis.centerHost;
      if (host) map.set(host, (map.get(host) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [centerShiftedItems]);

  const filteredReports = useMemo(() => {
    let base: ScannedMediaReport[] = [];
    if (activeTab === 'center') base = centerShiftedItems;
    else if (activeTab === 'domain_shifts') base = allDomainShiftItems;
    else if (activeTab === 'same') base = sameDomainItems;
    else base = errorItems;

    if (selectedDomainFilter && activeTab === 'center') {
      base = base.filter(r => r.analysis.centerHost === selectedDomainFilter);
    }

    const q = resultSearch.trim().toLowerCase();
    if (!q) return base;

    return base.filter(r => {
      const idStr = String(r.target.id || '');
      return (
        r.target.name.toLowerCase().includes(q) ||
        idStr.includes(q) ||
        r.target.categoryName.toLowerCase().includes(q) ||
        (r.analysis.centerLink && r.analysis.centerLink.toLowerCase().includes(q)) ||
        (r.analysis.centerHost && r.analysis.centerHost.toLowerCase().includes(q)) ||
        (r.analysis.centerUsername && r.analysis.centerUsername.toLowerCase().includes(q)) ||
        (r.analysis.centerPassword && r.analysis.centerPassword.toLowerCase().includes(q)) ||
        r.analysis.originalUrl.toLowerCase().includes(q)
      );
    });
  }, [activeTab, centerShiftedItems, allDomainShiftItems, sameDomainItems, errorItems, selectedDomainFilter, resultSearch]);

  const handleCopySingle = (id: string, text: string) => {
    copyToClipboard(text);
    setCopiedId(id);
    addLog(`CENTER_LINK_COPIED: ${text}`);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleCopyAllCenterLinks = () => {
    const itemsToCopy = filteredReports.filter(r => r.analysis.centerLink);
    if (itemsToCopy.length === 0) return;
    const text = itemsToCopy.map(r => r.analysis.centerLink!).join('\n');
    copyToClipboard(text);
    setCopiedAll(true);
    addLog(`COPIED ${itemsToCopy.length} CENTER LINKS TO CLIPBOARD.`);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const handleExportCenterM3U = () => {
    const itemsToExport = centerShiftedItems.filter(
      r => !selectedDomainFilter || r.analysis.centerHost === selectedDomainFilter
    );
    if (itemsToExport.length === 0) return;

    let m3u = '#EXTM3U\r\n';
    itemsToExport.forEach(({ target, analysis }) => {
      const link = (analysis.centerLink || analysis.originalUrl).replace(/https:\/\//g, 'http://');
      const logo = target.icon || '';
      m3u += `#EXTINF:-1 tvg-id="${target.id}" tvg-name="${target.name}" tvg-logo="${logo}" group-title="${target.categoryName}",${target.name}\r\n${link}\r\n`;
    });

    const blob = new Blob([m3u], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const typeSlug = mediaType.toUpperCase();
    const scopeSlug = scanScope === 'all_items' ? `ALL_${typeSlug}` : getCategoryName(selectedCatId).replace(/[^\w]+/g, '_');
    a.download = `CENTER_LINKS_${typeSlug}_${scopeSlug}.m3u`;
    a.click();
    URL.revokeObjectURL(url);
    addLog(`EXPORTED ${itemsToExport.length} ${typeSlug} CENTER LINKS AS M3U.`);
  };

  const handleExportReportTxt = () => {
    const itemsToExport = filteredReports;
    if (itemsToExport.length === 0) return;

    const typeTitle = mediaType === 'movies' ? 'MOVIES' : mediaType === 'series' ? 'WEB SERIES' : 'LIVE TV';
    const lines: string[] = [
      `${typeTitle} CENTER-LINK REDIRECT SCAN REPORT`,
      `DATE: ${new Date().toLocaleString()}`,
      `SCOPE: ${scanScope === 'all_items' ? `ALL ${typeTitle}` : getCategoryName(selectedCatId)}`,
      `TOTAL SCANNED: ${scannedCount} | CENTER LINKS FOUND: ${centerShiftedItems.length}`,
      `====================================================================\n`
    ];

    itemsToExport.forEach(({ target, analysis }, idx) => {
      lines.push(
        `[${idx + 1}] ${target.name} (ID: ${target.id}) | CATEGORY: ${target.categoryName}`,
        `    STATUS        : ${analysis.status.toUpperCase()}`,
        `    ORIGINAL LINK : ${analysis.originalUrl}`,
        `    CENTER LINK   : ${analysis.centerLink || 'NONE (NO NON-TOKEN INTERMEDIATE SHIFT)'}`,
        `    CENTER DOMAIN : ${analysis.centerHost || 'N/A'}`,
        `    USER+PASS     : ${analysis.hasUserPassInCenter ? `YES (${analysis.centerUsername} / ${analysis.centerPassword})` : 'NO'}`,
        `    CREDS CHANGED : ${analysis.credsChanged ? 'YES (DIFFERENT FROM LOGIN ID)' : 'NO'}`,
        `    ALL HOPS      : ${analysis.hops.length ? analysis.hops.join(' -> ') : 'NONE'}`,
        ''
      );
    });

    const blob = new Blob([lines.join('\r\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CENTER_LINK_REPORT_${mediaType.toUpperCase()}_${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    addLog(`REPORT DOWNLOADED (${itemsToExport.length} ENTRIES).`);
  };

  const toggleHopExpand = (key: string) => {
    setExpandedHops(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  if (!isOpen) return null;

  const progressPct = totalTargetCount > 0 ? Math.round((scannedCount / totalTargetCount) * 100) : 0;
  const itemUnitLabel = mediaType === 'movies' ? 'MOVIES' : mediaType === 'series' ? 'SERIES' : 'CHANNELS';
  const shortUnitLabel = mediaType === 'movies' ? 'MOV' : mediaType === 'series' ? 'SER' : 'CH';
  const visibleReports = filteredReports.slice(0, visibleLimit);
  const hasMoreReports = filteredReports.length > visibleLimit;
  const visibleDomainLimit = 6;
  const displayedDomains = showAllDomains
    ? discoveredCenterDomains
    : discoveredCenterDomains.slice(0, visibleDomainLimit);

  return (
    <div className="fixed inset-0 z-[120] bg-black/95 backdrop-blur-xl flex items-center justify-center p-1.5 sm:p-4 overflow-hidden">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        className="w-full max-w-6xl h-[95vh] sm:h-[92vh] bg-[#050505] border border-[#00FF00]/50 rounded-xl shadow-[0_0_40px_rgba(0,255,0,0.2)] flex flex-col overflow-hidden"
      >
        {/* Top Modal Header (Compact on mobile so results have maximum room) */}
        <div className="px-3 py-2.5 sm:p-4 border-b border-[#00FF00]/30 bg-black/90 flex items-center justify-between gap-2 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#00FF00]/15 border border-[#00FF00]/50 flex items-center justify-center flex-shrink-0">
              <GitBranch className="w-4 h-4 sm:w-5 sm:h-5 text-[#00FF00]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-base font-black uppercase tracking-wider text-[#00FF00] truncate">
                CENTER-LINK REDIRECT SCANNER
              </h2>
              <p className="hidden sm:block text-[10px] font-mono text-white/60 truncate">
                LIVE TV, MOVIES (.MKV/.MP4/ALL VIDEO/NO EXT) &amp; WEB SERIES CENTER LINK &amp; USER/PASS DETECTOR
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            {/* Media Type Selector (Desktop inline; mobile shown cleanly inside scroll body too if needed, kept compact here) */}
            <div className="hidden md:flex border border-[#00FF00]/40 rounded overflow-hidden bg-black">
              <button
                type="button"
                disabled={isScanning}
                onClick={() => handleSwitchMediaType('live')}
                className={`px-2.5 py-1.5 text-[9px] font-mono font-black uppercase flex items-center gap-1 transition-all whitespace-nowrap ${
                  mediaType === 'live' ? 'bg-yellow-400 text-black' : 'text-white/70 hover:text-yellow-400'
                } disabled:opacity-50`}
              >
                <Radio className="w-3 h-3" />
                <span>LIVE ({channels.length})</span>
              </button>
              <button
                type="button"
                disabled={isScanning}
                onClick={() => handleSwitchMediaType('movies')}
                className={`px-2.5 py-1.5 text-[9px] font-mono font-black uppercase flex items-center gap-1 transition-all border-l border-[#00FF00]/20 whitespace-nowrap ${
                  mediaType === 'movies' ? 'bg-[#00FF00] text-black' : 'text-white/70 hover:text-[#00FF00]'
                } disabled:opacity-50`}
              >
                <Film className="w-3 h-3" />
                <span>MOVIES ({movies.length})</span>
              </button>
              <button
                type="button"
                disabled={isScanning}
                onClick={() => handleSwitchMediaType('series')}
                className={`px-2.5 py-1.5 text-[9px] font-mono font-black uppercase flex items-center gap-1 transition-all border-l border-[#00FF00]/20 whitespace-nowrap ${
                  mediaType === 'series' ? 'bg-cyan-400 text-black' : 'text-white/70 hover:text-cyan-400'
                } disabled:opacity-50`}
              >
                <Tv className="w-3 h-3" />
                <span>SERIES ({seriesList.length})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowControls(prev => !prev)}
              className={`min-h-[38px] px-2.5 py-1.5 border rounded text-[9px] font-mono font-black uppercase flex items-center gap-1 transition-all whitespace-nowrap ${
                showControls
                  ? 'border-[#00FF00]/50 bg-[#00FF00]/10 text-[#00FF00]'
                  : 'border-yellow-400/60 bg-yellow-400/15 text-yellow-300'
              }`}
              title={showControls ? 'Collapse Setup Controls for More Results Space' : 'Expand Setup Controls'}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{showControls ? 'HIDE SETUP' : 'SHOW SETUP'}</span>
              <span className="sm:hidden">{showControls ? 'HIDE' : 'SETUP'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                stopScan();
                onClose();
              }}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-[#00FF00]/30 hover:border-red-500 hover:bg-red-500/20 text-white/70 hover:text-red-400 rounded transition-all"
              title="Close Scanner"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Unified Scrollable Body on Mobile (< lg), Split Fixed Controls + Scrollable Results on Desktop (>= lg) */}
        <div className="flex-1 overflow-y-auto lg:overflow-hidden lg:flex lg:flex-col custom-scrollbar">
          {/* Compact Live Bar when Controls are Collapsed */}
          {!showControls && (
            <div className="px-3 py-2 sm:px-4 border-b border-[#00FF00]/20 bg-[#080808] flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
              <div className="flex items-center gap-2 text-[10px] font-mono flex-wrap">
                <span className="px-2 py-0.5 rounded bg-[#00FF00]/15 text-[#00FF00] font-black uppercase">
                  {mediaType.toUpperCase()}
                </span>
                {activeStartOffset > 0 && (
                  <span className="text-cyan-300 font-bold">AFTER #{activeStartOffset.toLocaleString()}</span>
                )}
                {totalTargetCount > 0 && (
                  <span className="text-[#00FF00] font-black tabular-nums">
                    {scannedCount.toLocaleString()} / {totalTargetCount.toLocaleString()} ({progressPct}%)
                    {activeStartOffset > 0 ? ` · AT #${(activeStartOffset + scannedCount).toLocaleString()}` : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!isScanning ? (
                  <button
                    type="button"
                    onClick={startScan}
                    disabled={remainingScopeCount === 0}
                    className="min-h-[36px] px-3 py-1 bg-[#00FF00] text-black font-black text-[10px] uppercase rounded flex items-center gap-1 disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>START</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={togglePause}
                      className="min-h-[36px] px-3 py-1 bg-yellow-400 text-black font-black text-[10px] uppercase rounded flex items-center gap-1"
                    >
                      {isPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
                      <span>{isPaused ? 'RESUME' : 'PAUSE'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={stopScan}
                      className="min-h-[36px] px-3 py-1 bg-red-600 text-white font-black text-[10px] uppercase rounded flex items-center gap-1"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>STOP</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Control Panel: Scope, Start-After Offset & Format */}
          {showControls && (
            <div className="p-3 sm:p-4 border-b border-[#00FF00]/20 bg-[#080808] space-y-3 flex-shrink-0">
              {/* Mobile Media Type Selector */}
              <div className="grid grid-cols-3 md:hidden border border-[#00FF00]/40 rounded overflow-hidden bg-black">
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => handleSwitchMediaType('live')}
                  className={`min-h-[40px] px-2 py-1.5 text-[9.5px] font-mono font-black uppercase flex items-center justify-center gap-1 transition-all ${
                    mediaType === 'live' ? 'bg-yellow-400 text-black' : 'text-white/70'
                  } disabled:opacity-50`}
                >
                  <Radio className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">LIVE ({channels.length})</span>
                </button>
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => handleSwitchMediaType('movies')}
                  className={`min-h-[40px] px-2 py-1.5 text-[9.5px] font-mono font-black uppercase flex items-center justify-center gap-1 border-l border-[#00FF00]/20 transition-all ${
                    mediaType === 'movies' ? 'bg-[#00FF00] text-black' : 'text-white/70'
                  } disabled:opacity-50`}
                >
                  <Film className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">MOV ({movies.length})</span>
                </button>
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => handleSwitchMediaType('series')}
                  className={`min-h-[40px] px-2 py-1.5 text-[9.5px] font-mono font-black uppercase flex items-center justify-center gap-1 border-l border-[#00FF00]/20 transition-all ${
                    mediaType === 'series' ? 'bg-cyan-400 text-black' : 'text-white/70'
                  } disabled:opacity-50`}
                >
                  <Tv className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">SER ({seriesList.length})</span>
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                {/* Mode Switcher */}
                <div className="lg:col-span-3 space-y-1.5">
                  <label className="text-[9px] font-mono uppercase font-black text-[#00FF00]/80 tracking-widest block">
                    1. SELECT SCAN MODE
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => setScanScope('single_category')}
                      className={`min-h-[42px] py-2 px-2.5 border rounded text-[10px] font-mono font-black uppercase flex items-center justify-center gap-1.5 transition-all ${
                        scanScope === 'single_category'
                          ? 'bg-[#00FF00] text-black border-[#00FF00] shadow-[0_0_12px_rgba(0,255,0,0.3)]'
                          : 'bg-black/60 border-[#00FF00]/30 text-white/70 hover:border-[#00FF00]'
                      } disabled:opacity-50`}
                    >
                      <Layers className="w-3.5 h-3.5 flex-shrink-0" />
                      <span className="truncate">SINGLE CAT</span>
                    </button>
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => setScanScope('all_items')}
                      className={`min-h-[42px] py-2 px-2.5 border rounded text-[10px] font-mono font-black uppercase flex items-center justify-center gap-1.5 transition-all ${
                        scanScope === 'all_items'
                          ? 'bg-yellow-400 text-black border-yellow-400 shadow-[0_0_12px_rgba(250,204,21,0.3)]'
                          : 'bg-black/60 border-yellow-400/30 text-white/70 hover:border-yellow-400'
                      } disabled:opacity-50`}
                    >
                      {mediaType === 'movies' ? (
                        <Film className="w-3.5 h-3.5 flex-shrink-0" />
                      ) : mediaType === 'series' ? (
                        <Tv className="w-3.5 h-3.5 flex-shrink-0" />
                      ) : (
                        <Radio className="w-3.5 h-3.5 flex-shrink-0" />
                      )}
                      <span className="truncate">ALL ({mediaType === 'movies' ? movies.length : mediaType === 'series' ? seriesList.length : channels.length})</span>
                    </button>
                  </div>
                </div>

                {/* Category Selector or Scope Summary */}
                <div className="lg:col-span-3 space-y-1.5">
                  <label className="text-[9px] font-mono uppercase font-black text-[#00FF00]/80 tracking-widest block">
                    {scanScope === 'single_category' ? `2. CHOOSE ${mediaType.toUpperCase()} CATEGORY` : '2. TARGET SCOPE'}
                  </label>
                  {scanScope === 'single_category' ? (
                    <select
                      disabled={isScanning}
                      value={selectedCatId}
                      onChange={e => setSelectedCatId(e.target.value)}
                      className="w-full min-h-[42px] bg-black border border-[#00FF00]/40 rounded px-3 py-2 text-[10px] font-mono font-bold text-[#00FF00] outline-none focus:border-[#00FF00] disabled:opacity-50"
                    >
                      <option value="recently_added" className="bg-black text-yellow-400">
                        RECENTLY ADDED (TOP 200)
                      </option>
                      {realCategories.map(cat => {
                        const cnt = categoryCountMap.get(String(cat.category_id)) || 0;
                        return (
                          <option key={cat.category_id} value={cat.category_id} className="bg-black text-[#00FF00]">
                            {cat.category_name} — [ID: {cat.category_id}] ({cnt} {shortUnitLabel})
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <div className="w-full min-h-[42px] bg-yellow-400/10 border border-yellow-400/40 rounded px-3 py-2 text-[10px] font-mono font-black text-yellow-400 uppercase flex items-center justify-between gap-2">
                      <span className="truncate">FULL {itemUnitLabel}</span>
                      <span className="whitespace-nowrap tabular-nums">{totalScopeItemCount.toLocaleString()} {shortUnitLabel}</span>
                    </div>
                  )}
                </div>

                {/* NEW: Start After # / Resume Checkpoint */}
                <div className="lg:col-span-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="scan-start-after-input"
                      className="text-[9px] font-mono uppercase font-black text-cyan-300 tracking-widest flex items-center gap-1"
                    >
                      <FastForward className="w-3 h-3" />
                      <span>3. START AFTER # (SKIP)</span>
                    </label>
                    {savedCheckpoint > 0 && savedCheckpoint < totalScopeItemCount && !isScanning && (
                      <button
                        type="button"
                        onClick={() => setStartAfterInput(String(savedCheckpoint))}
                        className="px-2 py-0.5 bg-cyan-500/20 hover:bg-cyan-400 hover:text-black border border-cyan-400/60 text-cyan-300 rounded text-[8.5px] font-mono font-black uppercase transition-all whitespace-nowrap"
                        title={`Resume from last scanned position #${savedCheckpoint}`}
                      >
                        RESUME #{savedCheckpoint.toLocaleString()}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="scan-start-after-input"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={Math.max(0, totalScopeItemCount - 1)}
                      disabled={isScanning}
                      value={startAfterInput}
                      onChange={e => setStartAfterInput(e.target.value)}
                      placeholder="e.g. 18000"
                      className="w-full min-h-[42px] bg-black border border-cyan-400/50 focus:border-cyan-300 rounded px-3 py-2 text-xs font-mono font-bold text-cyan-300 outline-none tabular-nums disabled:opacity-50"
                    />
                    {effectiveStartOffset > 0 && !isScanning && (
                      <button
                        type="button"
                        onClick={() => setStartAfterInput('0')}
                        className="min-h-[42px] min-w-[42px] px-2.5 bg-black border border-white/25 hover:border-white text-white/70 hover:text-white rounded flex items-center justify-center transition-all"
                        title="Reset to 0 (Start from #1)"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Start / Pause / Stop CTA */}
                <div className="lg:col-span-3 flex items-end gap-2">
                  {!isScanning ? (
                    <button
                      type="button"
                      onClick={startScan}
                      disabled={remainingScopeCount === 0}
                      className="w-full min-h-[44px] py-2.5 px-3 bg-[#00FF00] text-black font-black text-[11px] uppercase tracking-wider rounded hover:bg-[#00FF00]/85 transition-all shadow-[0_0_15px_rgba(0,255,0,0.4)] flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                    >
                      <Play className="w-4 h-4 fill-current flex-shrink-0" />
                      <span className="truncate">
                        {effectiveStartOffset > 0
                          ? `AFTER #${effectiveStartOffset.toLocaleString()} (${remainingScopeCount.toLocaleString()})`
                          : `START SCAN (${totalScopeItemCount.toLocaleString()})`}
                      </span>
                    </button>
                  ) : (
                    <div className="w-full flex items-center gap-2">
                      <button
                        type="button"
                        onClick={togglePause}
                        className="flex-1 min-h-[44px] py-2.5 px-3 bg-yellow-400 text-black font-black text-[11px] uppercase rounded flex items-center justify-center gap-1.5"
                      >
                        {isPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
                        <span>{isPaused ? 'RESUME' : 'PAUSE'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={stopScan}
                        className="min-h-[44px] py-2.5 px-3.5 bg-red-600 text-white font-black text-[11px] uppercase rounded flex items-center justify-center gap-1"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>STOP</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Range Summary + Check Formats Row */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[8.5px] font-mono uppercase text-white/50 font-bold">FORMATS:</span>
                  {mediaType === 'live' ? (
                    <div className="flex flex-wrap border border-[#00FF00]/30 rounded overflow-hidden">
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('all')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap ${
                          streamFormat === 'all' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                        title="Scan No-Ext, .m3u8, and .ts all in one scan"
                      >
                        ALL 3
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('none')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'none' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                        title="Check links without extension"
                      >
                        NO EXT
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('m3u8')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'm3u8' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                      >
                        .M3U8
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('ts')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'ts' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                      >
                        .TS
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap border border-[#00FF00]/30 rounded overflow-hidden">
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('all')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap ${
                          streamFormat === 'all' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                        title="Scan No-Ext, .mkv, .mp4, plus item's own native video extension"
                      >
                        ALL
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('all_video')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'all_video' ? 'bg-cyan-400 text-black' : 'bg-black text-white/60 hover:text-cyan-300'
                        }`}
                        title="Probe ALL video extensions (.mkv, .mp4, .avi, .mov, .m4v, .webm, .flv, .mpg, .wmv, .ts, .m3u8, and no-ext)"
                      >
                        ALL VIDEO
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('none')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'none' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                        title="No extension"
                      >
                        NO EXT
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('mkv')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'mkv' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                      >
                        .MKV
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('mp4')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'mp4' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                      >
                        .MP4
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setStreamFormat('native')}
                        className={`min-h-[34px] px-2.5 py-1 text-[9px] font-mono font-black whitespace-nowrap border-l border-[#00FF00]/20 ${
                          streamFormat === 'native' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                        title="Use each item's exact native extension (e.g. .mkv/.mp4/.avi/no-ext)"
                      >
                        NATIVE
                      </button>
                    </div>
                  )}
                </div>

                {totalScopeItemCount > 0 && (
                  <div className="text-[9.5px] font-mono text-cyan-300/90 tabular-nums">
                    {effectiveStartOffset > 0 ? (
                      <span>
                        RANGE: <strong className="text-white">#{(effectiveStartOffset + 1).toLocaleString()}</strong> →{' '}
                        <strong className="text-white">#{totalScopeItemCount.toLocaleString()}</strong>{' '}
                        ({remainingScopeCount.toLocaleString()} {shortUnitLabel} TO SCAN, SKIPPING FIRST {effectiveStartOffset.toLocaleString()})
                      </span>
                    ) : (
                      <span className="text-white/50">
                        RANGE: #1 → #{totalScopeItemCount.toLocaleString()} ({totalScopeItemCount.toLocaleString()} {shortUnitLabel})
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Options, Speed Mode, Series Depth & Progress Bar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-mono font-bold text-white/60 uppercase">SPEED:</span>
                    <div className="flex border border-yellow-400/40 rounded overflow-hidden">
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setScanSpeed('turbo')}
                        className={`px-2.5 py-1 text-[9px] font-mono font-black ${
                          scanSpeed === 'turbo' ? 'bg-yellow-400 text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                        title="Fastest parallel scan (3 workers)"
                      >
                        TURBO
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setScanSpeed('normal')}
                        className={`px-2.5 py-1 text-[9px] font-mono font-black border-l border-yellow-400/20 ${
                          scanSpeed === 'normal' ? 'bg-yellow-400 text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                      >
                        NORMAL
                      </button>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => setScanSpeed('safe')}
                        className={`px-2.5 py-1 text-[9px] font-mono font-black border-l border-yellow-400/20 ${
                          scanSpeed === 'safe' ? 'bg-yellow-400 text-black' : 'bg-black text-white/60 hover:text-white'
                        }`}
                        title="Gentle rate for strict servers"
                      >
                        SAFE
                      </button>
                    </div>
                  </div>

                  {mediaType === 'series' && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-mono font-bold text-cyan-300 uppercase">EPISODES:</span>
                      <div className="flex border border-cyan-400/40 rounded overflow-hidden">
                        <button
                          type="button"
                          disabled={isScanning}
                          onClick={() => setSeriesScanDepth('first_ep')}
                          className={`px-2.5 py-1 text-[9px] font-mono font-black ${
                            seriesScanDepth === 'first_ep' ? 'bg-cyan-400 text-black' : 'bg-black text-white/60 hover:text-white'
                          }`}
                          title="Scan 1st episode of each series (Fast)"
                        >
                          1ST EP (FAST)
                        </button>
                        <button
                          type="button"
                          disabled={isScanning}
                          onClick={() => setSeriesScanDepth('all_eps')}
                          className={`px-2.5 py-1 text-[9px] font-mono font-black border-l border-cyan-400/20 ${
                            seriesScanDepth === 'all_eps' ? 'bg-cyan-400 text-black' : 'bg-black text-white/60 hover:text-white'
                          }`}
                          title="Resolve and scan every episode of every series"
                        >
                          ALL EPISODES
                        </button>
                      </div>
                    </div>
                  )}

                  <label className="flex items-center gap-2 cursor-pointer select-none text-[10px] font-mono text-white/80">
                    <input
                      type="checkbox"
                      checked={requireCredsInCenter}
                      onChange={e => setRequireCredsInCenter(e.target.checked)}
                      className="accent-[#00FF00] w-4 h-4"
                    />
                    <span>REQUIRE USER+PASS IN CENTER LINK</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer select-none text-[10px] font-mono text-cyan-300">
                    <input
                      type="checkbox"
                      checked={onlyChangedCreds}
                      onChange={e => setOnlyChangedCreds(e.target.checked)}
                      className="accent-cyan-400 w-4 h-4"
                    />
                    <span>ONLY CHANGED USER/PASS</span>
                  </label>
                </div>

                {totalTargetCount > 0 && (
                  <div className="flex flex-wrap items-center gap-2.5 text-[10px] font-mono tabular-nums">
                    <span className="text-yellow-400 font-bold">
                      {scanElapsedSec}s
                      {scanElapsedSec > 0 && scannedCount > 0
                        ? ` (${(scannedCount / scanElapsedSec).toFixed(1)} ${shortUnitLabel}/s)`
                        : ''}
                    </span>
                    <span className="text-[#00FF00] font-black">
                      SCANNED: {scannedCount.toLocaleString()} / {totalTargetCount.toLocaleString()} ({progressPct}%)
                      {activeStartOffset > 0 ? ` · AT #${(activeStartOffset + scannedCount).toLocaleString()}` : ''}
                    </span>
                    <div className="w-28 sm:w-36 h-2 bg-black border border-[#00FF00]/40 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#00FF00] transition-all duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Report Tabs & Export Bar */}
          <div className="px-3 py-2.5 sm:px-4 sm:py-3 border-b border-[#00FF00]/20 bg-black/60 flex flex-col md:flex-row md:items-center justify-between gap-2.5 flex-shrink-0">
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('center');
                  setSelectedDomainFilter(null);
                }}
                className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all text-center whitespace-nowrap ${
                  activeTab === 'center'
                    ? 'bg-[#00FF00] text-black border-[#00FF00]'
                    : 'bg-black/50 text-[#00FF00]/80 border-[#00FF00]/30 hover:border-[#00FF00]'
                }`}
              >
                CENTER LINKS ({centerShiftedItems.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('domain_shifts');
                  setSelectedDomainFilter(null);
                }}
                className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all text-center whitespace-nowrap ${
                  activeTab === 'domain_shifts'
                    ? 'bg-yellow-400 text-black border-yellow-400'
                    : 'bg-black/50 text-yellow-400/80 border-yellow-400/30 hover:border-yellow-400'
                }`}
              >
                ALL SHIFTS ({allDomainShiftItems.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('same');
                  setSelectedDomainFilter(null);
                }}
                className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all text-center whitespace-nowrap ${
                  activeTab === 'same'
                    ? 'bg-white text-black border-white'
                    : 'bg-black/50 text-white/60 border-white/20 hover:border-white/50'
                }`}
              >
                SAME DOMAIN ({sameDomainItems.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('errors');
                  setSelectedDomainFilter(null);
                }}
                className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all text-center whitespace-nowrap ${
                  activeTab === 'errors'
                    ? 'bg-red-500 text-white border-red-500'
                    : 'bg-black/50 text-red-400/80 border-red-500/30 hover:border-red-500'
                }`}
              >
                ERRORS ({errorItems.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex items-center bg-black border border-[#00FF00]/30 rounded px-2.5 min-h-[38px] flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-[#00FF00]/50 mr-1.5 flex-shrink-0" />
                <input
                  value={resultSearch}
                  onChange={e => setResultSearch(e.target.value)}
                  placeholder="FILTER TITLE / DOMAIN..."
                  className="bg-transparent outline-none text-[10px] font-mono text-white w-full sm:w-44 uppercase"
                />
              </div>

              {centerShiftedItems.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyAllCenterLinks}
                    className="min-h-[38px] px-2.5 py-1.5 border border-[#00FF00]/50 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black text-[#00FF00] text-[9px] font-mono font-black uppercase rounded flex items-center gap-1 transition-all whitespace-nowrap"
                  >
                    {copiedAll ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedAll ? 'COPIED!' : 'COPY LINKS'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCenterM3U}
                    className="min-h-[38px] px-2.5 py-1.5 border border-blue-400/50 bg-blue-500/10 hover:bg-blue-500 hover:text-white text-blue-400 text-[9px] font-mono font-black uppercase rounded flex items-center gap-1 transition-all whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    <span>EXPORT M3U</span>
                  </button>
                </>
              )}

              {filteredReports.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportReportTxt}
                  className="min-h-[38px] px-2.5 py-1.5 border border-white/30 bg-white/5 hover:bg-white/20 text-white text-[9px] font-mono font-black uppercase rounded flex items-center gap-1 transition-all whitespace-nowrap"
                >
                  <FileText className="w-3 h-3" />
                  <span>REPORT (.TXT)</span>
                </button>
              )}
            </div>
          </div>

          {/* Mobile-Friendly Discovered Center Domains Filter (Dropdown + Clean Wrapped Grid, no horizontal scroll trap) */}
          {activeTab === 'center' && discoveredCenterDomains.length > 0 && (
            <div className="px-3 py-2.5 sm:px-4 border-b border-[#00FF00]/15 bg-[#00FF00]/5 space-y-2 flex-shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                  <span className="text-[9px] font-mono font-black text-[#00FF00] uppercase whitespace-nowrap flex items-center gap-1">
                    <Globe className="w-3.5 h-3.5" />
                    SHIFTED DOMAINS ({discoveredCenterDomains.length}):
                  </span>
                  <select
                    value={selectedDomainFilter || ''}
                    onChange={e => setSelectedDomainFilter(e.target.value || null)}
                    className="flex-1 max-w-xs min-h-[38px] bg-black border border-[#00FF00]/40 rounded px-2.5 py-1 text-[10px] font-mono font-bold text-[#00FF00] outline-none focus:border-[#00FF00]"
                    aria-label="Filter by shifted domain"
                  >
                    <option value="" className="bg-black text-white">
                      ALL DOMAINS ({centerShiftedItems.length})
                    </option>
                    {discoveredCenterDomains.map(([domain, count]) => (
                      <option key={domain} value={domain} className="bg-black text-[#00FF00]">
                        {domain} ({count})
                      </option>
                    ))}
                  </select>
                </div>

                {discoveredCenterDomains.length > visibleDomainLimit && (
                  <button
                    type="button"
                    onClick={() => setShowAllDomains(prev => !prev)}
                    className="min-h-[34px] px-2.5 py-1 border border-[#00FF00]/40 bg-black rounded text-[9px] font-mono font-black text-[#00FF00] hover:bg-[#00FF00]/15 uppercase whitespace-nowrap"
                  >
                    {showAllDomains
                      ? 'SHOW TOP 6'
                      : `SHOW ALL ${discoveredCenterDomains.length} DOMAINS`}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedDomainFilter(null)}
                  className={`min-h-[34px] px-2.5 py-1 rounded text-[9.5px] font-mono font-bold border text-left sm:text-center truncate transition-all ${
                    !selectedDomainFilter
                      ? 'bg-[#00FF00] text-black border-[#00FF00]'
                      : 'bg-black text-white/75 border-white/20 hover:border-white/50'
                  }`}
                >
                  ALL ({centerShiftedItems.length})
                </button>
                {displayedDomains.map(([domain, count]) => (
                  <button
                    type="button"
                    key={domain}
                    onClick={() => setSelectedDomainFilter(domain === selectedDomainFilter ? null : domain)}
                    className={`min-h-[34px] px-2.5 py-1 rounded text-[9.5px] font-mono font-bold border text-left sm:text-center truncate transition-all tabular-nums ${
                      selectedDomainFilter === domain
                        ? 'bg-[#00FF00] text-black border-[#00FF00]'
                        : 'bg-black text-[#00FF00] border-[#00FF00]/40 hover:border-[#00FF00]'
                    }`}
                    title={`${domain} (${count})`}
                  >
                    {domain} ({count})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Results Feed */}
          <div className="lg:flex-1 lg:overflow-y-auto p-3 sm:p-4 space-y-3 custom-scrollbar">
            {results.length === 0 && !isScanning ? (
              <div className="min-h-[220px] h-full flex flex-col items-center justify-center text-center p-4 sm:p-6 space-y-3 opacity-70">
                <GitBranch className="w-10 h-10 sm:w-12 sm:h-12 text-[#00FF00]" />
                <h3 className="text-sm font-black uppercase text-[#00FF00]">
                  READY TO SCAN {itemUnitLabel} REDIRECTS
                </h3>
                <p className="text-[11px] font-mono text-white/70 max-w-lg leading-relaxed">
                  Select <span className="text-[#00FF00] font-bold">LIVE</span>, <span className="text-[#00FF00] font-bold">MOVIES</span>, or <span className="text-cyan-400 font-bold">SERIES</span> above, pick a category or full catalog, optionally set <span className="text-cyan-300 font-bold">START AFTER #</span> (e.g. 18000), and press START SCAN.
                </p>
              </div>
            ) : filteredReports.length === 0 ? (
              <div className="h-44 flex flex-col items-center justify-center text-center opacity-60 space-y-2">
                <AlertTriangle className="w-8 h-8 text-yellow-400" />
                <p className="text-xs font-mono uppercase">
                  {isScanning
                    ? `SCANNING ${itemUnitLabel} IN PROGRESS... WAITING FOR MATCHES...`
                    : `NO ${itemUnitLabel} MATCH THIS FILTER YET.`}
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-[10px] font-mono text-white/55 px-0.5">
                  <span className="tabular-nums">
                    SHOWING {visibleReports.length.toLocaleString()} OF {filteredReports.length.toLocaleString()} RESULTS
                  </span>
                  {showControls && (
                    <button
                      type="button"
                      onClick={() => setShowControls(false)}
                      className="lg:hidden text-[#00FF00] font-bold uppercase underline"
                    >
                      FULLSCREEN RESULTS
                    </button>
                  )}
                </div>

                {visibleReports.map(({ target, winningFormat, analysis, variants }) => {
                  const cardKey = `${mediaType}_${target.id}_${analysis.originalUrl}`;
                  const isExpanded = expandedHops.has(cardKey);
                  const targetUrlToCopy = analysis.centerLink || analysis.finalUrl || analysis.originalUrl;
                  const shiftedVariants = variants.filter(v => v.analysis.status === 'center_shifted' && v.analysis.centerLink);

                  return (
                    <div
                      key={cardKey}
                      className={`p-3 sm:p-3.5 rounded-lg border transition-all ${
                        analysis.status === 'center_shifted'
                          ? 'bg-[#00FF00]/5 border-[#00FF00]/50'
                          : analysis.status === 'token_only'
                          ? 'bg-yellow-400/5 border-yellow-400/40'
                          : analysis.status === 'error'
                          ? 'bg-red-500/5 border-red-500/30'
                          : 'bg-black/50 border-white/10'
                      }`}
                    >
                      {/* Item Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 bg-black border border-[#00FF00]/50 rounded text-[9px] font-mono font-black text-[#00FF00] flex items-center gap-1">
                            <Hash className="w-2.5 h-2.5" />
                            {target.id}
                          </span>
                          <h4 className="text-xs sm:text-sm font-black uppercase text-white tracking-wide break-words">
                            {target.name}
                          </h4>
                          <span className="px-2 py-0.5 bg-white/10 rounded text-[8px] font-mono text-white/70 uppercase">
                            {target.categoryName}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {shiftedVariants.length > 0 ? (
                            shiftedVariants.map(sv => (
                              <span
                                key={`${cardKey}_hit_${sv.formatLabel}`}
                                className="px-1.5 py-0.5 bg-[#00FF00]/20 border border-[#00FF00]/60 text-[#00FF00] rounded text-[8px] font-mono font-black uppercase"
                              >
                                VIA {sv.formatLabel}
                              </span>
                            ))
                          ) : (
                            <span className="px-1.5 py-0.5 bg-white/10 text-white/60 rounded text-[8px] font-mono font-bold uppercase">
                              {winningFormat}
                            </span>
                          )}
                          {analysis.centerHost && (
                            <span className="px-2 py-0.5 bg-[#00FF00] text-black rounded text-[9px] font-mono font-black uppercase break-all">
                              NEW DOMAIN: {analysis.centerHost}
                            </span>
                          )}
                          {analysis.hasUserPassInCenter && (
                            <span
                              className={`px-2 py-0.5 rounded text-[8.5px] font-mono font-black uppercase flex items-center gap-1 border ${
                                analysis.credsChanged
                                  ? 'bg-cyan-500/25 border-cyan-400 text-cyan-300'
                                  : 'bg-blue-500/20 border-blue-400/50 text-blue-300'
                              }`}
                            >
                              <ShieldCheck className="w-2.5 h-2.5" />
                              {analysis.credsChanged ? 'NEW USER+PASS FOUND!' : 'USER+PASS FOUND'}
                            </span>
                          )}
                          {analysis.status === 'token_only' && (
                            <span className="px-2 py-0.5 bg-yellow-400/20 border border-yellow-400/50 text-yellow-300 rounded text-[8.5px] font-mono font-black uppercase">
                              DIRECT TO TOKEN / PLAY ({analysis.finalHost})
                            </span>
                          )}
                          {analysis.status === 'same_domain' && (
                            <span className="px-2 py-0.5 bg-white/10 text-white/60 rounded text-[8.5px] font-mono uppercase">
                              NO DOMAIN CHANGE
                            </span>
                          )}
                          {analysis.status === 'error' && (
                            <span className="px-2 py-0.5 bg-red-500/20 text-red-400 rounded text-[8.5px] font-mono uppercase">
                              {analysis.error || 'TIMEOUT / ERROR'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Original Link */}
                      {analysis.originalUrl && (
                        <div className="text-[9.5px] font-mono text-white/50 break-all mb-2">
                          <span className="text-white/40 font-bold mr-1.5">ORIGINAL ({winningFormat}):</span>
                          {analysis.originalUrl}
                        </div>
                      )}

                      {/* Center Link Highlight Box */}
                      {analysis.centerLink && (
                        <div className="bg-black/90 border border-[#00FF00]/60 rounded p-2.5 space-y-2 mb-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-[8.5px] font-mono font-black text-[#00FF00] uppercase block mb-0.5">
                                EXTRACTED CENTER LINK (NON-TOKEN):
                              </span>
                              <div className="text-[10.5px] font-mono font-bold text-white break-all select-all">
                                {analysis.centerLink}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopySingle(cardKey, targetUrlToCopy)}
                              className="w-full sm:w-auto min-h-[38px] px-3 py-1.5 bg-[#00FF00] text-black font-black text-[9.5px] font-mono uppercase rounded hover:bg-[#00FF00]/80 flex items-center justify-center gap-1 flex-shrink-0"
                            >
                              {copiedId === cardKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              <span>{copiedId === cardKey ? 'COPIED!' : 'COPY CENTER LINK'}</span>
                            </button>
                          </div>

                          {analysis.hasUserPassInCenter && analysis.centerUsername && analysis.centerPassword && (
                            <div className="pt-2 border-t border-[#00FF00]/20 flex flex-wrap items-center gap-2 text-[9px] font-mono">
                              <span className="text-white/60 uppercase font-bold">
                                CENTER CREDENTIALS {analysis.credsChanged ? '(CHANGED)' : '(MATCHING)'}:
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopySingle(`${cardKey}_u`, analysis.centerUsername!)}
                                className="min-h-[32px] px-2 py-1 bg-white/5 hover:bg-[#00FF00]/20 border border-[#00FF00]/40 rounded text-[#00FF00] flex items-center gap-1"
                                title="Copy Center Username"
                              >
                                <span>USER: <strong className="text-white">{analysis.centerUsername}</strong></span>
                                {copiedId === `${cardKey}_u` ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5 opacity-60" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopySingle(`${cardKey}_p`, analysis.centerPassword!)}
                                className="min-h-[32px] px-2 py-1 bg-white/5 hover:bg-[#00FF00]/20 border border-[#00FF00]/40 rounded text-[#00FF00] flex items-center gap-1"
                                title="Copy Center Password"
                              >
                                <span>PASS: <strong className="text-white">{analysis.centerPassword}</strong></span>
                                {copiedId === `${cardKey}_p` ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5 opacity-60" />}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Format Variants & Hop Trace Expander */}
                      {(variants.length > 1 || analysis.hops.length > 0) && (
                        <div>
                          <button
                            type="button"
                            onClick={() => toggleHopExpand(cardKey)}
                            className="min-h-[32px] text-[9.5px] font-mono text-[#00FF00]/75 hover:text-[#00FF00] flex items-center gap-1 uppercase font-bold"
                          >
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            <span>
                              VIEW ALL CHECKED FORMATS ({variants.length}) &amp; HOPS ({analysis.hops.length})
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="mt-2 space-y-2.5">
                              {variants.map((v, vIdx) => (
                                <div
                                  key={`${cardKey}_var_${vIdx}`}
                                  className="pl-3 border border-[#00FF00]/25 space-y-1 text-[9px] font-mono bg-black/40 p-2 rounded"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-black text-[#00FF00]">
                                      FORMAT [{v.formatLabel}] — {v.analysis.status.toUpperCase()}
                                    </span>
                                    {v.analysis.centerLink && (
                                      <button
                                        type="button"
                                        onClick={() => handleCopySingle(`${cardKey}_v_${vIdx}`, v.analysis.centerLink!)}
                                        className="min-h-[30px] px-2 py-0.5 bg-[#00FF00]/20 hover:bg-[#00FF00] text-[#00FF00] hover:text-black border border-[#00FF00]/40 rounded text-[8.5px] font-black uppercase flex items-center gap-1"
                                      >
                                        {copiedId === `${cardKey}_v_${vIdx}` ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                                        <span>COPY {v.formatLabel} CENTER</span>
                                      </button>
                                    )}
                                  </div>
                                  <div className="text-white/50 break-all">
                                    <span className="text-white/70 font-bold">ENTRY:</span> {v.analysis.originalUrl}
                                  </div>
                                  {v.analysis.hops.map((hopUrl, idx) => {
                                    const isCenter = hopUrl === v.analysis.centerLink;
                                    const isToken = looksLikeTokenUrl(hopUrl, auth?.username, auth?.password);
                                    return (
                                      <div
                                        key={`${cardKey}_v_${vIdx}_hop_${idx}`}
                                        className={`break-all ${
                                          isCenter
                                            ? 'text-[#00FF00] font-bold'
                                            : isToken
                                            ? 'text-yellow-400/70'
                                            : 'text-white/70'
                                        }`}
                                      >
                                        <span className="font-black mr-1">
                                          STEP {idx + 1}
                                          {v.analysis.hopStatuses[idx] ? ` [${v.analysis.hopStatuses[idx]}]` : ''}
                                          {isCenter ? ' (CENTER LINK)' : isToken ? ' (TOKEN / PLAY LINK - IGNORED)' : ''}:
                                        </span>
                                        {hopUrl}
                                      </div>
                                    );
                                  })}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {hasMoreReports && (
                  <div className="pt-2 pb-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit(prev => prev + 50)}
                      className="min-h-[44px] px-4 py-2 bg-[#00FF00]/15 hover:bg-[#00FF00] text-[#00FF00] hover:text-black border border-[#00FF00]/50 rounded text-xs font-mono font-black uppercase transition-all"
                    >
                      LOAD +50 MORE ({(filteredReports.length - visibleLimit).toLocaleString()} REMAINING)
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleLimit(filteredReports.length)}
                      className="min-h-[44px] px-4 py-2 bg-black hover:bg-white/10 text-white/80 border border-white/25 rounded text-xs font-mono font-bold uppercase transition-all"
                    >
                      SHOW ALL ({filteredReports.length.toLocaleString()})
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
