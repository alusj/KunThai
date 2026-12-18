import { ArrowRight, ChevronLeft } from "lucide-react";

import { useI18n, t } from "../../i18n";

// The sign-up screens' buttons, in the sign-in screen's look (AuthDoor): a
// gold pill with deep-green words for the main step, and a round Back. On
// phones they sit in a bar pinned to the bottom of the screen, above the home
// indicator, so the main button is always under the thumb; from tablet width
// they sit at the end of the page, right-aligned. The bar's colours are
// phone-only classes with their own dark versions, so the app's dark-theme
// overrides (which repaint plain bg-white) never paint a slab behind the
// buttons on wider screens.
const GOLD_PILL = {
  background: "linear-gradient(180deg, #f2d68e 0%, #e8c46a 55%, #dab354 100%)",
  boxShadow:
    "inset 0 1px 0 rgb(255 255 255 / 0.45), 0 0 0 1px rgb(218 179 84 / 0.55), 0 0.9rem 1.6rem -1rem rgb(160 120 30 / 0.6)",
};

export default function OnboardingActions({ primaryLabel, busyLabel, busy = false, disabled = false, onPrimary, onBack }) {
  useI18n();
  return (
    <div className="sticky bottom-0 z-20 -mx-4 mt-8 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 max-sm:border-t max-sm:border-slate-200/80 max-sm:bg-white/90 max-sm:backdrop-blur-xl dark:max-sm:border-white/10 dark:max-sm:bg-slate-950/85 sm:static sm:mx-0 sm:mt-10 sm:p-0">
      <div className="flex items-center gap-3 sm:justify-end">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            disabled={busy}
            aria-label={t("onboarding.back")}
            title={t("onboarding.back")}
            className="grid h-[3.375rem] w-[3.375rem] shrink-0 place-items-center rounded-full border border-slate-300 bg-white text-slate-700 shadow-sm transition hover:border-slate-400 hover:text-slate-950 active:scale-95 disabled:opacity-50"
          >
            <ChevronLeft size={22} className="rtl:rotate-180" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onPrimary}
          disabled={busy || disabled}
          aria-busy={busy}
          style={GOLD_PILL}
          className="group flex min-h-[3.375rem] flex-1 items-center justify-center gap-2.5 rounded-full px-6 text-base font-bold text-[#04211b] transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:min-w-[15rem] sm:flex-none"
        >
          {busy ? (
            <span className="h-[1.05rem] w-[1.05rem] animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
          ) : null}
          <span>{busy ? busyLabel : primaryLabel}</span>
          {busy ? null : (
            <ArrowRight
              size={18}
              className="transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5"
              aria-hidden="true"
            />
          )}
        </button>
      </div>
    </div>
  );
}
