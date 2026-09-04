/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Clock, 
  Film, 
  Tv, 
  Sparkles, 
  Download, 
  Image as ImageIcon, 
  CheckSquare, 
  Square, 
  Layers, 
  Sliders, 
  Zap, 
  Loader2, 
  X, 
  Copy, 
  ExternalLink, 
  Info, 
  Eye, 
  RefreshCw,
  FolderArchive
} from 'lucide-react';
import JSZip from 'jszip';
import { XtreamStream, XtreamSeries, XtreamCategory } from '../types';
import { XtreamService } from '../lib/xtreamService';
import { PosterGenerator } from '../services/posterGenerator';
import { normalizeImageUrl, handleImageFallbackError } from '../lib/imageUtils';
import { sequenceItemsWithGrouping, smartChunkGroupedItems } from '../lib/titleGrouping';

export interface RecentPosterModalProps {
  isOpen: boolean;
  onClose: () => void;
  movies: XtreamStream[];
  series: XtreamSeries[];
  vodCats: XtreamCategory[];
  seriesCats: XtreamCategory[];
  xtream: XtreamService | null;
  addLog: (msg: string) => void;
  iconRegistry?: Map<number, string>;
  initialType?: 'movie' | 'series';
}

/**
 * Extracts a numeric epoch timestamp (in milliseconds) from any Xtream or M3U item.
 */
function getItemTimestampMs(item: any): number {
  if (!item) return 0;
  
  const candidates = [
    item.last_modified,
    item.added,
    item.releaseDate,
    item.release_date,
    item.created_at,
    item.updated_at
  ];

  for (const val of candidates) {
    if (val === undefined || val === null || val === '') continue;
    
    if (typeof val === 'number') {
      if (val > 0 && val < 10000000000) return val * 1000;
      if (val >= 10000000000) return val;
    }
    
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed || trimmed === '0' || trimmed === 'null' || trimmed === 'undefined') continue;
      
      // Pure integer unix epoch string (e.g. "1712345678")
      if (/^\d+$/.test(trimmed)) {
        const num = parseInt(trimmed, 10);
        if (num > 0) {
          if (num < 10000000000) return num * 1000;
          return num;
        }
      }
      
      // ISO / standard date string e.g. "2026-08-28 14:00:00"
      const parsed = Date.parse(trimmed.replace(' ', 'T'));
      if (!isNaN(parsed) && parsed > 0) {
        return parsed;
      }
      
      const d = new Date(trimmed).getTime();
      if (!isNaN(d) && d > 0) {
        return d;
      }
    }
  }

  return 0;
}

function formatTimeAgo(timestampMs: number): string {
  if (!timestampMs) return 'Unknown date';
  const diffMs = Date.now() - timestampMs;
  if (diffMs < 0) return 'Just now';
  
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(timestampMs).toLocaleDateString();
}

