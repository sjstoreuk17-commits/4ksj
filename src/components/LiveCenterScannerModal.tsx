import React, { useState, useMemo, useRef, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  X,
  Radio,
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
  Hash
} from 'lucide-react';
import { XtreamAuth, XtreamCategory, XtreamStream } from '../types';
import { XtreamService } from '../lib/xtreamService';
import { copyToClipboard } from '../lib/m3uParser';
import {
  inspectRedirectChainBatch,
  analyzeCenterLink,
  looksLikeTokenUrl,
  CenterLinkAnalysis
} from '../services/proxyEngine';

interface VariantScanResult {
  formatLabel: string;
  analysis: CenterLinkAnalysis;
}

interface ScannedChannelReport {
  channel: XtreamStream;
  categoryName: string;
  winningFormat: string;
  analysis: CenterLinkAnalysis;
  variants: VariantScanResult[];
}

interface LiveCenterScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  channels: XtreamStream[];
  categories: XtreamCategory[];
  initialCategoryId?: string | null;
  xtream: XtreamService | null;
  auth: XtreamAuth;
  m3uUrl: string;
  isM3UMode: boolean;
  addLog: (msg: string) => void;
}

export const LiveCenterScannerModal: React.FC<LiveCenterScannerModalProps> = ({
  isOpen,
  onClose,
  channels,
  categories,
  initialCategoryId,
  xtream,
  auth,
  m3uUrl,
  isM3UMode,
  addLog
}) => {
  const realCategories = useMemo(
    () => categories.filter(c => c.category_id !== 'all' && c.category_id !== 'recently_added'),
    [categories]
  );

  const hasValidInitialCat =
    Boolean(initialCategoryId) &&
    initialCategoryId !== 'all' &&
    initialCategoryId !== 'recently_added' &&
    realCategories.some(c => String(c.category_id) === String(initialCategoryId));

  const [scanScope, setScanScope] = useState<'single_category' | 'all_live'>(
    hasValidInitialCat ? 'single_category' : 'all_live'
  );
  const [selectedCatId, setSelectedCatId] = useState<string>(
    hasValidInitialCat
      ? String(initialCategoryId)
      : realCategories[0]?.category_id || ''
  );
  const [streamFormat, setStreamFormat] = useState<'all' | 'none' | 'm3u8' | 'ts'>('all');
  const [scanSpeed, setScanSpeed] = useState<'turbo' | 'normal' | 'safe'>('turbo');
  const [requireCredsInCenter, setRequireCredsInCenter] = useState<boolean>(true);
  const [onlyChangedCreds, setOnlyChangedCreds] = useState<boolean>(false);

  const [isScanning, setIsScanning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [totalTargetCount, setTotalTargetCount] = useState(0);
  const [scanElapsedSec, setScanElapsedSec] = useState(0);
  const [results, setResults] = useState<ScannedChannelReport[]>([]);

  const [activeTab, setActiveTab] = useState<'center' | 'domain_shifts' | 'same' | 'errors'>('center');
  const [selectedDomainFilter, setSelectedDomainFilter] = useState<string | null>(null);
  const [resultSearch, setResultSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [expandedHops, setExpandedHops] = useState<Set<string>>(new Set());

  const abortFlagRef = useRef(false);
  const pauseFlagRef = useRef(false);

  // Reset scope when modal opens with a specific category
  useEffect(() => {
    if (isOpen) {
      const validInit =
        Boolean(initialCategoryId) &&
        initialCategoryId !== 'all' &&
        initialCategoryId !== 'recently_added' &&
        realCategories.some(c => String(c.category_id) === String(initialCategoryId));

      if (validInit && initialCategoryId) {
        setScanScope('single_category');
        setSelectedCatId(String(initialCategoryId));
      } else {
        setScanScope('all_live');
        if (!selectedCatId && realCategories.length > 0) {
          setSelectedCatId(String(realCategories[0].category_id));
        }
      }
    }
    return () => {
      abortFlagRef.current = true;
    };
  }, [isOpen, initialCategoryId, realCategories]);

  // Track elapsed scan time
  useEffect(() => {
    if (!isScanning || isPaused) return;
    const timer = setInterval(() => {
      setScanElapsedSec(prev => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isScanning, isPaused]);

  // Count per category for dropdown display
  const categoryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    channels.forEach(ch => {
      const cid = String(ch.category_id || '');
      map.set(cid, (map.get(cid) || 0) + 1);
    });
    return map;
  }, [channels]);

  const targetChannels = useMemo(() => {
    if (scanScope === 'all_live') return channels;
    return channels.filter(ch => String(ch.category_id) === String(selectedCatId));
  }, [channels, scanScope, selectedCatId]);

  const getBaseNoExtUrl = (ch: XtreamStream): string => {
    if (isM3UMode && ch.direct_source) {
      return ch.direct_source.replace(/\.(m3u8|ts)(\?.*)?$/i, '$2');
    }
    if (xtream) {
      const sample = xtream.generateM3ULink(ch.stream_id, 'ts', 'live');
      return sample.replace(/\.ts(\?.*)?$/i, '$1');
    }
    if (auth?.url && auth?.username && auth?.password) {
      const cleanBase = auth.url.replace(/\/+$/, '');
      return `${cleanBase}/live/${auth.username}/${auth.password}/${ch.stream_id}`;
    }
    return ch.direct_source || '';
  };

  const getChannelEntryVariants = (ch: XtreamStream): { formatLabel: string; url: string }[] => {
    if (isM3UMode && ch.direct_source) {
      const raw = ch.direct_source;
      const isXtreamPattern = /\/\d+(?:\.(m3u8|ts))?(\?.*)?$/i.test(raw);
      if (streamFormat === 'all' && isXtreamPattern) {
        const cleanBase = raw.split('?')[0].replace(/\.(m3u8|ts)$/i, '');
        const q = raw.includes('?') ? `?${raw.split('?')[1]}` : '';
        const list = [
          { formatLabel: 'NO_EXT', url: `${cleanBase}${q}` },
          { formatLabel: '.M3U8', url: `${cleanBase}.m3u8${q}` },
          { formatLabel: '.TS', url: `${cleanBase}.ts${q}` }
        ];
        return list;
      }
      if (streamFormat !== 'all' && isXtreamPattern) {
        const cleanBase = raw.split('?')[0].replace(/\.(m3u8|ts)$/i, '');
        const q = raw.includes('?') ? `?${raw.split('?')[1]}` : '';
        if (streamFormat === 'none') return [{ formatLabel: 'NO_EXT', url: `${cleanBase}${q}` }];
        if (streamFormat === 'm3u8') return [{ formatLabel: '.M3U8', url: `${cleanBase}.m3u8${q}` }];
        return [{ formatLabel: '.TS', url: `${cleanBase}.ts${q}` }];
      }
      return [{ formatLabel: 'M3U', url: raw }];
    }

    const baseNoExt = getBaseNoExtUrl(ch);
    if (!baseNoExt) return [];

    if (streamFormat === 'all') {
      return [
        { formatLabel: 'NO_EXT', url: baseNoExt },
        { formatLabel: '.M3U8', url: `${baseNoExt}.m3u8` },
        { formatLabel: '.TS', url: `${baseNoExt}.ts` }
      ];
    }
    if (streamFormat === 'none') {
      return [{ formatLabel: 'NO_EXT', url: baseNoExt }];
    }
    if (streamFormat === 'm3u8') {
      return [{ formatLabel: '.M3U8', url: `${baseNoExt}.m3u8` }];
    }
    return [{ formatLabel: '.TS', url: `${baseNoExt}.ts` }];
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

  const getCategoryName = (catId: string): string => {
    const found = categories.find(c => String(c.category_id) === String(catId));
    return found ? found.category_name : catId || 'LIVE_TV';
  };

  const startScan = async () => {
    if (targetChannels.length === 0) return;

    abortFlagRef.current = false;
    pauseFlagRef.current = false;
    setIsScanning(true);
    setIsPaused(false);
    setResults([]);
    setScannedCount(0);
    setScanElapsedSec(0);
    setTotalTargetCount(targetChannels.length);
    setSelectedDomainFilter(null);
    setActiveTab('center');

    const scopeLabel =
      scanScope === 'all_live'
        ? `ALL LIVE TV (${targetChannels.length} CH)`
        : `CATEGORY [${getCategoryName(selectedCatId)}] (${targetChannels.length} CH)`;
    addLog(`CENTER_SCAN_START [${streamFormat.toUpperCase()} | ${scanSpeed.toUpperCase()}]: ${scopeLabel}`);

    const loginContext = {
      loginUrl: isM3UMode ? m3uUrl : auth?.url || '',
      username: auth?.username || '',
      password: auth?.password || ''
    };

    const batchSize =
      scanSpeed === 'turbo'
        ? streamFormat === 'all' ? 8 : 16
        : scanSpeed === 'normal'
        ? streamFormat === 'all' ? 5 : 10
        : streamFormat === 'all' ? 3 : 6;

    const parallelWorkers = scanSpeed === 'turbo' ? 3 : scanSpeed === 'normal' ? 2 : 1;

    const channelChunks: XtreamStream[][] = [];
    for (let i = 0; i < targetChannels.length; i += batchSize) {
      channelChunks.push(targetChannels.slice(i, i + batchSize));
    }

    let nextChunkIdx = 0;
    let processed = 0;

    const runWorker = async () => {
      while (!abortFlagRef.current) {
        while (pauseFlagRef.current && !abortFlagRef.current) {
          await new Promise(r => setTimeout(r, 200));
        }
        if (abortFlagRef.current) break;

        const chunkIdx = nextChunkIdx++;
        if (chunkIdx >= channelChunks.length) break;

        const batch = channelChunks[chunkIdx];
        const probeTasks: { chIdx: number; formatLabel: string; url: string }[] = [];

        batch.forEach((ch, chIdx) => {
          const variants = getChannelEntryVariants(ch);
          variants.forEach(v => {
            probeTasks.push({ chIdx, formatLabel: v.formatLabel, url: v.url });
          });
        });

        const batchUrls = probeTasks.map(t => t.url);

        try {
          const inspections = await inspectRedirectChainBatch(batchUrls);

          const perChannelVariants: VariantScanResult[][] = batch.map(() => []);
          probeTasks.forEach((task, flatIdx) => {
            const inspection = inspections[flatIdx] || {
              originalUrl: task.url,
              hops: [],
              hopStatuses: [],
              error: 'No response'
            };
            const analysis = analyzeCenterLink(inspection, loginContext);
            perChannelVariants[task.chIdx].push({
              formatLabel: task.formatLabel,
              analysis
            });
          });

          const batchReports: ScannedChannelReport[] = batch.map((ch, chIdx) => {
            const variants = perChannelVariants[chIdx];
            const winner = pickBestVariant(variants);
            return {
              channel: ch,
              categoryName: getCategoryName(ch.category_id),
              winningFormat: winner.formatLabel,
              analysis: winner.analysis,
              variants
            };
          });

          setResults(prev => [...prev, ...batchReports]);
        } catch (err: any) {
          const errorReports: ScannedChannelReport[] = batch.map((ch) => {
            const variants = getChannelEntryVariants(ch);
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
              channel: ch,
              categoryName: getCategoryName(ch.category_id),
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
      }
    };

    const workers = Array.from(
      { length: Math.min(parallelWorkers, channelChunks.length) },
      () => runWorker()
    );
    await Promise.all(workers);

    setIsScanning(false);
    setIsPaused(false);
    if (abortFlagRef.current) {
      addLog(`CENTER_SCAN_STOPPED: ${processed}/${targetChannels.length} CHANNELS SCANNED.`);
    } else {
      addLog(`CENTER_SCAN_COMPLETE: PROCESSED ${processed} CHANNELS.`);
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

  // Unique center domains summary
  const discoveredCenterDomains = useMemo(() => {
    const map = new Map<string, number>();
    centerShiftedItems.forEach(item => {
      const host = item.analysis.centerHost;
      if (host) map.set(host, (map.get(host) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [centerShiftedItems]);

  const filteredReports = useMemo(() => {
    let base: ScannedChannelReport[] = [];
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
      const idStr = String(r.channel.stream_id || '');
      return (
        r.channel.name.toLowerCase().includes(q) ||
        idStr.includes(q) ||
        r.categoryName.toLowerCase().includes(q) ||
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
    const text = itemsToCopy
      .map(r => r.analysis.centerLink!)
      .join('\n');
    copyToClipboard(text);
    setCopiedAll(true);
    addLog(`COPIED ${itemsToCopy.length} CENTER LINKS TO CLIPBOARD.`);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const handleExportCenterM3U = () => {
    const itemsToExport = centerShiftedItems.filter(r =>
      !selectedDomainFilter || r.analysis.centerHost === selectedDomainFilter
    );
    if (itemsToExport.length === 0) return;

    let m3u = '#EXTM3U\r\n';
    itemsToExport.forEach(({ channel, categoryName, analysis }) => {
      const link = (analysis.centerLink || analysis.originalUrl).replace(/https:\/\//g, 'http://');
      const logo = channel.stream_icon || '';
      m3u += `#EXTINF:-1 tvg-id="${channel.stream_id}" tvg-name="${channel.name}" tvg-logo="${logo}" group-title="${categoryName}",${channel.name}\r\n${link}\r\n`;
    });

    const blob = new Blob([m3u], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const scopeSlug = scanScope === 'all_live' ? 'ALL_LIVE' : getCategoryName(selectedCatId).replace(/[^\w]+/g, '_');
    a.download = `CENTER_LINKS_${scopeSlug}.m3u`;
    a.click();
    URL.revokeObjectURL(url);
    addLog(`EXPORTED ${itemsToExport.length} CENTER LINKS AS M3U.`);
  };

  const handleExportReportTxt = () => {
    const itemsToExport = filteredReports;
    if (itemsToExport.length === 0) return;

    const lines: string[] = [
      `LIVE TV CENTER-LINK REDIRECT SCAN REPORT`,
      `DATE: ${new Date().toLocaleString()}`,
      `SCOPE: ${scanScope === 'all_live' ? 'ALL LIVE TV CHANNELS' : getCategoryName(selectedCatId)}`,
      `TOTAL SCANNED: ${scannedCount} | CENTER LINKS FOUND: ${centerShiftedItems.length}`,
      `====================================================================\n`
    ];

    itemsToExport.forEach(({ channel, categoryName, analysis }, idx) => {
      lines.push(
        `[${idx + 1}] ${channel.name} (ID: ${channel.stream_id}) | CATEGORY: ${categoryName}`,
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
    a.download = `CENTER_LINK_REPORT_${Date.now()}.txt`;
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

  return (
    <div className="fixed inset-0 z-[120] bg-black/95 backdrop-blur-xl flex items-center justify-center p-2 sm:p-4 overflow-hidden">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        className="w-full max-w-6xl h-[92vh] bg-[#050505] border border-[#00FF00]/50 rounded-xl shadow-[0_0_40px_rgba(0,255,0,0.2)] flex flex-col overflow-hidden"
      >
        {/* Top Modal Header */}
        <div className="p-4 sm:p-5 border-b border-[#00FF00]/30 bg-black/80 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-[#00FF00]/15 border border-[#00FF00]/50 flex items-center justify-center flex-shrink-0">
              <GitBranch className="w-5 h-5 text-[#00FF00]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-black uppercase tracking-wider text-[#00FF00] truncate">
                LIVE TV CENTER-LINK REDIRECT SCANNER
              </h2>
              <p className="text-[9px] sm:text-[10px] font-mono text-white/60 truncate">
                DETECT SHIFTED DOMAIN + USER/PASS MIDDLE LINKS (EXCLUDING FINAL ?TOKEN= STREAM URL)
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              stopScan();
              onClose();
            }}
            className="p-2 border border-[#00FF00]/30 hover:border-red-500 hover:bg-red-500/20 text-white/70 hover:text-red-400 rounded transition-all"
            title="Close Scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Control Panel: Scope & Format */}
        <div className="p-4 border-b border-[#00FF00]/20 bg-[#080808] space-y-3">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            {/* Mode Switcher */}
            <div className="lg:col-span-4 space-y-1.5">
              <label className="text-[9px] font-mono uppercase font-black text-[#00FF00]/80 tracking-widest block">
                1. SELECT SCAN MODE
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => setScanScope('single_category')}
                  className={`py-2.5 px-3 border rounded text-[10px] font-mono font-black uppercase flex items-center justify-center gap-1.5 transition-all ${
                    scanScope === 'single_category'
                      ? 'bg-[#00FF00] text-black border-[#00FF00] shadow-[0_0_12px_rgba(0,255,0,0.3)]'
                      : 'bg-black/60 border-[#00FF00]/30 text-white/70 hover:border-[#00FF00]'
                  } disabled:opacity-50`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>SINGLE CATEGORY</span>
                </button>
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => setScanScope('all_live')}
                  className={`py-2.5 px-3 border rounded text-[10px] font-mono font-black uppercase flex items-center justify-center gap-1.5 transition-all ${
                    scanScope === 'all_live'
                      ? 'bg-yellow-400 text-black border-yellow-400 shadow-[0_0_12px_rgba(250,204,21,0.3)]'
                      : 'bg-black/60 border-yellow-400/30 text-white/70 hover:border-yellow-400'
                  } disabled:opacity-50`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>ALL LIVE TV ({channels.length})</span>
                </button>
              </div>
            </div>

            {/* Category Selector when in Single Category mode */}
            <div className="lg:col-span-4 space-y-1.5">
              <label className="text-[9px] font-mono uppercase font-black text-[#00FF00]/80 tracking-widest block">
                {scanScope === 'single_category' ? '2. CHOOSE LIVE CATEGORY' : '2. TARGET SCOPE'}
              </label>
              {scanScope === 'single_category' ? (
                <select
                  disabled={isScanning}
                  value={selectedCatId}
                  onChange={e => setSelectedCatId(e.target.value)}
                  className="w-full bg-black border border-[#00FF00]/40 rounded px-3 py-2.5 text-[10px] font-mono font-bold text-[#00FF00] outline-none focus:border-[#00FF00] disabled:opacity-50"
                >
                  {realCategories.map(cat => {
                    const cnt = categoryCountMap.get(String(cat.category_id)) || 0;
                    return (
                      <option key={cat.category_id} value={cat.category_id} className="bg-black text-[#00FF00]">
                        {cat.category_name} — [ID: {cat.category_id}] ({cnt} CH)
                      </option>
                    );
                  })}
                </select>
              ) : (
                <div className="w-full bg-yellow-400/10 border border-yellow-400/40 rounded px-3 py-2.5 text-[10px] font-mono font-black text-yellow-400 uppercase flex items-center justify-between">
                  <span>FULL LIVE TV CATALOG</span>
                  <span>{channels.length.toLocaleString()} CHANNELS</span>
                </div>
              )}
            </div>

            {/* Stream Format Mode + Start/Stop Actions */}
            <div className="lg:col-span-4 flex flex-wrap sm:flex-nowrap items-end gap-2">
              <div className="space-y-1.5">
                <label className="text-[8px] font-mono uppercase text-white/50 block">CHECK FORMATS</label>
                <div className="flex border border-[#00FF00]/30 rounded overflow-hidden">
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => setStreamFormat('all')}
                    className={`px-2 py-2 text-[8.5px] font-mono font-black whitespace-nowrap ${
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
                    className={`px-2 py-2 text-[8.5px] font-mono font-black whitespace-nowrap ${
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
                    className={`px-2 py-2 text-[8.5px] font-mono font-black whitespace-nowrap ${
                      streamFormat === 'm3u8' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                    }`}
                  >
                    .M3U8
                  </button>
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => setStreamFormat('ts')}
                    className={`px-2 py-2 text-[8.5px] font-mono font-black whitespace-nowrap ${
                      streamFormat === 'ts' ? 'bg-[#00FF00] text-black' : 'bg-black text-white/60 hover:text-white'
                    }`}
                  >
                    .TS
                  </button>
                </div>
              </div>

              {!isScanning ? (
                <button
                  type="button"
                  onClick={startScan}
                  disabled={targetChannels.length === 0}
                  className="flex-1 py-2.5 px-4 bg-[#00FF00] text-black font-black text-xs uppercase tracking-wider rounded hover:bg-[#00FF00]/85 transition-all shadow-[0_0_15px_rgba(0,255,0,0.4)] flex items-center justify-center gap-2 disabled:opacity-40"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>START SCAN ({targetChannels.length})</span>
                </button>
              ) : (
                <div className="flex-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePause}
                    className="flex-1 py-2.5 px-3 bg-yellow-400 text-black font-black text-[10px] uppercase rounded flex items-center justify-center gap-1.5"
                  >
                    {isPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{isPaused ? 'RESUME' : 'PAUSE'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopScan}
                    className="py-2.5 px-3 bg-red-600 text-white font-black text-[10px] uppercase rounded flex items-center justify-center gap-1"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>STOP</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Options, Speed Mode & Progress Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-[9px] font-mono font-bold text-white/60 uppercase">SPEED:</span>
                <div className="flex border border-yellow-400/40 rounded overflow-hidden">
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => setScanSpeed('turbo')}
                    className={`px-2 py-0.5 text-[8.5px] font-mono font-black ${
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
                    className={`px-2 py-0.5 text-[8.5px] font-mono font-black ${
                      scanSpeed === 'normal' ? 'bg-yellow-400 text-black' : 'bg-black text-white/60 hover:text-white'
                    }`}
                  >
                    NORMAL
                  </button>
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => setScanSpeed('safe')}
                    className={`px-2 py-0.5 text-[8.5px] font-mono font-black ${
                      scanSpeed === 'safe' ? 'bg-yellow-400 text-black' : 'bg-black text-white/60 hover:text-white'
                    }`}
                    title="Gentle rate for strict servers"
                  >
                    SAFE
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer select-none text-[10px] font-mono text-white/80">
                <input
                  type="checkbox"
                  checked={requireCredsInCenter}
                  onChange={e => setRequireCredsInCenter(e.target.checked)}
                  className="accent-[#00FF00] w-3.5 h-3.5"
                />
                <span>REQUIRE USER+PASS IN CENTER LINK</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer select-none text-[10px] font-mono text-cyan-300">
                <input
                  type="checkbox"
                  checked={onlyChangedCreds}
                  onChange={e => setOnlyChangedCreds(e.target.checked)}
                  className="accent-cyan-400 w-3.5 h-3.5"
                />
                <span>ONLY CHANGED USER/PASS</span>
              </label>
            </div>

            {totalTargetCount > 0 && (
              <div className="flex items-center gap-3 text-[10px] font-mono">
                <span className="text-yellow-400 font-bold">
                  {scanElapsedSec}s
                  {scanElapsedSec > 0 && scannedCount > 0
                    ? ` (${(scannedCount / scanElapsedSec).toFixed(1)} CH/s)`
                    : ''}
                </span>
                <span className="text-[#00FF00] font-black">
                  SCANNED: {scannedCount} / {totalTargetCount} ({progressPct}%)
                </span>
                <div className="w-28 sm:w-40 h-2 bg-black border border-[#00FF00]/40 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#00FF00] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Report Tabs & Export Bar */}
        <div className="px-4 py-3 border-b border-[#00FF00]/20 bg-black/60 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => {
                setActiveTab('center');
                setSelectedDomainFilter(null);
              }}
              className={`px-3 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all ${
                activeTab === 'center'
                  ? 'bg-[#00FF00] text-black border-[#00FF00]'
                  : 'bg-black/50 text-[#00FF00]/80 border-[#00FF00]/30 hover:border-[#00FF00]'
              }`}
            >
              CENTER LINKS ({centerShiftedItems.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('domain_shifts');
                setSelectedDomainFilter(null);
              }}
              className={`px-3 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all ${
                activeTab === 'domain_shifts'
                  ? 'bg-yellow-400 text-black border-yellow-400'
                  : 'bg-black/50 text-yellow-400/80 border-yellow-400/30 hover:border-yellow-400'
              }`}
            >
              ALL DOMAIN SHIFTS ({allDomainShiftItems.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('same');
                setSelectedDomainFilter(null);
              }}
              className={`px-3 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all ${
                activeTab === 'same'
                  ? 'bg-white text-black border-white'
                  : 'bg-black/50 text-white/60 border-white/20 hover:border-white/50'
              }`}
            >
              SAME DOMAIN ({sameDomainItems.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('errors');
                setSelectedDomainFilter(null);
              }}
              className={`px-3 py-1.5 rounded text-[10px] font-mono font-black uppercase border transition-all ${
                activeTab === 'errors'
                  ? 'bg-red-500 text-white border-red-500'
                  : 'bg-black/50 text-red-400/80 border-red-500/30 hover:border-red-500'
              }`}
            >
              ERRORS ({errorItems.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex items-center bg-black border border-[#00FF00]/30 rounded px-2.5 py-1.5">
              <Search className="w-3 h-3 text-[#00FF00]/50 mr-1.5" />
              <input
                value={resultSearch}
                onChange={e => setResultSearch(e.target.value)}
                placeholder="FILTER CHANNEL / DOMAIN..."
                className="bg-transparent outline-none text-[10px] font-mono text-white w-40 sm:w-48 uppercase"
              />
            </div>

            {centerShiftedItems.length > 0 && (
              <>
                <button
                  onClick={handleCopyAllCenterLinks}
                  className="px-2.5 py-1.5 border border-[#00FF00]/50 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black text-[#00FF00] text-[9px] font-mono font-black uppercase rounded flex items-center gap-1 transition-all"
                >
                  {copiedAll ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedAll ? 'COPIED!' : 'COPY CENTER LINKS'}</span>
                </button>
                <button
                  onClick={handleExportCenterM3U}
                  className="px-2.5 py-1.5 border border-blue-400/50 bg-blue-500/10 hover:bg-blue-500 hover:text-white text-blue-400 text-[9px] font-mono font-black uppercase rounded flex items-center gap-1 transition-all"
                >
                  <Download className="w-3 h-3" />
                  <span>EXPORT M3U</span>
                </button>
              </>
            )}

            {filteredReports.length > 0 && (
              <button
                onClick={handleExportReportTxt}
                className="px-2.5 py-1.5 border border-white/30 bg-white/5 hover:bg-white/20 text-white text-[9px] font-mono font-black uppercase rounded flex items-center gap-1 transition-all"
              >
                <FileText className="w-3 h-3" />
                <span>REPORT (.TXT)</span>
              </button>
            )}
          </div>
        </div>

        {/* Discovered Center Domains Summary Bar */}
        {activeTab === 'center' && discoveredCenterDomains.length > 0 && (
          <div className="px-4 py-2 border-b border-[#00FF00]/15 bg-[#00FF00]/5 flex items-center gap-2 overflow-x-auto custom-scrollbar">
            <span className="text-[9px] font-mono font-black text-[#00FF00] uppercase whitespace-nowrap flex items-center gap-1">
              <Globe className="w-3 h-3" />
              SHIFTED DOMAINS:
            </span>
            <button
              onClick={() => setSelectedDomainFilter(null)}
              className={`px-2 py-0.5 rounded text-[9px] font-mono font-bold whitespace-nowrap border ${
                !selectedDomainFilter
                  ? 'bg-[#00FF00] text-black border-[#00FF00]'
                  : 'bg-black text-white/70 border-white/20'
              }`}
            >
              ALL ({centerShiftedItems.length})
            </button>
            {discoveredCenterDomains.map(([domain, count]) => (
              <button
                key={domain}
                onClick={() => setSelectedDomainFilter(domain === selectedDomainFilter ? null : domain)}
                className={`px-2 py-0.5 rounded text-[9px] font-mono font-bold whitespace-nowrap border ${
                  selectedDomainFilter === domain
                    ? 'bg-[#00FF00] text-black border-[#00FF00]'
                    : 'bg-black text-[#00FF00] border-[#00FF00]/40 hover:border-[#00FF00]'
                }`}
              >
                {domain} ({count})
              </button>
            ))}
          </div>
        )}

        {/* Results Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
          {results.length === 0 && !isScanning ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-3 opacity-60">
              <GitBranch className="w-12 h-12 text-[#00FF00]" />
              <h3 className="text-sm font-black uppercase text-[#00FF00]">READY TO SCAN LIVE TV REDIRECTS</h3>
              <p className="text-[11px] font-mono text-white/70 max-w-lg leading-relaxed">
                Select a <span className="text-[#00FF00] font-bold">Single Category</span> or <span className="text-yellow-400 font-bold">All Live TV Channels</span> above and press START SCAN.
                The scanner follows Step-by-Step HTTP redirects, ignores final <span className="text-red-400 font-bold">?token=</span> playback links, and reports every channel whose <span className="text-[#00FF00] font-bold">Center Link</span> shifts to a different domain with username &amp; password.
              </p>
            </div>
          ) : filteredReports.length === 0 ? (
            <div className="h-48 flex flex-col items-center justify-center text-center opacity-50 space-y-2">
              <AlertTriangle className="w-8 h-8 text-yellow-400" />
              <p className="text-xs font-mono uppercase">
                {isScanning
                  ? 'SCANNING IN PROGRESS... WAITING FOR MATCHING CHANNELS...'
                  : 'NO CHANNELS MATCH THIS FILTER YET.'}
              </p>
            </div>
          ) : (
            filteredReports.map(({ channel, categoryName, winningFormat, analysis, variants }) => {
              const cardKey = `${channel.stream_id}_${analysis.originalUrl}`;
              const isExpanded = expandedHops.has(cardKey);
              const targetUrlToCopy = analysis.centerLink || analysis.finalUrl || analysis.originalUrl;
              const shiftedVariants = variants.filter(v => v.analysis.status === 'center_shifted' && v.analysis.centerLink);

              return (
                <div
                  key={cardKey}
                  className={`p-3.5 rounded-lg border transition-all ${
                    analysis.status === 'center_shifted'
                      ? 'bg-[#00FF00]/5 border-[#00FF00]/50'
                      : analysis.status === 'token_only'
                      ? 'bg-yellow-400/5 border-yellow-400/40'
                      : analysis.status === 'error'
                      ? 'bg-red-500/5 border-red-500/30'
                      : 'bg-black/50 border-white/10'
                  }`}
                >
                  {/* Channel Header */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 bg-black border border-[#00FF00]/50 rounded text-[9px] font-mono font-black text-[#00FF00] flex items-center gap-1">
                        <Hash className="w-2.5 h-2.5" />
                        {channel.stream_id}
                      </span>
                      <h4 className="text-xs sm:text-sm font-black uppercase text-white tracking-wide">
                        {channel.name}
                      </h4>
                      <span className="px-2 py-0.5 bg-white/10 rounded text-[8px] font-mono text-white/70 uppercase">
                        {categoryName}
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
                        <span className="px-2 py-0.5 bg-[#00FF00] text-black rounded text-[9px] font-mono font-black uppercase">
                          NEW DOMAIN: {analysis.centerHost}
                        </span>
                      )}
                      {analysis.hasUserPassInCenter && (
                        <span className={`px-2 py-0.5 rounded text-[8.5px] font-mono font-black uppercase flex items-center gap-1 border ${
                          analysis.credsChanged
                            ? 'bg-cyan-500/25 border-cyan-400 text-cyan-300'
                            : 'bg-blue-500/20 border-blue-400/50 text-blue-300'
                        }`}>
                          <ShieldCheck className="w-2.5 h-2.5" />
                          {analysis.credsChanged ? 'NEW USER+PASS FOUND!' : 'USER+PASS FOUND'}
                        </span>
                      )}
                      {analysis.status === 'token_only' && (
                        <span className="px-2 py-0.5 bg-yellow-400/20 border border-yellow-400/50 text-yellow-300 rounded text-[8.5px] font-mono font-black uppercase">
                          DIRECT TO TOKEN ({analysis.finalHost})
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
                  <div className="text-[9.5px] font-mono text-white/50 break-all mb-2">
                    <span className="text-white/40 font-bold mr-1.5">ORIGINAL ({winningFormat}):</span>
                    {analysis.originalUrl}
                  </div>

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
                          onClick={() => handleCopySingle(cardKey, targetUrlToCopy)}
                          className="px-3 py-1.5 bg-[#00FF00] text-black font-black text-[9px] font-mono uppercase rounded hover:bg-[#00FF00]/80 flex items-center gap-1 flex-shrink-0 self-start sm:self-center"
                        >
                          {copiedId === cardKey ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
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
                            className="px-2 py-0.5 bg-white/5 hover:bg-[#00FF00]/20 border border-[#00FF00]/40 rounded text-[#00FF00] flex items-center gap-1"
                            title="Copy Center Username"
                          >
                            <span>USER: <strong className="text-white">{analysis.centerUsername}</strong></span>
                            {copiedId === `${cardKey}_u` ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5 opacity-60" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopySingle(`${cardKey}_p`, analysis.centerPassword!)}
                            className="px-2 py-0.5 bg-white/5 hover:bg-[#00FF00]/20 border border-[#00FF00]/40 rounded text-[#00FF00] flex items-center gap-1"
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
                        className="text-[9px] font-mono text-[#00FF00]/70 hover:text-[#00FF00] flex items-center gap-1 uppercase font-bold"
                      >
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        <span>
                          VIEW ALL CHECKED FORMATS ({variants.length}) &amp; HOPS ({analysis.hops.length})
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mt-2 space-y-2.5">
                          {variants.map((v, vIdx) => (
                            <div
                              key={`${cardKey}_var_${vIdx}`}
                              className="pl-3 border-l-2 border-[#00FF00]/30 space-y-1 text-[9px] font-mono bg-black/40 p-2 rounded-r"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-black text-[#00FF00]">
                                  FORMAT [{v.formatLabel}] — {v.analysis.status.toUpperCase()}
                                </span>
                                {v.analysis.centerLink && (
                                  <button
                                    type="button"
                                    onClick={() => handleCopySingle(`${cardKey}_v_${vIdx}`, v.analysis.centerLink!)}
                                    className="px-2 py-0.5 bg-[#00FF00]/20 hover:bg-[#00FF00] text-[#00FF00] hover:text-black border border-[#00FF00]/40 rounded text-[8px] font-black uppercase flex items-center gap-1"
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
            })
          )}
        </div>
      </motion.div>
    </div>
  );
};
