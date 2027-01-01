package app.kunthai.mobile;

import android.content.Context;
import android.content.Intent;

import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The menu of the KunThai icon on the home screen (press and hold). The web
 * app decides what is in it, in KunThai's language, for the person who is
 * signed in (src/Backend/services/iconMenuService.js): set() replaces it, an
 * empty list removes it. A choice reaches the web app as the "chosen" event
 * with its id, also when KunThai was closed (kept until the app listens).
 */
@CapacitorPlugin(name = "KunThaiShortcuts")
public class KunThaiShortcutsPlugin extends Plugin {
    static final String EXTRA_SHORTCUT = "kt_shortcut";
    private static final String OPEN = "app.kunthai.mobile.SHORTCUT";
    // What launchers have room for next to the app's own entries.
    private static final int MOST = 4;

    @Override
    public void load() {
        choose(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        choose(intent);
    }

    private void choose(Intent intent) {
        String id = intent == null ? null : intent.getStringExtra(EXTRA_SHORTCUT);
        if (id == null || id.isEmpty()) return;
        // Once only: the activity keeps this intent.
        intent.removeExtra(EXTRA_SHORTCUT);
        JSObject chosen = new JSObject();
        chosen.put("id", id);
        notifyListeners("chosen", chosen, true);
        ShortcutManagerCompat.reportShortcutUsed(getContext(), id);
    }

    @PluginMethod
    public void set(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        Context context = getContext();
        List<ShortcutInfoCompat> shortcuts = new ArrayList<>();
        try {
            for (int index = 0; index < items.length() && shortcuts.size() < MOST; index += 1) {
                JSONObject item = items.getJSONObject(index);
                String id = item.optString("id", "");
                String title = item.optString("title", "").trim();
                int icon = icon(id);
                if (icon == 0 || title.isEmpty()) continue;
                Intent intent = new Intent(context, MainActivity.class)
                    .setAction(OPEN)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(EXTRA_SHORTCUT, id);
                shortcuts.add(new ShortcutInfoCompat.Builder(context, id)
                    .setShortLabel(title)
                    .setLongLabel(title)
                    .setIcon(IconCompat.createWithResource(context, icon))
                    .setIntent(intent)
                    .setRank(shortcuts.size())
                    .build());
            }
            ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts);
            call.resolve();
        } catch (JSONException | RuntimeException error) {
            // Launchers limit how often a menu may change; the last one stays.
            call.reject("The icon menu was not changed.");
        }
    }

    private static int icon(String id) {
        switch (id) {
            case "messages": return R.drawable.ic_shortcut_messages;
            case "book": return R.drawable.ic_shortcut_book;
            case "requests": return R.drawable.ic_shortcut_requests;
            case "search": return R.drawable.ic_shortcut_search;
            case "orders": return R.drawable.ic_shortcut_orders;
            case "post": return R.drawable.ic_shortcut_post;
            default: return 0;
        }
    }
}