export const RecentPosterModal: React.FC<RecentPosterModalProps> = ({
  isOpen,
  onClose,
  movies,
  series,
  vodCats,
  seriesCats,
  xtream,
  addLog,
  iconRegistry,
  initialType = 'series'
}) => {
  const [contentType, setContentType] = useState<'movie' | 'series'>(initialType);
  const [hours, setHours] = useState<number>(24);
  const [timeAnchor, setTimeAnchor] = useState<'now' | 'latest'>('now');
  const [selectedIds, setSelectedIds] = useState<Set<string | number>>(new Set());
  const [posterMode, setPosterMode] = useState<'single' | 'split'>('single');
  const [columns, setColumns] = useState<number>(4);
  const [itemsPerPart, setItemsPerPart] = useState<number>(12);
  const [groupVariantsTogether, setGroupVariantsTogether] = useState<boolean>(true);
  const [customHeadline, setCustomHeadline] = useState<string>('');
  const [customSubtitle, setCustomSubtitle] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [progressStatus, setProgressStatus] = useState<string>('');
  const [searchFilter, setSearchFilter] = useState<string>('');

  // Sync initial type when opened
  useEffect(() => {
    if (isOpen) {
      setContentType(initialType);
    }
  }, [isOpen, initialType]);

  // Set default headlines according to strict specs
  useEffect(() => {
    if (contentType === 'series') {
      setCustomHeadline('RECENTLY UPDATED WEB SERIES / EPISODES');
    } else {
      setCustomHeadline('RECENTLY ADDED MOVIES');
    }
    setCustomSubtitle(`LAST ${hours} HOURS`);
  }, [contentType, hours]);

  // Get raw pool
  const rawPool = useMemo(() => {
    return contentType === 'movie' ? movies : series;
  }, [contentType, movies, series]);

  // Determine latest timestamp in pool for smart anchor calculation
  const latestTimestampInPool = useMemo(() => {
    if (rawPool.length === 0) return Date.now();
    let maxTs = 0;
    for (const item of rawPool) {
      const ts = getItemTimestampMs(item);
      if (ts > maxTs) maxTs = ts;
    }
    return maxTs > 0 ? maxTs : Date.now();
  }, [rawPool]);

  // Filtered pool based on hours and time anchor, grouped so same titles stay contiguous
  const matchingItems = useMemo(() => {
    const anchorMs = timeAnchor === 'latest' ? latestTimestampInPool : Date.now();
    const cutoffMs = anchorMs - (hours * 3600 * 1000);

    const filtered = rawPool
      .map(item => {
        const ts = getItemTimestampMs(item);
        return { item, ts };
      })
      .filter(({ item, ts }) => {
        const matchesTime = ts >= cutoffMs;
        if (!matchesTime) return false;
        if (!searchFilter.trim()) return true;
        const name = (item.name || (item as any).title || '').toLowerCase();
        return name.includes(searchFilter.toLowerCase().trim());
      })
      .map(({ item }) => item);

    if (groupVariantsTogether) {
      const { sequencedItems } = sequenceItemsWithGrouping(
        filtered,
        (item: any) => item.name || item.title || '',
        item => getItemTimestampMs(item)
      );
      return sequencedItems;
    }

    return filtered.sort((a, b) => getItemTimestampMs(b) - getItemTimestampMs(a));
  }, [rawPool, timeAnchor, latestTimestampInPool, hours, searchFilter, groupVariantsTogether]);

  // Pre-calculate variant counts to show badges on multi-language versions of the same title
  const variantInfoMap = useMemo(() => {
    const map = new Map<string | number, { count: number; baseTitle: string }>();
    if (!groupVariantsTogether || matchingItems.length === 0) return map;

    const { groups } = sequenceItemsWithGrouping(
      matchingItems,
      (item: any) => item.name || item.title || '',
      item => getItemTimestampMs(item)
    );

    for (const group of groups) {
      for (const it of group.items) {
        const id = (it as any).series_id || (it as any).stream_id || (it as any).id;
        if (id !== undefined) {
          map.set(id, { count: group.items.length, baseTitle: group.baseTitle });
        }
      }
    }
    return map;
  }, [matchingItems, groupVariantsTogether]);

  // Auto-select all matching items whenever matchingItems list changes
  useEffect(() => {
    const newSet = new Set<string | number>();
    matchingItems.forEach(item => {
      const id = (item as any).series_id || (item as any).stream_id || (item as any).id;
      if (id !== undefined) newSet.add(id);
    });
    setSelectedIds(newSet);
  }, [matchingItems]);

  const toggleItemSelection = (id: string | number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    const newSet = new Set<string | number>();
    matchingItems.forEach(item => {
      const id = (item as any).series_id || (item as any).stream_id || (item as any).id;
      if (id !== undefined) newSet.add(id);
    });
    setSelectedIds(newSet);
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  // Selected items array
  const activeSelectedItems = useMemo(() => {
    return matchingItems.filter(item => {
      const id = (item as any).series_id || (item as any).stream_id || (item as any).id;
      return selectedIds.has(id);
    });
  }, [matchingItems, selectedIds]);

  // Enriched items with resolved category names and clean poster URLs
  const enrichedSelectedItems = useMemo(() => {
    const cats = contentType === 'movie' ? vodCats : seriesCats;
    const catMap = new Map<string, string>();
    cats.forEach(c => catMap.set(c.category_id, c.category_name));

    return activeSelectedItems.map(item => {
      const idNum = Number((item as any).series_id || (item as any).stream_id);
      const cachedIcon = !isNaN(idNum) ? iconRegistry?.get(idNum) : undefined;
      const rawIcon = cachedIcon || (item as any).cover || (item as any).stream_icon || (item as any).movie_image;
      const categoryName = catMap.get((item as any).category_id) || (item as any).category_name || (item as any).genre || '';

      return {
        ...item,
        cover: normalizeImageUrl(rawIcon, xtream ? (xtream as any).auth?.url : undefined),
        stream_icon: normalizeImageUrl(rawIcon, xtream ? (xtream as any).auth?.url : undefined),
        category_name: categoryName
      };
    });
  }, [activeSelectedItems, contentType, vodCats, seriesCats, iconRegistry, xtream]);

  const estimatedParts = useMemo(() => {
    if (posterMode !== 'split' || enrichedSelectedItems.length === 0) return 1;
    if (groupVariantsTogether) {
      const chunks = smartChunkGroupedItems(
        enrichedSelectedItems,
        (item: any) => item.name || item.title || '',
        item => getItemTimestampMs(item),
        itemsPerPart
      );
      return chunks.length;
    }
    return Math.ceil(enrichedSelectedItems.length / itemsPerPart);
  }, [posterMode, enrichedSelectedItems, groupVariantsTogether, itemsPerPart]);

  const handleGeneratePosters = async () => {
    if (enrichedSelectedItems.length === 0) return;

    setIsProcessing(true);
    setProgressStatus('INITIALIZING_POSTER_ENGINE...');
    addLog(`RECENT_POSTER_GEN: INITIATED FOR ${enrichedSelectedItems.length} ${contentType.toUpperCase()}S (${hours}H WINDOW)...`);

    try {
      const itemBaseName = `${contentType === 'series' ? 'SERIES' : 'MOVIES'}_RECENT_${hours}H`;

      // Sequence variants together so all language versions (Hindi, Turkish, etc.) appear consecutively in order
      const finalItems = groupVariantsTogether
        ? sequenceItemsWithGrouping(
            enrichedSelectedItems,
            (item: any) => item.name || item.title || '',
            item => getItemTimestampMs(item)
          ).sequencedItems
        : enrichedSelectedItems;

      if (posterMode === 'split') {
        const chunks = groupVariantsTogether
          ? smartChunkGroupedItems(
              finalItems,
              (item: any) => item.name || item.title || '',
              item => getItemTimestampMs(item),
              itemsPerPart
            )
          : (function() {
              const arr: any[][] = [];
              const cSize = itemsPerPart;
              for (let i = 0; i < Math.ceil(finalItems.length / cSize); i++) {
                arr.push(finalItems.slice(i * cSize, (i + 1) * cSize));
              }
              return arr;
            })();

        const totalChunks = chunks.length;
        addLog(`POSTER_FRAME: SPLIT_MODE ACTIVATED (${totalChunks} PARTS). VARIANT_GROUPING: ${groupVariantsTogether ? 'ACTIVE (PREVENTING SPLITS)' : 'OFF'}...`);

        const zip = new JSZip();

        for (let i = 0; i < totalChunks; i++) {
          const chunk = chunks[i];
          const partNum = i + 1;
          setProgressStatus(`GENERATING PART ${partNum}/${totalChunks} (${chunk.length} ITEMS)...`);
          
          const cleanTitle = customHeadline || (contentType === 'series' 
            ? 'RECENTLY UPDATED WEB SERIES / EPISODES' 
            : 'RECENTLY ADDED MOVIES');

          const dataUrl = await PosterGenerator.generateCollage(
            chunk,
            contentType,
            (msg) => {
              setProgressStatus(msg);
              addLog(`[PART ${partNum}] ${msg}`);
            },
            undefined,
            cleanTitle,
            { 
              columns,
              pageNumber: partNum,
              totalPages: totalChunks
            }
          );

          const base64Data = dataUrl.split(',')[1];
          const fileName = `${itemBaseName}_PART_${partNum}.jpg`;
          zip.file(fileName, base64Data, { base64: true });
        }

        setProgressStatus('PACKAGING ZIP ARCHIVE...');
        addLog('POSTER_FRAME: COMPRESSING ZIP ARCHIVE...');
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const zipFileName = `${itemBaseName}_POSTERS_COLLECTION.zip`;

        const a = document.createElement('a');
        a.href = URL.createObjectURL(zipBlob);
        a.download = zipFileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(a.href);

        addLog(`POSTER_FRAME: DOWNLOADED ZIP ARCHIVE [${zipFileName}].`);
      } else {
        setProgressStatus('RENDERING HIGH-RES CANVAS...');
        const cleanTitle = customHeadline || (contentType === 'series' 
          ? 'RECENTLY UPDATED WEB SERIES / EPISODES' 
          : 'RECENTLY ADDED MOVIES');

        const dataUrl = await PosterGenerator.generateCollage(
          finalItems,
          contentType,
          (msg) => {
            setProgressStatus(msg);
            addLog(msg);
          },
          undefined,
          cleanTitle,
          { 
            columns,
            pageNumber: 1,
            totalPages: 1
          }
        );

        setPreviewImage(dataUrl);

        const a = document.createElement('a');
        a.href = dataUrl;
        const fileName = `${itemBaseName}_COLLAGE.jpg`;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        addLog(`POSTER_FRAME: SINGLE COLLAGE DOWNLOADED AS [${fileName}].`);
      }
    } catch (err: any) {
      addLog(`ERR: POSTER_GENERATION_FAILED - ${err.message}`);
    } finally {
      setIsProcessing(false);
      setProgressStatus('');
    }
  };

  const handleExportRecentM3U = async () => {
    if (enrichedSelectedItems.length === 0 || !xtream) return;
    setIsProcessing(true);
    addLog(`EXPORTING_RECENT_${contentType.toUpperCase()}_M3U: ${enrichedSelectedItems.length} ITEMS...`);

    try {
      let m3u = "";
      if (contentType === 'series') {
        m3u = await xtream.getBatchSeriesEpisodes(enrichedSelectedItems as XtreamSeries[], false);
      } else {
        m3u = await xtream.generateCategoryM3U(enrichedSelectedItems, 'movie', false);
      }

      const cleanM3u = m3u.replace(/https:\/\//g, 'http://');
      const blob = new Blob([cleanM3u], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const fileName = `RECENT_${contentType.toUpperCase()}_${hours}HOURS.m3u`;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);

      addLog(`M3U_EXPORT_COMPLETE: [${fileName}].`);
    } catch (err: any) {
      addLog(`ERR: M3U_EXPORT_FAILED - ${err.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-6 bg-black/95 backdrop-blur-xl overflow-y-auto"
      >
        <div 
          id="recent-poster-modal-container"
          className="w-full max-w-5xl hacker-border bg-[#050505] p-5 sm:p-8 space-y-6 max-h-[92vh] flex flex-col relative text-[#00FF00] font-mono shadow-[0_0_50px_rgba(0,255,0,0.15)]"
        >
          {/* Close button */}
          <button
            id="close-recent-poster-modal"
            onClick={onClose}
            className="absolute top-4 right-4 p-2 text-[#00FF00]/40 hover:text-[#00FF00] hover:bg-[#00FF00]/10 rounded-full transition-all"
            title="Close Modal"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Modal Header */}
          <div className="border-b border-[#00FF00]/20 pb-4 space-y-1">
            <div className="flex items-center gap-3">
              <Clock className="w-6 h-6 text-[#00FF00] animate-pulse" />
              <h2 className="text-base sm:text-xl font-black uppercase tracking-wider glow-text flex items-center gap-2">
                HOURLY_RECENT_POSTER_MACHINE
              </h2>
              <span className="text-[9px] px-2 py-0.5 bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40 font-mono">
                v2.5_AUTO_ENGINE
              </span>
            </div>
            <p className="text-[10px] opacity-60 uppercase tracking-widest">
              Instant time-based poster creation for recently added movies & updated web series
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1 overflow-y-auto pr-1 custom-scrollbar">
            {/* Left Column: Controls & Filters (5 cols) */}
            <div className="lg:col-span-5 space-y-5">
              {/* Content Type Selector */}
              <div className="space-y-2">
                <label className="text-[10px] uppercase font-black opacity-60 tracking-wider flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-[#00FF00]" /> 1. Select Content Stream
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    id="select-recent-series-btn"
                    type="button"
                    onClick={() => setContentType('series')}
                    className={`p-3 border text-left flex flex-col gap-1 transition-all rounded ${
                      contentType === 'series'
                        ? 'border-[#00FF00] bg-[#00FF00]/15 text-[#00FF00] shadow-[0_0_15px_rgba(0,255,0,0.2)]'
                        : 'border-white/10 text-white/60 hover:border-[#00FF00]/40 bg-black/40'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Tv className="w-4 h-4" />
                      <span className="text-xs font-black uppercase tracking-wider">Web Series</span>
                    </div>
                    <span className="text-[8px] opacity-70">Recently Updated Series & Episodes</span>
                  </button>

                  <button
                    id="select-recent-movies-btn"
                    type="button"
                    onClick={() => setContentType('movie')}
                    className={`p-3 border text-left flex flex-col gap-1 transition-all rounded ${
                      contentType === 'movie'
                        ? 'border-[#00FF00] bg-[#00FF00]/15 text-[#00FF00] shadow-[0_0_15px_rgba(0,255,0,0.2)]'
                        : 'border-white/10 text-white/60 hover:border-[#00FF00]/40 bg-black/40'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Film className="w-4 h-4" />
                      <span className="text-xs font-black uppercase tracking-wider">Movies (VOD)</span>
                    </div>
                    <span className="text-[8px] opacity-70">Recently Added Movies Archive</span>
                  </button>
                </div>
              </div>

              {/* Hours / Time Window Input */}
              <div className="space-y-2 p-3.5 bg-black/60 border border-[#00FF00]/20 rounded-md">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] uppercase font-black text-[#00FF00] flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" /> 2. Hours Filter Window
                  </label>
                  <span className="text-[9px] font-mono text-[#00FF00] bg-[#00FF00]/10 px-2 py-0.5 rounded border border-[#00FF00]/30 font-bold">
                    {hours} HOURS ({hours >= 24 ? `${(hours / 24).toFixed(1)} Days` : `${hours}h`})
                  </span>
                </div>

                {/* Custom Hours Input */}
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      id="custom-hours-input"
                      type="number"
                      min="1"
                      max="8760"
                      value={hours}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        if (!isNaN(val) && val > 0) setHours(val);
                      }}
                      className="w-full bg-black border border-[#00FF00]/50 p-2.5 text-sm font-black tracking-widest text-[#00FF00] outline-none focus:border-[#00FF00] text-center"
                      placeholder="ENTER HOURS (e.g. 24)"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[9px] opacity-50 uppercase font-black pointer-events-none">
                      HOURS
                    </span>
                  </div>
                </div>

                {/* Quick Hours Presets */}
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {[6, 12, 24, 48, 72, 168, 360, 720].map(h => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setHours(h)}
                      className={`py-1.5 px-1 text-[9px] font-mono font-bold uppercase transition-all rounded border ${
                        hours === h
                          ? 'border-[#00FF00] bg-[#00FF00] text-black font-black'
                          : 'border-white/10 text-white/70 hover:border-[#00FF00]/40 bg-black/40'
                      }`}
                    >
                      {h < 24 ? `${h}H` : `${h / 24}D (${h}H)`}
                    </button>
                  ))}
                </div>

                {/* Anchor Toggle */}
                <div className="pt-2 border-t border-[#00FF00]/10 flex items-center justify-between text-[8px]">
                  <span className="opacity-50 uppercase">Time Anchor:</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTimeAnchor('now')}
                      className={`px-2 py-0.5 rounded border transition-all ${
                        timeAnchor === 'now'
                          ? 'border-[#00FF00] text-[#00FF00] bg-[#00FF00]/10 font-bold'
                          : 'border-white/10 text-white/40'
                      }`}
                    >
                      Live Clock (Now)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTimeAnchor('latest')}
                      className={`px-2 py-0.5 rounded border transition-all ${
                        timeAnchor === 'latest'
                          ? 'border-[#00FF00] text-[#00FF00] bg-[#00FF00]/10 font-bold'
                          : 'border-white/10 text-white/40'
                      }`}
                    >
                      Latest Upload ({formatTimeAgo(latestTimestampInPool)})
                    </button>
                  </div>
                </div>
              </div>

              {/* Poster Layout & Headline Controls */}
              <div className="space-y-3 p-3.5 bg-black/60 border border-[#00FF00]/20 rounded-md">
                <label className="text-[10px] uppercase font-black text-[#00FF00] flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5" /> 3. Poster Headline & Layout
                </label>

                {/* Headline Text */}
                <div className="space-y-1">
                  <span className="text-[8px] opacity-60 uppercase font-black">Poster Header Title:</span>
                  <input
                    id="poster-headline-input"
                    type="text"
                    value={customHeadline}
                    onChange={(e) => setCustomHeadline(e.target.value)}
                    placeholder="MAIN HEADLINE"
                    className="w-full bg-black border border-[#00FF00]/40 px-2.5 py-1.5 text-[11px] font-bold text-[#00FF00] outline-none focus:border-[#00FF00]"
                  />
                  {contentType === 'series' && (
                    <p className="text-[8px] text-yellow-400/80 italic">
                      ★ Default set to: "RECENTLY UPDATED WEB SERIES & EPISODES"
                    </p>
                  )}
                </div>

                {/* Subtitle */}
                <div className="space-y-1">
                  <span className="text-[8px] opacity-60 uppercase font-black">Subtitle / Time Tag:</span>
                  <input
                    id="poster-subtitle-input"
                    type="text"
                    value={customSubtitle}
                    onChange={(e) => setCustomSubtitle(e.target.value)}
                    placeholder="SUBTITLE (e.g. LAST 24 HOURS)"
                    className="w-full bg-black border border-[#00FF00]/40 px-2.5 py-1.5 text-[11px] font-bold text-[#00FF00] outline-none focus:border-[#00FF00]"
                  />
                </div>

                {/* Layout Mode Selection */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPosterMode('single')}
                    className={`p-2 border text-left rounded text-[9px] uppercase font-black transition-all ${
                      posterMode === 'single'
                        ? 'border-[#00FF00] bg-[#00FF00]/15 text-[#00FF00]'
                        : 'border-white/10 text-white/50 bg-black/40'
                    }`}
                  >
                    1 Long Poster
                  </button>

                  <button
                    type="button"
                    onClick={() => setPosterMode('split')}
                    className={`p-2 border text-left rounded text-[9px] uppercase font-black transition-all ${
                      posterMode === 'split'
                        ? 'border-[#00FF00] bg-[#00FF00]/15 text-[#00FF00]'
                        : 'border-white/10 text-white/50 bg-black/40'
                    }`}
                  >
                    Split ZIP Parts
                  </button>
                </div>

                {/* Columns & Part Size */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="flex items-center justify-between text-[9px]">
                    <span className="opacity-60 uppercase">Grid Columns:</span>
                    <select
                      value={columns}
                      onChange={(e) => setColumns(Number(e.target.value))}
                      className="bg-black border border-[#00FF00]/40 px-2 py-0.5 text-[#00FF00] outline-none text-[9px]"
                    >
                      <option value={3}>3 Cols</option>
                      <option value={4}>4 Cols (Default)</option>
                      <option value={5}>5 Cols</option>
                    </select>
                  </div>

                  {posterMode === 'split' && (
                    <div className="flex items-center justify-between text-[9px]">
                      <span className="opacity-60 uppercase">Per Part:</span>
                      <select
                        value={itemsPerPart}
                        onChange={(e) => setItemsPerPart(Number(e.target.value))}
                        className="bg-black border border-[#00FF00]/40 px-2 py-0.5 text-[#00FF00] outline-none text-[9px]"
                      >
                        <option value={8}>8 Items</option>
                        <option value={12}>12 Items (Standard)</option>
                        <option value={16}>16 Items</option>
                        <option value={20}>20 Items</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Same-Title Variant Grouping & Page Integrity Toggle */}
                <div className="pt-2 border-t border-[#00FF00]/15 flex items-center justify-between text-[9px]">
                  <div className="flex flex-col pr-2">
                    <span className="font-bold text-yellow-400 flex items-center gap-1">
                      <Layers className="w-3 h-3 text-yellow-400 shrink-0" />
                      GROUP SAME TITLES (KEEP ON SAME PAGE)
                    </span>
                    <span className="text-[8px] opacity-60">
                      Places language variants (Hindi, Turkish, etc.) in line and prevents splitting across pages
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGroupVariantsTogether(!groupVariantsTogether)}
                    className={`px-2.5 py-1 rounded text-[8px] font-black uppercase transition-all border shrink-0 ${
                      groupVariantsTogether
                        ? 'border-yellow-400 bg-yellow-400/20 text-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.25)]'
                        : 'border-white/20 text-white/40 bg-black/40'
                    }`}
                  >
                    {groupVariantsTogether ? 'ACTIVE' : 'OFF'}
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Live Matching Items & Selection Grid (7 cols) */}
            <div className="lg:col-span-7 flex flex-col space-y-3 bg-black/40 border border-[#00FF00]/15 p-4 rounded-md">
              {/* Filter bar & Actions */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#00FF00]/15 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black uppercase text-[#00FF00] glow-text">
                    Found {matchingItems.length} {contentType === 'series' ? 'Series' : 'Movies'}
                  </span>
                  <span className="text-[9px] opacity-60 font-mono">
                    ({selectedIds.size} Selected)
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={searchFilter}
                    onChange={(e) => setSearchFilter(e.target.value)}
                    placeholder="Search in results..."
                    className="bg-black border border-[#00FF00]/30 px-2 py-1 text-[9px] text-[#00FF00] outline-none w-32 sm:w-40"
                  />
                  <button
                    type="button"
                    onClick={selectAll}
                    className="text-[8px] uppercase border border-[#00FF00]/30 px-2 py-1 hover:bg-[#00FF00]/10 transition-colors"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={deselectAll}
                    className="text-[8px] uppercase border border-white/20 px-2 py-1 hover:bg-white/10 transition-colors opacity-70"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {/* Items Scroller Grid */}
              <div className="flex-1 overflow-y-auto max-h-[380px] custom-scrollbar space-y-2 pr-1">
                {matchingItems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center p-8 text-center space-y-3 text-white/40">
                    <Info className="w-10 h-10 text-yellow-400 opacity-80 animate-pulse" />
                    <div>
                      <p className="text-xs uppercase font-bold text-white/80">
                        No {contentType === 'series' ? 'series' : 'movies'} found in the last {hours} hours
                      </p>
                      <p className="text-[9px] opacity-60 mt-1">
                        Try increasing the hours window (e.g. 48h, 72h, 7d) or switch to "Latest Upload" anchor.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setHours(72);
                        setTimeAnchor('latest');
                      }}
                      className="text-[9px] uppercase font-bold px-3 py-1.5 bg-[#00FF00]/10 border border-[#00FF00] text-[#00FF00] rounded hover:bg-[#00FF00]/20 transition-all"
                    >
                      Auto-Adjust Window (72h + Latest Anchor)
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {matchingItems.map((item) => {
                      const id = (item as any).series_id || (item as any).stream_id || (item as any).id;
                      const isSelected = selectedIds.has(id);
                      const ts = getItemTimestampMs(item);
                      const timeStr = formatTimeAgo(ts);
                      const idNum = Number(id);
                      const cachedIcon = !isNaN(idNum) ? iconRegistry?.get(idNum) : undefined;
                      const rawIcon = cachedIcon || (item as any).cover || (item as any).stream_icon || (item as any).movie_image;
                      const imgSrc = normalizeImageUrl(rawIcon, xtream ? (xtream as any).auth?.url : undefined);
                      const variantInfo = id !== undefined ? variantInfoMap.get(id) : undefined;

                      return (
                        <div
                          key={id}
                          onClick={() => toggleItemSelection(id)}
                          className={`relative border rounded overflow-hidden cursor-pointer transition-all flex flex-col group ${
                            isSelected
                              ? 'border-[#00FF00] bg-[#00FF00]/10 shadow-[0_0_10px_rgba(0,255,0,0.15)]'
                              : 'border-white/10 bg-black/40 opacity-50 hover:opacity-100'
                          }`}
                        >
                          <div className="aspect-[2/3] w-full relative bg-slate-900 overflow-hidden">
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={item.name}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                referrerPolicy="no-referrer"
                                onError={(e) => handleImageFallbackError(e, imgSrc)}
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-white/20 text-xs">
                                No Icon
                              </div>
                            )}

                            {/* Multi-variant indicator badge */}
                            {variantInfo && variantInfo.count > 1 && (
                              <div className="absolute top-1.5 left-1.5 z-10">
                                <span 
                                  className="text-[7px] font-mono px-1 py-0.5 bg-yellow-400 text-black font-black rounded shadow flex items-center gap-0.5"
                                  title={`Part of grouped title with ${variantInfo.count} variants`}
                                >
                                  <Layers className="w-2.5 h-2.5" />
                                  {variantInfo.count}x
                                </span>
                              </div>
                            )}

                            {/* Checkbox badge */}
                            <div className="absolute top-1.5 right-1.5 z-10">
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-[#00FF00] bg-black/80 rounded" />
                              ) : (
                                <Square className="w-4 h-4 text-white/60 bg-black/80 rounded" />
                              )}
                            </div>

                            {/* Time badge */}
                            <div className="absolute bottom-1.5 left-1.5 right-1.5 z-10">
                              <span className="text-[7px] font-mono px-1.5 py-0.5 bg-black/90 text-[#00FF00] border border-[#00FF00]/40 rounded truncate block text-center font-bold">
                                {timeStr}
                              </span>
                            </div>
                          </div>

                          <div className="p-2 space-y-0.5">
                            <h4 className="text-[10px] font-bold uppercase truncate text-white group-hover:text-[#00FF00]">
                              {item.name}
                            </h4>
                            <div className="flex items-center justify-between text-[8px] opacity-50 uppercase truncate">
                              <span className="truncate">{(item as any).category_name || (item as any).genre || `ID: ${id}`}</span>
                              {variantInfo && variantInfo.count > 1 && (
                                <span className="text-yellow-400 font-bold ml-1 shrink-0">
                                  {variantInfo.count} vars
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Progress and status message */}
              {progressStatus && (
                <div className="p-2 bg-[#00FF00]/10 border border-[#00FF00]/30 text-[9px] flex items-center gap-2 text-[#00FF00] animate-pulse">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{progressStatus}</span>
                </div>
              )}
            </div>
          </div>

          {/* Footer Action Buttons */}
          <div className="border-t border-[#00FF00]/20 pt-4 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="text-[9px] opacity-60 font-mono text-center sm:text-left">
              Target: <span className="text-[#00FF00] font-bold">{enrichedSelectedItems.length} Items</span> | Window: <span className="text-[#00FF00] font-bold">{hours}h</span> | Mode: <span className="text-[#00FF00] font-bold">{posterMode.toUpperCase()}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
              {/* Export M3U Button */}
              <button
                id="export-recent-m3u-btn"
                type="button"
                onClick={handleExportRecentM3U}
                disabled={isProcessing || enrichedSelectedItems.length === 0}
                className="py-2.5 px-3.5 border border-blue-400 bg-blue-500/10 hover:bg-blue-500 hover:text-white text-blue-400 font-bold text-xs uppercase transition-all flex items-center gap-2 disabled:opacity-30 disabled:cursor-not-allowed"
                title="Export M3U playlist of filtered items"
              >
                <Download className="w-4 h-4" />
                <span>Export M3U</span>
              </button>

              {/* Generate Poster Button */}
              <button
                id="generate-recent-poster-btn"
                type="button"
                onClick={handleGeneratePosters}
                disabled={isProcessing || enrichedSelectedItems.length === 0}
                className="flex-1 sm:flex-initial py-2.5 px-5 bg-[#00FF00] hover:bg-[#00FF00]/90 text-black font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(0,255,0,0.4)] disabled:opacity-40 disabled:cursor-not-allowed group"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Processing {enrichedSelectedItems.length} Items...</span>
                  </>
                ) : (
                  <>
                    <ImageIcon className="w-4 h-4 group-hover:scale-110 transition-transform" />
                    <span>
                      {posterMode === 'single'
                        ? `Generate Poster (${enrichedSelectedItems.length})`
                        : `Generate ZIP (${estimatedParts} Parts)`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Full Image Preview Modal */}
        <AnimatePresence>
          {previewImage && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/95 backdrop-blur-2xl"
              onClick={() => setPreviewImage(null)}
            >
              <div
                className="max-w-4xl w-full max-h-[90vh] bg-[#050505] hacker-border p-4 flex flex-col space-y-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-[#00FF00]/20 pb-2">
                  <span className="text-xs font-black uppercase text-[#00FF00]">
                    Generated Poster Collage Preview
                  </span>
                  <div className="flex items-center gap-2">
                    <a
                      href={previewImage}
                      download={`RECENT_${contentType.toUpperCase()}_${hours}H.jpg`}
                      className="px-3 py-1 bg-[#00FF00] text-black font-black text-[10px] uppercase flex items-center gap-1 rounded"
                    >
                      <Download className="w-3.5 h-3.5" /> Download JPG
                    </a>
                    <button
                      onClick={() => setPreviewImage(null)}
                      className="p-1 text-white/60 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-auto p-2 flex justify-center bg-black/80">
                  <img
                    src={previewImage}
                    alt="Generated Poster"
                    className="max-w-full h-auto object-contain rounded shadow-2xl border border-white/10"
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </AnimatePresence>
  );
};
