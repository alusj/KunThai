import { useCallback } from "react";
import { ChevronLeft } from "lucide-react";

import { useBrowserBack } from "../../Backend/hooks/useBrowserBack";
import { useBackSwipeRegistration } from "../../Backend/hooks/useBackSwipe";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";

// The glass (border, fill, round shape) comes from kt-glass in styles/glass.css
// and wins over any background or border in `className`, which is for placing it.
export default function AppBackTab({
  onBack,
  label = "Back",
  historyKey = "kuntai-screen",
  className = "",
  iconSize = 32,
  useHistoryLayer = true,
  // Closes in other ways than Back too (or goes one step back inside itself,
  // with the step in historyKey): it never leaves a dead Back press behind.
  transientLayer = false,
  enableSwipe = true,
  swipeOptions,
  style,
}) {
  useUiLocale();
  const goBack = useBrowserBack(Boolean(onBack && useHistoryLayer), onBack, historyKey, { transient: transientLayer });
  const handleBack = useCallback(() => {
    if (useHistoryLayer) {
      goBack?.();
      return;
    }

    onBack?.();
  }, [goBack, onBack, useHistoryLayer]);

  const handleSwipeBack = handleBack;

  const swipeRegistrationRef = useBackSwipeRegistration(Boolean(onBack && enableSwipe), handleSwipeBack, swipeOptions);

  if (!onBack) return null;

  return (
    <button
      ref={swipeRegistrationRef}
      type="button"
      onClick={handleBack}
      aria-label={translateUi(label)}
      data-back-swipe-control="true"
      className={`kt-glass kt-touchable flex h-11 w-11 shrink-0 items-center justify-center text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${className}`}
      style={style}
    >
      <ChevronLeft size={iconSize} strokeWidth={3.5} absoluteStrokeWidth aria-hidden="true" />
    </button>
  );
}
