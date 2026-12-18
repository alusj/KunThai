import { useEffect, useRef, useState } from "react";

import LinkifiedText from "./LinkifiedText";
import { t } from "../../../i18n";
import { useI18n as useUiLocale } from "../../../i18n/index.js";

// Whether each text needed "Read more" when it was last measured, by where it
// is shown (its classes) and the text. Explore is built again on every return
// to it, and "Read more" used to appear only after the first frame had been
// drawn (the measurement runs after it): every clamped post was a line short
// in that frame and grew by one a frame later, and as several posts above the
// screen grew, the feed moved down ~60px under the reader. A text measured
// before starts with its answer; the measurement still runs and corrects it.
const KNOWN_LIMIT = 2000;
const knownExpandable = new Map();

function rememberExpandable(key, value) {
  knownExpandable.delete(key);
  knownExpandable.set(key, value);
  if (knownExpandable.size > KNOWN_LIMIT) knownExpandable.delete(knownExpandable.keys().next().value);
}

export default function ExpandablePostText({
  text = "",
  className = "",
  textClassName = "",
  controlClassName = "text-sky-700",
  // Classes for the expanded text, e.g. a max height with its own scroll so a
  // long caption does not cover the whole Swip video.
  expandedClassName = "",
}) {
  useUiLocale();
  const value = String(text || "");
  const knownKey = `${className}|${textClassName}|${value}`;
  const [expanded, setExpanded] = useState(false);
  const [expandable, setExpandable] = useState(() => knownExpandable.get(knownKey) === true);
  const textRef = useRef(null);
  const shownTextRef = useRef(text);

  // A different text starts collapsed, with its own answer (not on mount:
  // that would drop the remembered one).
  useEffect(() => {
    if (shownTextRef.current === text) return;
    shownTextRef.current = text;
    setExpanded(false);
    setExpandable(knownExpandable.get(knownKey) === true);
  }, [text, knownKey]);

  // The text is clamped to one line; "Read more" only appears when the clamp
  // actually hides content. While expanded we keep the last measurement so
  // "Show less" stays available.
  useEffect(() => {
    if (expanded) return undefined;

    const node = textRef.current;
    if (!node) return undefined;

    function measure() {
      // Not laid out (Explore being taken down, its UrFeed tab hidden): the
      // sizes are 0, and the answer would wrongly become "fits".
      if (!node.isConnected || !node.clientHeight) return;
      const clamped = node.scrollHeight > node.clientHeight + 1;
      rememberExpandable(knownKey, clamped);
      setExpandable(clamped);
    }

    // A known answer is checked by the observer once the text is laid out;
    // measuring now would make the phone lay out posts it is skipping while
    // they are off screen (content-visibility, index.css).
    if (!knownExpandable.has(knownKey)) measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, expanded, knownKey]);

  if (!value.trim()) return null;

  return (
    <div className={className}>
      <p
        ref={textRef}
        data-scroll-region={expanded && expandedClassName ? "" : undefined}
        className={`kuntai-break ${expanded ? `whitespace-pre-wrap ${expandedClassName}` : "line-clamp-1"} ${textClassName}`}
      >
        <LinkifiedText text={value} />
      </p>
      {expandable ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setExpanded((current) => !current);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          className={`kt-pressable mt-0.5 font-black ${controlClassName}`}
        >
          {expanded ? t("explore.showLess") : t("explore.readMore")}
        </button>
      ) : null}
    </div>
  );
}
