import type { MangaEntry } from "@/lib/mangaService";

// MangaDex is used as the chapter source only. The reader, chapter list and
// images are all served from this site through our own routes, so the visitor
// never leaves rust-anime. Only "safe" titles are requested.

const API = "https://api.mangadex.org";
const UA = "RustAnime/1.0 (+https://rust-anime.onrender.com)";
const CACHE_TTL = 60 * 60 * 1000;

export type MangaChapter = {
  id: string;
  chapter: string;
  title: string;
  language: string;
  pages: number;
};

export type ChapterPage = {
  url: string;
  width?: number;
  height?: number;
};

type CacheBox = {
  matches: Map<string, { value: string | null; exp: number }>;
  chapters: Map<string, { value: MangaChapter[]; exp: number }>;
  pages: Map<string, { value: ChapterPage[]; exp: number }>;
};

const globalCache = globalThis as unknown as { __rustMangaCache?: CacheBox };
const cache: CacheBox =
  globalCache.__rustMangaCache ||
  (globalCache.__rustMangaCache = {
    matches: new Map(),
    chapters: new Map(),
    pages: new Map(),
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mdFetch(path: string) {
  let lastStatus = 0;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(`${API}${path}`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(15000),
      });
      lastStatus = res.status;
      if (res.status === 429) {
        await sleep(2500 * attempt);
        continue;
      }
      if (!res.ok) return null;
      return await res.json();
    } catch {
      await sleep(1200 * attempt);
    }
  }
  if (lastStatus === 429) return null;
  return null;
}

const norm = (value: string) =>
  String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .replace(/\b(the|a|an|season|part|cour|tv|ova|ona|movie|special|specials)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const tokens = (value: string) => new Set(norm(value).split(" ").filter(Boolean));

function similarity(a: string, b: string) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return inter / (A.size + B.size - inter);
}

function candidateTitles(attributes: Record<string, unknown>): string[] {
  const out: string[] = [];
  const title = attributes.title as Record<string, string> | undefined;
  if (title) out.push(...Object.values(title));
  const alt = attributes.altTitles as Array<Record<string, string>> | undefined;
  if (Array.isArray(alt)) {
    for (const entry of alt) out.push(...Object.values(entry));
  }
  return [...new Set(out.filter(Boolean))];
}

function scoreManga(attributes: Record<string, unknown>, titles: string[], year?: number | null) {
  let best = 0;
  const candidates = candidateTitles(attributes);
  for (const reference of titles.filter(Boolean)) {
    const ref = norm(reference);
    if (!ref) continue;
    for (const candidate of candidates) {
      const cand = norm(candidate);
      if (!cand) continue;
      const score = cand === ref ? 1 : similarity(candidate, reference);
      if (score > best) best = score;
    }
  }
  const candidateYear = Number(attributes.year || 0);
  if (year && candidateYear && Math.abs(Number(year) - candidateYear) > 2) {
    best -= 0.2;
  }
  return best;
}

async function searchMangaDex(reference: MangaEntry): Promise<string | null> {
  const cacheKey = String(reference.id);
  const cached = cache.matches.get(cacheKey);
  if (cached && cached.exp > Date.now()) return cached.value;

  const queries = [reference.title, reference.romaji, reference.nativeTitle].filter(
    (value): value is string => Boolean(value && value.trim())
  );

  let bestId: string | null = null;
  let bestScore = 0;

  for (const query of queries.slice(0, 2)) {
    const json = await mdFetch(
      `/manga?title=${encodeURIComponent(query)}&limit=10&contentRating%5B%5D=safe&order%5Brelevance%5D=desc`
    );
    const list = (json?.data || []) as Array<{
      id: string;
      attributes: Record<string, unknown>;
    }>;
    for (const row of list) {
      const score = scoreManga(
        row.attributes,
        [reference.title, reference.romaji, reference.nativeTitle].filter(Boolean) as string[],
        reference.year
      );
      if (score > bestScore) {
        bestScore = score;
        bestId = row.id;
      }
    }
    if (bestScore >= 0.9) break;
  }

  if (bestScore < 0.55) bestId = null;
  cache.matches.set(cacheKey, { value: bestId, exp: Date.now() + CACHE_TTL });
  return bestId;
}

