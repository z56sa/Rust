import type { MangaEntry } from "@/lib/mangaService";
import type { ChapterPage, MangaChapter } from "@/lib/mangaTypes";

// Arabic scanlation source (3asq.online). Listings are loaded through the
// site's own ajax endpoint, images live on the same host and are proxied
// through rust-anime so the visitor never leaves the site.

const BASE = "https://3asq.online";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CACHE_TTL = 60 * 60 * 1000;
const BLOCKED_GENRES = new Set(["ecchi", "hentai", "adult", "smut"]);

type Match = { path: string; title: string; score: number };

type CacheBox = {
  matches: Map<string, { value: Match[]; exp: number }>;
  chapters: Map<string, { value: MangaChapter[]; exp: number }>;
  pages: Map<string, { value: ChapterPage[]; exp: number }>;
};

const globalCache = globalThis as unknown as { __rustAsqCache?: CacheBox };
const cache: CacheBox =
  globalCache.__rustAsqCache ||
  (globalCache.__rustAsqCache = {
    matches: new Map(),
    chapters: new Map(),
    pages: new Map(),
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchText(
  url: string,
  init?: { method?: string; accept?: string; referer?: string }
): Promise<string | null> {
  const headers: Record<string, string> = {
    "User-Agent": UA,
    Accept: init?.accept || "text/html,application/xhtml+xml",
    Referer: init?.referer || `${BASE}/manga/`,
  };
  if (init?.method === "POST") headers["X-Requested-With"] = "XMLHttpRequest";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: init?.method || "GET",
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      });
      if (res.status === 429 || res.status === 503) {
        await sleep(1200 * attempt);
        continue;
      }
      if (!res.ok) return null;
      return await res.text();
    } catch {
      await sleep(500 * attempt);
    }
  }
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

function cleanLabel(raw: string) {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSeriesLinks(html: string) {
  const items = new Map<string, string>();
  const anchor = /<a[^>]+href="(https:\/\/3asq\.online\/manga\/([^"/]+)\/)"[^>]*>([\s\S]{0,160}?)<\/a>/g;
  for (const row of html.matchAll(anchor)) {
    const path = row[1];
    const slug = row[2];
    const label = cleanLabel(row[3]);
    if (!label || label.length < 2) continue;
    if (!items.has(path)) items.set(path, label || slug.replace(/-/g, " "));
  }
  return [...items.entries()].map(([path, title]) => ({ path, title }));
}

function scoreMatch(title: string, path: string, reference: MangaEntry) {
  const slug = path.split("/")[3] || "";
  const references = [reference.title, reference.romaji, reference.nativeTitle].filter(Boolean) as string[];
  let best = 0;
  for (const ref of references) {
    if (norm(title) === norm(ref)) best = Math.max(best, 1);
    else if (norm(title).startsWith(norm(ref)) || norm(ref).startsWith(norm(title))) {
      best = Math.max(best, 0.86);
    } else best = Math.max(best, similarity(title, ref));
    best = Math.max(best, similarity(slug.replace(/-/g, " "), ref));
  }
  return best;
}

async function resolveCandidates(reference: MangaEntry): Promise<Match[]> {
  const key = String(reference.id);
  const cached = cache.matches.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  const queries = [reference.title, reference.romaji].filter(
    (value): value is string => Boolean(value && /[a-z]/i.test(value))
  );

  const found = new Map<string, Match>();
  for (const query of [...new Set(queries)].slice(0, 2)) {
    const html = await fetchText(`${BASE}/manga/?s=${encodeURIComponent(query)}&post_type=wp-manga`);
    if (!html) continue;
    for (const item of parseSeriesLinks(html).slice(0, 12)) {
      const score = scoreMatch(item.title, item.path, reference);
      const existing = found.get(item.path);
      if (!existing || score > existing.score) {
        found.set(item.path, { path: item.path, title: item.title, score });
      }
    }
    await sleep(250);
  }

  const ranked = [...found.values()]
    .filter((item) => item.score >= 0.72)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  cache.matches.set(key, { value: ranked, exp: Date.now() + CACHE_TTL });
  return ranked;
}

function chapterNumberFrom(label: string, path: string) {
  const fromLabel = label.match(/(\d+(?:\.\d+)?)/);
  if (fromLabel) return fromLabel[1];
  const slug = path.split("/").filter(Boolean).pop() || "";
  const fromSlug = slug.match(/^(\d+(?:[.-]\d+)?)/);
  return fromSlug ? fromSlug[1].replace("-", ".") : null;
}

