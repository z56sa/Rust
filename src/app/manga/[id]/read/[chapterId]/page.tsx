import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getMangaById } from "@/lib/mangaService";
import { getChapterPages, getMangaChapters, mangaImageHeaders } from "@/lib/manga";
import { ArrowRight, ChevronRight, ChevronLeft, BookOpen, Home, Languages } from "lucide-react";
import { MangaPageTranslation } from "@/components/MangaPageTranslation";
import { MangaPageImage } from "@/components/MangaPageImage";
import { translationConfigured } from "@/lib/pageTranslate";

export const dynamic = "force-dynamic";

// Dead scanlation pages are common. Check a few of the first pages: a chapter
// that can barely draw its opening is treated as dead.
async function firstPageAlive(url: string) {
  try {
    const res = await fetch(url, {
      headers: mangaImageHeaders(url),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    return res.ok && /^image\//i.test(res.headers.get("content-type") || "");
  } catch {
    return false;
  }
}

async function chapterHealthy(urls: string[]) {
  const sample = urls.slice(0, 3);
  let alive = 0;
  for (const url of sample) {
    if (await firstPageAlive(url)) alive += 1;
  }
  return alive >= Math.min(2, sample.length);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; chapterId: string }>;
}) {
  const { id } = await params;
  const manga = getMangaById(id);
  if (!manga) return { title: "الفصل غير موجود | راست أنمي" };
  return {
    title: `قراءة ${manga.title} | راست أنمي`,
    description: `قراءة فصول ${manga.title} داخل موقع راست أنمي.`,
  };
}

