import mangaMapData from "@/data/animeMangaMap.json";
import mangaDetailsData from "@/data/mangaDetails.json";
import { isBlockedSlug } from "@/lib/contentBlocklist";

// The map is generated from AniList "SOURCE" relations: every anime that was
// adapted from a manga points at its original manga here. Many anime seasons
// and movies share the same manga, so the public manga list is grouped by the
// manga's AniList id and each title appears exactly once.
export type MangaAnimeRef = {
  slug: string;
  title: string;
};

export type MangaEntry = {
  id: number;
  title: string;
  romaji: string;
  nativeTitle: string;
  cover: string;
  banner: string;
  url: string;
  chapters: number | null;
  volumes: number | null;
  status: string | null;
  year: number | null;
  score: number | null;
  popularity: number;
  description: string;
  genres: string[];
  animeRefs: MangaAnimeRef[];
};

type RawManga = {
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

type MangaDetails = {
  title?: string;
  romaji?: string;
  native?: string;
  description?: string;
  genres?: string[];
  score?: number | null;
  popularity?: number;
  banner?: string;
  url?: string;
  chapters?: number | null;
  volumes?: number | null;
  status?: string | null;
  year?: number | null;
};

const MANGA_MAP = mangaMapData as Record<string, RawManga>;
const DETAILS = mangaDetailsData as Record<string, MangaDetails>;

function buildGroups(): Map<number, MangaEntry> {
  const groups = new Map<number, MangaEntry>();
  for (const [slug, raw] of Object.entries(MANGA_MAP)) {
    if (!raw || !raw.title || !raw.cover) continue;
    if (isBlockedSlug(slug) || isBlockedSlug(raw.animeSlug)) continue;

    const id = Number(raw.anilistId);
    if (!id) continue;
    const detail = DETAILS[String(id)] || {};

    let group = groups.get(id);
    if (!group) {
      group = {
        id,
        title: raw.title || detail.title || "مانجا",
        romaji: detail.romaji || raw.title || "",
        nativeTitle: raw.nativeTitle || detail.native || "",
        cover: raw.cover,
        banner: detail.banner || "",
        url: raw.url || detail.url || `https://anilist.co/manga/${id}`,
        chapters: raw.chapters ?? detail.chapters ?? null,
        volumes: raw.volumes ?? detail.volumes ?? null,
        status: raw.status || detail.status || null,
        year: raw.year ?? detail.year ?? null,
        score: detail.score ?? null,
        popularity: Number(detail.popularity || 0),
        description: detail.description || "",
        genres: Array.isArray(detail.genres) ? detail.genres : [],
        animeRefs: [],
      };
      groups.set(id, group);
    }

    if (!group.animeRefs.some((ref) => ref.slug === raw.animeSlug)) {
      group.animeRefs.push({ slug: raw.animeSlug, title: raw.animeTitle });
    }
  }
  return groups;
}

const GROUPS = buildGroups();

const ALL: MangaEntry[] = [...GROUPS.values()].sort(
  (a, b) => b.popularity - a.popularity || a.title.localeCompare(b.title, "ar")
);

const BY_ID = new Map<number, MangaEntry>(ALL.map((entry) => [entry.id, entry]));

const BY_ANIME_SLUG = new Map<string, MangaEntry>();
for (const entry of ALL) {
  for (const ref of entry.animeRefs) {
    BY_ANIME_SLUG.set(ref.slug, entry);
  }
}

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

export function getMangaById(id: number | string): MangaEntry | null {
  const numeric = Number(id);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return BY_ID.get(numeric) || null;
}

export function getMangaByAnimeSlug(slug: string): MangaEntry | null {
  if (!slug || isBlockedSlug(slug)) return null;
  return BY_ANIME_SLUG.get(slug) || null;
}
