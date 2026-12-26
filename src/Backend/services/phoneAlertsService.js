import supabase from "../lib/supabaseClient";
import { enablePushNotifications } from "./pushService";
import { saveUnifiedNotificationPreferences } from "./unifiedNotificationService";

// "Turn on alerts": this phone and the account's own switch together. Pushes
// need both, so switching on only the phone would leave the person waiting for
// requests that never ring. Throws with a message the person can act on.
export async function turnOnPhoneAlerts() {
  const status = await enablePushNotifications();
  const { data } = await supabase.auth.getSession();
  const userId = data?.session?.user?.id;
  if (userId) await saveUnifiedNotificationPreferences(userId, { push_enabled: true });
  return status;
}
