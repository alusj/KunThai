import { useState } from "react";

import { resizedImageUrl } from "../../../../../Backend/lib/imageProxy";
import { useShownImage } from "../../../../../Backend/hooks/useShownImage";

// The shop's cover picture across the top of its dashboard card, with the
// green band under it: that is what shows while the picture loads, when there
// is none, and when it cannot be loaded. The card does not clip (the Trusted
// tag sits on its top edge), so the cover rounds its own corners.
export default function BusinessCover({ url = "" }) {
  const src = url ? resizedImageUrl(url, { width: 900, quality: 70 }) : "";
  const cover = useShownImage(src);
  const [failedSrc, setFailedSrc] = useState("");

  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 h-28 overflow-hidden rounded-t-[23px] bg-gradient-to-br from-emerald-800 via-emerald-700 to-teal-600 sm:h-36"
      aria-hidden="true"
      data-seller-cover={src && failedSrc !== src ? "photo" : "plain"}
    >
      {src && failedSrc !== src ? (
        <img
          ref={cover.ref}
          src={src}
          alt=""
          decoding={cover.shownBefore ? "sync" : undefined}
          onLoad={cover.onLoad}
          onError={() => setFailedSrc(src)}
          className={`h-full w-full object-cover ${cover.shownBefore ? "" : "transition-opacity duration-200"} ${cover.loaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
    </div>
  );
}
