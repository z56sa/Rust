#!/usr/bin/env node
/**
 * Repair episode numbering in the Neon PostgreSQL database.
 *
 * Some import scripts stored a sequential index in `episodes.number` while the
 * real episode number stayed inside `episodes.title` (e.g. "الحلقة : 1218").
 * This script reads the title, extracts the real number and (with --apply)
 * writes it back to `episodes.number`.
 *
 * Usage:
 *   node scripts/renumber-episodes.mjs                 # dry-run, all anime
 *   node scripts/renumber-episodes.mjs --slug=one-piece
 *   node scripts/renumber-episodes.mjs --apply         # write changes
 *   node scripts/renumber-episodes.mjs --apply --dedupe
 *
 * Environment:
 *   NEON_DATABASE_URL=postgres://...   (or DATABASE_URL)
 *
 * The parser below must stay in sync with src/lib/episodeNumber.ts.
 */

import { config } from "dotenv";
config({ path: ".env.local" });
config({ path: ".env" });

import pg from "pg";

const { Client } = pg;

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const dedupe = args.includes("--dedupe");
const slugArg = args.find((arg) => arg.startsWith("--slug="))?.slice("--slug=".length);

const connectionString =
  process.env.NEON_DATABASE_URL ||
  process.env.DATABASE_URL ||
  process.env.PRISMA_DATABASE_URI;

if (!connectionString) {
  console.error("Missing NEON_DATABASE_URL (or DATABASE_URL) environment variable.");
  process.exit(1);
}

if (!/^postgres(ql)?:\/\//.test(connectionString)) {
  console.error("The database URL must start with postgres:// or postgresql://");
  process.exit(1);
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function normalizeDigits(value) {
  return value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(EXTENDED_ARABIC_DIGITS.indexOf(digit)));
}

function parseEpisodeNumber(title, fallback) {
  if (!title) return fallback;

  const text = normalizeDigits(String(title));
  const patterns = [
    /(?:الحلقة|الحلقات|حلقة)\s*(?:رقم)?\s*[:\-–—]?\s*(\d+(?:\.\d+)?)/i,
    /(?:episode|ep\.?)\s*(?:number|no\.?)?\s*[:\-–—]?\s*(\d+(?:\.\d+)?)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;

    const raw = match[1];
    const value = Number(raw);
    const digitCount = raw.replace(/\D/g, "").length;

    if (!Number.isFinite(value) || value <= 0) continue;
    if (digitCount > 5 || value > 20000) continue;

    return value;
  }

  return fallback;
}

function isGenericTitle(title) {
  return /^الحلقة\s*\d+(?:\.\d+)?\s*$/i.test(String(title || "").trim());
}

function scoreRow(row, serverCount) {
  let score = serverCount * 10;
  if (row.number === row.real) score += 4;
  if (row.thumbnail) score += 2;
  if (row.title && !isGenericTitle(row.title)) score += 1;
  return score;
}

async function updateNumbers(client, changes) {
  const chunkSize = 500;

  for (let offset = 0; offset < changes.length; offset += chunkSize) {
    const chunk = changes.slice(offset, offset + chunkSize);
    const values = chunk
      .map(
        (_, index) =>
          `($${index * 2 + 1}::text, $${index * 2 + 2}::double precision)`
      )
      .join(", ");
    const params = chunk.flatMap((change) => [change.id, change.real]);

    await client.query(
      `UPDATE episodes AS e
          SET number = v.ep_number
         FROM (VALUES ${values}) AS v(id, ep_number)
        WHERE e.id = v.id`,
      params
    );
  }
}

