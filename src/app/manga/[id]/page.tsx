import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getMangaById } from "@/lib/mangaService";
import { getMangaChapters } from "@/lib/manga";
import { Star, BookOpen, Play, ChevronRight } from "lucide-react";

export const dynamic = "force-dynamic";

const STATUS_AR: Record<string, string> = {
  FINISHED: "مكتملة",
  RELEASING: "مستمرة",
  NOT_YET_RELEASED: "لم تصدر بعد",
  HIATUS: "متوقفة مؤقتًا",
  CANCELLED: "ملغاة",
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const manga = getMangaById(id);
  if (!manga) return { title: "المانجا غير موجودة | راست أنمي" };
  return {
    title: `مانجا ${manga.title} | راست أنمي`,
    description:
      manga.description?.slice(0, 160) ||
      `قراءة المانجا الأصلية ${manga.title} والأنميات المقتبسة منها داخل موقع راست أنمي.`,
  };
}

export default async function MangaDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { id } = await params;
  const { page: pageParam } = await searchParams;
  const manga = getMangaById(id);
  if (!manga) notFound();

  const chapters = await getMangaChapters(manga);
  const status = manga.status ? STATUS_AR[manga.status] || manga.status : "";
  const adaptations = [...manga.animeRefs].sort((a, b) => a.title.localeCompare(b.title, "ar"));
  const firstChapter = chapters[0] || null;

  const CHAPTERS_PER_PAGE = 100;
  const chapterPageCount = Math.max(1, Math.ceil(chapters.length / CHAPTERS_PER_PAGE));
  const requestedPage = Number.parseInt(pageParam || "1", 10);
  const chapterPage = Math.min(
    chapterPageCount,
    Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1)
  );
  const chapterStart = (chapterPage - 1) * CHAPTERS_PER_PAGE;
  const visibleChapters = chapters.slice(chapterStart, chapterStart + CHAPTERS_PER_PAGE);

  return (
    <div className="space-y-8 py-4">
      {/* Hero */}
      <div className="relative rounded-2xl border border-gray-800 bg-[#0f121d] p-6 md:p-8 overflow-hidden">
        {manga.banner ? (
          <div className="absolute inset-0 pointer-events-none">
            <Image
              src={manga.banner}
              alt=""
              fill
              className="object-cover opacity-20 blur-[2px]"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d14] via-[#0b0d14]/85 to-transparent" />
          </div>
        ) : null}

        <div className="relative z-10 space-y-5">
          <div className="flex items-center gap-2 text-xs text-gray-400">
            <Link href="/" className="hover:text-gray-200">الرئيسية</Link>
            <span>/</span>
            <Link href="/manga" className="hover:text-gray-200">مانجا</Link>
            <span>/</span>
            <span className="text-white font-bold line-clamp-1">{manga.title}</span>
          </div>

          <div className="flex flex-col md:flex-row gap-6 items-start">
            <div className="relative w-40 sm:w-48 aspect-[3/4] rounded-xl overflow-hidden shadow-2xl border border-gray-700/60 bg-gray-900 shrink-0">
              <Image
                src={manga.cover}
                alt={`غلاف مانجا ${manga.title}`}
                fill
                sizes="192px"
                referrerPolicy="no-referrer"
                className="object-cover"
                priority
              />
            </div>

            <div className="flex-1 min-w-0 space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="bg-rose-600 text-white font-bold px-2.5 py-1 rounded flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" />
                  مانجا أصلية
                </span>
                {status ? (
                  <span className="bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 px-2.5 py-1 rounded">
                    {status}
                  </span>
                ) : null}
                {manga.score ? (
                  <span className="bg-black/50 text-white border border-white/20 px-2.5 py-1 rounded flex items-center gap-1">
                    <Star className="w-3.5 h-3.5 fill-white" />
                    {manga.score / 10} / 10
                  </span>
                ) : null}
              </div>

              <div>
                <h1 className="text-2xl sm:text-3xl font-black text-white">{manga.title}</h1>
                {manga.nativeTitle ? (
                  <p className="text-sm text-gray-400 mt-1 font-mono">{manga.nativeTitle}</p>
                ) : null}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#131622]/90 p-4 rounded-xl border border-gray-800/80 text-xs">
                <div>
                  <span className="text-gray-500 block">الفصول</span>
                  <span className="text-gray-200 font-semibold">{manga.chapters || "غير محدد"}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">المجلدات</span>
                  <span className="text-gray-200 font-semibold">{manga.volumes || "غير محدد"}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">سنة الإصدار</span>
                  <span className="text-gray-200 font-semibold">{manga.year || "غير محدد"}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">فصول متاحة هنا</span>
                  <span className="text-gray-200 font-semibold">{chapters.length}</span>
                </div>
              </div>

              {manga.genres.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {manga.genres.map((genre) => (
                    <span
                      key={genre}
                      className="bg-gray-800/80 text-gray-300 text-xs px-3 py-1 rounded-full border border-gray-700/50"
                    >
                      {genre}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {firstChapter ? (
                  <Link
                    href={`/manga/${manga.id}/read/${firstChapter.id}`}
                    className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold px-5 py-2.5 rounded-xl transition"
                  >
                    <BookOpen className="w-4 h-4" />
                    ابدأ القراءة داخل الموقع
                  </Link>
                ) : (
                  <span className="inline-flex items-center gap-2 bg-gray-800/70 text-gray-400 border border-gray-700 text-xs font-bold px-4 py-2.5 rounded-xl">
                    <BookOpen className="w-4 h-4" />
                    لا توجد فصول متاحة حاليًا
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Chapters */}
      <section id="chapters" className="space-y-4 scroll-mt-24">
        <div className="flex items-center gap-2 border-b border-gray-800 pb-3">
          <span className="w-2.5 h-6 bg-rose-600 rounded-full" />
          <h2 className="text-lg font-bold text-white">
            الفصول المتاحة للقراءة داخل الموقع ({chapters.length})
          </h2>
        </div>

        {chapters.length === 0 ? (
          <div className="bg-[#121520] border border-gray-800 rounded-2xl p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-white">لا توجد فصول متاحة لهذه المانجا حاليًا</p>
            <p className="text-xs text-gray-400 leading-relaxed max-w-xl mx-auto">
              قد تكون المانجا مرخّصة ولا تسمح بإتاحة الفصول، أو لم تُضف فصولها بعد. ستظهر
              الفصول هنا تلقائيًا داخل الموقع بمجرد توفرها من المصدر.
            </p>
          </div>
        ) : (
          <div className="bg-[#121520] border border-gray-800 rounded-2xl p-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {visibleChapters.map((chapter) => (
                <Link
                  key={chapter.id}
                  href={`/manga/${manga.id}/read/${chapter.id}`}
                  className="group flex items-center justify-between gap-2 bg-[#181d2e] hover:bg-[#232a40] border border-gray-700/70 hover:border-rose-500/50 rounded-lg px-3 py-2 transition"
                >
                  <span className="text-xs font-bold text-gray-200 group-hover:text-white">
                    الفصل {chapter.chapter}
                  </span>
                  <span className="text-[10px] text-gray-400 bg-black/30 border border-gray-700 rounded px-1.5 py-0.5">
                    {chapter.language === "ar" ? "عربي" : "إنجليزي"}
                  </span>
                </Link>
              ))}
            </div>

            {chapterPageCount > 1 ? (
              <div className="flex items-center justify-between gap-3 border-t border-gray-800 pt-3">
                <span className="text-[11px] text-gray-400">
                  عرض {chapterStart + 1}–{Math.min(chapterStart + CHAPTERS_PER_PAGE, chapters.length)} من{" "}
                  {chapters.length}
                </span>
                <div className="flex items-center gap-2">
                  {chapterPage > 1 ? (
                    <Link
                      href={`/manga/${manga.id}?page=${chapterPage - 1}#chapters`}
                      className="text-xs font-bold text-gray-200 bg-[#181d2e] hover:bg-[#232a40] border border-gray-700 px-3 py-1.5 rounded-lg transition"
                    >
                      السابق
                    </Link>
                  ) : null}
                  <span className="text-[11px] text-gray-400">
                    {chapterPage} / {chapterPageCount}
                  </span>
                  {chapterPage < chapterPageCount ? (
                    <Link
                      href={`/manga/${manga.id}?page=${chapterPage + 1}#chapters`}
                      className="text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 px-3 py-1.5 rounded-lg transition"
                    >
                      التالي
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* Synopsis */}
      {manga.description ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2 border-b border-gray-800 pb-3">
            <span className="w-2.5 h-6 bg-rose-600 rounded-full" />
            <h2 className="text-lg font-bold text-white">قصة المانجا</h2>
          </div>
          <p className="text-sm text-gray-300 leading-relaxed bg-[#121520] border border-gray-800 rounded-2xl p-5">
            {manga.description}
          </p>
        </section>
      ) : null}

      {/* Anime adaptations */}
      <section className="space-y-4">
        <div className="flex items-center gap-2 border-b border-gray-800 pb-3">
          <span className="w-2.5 h-6 bg-rose-600 rounded-full" />
          <h2 className="text-lg font-bold text-white">
            الأنميات المقتبسة من هذه المانجا ({adaptations.length})
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {adaptations.map((anime) => (
            <Link
              key={anime.slug}
              href={`/anime/${anime.slug}`}
              className="group flex items-center justify-between gap-3 bg-[#121520] border border-gray-800 hover:border-rose-500/50 rounded-xl p-3.5 transition"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-rose-600/15 border border-rose-600/30 text-rose-300 flex items-center justify-center shrink-0">
                  <Play className="w-3.5 h-3.5 fill-rose-300" />
                </span>
                <span className="text-xs font-bold text-gray-200 group-hover:text-white truncate">
                  {anime.title}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-600 group-hover:text-rose-400 shrink-0 rotate-180" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
