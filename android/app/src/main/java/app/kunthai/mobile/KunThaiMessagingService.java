package app.kunthai.mobile;

import androidx.annotation.NonNull;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

/**
 * KunThai's FCM service (it replaces @capacitor/push-notifications' own in the
 * manifest and keeps everything it does). A ride request or "operator arrived"
 * sent with answer buttons arrives as a data message: while KunThai is not on
 * screen it is drawn here with its buttons (KunThaiPushActions); on screen it
 * goes to the web app like any push, which shows its own banner. Every other
 * push, and the token, is handled exactly as before.
 */
public class KunThaiMessagingService extends MessagingService {
    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        if (KunThaiPushActions.hasButtons(remoteMessage) && !KunThaiPushActions.appOnScreen()) {
            KunThaiPushActions.show(this, remoteMessage);
            return;
        }
        super.onMessageReceived(remoteMessage);
    }
}