export default async function MangaReaderPage({
  params,
}: {
  params: Promise<{ id: string; chapterId: string }>;
}) {
  const { id, chapterId } = await params;
  const manga = getMangaById(id);
  if (!manga) notFound();

  const [pages, chapters] = await Promise.all([
    getChapterPages(chapterId),
    getMangaChapters(manga),
  ]);

  const index = chapters.findIndex((chapter) => chapter.id === chapterId);
  const current = index >= 0 ? chapters[index] : null;

  // Old or dead Arabic chapter links can point to a chapter that no longer
  // exists in the list. Match it by its number and send the reader to the
  // surviving copy.
  if (!current && chapterId.startsWith("asq_")) {
    let stalePath = "";
    try {
      stalePath = Buffer.from(chapterId.slice(4), "base64url").toString("utf8");
    } catch {
      stalePath = "";
    }
    const slug = stalePath.split("/").filter(Boolean).pop() || "";
    const number = Number.parseFloat(slug.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(number)) {
      const match = chapters.find(
        (chapter) => chapter.id !== chapterId && Number.parseFloat(chapter.chapter) === number
      );
      if (match) redirect(`/manga/${manga.id}/read/${match.id}`);
    }
  }

  // A chapter can lose its pages at the source (dead scanlation). When the same
  // chapter exists in another language, send the reader there instead.
  const deadArabic =
    pages.length > 0 &&
    (current?.language === "ar" || chapterId.startsWith("asq_")) &&
    !(await chapterHealthy(pages.map((page) => page.url)));
  if ((!pages.length || deadArabic) && current) {
    if (current.fallbackId && current.fallbackId !== chapterId) {
      redirect(`/manga/${manga.id}/read/${current.fallbackId}`);
    }
    const alternative = chapters.find(
      (chapter) => chapter.id !== chapterId && chapter.chapter === current.chapter && !chapter.id.startsWith("asq_")
    );
    if (alternative) redirect(`/manga/${manga.id}/read/${alternative.id}`);
  }
  const previous = index > 0 ? chapters[index - 1] : null;
  const next = index >= 0 && index < chapters.length - 1 ? chapters[index + 1] : null;

  const backHref = `/manga/${manga.id}`;

  if (!pages.length || deadArabic) {
    return (
      <div className="max-w-2xl mx-auto py-16 text-center space-y-5">
        <BookOpen className="w-10 h-10 text-rose-400 mx-auto" />
        <h1 className="text-xl font-bold text-white">هذا الفصل غير متوفر للقراءة حاليًا</h1>
        <p className="text-sm text-gray-400 leading-relaxed">
          {deadArabic
            ? "نسخة هذا الفصل محذوفة من المصدر ولم نجد بديلًا مطابقًا. جرّب فصلًا آخر من القائمة."
            : "قد يكون الفصل قيد الرفع أو غير متاح من المصدر. عد إلى صفحة المانجا واختر فصلًا آخر متوفرًا."}
        </p>
        <Link
          href={backHref}
          className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold px-5 py-2.5 rounded-xl transition"
        >
          <ArrowRight className="w-4 h-4" />
          العودة إلى صفحة المانجا
        </Link>
      </div>
    );
  }

  const chapterLabel = current ? `الفصل ${current.chapter}` : "فصل";
  // Arabic chapters already carry their translation; only offer page
  // translation for chapters that are still in another language, and only when
  // a provider key is configured.
  const translationEnabled = translationConfigured();
  const isEnglishChapter = current ? current.language !== "ar" : true;
  const showTranslation = translationEnabled && isEnglishChapter;
  const currentNumber = current ? Number.parseFloat(current.chapter) : null;
  const firstArabicChapter =
    chapters.find(
      (chapter) => chapter.language === "ar" && Number.parseFloat(chapter.chapter) !== currentNumber
    ) || null;

  return (
    <div className="py-4">
      <div className="sticky top-16 z-40 -mx-4 sm:mx-0 mb-5 bg-[#0e1017]/95 backdrop-blur-md border border-gray-800 rounded-none sm:rounded-xl px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-300 hover:text-white transition shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
            المانجا
          </Link>

          <div className="min-w-0 text-center">
            <p className="text-xs sm:text-sm font-bold text-white truncate">{manga.title}</p>
            <p className="text-[11px] text-gray-400">
              {chapterLabel}
              {current ? (
                <span className="mr-2 text-[10px] px-1.5 py-0.5 rounded bg-gray-800 border border-gray-700">
                  {current.language === "ar" ? "عربي" : "إنجليزي"}
                </span>
              ) : null}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {previous ? (
              <Link
                href={`/manga/${manga.id}/read/${previous.id}`}
                title={`الفصل ${previous.chapter}`}
                className="p-2 rounded-lg bg-[#181d2e] hover:bg-[#232a40] border border-gray-700 text-gray-200 transition"
              >
                <ChevronRight className="w-4 h-4" />
              </Link>
            ) : (
              <span className="p-2 text-gray-700">
                <ChevronRight className="w-4 h-4" />
              </span>
            )}
            {next ? (
              <Link
                href={`/manga/${manga.id}/read/${next.id}`}
                title={`الفصل ${next.chapter}`}
                className="p-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white transition"
              >
                <ChevronLeft className="w-4 h-4" />
              </Link>
            ) : (
              <span className="p-2 text-gray-700">
                <ChevronLeft className="w-4 h-4" />
              </span>
            )}
          </div>
        </div>
      </div>

      {isEnglishChapter ? (
        <div className="max-w-3xl mx-auto mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <Languages className="w-5 h-5 text-amber-300 shrink-0" />
          <div className="flex-1 min-w-[200px]">
            <p className="text-sm font-bold text-amber-100">هذا الفصل بالإنجليزية</p>
            <p className="text-xs text-amber-200/70 leading-relaxed">
              {translationEnabled
                ? "الترجمة العربية تظهر تلقائيًا أسفل كل صفحة أثناء القراءة."
                : "لا تتوفر نسخة عربية منشورة من هذا الفصل حاليًا."}
            </p>
          </div>
          {firstArabicChapter ? (
            <Link
              href={`/manga/${manga.id}/read/${firstArabicChapter.id}`}
              className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white transition shrink-0"
            >
              الفصل {firstArabicChapter.chapter} بالعربي
            </Link>
          ) : null}
        </div>
      ) : null}

      <div className="max-w-3xl mx-auto bg-[#0b0d14] border border-gray-800/60 rounded-xl overflow-hidden">
        {pages.map((page, pageIndex) => (
          <div key={`${page.url}-${pageIndex}`} className="border-b border-gray-900 last:border-b-0">
            <MangaPageImage
              url={page.url}
              alt={`${manga.title} - ${chapterLabel} - صفحة ${pageIndex + 1}`}
              eager={pageIndex < 2}
            />
            {showTranslation ? <MangaPageTranslation url={page.url} auto /> : null}
          </div>
        ))}
      </div>

      <div className="max-w-3xl mx-auto flex items-center justify-between gap-3 py-6">
        {previous ? (
          <Link
            href={`/manga/${manga.id}/read/${previous.id}`}
            className="inline-flex items-center gap-1.5 bg-[#181d2e] hover:bg-[#232a40] border border-gray-700 text-gray-200 text-xs font-bold px-4 py-2.5 rounded-xl transition"
          >
            <ChevronRight className="w-4 h-4" />
            الفصل السابق {previous.chapter}
          </Link>
        ) : (
          <span />
        )}

        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white transition"
        >
          <Home className="w-3.5 h-3.5" />
          صفحة المانجا
        </Link>

        {next ? (
          <Link
            href={`/manga/${manga.id}/read/${next.id}`}
            className="inline-flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition"
          >
            الفصل التالي {next.chapter}
            <ChevronLeft className="w-4 h-4" />
          </Link>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}
