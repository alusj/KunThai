package app.kunthai.mobile;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;

import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Chat messages (Explore, Spaces, UrMall) while KunThai is not on screen: one
 * notification per chat with its latest messages, a Reply box and Mark as
 * read. Both are answered without opening KunThai (KunThaiPushActionReceiver →
 * push-action), as the person themself, under the same rules as in the app.
 *
 * A reply that could not be sent is kept in a note of its own: "Try again"
 * sends the same words (with the same id, so never twice). The words are kept
 * here too, until KunThai is opened: it takes them (takeUnsent) and puts them
 * back in that chat's message box.
 */
final class KunThaiChatNotifications {
    static final String ACTIONS = "chat";
    static final String EXTRA_REPLY = "kt_reply";
    static final String EXTRA_REPLY_ID = "kt_reply_id";
    static final String EXTRA_DRAFT = "kt_draft";
    private static final String UNSENT = "KunThaiUnsentReplies";

    private KunThaiChatNotifications() {}

    static void show(Context context, RemoteMessage message) {
        Map<String, String> data = message.getData();
        String sender = KunThaiPushActions.text(data.get("title"), "KunThai");
        String body = KunThaiPushActions.text(data.get("body"), "");
        String tag = "kt:" + KunThaiPushActions.text(data.get("kt_tag"), "messages");
        String channel = channel(data.get("kt_channel"));
        String messageId = KunThaiPushActions.text(message.getMessageId(), tag + ":" + message.getSentTime());
        KunThaiPushActions.ensureChannels(context, channel);

        NotificationCompat.MessagingStyle style = shown(context, tag);
        if (style == null) style = new NotificationCompat.MessagingStyle(me(context));
        long sent = message.getSentTime() > 0 ? message.getSentTime() : System.currentTimeMillis();
        style.addMessage(body, sent, new Person.Builder().setName(sender).setKey(tag).build());

        NotificationCompat.Builder hidden = new NotificationCompat.Builder(context, channel)
            .setSmallIcon(KunThaiPushActions.smallIcon(context))
            .setColor(KunThaiPushActions.ACCENT)
            .setContentTitle(KunThaiPushActions.label(context, "newMessage", "New message"))
            .setContentText("KunThai");
        NotificationCompat.Builder builder = chat(context, channel, style)
            // The words stay off a locked screen when the phone is set to hide them.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden.build())
            .setAutoCancel(true)
            .setContentIntent(KunThaiPushActions.openApp(context, data, messageId, tag, null));
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            builder.setSound(KunThaiPushActions.soundUri(context, channel)).setVibrate(new long[] { 0, 250 });
        }

        // Android writes the reply into this intent, so it has to stay open to
        // changes; it names KunThai's own receiver, so nobody else can use it.
        int open = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent reply = PendingIntent.getBroadcast(context, KunThaiPushActions.requestCode(tag, "reply"),
            KunThaiPushActions.answerIntent(context, data, messageId, tag, "reply"), open);
        PendingIntent read = PendingIntent.getBroadcast(context, KunThaiPushActions.requestCode(tag, "read"),
            KunThaiPushActions.answerIntent(context, data, messageId, tag, "read"),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        builder.addAction(new NotificationCompat.Action.Builder(0, KunThaiPushActions.label(context, "reply", "Reply"), reply)
            .addRemoteInput(new RemoteInput.Builder(EXTRA_REPLY)
                .setLabel(KunThaiPushActions.label(context, "replyHint", "Write a reply")).build())
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .setShowsUserInterface(false)
            .setAllowGeneratedReplies(true)
            .build());
        builder.addAction(new NotificationCompat.Action.Builder(0, KunThaiPushActions.label(context, "markRead", "Mark as read"), read)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
            .setShowsUserInterface(false)
            .build());
        KunThaiPushActions.notify(context, tag, builder);
    }

    // What was typed: in the Reply box, or kept from a reply that did not go.
    static String words(Intent intent) {
        Bundle typed = RemoteInput.getResultsFromIntent(intent);
        CharSequence words = typed == null ? intent.getStringExtra(EXTRA_DRAFT) : typed.getCharSequence(EXTRA_REPLY);
        return words == null ? "" : words.toString().trim();
    }

    static String replyId(Intent intent) {
        String kept = intent.getStringExtra(EXTRA_REPLY_ID);
        return kept == null || kept.isEmpty() ? UUID.randomUUID().toString() : kept;
    }

    // The reply under their messages while it is on its way. (Android keeps
    // turning its own wheel until the notification changes.)
    static void showSending(Context context, Intent answered, String tag, String words) {
        NotificationCompat.MessagingStyle style = shown(context, tag);
        if (style == null) style = new NotificationCompat.MessagingStyle(me(context));
        style.addMessage(words, System.currentTimeMillis(), (Person) null);
        KunThaiPushActions.notify(context, tag, chat(context, channel(answered.getStringExtra("kt_channel")), style)
            .setSubText(KunThaiPushActions.label(context, "sending", "Sending…"))
            .setSilent(true)
            .setOnlyAlertOnce(true));
    }

