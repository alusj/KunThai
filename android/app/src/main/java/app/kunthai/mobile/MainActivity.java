package app.kunthai.mobile;

import androidx.annotation.RequiresApi;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.animation.AccelerateInterpolator;
import android.webkit.WebView;

import androidx.core.splashscreen.SplashScreen;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;

public class MainActivity extends BridgeActivity {
    // "Continue with Facebook" with a nonce returns its result here.
    @Override
    protected void onActivityResult(int requestCode, int resultCode, android.content.Intent data) {
        if (KunThaiFacebookLoginPlugin.handleActivityResult(requestCode, resultCode, data)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }

    // Channel id @capgo/background-geolocation uses for its "KunThai: you're online"
    // foreground-service notification (its service's package name).
    private static final String LOCATION_SHARING_CHANNEL_ID = "com.capgo.capacitor_background_geolocation";

    private ScreenCaptureObserver screenCaptureObserver;
    private boolean launchPageCommitted;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Android's launch screen is up from the tap. A new user's is the
        // welcome screen's green with no logo, and gives way to the welcome
        // opening. A returning user's (Android 13 and later) is the logo with
        // "FROM KAFT", and it stays until the app has drawn, then slides away.
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        KunThaiLaunchPlugin.reset();
        // Coming back after Android had closed KunThai in the background
        // (savedInstanceState), or after its page alone was cleared
        // (onRenderProcessGone): the page loads from nothing, and Android
        // draws only the plain colour, 3.4 s of empty green on a Galaxy A06.
        // KunThai's own logo covers that. Coming back to a KunThai that is
        // still open does not pass here, and shows no logo.
        final boolean comingBack = savedInstanceState != null;
        final boolean logo = KunThaiLaunchPlugin.isReturningUser(this);
        // Android drew the logo itself this time; otherwise (older Android, the
        // first start after becoming a returning user, or a KunThai Android
        // had closed: it then draws the plain colour only) KunThai's cover does.
        final boolean systemLogo = logo && !comingBack
            && KunThaiLaunchPlugin.launchedWithReturningTheme(this);
        KunThaiLaunchPlugin.applyLaunchTheme(this);
        final long splashStartedAt = android.os.SystemClock.uptimeMillis();
        splashScreen.setOnExitAnimationListener(provider -> {
            // What Android actually drew (it can differ from what KunThai last
            // asked for: after "Clear storage", or restored from a backup).
            Boolean seen = KunThaiLaunchPlugin.splashShowedLogo(provider.getView());
            boolean shownLogo = !comingBack && (seen != null ? seen : systemLogo);
            if (shownLogo && getBridge() != null && getBridge().getWebView() != null) {
                // The one logo, from the tap until the app has drawn: it slides
                // down into the app (same as the iPhone). A new user's welcome
                // opening starts as it goes.
                // The welcome showing instead (KunThai's storage cleared
                // without Android's): it leaves at once, not after 8 s.
                afterLaunchFrame(splashStartedAt, true, () -> {
                    View splash = provider.getView();
                    splash.animate()
                        .translationY(splash.getHeight())
                        .setDuration(420)
                        .setInterpolator(new AccelerateInterpolator(1.6f))
                        .withEndAction(provider::remove)
                        .start();
                    KunThaiLaunchPlugin.launchCoverLeaving();
                });
                return;
            }
            // A returning user's launch screen had no logo after all: KunThai's own.
            if (logo && systemLogo && getBridge() != null && getBridge().getWebView() != null) {
                showLogoSplash(splashStartedAt);
            }
            Runnable leave = () -> {
                View splash = provider.getView();
                splash.animate().alpha(0f).setDuration(150).withEndAction(provider::remove).start();
                KunThaiLaunchPlugin.launchCoverLeaving();
            };
            // Keeping the exit view attached lets the WebView draw underneath it.
            if (logo || getBridge() == null || getBridge().getWebView() == null) leave.run();
            else afterLaunchFrame(splashStartedAt, true, leave);
        });
        createLocationSharingChannel();
        // Plugins inside this app module (Capacitor only auto-registers npm ones).
        registerPlugin(KunThaiVideoPlugin.class);
        registerPlugin(KunThaiLaunchPlugin.class);
        registerPlugin(KunThaiPlayBillingPlugin.class);
        registerPlugin(KunThaiLocationAccuracyPlugin.class);
        registerPlugin(KunThaiFacebookLoginPlugin.class);
        registerPlugin(KunThaiPhotosPlugin.class);
        registerPlugin(KunThaiContactsPlugin.class);
        registerPlugin(KunThaiPushPlugin.class);
        registerPlugin(KunThaiShortcutsPlugin.class);
        // Built again by Android with the intent it was first opened with: that
        // icon-menu choice was already answered.
        if (comingBack && getIntent() != null) getIntent().removeExtra(KunThaiShortcutsPlugin.EXTRA_SHORTCUT);
        super.onCreate(savedInstanceState);
        // Same picker, but picked videos can be compressed in place.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setWebChromeClient(new KunThaiChromeClient(getBridge()));
            // The app's own background (not black) behind the splash as it
            // slides away, before the page has painted.
            // KunThai's own Appearance when it has been set (KunThaiLaunchPlugin).
            // A new user's: the welcome screen's dark green, so the moment the
            // system splash leaves for the welcome screen nothing else shows.
            // The app sets its own as soon as it has loaded (setAppearance).
            int appBackground = KunThaiLaunchPlugin.isReturningUser(this)
                ? KunThaiLaunchPlugin.appBackground(this)
                : KunThaiLaunchPlugin.WELCOME_BACKGROUND;
            getBridge().getWebView().setBackgroundColor(appBackground);
            getWindow().getDecorView().setBackgroundColor(appBackground);
            if (logo && !systemLogo) showLogoSplash(splashStartedAt);
            fullScreenFromTheStart();
            // Android may end the WebView's page process to free memory (a
            // 4 GB Galaxy A06 under load). Unhandled, that takes the whole app
            // down; handled, the screen is built again and the app restarts.
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    launchPageCommitted = url != null && !url.equals("about:blank");
                }

