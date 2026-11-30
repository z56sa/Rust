#!/usr/bin/env node
/**
 * Import missing episodes from Anime Slayer.
 *
 * Anime Slayer is blocked from Render's datacenter IPs, but it works from a
 * normal connection. This script fetches the episode lists locally and sends
 * them to the site's maintenance endpoint, which writes them to Neon.
 *
 * Usage:
 *   node scripts/sync-slayer.mjs --slug=one-piece            # dry-run
 *   node scripts/sync-slayer.mjs --slug=one-piece --apply
 *   node scripts/sync-slayer.mjs --all --apply --delay=400
 *   node scripts/sync-slayer.mjs --all --apply --limit=100
 *
 * Options:
 *   --base=https://rust-anime.onrender.com   site base URL
 *   --delay=400                              ms between Anime Slayer requests
 */

import fs from "node:fs";
import path from "node:path";

const SLAYER_CLIENT_ID = "android-app2";
const SLAYER_CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
const SLAYER_BASE_URL = "https://anslayer.com/anime/public/";
const SLAYER_HEADERS = {
  "Client-Id": SLAYER_CLIENT_ID,
  "Client-Secret": SLAYER_CLIENT_SECRET,
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const all = args.includes("--all");
const slugArg = args.find((arg) => arg.startsWith("--slug="))?.slice("--slug=".length);
const base = args.find((arg) => arg.startsWith("--base="))?.slice("--base=".length) || "https://rust-anime.onrender.com";
const delay = Number(args.find((arg) => arg.startsWith("--delay="))?.slice("--delay=".length) || 400);
const limit = Number(args.find((arg) => arg.startsWith("--limit="))?.slice("--limit=".length) || 0);
const KEY = "rust-fix-2026";

if (!slugArg && !all) {
  console.error("Pass --slug=<slug> or --all.");
  process.exit(1);
}

const slayerMap = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "src/data/animeSlayerMap.json"), "utf8")
);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, options = {}, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) });
      if (res.status === 429 || res.status >= 500) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      return { ok: res.ok, status: res.status, json: res.ok ? await res.json() : null };
    } catch (error) {
      if (attempt === retries) throw error;
      await sleep(1500 * (attempt + 1));
    }
  }
  return { ok: false, status: 0, json: null };
}

async function fetchSlayerEpisodes(animeId) {
  const { ok, status, json } = await fetchJson(
    `${SLAYER_BASE_URL}anime/get-anime-details?anime_id=${animeId}&fetch_episodes=Yes&more_info=No`
  );

  if (!ok) {
    throw new Error(`Anime Slayer returned ${status} for anime_id=${animeId}`);
  }

  const list = json.response?.episodes?.data || json.response?.episodes || [];

  return [...new Set(
    list
      .map((episode) => Number(episode.episode_number))
      .filter((value) => Number.isFinite(value) && value > 0)
  )].sort((a, b) => a - b);
}

async function main() {
  console.log(`Site: ${base}`);
  console.log(`${apply ? "APPLY" : "DRY-RUN"} mode`);

  const animesRes = await fetchJson(`${base}/api/admin/animes`);
  if (!animesRes.ok) {
    throw new Error(`Failed to load anime list (status ${animesRes.status})`);
  }

  const animes = animesRes.json.animes || [];
  console.log(`Anime in database: ${animes.length}`);

  const progressRes = await fetchJson(`${base}/api/admin/import-episodes?key=${KEY}`);
  if (!progressRes.ok) {
    throw new Error(`Failed to load import progress (status ${progressRes.status})`);
  }

  const storedMap = progressRes.json.animes || {};

  let targets = animes.filter((anime) => slayerMap[anime.slug]);
  if (slugArg) {
    targets = targets.filter((anime) => anime.slug === slugArg);
  }
  if (limit > 0) targets = targets.slice(0, limit);

  if (targets.length === 0) {
    console.log("No matching anime found.");
    return;
  }

  console.log(`Anime with an Anime Slayer mapping: ${targets.length}`);

  let checked = 0;
  let updatedAnime = 0;
  let insertedEpisodes = 0;
  let failed = 0;

  for (const anime of targets) {
    checked += 1;
    const stored = storedMap[anime.id];
    const slayerId = slayerMap[anime.slug];

    let indexes;
    try {
      indexes = await fetchSlayerEpisodes(slayerId);
    } catch (error) {
      failed += 1;
      console.log(`[${checked}/${targets.length}] ${anime.slug}: fetch failed — ${error.message}`);
      await sleep(delay);
      continue;
    }

    if (indexes.length === 0) {
      await sleep(delay);
      continue;
    }

    const slayerMax = indexes[indexes.length - 1];

    if (stored && slayerMax <= stored.maxNumber) {
      await sleep(delay);
      continue;
    }

    const newCount = stored
      ? indexes.filter((index) => index > stored.maxNumber).length
      : indexes.length;

    console.log(
      `[${checked}/${targets.length}] ${anime.slug}: +${newCount} episode(s) ` +
        `(stored ${stored ? stored.maxNumber : 0}, slayer ${slayerMax})`
    );

    if (apply) {
      const result = await fetchJson(
        `${base}/api/admin/import-episodes?key=${KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ animeId: anime.id, indexes }),
        }
      );

      if (!result.ok || !result.json?.success) {
        failed += 1;
        console.log(`  insert failed: ${result.json?.error || `status ${result.status}`}`);
      } else {
        if (result.json.inserted > 0) updatedAnime += 1;
        insertedEpisodes += result.json.inserted || 0;
        console.log(`  inserted ${result.json.inserted}`);
      }
    }

    await sleep(delay);
  }

  console.log("\n=== Summary ===");
  console.log(`Anime checked:     ${checked}`);
  console.log(`Anime updated:     ${updatedAnime}`);
  console.log(`Episodes inserted: ${insertedEpisodes}`);
  console.log(`Failures:          ${failed}`);
  if (!apply) console.log("\nDry-run only. Re-run with --apply to write the changes.");
}

main().catch((error) => {
  console.error("\nSync failed:", error);
  process.exit(1);
});
