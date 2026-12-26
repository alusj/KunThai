import { showToast } from "./toastService";
import { hapticFiredSince, haptics } from "./feedbackService";
import { shortErrorToast } from "./friendlyErrorService";

// One call to acknowledge a completed user action so nothing ever finishes
// silently: a plain-language toast plus a short haptic tick. `module` maps to
// the per-surface feedback settings ("explore" | "marketplace" | "transport").
// Both channels are best-effort — the underlying services already swallow their
// own errors, so feedback can never break or slow the action that triggered it.
export function notifyActionDone(message, { module = "explore", tone = "success", haptic = "light" } = {}) {
  if (message) showToast(message, tone);
  // The pressed button may just have given its own buzz (buttonFeedback.js):
  // one action is felt once.
  if (haptic && typeof haptics[haptic] === "function" && !hapticFiredSince(Date.now() - 400)) haptics[haptic](module);
}

// The failure counterpart: a short (network/technical-sanitized) toast plus a
// error haptic, so a failed action is just as clearly acknowledged.
export function notifyActionFailed(error, fallback = "", { module = "explore" } = {}) {
  showToast(shortErrorToast(error, fallback), "danger");
  haptics.error(module);
}
