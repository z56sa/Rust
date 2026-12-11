import type { MangaEntry } from "@/lib/mangaService";
import type { ChapterPage, MangaChapter } from "@/lib/mangaTypes";

// Chapters are read from a public manga catalogue and served through this site
// only. Visitors stay on rust-anime: the chapter list, reader and images are
// all internal routes. Only safe (non-adult) titles are accepted.

const BASE = "https://mangapill.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CACHE_TTL = 60 * 60 * 1000;
const BLOCKED_GENRES = new Set(["Ecchi", "Hentai", "Adult", "Smut"]);
const ALLOWED_TYPES = new Set(["manga", "manhwa", "manhua", "one-shot", "comic", "webtoon"]);

type MangaPillMatch = {
  path: string;
  title: string;
  year: number | null;
  type: string;
  score: number;
};

type CacheBox = {
  matches: Map<string, { value: MangaPillMatch | null; exp: number }>;
  chapters: Map<string, { value: MangaChapter[]; exp: number }>;
  pages: Map<string, { value: ChapterPage[]; exp: number }>;
};

const globalCache = globalThis as unknown as { __rustMangaPillCache?: CacheBox };
const cache: CacheBox =
  globalCache.__rustMangaPillCache ||
  (globalCache.__rustMangaPillCache = {
    matches: new Map(),
    chapters: new Map(),
    pages: new Map(),
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function htmlFetch(url: string): Promise<string | null> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 429 || res.status === 503) {
        await sleep(2000 * attempt);
        continue;
      }
      if (!res.ok) return null;
      return await res.text();
    } catch {
      await sleep(1000 * attempt);
    }
  }
  return null;
}

const NUMERALS: Record<string, string> = {
  ichi: "1",
  ni: "2",
  san: "3",
  yon: "4",
  shi: "4",
  go: "5",
  roku: "6",
  nana: "7",
  shichi: "7",
  hachi: "8",
  kyuu: "9",
  ku: "9",
  juu: "10",
};

const norm = (value: string) =>
  String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .replace(/\b(the|a|an|season|part|cour|tv|ova|ona|movie|special|specials)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((token) => NUMERALS[token] || token)
    .join(" ");

const tokens = (value: string) => new Set(norm(value).split(" ").filter(Boolean));

function similarity(a: string, b: string) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return inter / (A.size + B.size - inter);
}

