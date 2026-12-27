import { XtreamCategory, XtreamSeries, XtreamSeriesInfo, XtreamStream } from '../types';

export type MessageStyle = 'vip_whatsapp' | 'clean';

export interface EpisodeUpdateSummary {
  /** Episodes added within the selected cutoff window */
  addedCount: number;
  /** Compact formatted label e.g. "Ep 5, 6", "S02 Ep 23", "Ep 1–8" */
  label: string;
  /** True when the Xtream panel exposed per-episode timestamps */
  hasTimestamps: boolean;
}

/**
 * Extracts a numeric epoch timestamp (in milliseconds) from any Xtream item or episode.
 */
export function parseXtreamTimestampMs(item: any): number {
  if (!item) return 0;

  const candidates = [
    item.last_modified,
    item.added,
    item.info?.added,
    item.info?.last_modified,
    item.releaseDate,
    item.release_date,
    item.info?.release_date,
    item.info?.releasedate,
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

      if (/^\d+$/.test(trimmed)) {
        const num = parseInt(trimmed, 10);
        if (num > 0) {
          return num < 10000000000 ? num * 1000 : num;
        }
      }

      const parsed = Date.parse(trimmed.replace(' ', 'T'));
      if (!isNaN(parsed) && parsed > 0) return parsed;

      const d = new Date(trimmed).getTime();
      if (!isNaN(d) && d > 0) return d;
    }
  }

  return 0;
}

/**
 * Compresses sorted unique episode numbers into compact ranges (e.g. [1,2,3,4,7] -> "1–4, 7").
 */
