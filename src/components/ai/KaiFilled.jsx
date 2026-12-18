import { Sparkles } from "lucide-react";

import { handoffCopy } from "../../i18n/kaiHandoff.js";
import { getLocale, t, useI18n } from "../../i18n/index.js";
import "./kaiTheme.css";

// KAI — the marks on a form KAI filled in: a gold outline and a small "KAI"
// tag on each field it answered, and a note on top saying what to do next.

/** The small "KAI" tag, as on KAI's own button. */
export function KaiTag({ className = "" }) {
  useI18n();
  return <span className={`kai-tag ${className}`}>{t("ui.literals.keb25056a8f48")}</span>;
}

/**
 * Wraps a field (or a group of choices, with `box`) KAI filled: the inputs
 * inside get the gold outline and the tag sits on the top right. `labelled`
 * when the wrapped block starts with its own label, so the tag sits beside it.
 * The box is always there, marked or not, so the field inside keeps its focus
 * when the person's first key press takes the mark off.
 */
export function KaiFilled({ on, box = false, labelled = false, className = "", children }) {
  return (
    <div className={`relative min-w-0 ${on ? `kai-filled ${box ? "kai-filled-box" : ""}` : ""} ${className}`} data-kai-filled={on ? "true" : undefined}>
      {children}
      {on ? <KaiTag className={`kai-tag-corner ${labelled ? "kai-tag-label" : ""}`} /> : null}
    </div>
  );
}

/** The note on top of a filled form: what KAI did and the button to tap. */
export function KaiHandoffNote({ show, action, className = "" }) {
  useI18n();
  if (!show) return null;
  return (
    <div role="status" className={`kai-handoff-note flex items-center gap-3 rounded-[20px] px-3.5 py-3 ${className}`}>
      <span className="kai-handoff-coin grid h-[34px] w-[34px] flex-none place-items-center rounded-full" aria-hidden="true">
        <Sparkles size={15} />
      </span>
      <span className="text-sm font-medium leading-5">{handoffCopy(getLocale(), "note", { action })}</span>
    </div>
  );
}
