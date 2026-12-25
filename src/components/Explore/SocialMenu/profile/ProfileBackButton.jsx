import AppBackTab from "../../../shared/AppBackTab";
import { t as i18nText } from "../../../../i18n/index";

// A profile has no bar of its own at the top: the way back sits on the cover
// (dark, clear glass, readable over any photo), or on its own line where
// there is no cover to put it on. Explore owns the history step.
export default function ProfileBackButton({ onBack, onCover = false }) {
  if (!onBack) return null;
  return (
    <AppBackTab
      onBack={onBack}
      label={i18nText("ui.literals.k38824a3d1818")}
      historyKey="explore-shared-header"
      className={onCover ? "kt-glass-clear kt-glass-float absolute start-3 top-3 z-10" : ""}
      useHistoryLayer={false}
    />
  );
}
