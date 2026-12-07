"use client";

import { useState } from "react";
import { Shuffle, Loader2 } from "lucide-react";

type Pick = { slug: string; title: string };

// A "random anime name" button. Every click replaces the label with a
// different random show *in place* — it never navigates away from the page.
export function RandomAnimeButton({ initial }: { initial: Pick | null }) {
  const [current, setCurrent] = useState<Pick | null>(initial);
  const [loading, setLoading] = useState(false);
  const [pulse, setPulse] = useState(0);

  async function roll() {
    if (loading) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ t: String(Date.now()) });
      if (current?.slug) params.set("exclude", current.slug);
      const res = await fetch(`/api/random-anime?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as Pick & { success?: boolean };
      if (data?.slug) {
        setCurrent({ slug: data.slug, title: data.title });
        setPulse((value) => value + 1);
      }
    } catch {
      // Keep the current name if the request fails.
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex items-center justify-center gap-3">
      <span className="text-xs sm:text-sm text-zinc-500 font-medium">
        لا تعرف ماذا تشاهد؟ جرّب:
      </span>
      <button
        type="button"
        onClick={roll}
        disabled={loading}
        aria-busy={loading}
        className="group inline-flex items-center gap-2 bg-gradient-to-l from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 disabled:opacity-70 text-white px-5 py-2.5 rounded-full font-bold text-xs sm:text-sm shadow-lg shadow-rose-900/30 transition-all hover:scale-105 active:scale-95 max-w-[70vw]"
        title="اضغط لعرض اسم أنمي عشوائي آخر"
      >
        {loading ? (
          <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
        ) : (
          <Shuffle className="w-4 h-4 shrink-0 transition-transform group-hover:rotate-180" />
        )}
        <span
          key={pulse}
          className="truncate animate-[fadeIn_.25s_ease-out]"
        >
          {current?.title || "أنمي عشوائي"}
        </span>
      </button>
    </div>
  );
}
