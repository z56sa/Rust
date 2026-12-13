import type { MangaEntry } from "@/lib/mangaService";
import type { ChapterPage, MangaChapter } from "@/lib/mangaTypes";

// Secondary chapter source. Used only when the primary catalogue has no
// chapters for a title. All requests stay safe-rated and adult genres are
// rejected, and every page is proxied through this site.

const API = "https://api.mangadex.org";
const UA = "RustAnime/1.0 (+https://rust-anime.onrender.com)";
const CACHE_TTL = 60 * 60 * 1000;
const BLOCKED_TAGS = new Set(["ecchi", "hentai", "adult", "smut"]);

type CacheBox = {
  matches: Map<string, { value: string | null; exp: number }>;
  chapters: Map<string, { value: MangaChapter[]; exp: number }>;
  arabic: Map<string, { value: MangaChapter[]; exp: number }>;
  pages: Map<string, { value: ChapterPage[]; exp: number }>;
};

const globalCache = globalThis as unknown as { __rustMangaDexCache?: CacheBox };
const cache: CacheBox =
  globalCache.__rustMangaDexCache ||
  (globalCache.__rustMangaDexCache = {
    matches: new Map(),
    chapters: new Map(),
    arabic: new Map(),
    pages: new Map(),
  });
cache.arabic ||= new Map();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mdFetch(path: string) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(`${API}${path}`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 429) {
        await sleep(2000 * attempt);
        continue;
      }
      if (!res.ok) return null;
      return await res.json();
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

function scoreManga(attributes: Record<string, unknown>, reference: MangaEntry) {
  const references = [reference.title, reference.romaji, reference.nativeTitle].filter(
    (value): value is string => Boolean(value)
  );
  let best = 0;
  for (const candidate of candidateTitles(attributes)) {
    const cand = norm(candidate);
    if (!cand) continue;
    for (const title of references) {
      const ref = norm(title);
      if (!ref) continue;
      const score =
        cand === ref
          ? 1
          : cand.startsWith(ref) || ref.startsWith(cand)
            ? 0.84
            : similarity(candidate, title);
      if (score > best) best = score;
    }
  }
  const candidateYear = Number(attributes.year || 0);
  if (reference.year && candidateYear && Math.abs(Number(reference.year) - candidateYear) > 4) {
    best -= 0.18;
  }
  return best;
}

async function resolveManga(reference: MangaEntry): Promise<string | null> {
  const key = String(reference.id);
  const cached = cache.matches.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  const queries = [reference.title, reference.romaji, reference.nativeTitle].filter(
    (value): value is string => Boolean(value && value.trim())
  );

  let bestId: string | null = null;
  let bestScore = 0;

  for (const query of [...new Set(queries)].slice(0, 3)) {
    const json = await mdFetch(
      `/manga?title=${encodeURIComponent(query)}&limit=5&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&order%5Brelevance%5D=desc`
    );
    const list = (json?.data || []) as Array<{
      id: string;
      attributes: Record<string, unknown>;
    }>;
    for (const row of list) {
      const tags = (row.attributes.tags as Array<{ attributes?: { name?: Record<string, string> } }>) || [];
      const blocked = tags.some((tag) => {
        const name = String(tag?.attributes?.name?.en || "").toLowerCase();
        return BLOCKED_TAGS.has(name);
      });
      if (blocked) continue;
      const score = scoreManga(row.attributes, reference);
      if (score > bestScore) {
        bestScore = score;
        bestId = row.id;
      }
    }
    if (bestScore >= 1) break;
  }

  if (bestScore < 0.6) bestId = null;
  cache.matches.set(key, { value: bestId, exp: Date.now() + CACHE_TTL });
  return bestId;
}

function chapterNumber(value: string) {
  const parsed = Number.parseFloat(String(value || "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function getMangaDexChapters(reference: MangaEntry): Promise<MangaChapter[]> {
  const cached = cache.chapters.get(String(reference.id));
  if (cached && cached.exp > Date.now()) return cached.value;

  const mangaId = await resolveManga(reference);
  if (!mangaId) {
    cache.chapters.set(String(reference.id), { value: [], exp: Date.now() + CACHE_TTL });
    return [];
  }

  const rows: Array<{ id: string; attributes: Record<string, unknown> }> = [];
  for (let page = 0; page < 6; page += 1) {
    const offset = page * 100;
    const json = await mdFetch(
      `/chapter?manga=${mangaId}&translatedLanguage%5B%5D=ar&translatedLanguage%5B%5D=en&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&limit=100&offset=${offset}&order%5Bchapter%5D=asc&includeEmptyPages=0&includeExternalUrl=0`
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
        id: `md_${row.id}`,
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

export async function getMangaDexArabicChapters(reference: MangaEntry): Promise<MangaChapter[]> {
  const key = `ar:${reference.id}`;
  const cached = cache.arabic.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  const mangaId = await resolveManga(reference);
  if (!mangaId) {
    cache.arabic.set(key, { value: [], exp: Date.now() + CACHE_TTL });
    return [];
  }

  const rows: Array<{ id: string; attributes: Record<string, unknown> }> = [];
  for (let page = 0; page < 8; page += 1) {
    const offset = page * 100;
    const json = await mdFetch(
      `/chapter?manga=${mangaId}&translatedLanguage%5B%5D=ar&contentRating%5B%5D=safe&contentRating%5B%5D=suggestive&limit=100&offset=${offset}&order%5Bchapter%5D=asc&includeEmptyPages=0&includeExternalUrl=0`
    );
    const data = (json?.data || []) as Array<{ id: string; attributes: Record<string, unknown> }>;
    rows.push(...data);
    const total = Number(json?.total || 0);
    if (!data.length || offset + data.length >= total) break;
  }

  // Arabic scanlation editions can overlap; keep one chapter per number.
  const byNumber = new Map<string, MangaChapter>();
  for (const row of rows) {
    const attributes = row.attributes || {};
    if (attributes.externalUrl) continue;
    if (String(attributes.translatedLanguage || "") !== "ar") continue;
    const number = String(attributes.chapter || "").trim();
    if (!number) continue;
    if (!Number(attributes.pages || 0)) continue;
    const dedupe = String(chapterNumber(number));
    if (byNumber.has(dedupe)) continue;
    byNumber.set(dedupe, {
      id: `md_${row.id}`,
      chapter: number,
      title: String(attributes.title || ""),
      language: "ar",
    });
  }

  const chapters = [...byNumber.values()].sort(
    (a, b) => chapterNumber(a.chapter) - chapterNumber(b.chapter)
  );
  cache.arabic.set(key, { value: chapters, exp: Date.now() + CACHE_TTL });
  return chapters;
}

function allowedImageHost(host: string) {  return (
    host === "uploads.mangadex.org" ||
    host.endsWith(".mangadex.network") ||
    host.endsWith(".mangadex.org")
  );
}

export async function getMangaDexPages(chapterId: string): Promise<ChapterPage[]> {
  const match = chapterId.match(/^md_([0-9a-f-]{20,})$/i);
  if (!match) return [];
  const id = match[1];
  const cached = cache.pages.get(chapterId);
  if (cached && cached.exp > Date.now()) return cached.value;

  const json = await mdFetch(`/at-home/server/${id}`);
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

  const pages = files.map((file) => ({ url: `${baseUrl}/data/${hash}/${file}` }));
  cache.pages.set(chapterId, { value: pages, exp: Date.now() + CACHE_TTL });
  return pages;
}

export function isMangaDexImage(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && allowedImageHost(url.hostname);
  } catch {
    return false;
  }
}