    // Sent: the chat's notification goes, unless they wrote again meanwhile.
    static void showSent(Context context, String tag) {
        NotificationCompat.MessagingStyle style = shown(context, tag);
        List<NotificationCompat.MessagingStyle.Message> messages = style == null ? null : style.getMessages();
        if (messages != null && !messages.isEmpty() && messages.get(messages.size() - 1).getPerson() != null
            && !isMe(context, messages.get(messages.size() - 1).getPerson())) return;
        KunThaiPushActions.clear(context, tag);
    }

    static void showNotSent(Context context, Intent answered, String tag, String words, String replyId, boolean canRetry) {
        showSent(context, tag);
        Map<String, String> data = new HashMap<>();
        for (String key : new String[] { "route", "kind", "kt_channel", "kt_action_url", "kt_chat_token" }) {
            String value = answered.getStringExtra(key);
            if (value != null) data.put(key, value);
        }
        String note = unsentTag(tag, replyId);
        keep(context, replyId, note, data.get("route"), words);
        String messageId = note + ":" + System.currentTimeMillis();
        String body = canRetry
            ? KunThaiPushActions.label(context, "notSentBody", "Tap to try again. Your words are kept.")
            : KunThaiPushActions.label(context, "replyRefused", "Tap to open the chat. Your words are kept.");
        NotificationCompat.Builder builder = KunThaiPushActions
            .answerNote(context, KunThaiPushActions.label(context, "notSent", "Not sent"), body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body + "\n\n" + words))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(KunThaiPushActions.openApp(context, data, messageId, note, null));
        if (canRetry) {
            Intent again = KunThaiPushActions.answerIntent(context, data, messageId, tag, "reply");
            again.putExtra(EXTRA_REPLY_ID, replyId);
            again.putExtra(EXTRA_DRAFT, words);
            builder.addAction(0, KunThaiPushActions.label(context, "tryAgain", "Try again"),
                PendingIntent.getBroadcast(context, KunThaiPushActions.requestCode(note, "again"), again,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        KunThaiPushActions.notify(context, note, builder);
    }

    // It is being sent (again): no longer waiting.
    static void clearNotSent(Context context, String tag, String replyId) {
        KunThaiPushActions.clear(context, unsentTag(tag, replyId));
        unsent(context).edit().remove(replyId).commit();
    }

    // Written before the receiver ends: Android may stop KunThai right after.
    private static void keep(Context context, String replyId, String note, String route, String words) {
        try {
            unsent(context).edit().putString(replyId,
                new JSONObject().put("note", note).put("route", route).put("words", words).toString()).commit();
        } catch (JSONException ignored) {
            // The note still has the words.
        }
    }

    // The replies still waiting, for KunThai's message boxes; their notes go.
    static JSArray takeUnsent(Context context) {
        JSArray replies = new JSArray();
        SharedPreferences unsent = unsent(context);
        Map<String, ?> kept = unsent.getAll();
        if (kept.isEmpty()) return replies;
        for (Object value : kept.values()) {
            try {
                JSONObject reply = new JSONObject(String.valueOf(value));
                KunThaiPushActions.clear(context, reply.optString("note"));
                replies.put(new JSObject().put("route", reply.optString("route")).put("words", reply.optString("words")));
            } catch (JSONException ignored) {
                // Not one of ours.
            }
        }
        unsent.edit().clear().apply();
        return replies;
    }

    private static SharedPreferences unsent(Context context) {
        return context.getSharedPreferences(UNSENT, Context.MODE_PRIVATE);
    }

    // One note per unsent reply, so a second one never replaces the first.
    private static String unsentTag(String tag, String replyId) {
        return tag + ":" + replyId;
    }

    private static NotificationCompat.Builder chat(Context context, String channel, NotificationCompat.MessagingStyle style) {
        return new NotificationCompat.Builder(context, channel)
            .setSmallIcon(KunThaiPushActions.smallIcon(context))
            .setColor(KunThaiPushActions.ACCENT)
            .setStyle(style)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH);
    }

    private static String channel(String asked) {
        return KunThaiPushActions.text(asked, "kunthai_messages");
    }

    private static Person me(Context context) {
        return new Person.Builder().setName(KunThaiPushActions.label(context, "you", "You")).setKey("me").build();
    }

    private static boolean isMe(Context context, Person person) {
        return "me".equals(person.getKey()) || me(context).getName().equals(person.getName());
    }

    // The messages this chat's notification shows now.
    private static NotificationCompat.MessagingStyle shown(Context context, String tag) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return null;
        try {
            for (StatusBarNotification posted : manager.getActiveNotifications()) {
                if (posted.getId() != KunThaiPushActions.NOTIFICATION_ID || !tag.equals(posted.getTag())) continue;
                Notification notification = posted.getNotification();
                return NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification);
            }
        } catch (RuntimeException ignored) {
            // Start a new list instead.
        }
        return null;
    }
}
