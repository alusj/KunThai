import { useShownImage } from "../../Backend/hooks/useShownImage";
import { photoPreviewUrl } from "../../Backend/lib/photoPreviewModel";
import "./photo.css";

// Every photo in a box of a set size. The photo's tiny copy, which came with
// the text (photoPreviewModel.js), is there from the first frame, and the
// photo fades in on top of it. A photo with no tiny copy fades in on the
// box's own colour. Nothing shimmers. A photo already seen since the app
// opened is simply there.
//
// `className` is the box: its size, corners and hover motion.
export default function Photo({ src, alt = "", className = "", onLoad, onError, draggable, ...image }) {
  const photo = useShownImage(src);
  const tiny = photo.settled ? "" : photoPreviewUrl(src);

  return (
    <span className={`kt-photo ${/\bobject-contain\b/.test(className) ? "kt-photo-whole" : ""} ${className}`}>
      {tiny ? <img src={tiny} alt="" aria-hidden="true" draggable={false} className="kt-photo-tiny" /> : null}
      <img
        {...image}
        ref={photo.ref}
        src={src}
        alt={alt}
        draggable={draggable}
        decoding={photo.shownBefore ? "sync" : "async"}
        onLoad={(event) => {
          photo.onLoad(event);
          onLoad?.(event);
        }}
        onError={onError}
        className={`kt-photo-real ${photo.loaded ? "is-shown" : ""} ${photo.shownBefore ? "is-instant" : ""}`}
      />
    </span>
  );
}
