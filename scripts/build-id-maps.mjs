#!/usr/bin/env node
/**
 * Build src/data/animeTmdbMap.json and src/data/animeMalMap.json from offline
 * datasets (no API keys needed):
 *
 *   - manami-project/anime-offline-database  (title + synonyms -> MAL id)
 *   - Fribb/anime-lists                      (MAL id -> TMDB tv id + season)
 *
 * The TMDB ids power the MultiEmbed fallback player, which needs
 * `video_id=<tmdb>&tmdb=1&s=<season>&e=<episode>`. The old map had wrong ids
 * (black-clover pointed at "Big Mouth"), so it is rebuilt from scratch.
 *
 * Usage:
 *   node scripts/build-id-maps.mjs --animes=<path to admin animes json>
 *   node scripts/build-id-maps.mjs --animes=... --write
 */

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const write = args.includes("--write");
const animesPath = args.find((a) => a.startsWith("--animes="))?.slice("--animes=".length);
const manamiPath = args.find((a) => a.startsWith("--manami="))?.slice("--manami=".length);
const fribbPath = args.find((a) => a.startsWith("--fribb="))?.slice("--fribb=".length);

if (!animesPath) {
  console.error("Pass --animes=<path to /api/admin/animes json>");
  process.exit(1);
}

const MANAMI_URL =
  "https://github.com/manami-project/anime-offline-database/releases/latest/download/anime-offline-database-minified.json";
const FRIBB_URL = "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json";

async function loadJson(localPath, url) {
  if (localPath) return JSON.parse(fs.readFileSync(localPath, "utf8"));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status}`);
  return res.json();
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function malIdOf(entry) {
  for (const source of entry.sources || []) {
    const match = String(source).match(/myanimelist\.net\/anime\/(\d+)/);
    if (match) return Number(match[1]);
  }
  return null;
}

const animes = (JSON.parse(fs.readFileSync(animesPath, "utf8")).animes || []);
const manami = await loadJson(manamiPath, MANAMI_URL);
const fribb = await loadJson(fribbPath, FRIBB_URL);

// MAL id -> TMDB tv id + season
const fribbByMal = new Map();
for (const entry of fribb) {
  const tmdb = entry.themoviedb_id?.tv;
  if (!entry.mal_id || !tmdb) continue;
  fribbByMal.set(Number(entry.mal_id), {
    tmdb: Number(tmdb),
    season: Number(entry.season?.tmdb) || 1,
    episodes: Number(entry.episodes) || null,
  });
}

// normalized title -> manami entries
const byTitle = new Map();
for (const entry of manami.data) {
  const malId = malIdOf(entry);
  if (!malId) continue;
  const keys = new Set([entry.title, ...(entry.synonyms || [])].map(normalize).filter(Boolean));
  for (const key of keys) {
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push({ malId, year: entry.animeSeason?.year || null, type: entry.type, title: entry.title });
  }
}

const tmdbMap = {};
const malMap = {};
const stats = { total: animes.length, exact: 0, fuzzy: 0, noMal: 0, noTmdb: 0 };
const missing = [];

for (const anime of animes) {
  const key = normalize(anime.title);
  if (!key) {
    stats.noMal += 1;
    continue;
  }

  let candidates = byTitle.get(key);
  let matched = "exact";
  if (!candidates) {
    // Fall back to the slug words when the stored title has extra decorations.
    const slugKey = normalize(String(anime.slug || "").replace(/-/g, " "));
    candidates = byTitle.get(slugKey);
    matched = "fuzzy";
  }

  if (!candidates || candidates.length === 0) {
    stats.noMal += 1;
    missing.push(`${anime.slug} | ${anime.title}`);
    continue;
  }

  // Prefer the entry whose year matches the DB release year.
  const year = Number(anime.releaseYear) || null;
  candidates = [...candidates].sort((a, b) => {
    const da = year && a.year ? Math.abs(a.year - year) : 99;
    const db = year && b.year ? Math.abs(b.year - year) : 99;
    return da - db;
  });

  const best = candidates[0];
  if (matched === "exact") stats.exact += 1;
  else stats.fuzzy += 1;

  malMap[anime.slug] = best.malId;

  const tmdb = fribbByMal.get(best.malId);
  if (!tmdb) {
    stats.noTmdb += 1;
    continue;
  }
  tmdbMap[anime.slug] = { tmdb: tmdb.tmdb, season: tmdb.season };
}

console.log(JSON.stringify(stats, null, 1));
console.log(`tmdb entries: ${Object.keys(tmdbMap).length}`);
console.log(`mal entries:  ${Object.keys(malMap).length}`);
console.log("sample:", ["black-clover", "naruto", "one-piece", "detective-conan", "attack-on-titan"].map(
  (slug) => `${slug} => ${JSON.stringify(tmdbMap[slug])}`
).join("\n"));

if (write) {
  fs.writeFileSync(path.join(process.cwd(), "src/data/animeTmdbMap.json"), JSON.stringify(tmdbMap, null, 1));
  fs.writeFileSync(path.join(process.cwd(), "src/data/animeMalMap.json"), JSON.stringify(malMap, null, 1));
  fs.writeFileSync(
    path.join(process.env.TEMP || ".", "tmdb-missing.txt"),
    missing.join("\n")
  );
  console.log("written");
}
