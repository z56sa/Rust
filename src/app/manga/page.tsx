import { getAllMangaPaginated, getMangaCount } from "@/lib/mangaService";
import { MangaCard } from "@/components/MangaCard";
import { Pagination } from "@/components/Pagination";
import { BookOpen, Sparkles } from "lucide-react";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "المانجا الأصلية | راست أنمي",
  description:
    "استعرض المانجا الأصلية التي اقتبس منها كل أنمي في الموقع، مع عدد الفصول والمجلدات وحالة العمل.",
};

export default async function MangaPage({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string }>;
}) {
  const params = await searchParams;
  const currentPage = Math.max(1, parseInt(params?.page || "1", 10) || 1);
  const { items, totalPages, totalCount } = getAllMangaPaginated(currentPage, 24);
  const totalManga = getMangaCount();

  return (
    <div className="space-y-8 py-4">
      <div className="bg-[#121522] border border-gray-800 rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-gray-300 font-bold text-xs mb-1">
            <BookOpen className="w-4 h-4 text-white" />
            <span>المكتبة الأصلية (Manga)</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-white">المانجا الأصلية للأنميات</h1>
          <p className="text-xs sm:text-sm text-gray-400 mt-2 max-w-2xl leading-relaxed">
            لكل أنمي اقتبس من مانجا، تجد هنا غلاف المانجا الأصلية واسم العمل وعدد الفصول
            والمجلدات. تظهر كل مانجا مرة واحدة فقط مهما تعددت مواسم الأنمي المقتبسة منها،
            واضغط على أي بطاقة للانتقال إلى صفحة المانجا نفسها.
          </p>
        </div>

        <div className="bg-[#181d2e] border border-gray-700/60 p-3.5 rounded-xl flex items-center gap-3 text-xs shrink-0">
          <Sparkles className="w-5 h-5 text-white" />
          <div>
            <div className="text-gray-400 text-[11px]">مانجا مرتبطة بأنميات الموقع:</div>
            <div className="font-bold text-white">{totalManga} عملًا أصليًا</div>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-gray-400">
        <span className="font-mono">
          عرض {items.length} من {totalCount} مانجا (الصفحة {currentPage} من {totalPages})
        </span>
        <span className="hidden sm:inline">
          الأنميات ذات القصة الأصلية أو المقتبسة من روايات/ألعاب لا تملك مانجا أصلية، لذا لا تظهر هنا.
        </span>
      </div>

      {items.length === 0 ? (
        <div className="bg-[#121520] border border-gray-800 rounded-2xl p-12 text-center text-gray-400">
          لا توجد مانجا مضافة حاليًا.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {items.map((manga) => (
            <MangaCard key={manga.id} manga={manga} />
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <Pagination currentPage={currentPage} totalPages={totalPages} basePath="/manga" />
      )}
    </div>
  );
}