                @Override
                public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                    recreate();
                    return true;
                }
            });
        }
    }

    // The page covers the whole screen (viewport-fit=cover in index.html), but
    // Capacitor's SystemBars only reads that once the page has loaded: until
    // then it fits the web view between the status and navigation bars. The
    // web view then grew to the full screen just as the welcome screen
    // started (a Galaxy A06), so it was laid out and drawn twice right then.
    // Told now, it is full screen from its first frame. Should Capacitor
    // rename the field, it simply works as before.
    private void fullScreenFromTheStart() {
        try {
            com.getcapacitor.PluginHandle systemBars = getBridge().getPlugin("SystemBars");
            if (systemBars == null || systemBars.getInstance() == null) return;
            java.lang.reflect.Field cover = systemBars.getInstance().getClass().getDeclaredField("hasViewportCover");
            cover.setAccessible(true);
            cover.setBoolean(systemBars.getInstance(), true);
            getBridge().getWebView().requestApplyInsets();
        } catch (Exception ignored) {
            // Capacitor finds it out itself once the page has loaded.
        }
    }

    // A returning user's KunThai splash over the app until it has drawn its
    // first screen: the welcome screen's dark green
    // gradient, the logo in the middle of the screen and "FROM KAFT" at the
    // bottom. It slides down and away into the app (same as the iPhone,
    // KunThaiBridgeViewController).
    private void showLogoSplash(long startedAt) {
        showLogoSplash(startedAt, true);
    }

    // allowWelcome: a first visit's welcome screen may also end it (not after
    // a long time away, where only the fresh page's first screen does).
    private void showLogoSplash(long startedAt, boolean allowWelcome) {
        if (logoCover != null) return;
        final float density = getResources().getDisplayMetrics().density;
        final android.widget.FrameLayout cover = new android.widget.FrameLayout(this);
        logoCover = cover;
        cover.setBackgroundColor(0xFF021511);
        cover.setClickable(true);

        android.widget.ImageView gradient = new android.widget.ImageView(this);
        gradient.setImageResource(R.drawable.welcome_gradient);
        gradient.setScaleType(android.widget.ImageView.ScaleType.FIT_XY);
        cover.addView(gradient, new android.widget.FrameLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT));

        android.widget.ImageView icon = new android.widget.ImageView(this);
        icon.setImageResource(R.drawable.splash_icon);
        // 288dp canvas, the logo itself 136dp (as on the iPhone).
        int size = Math.round(288 * density);
        cover.addView(icon, new android.widget.FrameLayout.LayoutParams(size, size, android.view.Gravity.CENTER));

        final android.widget.TextView credit = new android.widget.TextView(this);
        credit.setText("FROM KAFT");
        credit.setTextColor(0xFFE8C46A);
        credit.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, 11);
        credit.setLetterSpacing(0.16f);
        credit.setIncludeFontPadding(false);
        credit.setTypeface(Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, 600, false)
            : android.graphics.Typeface.DEFAULT_BOLD);
        final android.widget.FrameLayout.LayoutParams creditPlace = new android.widget.FrameLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.WRAP_CONTENT, android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
            android.view.Gravity.BOTTOM | android.view.Gravity.CENTER_HORIZONTAL);
        creditPlace.bottomMargin = Math.round(16 * density);
        cover.addView(credit, creditPlace);
        // 16dp above the navigation bar, like the welcome intro's credit.
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(cover, (view, insets) -> {
            int bottom = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars()).bottom;
            creditPlace.bottomMargin = bottom + Math.round(16 * density);
            credit.setLayoutParams(creditPlace);
            return insets;
        });

        // Over the whole window (status and navigation bars included), so the
        // logo sits in the middle of the screen whatever the app's own layout.
        android.view.ViewGroup decor = (android.view.ViewGroup) getWindow().getDecorView();
        decor.addView(cover, new android.view.ViewGroup.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT));
        androidx.core.view.ViewCompat.requestApplyInsets(cover);

        afterLaunchFrame(startedAt, allowWelcome, () -> {
            logoCover = null;
            cover.setClickable(false);
            cover.animate()
                .translationY(getWindow().getDecorView().getHeight())
                .setDuration(420)
                .setInterpolator(new AccelerateInterpolator(1.6f))
                .withEndAction(() -> {
                    if (cover.getParent() instanceof android.view.ViewGroup) {
                        ((android.view.ViewGroup) cover.getParent()).removeView(cover);
                    }
                })
                .start();
        });
    }

    private void afterLaunchFrame(long startedAt, boolean allowWelcome, Runnable reveal) {
        WebView webView = getBridge().getWebView();
        webView.post(new Runnable() {
            @Override
            public void run() {
                if (isFinishing() || isDestroyed()) return;
                long elapsed = android.os.SystemClock.uptimeMillis() - startedAt;
                boolean ready = KunThaiLaunchPlugin.isWebReady()
                    || (allowWelcome && KunThaiLaunchPlugin.isWelcomeShown());
                // A missing JS signal can fall back to the local document once
                // committed. The timeout alone cannot expose an empty WebView.
                if (!ready && !(elapsed >= 8000 && launchPageCommitted)) {
                    webView.postDelayed(this, 50);
                    return;
                }
                webView.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        if (!isFinishing() && !isDestroyed()) reveal.run();
                    }
                });
            }
        });
    }

    // The plugin creates this channel on load with app-icon badges on, so Samsung
    // launchers show a "1" on the KunThai icon for as long as an operator is online,
    // with nothing unread to open. Creating it first, with badges off, wins: Android
    // never changes the badge setting of an existing channel. (A phone that already
    // has the channel keeps its old setting until KunThai is reinstalled.)
    private void createLocationSharingChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(LOCATION_SHARING_CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            LOCATION_SHARING_CHANNEL_ID,
            getString(R.string.capacitor_background_geolocation_notification_channel_name),
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.enableLights(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    // Opening KunThai clears its notifications from the tray and lock screen
    // (and so the launcher badge), like most messaging apps: what they
    // announced is now in front of the person. Before, they stayed until each
    // one was tapped. Ongoing ones stay: the "you're online" location
    // notification belongs to a running service.
    @Override
    public void onResume() {
        super.onResume();
        clearDeliveredNotifications();
    }

    private void clearDeliveredNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        try {
            for (android.service.notification.StatusBarNotification posted : manager.getActiveNotifications()) {
                int flags = posted.getNotification().flags;
                if ((flags & (android.app.Notification.FLAG_ONGOING_EVENT | android.app.Notification.FLAG_FOREGROUND_SERVICE)) != 0) continue;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && LOCATION_SHARING_CHANNEL_ID.equals(posted.getNotification().getChannelId())) continue;
                manager.cancel(posted.getTag(), posted.getId());
            }
        } catch (RuntimeException ignored) {
            // Never let tidying the tray stop the app from opening.
        }
    }

    // Back after a long time in the background (the web app's one setting,
    // LONG_AWAY_MINUTES in src/Backend/services/dashboardResume.js, saved by
    // KunThaiLaunchPlugin.setLongAway; 30 minutes until it has been): the
    // logo shows at once, KunThai starts fresh under it once, and the logo
    // slides away when the fresh start has drawn (TikTok / Facebook style).
    // Shorter breaks carry straight on with no logo. A live trip or Area View
    // navigation holds it off.
    private long stoppedAt = 0L;
    private android.view.View logoCover;

    @Override
    public void onStart() {
        super.onStart();
        long now = android.os.SystemClock.elapsedRealtime();
        if (stoppedAt > 0L && now - stoppedAt >= KunThaiLaunchPlugin.longAwayAfterMs(this)
            && KunThaiLaunchPlugin.wasSignedIn(this) && !KunThaiLaunchPlugin.isLongAwayHeld(this)
            && getBridge() != null && getBridge().getWebView() != null) {
            restartAfterLongAway();
        }
        stoppedAt = 0L;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            if (screenCaptureObserver == null) {
                screenCaptureObserver = new ScreenCaptureObserver(this);
            }
            screenCaptureObserver.register();
        }
    }

    @Override
    public void onStop() {
        stoppedAt = android.os.SystemClock.elapsedRealtime();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && screenCaptureObserver != null) {
            screenCaptureObserver.unregister();
        }
        super.onStop();
    }

    // The logo goes up and the page is started fresh under it
    // (src/Backend/services/longAwayRestart.js); the logo stays until the
    // fresh page reports its first screen. Before (2026-12-18) the logo went
    // up over the old page, which was still "ready", so it left at once (a
    // flash) and the old page's stuck requests could leave the feed loading.
    private void restartAfterLongAway() {
        final WebView webView = getBridge().getWebView();
        KunThaiLaunchPlugin.reset();
        launchPageCommitted = false;
        showLogoSplash(android.os.SystemClock.uptimeMillis(), false);
        webView.evaluateJavascript(
            "window.__ktLongAwayRestart ? window.__ktLongAwayRestart() : 'missing'",
            answer -> {
                if (answer != null && answer.contains("restarting")) return;
                if (answer != null && answer.contains("held")) {
                    // A trip started just now: carry on where it was.
                    KunThaiLaunchPlugin.markReady();
                    launchPageCommitted = true;
                    return;
                }
                // An older page: reload it under the logo.
                webView.reload();
            });
    }

    private void notifyWebAppOfScreenshot() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            // PixelCopy needs API 26; report the screenshot without an image.
            dispatchScreenshotEvent(null);
            return;
        }
        View root = getWindow().getDecorView();
        int width = root.getWidth();
        int height = root.getHeight();
        if (width <= 0 || height <= 0) {
            dispatchScreenshotEvent(null);
            return;
        }

        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        PixelCopy.request(getWindow(), bitmap, result -> {
            if (result != PixelCopy.SUCCESS) {
                bitmap.recycle();
                dispatchScreenshotEvent(null);
                return;
            }

            String dataUrl = encodeScreenshot(bitmap);
            bitmap.recycle();
            dispatchScreenshotEvent(dataUrl);
        }, new Handler(Looper.getMainLooper()));
    }

    private String encodeScreenshot(Bitmap bitmap) {
        int maxWidth = 1080;
        int maxHeight = 1920;
        float scale = Math.min(1f, Math.min((float) maxWidth / bitmap.getWidth(), (float) maxHeight / bitmap.getHeight()));
        Bitmap output = bitmap;
        if (scale < 1f) {
            output = Bitmap.createScaledBitmap(
                bitmap,
                Math.max(1, Math.round(bitmap.getWidth() * scale)),
                Math.max(1, Math.round(bitmap.getHeight() * scale)),
                true
            );
        }

        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        output.compress(Bitmap.CompressFormat.JPEG, 84, bytes);
        if (output != bitmap) output.recycle();
        return "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }

    private void dispatchScreenshotEvent(String dataUrl) {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        String detail = dataUrl == null ? "{}" : "{dataUrl:" + JSONObject.quote(dataUrl) + "}";
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('kuntai-native-screenshot',{detail:" + detail + "}))",
            null
        );
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private static final class ScreenCaptureObserver {
        private final MainActivity activity;
        private final Activity.ScreenCaptureCallback callback;
        private boolean registered;

        ScreenCaptureObserver(MainActivity activity) {
            this.activity = activity;
            this.callback = activity::notifyWebAppOfScreenshot;
        }

        void register() {
            if (registered) return;
            activity.registerScreenCaptureCallback(activity.getMainExecutor(), callback);
            registered = true;
        }

        void unregister() {
            if (!registered) return;
            activity.unregisterScreenCaptureCallback(callback);
            registered = false;
        }
    }
}