function parseSearchCards(html: string) {
  const cards: Array<MangaPillMatch & { genres: string[] }> = [];
  const seen = new Set<string>();
  const parts = html.split('href="/manga/');
  for (let i = 1; i < parts.length; i += 1) {
    const part = parts[i];
    const path = `/manga/${part.slice(0, part.indexOf('"'))}`;
    if (!path || path === "/manga/") continue;
    const block = part.slice(0, 2600);
    const title = (block.match(/line-clamp-2">([^<]+)</) || [])[1];
    if (!title) continue;
    if (seen.has(path)) continue;
    seen.add(path);
    const yearMatch = block.match(/bg-orange-500[^>]*>(\d{4})</);
    const typeMatch = block.match(/bg-(?:purple|blue|pink|indigo|red)-500[^>]*>([^<]+)</);
    const genres = [...block.matchAll(/bg-card rounded px-1\.5">([^<]+)</g)].map((m) => m[1]);
    cards.push({
      path,
      title: title.trim(),
      year: yearMatch ? Number(yearMatch[1]) : null,
      type: (typeMatch?.[1] || "").trim().toLowerCase(),
      score: 0,
      genres,
    });
  }
  return cards;
}

function titleCandidates(reference: MangaEntry) {
  return [reference.title, reference.romaji].filter(
    (value): value is string => Boolean(value && /[a-z]/i.test(value))
  );
}

function candidateScore(card: MangaPillMatch, reference: MangaEntry) {
  const titles = titleCandidates(reference);
  let titleScore = 0;
  for (const title of titles) {
    const cand = norm(card.title);
    const ref = norm(title);
    if (!cand || !ref) continue;
    if (cand === ref) titleScore = 1;
    else if (cand.startsWith(ref) || ref.startsWith(cand)) {
      titleScore = Math.max(titleScore, 0.86);
    } else {
      titleScore = Math.max(titleScore, similarity(card.title, title));
    }
  }

  const referenceYear = Number(reference.year || 0);
  const cardYear = Number(card.year || 0);
  if (referenceYear && cardYear && Math.abs(referenceYear - cardYear) > 4) {
    titleScore -= 0.18;
  }

  if (card.type && !ALLOWED_TYPES.has(card.type)) titleScore -= 0.4;
  return titleScore;
}

function queryVariants(reference: MangaEntry) {
  const raw = titleCandidates(reference);
  const cleaned = raw.map((title) =>
    title
      .replace(/[!?！？。．:：;؛,،]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
  const withoutArticle = cleaned.map((title) => title.replace(/^the\s+/i, ""));
  const shortened = cleaned.map((title) => title.split(" ").slice(0, 4).join(" "));
  return [
    ...new Set(
      [...raw, ...cleaned, ...withoutArticle, ...shortened].filter((title) => title.length > 1)
    ),
  ].slice(0, 5);
}

async function resolveManga(reference: MangaEntry): Promise<MangaPillMatch | null> {
  const key = String(reference.id);
  const cached = cache.matches.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  let best: MangaPillMatch | null = null;
  let bestScore = 0;

  for (const query of queryVariants(reference)) {
    const html = await htmlFetch(`${BASE}/search?q=${encodeURIComponent(query)}&type=`);
    if (!html) continue;
    const cards = parseSearchCards(html).filter(
      (card) => !card.genres.some((genre) => BLOCKED_GENRES.has(genre))
    );
    for (const card of cards) {
      const score = candidateScore(card, reference);
      if (score > bestScore) {
        bestScore = score;
        best = { path: card.path, title: card.title, year: card.year, type: card.type, score };
      }
    }
    if (bestScore >= 1) break;
    await sleep(350);
  }

  // Avoid attaching the wrong manga: an exact title is trusted, a fuzzy match
  // needs a strong overlap. The caller falls back to another source otherwise.
  if (bestScore < 0.62) best = null;
  cache.matches.set(key, { value: best, exp: Date.now() + CACHE_TTL });
  return best;
}

function chapterNumberFromPath(path: string) {
  const match = path.match(/chapter[-_ ]?([0-9]+(?:\.[0-9]+)?)/i);
  if (match) return Number(match[1]);
  const tail = path.match(/([0-9]+(?:\.[0-9]+)?)\/?$/);
  return tail ? Number(tail[1]) : null;
}

export async function getMangaPillChapters(reference: MangaEntry): Promise<MangaChapter[]> {
  const key = String(reference.id);
  const cached = cache.chapters.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  const match = await resolveManga(reference);
  if (!match) {
    cache.chapters.set(key, { value: [], exp: Date.now() + CACHE_TTL });
    return [];
  }

  const html = await htmlFetch(`${BASE}${match.path}`);
  if (!html) {
    cache.chapters.set(key, { value: [], exp: Date.now() + CACHE_TTL });
    return [];
  }

  const byNumber = new Map<number, MangaChapter>();
  for (const matchChapter of html.matchAll(/href="\/chapters\/([^/"]+)\/([^"]+)"/g)) {
    const code = matchChapter[1];
    const slug = matchChapter[2];
    const number = chapterNumberFromPath(slug);
    if (number === null || !Number.isFinite(number)) continue;
    if (!byNumber.has(number)) {
      byNumber.set(number, {
        id: `mp_${code}`,
        chapter: String(number),
        title: "",
        language: "en",
      });
    }
  }

  const chapters = [...byNumber.values()].sort(
    (a, b) => Number(a.chapter) - Number(b.chapter)
  );
  cache.chapters.set(key, { value: chapters, exp: Date.now() + CACHE_TTL });
  return chapters;
}

export async function getMangaPillPages(chapterId: string): Promise<ChapterPage[]> {
  const match = chapterId.match(/^mp_([A-Za-z0-9-]+)$/);
  if (!match) return [];
  const code = match[1];
  const cached = cache.pages.get(chapterId);
  if (cached && cached.exp > Date.now()) return cached.value;

  const html = await htmlFetch(`${BASE}/chapters/${code}`);
  if (!html) return [];

  const urls = [...html.matchAll(/<img[^>]+(?:src|data-src)="([^"]+)"/g)]
    .map((entry) => entry[1])
    .filter((url) => /^https:\/\/.+\/file\/mangap\//.test(url));

  const pages = [...new Set(urls)].map((url) => ({ url }));
  cache.pages.set(chapterId, { value: pages, exp: Date.now() + CACHE_TTL });
  return pages;
}

export function isMangaPillImage(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return false;
    const host = url.hostname;
    return (
      host === "cdn.readdetectiveconan.com" ||
      host.endsWith(".readdetectiveconan.com") ||
      host === "mangapill.com" ||
      host.endsWith(".mangapill.com")
    );
  } catch {
    return false;
  }
}
