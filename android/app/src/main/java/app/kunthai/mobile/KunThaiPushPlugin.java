package app.kunthai.mobile;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The web app's side of the answer buttons on UrRide pushes
 * (src/Backend/services/pushAnswerButtons.js): features() tells it this build
 * draws them, so its push token is saved with 'trip_actions' (and with
 * 'message_receipts': it confirms chat messages, and 'message_answers': it
 * draws them with Reply and Mark as read); setLabels()
 * hands over the button and note words in KunThai's language; takeUnsent()
 * gives back replies that could not be sent from their notification.
 */
@CapacitorPlugin(name = "KunThaiPush")
public class KunThaiPushPlugin extends Plugin {
    @PluginMethod
    public void features(PluginCall call) {
        JSArray features = new JSArray();
        features.put("trip_actions");
        // Tells KunThai itself when a chat message arrives (KunThaiMessagingService).
        features.put("message_receipts");
        // Reply and Mark as read on chat messages (KunThaiChatNotifications).
        features.put("message_answers");
        JSObject result = new JSObject();
        result.put("features", features);
        call.resolve(result);
    }

    @PluginMethod
    public void takeUnsent(PluginCall call) {
        JSObject result = new JSObject();
        result.put("replies", KunThaiChatNotifications.takeUnsent(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void setLabels(PluginCall call) {
        JSObject labels = call.getObject("labels", new JSObject());
        KunThaiPushActions.saveLabels(getContext(), labels == null ? "" : labels.toString());
        call.resolve();
    }
}
