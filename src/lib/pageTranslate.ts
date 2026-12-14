import { createHash } from "crypto";
import { isAllowedMangaImage, mangaImageHeaders } from "@/lib/manga";

// Translates a manga page image to Arabic with a vision model. The key is read
// from GEMINI_API_KEY (or GOOGLE_API_KEY) so the feature stays off until the
// owner connects a provider. Results are cached per page URL.

const MODEL = process.env.GEMINI_MODEL || "gemini-3-flash-preview";
// Backup models used when the primary one reports high demand or rate limits.
const FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS || "gemini-3.1-flash-lite,gemini-3.5-flash-lite")
  .split(",")
  .map((model) => model.trim())
  .filter(Boolean);
const CACHE_TTL = 1000 * 60 * 60 * 24 * 30;

const PROMPT = [
  "أنت مترجم مانجا محترف إلى العربية. الصورة صفحة مانجا.",
  "١) اقرأ كل نص مرئي بترتيب القراءة الياباني: من اليمين إلى اليسار ثم من الأعلى إلى الأسفل.",
  "٢) ترجم الحوار إلى عربية فصحى بسيطة تحفظ نبرة الشخصيات وأسماء الشخصيات.",
  "٣) حوّل المؤثرات الصوتية إلى محاكاة عربية طبيعية، مثل: FLOOP ← فلوووب، KLACK ← كلاك، LUB-DUB ← دقّ… دقّ، SHFF ← ششش.",
  "٤) أبقِ الأرقام والرموز واللوحات كما هي (مثل 3-E أو 45°) دون ترجمة.",
  "٥) سطر واحد لكل فقاعة أو مؤثر، بلا شرح ولا تعليق ولا أرقام صفحات.",
  '٦) إن لم يوجد نص مرئي أعد {"lines":[]}.',
  'أعد JSON فقط بهذا الشكل: {"lines":["...","..."]}',
].join(" ");

type CacheEntry = { value: string[]; exp: number };

const globalCache = globalThis as unknown as { __rustPageTranslation?: Map<string, CacheEntry> };
const cache = globalCache.__rustPageTranslation || (globalCache.__rustPageTranslation = new Map());

// Per-model cool-down after a timeout or an exhausted quota.
const globalBlocked = globalThis as unknown as { __rustTranslateBlocked?: Map<string, number> };
const blocked = globalBlocked.__rustTranslateBlocked || (globalBlocked.__rustTranslateBlocked = new Map());
const globalTimeouts = globalThis as unknown as { __rustTranslateTimeouts?: Map<string, number> };
const timeouts = globalTimeouts.__rustTranslateTimeouts || (globalTimeouts.__rustTranslateTimeouts = new Map());
const BLOCK_TIMEOUT = 5 * 60 * 1000;
const BLOCK_QUOTA = 30 * 60 * 1000;

export function translationConfigured() {
  return Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
}

function apiKey() {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
}

function pageKey(url: string) {
  return createHash("sha1").update(url).digest("hex");
}

export function cachedTranslation(url: string): string[] | null {
  const hit = cache.get(pageKey(url));
  if (!hit || hit.exp < Date.now()) return null;
  return hit.value;
}

async function loadImage(url: string): Promise<{ mime: string; data: string } | null> {
  try {
    const res = await fetch(url, {
      headers: mangaImageHeaders(url),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") || "";
    if (!/^image\//i.test(type)) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length || buffer.length > 6 * 1024 * 1024) return null;
    return { mime: type.split(";")[0], data: buffer.toString("base64") };
  } catch {
    return null;
  }
}

// Zero-width marks and bidi controls make an "empty" line that still looks
// clickable in the reader; strip them before deciding a line has no text.
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
// Scanlation credit pages (names, links, "like us on facebook") are not story
// text; translating them only fills the reader with noise.
const CREDIT_PAGE =
  /https?:\/\/|www\.|facebook|discord|patreon|twitter|scanlat|proofread|redraw|typeset|cleaner|translat|jaimini|mangadex|mangapill|kissmanga|support the (author|mangaka|official)|official (release|edition)/i;

function cleanLines(input: string[]): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const raw of input) {
    const text = raw.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
    if (text.length > 300) continue;
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    lines.push(text);
  }
  return lines;
}

function parseLines(raw: string): string[] {
  const text = raw.trim();
  const asLines = (value: unknown) =>
    Array.isArray(value) ? value.map((line) => String(line)) : null;
  const finish = (input: string[] | null) => {
    if (!input) return null;
    const lines = cleanLines(input);
    if (lines.some((line) => CREDIT_PAGE.test(line))) return [];
    return lines.slice(0, 40);
  };

  try {
    const parsed = JSON.parse(text) as { lines?: unknown };
    const lines = finish(asLines(parsed.lines));
    if (lines) return lines;
  } catch {
    // Some models answer with a plain list instead of JSON.
  }
  const jsonStart = text.indexOf("{");
  const jsonEnd = text.lastIndexOf("}");
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1)) as { lines?: unknown };
      const lines = finish(asLines(parsed.lines));
      if (lines) return lines;
    } catch {
      // fall through to raw splitting
    }
  }
  return (
    finish(
      text
        .split(/\n+/)
        .map((line) => line.replace(/^[-*\d.\s)"]+/, "").replace(/["{}[\]]+$/g, ""))
    ) || []
  );
}

