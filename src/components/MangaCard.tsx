import Image from "next/image";
import Link from "next/link";
import { BookOpen, Layers } from "lucide-react";
import type { MangaEntry } from "@/lib/mangaService";

const STATUS_AR: Record<string, string> = {
  FINISHED: "مكتملة",
  RELEASING: "مستمرة",
  NOT_YET_RELEASED: "لم تصدر بعد",
  HIATUS: "متوقفة مؤقتًا",
  CANCELLED: "ملغاة",
};

export const MangaCard = ({ manga }: { manga: MangaEntry }) => {
  const status = manga.status ? STATUS_AR[manga.status] || manga.status : "";
  const adaptationCount = manga.animeRefs.length;

  return (
    <Link
      href={`/manga/${manga.id}`}
      className="group relative flex flex-col bg-[#131722] rounded-xl overflow-hidden border border-gray-800/80 hover:border-rose-500/50 hover:shadow-xl hover:shadow-rose-600/10 transition-all duration-300"
      title={`${manga.title} — المانجا الأصلية`}
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-gray-900">
        <Image
          src={manga.cover}
          alt={`غلاف مانجا ${manga.title}`}
          fill
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 16vw"
          referrerPolicy="no-referrer"
          className="object-cover group-hover:scale-105 transition-transform duration-500"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#131722] via-transparent to-transparent opacity-80" />

        <div className="absolute top-2 right-2 bg-black/70 backdrop-blur-md px-2 py-0.5 rounded-md text-[11px] font-bold text-white flex items-center gap-1">
          <BookOpen className="w-3 h-3" />
          مانجا
        </div>

        {manga.chapters ? (
          <div className="absolute bottom-2 right-2 bg-rose-600/90 text-white text-[11px] font-bold px-2 py-0.5 rounded">
            {manga.chapters} فصل
          </div>
        ) : null}

        {status ? (
          <div
            className={`absolute bottom-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded border ${
              manga.status === "RELEASING"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                : "bg-neutral-800/80 text-neutral-300 border-neutral-700/80"
            }`}
          >
            {status}
          </div>
        ) : null}
      </div>

      <div className="p-3 flex-1 flex flex-col justify-between">
        <h3 className="font-bold text-sm text-gray-100 line-clamp-2 group-hover:text-rose-400 transition-colors leading-snug">
          {manga.title}
        </h3>
        <p className="text-[11px] text-gray-400 mt-2 flex items-center gap-1.5 min-w-0">
          <Layers className="w-3 h-3 shrink-0 text-gray-500" />
          <span className="truncate">
            {adaptationCount > 1
              ? `مقتبسة في ${adaptationCount} أنميات`
              : manga.animeRefs[0]?.title || "مانجا أصلية"}
          </span>
        </p>
        <div className="flex items-center justify-between mt-1.5 text-[10px] text-gray-500 font-mono">
          <span>{manga.volumes ? `${manga.volumes} مجلد` : manga.chapters ? "" : "—"}</span>
          <span>{manga.year || ""}</span>
        </div>
      </div>
    </Link>
  );
};
