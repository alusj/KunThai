import { useState } from "react";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import Photo from "../../shared/Photo";
import { useI18n as useUiLocale } from "../../../i18n/index.js";

export default function Avatar({ name = "KunThai", src = "", size = "md" }) {
  useUiLocale();
  const [failedUrl, setFailedUrl] = useState("");
  const thumbnail = resizedImageUrl(src, { width: size === "xl" ? 256 : 128, quality: 70 });
  const imageUrl = failedUrl === thumbnail ? src : thumbnail;
  const sizes = {
    xs: "h-6 w-6 text-[11px]",
    sm: "h-9 w-9 text-sm",
    md: "h-11 w-11 text-base",
    lg: "h-14 w-14 text-lg",
    xl: "h-[72px] w-[72px] text-2xl",
  };

  if (src && failedUrl !== src) {
    return (
      <Photo
        src={imageUrl}
        alt={name}
        onError={() => setFailedUrl(imageUrl)}
        className={`flex-none rounded-full bg-slate-200 ring-2 ring-white ${sizes[size] ?? sizes.md}`}
      />
    );
  }

  return (
    <div
      className={`flex flex-none items-center justify-center rounded-full bg-sky-100 font-black text-sky-700 ring-2 ring-white ${sizes[size] ?? sizes.md}`}
    >
      {(name || "K").slice(0, 1).toUpperCase()}
    </div>
  );
}
