"use client";

import { useState } from "react";
import { ImageOff, RotateCcw } from "lucide-react";

// Chapter pages sometimes disappear from the source. Instead of a broken-image
// icon the reader shows a short Arabic notice with a retry action.
export const MangaPageImage = ({
  url,
  alt,
  eager,
}: {
  url: string;
  alt: string;
  eager?: boolean;
}) => {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  if (failed) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 bg-[#0d1018] text-center">
        <ImageOff className="w-6 h-6 text-gray-600" />
        <p className="text-[11px] text-gray-500">تعذّر تحميل هذه الصفحة من المصدر</p>
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
          className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-300 hover:text-white transition"
        >
          <RotateCcw className="w-3 h-3" />
          إعادة المحاولة
        </button>
      </div>
    );
  }

  return (
    <img
      key={attempt}
      src={`/api/manga/image?url=${encodeURIComponent(url)}${attempt ? `&r=${attempt}` : ""}`}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      className="block w-full h-auto select-none"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
};
