import { useState } from "react";
import { Camera, LoaderCircle } from "lucide-react";

import { resizedImageUrl } from "../../Backend/lib/imageProxy";
import Photo from "./Photo";

// The two places a profile's pictures are drawn (useProfilePictures.jsx).
// `className` is the box; a tap opens the picture, or adds one when there is
// none and the person may. Both keep their own colour underneath, which is
// what shows without a picture or when it cannot be loaded.

function usePictureSource(url, width) {
  const src = url ? resizedImageUrl(url, { width, quality: 70 }) : "";
  const [failedSrc, setFailedSrc] = useState("");
  return { src: src && failedSrc !== src ? src : "", onError: () => setFailedSrc(src) };
}

function Frame({ pictures, field, className, children, ...rest }) {
  if (!pictures.canOpen(field)) return <span className={`block ${className}`} {...rest}>{children}</span>;
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        pictures.open(field);
      }}
      aria-label={pictures.label(field)}
      aria-busy={pictures.savingField === field || undefined}
      className={`block border-0 p-0 text-left ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function ProfileCover({ pictures, className = "", addClassName = "left-3 top-3", children = null }) {
  const photo = usePictureSource(pictures.urls.cover, 900);
  return (
    <Frame pictures={pictures} field="cover" className={`overflow-hidden ${className}`} data-profile-cover={photo.src ? "photo" : "plain"}>
      {photo.src ? <Photo src={photo.src} onError={photo.onError} className="h-full w-full object-cover" /> : null}
      {children}
      {pictures.canAdd("cover") ? (
        <span className={`absolute inline-flex h-9 items-center gap-1.5 rounded-full bg-black/35 px-3 text-xs font-black text-white ${addClassName}`}>
          <Camera size={15} aria-hidden="true" />
          {pictures.label("cover")}
        </span>
      ) : null}
      {pictures.savingField === "cover" ? <Saving className={`absolute ${addClassName}`} /> : null}
    </Frame>
  );
}

// `children` is what stands in for the picture: initials or an icon.
export function ProfilePicture({ pictures, className = "", corners = "rounded-2xl", width = 224, children = null }) {
  const photo = usePictureSource(pictures.urls.main, width);
  return (
    <span className={`relative inline-block shrink-0 ${corners}`}>
      <Frame pictures={pictures} field="main" className={`overflow-hidden ${corners} ${className}`}>
        <span className="relative flex h-full w-full items-center justify-center">
          {children}
          {photo.src ? <Photo src={photo.src} onError={photo.onError} className="absolute inset-0 h-full w-full object-cover" /> : null}
        </span>
      </Frame>
      {pictures.canAdd("main") ? (
        <span className="pointer-events-none absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-slate-900 text-white" aria-hidden="true">
          <Camera size={13} />
        </span>
      ) : null}
      {pictures.savingField === "main" ? <Saving className="pointer-events-none absolute -bottom-1 -right-1" /> : null}
    </span>
  );
}

function Saving({ className = "" }) {
  return (
    <span className={`grid h-7 w-7 place-items-center rounded-full bg-slate-900 text-white ${className}`} aria-hidden="true">
      <LoaderCircle size={15} className="animate-spin" />
    </span>
  );
}
