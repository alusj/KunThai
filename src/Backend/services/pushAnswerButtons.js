// The app's part of the answer buttons on pushes (Accept / Decline for an
// operator's new request, I'm coming / OK for "operator arrived", Reply / Mark
// as read for a chat message). None of them opens KunThai. The
// buttons themselves are native (KunThaiPushActions on Android and iPhone);
// the decisions are in pushAnswerLogic.js.
//
// - A build that draws them says so (KunThaiPush.features); its push token is
//   then saved with that feature, so send-native-push gives it the buttons.
// - The phone gets the button and note words in KunThai's language, again
//   whenever the language changes.
// - A request opened from a push that was taken, cancelled or has expired
//   meanwhile is answered with "This request is no longer available".

import { Capacitor, registerPlugin } from "@capacitor/core";
import supabase from "../lib/supabaseClient";
import { onLocaleChange, t } from "../../i18n/index";
import { PUSH_ACTION_KEYS } from "../../i18n/pushActions";
import { operatorRequestState, pushAnswerLabels } from "./pushAnswerLogic";
import { keepUnsentReply } from "./unsentReply";

const KunThaiPush = registerPlugin("KunThaiPush");

export function pushAnswerButtonsAvailable() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("KunThaiPush");
  } catch {
    return false;
  }
}

// After this phone's token is saved. Without the database step yet
// (set_push_device_features) the phone simply keeps plain notifications.
export async function savePushAnswerFeatures(token) {
  if (!token || !pushAnswerButtonsAvailable()) return;
  try {
    const result = await KunThaiPush.features();
    const features = Array.isArray(result?.features) ? result.features : [];
    if (!features.length) return;
    await supabase.rpc("set_push_device_features", { p_token: token, p_features: features });
  } catch {
    // Plain notifications until the next save.
  }
}

let labelsStarted = false;

export function startPushAnswerLabels() {
  if (labelsStarted || !pushAnswerButtonsAvailable()) return;
  labelsStarted = true;
  const send = () => {
    Promise.resolve()
      .then(() => KunThaiPush.setLabels({ labels: pushAnswerLabels(t, PUSH_ACTION_KEYS) }))
      .catch(() => {});
  };
  send();
  onLocaleChange(send);
}

// Replies that could not be sent from their notification (no internet): the
// phone keeps the words until KunThai is opened, and they go to their chats'
// message boxes.
export async function collectUnsentReplies() {
  if (!pushAnswerButtonsAvailable()) return;
  try {
    const { replies } = await KunThaiPush.takeUnsent();
    replies.forEach(({ route, words }) => keepUnsentReply(route, words));
  } catch {
    // An older build keeps none.
  }
}

// "open" | "gone" | "unknown" (offline or not readable: open it anyway).
export async function fetchOperatorRequestState(tripId) {
  if (!tripId) return "unknown";
  try {
    const { data, error } = await supabase
      .from("transport_trips")
      .select("id,status,broadcast_expires_at")
      .eq("id", tripId)
      .maybeSingle();
    if (error) return "unknown";
    return operatorRequestState(data);
  } catch {
    return "unknown";
  }
}
