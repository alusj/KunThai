package app.kunthai.mobile;

import android.app.ActivityManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Answer buttons on UrRide pushes (Android side).
 *
 * send-native-push sends a ride request ("request": Accept / Decline) or
 * "operator arrived" ("arrival": I'm coming / OK) to this build as a data
 * message; KunThaiMessagingService hands it here while KunThai is not on
 * screen. It is drawn like the plain push it replaces (same channel, horn,
 * title and text) plus the buttons:
 *
 *  - Accept opens KunThai on the request (the fare and the late-hour safety
 *    card are confirmed there). The intent carries the push's data like a
 *    tapped FCM notification, so @capacitor/push-notifications reports it as
 *    pushNotificationActionPerformed, with kt_action "accept".
 *  - Decline and I'm coming go to KunThaiPushActionReceiver, which posts the
 *    push's signed token to the push-action function without opening the app.
 *  - OK only clears the notification.
 *
 * Button and note words come from the web app in KunThai's own language
 * (KunThaiPushPlugin.setLabels); English until it has sent them.
 */
final class KunThaiPushActions {
    static final String EXTRA_ACTION = "kt_action";
    static final String EXTRA_TAG = "kt_notification_tag";
    static final String UPDATES_CHANNEL = "kunthai_updates";
    private static final String PREFS = "kunthai_push_actions";
    private static final String LABELS = "labels";
    private static final String HORN_CHANNEL = "kunthai_horn";
    private static final int NOTIFICATION_ID = 0;
    private static final int ACCENT = 0xFF10B981;

    static final int OUTCOME_DONE = 0;
    static final int OUTCOME_UNAVAILABLE = 1;
    static final int OUTCOME_FAILED = 2;

    private KunThaiPushActions() {}

    static boolean hasButtons(RemoteMessage message) {
        if (message == null || message.getNotification() != null) return false;
        String set = message.getData().get("kt_actions");
        return "request".equals(set) || "arrival".equals(set);
    }

    // KunThai's screen is in front (not merely running, e.g. while sharing a
    // live location from a foreground service): the app shows its own banner.
    static boolean appOnScreen() {
        ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(info);
        return info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
    }

    // --- Words ---------------------------------------------------------------

    static void saveLabels(Context context, String json) {
        prefs(context).edit().putString(LABELS, json == null ? "" : json).apply();
    }

    static String label(Context context, String key, String fallback) {
        try {
            String saved = prefs(context).getString(LABELS, "");
            if (saved == null || saved.isEmpty()) return fallback;
            String value = new JSONObject(saved).optString(key, "");
            return value.trim().isEmpty() ? fallback : value;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // --- The push --------------------------------------------------------------

    static void show(Context context, RemoteMessage message) {
        Map<String, String> data = message.getData();
        boolean request = "request".equals(data.get("kt_actions"));
        String title = text(data.get("title"), "KunThai");
        String body = text(data.get("body"), "");
        String channel = text(data.get("kt_channel"), HORN_CHANNEL);
        String tag = "kt:" + text(data.get("kt_tag"), text(data.get("kind"), "urride"));
        String messageId = text(message.getMessageId(), tag + ":" + message.getSentTime());
        ensureChannels(context, channel);

        String hiddenTitle = request
            ? label(context, "newRequest", "New UrRide request")
            : label(context, "operatorArrived", "Your operator has arrived");
        NotificationCompat.Builder hidden = new NotificationCompat.Builder(context, channel)
            .setSmallIcon(smallIcon(context))
            .setColor(ACCENT)
            .setContentTitle(hiddenTitle)
            .setContentText("KunThai");

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
            .setSmallIcon(smallIcon(context))
            .setColor(ACCENT)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setAutoCancel(true)
            // Addresses stay off a locked screen when the phone is set to
            // hide sensitive content; the buttons work either way.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden.build())
            .setContentIntent(openApp(context, data, messageId, tag, null));
        // Android 7 has no channels: the sound and vibration go on the
        // notification itself.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setSound(soundUri(context, channel)).setVibrate(new long[] { 0, 400, 250, 400 });
        }
        // An open request that stops taking answers leaves the tray then.
        long closesAt = parseLong(data.get("kt_expires_at"));
        if (closesAt > 0) {
            long left = closesAt - System.currentTimeMillis();
            if (left > 0) builder.setTimeoutAfter(Math.max(left, 15_000L));
        }

        if (request) {
            builder.addAction(0, label(context, "accept", "Accept"), openApp(context, data, messageId, tag, "accept"));
            builder.addAction(0, label(context, "decline", "Decline"), answer(context, data, messageId, tag, "decline"));
        } else {
            builder.addAction(0, label(context, "coming", "I'm coming"), answer(context, data, messageId, tag, "coming"));
            builder.addAction(0, label(context, "ok", "OK"), answer(context, data, messageId, tag, "ok"));
        }
        notify(context, tag, builder);
    }

    // Opens KunThai with the push's data, the way a tapped FCM notification
    // does (google.message_id marks it for @capacitor/push-notifications).
    private static PendingIntent openApp(Context context, Map<String, String> data, String messageId, String tag, String action) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction("app.kunthai.mobile.PUSH_" + (action == null ? "OPEN" : action.toUpperCase(java.util.Locale.ROOT)));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        putData(intent, data);
        intent.putExtra("google.message_id", messageId);
        if (action != null) intent.putExtra(EXTRA_ACTION, action);
        return PendingIntent.getActivity(context, requestCode(tag, action == null ? "open" : action), intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent answer(Context context, Map<String, String> data, String messageId, String tag, String action) {
        Intent intent = new Intent(context, KunThaiPushActionReceiver.class);
        intent.setAction("app.kunthai.mobile.PUSH_ANSWER_" + action.toUpperCase(java.util.Locale.ROOT));
        putData(intent, data);
        intent.putExtra("google.message_id", messageId);
        intent.putExtra(EXTRA_ACTION, action);
        intent.putExtra(EXTRA_TAG, tag);
        return PendingIntent.getBroadcast(context, requestCode(tag, action), intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static void putData(Intent intent, Map<String, String> data) {
        for (Map.Entry<String, String> entry : data.entrySet()) {
            // The token only goes to the receiver; the web app never needs it.
            if ("kt_action_token".equals(entry.getKey()) && intent.getComponent() != null
                && MainActivity.class.getName().equals(intent.getComponent().getClassName())) continue;
            intent.putExtra(entry.getKey(), entry.getValue());
        }
    }

    private static int requestCode(String tag, String action) {
        return (tag + "|" + action).hashCode();
    }

    // --- After a button --------------------------------------------------------

    static void clear(Context context, String tag) {
        NotificationManagerCompat.from(context).cancel(tag, NOTIFICATION_ID);
    }

    // "Declining…" / "Sending…" while the answer is on its way (no sound).
    static void showProgress(Context context, String tag, String action) {
        String title = "decline".equals(action)
            ? label(context, "declining", "Declining…")
            : label(context, "sending", "Sending…");
        NotificationCompat.Builder builder = note(context, title)
            .setProgress(0, 0, true)
            .setOngoing(true);
        notify(context, tag, builder);
    }

    static void showOutcome(Context context, Intent answered, String tag, String action, int outcome) {
        boolean decline = "decline".equals(action);
        NotificationCompat.Builder builder;
        if (outcome == OUTCOME_DONE) {
            builder = note(context, decline
                ? label(context, "declined", "Request declined")
                : label(context, "comingSent", "Your operator knows you're coming"))
                .setTimeoutAfter(4_000L);
        } else if (outcome == OUTCOME_UNAVAILABLE) {
            builder = note(context, decline
                ? label(context, "unavailable", "This request is no longer available")
                : label(context, "tripUnavailable", "This trip has changed. Open KunThai to see it."))
                .setTimeoutAfter(15_000L);
        } else {
            builder = note(context, decline
                ? label(context, "declineFailed", "Couldn't decline. Open KunThai to answer.")
                : label(context, "comingFailed", "Couldn't send. Open KunThai to tell your operator."))
                .setTimeoutAfter(10 * 60_000L);
        }
        // Tapping any note opens the trip in KunThai.
        Intent open = new Intent(context, MainActivity.class);
        open.setAction("app.kunthai.mobile.PUSH_NOTE");
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        for (String key : new String[] { "route", "kind", "kt_trip", "kt_actions", "google.message_id" }) {
            String value = answered.getStringExtra(key);
            if (value != null) open.putExtra(key, value);
        }
        builder.setContentIntent(PendingIntent.getActivity(context, requestCode(tag, "note"), open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        notify(context, tag, builder);
    }

    private static NotificationCompat.Builder note(Context context, String title) {
        ensureChannels(context, null);
        return new NotificationCompat.Builder(context, UPDATES_CHANNEL)
            .setSmallIcon(smallIcon(context))
            .setColor(ACCENT)
            .setContentTitle(title)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setAutoCancel(true);
    }

    private static void notify(Context context, String tag, NotificationCompat.Builder builder) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (!manager.areNotificationsEnabled()) return;
        try {
            manager.notify(tag, NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Notifications turned off for KunThai meanwhile.
        }
    }

    // --- Sending the answer ----------------------------------------------------

    // Posts { token } to push-action. Short timeouts: a receiver has about ten
    // seconds; a slow network ends as "Couldn't decline. Open KunThai".
    static int post(String endpoint, String token) {
        if (endpoint == null || !endpoint.startsWith("https://") || token == null || token.isEmpty()) return OUTCOME_FAILED;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            connection.setConnectTimeout(4_000);
            connection.setReadTimeout(5_000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            byte[] body = new JSONObject().put("token", token).toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body);
            }
            int status = connection.getResponseCode();
            // Not genuine any more (expired) or not theirs: nothing to answer.
            if (status == 401 || status == 403) return OUTCOME_UNAVAILABLE;
            if (status < 200 || status >= 300) return OUTCOME_FAILED;
            JSONObject result = new JSONObject(read(connection.getInputStream()));
            return result.optBoolean("ok", false) ? OUTCOME_DONE : OUTCOME_UNAVAILABLE;
        } catch (Exception error) {
            return OUTCOME_FAILED;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String read(InputStream input) throws java.io.IOException {
        try (InputStream stream = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[2048];
            int count;
            while ((count = stream.read(buffer)) != -1 && output.size() < 16_384) output.write(buffer, 0, count);
            return output.toString("UTF-8");
        }
    }

    // --- Channels ----------------------------------------------------------------

    // The web app creates the horn channels at start-up (nativePushLogic.js
    // ANDROID_PUSH_CHANNELS). A push can arrive before it ever ran (just
    // installed): the same channel is made here, and the quiet one for notes.
    private static void ensureChannels(Context context, String channelId) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (manager.getNotificationChannel(UPDATES_CHANNEL) == null) {
            NotificationChannel updates = new NotificationChannel(UPDATES_CHANNEL, "Request updates", NotificationManager.IMPORTANCE_LOW);
            updates.setDescription("Short notes after you answer from a notification");
            updates.setSound(null, null);
            updates.enableVibration(false);
            manager.createNotificationChannel(updates);
        }
        if (channelId == null || manager.getNotificationChannel(channelId) != null) return;
        boolean horn = HORN_CHANNEL.equals(channelId);
        NotificationChannel channel = new NotificationChannel(
            channelId,
            horn ? "UrRide horn" : "UrRide ride requests",
            NotificationManager.IMPORTANCE_MAX
        );
        channel.setDescription(horn
            ? "New ride requests and your operator's arrival, until you open KunThai"
            : "New ride and delivery requests while you are an operator");
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        channel.enableVibration(true);
        channel.enableLights(true);
        channel.setLightColor(ACCENT);
        channel.setSound(soundUri(context, channelId), new AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .build());
        manager.createNotificationChannel(channel);
    }

    private static Uri soundUri(Context context, String channelId) {
        String sound = "kunthai_ride_requests".equals(channelId) ? "kt_ride_request" : "kt_horn";
        return Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + context.getPackageName() + "/raw/" + sound);
    }

    // The icon FCM uses for KunThai's other pushes (no default_notification_icon
    // is set, so the app icon).
    private static int smallIcon(Context context) {
        int icon = context.getApplicationInfo().icon;
        return icon != 0 ? icon : android.R.drawable.ic_dialog_info;
    }

    private static String text(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }

    private static long parseLong(String value) {
        try {
            return value == null || value.isEmpty() ? 0 : Long.parseLong(value);
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }
}
