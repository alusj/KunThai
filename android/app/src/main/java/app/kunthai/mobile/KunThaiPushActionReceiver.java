package app.kunthai.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Decline, I'm coming and OK on an UrRide push, without opening KunThai.
 * The push's notification (and its horn) goes at once; Decline and I'm coming
 * then post the push's signed token to push-action and leave a short note:
 * done, no longer available, or couldn't (open KunThai). See KunThaiPushActions.
 */
public class KunThaiPushActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getStringExtra(KunThaiPushActions.EXTRA_ACTION);
        String tag = intent.getStringExtra(KunThaiPushActions.EXTRA_TAG);
        if (tag == null || tag.isEmpty()) return;
        KunThaiPushActions.clear(context, tag);
        if (!"decline".equals(action) && !"coming".equals(action)) return;

        Context appContext = context.getApplicationContext();
        KunThaiPushActions.showProgress(appContext, tag, action);
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                int outcome = KunThaiPushActions.post(
                    intent.getStringExtra("kt_action_url"),
                    intent.getStringExtra("kt_action_token")
                );
                KunThaiPushActions.showOutcome(appContext, intent, tag, action, outcome);
            } finally {
                pending.finish();
            }
        }, "KunThaiPushAnswer").start();
    }
}