async function main() {
  const needsSsl = /neon\.tech|sslmode=require/i.test(connectionString);
  const client = new Client({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
  await client.connect();

  try {
    const animeQuery = slugArg
      ? "SELECT id, slug, title FROM animes WHERE slug = $1"
      : "SELECT id, slug, title FROM animes ORDER BY title";
    const animeRows = (await client.query(animeQuery, slugArg ? [slugArg] : [])).rows;

    if (animeRows.length === 0) {
      console.log(slugArg ? `No anime found with slug "${slugArg}".` : "No anime found.");
      return;
    }

    console.log(
      `${apply ? "APPLY" : "DRY-RUN"} mode | ${animeRows.length} anime | dedupe=${
        dedupe ? "on" : "off"
      }`
    );

    let animeChanged = 0;
    let totalRenumbered = 0;
    let totalDuplicateGroups = 0;
    let totalDeleted = 0;

    for (const anime of animeRows) {
      const episodeRows = (
        await client.query(
          `SELECT id, number, title, thumbnail
             FROM episodes
            WHERE anime_id = $1
            ORDER BY number ASC`,
          [anime.id]
        )
      ).rows;

      if (episodeRows.length === 0) continue;

      const groups = new Map();
      const changes = [];

      for (const row of episodeRows) {
        const storedNumber = Number(row.number);
        const real = parseEpisodeNumber(row.title, storedNumber);
        const normalized = { ...row, number: storedNumber, real };

        if (!groups.has(real)) groups.set(real, []);
        groups.get(real).push(normalized);

        if (real !== storedNumber) changes.push(normalized);
      }

      const duplicateGroups = [...groups.entries()].filter(
        ([, rows]) => rows.length > 1
      );

      if (changes.length === 0 && duplicateGroups.length === 0) continue;

      animeChanged += 1;
      totalRenumbered += changes.length;
      totalDuplicateGroups += duplicateGroups.length;

      console.log(
        `\n${anime.title} (${anime.slug}): ${episodeRows.length} rows, ` +
          `${changes.length} to renumber, ${duplicateGroups.length} duplicate group(s)`
      );

      for (const change of changes.slice(0, 3)) {
        console.log(
          `  #${change.number} -> ${change.real}  "${String(change.title).slice(0, 60)}"`
        );
      }
      if (changes.length > 3) console.log(`  ... ${changes.length - 3} more`);

      for (const [real, rows] of duplicateGroups.slice(0, 3)) {
        console.log(`  duplicate #${real}: ${rows.length} rows`);
      }
      if (duplicateGroups.length > 3) {
        console.log(`  ... ${duplicateGroups.length - 3} more duplicate group(s)`);
      }

      if (!apply) continue;

      if (changes.length > 0) {
        await updateNumbers(client, changes);
      }

      if (dedupe && duplicateGroups.length > 0) {
        const duplicateIds = duplicateGroups.flatMap(([, rows]) =>
          rows.map((row) => row.id)
        );
        const serverCounts = new Map(
          (
            await client.query(
              `SELECT episode_id, count(*)::int AS count
                 FROM episode_servers
                WHERE episode_id = ANY($1::text[])
                GROUP BY episode_id`,
              [duplicateIds]
            )
          ).rows.map((row) => [row.episode_id, row.count])
        );

        const idsToDelete = [];

        for (const [, rows] of duplicateGroups) {
          const sorted = [...rows].sort(
            (a, b) =>
              scoreRow(b, serverCounts.get(b.id) || 0) -
              scoreRow(a, serverCounts.get(a.id) || 0)
          );
          const [keep, ...rest] = sorted;
          if (!keep) continue;
          for (const row of rest) idsToDelete.push(row.id);
        }

        if (idsToDelete.length > 0) {
          await client.query(
            "DELETE FROM episode_servers WHERE episode_id = ANY($1::text[])",
            [idsToDelete]
          );
          await client.query(
            "DELETE FROM download_links WHERE episode_id = ANY($1::text[])",
            [idsToDelete]
          );
          await client.query(
            "DELETE FROM episodes WHERE id = ANY($1::text[])",
            [idsToDelete]
          );
          totalDeleted += idsToDelete.length;
        }
      }
    }

    console.log("\n=== Summary ===");
    console.log(`Anime with changes:   ${animeChanged}`);
    console.log(`Episodes renumbered:  ${totalRenumbered}`);
    console.log(`Duplicate groups:     ${totalDuplicateGroups}`);
    if (dedupe) console.log(`Duplicate rows deleted: ${totalDeleted}`);
    if (!apply) console.log("\nDry-run only. Re-run with --apply to write the changes.");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("\nRenumber failed:", error);
  process.exit(1);
});
