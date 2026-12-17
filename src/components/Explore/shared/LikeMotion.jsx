import { useEffect, useRef, useState } from "react";
import { HiHandThumbUp, HiOutlineHandThumbUp } from "react-icons/hi2";
import "../../shared/feedbackMotion.css";

const SPARK_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];
const SPARKS_MS = 760;

function Sparks() {
  return (
    <span className="kt-like-sparks" aria-hidden="true">
      {SPARK_ANGLES.map((angle) => (
        <i key={angle} style={{ transform: `rotate(${angle}deg)` }}>
          <b />
        </i>
      ))}
    </span>
  );
}

// The like button's thumb: an outline until liked, then filled. Liking it
// pops the thumb and throws a small ring of sparks; unliking settles it back
// quietly. A post that arrives already liked is drawn still.
export function LikeGlyph({ liked }) {
  const [motion, setMotion] = useState(null);
  const previous = useRef(liked);

  useEffect(() => {
    if (previous.current === liked) return undefined;
    previous.current = liked;
    const id = Date.now();
    setMotion({ id, rising: liked });
    const timer = window.setTimeout(() => {
      setMotion((current) => (current?.id === id ? null : current));
    }, SPARKS_MS);
    return () => window.clearTimeout(timer);
  }, [liked]);

  const Icon = liked ? HiHandThumbUp : HiOutlineHandThumbUp;
  const iconClass = motion ? (motion.rising ? "kt-like-glyph__pop" : "kt-like-glyph__settle") : undefined;

  return (
    <span className="kt-like-glyph">
      <Icon key={motion ? `icon-${motion.id}` : "icon"} className={iconClass} aria-hidden="true" />
      {motion?.rising ? <Sparks key={`sparks-${motion.id}`} /> : null}
    </span>
  );
}

// The big thumb shown over a photo or video after a double tap. Draw it with
// a new key for each double tap; it fades out by itself.
export function LikeBurst() {
  return (
    <span className="kt-like-burst" aria-hidden="true">
      <HiHandThumbUp className="kt-like-burst__thumb" />
      <Sparks />
    </span>
  );
}
