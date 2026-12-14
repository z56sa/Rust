import { NextRequest } from "next/server";
import { translationConfigured, translatePage, cachedTranslation } from "@/lib/pageTranslate";
import { isAllowedMangaImage } from "@/lib/manga";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Per-IP guard so one visitor cannot burn the provider quota for everyone.
const globalLimits = globalThis as unknown as { __rustTranslateHits?: Map<string, { count: number; reset: number }> };
const hits = globalLimits.__rustTranslateHits || (globalLimits.__rustTranslateHits = new Map());

const WINDOW = 60 * 60 * 1000;
const LIMIT = 150;

function allow(ip: string) {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || entry.reset < now) {
    hits.set(ip, { count: 1, reset: now + WINDOW });
    return true;
  }
  if (entry.count >= LIMIT) return false;
  entry.count += 1;
  return true;
}

export async function POST(req: NextRequest) {
  let body: { url?: string } = {};
  try {
    body = (await req.json()) as { url?: string };
  } catch {
    return Response.json({ error: "طلب غير صالح" }, { status: 400 });
  }

  const url = typeof body.url === "string" ? body.url : "";
  if (!url || url.length > 2000 || !isAllowedMangaImage(url)) {
    return Response.json({ error: "رابط الصورة غير مدعوم" }, { status: 400 });
  }

  if (!translationConfigured()) {
    return Response.json({ error: "خدمة الترجمة غير مهيّأة بعد" }, { status: 501 });
  }

  const cached = cachedTranslation(url);
  if (cached) return Response.json({ lines: cached, cached: true, via: "cache" });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!allow(ip)) {
    return Response.json({ error: "تم بلوغ حد الترجمة لهذه الساعة، حاول لاحقًا" }, { status: 429 });
  }

  try {
    const { lines, via } = await translatePage(url);
    return Response.json({ lines, cached: false, via });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error);
    console.error("[manga-translate]", message);
    if (message === "not-configured") {
      return Response.json({ error: "خدمة الترجمة غير مهيّأة بعد" }, { status: 501 });
    }
    return Response.json({
      error: "تعذّر ترجمة هذه الصفحة حاليًا",
      code: message.split(":")[0],
      ...(process.env.TRANSLATE_DEBUG ? { detail: message } : {}),
    }, { status: 502 });
  }
}