async function listChapterPage(seriesPath: string, page: number) {
  const html = await fetchText(`${seriesPath}ajax/chapters/?t=${page}`, {
    method: "POST",
    accept: "text/html, */*; q=0.01",
    referer: seriesPath,
  });
  if (!html) return { html: "", items: [] as Array<{ path: string; label: string }>, lastPage: 0 };

  const items: Array<{ path: string; label: string }> = [];
  const prefix = seriesPath;
  const anchor = /<a[^>]+href="(https:\/\/3asq\.online\/manga\/[^"/]+\/[^"/]+\/)"[^>]*>([\s\S]{0,140}?)<\/a>/g;
  for (const row of html.matchAll(anchor)) {
    const path = row[1];
    if (!path.startsWith(prefix)) continue;
    const label = cleanLabel(row[2]);
    items.push({ path, label });
  }
  return { html, items };
}

async function loadChapters(seriesPath: string) {
  const byNumber = new Map<string, MangaChapter>();

  // The site paginates progressively and does not always expose the total, so
  // page through until an empty or fully duplicated page is reached.
  for (let page = 1; page <= 40; page += 1) {
    let result = await listChapterPage(seriesPath, page);
    if (!result.items.length) {
      await sleep(800);
      result = await listChapterPage(seriesPath, page);
    }
    if (!result.items.length) break;

    let added = 0;
    for (const item of result.items) {
      const number = chapterNumberFrom(item.label, item.path);
      if (!number) continue;
      const key = String(Number.parseFloat(number));
      if (byNumber.has(key)) continue;
      byNumber.set(key, {
        id: `asq_${Buffer.from(item.path, "utf8").toString("base64url")}`,
        chapter: number,
        title: item.label.replace(/^\s*\d+(?:\.\d+)?\s*[-–:]?\s*/, "").slice(0, 120),
        language: "ar",
      });
      added += 1;
    }
    if (!added) break;
    await sleep(140);
  }

  return [...byNumber.values()].sort((a, b) => Number(a.chapter) - Number(b.chapter));
}

export function isAsqImage(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname;
    return (
      url.protocol === "https:" &&
      (host === "3asq.online" || host === "www.3asq.online") &&
      /\/wp-content\/uploads\/WP-manga\//i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

async function readChapter(path: string): Promise<ChapterPage[]> {
  const html = await fetchText(path, { referer: `${BASE}/manga/` });
  if (!html) return [];
  const urls: string[] = [];
  for (const row of html.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const url = row[1].trim();
    if (isAsqImage(url)) urls.push(url);
  }
  return [...new Set(urls)].map((url) => ({ url }));
}

function blockedByGenre(reference: MangaEntry) {
  return (reference.genres || []).some((genre) =>
    BLOCKED_GENRES.has(String(genre).toLowerCase()) || BLOCKED_GENRES.has(String(genre).toLowerCase().replace(/\s+/g, ""))
  );
}

async function imageWorks(url: string) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Referer: `${BASE}/` },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    return res.ok && /^image\//i.test(res.headers.get("content-type") || "");
  } catch {
    return false;
  }
}

// Some series keep their chapter markup while the image files themselves were
// removed (the source answers 404). Check real pages before trusting a title.
async function chapterDrawable(path: string) {
  const pages = await readChapter(path);
  for (const page of pages.slice(0, 3)) {
    if (await imageWorks(page.url)) return true;
  }
  return false;
}

export async function getAsqChapters(reference: MangaEntry): Promise<MangaChapter[]> {
  if (blockedByGenre(reference)) return [];
  const key = String(reference.id);
  const cached = cache.chapters.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  const candidates = await resolveCandidates(reference);
  for (const match of candidates) {
    const chapters = await loadChapters(match.path);
    if (!chapters.length) continue;

    // Sample the start, middle and end of the list: a title is only usable when
    // at least one sampled chapter still serves real images.
    const sampleIndexes = [...new Set([0, Math.floor(chapters.length / 2), chapters.length - 1])];
    let healthy = 0;
    for (const index of sampleIndexes) {
      const chapter = chapters[index];
      if (!chapter) continue;
      const path = Buffer.from(chapter.id.slice(4), "base64url").toString("utf8");
      if (await chapterDrawable(path)) healthy += 1;
    }
    // Require at least one healthy sample; individual dead chapters are caught
    // in the reader, which redirects them to the same chapter in another
    // language instead of showing broken pages.
    if (healthy < 1) continue;

    cache.chapters.set(key, { value: chapters, exp: Date.now() + CACHE_TTL });
    return chapters;
  }

  cache.chapters.set(key, { value: [], exp: Date.now() + CACHE_TTL });
  return [];
}

export async function getAsqPages(chapterId: string): Promise<ChapterPage[]> {
  const match = chapterId.match(/^asq_([A-Za-z0-9_-]+)$/);
  if (!match) return [];
  let path = "";
  try {
    path = Buffer.from(match[1], "base64url").toString("utf8");
  } catch {
    return [];
  }
  if (!/^https:\/\/3asq\.online\/manga\/[^/]+\/[^/]+\/$/.test(path)) return [];

  const cached = cache.pages.get(chapterId);
  if (cached && cached.exp > Date.now()) return cached.value;

  const pages = await readChapter(path);
  cache.pages.set(chapterId, { value: pages, exp: Date.now() + CACHE_TTL });
  return pages;
}
