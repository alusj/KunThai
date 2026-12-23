import { useEffect, useId, useRef, useState } from "react";
import { HiCheck, HiChevronDown } from "react-icons/hi2";

import { sameText } from "../../../../Backend/services/explore/verificationSuggestions";

const boxClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50";

/**
 * A field that opens a dropdown: a text field with "Add" on top for one's own
 * words, ready-made answers below. Tapping an answer picks it and closes.
 * With no suggestions it is a plain text field.
 */
export default function SuggestionField({ label, hint = "", value, suggestions, onChange, disabled, maxLength, footer = null, v }) {
  const labelId = useId();
  const listId = useId();
  const rootRef = useRef(null);
  const panelRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState("");
  const chosen = String(value || "").trim();
  const typed = own.trim();
  const shown = typed ? suggestions.filter((item) => item.toLowerCase().includes(typed.toLowerCase())) : suggestions;

  useEffect(() => {
    if (!open) return undefined;
    panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    function onOutside(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [open]);

  function choose(text) {
    onChange(text);
    setOwn("");
    setOpen(false);
  }

  function onKeyDown(event) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative block" role="group" aria-labelledby={labelId} onKeyDown={onKeyDown} data-suggestion-field>
      <span id={labelId} className="text-[13px] font-semibold text-slate-800">{label}</span>
      {hint ? <span className="mt-0.5 block text-xs font-medium leading-5 text-slate-500">{hint}</span> : null}
      {suggestions.length ? (
        <button
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((current) => !current)}
          className={`${boxClass} mt-1 flex items-center justify-between gap-2 text-left`}
        >
          <span className={`min-w-0 truncate ${chosen ? "" : "text-slate-400"}`}>{chosen || v("suggestionChoose")}</span>
          <HiChevronDown aria-hidden="true" className={`flex-none text-slate-500 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      ) : (
        <input
          className={`${boxClass} mt-1`}
          value={value}
          maxLength={maxLength}
          disabled={disabled}
          aria-labelledby={labelId}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {open && suggestions.length ? (
        <div ref={panelRef} id={listId} className="absolute inset-x-0 z-20 mt-1 scroll-mb-4 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl">
          <div className="flex gap-2">
            <input
              className={`${boxClass} min-w-0 flex-1`}
              value={own}
              maxLength={maxLength}
              enterKeyHint="done"
              aria-label={v("suggestionOtherPlaceholder")}
              placeholder={v("suggestionOtherPlaceholder")}
              onChange={(event) => setOwn(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (typed) choose(typed);
              }}
            />
            <button
              type="button"
              disabled={!typed}
              onClick={() => choose(typed)}
              className="kt-pressable h-11 flex-none rounded-xl bg-slate-950 px-4 text-sm font-black text-white disabled:opacity-40"
            >
              {v("suggestionAdd")}
            </button>
          </div>
          {shown.length ? (
            <ul className="mt-2 max-h-56 overflow-y-auto overscroll-contain">
              {shown.map((item) => {
                const active = sameText(item, chosen);
                return (
                  <li key={item}>
                    <button
                      type="button"
                      aria-pressed={active}
                      // The keyboard stays put until the choice is made, so the
                      // list never moves from under the finger.
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(item)}
                      className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold ${active ? "bg-sky-50 text-sky-800" : "text-slate-800 active:bg-slate-100"}`}
                    >
                      <span className="min-w-0">{item}</span>
                      {active ? <HiCheck aria-hidden="true" className="flex-none" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
      {footer}
    </div>
  );
}
