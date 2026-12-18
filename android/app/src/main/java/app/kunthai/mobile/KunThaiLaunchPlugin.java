package app.kunthai.mobile;

import android.content.Context;
import android.view.View;

import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;

/**
 * The web app calls ready() once it has drawn its first screen
 * (src/Backend/services/nativeLaunch.js). MainActivity keeps the system splash
 * up until then, so a fresh start never shows a blank screen while the web
 * content loads. On a first visit the start page draws the welcome screen's
 * opening itself, before the app has loaded, and calls welcomeShown()
 * (src/components/welcome/welcomeIntroBoot.js): a new user's splash leaves
 * then, and the call returns once it is leaving (MainActivity), so the
 * welcome screen starts its opening in view.
 */
@CapacitorPlugin(name = "KunThaiLaunch")
public class KunThaiLaunchPlugin extends Plugin {
    private static volatile boolean webReady = false;
    private static volatile boolean welcomeShown = false;
    // The system splash has started leaving; until then a welcomeShown call waits.
    private static boolean coverLeaving = false;
    private static PluginCall waitingForCover;
    private volatile boolean chatKeyboardActive = false;
    private boolean chatKeyboardListener = false;
    private static final String PREFS = "kunthai_launch";
    private static final String SIGNED_IN = "signedIn";
    private static final String RETURNING = "returning";
    // The launch screen Android was told to use for the next start (Android
    // 13 and later): true for the returning user's logo with "FROM KAFT".
    private static final String RETURNING_LAUNCH_THEME = "returningLaunchTheme";
    // KunThai's own Appearance choice ("dark" / "light"); unset: follow the phone.
    private static final String APPEARANCE = "appearance";
    // Minutes away that count as a long time, and whether a live trip or
    // navigation holds the long-away restart off (longAwayRestart.js).
    private static final String LONG_AWAY_MINUTES = "longAwayMinutes";
    private static final String LONG_AWAY_HELD = "longAwayHeld";
    private static final float DEFAULT_LONG_AWAY_MINUTES = 30f;
    static final int DARK_BACKGROUND = 0xFF020617;
    static final int LIGHT_BACKGROUND = 0xFFF1F5F9;
    // The launch screen's and welcome screen's plain dark green (splash_colors.xml).
    static final int WELCOME_BACKGROUND = 0xFF08342B;

    // Used KunThai before on this phone (welcome screen seen, or signed in):
    // only then does a fresh start show the KunThai logo splash. A new user
    // goes from the plain launch screen straight into the welcome screen.
    static boolean isReturningUser(Context context) {
        return wasSignedIn(context)
            || context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(RETURNING, false);
    }

    // This start's launch screen was the returning user's logo with "FROM
    // KAFT" (styles.xml AppTheme.NoActionBarLaunch.Returning), as far as this
    // app last told Android. Read before applyLaunchTheme changes it for the
    // next start. Android keeps that choice even when the app's storage is
    // cleared, so splashShowedLogo reads it off the launch screen itself.
    static boolean launchedWithReturningTheme(Context context) {
        return android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU
            && context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(RETURNING_LAUNCH_THEME, false);
    }

    // The returning user's launch screen colour (splash_colors.xml).
    private static final int RETURNING_SPLASH_BACKGROUND = 0xFF08342C;

    // Whether the launch screen Android drew this start had the logo, read
    // off the screen itself; null when it cannot be told.
    static Boolean splashShowedLogo(android.view.View splash) {
        if (splash == null) return null;
        android.graphics.drawable.Drawable background = splash.getBackground();
        if (!(background instanceof android.graphics.drawable.ColorDrawable)) return null;
        return ((android.graphics.drawable.ColorDrawable) background).getColor() == RETURNING_SPLASH_BACKGROUND;
    }