function formatEpisodeRanges(nums: number[]): string {
  const sorted = Array.from(new Set(nums.filter(n => Number.isFinite(n) && n > 0))).sort((a, b) => a - b);
  if (sorted.length === 0) return '';

  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `${start}` : end === start + 1 ? `${start}, ${end}` : `${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `${start}` : end === start + 1 ? `${start}, ${end}` : `${start}–${end}`);
  return ranges.join(', ');
}

function padSeason(s: number): string {
  return s < 10 ? `S0${s}` : `S${s}`;
}

/**
 * Analyzes a series' episodes from get_series_info and returns compact labels
 * matching the VIP WhatsApp format (e.g. "Ep 5, 6", "S02 Ep 23", "Ep 1–8").
 */
export function summarizeRecentEpisodes(info: XtreamSeriesInfo | null | undefined, cutoffMs: number): EpisodeUpdateSummary {
  if (!info || !info.episodes || typeof info.episodes !== 'object') {
    return { addedCount: 0, label: '', hasTimestamps: false };
  }

  const allEpisodes: { season: number; epNum: number; ts: number }[] = [];
  let anyTimestamp = false;

  for (const [seasonKey, epList] of Object.entries(info.episodes)) {
    if (!Array.isArray(epList)) continue;
    const fallbackSeason = parseInt(seasonKey, 10) || 1;

    for (const ep of epList as any[]) {
      const season = parseInt(String(ep?.season ?? fallbackSeason), 10) || fallbackSeason;
      const epNum = parseInt(String(ep?.episode_num ?? 0), 10) || 0;
      const ts = parseXtreamTimestampMs(ep);
      if (ts > 0) anyTimestamp = true;
      allEpisodes.push({ season, epNum, ts });
    }
  }

  if (allEpisodes.length === 0) {
    return { addedCount: 0, label: '', hasTimestamps: false };
  }

  const uniqueSeasonsCount = new Set(allEpisodes.map(e => e.season)).size;

  // Primary path: panel provides per-episode added/last_modified timestamps
  if (anyTimestamp) {
    const recentEps = allEpisodes.filter(e => e.ts >= cutoffMs);
    if (recentEps.length > 0) {
      const bySeason = new Map<number, number[]>();
      for (const ep of recentEps) {
        if (ep.epNum <= 0) continue;
        const arr = bySeason.get(ep.season) || [];
        arr.push(ep.epNum);
        bySeason.set(ep.season, arr);
      }

      const seasonNums = Array.from(bySeason.keys()).sort((a, b) => a - b);
      if (seasonNums.length === 0) {
        return {
          addedCount: recentEps.length,
          label: `${recentEps.length} New Ep`,
          hasTimestamps: true
        };
      }

      const parts = seasonNums.map(sn => {
        const rangeText = formatEpisodeRanges(bySeason.get(sn) || []);
        if (uniqueSeasonsCount > 1 || sn > 1) {
          return `${padSeason(sn)} Ep ${rangeText}`;
        }
        return `Ep ${rangeText}`;
      });

      return {
        addedCount: recentEps.length,
        label: parts.join(', '),
        hasTimestamps: true
      };
    }

    // Timestamps exist but none fell strictly inside cutoff -> show latest episode
    const latestEp = allEpisodes.reduce((best, cur) => {
      if (cur.ts !== best.ts) return cur.ts > best.ts ? cur : best;
      if (cur.season !== best.season) return cur.season > best.season ? cur : best;
      return cur.epNum > best.epNum ? cur : best;
    }, allEpisodes[0]);

    if (latestEp && latestEp.epNum > 0) {
      const latestLabel =
        uniqueSeasonsCount > 1 || latestEp.season > 1
          ? `${padSeason(latestEp.season)} Ep ${latestEp.epNum}`
          : `Ep ${latestEp.epNum}`;
      return { addedCount: 0, label: latestLabel, hasTimestamps: true };
    }
  }

  // Fallback path: panel does not expose per-episode timestamps -> show highest season/episode
  const highestEp = allEpisodes.reduce((best, cur) => {
    if (cur.season !== best.season) return cur.season > best.season ? cur : best;
    return cur.epNum > best.epNum ? cur : best;
  }, allEpisodes[0]);

  if (highestEp && highestEp.epNum > 0) {
    const label =
      uniqueSeasonsCount > 1 || highestEp.season > 1
        ? `${padSeason(highestEp.season)} Ep ${highestEp.epNum}`
        : `Ep ${highestEp.epNum}`;
    return { addedCount: 0, label, hasTimestamps: false };
  }

  return { addedCount: 0, label: `${allEpisodes.length} Ep`, hasTimestamps: false };
}

export interface BuildUpdateMessageParams {
  hours: number;
  movies: XtreamStream[];
  series: XtreamSeries[];
  vodCats: XtreamCategory[];
  seriesCats: XtreamCategory[];
  episodeSummaries: Map<number, EpisodeUpdateSummary>;
  includeMovies: boolean;
  includeSeries: boolean;
  includeCategory: boolean;
  includeEpisodes: boolean;
  useDragonBranding: boolean;
  brandName: string;
  messageStyle?: MessageStyle;
  whatsappBold?: boolean;
  extraSpacing?: boolean;
}

const DIVIDER = '━━━━━━━━━━━━━━━━━━━━';

export function buildRecentUpdateMessage({
  hours,
  movies,
  series,
  vodCats,
  seriesCats,
  episodeSummaries,
  includeMovies,
  includeSeries,
  includeCategory,
  includeEpisodes,
  useDragonBranding,
  brandName,
  messageStyle = 'vip_whatsapp',
  whatsappBold = true,
  extraSpacing = false
}: BuildUpdateMessageParams): string {
  const vodCatMap = new Map<string, string>();
  vodCats.forEach(c => vodCatMap.set(String(c.category_id), c.category_name.trim()));

  const seriesCatMap = new Map<string, string>();
  seriesCats.forEach(c => seriesCatMap.set(String(c.category_id), c.category_name.trim()));

  const fmtBold = (text: string) => (whatsappBold ? `*${text}*` : text);

  const windowTitle =
    hours >= 24 && hours % 24 === 0
      ? hours === 24
        ? '24 HOURS CONTENT UPDATE'
        : `${hours / 24} DAYS (${hours}H) CONTENT UPDATE`
      : `${hours} HOURS CONTENT UPDATE`;

  const cleanBrand = (brandName || 'DRAGON').trim().toUpperCase();
  const serviceTitle = useDragonBranding ? `${cleanBrand} 4K OTT` : 'CONTENT UPDATE';
  const itemJoiner = extraSpacing ? '\n\n' : '\n';

  const hasMovies = includeMovies && movies.length > 0;
  const hasSeries = includeSeries && series.length > 0;
  const hasContent = hasMovies || hasSeries;

  const formatMovieLines = () =>
    movies.map((m, idx) => {
      const name = (m.name || 'Untitled Movie').trim();
      const cat = vodCatMap.get(String(m.category_id)) || '';
      if (includeCategory && cat) {
        return `${idx + 1}. ${name} — ${cat.toUpperCase()}`;
      }
      return `${idx + 1}. ${name}`;
    });

  const formatSeriesLines = () =>
    series.map((s, idx) => {
      const name = (s.name || 'Untitled Series').trim();
      const cat = seriesCatMap.get(String(s.category_id)) || (s.genre || '').trim();
      const epInfo = includeEpisodes ? episodeSummaries.get(Number(s.series_id)) : undefined;

      const segments: string[] = [`${idx + 1}. ${name}`];
      if (includeCategory && cat) {
        segments.push(`— ${cat.toUpperCase()}`);
      }
      if (includeEpisodes && epInfo?.label) {
        segments.push(`(${epInfo.label})`);
      }
      return segments.join(' ');
    });

  // CLEAN MINIMAL STYLE
  if (messageStyle === 'clean') {
    const blocks: string[] = [];
    blocks.push(
      useDragonBranding
        ? `${fmtBold(`${cleanBrand} 4K OTT`)} — ${windowTitle}`
        : fmtBold(windowTitle)
    );

    if (hasMovies) {
      blocks.push([
        fmtBold(`MOVIES ADDED (${movies.length})`),
        formatMovieLines().join(itemJoiner)
      ].join('\n\n'));
    }

    if (hasSeries) {
      blocks.push([
        fmtBold(`WEB SERIES & EPISODES (${series.length})`),
        formatSeriesLines().join(itemJoiner)
      ].join('\n\n'));
    }

    if (!hasContent) {
      blocks.push(`No movies or web series found in the last ${hours} hours.`);
    }

    return blocks.join('\n\n');
  }

  // VIP WHATSAPP STYLE (Matches user's Dragon 4K OTT inspiration with crisp spacing)
  const blocks: string[] = [];

  // Header Block
  const headerLines: string[] = [
    useDragonBranding
      ? `🐉🔥 ${fmtBold(serviceTitle)}`
      : `📢 ${fmtBold(windowTitle)}`,
    DIVIDER,
    '',
    ...(useDragonBranding
      ? [
          `✨ ${fmtBold(windowTitle)}`,
          '🎬 Fresh Entertainment • Latest Additions',
          'Your entertainment collection keeps growing! ❤️'
        ]
      : [
          '🎬 Fresh Entertainment • Latest Additions',
          'Your entertainment collection keeps growing!'
        ])
  ];
  blocks.push(headerLines.join('\n'));

  // Movies Block
  if (hasMovies) {
    blocks.push(
      [
        DIVIDER,
        `🎬 ${fmtBold(`MOVIES ADDED — ${movies.length}`)}`,
        DIVIDER
      ].join('\n')
    );
    blocks.push(formatMovieLines().join(itemJoiner));
  }

  // Web Series Block
  if (hasSeries) {
    blocks.push(
      [
        DIVIDER,
        `📺 ${fmtBold(`WEB SERIES & EPISODES — ${series.length}`)}`,
        DIVIDER
      ].join('\n')
    );
    blocks.push(formatSeriesLines().join(itemJoiner));
  }

  if (!hasContent) {
    blocks.push(
      [
        DIVIDER,
        `No movies or web series found in the last ${hours} hours.`
      ].join('\n')
    );
  }

  // Footer Block
  if (hasContent) {
    const footerLines = useDragonBranding
      ? [
          DIVIDER,
          '',
          `🐉 ${fmtBold(serviceTitle)}`,
          '💎 Premium Entertainment • Fresh Updates',
          '🔥 Enjoy Your Favourite Content in Ultra HD 4K!',
          `❤️ Thank You for Choosing ${serviceTitle}!`
        ]
      : [
          DIVIDER,
          '',
          '💎 Fresh Updates • Enjoy Watching!'
        ];
    blocks.push(footerLines.join('\n'));
  }

  return blocks.join('\n\n');
}
