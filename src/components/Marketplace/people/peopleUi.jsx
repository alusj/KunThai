// Shared pieces for UrMall "From people" and "Services": the same full-screen
// panel, bottom sheet, card shell and form controls as the rest of UrMall, so
// the new screens look like the screens around them.
import { useEffect } from "react";
import { PackageSearch, RotateCw, X } from "lucide-react";

import AppBackTab from "../../shared/AppBackTab";
import AppPortal from "../../shared/AppPortal";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { wasImageShown } from "../../../Backend/lib/imageMemory";
import { useBrowserBack } from "../../../Backend/hooks/useBrowserBack";
import { t } from "../../../i18n/index.js";

export const inputClass = "h-11 w-full min-w-0 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-950 outline-none focus:border-emerald-500";
export const textareaClass = "w-full min-w-0 resize-none rounded-lg border border-gray-200 bg-white p-3 text-sm font-semibold text-gray-950 outline-none focus:border-emerald-500";
export const primaryButtonClass = "kt-pressable inline-flex h-12 min-w-0 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 text-sm font-black text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryButtonClass = "kt-pressable inline-flex h-12 min-w-0 items-center justify-center gap-2 rounded-2xl border border-gray-200 bg-white px-4 text-sm font-black text-gray-900 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50";
export const darkButtonClass = "kt-pressable inline-flex h-12 min-w-0 items-center justify-center gap-2 rounded-2xl bg-gray-950 px-4 text-sm font-black text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50";

