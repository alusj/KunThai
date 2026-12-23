import AppBackTab from "../../../shared/AppBackTab";
import { t as i18nText } from "../../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../i18n/index.js";

export default function SocialScreenHeader({ action = null, compact = false, eyebrow = "Explore", subtitle = "", title, onBack }) {
  useUiLocale();
  // Compact: the back button and the title on one line, nothing else.
  if (compact) {
    return (
      <header data-own-profile-header={action ? "" : undefined} className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          {onBack ? (
            <AppBackTab
              onBack={onBack}
              label={i18nText("ui.literals.k38824a3d1818")}
              historyKey="explore-shared-header"
              className="flex-none"
              useHistoryLayer={false}
            />
          ) : null}
          <h2 className="min-w-0 flex-1 truncate text-base font-black text-slate-950">{translateUi(title)}</h2>
          {action}
        </div>
      </header>
    );
  }
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-3 py-3 backdrop-blur sm:px-5">
      <div className="flex min-w-0 items-start gap-3">
        {onBack ? (
          <AppBackTab
            onBack={onBack}
            label={i18nText("ui.literals.k38824a3d1818")}
            historyKey="explore-shared-header"
            className="mt-0.5 flex-none"
            useHistoryLayer={false}
          />
        ) : null}

        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-sky-700 sm:text-xs">{eyebrow}</p>
          <h2 className="mt-1 text-xl font-semibold text-slate-950 sm:text-2xl">{translateUi(title)}</h2>
          {subtitle ? <p className="mt-1 line-clamp-2 text-xs font-semibold leading-5 text-slate-500 sm:text-sm">{translateUi(subtitle)}</p> : null}
        </div>
      </div>
    </header>
  );
}
