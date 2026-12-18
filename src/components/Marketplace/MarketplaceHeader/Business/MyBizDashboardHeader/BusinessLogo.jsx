import { useState } from "react";
import { resizedImageUrl } from "../../../../../Backend/lib/imageProxy";
import { useShownImage } from "../../../../../Backend/hooks/useShownImage";

export default function BusinessLogo({ initials, logoUrl }) {
  // Keep the real initials tile visible while the optional logo decodes. The
  // business identity is stable chrome and should never look like inventory
  // that is still loading. A logo already shown is drawn at once when the
  // screen is built again (useShownImage).
  const logoSrc = logoUrl ? resizedImageUrl(logoUrl, { width: 128, quality: 70 }) : "";
  const logo = useShownImage(logoSrc);
  const [failedSrc, setFailedSrc] = useState("");
  const failed = Boolean(logoSrc) && failedSrc === logoSrc;

  if (logoSrc && !failed) {
    return (
      <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-900 text-base font-bold text-white">
        <span aria-hidden="true">{initials}</span>
        <img
          ref={logo.ref}
          src={logoSrc}
          alt=""
          decoding={logo.shownBefore ? "sync" : undefined}
          onLoad={logo.onLoad}
          onError={() => setFailedSrc(resizedImageUrl(logoUrl, { width: 128, quality: 70 }))}
          className={`absolute inset-0 h-16 w-16 rounded-xl object-cover ${logo.shownBefore ? "" : "transition-opacity duration-200"} ${logo.loaded ? "opacity-100" : "opacity-0"}`}
        />
      </div>
    );
  }

  return (
    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-gray-900 text-base font-bold text-white">
      {initials}
    </div>
  );
}
