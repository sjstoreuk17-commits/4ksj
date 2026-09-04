/**
 * Title Grouping & Normalization Utility
 * Extracts canonical root titles for movies & series to group multi-language,
 * multi-audio, and encode variants (e.g. "The Runner (2026) (Hindi)", "The Runner (Turkish)", "The Runner (2026)")
 * so they are rendered sequentially in posters and never split across multi-part pages.
 */

export function extractBaseTitle(rawName: string): string {
  if (!rawName || typeof rawName !== 'string') return '';

  let name = rawName.trim();

  // 1. Remove leading provider or language bracket/prefix tags
  // Examples: "|HIN| ", "[HIN] ", "HIN - ", "[TUR] ", "[TAM] ", "[Netflix] "
  name = name.replace(/^(?:\[[A-Za-z0-9_ -]+\]|\([A-Za-z0-9_ -]+\)|\|[A-Za-z0-9_ -]+\|)\s*[-:]?\s*/, (match) => {
    const inner = match.replace(/[[\]()|]/g, '').trim().toLowerCase();
    const isKnownTag = /^(hin|hindi|eng|english|urd|urdu|tam|tamil|tel|telugu|mal|malayalam|kan|kannada|pun|punjabi|ben|bengali|mar|marathi|guj|gujarati|tur|turkish|kor|korean|jap|japanese|chi|chinese|spa|spanish|fre|french|ger|german|ita|italian|rus|russian|ara|arabic|netflix|amazon|prime|hotstar|zee5|sonyliv|jiocinema|apple|disney|hulu|max|voot)$/i.test(inner);
    return isKnownTag ? '' : match;
  });

  // Also remove prefixes like "HIN - ", "TUR - ", "ENG - "
  name = name.replace(/^(?:hin|hindi|eng|english|urd|urdu|tam|tamil|tel|telugu|mal|malayalam|kan|kannada|pun|punjabi|tur|turkish|kor|korean|jap|japanese)\s*[-:]\s*/i, '');

  // 2. Remove trailing or bracketed / parenthesized language, audio, quality, year, and release tags
  // e.g. "(Hindi)", "(2026)", "[4K]", "(Turkish)", "(Dual Audio)", "[1080p]", "(Tamil Dubbed)"
  name = name.replace(/(\[[^\]]*\]|\([^)]*\)|\{[^}]*\})/g, (match) => {
    const inner = match.slice(1, -1).trim().toLowerCase();
    const isYear = /^(19\d\d|20\d\d)$/.test(inner);
    const hasKnownWord = /(hindi|english|urdu|tamil|telugu|malayalam|kannada|punjabi|bengali|marathi|gujarati|bhojpuri|turkish|korean|japanese|chinese|spanish|french|german|italian|russian|arabic|thai|indonesian|vietnamese|portuguese|dual|multi|dubbed|subbed|sub|audio|clean|theatre|line|4k|uhd|2160p|1080p|720p|480p|fhd|hd|hevc|x265|x264|hdr|dolby|web|bluray|brrip|rip|cam|camrip|hdcam|netflix|amazon|prime|hotstar|zee5|sonyliv|apple)/i.test(inner);
    
    if (isYear || hasKnownWord) {
      return '';
    }
    // Short language codes inside brackets like [HIN], [TUR], [TEL], [ENG]
    if (/^[a-z0-9\s_-]{1,8}$/i.test(inner) && /(hin|eng|tam|tel|mal|tur|kor|jap|4k|hd|fhd|hq)/i.test(inner)) {
      return '';
    }
    return match;
  });

  // 3. Remove known standalone words (case-insensitive) anywhere in string
  const standaloneRegex = /\b(hindi|english|urdu|tamil|telugu|malayalam|kannada|punjabi|bengali|marathi|gujarati|bhojpuri|turkish|korean|japanese|chinese|spanish|french|german|italian|russian|arabic|dual[- ]?audio|multi[- ]?audio|multi-audio|dual-audio|multiaudio|dualaudio|dubbed|subbed|original[- ]?audio|org[- ]?audio|clean[- ]?audio|theatre[- ]?print|line[- ]?audio|4k|uhd|2160p|1080p|720p|480p|fhd|hd|hevc|x265|x264|10bit|8bit|hdr10\+?|hdr|web-?dl|bluray|brrip|bdrip|dvdrip|camrip|cam|hdcam|predvd|hdts|proper|repack|extended|unrated)\b/gi;
  name = name.replace(standaloneRegex, '');

  // 4. Remove standalone year (e.g. "The Runner 2026") only if meaningful text remains
  const nameWithoutYear = name.replace(/\b(19\d\d|20\d\d)\b/g, '').trim();
  if (nameWithoutYear.length > 1) {
    name = nameWithoutYear;
  }

  // 5. Clean up symbols, punctuation, and extra spaces
  name = name
    .replace(/[._\-–—:|/\\()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  // If cleaning wiped out everything, fallback to raw lowercase
  return name || rawName.trim().toLowerCase();
}

export interface TitleGroup<T> {
  baseTitle: string;
  items: T[];
  maxTs: number;
}

/**
 * Groups items by their normalized root title and sorts groups by newest timestamp first.
 * Within each group, items (variants) are kept strictly contiguous.
 */
export function groupItemsByBaseTitle<T>(
  items: T[],
  getName: (item: T) => string,
  getTimestamp: (item: T) => number
): TitleGroup<T>[] {
  const groupMap = new Map<string, { baseTitle: string; items: T[]; maxTs: number }>();

  for (const item of items) {
    const rawName = getName(item) || '';
    const base = extractBaseTitle(rawName);
    const ts = getTimestamp(item) || 0;

    let group = groupMap.get(base);
    if (!group) {
      group = { baseTitle: base, items: [], maxTs: ts };
      groupMap.set(base, group);
    }
    group.items.push(item);
    if (ts > group.maxTs) {
      group.maxTs = ts;
    }
  }

  // Sort groups by newest maxTs first
  const sortedGroups = Array.from(groupMap.values()).sort((a, b) => b.maxTs - a.maxTs);

  // Within each group, sort variants by timestamp descending or by title
  for (const group of sortedGroups) {
    group.items.sort((a, b) => {
      const tsA = getTimestamp(a) || 0;
      const tsB = getTimestamp(b) || 0;
      if (tsB !== tsA) return tsB - tsA;
      return (getName(a) || '').localeCompare(getName(b) || '');
    });
  }

  return sortedGroups;
}

/**
 * Returns a flattened array where all variants of the same base title are clustered sequentially.
 */
export function sequenceItemsWithGrouping<T>(
  items: T[],
  getName: (item: T) => string,
  getTimestamp: (item: T) => number
): { sequencedItems: T[]; groups: TitleGroup<T>[] } {
  const groups = groupItemsByBaseTitle(items, getName, getTimestamp);
  const sequencedItems: T[] = [];
  for (const group of groups) {
    sequencedItems.push(...group.items);
  }
  return { sequencedItems, groups };
}

/**
 * Smart Chunking: Partitions items into pages/parts of approximately `targetChunkSize` (e.g. 12)
 * guaranteeing that NO movie's variants are split across page boundaries!
 * If a movie has 6 variants, all 6 variants are kept together on the same page.
 */
export function smartChunkGroupedItems<T>(
  items: T[],
  getName: (item: T) => string,
  getTimestamp: (item: T) => number,
  targetChunkSize: number = 12
): T[][] {
  if (items.length === 0) return [];
  if (targetChunkSize <= 0) targetChunkSize = 12;

  const groups = groupItemsByBaseTitle(items, getName, getTimestamp);
  const chunks: T[][] = [];
  let currentChunk: T[] = [];

  for (const group of groups) {
    const groupItems = group.items;

    // If current chunk is empty, add the group
    if (currentChunk.length === 0) {
      currentChunk.push(...groupItems);
      // If group itself already satisfies or exceeds targetChunkSize, seal it
      if (currentChunk.length >= targetChunkSize) {
        chunks.push(currentChunk);
        currentChunk = [];
      }
      continue;
    }

    const totalWithGroup = currentChunk.length + groupItems.length;

    if (totalWithGroup <= targetChunkSize) {
      // Group fits on current page without exceeding target
      currentChunk.push(...groupItems);
      if (currentChunk.length >= targetChunkSize) {
        chunks.push(currentChunk);
        currentChunk = [];
      }
    } else {
      // Adding this group would exceed targetChunkSize.
      // Seal current page and start a fresh page with this group to prevent splitting variants!
      chunks.push(currentChunk);
      currentChunk = [...groupItems];

      // If this group alone fills or exceeds targetChunkSize, seal it immediately
      if (currentChunk.length >= targetChunkSize) {
        chunks.push(currentChunk);
        currentChunk = [];
      }
    }
  }

  // Push remainder chunk if any items remain
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  return chunks;
}
