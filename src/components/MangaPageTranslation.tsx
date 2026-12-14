"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Languages, Loader2, Sparkles } from "lucide-react";

type State = "idle" | "loading" | "done" | "error" | "off";

// Shows the Arabic text of one manga page under its image. When automatic mode
// is on, a page is translated as soon as it scrolls close to the viewport, so
// an English chapter reads in Arabic without extra clicks.
export const MangaPageTranslation = ({ url, auto = false }: { url: string; auto?: boolean }) => {
  const [state, setState] = useState<State>("idle");
  const [lines, setLines] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const holder = useRef<HTMLDivElement | null>(null);
  const requested = useRef(false);

  const translate = useCallback(async () => {
    if (requested.current) return;
    requested.current = true;
    setState("loading");
    setMessage("");
    try {
      const res = await fetch("/api/manga/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json()) as { lines?: string[]; error?: string };
      if (!res.ok) {
        setState(res.status === 501 ? "off" : "error");
        setMessage(data.error || "تعذّرت الترجمة");
        requested.current = false;
        return;
      }
      setLines(Array.isArray(data.lines) ? data.lines : []);
      setState("done");
    } catch {
      setState("error");
      setMessage("تعذّر الاتصال بخدمة الترجمة");
      requested.current = false;
    }
  }, [url]);

  useEffect(() => {
    if (!auto || state !== "idle" || !holder.current) return;
    const node = holder.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          void translate();
        }
      },
      { rootMargin: "800px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [auto, state, translate]);

  if (state === "off") {
    return (
      <div ref={holder} className="border-t border-gray-800/70 bg-[#0d1018] px-3 py-2">
        <p className="text-[11px] text-amber-400/80">خدمة الترجمة غير مهيّأة على الموقع</p>
      </div>
    );
  }

  // Pages without dialogue (covers, credits, silent panels) need no block at all.
  if (state === "done" && !lines.length) return null;

  return (
    <div ref={holder} className="border-t border-gray-800/70 bg-[#0d1018]">
      <div className="flex items-center justify-between gap-3 px-3 py-2">
        <p className="text-[11px] text-gray-500">
          {state === "loading"
            ? "جارٍ ترجمة الصفحة…"
            : state === "done"
              ? lines.length
                ? "ترجمة عربية لهذه الصفحة"
                : "لا يوجد نص في هذه الصفحة"
              : "النص العربي لهذه الصفحة"}
        </p>

        <div className="flex items-center gap-2">
          {state === "done" ? (
            <button
              type="button"
              onClick={() => setState("idle")}
              className="text-[11px] font-bold text-gray-400 hover:text-white transition"
            >
              إخفاء
            </button>
          ) : (
            <button
              type="button"
              onClick={translate}
              disabled={state === "loading"}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-[#181d2e] border border-gray-700 text-gray-200 hover:bg-[#232a40] disabled:opacity-60 transition"
            >
              {state === "loading" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Languages className="w-3.5 h-3.5" />
              )}
              {state === "loading" ? "جارٍ الترجمة…" : "ترجم الصفحة"}
            </button>
          )}
        </div>
      </div>

      {state === "error" && message ? <p className="px-3 pb-2 text-[11px] text-rose-400">{message}</p> : null}

      {state === "done" && lines.length ? (
        <div className="px-3 pb-3 space-y-1.5">
          <div className="flex items-center gap-1 text-[10px] text-rose-300/80">
            <Sparkles className="w-3 h-3" />
            النص العربي
          </div>
          <ul className="space-y-1 text-sm leading-relaxed text-gray-200">
            {lines.map((line, index) => (
              <li key={`${index}-${line.slice(0, 12)}`} className="bg-[#151a26] border border-gray-800 rounded-lg px-3 py-1.5">
                {line}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
};
