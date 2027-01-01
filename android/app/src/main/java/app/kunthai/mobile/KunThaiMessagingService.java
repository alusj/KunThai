package app.kunthai.mobile;

import android.content.Intent;

import androidx.annotation.NonNull;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

/**
 * KunThai's FCM service (it replaces @capacitor/push-notifications' own in the
 * manifest and keeps everything it does). A ride request or "operator arrived"
 * sent with answer buttons, and a chat message with Reply, arrive as data
 * messages: while KunThai is not on
 * screen it is drawn here with its buttons (KunThaiPushActions); on screen it
 * goes to the web app like any push, which shows its own banner. Every other
 * push, and the token, is handled exactly as before.
 *
 * A chat message (Explore or UrMall) also carries a signed receipt: this phone
 * posts it back as soon as the message arrives, so its sender sees two ticks
 * whether KunThai is open, in the background or closed.
 */
public class KunThaiMessagingService extends MessagingService {
    // Every push passes here first, also the ones Android then shows by itself
    // while KunThai is closed (onMessageReceived is not called for those). It
    // runs on Firebase's own background thread, and the phone stays awake
    // until it returns.
    @Override
    public void handleIntent(@NonNull Intent intent) {
        super.handleIntent(intent);
        String token = intent.getStringExtra("kt_receipt_token");
        if (token == null || token.isEmpty()) return;
        String url = intent.getStringExtra("kt_receipt_url");
        if (KunThaiPushActions.post(url, token) == KunThaiPushActions.OUTCOME_FAILED) {
            // A weak connection just after the phone woke up: once more.
            KunThaiPushActions.post(url, token);
        }
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        if (KunThaiPushActions.hasButtons(remoteMessage) && !KunThaiPushActions.appOnScreen()) {
            KunThaiPushActions.show(this, remoteMessage);
            return;
        }
        super.onMessageReceived(remoteMessage);
    }
}