export async function translatePage(url: string): Promise<{ lines: string[]; via: string }> {
  if (!isAllowedMangaImage(url)) throw new Error("bad-image-source");
  const hit = cachedTranslation(url);
  if (hit) return { lines: hit, via: "cache" };

  const key = apiKey();
  if (!key) throw new Error("not-configured");

  const image = await loadImage(url);
  if (!image) throw new Error("image-unavailable");

  // Reading text off a page needs no long reasoning; the smaller backup models
  // answer faster with light thinking and keep the same translation.
  const generationConfig = (thinking: boolean) => ({
    temperature: 0.2,
    responseMimeType: "application/json",
    responseSchema: {
      type: "object",
      properties: { lines: { type: "array", items: { type: "string" } } },
      required: ["lines"],
    },
    ...(thinking ? { thinkingConfig: { thinkingLevel: "low" } } : {}),
  });
  const requestBody = (thinking: boolean) =>
    JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ text: PROMPT }, { inline_data: { mime_type: image.mime, data: image.data } }],
        },
      ],
      generationConfig: generationConfig(thinking),
    });

  const ask = (model: string, thinking: boolean, timeoutMs: number) =>
    fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: requestBody(thinking),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

  let lastError = "provider-unavailable";
  const models = [MODEL, ...FALLBACK_MODELS];
  const attempts: string[] = [];
  for (const [index, model] of models.entries()) {
    // A model that reported an exhausted quota, or timed out twice in a row, is
    // skipped for a while so every page does not wait for it again.
    if ((blocked.get(model) || 0) > Date.now()) {
      attempts.push(`${model}:skipped`);
      continue;
    }
    // The preview model answers in a few seconds when it is healthy, but it can
    // also sit idle for minutes; cut it early and use a backup model instead.
    const timeoutMs = index === 0 ? 10000 : 25000;
    const started = Date.now();
    let res: Response;
    try {
      // Flash preview hangs when asked for light thinking, so only the smaller
      // backup models get that option.
      res = await ask(model, index > 0, timeoutMs);
      // Older models reject the thinking option; retry that model plainly.
      if (res.status === 400) res = await ask(model, false, timeoutMs);
    } catch (error) {
      const strikes = (timeouts.get(model) || 0) + 1;
      timeouts.set(model, strikes);
      // One slow answer may be a heavy page; two in a row means a stuck model.
      if (strikes >= 2) blocked.set(model, Date.now() + BLOCK_TIMEOUT);
      attempts.push(`${model}:timeout@${Date.now() - started}`);
      lastError = `provider-timeout:${String(error instanceof Error ? error.message : error).slice(0, 80)}`;
      continue;
    }

    if (!res.ok) {
      attempts.push(`${model}:${res.status}@${Date.now() - started}`);
      timeouts.delete(model);
      const detail = await res.text().catch(() => "");
      lastError = `provider-${res.status}${detail ? `:${detail.slice(0, 160)}` : ""}`;
      if (res.status === 429 || res.status === 503) blocked.set(model, Date.now() + BLOCK_QUOTA);
      // Only overload and rate limits are worth retrying with a smaller model.
      if (res.status === 429 || res.status === 500 || res.status === 503) continue;
      throw new Error(lastError);
    }

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("") || "";
    if (!raw) {
      attempts.push(`${model}:empty@${Date.now() - started}`);
      lastError = "empty-answer";
      continue;
    }

    blocked.delete(model);
    timeouts.delete(model);
    attempts.push(`${model}:ok@${Date.now() - started}`);
    const lines = parseLines(raw);
    cache.set(pageKey(url), { value: lines, exp: Date.now() + CACHE_TTL });
    return { lines, via: attempts.join(",") };
  }

  throw new Error(lastError);
}
