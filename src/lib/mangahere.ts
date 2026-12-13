import type { MangaEntry } from "@/lib/mangaService";
import type { ChapterPage, MangaChapter } from "@/lib/mangaTypes";

// Last-resort chapter source for titles the main catalogues do not carry.
// Pages are decoded from the public reader and proxied through this site, so
// the visitor never leaves rust-anime. Only English scanlations are exposed.

const BASE = "https://www.mangahere.cc";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CACHE_TTL = 60 * 60 * 1000;

type Match = { path: string; title: string; score: number };

type CacheBox = {
  matches: Map<string, { value: Match[]; exp: number }>;
  chapters: Map<string, { value: MangaChapter[]; exp: number }>;
  pages: Map<string, { value: ChapterPage[]; exp: number }>;
};

const globalCache = globalThis as unknown as { __rustMangaHereCache?: CacheBox };
const cache: CacheBox =
  globalCache.__rustMangaHereCache ||
  (globalCache.__rustMangaHereCache = {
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
          Referer: `${BASE}/`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 429 || res.status === 503) {
        await sleep(1500 * attempt);
        continue;
      }
      if (!res.ok) return null;
      return await res.text();
    } catch {
      await sleep(900 * attempt);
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

function parseResults(html: string) {
  const items: Array<{ path: string; title: string }> = [];
  const seen = new Set<string>();
  for (const row of html.matchAll(/href="(\/manga\/[^"/]+\/?)"[^>]*>([\s\S]{0,160}?)<\/a>/g)) {
    const path = row[1];
    if (seen.has(path)) continue;
    seen.add(path);
    const title = row[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (title) items.push({ path, title });
  }
  return items;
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
    const html = await htmlFetch(`${BASE}/search.php?name=${encodeURIComponent(query)}`);
    if (!html) continue;
    for (const item of parseResults(html).slice(0, 10)) {
      const slug = decodeURIComponent(item.path.split("/")[2] || "").replace(/[_-]+/g, " ");
      const score = Math.max(
        norm(item.title) === norm(query) ? 1 : similarity(item.title, query),
        similarity(slug, query)
      );
      const path = item.path.replace(/\/*$/, "/");
      const previous = found.get(path);
      if (!previous || score > previous.score) {
        found.set(path, { path, title: item.title, score });
      }
    }
    await sleep(300);
  }

  const ranked = [...found.values()]
    .filter((item) => item.score >= 0.72)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  cache.matches.set(key, { value: ranked, exp: Date.now() + CACHE_TTL });
  return ranked;
}

function chapterNumber(path: string) {
  const match = path.match(/\/c([0-9]+(?:\.[0-9]+)?)\//i);
  return match ? Number(match[1]) : null;
}

function unpack(p: string, a: number, c: number, k: string[]) {
  const encode = (n: number): string =>
    (n < a ? "" : encode(Math.floor(n / a))) +
    (n % a > 35 ? String.fromCharCode((n % a) + 29) : (n % a).toString(36));
  let index = c;
  while (index--) {
    if (k[index]) p = p.replace(new RegExp(`\\b${encode(index)}\\b`, "g"), k[index]);
  }
  return p;
}

function decodeImageUrls(html: string): string[] {
  const packed = html.match(
    /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/
  );
  let source = html;
  if (packed) {
    source = unpack(packed[1], Number(packed[2]), Number(packed[3]), packed[4].split("|"));
  }
  source = source.replace(/\\/g, "");
  const urls = [...source.matchAll(/['"](?:\/\/|\/)[^'"]*?\.(?:jpg|jpeg|png|webp)['"]/gi)]
    .map((match) => match[0].slice(1, -1))
    .filter((url) => /\/store\/manga\//.test(url))
    .map((url) => (url.startsWith("//") ? `https:${url}` : `https:${url.startsWith("/") ? "" : "//"}${url}`));
  return [...new Set(urls)];
}

async function fetchChapterPages(path: string): Promise<ChapterPage[]> {
  const firstHtml = await htmlFetch(`${BASE}${path}`);
  if (!firstHtml) return [];

  const basePath = path.replace(/\/1\.html$/, "");
  const escaped = basePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pageNumbers = new Set<number>([1]);
  for (const row of firstHtml.matchAll(new RegExp(`${escaped}\\/(\\d+)\\.html`, "g"))) {
    const page = Number(row[1]);
    if (Number.isFinite(page) && page > 1 && page <= 40) pageNumbers.add(page);
  }

  const urls: string[] = [];
  const ordered = [...pageNumbers].sort((a, b) => a - b);
  for (const page of ordered) {
    const html = page === 1 ? firstHtml : await htmlFetch(`${BASE}${basePath}/${page}.html`);
    if (!html) continue;
    urls.push(...decodeImageUrls(html));
    if (page > 1) await sleep(250);
  }

  const allowed = [...new Set(urls)].filter(isMangaHereImage);
  return allowed.map((url) => ({ url }));
}

async function readListing(
  match: Match
): Promise<{ chapters: MangaChapter[]; chapterPaths: string[] }> {
  const html = await htmlFetch(`${BASE}${match.path}`);
  if (!html) return { chapters: [], chapterPaths: [] };

  const byNumber = new Map<number, MangaChapter>();
  const chapterPaths: string[] = [];
  const prefix = `${match.path.replace(/\/$/, "")}/`;
  for (const row of html.matchAll(/href="(\/manga\/[^"]+\/c[0-9][^"]*\/1\.html)"/g)) {
    const path = row[1];
    if (!path.startsWith(prefix)) continue;
    const number = chapterNumber(path);
    if (number === null || !Number.isFinite(number) || byNumber.has(number)) continue;
    byNumber.set(number, {
      id: `mh_${Buffer.from(path, "utf8").toString("base64url")}`,
      chapter: String(number),
      title: "",
      language: "en",
    });
    chapterPaths.push(path);
  }

  const chapters = [...byNumber.values()].sort(
    (a, b) => Number(a.chapter) - Number(b.chapter)
  );
  return { chapters, chapterPaths };
}

export async function getMangaHereChapters(reference: MangaEntry): Promise<MangaChapter[]> {
  const key = String(reference.id);
  const cached = cache.chapters.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  const candidates = await resolveCandidates(reference);
  if (!candidates.length) {
    cache.chapters.set(key, { value: [], exp: Date.now() + CACHE_TTL });
    return [];
  }

  // Duplicate listings exist (one often holds a tiny preview), so read the
  // candidates and keep the one that offers the most chapters.
  const listings: Array<{ chapters: MangaChapter[]; chapterPaths: string[] }> = [];
  let bestSize = 0;
  for (const match of candidates) {
    const listing = await readListing(match);
    if (listing.chapters.length) {
      listings.push(listing);
      bestSize = Math.max(bestSize, listing.chapters.length);
    }
    if (bestSize >= 50) break;
    await sleep(200);
  }
  listings.sort((a, b) => b.chapters.length - a.chapters.length);

  for (const listing of listings) {
    // Confirm the source can actually draw this title before offering chapters.
    // Checking the first page avoids presenting dead chapters for licensed works.
    const firstPage = await htmlFetch(`${BASE}${listing.chapterPaths[0]}`);
    const drawable = firstPage
      ? decodeImageUrls(firstPage).some((url) => isMangaHereImage(url))
      : false;
    if (drawable) {
      cache.chapters.set(key, { value: listing.chapters, exp: Date.now() + CACHE_TTL });
      return listing.chapters;
    }
  }

  cache.chapters.set(key, { value: [], exp: Date.now() + CACHE_TTL });
  return [];
}

export async function getMangaHerePages(chapterId: string): Promise<ChapterPage[]> {
  const match = chapterId.match(/^mh_([A-Za-z0-9_-]+)$/);
  if (!match) return [];
  let path = "";
  try {
    path = Buffer.from(match[1], "base64url").toString("utf8");
  } catch {
    return [];
  }
  if (!/^\/manga\/[^/]+\/(?:v[0-9]+\/)?c[0-9.]+\/1\.html$/.test(path)) return [];

  const cached = cache.pages.get(chapterId);
  if (cached && cached.exp > Date.now()) return cached.value;

  const pages = await fetchChapterPages(path);
  cache.pages.set(chapterId, { value: pages, exp: Date.now() + CACHE_TTL });
  return pages;
}

export function isMangaHereImage(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return false;
    const host = url.hostname;
    return (
      host === "zjcdn.mangahere.org" ||
      host.endsWith(".mangahere.org") ||
      host.endsWith(".mangahere.cc")
    );
  } catch {
    return false;
  }
}
