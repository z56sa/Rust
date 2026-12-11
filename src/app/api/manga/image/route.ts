import { NextRequest } from "next/server";
import { isAllowedMangaImage, MANGA_USER_AGENT } from "@/lib/mangadex";

export const runtime = "nodejs";

// Serves chapter pages from the manga source through our own domain, so the
// reader never sends the visitor to another website.
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("url");
  if (!raw || raw.length > 2000 || !isAllowedMangaImage(raw)) {
    return new Response("Invalid image", { status: 400 });
  }

  try {
    const upstream = await fetch(raw, {
      headers: {
        "User-Agent": MANGA_USER_AGENT,
        Referer: "https://mangadex.org/",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });

    if (!upstream.ok || !upstream.body) {
      return new Response("Image unavailable", { status: upstream.status || 502 });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
        "Cache-Control": "public, max-age=86400, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Image unavailable", { status: 502 });
  }
}
