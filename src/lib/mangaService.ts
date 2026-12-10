import mangaMapData from "@/data/animeMangaMap.json";
import { isBlockedSlug } from "@/lib/contentBlocklist";

// The map is generated from AniList "SOURCE" relations: every anime that was
// adapted from a manga points at its original manga here. It is a static file
// because the relation never changes once the anime is in the catalogue.
export type MangaEntry = {
  animeTitle: string;
  animeSlug: string;
  title: string;
  nativeTitle: string;
  cover: string;
  anilistId: number;
  url: string;
  chapters: number | null;
  volumes: number | null;
  status: string | null;
  year: number | null;
};

const MANGA_MAP = mangaMapData as Record<string, MangaEntry>;

const ALL: MangaEntry[] = Object.entries(MANGA_MAP)
  .filter(([slug, entry]) => {
    if (!entry || !entry.title || !entry.cover) return false;
    if (isBlockedSlug(slug) || isBlockedSlug(entry.animeSlug)) return false;
    return true;
  })
  .map(([, entry]) => entry)
  .sort((a, b) => a.title.localeCompare(b.title, "ar"));

export function getMangaCount(): number {
  return ALL.length;
}

export function getAllMangaPaginated(page = 1, pageSize = 24) {
  const safePage = Math.max(1, page);
  const offset = (safePage - 1) * pageSize;
  return {
    items: ALL.slice(offset, offset + pageSize),
    totalCount: ALL.length,
    totalPages: Math.max(1, Math.ceil(ALL.length / pageSize)),
    currentPage: safePage,
  };
}

export function searchManga(query: string, limitCount = 48): MangaEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return ALL.slice(0, limitCount);
  return ALL.filter(
    (entry) =>
      entry.title.toLowerCase().includes(q) ||
      entry.animeTitle.toLowerCase().includes(q) ||
      (entry.nativeTitle || "").toLowerCase().includes(q)
  ).slice(0, limitCount);
}

export function getMangaByAnimeSlug(slug: string): MangaEntry | null {
  if (!slug || isBlockedSlug(slug)) return null;
  const entry = MANGA_MAP[slug];
  if (!entry || !entry.title || !entry.cover) return null;
  return entry;
}