// Full-screen UrMall panel (same shell as UrMall's Messages / Orders screens).
export function PeoplePanel({ open, onClose, title, subtitle = "", historyKey, children, footer = null, zClass = "z-[1200]" }) {
  useBodyScrollLock(open);
  useEffect(() => {
    if (!open) return undefined;
    function onKey(event) {
      if (event.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  if (!open) return null;
  return (
    <AppPortal>
      {/* data-gesture-layer: a left-edge swipe here goes back like the back button and never switches UrMall to Explore. */}
      <aside className={`kt-urmall-screen-panel kt-explore-stack-enter fixed inset-0 ${zClass} flex w-screen flex-col overflow-hidden bg-gray-50 shadow-2xl`} data-back-swipe-scope data-swipe-follow data-gesture-layer="active">
        <header className="kt-header-glass flex h-16 shrink-0 items-center gap-3 px-3 sm:px-4">
          <AppBackTab onBack={onClose} label={t("urmall.shell.backToUrMall")} historyKey={historyKey} />
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-emerald-700">UrMall</p>
            <h2 className="truncate text-lg font-black text-gray-950">{title}</h2>
            {subtitle ? <p className="truncate text-xs font-bold text-gray-500">{subtitle}</p> : null}
          </div>
        </header>
        <div className="kt-panel-scroll min-h-0 flex-1">{children}</div>
        {footer ? (
          <footer className="shrink-0 border-t border-gray-200 bg-white/95 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-[0_-12px_28px_rgba(15,23,42,0.08)] backdrop-blur">
            {footer}
          </footer>
        ) : null}
      </aside>
    </AppPortal>
  );
}

// Bottom sheet (same as UrMall's order / review sheets).
export function PeopleSheet({ open, onClose, labelledBy, title, eyebrow = "", children, maxWidth = "max-w-lg" }) {
  // Back (Android's button) closes the sheet; before, it sent KunThai to the
  // background. Transient: picking something that opens a screen leaves no
  // dead Back step behind.
  const requestClose = useBrowserBack(open, onClose, `people-sheet-${labelledBy || "sheet"}`, { transient: true });
  return (
    <AppPortal>
      <div
        aria-hidden={!open}
        inert={open ? undefined : "true"}
        className={`fixed inset-0 z-[1300] overflow-hidden ${open ? "pointer-events-auto" : "pointer-events-none"}`}
      >
        <button
          type="button"
          aria-label={t("urmall.detail.closeAction")}
          onClick={requestClose}
          tabIndex={open ? 0 : -1}
          className={`absolute inset-0 border-0 bg-slate-950/35 p-0 backdrop-blur-sm transition-opacity duration-300 ${open ? "opacity-100" : "opacity-0"}`}
        />
        <section
          role="dialog"
          aria-modal={open ? "true" : undefined}
          aria-labelledby={labelledBy}
          className={`absolute bottom-0 left-0 right-0 mx-auto max-h-[88dvh] w-full transform overflow-y-auto rounded-t-[2rem] bg-white shadow-2xl transition-transform duration-300 ${maxWidth} ${open ? "translate-y-0" : "translate-y-full"}`}
        >
          <div className="p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {eyebrow ? <p className="text-xs font-black uppercase text-emerald-700">{eyebrow}</p> : null}
                <h3 id={labelledBy} className="mt-1 text-lg font-black text-gray-950">{title}</h3>
              </div>
              <button
                type="button"
                onClick={requestClose}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200"
                aria-label={t("urmall.detail.closeAction")}
              >
                <X size={18} />
              </button>
            </div>
            {open ? children : null}
          </div>
        </section>
      </div>
    </AppPortal>
  );
}

// Grid card shell: identical to the retail and vertical cards so the new cards
// line up beside them in the mixed UrMall grid.
// A photo already shown this session (coming back to UrMall) is drawn in the
// first frame, like the shop products' photos, not a frame later on an empty
// card.
function ShownImage({ src, ...props }) {
  return <img src={src} decoding={wasImageShown(src) ? "sync" : "async"} {...props} />;
}

export function GridCardShell({ image, imageAlt, badges, children, onClick }) {
  return (
    <article
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick?.();
        }
      }}
      className="group overflow-hidden rounded-lg border border-gray-200 bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-gray-100">
        {image ? (
          <ShownImage src={resizedImageUrl(image, { width: 480, quality: 70 })} alt={imageAlt} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-gray-100 via-white to-emerald-50 text-gray-400">
            <PackageSearch size={34} strokeWidth={1.8} />
          </div>
        )}
        {badges ? <div className="absolute left-2 top-2 flex flex-col items-start gap-1">{badges}</div> : null}
      </div>
      <div className="space-y-1 p-2">{children}</div>
    </article>
  );
}

export function Badge({ tone = "slate", children }) {
  const tones = {
    slate: "bg-slate-950/95",
    teal: "bg-teal-700",
    sky: "bg-sky-700",
    emerald: "bg-emerald-600/95",
    amber: "bg-amber-600",
  };
  return <span className={`rounded-md px-2 py-1 text-[10px] font-black uppercase tracking-wide text-white ${tones[tone] || tones.slate}`}>{children}</span>;
}

export function Avatar({ person, size = "h-10 w-10" }) {
  const name = person?.name || "";
  return (
    <span className={`flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-950 text-sm font-black text-white`}>
      {person?.avatarUrl ? (
        <ShownImage src={resizedImageUrl(person.avatarUrl, { width: 96, quality: 70 })} alt="" className="h-full w-full object-cover" />
      ) : (
        name.slice(0, 2).toUpperCase() || "KT"
      )}
    </span>
  );
}

export function FieldLabel({ children, hint = "" }) {
  return (
    <span className="mb-1.5 block text-xs font-black uppercase text-gray-500">
      {children}
      {hint ? <span className="ml-1 normal-case text-gray-400">{hint}</span> : null}
    </span>
  );
}

export function ChoiceChips({ options, value, onChange, multiple = false, max = Infinity }) {
  const selected = multiple ? new Set(value || []) : new Set([value]);
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const on = selected.has(option.value);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => {
              if (!multiple) {
                onChange(option.value);
                return;
              }
              const next = new Set(selected);
              if (on) next.delete(option.value);
              else if (next.size < max) next.add(option.value);
              onChange(Array.from(next));
            }}
            className={`kt-pressable inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-black transition ${
              on ? "border-emerald-600 bg-emerald-600 text-white" : "border-gray-200 bg-white text-gray-700 hover:border-emerald-200 hover:bg-emerald-50"
            }`}
          >
            {option.icon ? <option.icon size={14} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyNote({ title, body, action = null }) {
  return (
    <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-6 text-center">
      <p className="font-black text-gray-950">{title}</p>
      {body ? <p className="mt-1 text-sm font-semibold leading-6 text-gray-500">{body}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

// After a failed load, so the screen never pretends to be empty.
export function LoadRetry({ onRetry }) {
  return (
    <div className="flex justify-center py-4">
      <button type="button" onClick={onRetry} className={secondaryButtonClass}>
        <RotateCw size={16} /> {t("explore.tryAgain")}
      </button>
    </div>
  );
}

export function InlineError({ message }) {
  if (!message) return null;
  return <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{message}</p>;
}
