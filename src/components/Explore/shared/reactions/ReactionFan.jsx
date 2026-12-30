import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { useI18n } from "../../../../i18n";
import { REACTIONS } from "../../../../Backend/services/explore/reactions";
import "./reactions.css";

const stop = (event) => event.stopPropagation();

// The six emojis standing in a curve around the Like button. The one being
// pointed at grows and says its name; the one already chosen has a ring.
export default function ReactionFan({ layout, aimed, current, onAim, onPick, onClose }) {
  const { t } = useI18n();
  const menuRef = useRef(null);

  useEffect(() => {
    const before = document.activeElement;
    const menu = menuRef.current;
    function onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const buttons = Array.from(menu?.querySelectorAll("button") || []);
      const at = buttons.indexOf(document.activeElement);
      buttons[(at + step + buttons.length) % buttons.length]?.focus();
    }
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (menu?.contains(document.activeElement)) before?.focus?.({ preventScroll: true });
    };
  // The emojis stay open as they were opened; onClose does the same each time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return createPortal(
    <div
      className="kt-reaction-layer"
      onClick={(event) => { event.stopPropagation(); onClose(); }}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
    >
      <div ref={menuRef} role="menu" aria-label={t("reactions.choose")} className="kt-reaction-fan" style={{ left: layout.x, top: layout.y }}>
        {REACTIONS.map((item, index) => {
          const place = layout.items[index];
          return (
            <button
              key={item.key}
              type="button"
              role="menuitemradio"
              aria-checked={current === item.key}
              aria-label={t(item.label)}
              // The name stands outside the curve, off the emoji next to it.
              data-name={Math.abs(place.y) > Math.abs(place.x) * 1.5 ? (layout.up ? "above" : "below") : layout.side === 1 ? "right" : "left"}
              data-aimed={aimed === index || undefined}
              data-chosen={current === item.key || undefined}
              className="kt-reaction-fan__item"
              style={{ "--x": `${place.x}px`, "--y": `${place.y}px`, "--wait": `${index * 22}ms` }}
              onPointerEnter={(event) => { if (event.pointerType === "mouse") onAim(index); }}
              onPointerLeave={(event) => { if (event.pointerType === "mouse") onAim(-1); }}
              onClick={(event) => { event.stopPropagation(); onPick(index); }}
            >
              <span className="kt-reaction-fan__disc" aria-hidden="true">{item.emoji}</span>
              <span className="kt-reaction-fan__name" aria-hidden="true">{t(item.label)}</span>
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
