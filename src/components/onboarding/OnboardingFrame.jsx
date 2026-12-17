import { useI18n, t } from "../../i18n";
import { uiText as translateUi } from "../../i18n/index.js";

// `onSkip`: a quiet "Skip for now" at the top right, for screens whose
// choices all have defaults.
export default function OnboardingFrame({ step, total, title, subtitle, onSkip, skipDisabled = false, children }) {
  useI18n();
  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,#f7fafc_0%,#eff6ff_28%,#f8fafc_100%)] px-4 py-6 text-slate-900 sm:px-6">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-700">
              {t("onboardingFinish.stepOf", { step, total })}
            </p>
            <h1 className="mt-2 text-3xl font-semibold text-slate-950">{translateUi(title)}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{translateUi(subtitle)}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-3">
            {onSkip ? (
              <button
                type="button"
                onClick={onSkip}
                disabled={skipDisabled}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-900/5 hover:text-slate-950 disabled:opacity-50"
              >
                {t("onboardingFinish.skip")}
              </button>
            ) : null}
            <div className="hidden w-40 overflow-hidden rounded-full bg-slate-200 sm:block">
              <div
                className="h-2 rounded-full bg-[linear-gradient(90deg,#0284c7_0%,#f97316_100%)]"
                style={{ width: `${(step / total) * 100}%` }}
              />
            </div>
          </div>
        </div>

        {children}
      </div>
    </div>
  );
}
