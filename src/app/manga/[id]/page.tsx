import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { getMangaById } from "@/lib/mangaService";
import { Star, BookOpen, ExternalLink, Play, ChevronRight } from "lucide-react";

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
      `بيانات المانجا الأصلية ${manga.title} والأنميات المقتبسة منها.`,
  };
}

export default async function MangaDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const manga = getMangaById(id);
  if (!manga) notFound();

  const status = manga.status ? STATUS_AR[manga.status] || manga.status : "";
  const mangadexUrl = `https://mangadex.org/search?q=${encodeURIComponent(manga.title)}`;
  const adaptations = [...manga.animeRefs].sort((a, b) => a.title.localeCompare(b.title, "ar"));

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
                  <span className="text-gray-500 block">عدد الأنميات المقتبسة</span>
                  <span className="text-gray-200 font-semibold">{adaptations.length}</span>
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

              <div className="flex flex-wrap gap-2 pt-1">
                <a
                  href={mangadexUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold px-4 py-2 rounded-xl transition"
                >
                  البحث عن المانجا للقراءة
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <a
                  href={manga.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 bg-[#1b2030] hover:bg-[#242b3f] text-gray-200 border border-gray-700 text-xs font-bold px-4 py-2 rounded-xl transition"
                >
                  صفحة المانجا على AniList
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>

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

        <p className="text-[11px] text-gray-500 leading-relaxed">
          موقع راست أنمي لا يستضيف فصول المانجا. زر «البحث عن المانجا للقراءة» يفتح نتائج
          المانجا على MangaDex، وهذه الصفحة مخصصة لبيانات العمل الأصلي والأنميات المقتبسة منه.
        </p>
      </section>
    </div>
  );
}
