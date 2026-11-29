import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// مفتاح سري لحماية الـ endpoint - غيّره بعد الاستخدام
const SECRET_KEY = "rust-fix-2026";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");

  if (key !== SECRET_KEY) {
    return NextResponse.json({ error: "Unauthorized - wrong key" }, { status: 401 });
  }

  const NEON_URL = process.env.NEON_DATABASE_URL;
  if (!NEON_URL) {
    return NextResponse.json({ error: "NEON_DATABASE_URL not set" }, { status: 500 });
  }

  const sql = neon(NEON_URL);
  const report: Record<string, unknown> = {};

  try {
    // ============================================================
    // 1. تشخيص كونان
    // ============================================================
    const conanAll = await sql`
      SELECT a.id, a.slug, a.title, 
             COUNT(e.id)::int as ep_count
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
      WHERE a.slug ILIKE '%conan%' OR a.slug ILIKE '%meitantei%'
      GROUP BY a.id, a.slug, a.title
      ORDER BY ep_count DESC
    `;
    report.conan_records = conanAll;

    const detectiveConan = conanAll.find((r: { slug: string }) => r.slug === "detective-conan");
    const richConan = conanAll.find((r: { ep_count: number }) => r.ep_count > 100);

    if (detectiveConan && richConan && (detectiveConan as { slug: string }).slug !== (richConan as { slug: string }).slug) {
      // نقل الحلقات من الـ record الغني إلى detective-conan
      await sql`
        UPDATE episodes 
        SET anime_id = ${(detectiveConan as { id: string }).id}
        WHERE anime_id = ${(richConan as { id: string }).id}
      `;
      const afterCount = await sql`
        SELECT COUNT(*)::int as count FROM episodes 
        WHERE anime_id = ${(detectiveConan as { id: string }).id}
      `;
      report.conan_fix = {
        action: "moved_episodes",
        from: (richConan as { slug: string }).slug,
        to: "detective-conan",
        episodes_now: (afterCount[0] as { count: number }).count,
      };
    } else if (detectiveConan && (detectiveConan as { ep_count: number }).ep_count > 100) {
      report.conan_fix = { action: "already_ok", episodes: (detectiveConan as { ep_count: number }).ep_count };
    } else if (!detectiveConan) {
      report.conan_fix = { action: "not_found", note: "detective-conan slug missing from DB" };
    } else {
      report.conan_fix = { action: "low_episodes", episodes: (detectiveConan as { ep_count: number }).ep_count };
    }

    // ============================================================
    // 2. تشخيص Ansatsu Kyoushitsu
    // ============================================================
    const ansatsu = await sql`
      SELECT a.id, a.slug, a.title, COUNT(e.id)::int as ep_count
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
      WHERE a.slug ILIKE '%ansatsu%' OR a.title ILIKE '%assassination%'
      GROUP BY a.id, a.slug, a.title
      ORDER BY ep_count DESC
    `;
    report.ansatsu_records = ansatsu;

    // ============================================================
    // 3. أفضل 15 أنمي حسب الحلقات
    // ============================================================
    const top15 = await sql`
      SELECT a.slug, COUNT(e.id)::int as ep_count
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
      GROUP BY a.id, a.slug
      ORDER BY ep_count DESC
      LIMIT 15
    `;
    report.top15_by_episodes = top15;

    // ============================================================
    // 4. إحصائيات عامة
    // ============================================================
    const stats = await sql`
      SELECT 
        COUNT(DISTINCT a.id)::int as total_animes,
        COUNT(DISTINCT e.id)::int as total_episodes
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
    `;
    report.stats = stats[0];

    return NextResponse.json({ success: true, report }, { status: 200 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: msg, report }, { status: 500 });
  }
}
