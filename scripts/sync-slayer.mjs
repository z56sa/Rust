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
 *   --max-new=150                            skip an anime when more episodes than
 *                                            this would be added in one run
 */

import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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
const delay = Number(args.find((arg) => arg.startsWith("--delay="))?.slice("--delay=".length) || 800);
const limit = Number(args.find((arg) => arg.startsWith("--limit="))?.slice("--limit=".length) || 0);
const maxNew = Number(args.find((arg) => arg.startsWith("--max-new="))?.slice("--max-new=".length) || 150);
const KEY = "rust-fix-2026";

// Words that carry no identifying weight when matching an Anime Slayer title
// against a slug.
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "no", "to", "in", "on", "wa", "ga", "wo", "ni",
  "de", "mo", "vs", "and", "or", "movie", "special", "ova", "ona", "season",
  "part", "arc", "tv", "hen", "series", "2nd", "3rd", "4th", "final",
]);

function tokensOf(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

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

async function httpJson(url, { method = "GET", headers = {}, body = null } = {}, retries = 3) {
  const args = ["-s", "--max-time", "60", "-w", "\n__STATUS__%{http_code}"];
  for (const [name, value] of Object.entries(headers)) {
    args.push("-H", `${name}: ${value}`);
  }
  if (method !== "GET") args.push("-X", method);
  if (body) args.push("--data-binary", body, "-H", "Content-Type: application/json");
  args.push(url);

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const { stdout } = await execFileAsync("curl", args, { maxBuffer: 64 * 1024 * 1024 });
      const marker = "\n__STATUS__";
      const index = stdout.lastIndexOf(marker);
      const status = index === -1 ? 0 : Number(stdout.slice(index + marker.length));
      const text = index === -1 ? "" : stdout.slice(0, index);

      if (status === 403 || status === 429 || status >= 500 || status === 0) {
        await sleep(status === 403 ? 8000 * (attempt + 1) : 2500 * (attempt + 1));
        continue;
      }

      return {
        ok: status >= 200 && status < 300,
        status,
        json: status >= 200 && status < 300 ? JSON.parse(text) : null,
      };
    } catch (error) {
      if (attempt === retries) throw error;
      await sleep(2500 * (attempt + 1));
    }
  }

  return { ok: false, status: 0, json: null };
}

async function fetchSlayerEpisodes(animeId) {
  const { ok, status, json } = await httpJson(
    `${SLAYER_BASE_URL}anime/get-anime-details?anime_id=${animeId}&fetch_episodes=Yes&more_info=No`,
    { headers: SLAYER_HEADERS }
  );

  if (!ok) {
    throw new Error(`Anime Slayer returned ${status} for anime_id=${animeId}`);
  }

  const list = json.response?.episodes?.data || json.response?.episodes || [];
  const indexes = [...new Set(
    list
      .map((episode) => Number(episode.episode_number))
      .filter((value) => Number.isFinite(value) && value > 0)
  )].sort((a, b) => a - b);

  return { name: json.response?.anime_name || "", indexes };
}

async function main() {
  console.log(`Site: ${base}`);
  console.log(`${apply ? "APPLY" : "DRY-RUN"} mode`);

  const animesRes = await httpJson(`${base}/api/admin/animes`);
  if (!animesRes.ok) {
    throw new Error(`Failed to load anime list (status ${animesRes.status})`);
  }

  const animes = animesRes.json.animes || [];
  console.log(`Anime in database: ${animes.length}`);

  const progressRes = await httpJson(`${base}/api/admin/import-episodes?key=${KEY}`);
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
  let skipped = 0;

  for (const anime of targets) {
    checked += 1;
    const stored = storedMap[anime.id];
    const slayerId = slayerMap[anime.slug];

    let details;
    try {
      details = await fetchSlayerEpisodes(slayerId);
    } catch (error) {
      failed += 1;
      console.log(`[${checked}/${targets.length}] ${anime.slug}: fetch failed — ${error.message}`);
      await sleep(delay);
      continue;
    }

    const indexes = details.indexes;

    if (indexes.length === 0) {
      await sleep(delay);
      continue;
    }

    // A movie can only have one episode. A longer list means the slug points at
    // the wrong Anime Slayer id.
    if (anime.type === "Movie" && indexes.length > 1) {
      skipped += 1;
      console.log(
        `[${checked}/${targets.length}] ${anime.slug}: skipped — movie mapped to ${indexes.length} episodes (${details.name})`
      );
      await sleep(delay);
      continue;
    }

    // Guard against stale mappings: the provider title must share at least one
    // meaningful word with the slug.
    const slugTokens = tokensOf(anime.slug);
    const slayerTokens = new Set(tokensOf(details.name));
    const overlap = slugTokens.filter((token) => slayerTokens.has(token)).length;
    if (slugTokens.length > 0 && overlap === 0) {
      skipped += 1;
      console.log(
        `[${checked}/${targets.length}] ${anime.slug}: skipped — Anime Slayer title "${details.name}" does not match`
      );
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

    if (newCount > maxNew) {
      skipped += 1;
      console.log(
        `[${checked}/${targets.length}] ${anime.slug}: skipped — +${newCount} episodes exceeds --max-new=${maxNew} ` +
          `(stored ${stored ? stored.maxNumber : 0}, slayer ${slayerMax}, ${details.name})`
      );
      await sleep(delay);
      continue;
    }

    console.log(
      `[${checked}/${targets.length}] ${anime.slug}: +${newCount} episode(s) ` +
        `(stored ${stored ? stored.maxNumber : 0}, slayer ${slayerMax})`
    );

    if (apply) {
      const result = await httpJson(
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
  console.log(`Skipped:           ${skipped}`);
  console.log(`Failures:          ${failed}`);
  if (!apply) console.log("\nDry-run only. Re-run with --apply to write the changes.");
}

main().catch((error) => {
  console.error("\nSync failed:", error);
  process.exit(1);
});
