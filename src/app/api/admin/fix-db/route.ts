import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SECRET_KEY = "rust-fix-2026";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");

  if (key !== SECRET_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const NEON_URL = process.env.NEON_DATABASE_URL;
  if (!NEON_URL) {
    return NextResponse.json({ error: "NEON_DATABASE_URL not set" }, { status: 500 });
  }

  const sql = neon(NEON_URL);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const report: Record<string, any> = {};

  try {
    // Check conan records
    const conanAll = await sql`
      SELECT a.id, a.slug, a.title, 
             COUNT(e.id)::int as ep_count
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
      WHERE a.slug ILIKE '%conan%' OR a.slug ILIKE '%meitantei%'
      GROUP BY a.id, a.slug, a.title
      ORDER BY ep_count DESC
    ` as Array<{ id: string; slug: string; title: string; ep_count: number }>;

    report.conan_records = conanAll;

    const detectiveConan = conanAll.find((r) => r.slug === "detective-conan");
    const richConan = conanAll.find((r) => r.ep_count > 100);

    if (detectiveConan && richConan && detectiveConan.slug !== richConan.slug) {
      await sql`
        UPDATE episodes 
        SET anime_id = ${detectiveConan.id}
        WHERE anime_id = ${richConan.id}
      `;
      const afterCount = await sql`
        SELECT COUNT(*)::int as count FROM episodes 
        WHERE anime_id = ${detectiveConan.id}
      ` as Array<{ count: number }>;
      report.conan_fix = {
        action: "moved_episodes",
        from: richConan.slug,
        to: "detective-conan",
        episodes_now: afterCount[0].count,
      };
    } else if (detectiveConan && detectiveConan.ep_count > 100) {
      report.conan_fix = { action: "already_ok", episodes: detectiveConan.ep_count };
    } else {
      report.conan_fix = {
        action: "not_enough_data",
        conan_ep_count: detectiveConan?.ep_count ?? 0,
        all_records: conanAll,
      };
    }

    // Top 15 by episodes
    const top15 = await sql`
      SELECT a.slug, COUNT(e.id)::int as ep_count
      FROM animes a
      LEFT JOIN episodes e ON e.anime_id = a.id
      GROUP BY a.id, a.slug
      ORDER BY ep_count DESC
      LIMIT 15
    `;
    report.top15_by_episodes = top15;

    // Stats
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
