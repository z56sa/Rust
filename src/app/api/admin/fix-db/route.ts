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

      // 1. Target ONLY missing, empty, non-https, or non-AniList/non-MAL posters
      const candidates = (await sql`
        SELECT id, slug, title, poster, release_year, type
        FROM animes
        WHERE poster IS NULL
           OR TRIM(poster) = ''
           OR poster LIKE '%undefined%'
           OR poster LIKE '%null%'
           OR poster NOT LIKE 'https://%'
           OR (poster NOT LIKE '%anilist.co%' AND poster NOT LIKE '%myanimelist.net%')
        ORDER BY views DESC NULLS LAST
        LIMIT ${limit} OFFSET ${offset}
      `) as Array<{
        id: string;
        slug: string;
        title: string;
        poster: string | null;
        release_year: number | null;
        type: string | null;
      }>;

      const updated: Array<{ slug: string; title: string; newPoster: string }> = [];
      const failed: Array<{ slug: string; reason: string }> = [];

      const norm = (s: string | null | undefined) =>
        (s || "").toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();

      const mapFormat = (t: string | null | undefined): string[] => {
        const u = (t || "").toUpperCase();
        if (u === "TV") return ["TV", "TV_SHORT"];
        if (u === "MOVIE") return ["MOVIE"];
        if (u === "OVA") return ["OVA"];
        if (u === "ONA") return ["ONA"];
        if (u === "SPECIAL") return ["SPECIAL"];
        return u ? [u] : [];
      };

      for (const anime of candidates) {
        try {
          const gqlQuery = `
            query ($search: String) {
              Media(search: $search, type: ANIME) {
                title {
                  romaji
                  english
                  native
                }
                seasonYear
                startDate {
                  year
                }
                format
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
          const media = aniData?.data?.Media;
          if (!media) {
            failed.push({ slug: anime.slug, reason: "No Media found on AniList" });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          // Strict match: Title + Release Year + Type
          const targetTitle = norm(anime.title);
          const candidateTitles = [
            norm(media.title?.romaji),
            norm(media.title?.english),
            norm(media.title?.native),
          ].filter(Boolean);

          const titleMatches = candidateTitles.some(
            (ct) => ct === targetTitle || ct.includes(targetTitle) || targetTitle.includes(ct)
          );
          if (!titleMatches) {
            failed.push({
              slug: anime.slug,
              reason: `Title mismatch: "${anime.title}" vs "${media.title?.romaji || media.title?.english}"`,
            });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const mediaYear: number | null = media.seasonYear || media.startDate?.year || null;
          if (anime.release_year && mediaYear && anime.release_year !== mediaYear) {
            failed.push({
              slug: anime.slug,
              reason: `Year mismatch: ${anime.release_year} vs ${mediaYear}`,
            });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const allowedFormats = mapFormat(anime.type);
          if (allowedFormats.length > 0 && media.format && !allowedFormats.includes(media.format)) {
            failed.push({
              slug: anime.slug,
              reason: `Type mismatch: ${anime.type} vs ${media.format}`,
            });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          const newPoster: string | undefined =
            media.coverImage?.extraLarge || media.coverImage?.large;

          if (!newPoster || !newPoster.startsWith("https://")) {
            failed.push({ slug: anime.slug, reason: "No valid https image URL in AniList response" });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          // Actual HEAD verification before saving
          let imgOk = false;
          let imgReason = "";
          try {
            const headRes = await fetch(newPoster, {
              method: "HEAD",
              signal: AbortSignal.timeout(5000),
            });
            const ct = headRes.headers.get("content-type") || "";
            if (headRes.status === 200 && ct.toLowerCase().startsWith("image/")) {
              imgOk = true;
            } else {
              imgReason = `Image check failed: HTTP ${headRes.status}, content-type=${ct}`;
            }
          } catch (imgErr: unknown) {
            imgReason = `Image HEAD error: ${imgErr instanceof Error ? imgErr.message : String(imgErr)}`;
          }

          if (!imgOk) {
            failed.push({ slug: anime.slug, reason: imgReason });
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }

          await sql`
            UPDATE animes
            SET poster = ${newPoster}
            WHERE id = ${anime.id}
          `;
          updated.push({ slug: anime.slug, title: anime.title, newPoster });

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
