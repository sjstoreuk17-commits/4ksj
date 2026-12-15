import React, { useState, useMemo, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  X,
  Search,
  Copy,
  Check,
  Hash,
  Film,
  Tv,
  Radio,
  Layers,
  CheckSquare,
  Square,
  Trash2
} from 'lucide-react';
import { XtreamCategory } from '../types';
import { copyToClipboard } from '../lib/m3uParser';

export type CategoryPickerTab = 'movies' | 'series' | 'both' | 'live';
type CopyFormat = 'raw_lines' | 'comma' | 'id_prefix';

interface CategoryEntry {
  uid: string;
  id: string;
  name: string;
  mediaKind: 'movies' | 'series' | 'live';
  count: number;
}

interface CategoryIdPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: CategoryPickerTab;
  vodCats: XtreamCategory[];
  seriesCats: XtreamCategory[];
  liveCats: XtreamCategory[];
  movieCounts: Map<string, number>;
  seriesCounts: Map<string, number>;
  liveCounts: Map<string, number>;
  addLog: (msg: string) => void;
}

export const CategoryIdPickerModal: React.FC<CategoryIdPickerModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'both',
  vodCats,
  seriesCats,
  liveCats,
  movieCounts,
  seriesCounts,
  liveCounts,
  addLog
}) => {
  const [activeTab, setActiveTab] = useState<CategoryPickerTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMap, setSelectedMap] = useState<Map<string, CategoryEntry>>(new Map());
  const [copyFormat, setCopyFormat] = useState<CopyFormat>('raw_lines');
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedSingleUid, setCopiedSingleUid] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSearchQuery('');
      setCopiedAll(false);
    }
  }, [isOpen, initialTab]);

  const movieEntries = useMemo<CategoryEntry[]>(() => {
    return vodCats
      .filter(c => c.category_id !== 'all' && c.category_id !== 'recently_added')
      .map(c => ({
        uid: `movies::${c.category_id}`,
        id: String(c.category_id),
        name: c.category_name,
        mediaKind: 'movies',
        count: movieCounts.get(String(c.category_id)) || 0
      }));
  }, [vodCats, movieCounts]);

  const seriesEntries = useMemo<CategoryEntry[]>(() => {
    return seriesCats
      .filter(c => c.category_id !== 'all' && c.category_id !== 'recently_added')
      .map(c => ({
        uid: `series::${c.category_id}`,
        id: String(c.category_id),
        name: c.category_name,
        mediaKind: 'series',
        count: seriesCounts.get(String(c.category_id)) || 0
      }));
  }, [seriesCats, seriesCounts]);

  const liveEntries = useMemo<CategoryEntry[]>(() => {
    return liveCats
      .filter(c => c.category_id !== 'all' && c.category_id !== 'recently_added')
      .map(c => ({
        uid: `live::${c.category_id}`,
        id: String(c.category_id),
        name: c.category_name,
        mediaKind: 'live',
        count: liveCounts.get(String(c.category_id)) || 0
      }));
  }, [liveCats, liveCounts]);

  const activeList = useMemo<CategoryEntry[]>(() => {
    if (activeTab === 'movies') return movieEntries;
    if (activeTab === 'series') return seriesEntries;
    if (activeTab === 'live') return liveEntries;
    return [...movieEntries, ...seriesEntries];
  }, [activeTab, movieEntries, seriesEntries, liveEntries]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeList;
    return activeList.filter(
      item => item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q)
    );
  }, [activeList, searchQuery]);

  const toggleSelect = (entry: CategoryEntry) => {
    setSelectedMap(prev => {
      const next = new Map(prev);
      if (next.has(entry.uid)) {
        next.delete(entry.uid);
      } else {
        next.set(entry.uid, entry);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedMap(prev => {
      const next = new Map(prev);
      filteredList.forEach(item => next.set(item.uid, item));
      return next;
    });
  };

  const handleDeselectFiltered = () => {
    setSelectedMap(prev => {
      const next = new Map(prev);
      filteredList.forEach(item => next.delete(item.uid));
      return next;
    });
  };

  const handleClearAll = () => {
    setSelectedMap(new Map());
  };

  const selectedEntries = useMemo(() => Array.from(selectedMap.values()), [selectedMap]);

  const uniqueSelectedIds = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const entry of selectedEntries) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        ids.push(entry.id);
      }
    }
    return ids;
  }, [selectedEntries]);

  const formattedOutput = useMemo(() => {
    if (uniqueSelectedIds.length === 0) return '';
    if (copyFormat === 'comma') return uniqueSelectedIds.join(',');
    if (copyFormat === 'id_prefix') return uniqueSelectedIds.map(id => `ID - ${id}`).join('\n');
    return uniqueSelectedIds.join('\n');
  }, [uniqueSelectedIds, copyFormat]);

  const handleCopySelected = () => {
    if (!formattedOutput) return;
    copyToClipboard(formattedOutput);
    setCopiedAll(true);
    addLog(`COPIED ${uniqueSelectedIds.length} CATEGORY IDs (${copyFormat.toUpperCase()}).`);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const handleCopySingleId = (e: React.MouseEvent, entry: CategoryEntry) => {
    e.stopPropagation();
    const val = copyFormat === 'id_prefix' ? `ID - ${entry.id}` : entry.id;
    copyToClipboard(val);
    setCopiedSingleUid(entry.uid);
    addLog(`CATEGORY_ID_COPIED: ${val} (${entry.name})`);
    setTimeout(() => setCopiedSingleUid(null), 1500);
  };

  if (!isOpen) return null;

  const allFilteredSelected =
    filteredList.length > 0 && filteredList.every(item => selectedMap.has(item.uid));

  return (
    <div className="fixed inset-0 z-[125] bg-black/95 backdrop-blur-xl flex items-center justify-center p-1.5 sm:p-4 overflow-hidden">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        className="w-full max-w-4xl h-[94vh] sm:h-[88vh] bg-[#050505] border border-[#00FF00]/50 rounded-xl shadow-[0_0_40px_rgba(0,255,0,0.2)] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-3 py-2.5 sm:p-4 border-b border-[#00FF00]/30 bg-black/90 flex items-center justify-between gap-2 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-[#00FF00]/15 border border-[#00FF00]/50 flex items-center justify-center flex-shrink-0">
              <Hash className="w-4 h-4 sm:w-5 sm:h-5 text-[#00FF00]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-base font-black uppercase tracking-wider text-[#00FF00] truncate">
                CATEGORY ID MULTI-SELECTOR
              </h2>
              <p className="hidden sm:block text-[10px] font-mono text-white/60 truncate">
                SELECT MULTIPLE MOVIES &amp; WEB SERIES CATEGORIES AND COPY ONLY CATEGORY IDs
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-[#00FF00]/30 hover:border-red-500 hover:bg-red-500/20 text-white/70 hover:text-red-400 rounded transition-all flex-shrink-0"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs & Search Toolbar */}
        <div className="p-3 sm:p-4 border-b border-[#00FF00]/20 bg-[#080808] space-y-2.5 flex-shrink-0">
          {/* Category Type Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('both')}
              className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border flex items-center justify-center gap-1.5 transition-all ${
                activeTab === 'both'
                  ? 'bg-[#00FF00] text-black border-[#00FF00]'
                  : 'bg-black text-white/70 border-[#00FF00]/30 hover:border-[#00FF00]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">BOTH ({movieEntries.length + seriesEntries.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('movies')}
              className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border flex items-center justify-center gap-1.5 transition-all ${
                activeTab === 'movies'
                  ? 'bg-yellow-400 text-black border-yellow-400'
                  : 'bg-black text-yellow-400/80 border-yellow-400/30 hover:border-yellow-400'
              }`}
            >
              <Film className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">MOVIES ({movieEntries.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('series')}
              className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border flex items-center justify-center gap-1.5 transition-all ${
                activeTab === 'series'
                  ? 'bg-cyan-400 text-black border-cyan-400'
                  : 'bg-black text-cyan-300/80 border-cyan-400/30 hover:border-cyan-400'
              }`}
            >
              <Tv className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">SERIES ({seriesEntries.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('live')}
              className={`min-h-[38px] px-2.5 py-1.5 rounded text-[10px] font-mono font-black uppercase border flex items-center justify-center gap-1.5 transition-all ${
                activeTab === 'live'
                  ? 'bg-white text-black border-white'
                  : 'bg-black text-white/60 border-white/20 hover:border-white/50'
              }`}
            >
              <Radio className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">LIVE ({liveEntries.length})</span>
            </button>
          </div>

          {/* Search & Bulk Selection Controls */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative flex items-center bg-black border border-[#00FF00]/40 rounded px-2.5 min-h-[40px] flex-1">
              <Search className="w-3.5 h-3.5 text-[#00FF00]/60 mr-2 flex-shrink-0" />
              <input
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="SEARCH CATEGORY NAME OR ID (E.G. 1263)..."
                className="bg-transparent outline-none text-[11px] font-mono text-white w-full uppercase"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-white/50 hover:text-white p-1"
                  title="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={allFilteredSelected ? handleDeselectFiltered : handleSelectAllFiltered}
                disabled={filteredList.length === 0}
                className="min-h-[40px] px-3 py-1.5 border border-[#00FF00]/50 bg-[#00FF00]/10 hover:bg-[#00FF00] hover:text-black text-[#00FF00] rounded text-[10px] font-mono font-black uppercase transition-all disabled:opacity-40 whitespace-nowrap"
              >
                {allFilteredSelected
                  ? `UNSELECT (${filteredList.length})`
                  : `SELECT ALL (${filteredList.length})`}
              </button>

              {selectedMap.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="min-h-[40px] px-3 py-1.5 border border-red-500/40 bg-red-500/10 hover:bg-red-500 hover:text-black text-red-400 rounded text-[10px] font-mono font-black uppercase flex items-center gap-1 transition-all whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>CLEAR ({selectedMap.size})</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Category Multi-Select List */}
        <div className="flex-1 overflow-y-auto p-2.5 sm:p-4 space-y-1.5 custom-scrollbar min-h-0">
          {filteredList.length === 0 ? (
            <div className="h-44 flex flex-col items-center justify-center text-center opacity-50 space-y-2">
              <Hash className="w-8 h-8 text-[#00FF00]" />
              <p className="text-xs font-mono uppercase">NO CATEGORIES MATCH YOUR SEARCH</p>
            </div>
          ) : (
            filteredList.map(entry => {
              const isChecked = selectedMap.has(entry.uid);
              const badgeColor =
                entry.mediaKind === 'movies'
                  ? 'text-yellow-300 border-yellow-400/40 bg-yellow-400/10'
                  : entry.mediaKind === 'series'
                  ? 'text-cyan-300 border-cyan-400/40 bg-cyan-400/10'
                  : 'text-white/70 border-white/25 bg-white/5';
              const shortUnit =
                entry.mediaKind === 'movies' ? 'MOV' : entry.mediaKind === 'series' ? 'SER' : 'CH';

              return (
                <div
                  key={entry.uid}
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleSelect(entry)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleSelect(entry);
                    }
                  }}
                  className={`w-full min-h-[48px] px-3 py-2 rounded-lg border flex items-center justify-between gap-2.5 cursor-pointer select-none transition-all ${
                    isChecked
                      ? 'bg-[#00FF00]/15 border-[#00FF00] text-white'
                      : 'bg-black/50 border-white/10 hover:border-[#00FF00]/40 text-white/80'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {isChecked ? (
                      <CheckSquare className="w-5 h-5 text-[#00FF00] flex-shrink-0" />
                    ) : (
                      <Square className="w-5 h-5 text-white/30 flex-shrink-0" />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] sm:text-xs font-bold uppercase truncate">
                        {entry.name}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[9px] font-mono">
                        <span className={`px-1.5 py-0.2 rounded border font-black uppercase ${badgeColor}`}>
                          {entry.mediaKind === 'movies' ? 'MOVIE' : entry.mediaKind === 'series' ? 'SERIES' : 'LIVE'}
                        </span>
                        <span className="text-white/50 tabular-nums">
                          {entry.count.toLocaleString()} {shortUnit}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <span
                      className={`px-2 py-1 rounded text-[10px] sm:text-xs font-mono font-black tabular-nums border ${
                        isChecked
                          ? 'bg-[#00FF00] text-black border-[#00FF00]'
                          : 'bg-black text-[#00FF00] border-[#00FF00]/40'
                      }`}
                    >
                      ID: {entry.id}
                    </span>
                    <button
                      type="button"
                      onClick={e => handleCopySingleId(e, entry)}
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded border border-white/15 hover:border-[#00FF00] bg-black/60 text-white/60 hover:text-[#00FF00] transition-all"
                      title={`Copy ID ${entry.id}`}
                    >
                      {copiedSingleUid === entry.uid ? (
                        <Check className="w-3.5 h-3.5 text-[#00FF00]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Bottom Copy Bar & Live Output Preview */}
        <div className="p-3 sm:p-4 border-t border-[#00FF00]/30 bg-black/95 space-y-2.5 flex-shrink-0">
          {/* Format Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[9px] font-mono font-bold text-white/55 uppercase">FORMAT:</span>
              <button
                type="button"
                onClick={() => setCopyFormat('raw_lines')}
                className={`min-h-[32px] px-2.5 py-1 rounded text-[9px] font-mono font-black uppercase border transition-all ${
                  copyFormat === 'raw_lines'
                    ? 'bg-[#00FF00] text-black border-[#00FF00]'
                    : 'bg-black text-white/70 border-white/20 hover:border-white/50'
                }`}
              >
                ONLY IDs (NEW LINE)
              </button>
              <button
                type="button"
                onClick={() => setCopyFormat('comma')}
                className={`min-h-[32px] px-2.5 py-1 rounded text-[9px] font-mono font-black uppercase border transition-all ${
                  copyFormat === 'comma'
                    ? 'bg-[#00FF00] text-black border-[#00FF00]'
                    : 'bg-black text-white/70 border-white/20 hover:border-white/50'
                }`}
              >
                COMMA (1263,6373)
              </button>
              <button
                type="button"
                onClick={() => setCopyFormat('id_prefix')}
                className={`min-h-[32px] px-2.5 py-1 rounded text-[9px] font-mono font-black uppercase border transition-all ${
                  copyFormat === 'id_prefix'
                    ? 'bg-[#00FF00] text-black border-[#00FF00]'
                    : 'bg-black text-white/70 border-white/20 hover:border-white/50'
                }`}
              >
                ID - 1263
              </button>
            </div>

            <span className="text-[10px] font-mono font-black text-[#00FF00] tabular-nums">
              SELECTED: {uniqueSelectedIds.length} {uniqueSelectedIds.length === 1 ? 'ID' : 'IDs'}
            </span>
          </div>

          {uniqueSelectedIds.length > 0 && (
            <div className="max-h-20 overflow-y-auto bg-[#080808] border border-[#00FF00]/30 rounded px-3 py-2 text-[10.5px] font-mono text-[#00FF00] whitespace-pre-wrap break-all select-all custom-scrollbar">
              {formattedOutput}
            </div>
          )}

          <button
            type="button"
            onClick={handleCopySelected}
            disabled={uniqueSelectedIds.length === 0}
            className="w-full min-h-[44px] py-2.5 px-4 bg-[#00FF00] hover:bg-[#00FF00]/85 text-black font-black text-xs uppercase tracking-wider rounded shadow-[0_0_15px_rgba(0,255,0,0.35)] flex items-center justify-center gap-2 transition-all disabled:opacity-35 disabled:cursor-not-allowed"
          >
            {copiedAll ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>
              {copiedAll
                ? `COPIED ${uniqueSelectedIds.length} CATEGORY IDs!`
                : uniqueSelectedIds.length > 0
                ? `COPY ${uniqueSelectedIds.length} SELECTED CATEGORY IDs`
                : 'SELECT CATEGORIES ABOVE TO COPY IDs'}
            </span>
          </button>
        </div>
      </motion.div>
    </div>
  );
};
