import type { MangaEntry } from "@/lib/mangaService";
import type { ChapterPage, MangaChapter } from "@/lib/mangaTypes";
import { getMangaPillChapters, getMangaPillPages, isMangaPillImage } from "@/lib/mangapill";
import { getMangaDexChapters, getMangaDexArabicChapters, getMangaDexPages, isMangaDexImage } from "@/lib/mangadex";
import { getMangaHereChapters, getMangaHerePages, isMangaHereImage } from "@/lib/mangahere";
import { getAsqChapters, getAsqPages, isAsqImage } from "@/lib/asq";

// One entry point for the reader. Arabic scanlations are preferred chapter by
// chapter; when they cover only part of a title the remaining chapters come
// from the English catalogue so the list stays complete. The visitor only ever
// sees routes on rust-anime.

const CACHE_TTL = 60 * 60 * 1000;
const MIN_ARABIC_CHAPTERS = 5;
// Arabic is used alone only when it covers most of the title; otherwise the
// English chapters fill the gaps so no chapter is missing.
const ARABIC_ONLY_RATIO = 0.7;
const chapterCache = new Map<string, { value: MangaChapter[]; exp: number }>();

const chapterNumber = (value: string) => {
  const parsed = Number.parseFloat(String(value).replace(/[^0-9.]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};

function mergeChapters(english: MangaChapter[], arabic: MangaChapter[]): MangaChapter[] {
  const byNumber = new Map<number, MangaChapter>();
  const extras: MangaChapter[] = [];

  for (const chapter of english) {
    const number = chapterNumber(chapter.chapter);
    if (number === null) extras.push(chapter);
    else byNumber.set(number, chapter);
  }
  for (const chapter of arabic) {
    const number = chapterNumber(chapter.chapter);
    if (number === null) continue;
    const englishTwin = byNumber.get(number);
    byNumber.set(
      number,
      englishTwin && englishTwin.id !== chapter.id
        ? { ...chapter, fallbackId: englishTwin.id }
        : chapter
    );
  }

  return [...byNumber.values()].sort((a, b) => (chapterNumber(a.chapter) ?? 0) - (chapterNumber(b.chapter) ?? 0));
}

// Some sources upload a scanlation credit/announcement sheet as "chapter 0".
// Keep it when it carries real pages, hide it when it is only a couple of
// credit pages.
async function dropCreditChapterZero(chapters: MangaChapter[]): Promise<MangaChapter[]> {
  const zeros = chapters.filter((chapter) => chapterNumber(chapter.chapter) === 0);
  if (!zeros.length) return chapters;
  const hidden = new Set<string>();
  await Promise.all(
    zeros.map(async (chapter) => {
      try {
        const pages = await getChapterPages(chapter.id);
        if (pages.length > 0 && pages.length <= 3) hidden.add(chapter.id);
      } catch {
        // Keep the chapter when the source did not answer.
      }
    })
  );
  return hidden.size ? chapters.filter((chapter) => !hidden.has(chapter.id)) : chapters;
}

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

  let chapters: MangaChapter[] = pillResult.status === "fulfilled" ? pillResult.value : [];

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

  if (bestArabic.length >= MIN_ARABIC_CHAPTERS) {
    if (!chapters.length || bestArabic.length >= chapters.length * ARABIC_ONLY_RATIO) {
      const ready = await dropCreditChapterZero(bestArabic);
      chapterCache.set(key, { value: ready, exp: Date.now() + CACHE_TTL });
      return ready;
    }
    // Partial Arabic: keep every chapter, Arabic where it exists.
    const merged = await dropCreditChapterZero(mergeChapters(chapters, bestArabic));
    chapterCache.set(key, { value: merged, exp: Date.now() + CACHE_TTL });
    return merged;
  }

  const ready = await dropCreditChapterZero(chapters);
  chapterCache.set(key, { value: ready, exp: Date.now() + CACHE_TTL });
  return ready;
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