function chapterNumber(value: string) {
  const parsed = Number.parseFloat(String(value || "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function getMangaChapters(reference: MangaEntry): Promise<MangaChapter[]> {
  const cached = cache.chapters.get(String(reference.id));
  if (cached && cached.exp > Date.now()) return cached.value;

  const mangaId = await searchMangaDex(reference);
  if (!mangaId) {
    cache.chapters.set(String(reference.id), { value: [], exp: Date.now() + CACHE_TTL });
    return [];
  }

  const rows: Array<{ id: string; attributes: Record<string, unknown> }> = [];
  for (let page = 0; page < 5; page += 1) {
    const offset = page * 100;
    const json = await mdFetch(
      `/chapter?manga=${mangaId}&translatedLanguage%5B%5D=ar&translatedLanguage%5B%5D=en&contentRating%5B%5D=safe&limit=100&offset=${offset}&order%5Bchapter%5D=asc&includeEmptyPages=0&includeExternalUrl=0`
    );
    const data = (json?.data || []) as Array<{ id: string; attributes: Record<string, unknown> }>;
    rows.push(...data);
    const total = Number(json?.total || 0);
    if (!data.length || offset + data.length >= total) break;
  }

  // One entry per chapter number: Arabic scanlation first, then English.
  const byNumber = new Map<string, MangaChapter & { rank: number }>();
  for (const row of rows) {
    const attributes = row.attributes || {};
    if (attributes.externalUrl) continue;
    const number = String(attributes.chapter || "").trim();
    if (!number) continue;
    const pages = Number(attributes.pages || 0);
    if (!pages) continue;
    const language = String(attributes.translatedLanguage || "");
    if (language !== "ar" && language !== "en") continue;
    const rank = language === "ar" ? 0 : 1;
    const key = String(chapterNumber(number));
    const existing = byNumber.get(key);
    if (!existing || rank < existing.rank) {
      byNumber.set(key, {
        id: row.id,
        chapter: number,
        title: String(attributes.title || ""),
        language,
        pages,
        rank,
      });
    }
  }

  const chapters = [...byNumber.values()]
    .sort((a, b) => chapterNumber(a.chapter) - chapterNumber(b.chapter))
    .map(({ rank, ...chapter }) => chapter);

  cache.chapters.set(String(reference.id), { value: chapters, exp: Date.now() + CACHE_TTL });
  return chapters;
}

function allowedImageHost(host: string) {
  return (
    host === "uploads.mangadex.org" ||
    host.endsWith(".mangadex.network") ||
    host.endsWith(".mangadex.org")
  );
}

export async function getChapterPages(chapterId: string): Promise<ChapterPage[]> {
  if (!/^[0-9a-f-]{20,}$/i.test(chapterId)) return [];
  const cached = cache.pages.get(chapterId);
  if (cached && cached.exp > Date.now()) return cached.value;

  const json = await mdFetch(`/at-home/server/${chapterId}`);
  const baseUrl = String(json?.baseUrl || "");
  const hash = String(json?.chapter?.hash || "");
  const files = (json?.chapter?.data || []) as string[];
  if (!baseUrl || !hash || !files.length) return [];

  let host = "";
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    return [];
  }
  if (!allowedImageHost(host)) return [];

  const pages = files.map((file) => ({
    url: `${baseUrl}/data/${hash}/${file}`,
  }));
  cache.pages.set(chapterId, { value: pages, exp: Date.now() + CACHE_TTL });
  return pages;
}

export function isAllowedMangaImage(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && allowedImageHost(url.hostname);
  } catch {
    return false;
  }
}

export const MANGA_USER_AGENT = UA;
