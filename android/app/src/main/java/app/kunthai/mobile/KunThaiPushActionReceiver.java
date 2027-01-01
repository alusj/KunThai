package app.kunthai.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * The buttons on KunThai's notifications that answer without opening it.
 *
 * Accept, Decline, I'm coming and OK on an UrRide push: the notification (and
 * its horn) goes at once; all but OK then post the push's signed token to
 * push-action and leave a note: done, no longer available, or couldn't. See
 * KunThaiPushActions.
 *
 * Reply and Mark as read on a chat message: see KunThaiChatNotifications.
 */
public class KunThaiPushActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getStringExtra(KunThaiPushActions.EXTRA_ACTION);
        String tag = intent.getStringExtra(KunThaiPushActions.EXTRA_TAG);
        if (tag == null || tag.isEmpty() || action == null) return;
        Context app = context.getApplicationContext();
        switch (action) {
            case "accept":
            case "decline":
            case "coming":
                KunThaiPushActions.clear(app, tag);
                KunThaiPushActions.showProgress(app, tag, action);
                inBackground(() -> answerTrip(app, intent, tag, action));
                break;
            case "reply":
                String words = KunThaiChatNotifications.words(intent);
                if (words.isEmpty()) return;
                String replyId = KunThaiChatNotifications.replyId(intent);
                KunThaiChatNotifications.clearNotSent(app, tag, replyId);
                KunThaiChatNotifications.showSending(app, intent, tag, words);
                inBackground(() -> reply(app, intent, tag, words, replyId));
                break;
            case "read":
                KunThaiPushActions.clear(app, tag);
                inBackground(() -> {
                    // Nothing to say when it fails: the message is still unread in KunThai.
                    send(intent, "kt_chat_token", null, null);
                });
                break;
            default:
                KunThaiPushActions.clear(app, tag);
        }
    }

    private void inBackground(Runnable work) {
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                work.run();
            } finally {
                pending.finish();
            }
        }, "KunThaiPushAnswer").start();
    }

    private static KunThaiPushActions.Answer send(Intent intent, String token, String words, String replyId) {
        return KunThaiPushActions.send(intent.getStringExtra("kt_action_url"), intent.getStringExtra(token), words, replyId);
    }

    private static void answerTrip(Context app, Intent intent, String tag, String action) {
        if ("accept".equals(action)) {
            KunThaiPushActions.showAccept(app, intent, tag, send(intent, "kt_accept_token", null, null));
            return;
        }
        KunThaiPushActions.showOutcome(app, intent, tag, action, send(intent, "kt_action_token", null, null).outcome);
    }

    private static void reply(Context app, Intent intent, String tag, String words, String replyId) {
        KunThaiPushActions.Answer answer = send(intent, "kt_chat_token", words, replyId);
        if (answer.outcome == KunThaiPushActions.OUTCOME_DONE) KunThaiChatNotifications.showSent(app, tag);
        else KunThaiChatNotifications.showNotSent(app, intent, tag, words, replyId, answer.outcome == KunThaiPushActions.OUTCOME_FAILED);
    }
}
