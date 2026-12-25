import { useState } from "react";

import { resizedImageUrl } from "../../../../../Backend/lib/imageProxy";
import Photo from "../../../../shared/Photo";

// The shop's cover picture across the top of its dashboard card, with the
// green band under it: that is what shows when there is no picture, or it
// cannot be loaded. The card does not clip (the Trusted tag sits on its top
// edge), so the cover rounds its own corners.
export default function BusinessCover({ url = "" }) {
  const src = url ? resizedImageUrl(url, { width: 900, quality: 70 }) : "";
  const [failedSrc, setFailedSrc] = useState("");

  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 h-28 overflow-hidden rounded-t-[23px] bg-gradient-to-br from-emerald-800 via-emerald-700 to-teal-600 sm:h-36"
      aria-hidden="true"
      data-seller-cover={src && failedSrc !== src ? "photo" : "plain"}
    >
      {src && failedSrc !== src ? <Photo src={src} onError={() => setFailedSrc(src)} className="h-full w-full" /> : null}
    </div>
  );
}
