import type { MangaEntry } from "@/lib/mangaService";
import type { ChapterPage, MangaChapter } from "@/lib/mangaTypes";
import { getMangaPillChapters, getMangaPillPages, isMangaPillImage } from "@/lib/mangapill";
import { getMangaDexChapters, getMangaDexPages, isMangaDexImage } from "@/lib/mangadex";

// One entry point for the reader. The broad catalogue is tried first; when it
// has no chapters for a title the safe MangaDex library is used instead. The
// visitor only ever sees routes on rust-anime.

const CACHE_TTL = 60 * 60 * 1000;
const chapterCache = new Map<string, { value: MangaChapter[]; exp: number }>();

export async function getMangaChapters(manga: MangaEntry): Promise<MangaChapter[]> {
  const key = String(manga.id);
  const cached = chapterCache.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  let chapters: MangaChapter[] = [];
  try {
    chapters = await getMangaPillChapters(manga);
  } catch {
    chapters = [];
  }

  // When the primary catalogue only carries a small part of the series (some
  // publishers keep only a preview online), ask the secondary library and use
  // whichever source offers more readable chapters.
  const expected = Number(manga.chapters || 0);
  const looksPartial = expected > 0 && chapters.length < expected * 0.5;

  if (!chapters.length || looksPartial) {
    try {
      const alternative = await getMangaDexChapters(manga);
      if (alternative.length > chapters.length) chapters = alternative;
    } catch {
      // keep the primary result
    }
  }

  chapterCache.set(key, { value: chapters, exp: Date.now() + CACHE_TTL });
  return chapters;
}

export async function getChapterPages(chapterId: string): Promise<ChapterPage[]> {
  if (chapterId.startsWith("mp_")) return getMangaPillPages(chapterId);
  if (chapterId.startsWith("md_")) return getMangaDexPages(chapterId);
  return [];
}

export function isAllowedMangaImage(rawUrl: string) {
  return isMangaPillImage(rawUrl) || isMangaDexImage(rawUrl);
}

export function mangaImageHeaders(rawUrl: string): Record<string, string> {
  let host = "";
  try {
    host = new URL(rawUrl).hostname;
  } catch {
    host = "";
  }
  const isDex = host.includes("mangadex");
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    Referer: isDex ? "https://mangadex.org/" : "https://mangapill.com/",
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  };
}

export type { ChapterPage, MangaChapter };
