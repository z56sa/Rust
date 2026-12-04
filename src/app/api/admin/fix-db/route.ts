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
    if (action === "auto-posters") {
      const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><title>تحديث البوسترات تلقائياً</title>
<style>body{font-family:sans-serif;background:#0b0e17;color:#fff;padding:40px;text-align:center}
.box{max-width:600px;margin:auto;background:#131722;padding:24px;border-radius:12px;border:1px solid #2a3142}
.log{text-align:left;direction:ltr;background:#090b10;padding:12px;border-radius:8px;max-height:300px;overflow:auto;font-size:12px;margin-top:16px}
</style></head>
<body><div class="box">
<h2>جاري تحديث جميع البوسترات تلقائياً...</h2>
<p id="status">جاري البدء...</p>
<div class="log" id="log"></div>
</div>
<script>
(async function(){
  let offset = 0, limit = 30, totalUpdated = 0, totalChecked = 0;
  const statusEl = document.getElementById('status');
  const logEl = document.getElementById('log');
  while (true) {
    statusEl.textContent = 'جاري فحص من ' + offset + ' إلى ' + (offset + limit) + ' | تم تحديث: ' + totalUpdated;
    try {
      const res = await fetch('/api/admin/fix-db?key=${SECRET_KEY}&action=fix-posters&offset=' + offset + '&limit=' + limit);
      const data = await res.json();
      if (!data.success || !data.checked) {
        statusEl.textContent = 'اكتمل! تم فحص ' + totalChecked + ' وتحديث ' + totalUpdated + ' بوستر.';
        break;
      }
      totalChecked += data.checked;
      totalUpdated += data.updatedCount;
      logEl.innerHTML = '<div>Offset ' + offset + ': checked=' + data.checked + ', updated=' + data.updatedCount + ', failed=' + data.failedCount + '</div>' + logEl.innerHTML;
      if (data.checked < limit) {
        statusEl.textContent = 'اكتمل! تم فحص ' + totalChecked + ' وتحديث ' + totalUpdated + ' بوستر.';
        break;
      }
      offset += limit;
    } catch (e) {
      logEl.innerHTML = '<div style="color:#f87171">Error at offset ' + offset + ': ' + e.message + '</div>' + logEl.innerHTML;
      offset += limit;
    }
  }
})();
</script></body></html>`;
      return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (action === "fix-posters") {
      const limit = Math.min(Number(searchParams.get("limit") || "25"), 50);
      const offset = Number(searchParams.get("offset") || "0");

      // 1. Restrict query ONLY to missing, empty, or non-https posters
      const candidates = (await sql`
        SELECT id, slug, title, poster
        FROM animes
        WHERE poster IS NULL
           OR TRIM(poster) = ''
           OR poster LIKE '%undefined%'
           OR poster LIKE '%null%'
           OR poster NOT LIKE 'https://%'
        ORDER BY views DESC NULLS LAST
        LIMIT ${limit} OFFSET ${offset}
      `) as Array<{ id: string; slug: string; title: string; poster: string }>;

      const updated: Array<{ slug: string; title: string; newPoster: string }> = [];
      const failed: Array<{ slug: string; reason: string }> = [];

      for (const anime of candidates) {
        try {
          // Fetch official key-visual poster from AniList GraphQL API
          const gqlQuery = `
            query ($search: String) {
              Media(search: $search, type: ANIME) {
                coverImage {
                  extraLarge
                  large
                }
              }
            }
          `;
          const aniRes = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              query: gqlQuery,
              variables: { search: anime.title },
            }),
            signal: AbortSignal.timeout(6000),
          });

          if (!aniRes.ok) {
            failed.push({ slug: anime.slug, reason: `AniList HTTP ${aniRes.status}` });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const aniData = await aniRes.json();
          const newPoster: string | undefined =
            aniData?.data?.Media?.coverImage?.extraLarge ||
            aniData?.data?.Media?.coverImage?.large;

          // 2. Validate new URL before saving; skip if invalid/missing
          if (newPoster && newPoster.startsWith("https://")) {
            await sql`
              UPDATE animes
              SET poster = ${newPoster}
              WHERE id = ${anime.id}
            `;
            updated.push({ slug: anime.slug, title: anime.title, newPoster });
          } else {
            failed.push({ slug: anime.slug, reason: "No valid https image in AniList response" });
          }

          // Respect AniList rate limit (~90 req/min)
          await new Promise((r) => setTimeout(r, 700));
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
