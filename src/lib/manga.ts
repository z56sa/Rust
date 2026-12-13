import type { MangaEntry } from "@/lib/mangaService";
import type { ChapterPage, MangaChapter } from "@/lib/mangaTypes";
import { getMangaPillChapters, getMangaPillPages, isMangaPillImage } from "@/lib/mangapill";
import { getMangaDexChapters, getMangaDexArabicChapters, getMangaDexPages, isMangaDexImage } from "@/lib/mangadex";
import { getMangaHereChapters, getMangaHerePages, isMangaHereImage } from "@/lib/mangahere";
import { getAsqChapters, getAsqPages, isAsqImage } from "@/lib/asq";

// One entry point for the reader. Arabic scanlations are shown alone whenever a
// title has them; otherwise the broad English catalogue is used, with MangaDex
// and MangaHere as fallbacks. The visitor only ever sees routes on rust-anime.

const CACHE_TTL = 60 * 60 * 1000;
const MIN_ARABIC_CHAPTERS = 5;
const chapterCache = new Map<string, { value: MangaChapter[]; exp: number }>();

export async function getMangaChapters(manga: MangaEntry): Promise<MangaChapter[]> {
  const key = String(manga.id);
  const cached = chapterCache.get(key);
  if (cached && cached.exp > Date.now()) return cached.value;

  const [asqResult, arabicResult, pillResult] = await Promise.allSettled([
    getAsqChapters(manga),
    getMangaDexArabicChapters(manga),
    getMangaPillChapters(manga),
  ]);

  const asq = asqResult.status === "fulfilled" ? asqResult.value : [];
  const arabic = arabicResult.status === "fulfilled" ? arabicResult.value : [];
  const bestArabic = asq.length >= arabic.length ? asq : arabic;
  if (bestArabic.length >= MIN_ARABIC_CHAPTERS) {
    chapterCache.set(key, { value: bestArabic, exp: Date.now() + CACHE_TTL });
    return bestArabic;
  }

  let chapters: MangaChapter[] = pillResult.status === "fulfilled" ? pillResult.value : [];

  // When the primary catalogue has nothing (or only a small preview), ask the
  // other libraries in parallel and keep whichever offers more chapters.
  const expected = Number(manga.chapters || 0);
  const looksPartial = expected > 0 && chapters.length < expected * 0.5;

  if (!chapters.length || looksPartial) {
    const [dex, here] = await Promise.allSettled([
      getMangaDexChapters(manga),
      getMangaHereChapters(manga),
    ]);
    for (const result of [dex, here]) {
      if (result.status === "fulfilled" && result.value.length > chapters.length) {
        chapters = result.value;
      }
    }
  }

  chapterCache.set(key, { value: chapters, exp: Date.now() + CACHE_TTL });
  return chapters;
}

export async function getChapterPages(chapterId: string): Promise<ChapterPage[]> {
  if (chapterId.startsWith("mp_")) return getMangaPillPages(chapterId);
  if (chapterId.startsWith("md_")) return getMangaDexPages(chapterId);
  if (chapterId.startsWith("mh_")) return getMangaHerePages(chapterId);
  if (chapterId.startsWith("asq_")) return getAsqPages(chapterId);
  return [];
}

export function isAllowedMangaImage(rawUrl: string) {
  return (
    isMangaPillImage(rawUrl) ||
    isMangaDexImage(rawUrl) ||
    isMangaHereImage(rawUrl) ||
    isAsqImage(rawUrl)
  );
}

export function mangaImageHeaders(rawUrl: string): Record<string, string> {
  let host = "";
  try {
    host = new URL(rawUrl).hostname;
  } catch {
    host = "";
  }
  const referer = host.includes("mangadex")
    ? "https://mangadex.org/"
    : host.includes("mangahere")
      ? "https://www.mangahere.cc/"
      : host.includes("3asq.online")
        ? "https://3asq.online/"
        : "https://mangapill.com/";
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    Referer: referer,
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  };
}

export type { ChapterPage, MangaChapter };
