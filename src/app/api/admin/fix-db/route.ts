import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SECRET_KEY = "rust-fix-2026";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");
  const action = searchParams.get("action") || "diagnose";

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
    if (action === "fix-posters") {
      const limit = Math.min(Number(searchParams.get("limit") || "25"), 50);
      const offset = Number(searchParams.get("offset") || "0");

      // Find animes with missing, empty, or potentially broken external posters
      const candidates = (await sql`
        SELECT id, slug, title, poster
        FROM animes
        WHERE poster IS NULL
           OR poster = ''
           OR poster LIKE '%undefined%'
           OR poster LIKE '%null%'
           OR poster NOT LIKE '%myanimelist.net%'
        ORDER BY views DESC NULLS LAST
        LIMIT ${limit} OFFSET ${offset}
      `) as Array<{ id: string; slug: string; title: string; poster: string }>;

      const updated: Array<{ slug: string; title: string; newPoster: string }> = [];
      const failed: Array<{ slug: string; reason: string }> = [];

      for (const anime of candidates) {
        try {
          // Check if current poster is actually reachable
          let isBroken = !anime.poster || anime.poster.includes("undefined") || anime.poster.includes("null");
          if (!isBroken && anime.poster.startsWith("http")) {
            try {
              const headRes = await fetch(anime.poster, {
                method: "HEAD",
                signal: AbortSignal.timeout(3000),
              });
              if (!headRes.ok) isBroken = true;
            } catch {
              isBroken = true;
            }
          }

          if (!isBroken) continue;

          // Fetch official poster from Jikan (MyAnimeList)
          const jikanRes = await fetch(
            `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(anime.title)}&limit=1`,
            { signal: AbortSignal.timeout(5000) }
          );
          if (!jikanRes.ok) {
            failed.push({ slug: anime.slug, reason: `Jikan HTTP ${jikanRes.status}` });
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }

          const jikanData = await jikanRes.json();
          const newPoster =
            jikanData?.data?.[0]?.images?.jpg?.large_image_url ||
            jikanData?.data?.[0]?.images?.jpg?.image_url;

          if (newPoster) {
            await sql`
              UPDATE animes
              SET poster = ${newPoster}
              WHERE id = ${anime.id}
            `;
            updated.push({ slug: anime.slug, title: anime.title, newPoster });
          } else {
            failed.push({ slug: anime.slug, reason: "No image in Jikan response" });
          }

          // Respect Jikan rate limit
          await new Promise((r) => setTimeout(r, 400));
        } catch (e: unknown) {
          failed.push({
            slug: anime.slug,
            reason: e instanceof Error ? e.message : String(e),
          });
        }
      }

      return NextResponse.json({
        success: true,
        action: "fix-posters",
        checked: candidates.length,
        updatedCount: updated.length,
        failedCount: failed.length,
        updated,
        failed,
        nextOffset: offset + limit,
      });
    }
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