    // Android draws its launch screen before KunThai runs, from a theme it
    // was told about earlier. A new user's has no logo (straight into the
    // welcome screen); once KunThai has been used on this phone, the next
    // start shows the logo with "FROM KAFT" until the app has drawn. Told
    // at every start: Android keeps the last one even after "Clear storage",
    // which makes the user new again.
    static void applyLaunchTheme(android.app.Activity activity) {
        if (activity == null || android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.TIRAMISU) return;
        boolean returning = isReturningUser(activity);
        android.content.SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            activity.getSplashScreen().setSplashScreenTheme(returning
                ? R.style.AppTheme_NoActionBarLaunch_Returning
                : android.content.res.Resources.ID_NULL);
            prefs.edit().putBoolean(RETURNING_LAUNCH_THEME, returning).apply();
        } catch (RuntimeException ignored) {
            // Tried again at the next start.
        }
    }

    private void applyLaunchThemeSoon() {
        final android.app.Activity activity = getActivity();
        if (activity != null) activity.runOnUiThread(() -> applyLaunchTheme(activity));
    }

    // A signed-in member: the logo splash at a fresh start and after an
    // extended absence.
    static boolean wasSignedIn(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(SIGNED_IN, false);
    }

    // Behind the page and the splash: KunThai's Appearance once the web app has
    // reported it (a dark KunThai on a phone in light mode never shows light),
    // otherwise the phone's night mode.
    static int appBackground(Context context) {
        String saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(APPEARANCE, null);
        if ("dark".equals(saved)) return DARK_BACKGROUND;
        if ("light".equals(saved)) return LIGHT_BACKGROUND;
        boolean night = (context.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
            == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        return night ? DARK_BACKGROUND : LIGHT_BACKGROUND;
    }

    static boolean isWebReady() {
        return webReady;
    }

    // The page carries on as it was (a held long-away restart): it is ready.
    static void markReady() {
        webReady = true;
    }

    static long longAwayAfterMs(Context context) {
        float minutes = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getFloat(LONG_AWAY_MINUTES, DEFAULT_LONG_AWAY_MINUTES);
        if (!(minutes > 0f)) minutes = DEFAULT_LONG_AWAY_MINUTES;
        return Math.round(minutes * 60f * 1000f);
    }

    static boolean isLongAwayHeld(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(LONG_AWAY_HELD, false);
    }

    static boolean isWelcomeShown() {
        return welcomeShown;
    }

    static void reset() {
        webReady = false;
        welcomeShown = false;
        synchronized (KunThaiLaunchPlugin.class) {
            coverLeaving = false;
            waitingForCover = null;
        }
    }

    // The system splash is fading out (MainActivity): what the page shows is in view.
    static void launchCoverLeaving() {
        PluginCall waiting;
        synchronized (KunThaiLaunchPlugin.class) {
            coverLeaving = true;
            waiting = waitingForCover;
            waitingForCover = null;
        }
        if (waiting != null) waiting.resolve();
    }

    // While a chat is open the page keeps its full height and the web app
    // moves the message box with the keyboard (chatKeyboardGlide.js). The page
    // is resized from the keyboard part of the window insets, in one jump, so
    // that part is held back from the page. The Keyboard plugin still reports
    // the keyboard: it reads the insets of the whole window.
    @PluginMethod
    public void setChatKeyboard(PluginCall call) {
        final boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        getActivity().runOnUiThread(() -> {
            View content = getActivity().findViewById(android.R.id.content);
            if (content != null) {
                chatKeyboardActive = active;
                if (!chatKeyboardListener) {
                    chatKeyboardListener = true;
                    ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
                        WindowInsetsCompat passed = chatKeyboardActive
                            ? new WindowInsetsCompat.Builder(insets)
                                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                                .setVisible(WindowInsetsCompat.Type.ime(), false)
                                .build()
                            : insets;
                        view.onApplyWindowInsets(passed.toWindowInsets());
                        return passed;
                    });
                    installChatKeyboardFrames(content.getRootView());
                }
                ViewCompat.requestApplyInsets(content);
            }
            call.resolve();
        });
    }

    // Takes over from the Keyboard plugin's animation callback (only one can be
    // set): the same four window events, plus the keyboard's height on every
    // frame of its slide, so the message box follows it exactly.
    private void installChatKeyboardFrames(View root) {
        ViewCompat.setWindowInsetsAnimationCallback(
            root,
            new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_STOP) {
                private int imeHeight(WindowInsetsCompat insets) {
                    float density = getContext().getResources().getDisplayMetrics().density;
                    return Math.round(insets.getInsets(WindowInsetsCompat.Type.ime()).bottom / density);
                }

                private void send(boolean show, boolean finished, WindowInsetsCompat insets) {
                    String name = "keyboard" + (finished ? "Did" : "Will") + (show ? "Show" : "Hide");
                    if (show) getBridge().triggerWindowJSEvent(name, "{ 'keyboardHeight': " + imeHeight(insets) + " }");
                    else getBridge().triggerWindowJSEvent(name);
                }

                @NonNull
                @Override
                public WindowInsetsCompat onProgress(@NonNull WindowInsetsCompat insets, @NonNull List<WindowInsetsAnimationCompat> running) {
                    if (chatKeyboardActive) {
                        getBridge().getWebView().evaluateJavascript("window.__ktChatKeyboardFrame&&window.__ktChatKeyboardFrame(" + imeHeight(insets) + ")", null);
                    }
                    return insets;
                }

                @NonNull
                @Override
                public WindowInsetsAnimationCompat.BoundsCompat onStart(@NonNull WindowInsetsAnimationCompat animation, @NonNull WindowInsetsAnimationCompat.BoundsCompat bounds) {
                    WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(root);
                    if (insets != null) send(insets.isVisible(WindowInsetsCompat.Type.ime()), false, insets);
                    return bounds;
                }

                @Override
                public void onEnd(@NonNull WindowInsetsAnimationCompat animation) {
                    WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(root);
                    if (insets != null) send(insets.isVisible(WindowInsetsCompat.Type.ime()), true, insets);
                }
            }
        );
    }

    // Read at the next fresh start: only a returning user gets the logo splash.
    @PluginMethod
    public void setReturning(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(RETURNING, Boolean.TRUE.equals(call.getBoolean("returning", false)))
            .apply();
        applyLaunchThemeSoon();
        call.resolve();
    }

    @PluginMethod
    public void setSignedIn(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(SIGNED_IN, Boolean.TRUE.equals(call.getBoolean("signedIn", false)))
            .apply();
        applyLaunchThemeSoon();
        call.resolve();
    }

    @PluginMethod
    public void setLongAway(PluginCall call) {
        Double minutes = call.getDouble("afterMinutes", (double) DEFAULT_LONG_AWAY_MINUTES);
        float value = minutes != null && minutes > 0 ? minutes.floatValue() : DEFAULT_LONG_AWAY_MINUTES;
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putFloat(LONG_AWAY_MINUTES, value)
            .putBoolean(LONG_AWAY_HELD, Boolean.TRUE.equals(call.getBoolean("held", false)))
            .apply();
        call.resolve();
    }

    // KunThai's Appearance (dark or light, already resolved from "System"):
    // the background behind the page follows it now and at the next start.
    @PluginMethod
    public void setAppearance(PluginCall call) {
        final boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(APPEARANCE, dark ? "dark" : "light")
            .apply();
        final int background = dark ? DARK_BACKGROUND : LIGHT_BACKGROUND;
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().setBackgroundColor(background);
                }
                getActivity().getWindow().getDecorView().setBackgroundColor(background);
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void ready(PluginCall call) {
        webReady = true;
        call.resolve();
    }

    // Answers once the splash is leaving: on a Galaxy A06's first start that
    // was over a second later, while Android set the web view up.
    @PluginMethod
    public void welcomeShown(PluginCall call) {
        welcomeShown = true;
        PluginCall replaced = null;
        synchronized (KunThaiLaunchPlugin.class) {
            if (!coverLeaving) {
                replaced = waitingForCover;
                waitingForCover = call;
                call = null;
            }
        }
        if (replaced != null) replaced.resolve();
        if (call != null) call.resolve();
    }
}
