package app.kunthai.mobile;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import java.util.Arrays;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

/**
 * Capacitor's chrome client, plus one thing: the files the web file picker
 * hands to the page are remembered (KunThaiVideoPlugin.rememberPicked), so a
 * picked video can be compressed straight from where it is instead of being
 * copied through the JavaScript bridge (19 s for 43 MB on a Galaxy A06).
 * Image galleries pass their remaining slots to the system photo picker.
 * Loading videos do not show Android's own play-button picture.
 */
public class KunThaiChromeClient extends BridgeWebChromeClient {
    private static final String PICK_IMAGES_IN_ORDER = "android.provider.extra.PICK_IMAGES_IN_ORDER";
    private final Bridge bridge;

    private final ActivityResultLauncher<Intent> photos;
    private ValueCallback<Uri[]> pendingPhotos;
    private int photoLimit;

    public KunThaiChromeClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        photos = bridge.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            ValueCallback<Uri[]> callback = pendingPhotos;
            pendingPhotos = null;
            if (callback == null) return;
            Intent data = result.getData();
            Uri[] picked = null;
            if (result.getResultCode() == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    picked = new Uri[Math.min(photoLimit, data.getClipData().getItemCount())];
                    for (int i = 0; i < picked.length; i++) picked[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    picked = new Uri[] { data.getData() };
                }
            }
            callback.onReceiveValue(picked);
        });
    }

    // A video with no picture yet shows nothing. Android's own stand-in is a
    // grey picture with a large play button, which flashed up over clips that
    // were still loading.
    @Override
    public Bitmap getDefaultVideoPoster() {
        return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
        ValueCallback<Uri[]> remembering = (uris) -> {
            KunThaiVideoPlugin.rememberPicked(bridge.getContext(), uris);
            filePathCallback.onReceiveValue(uris);
        };
        if (Build.VERSION.SDK_INT >= 33 && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE
                && Arrays.asList(fileChooserParams.getAcceptTypes()).contains("image/*")) {
            webView.evaluateJavascript("(() => {const p=window.ktPhotoSelection; delete window.ktPhotoSelection; return p && p.expires>Date.now()?p.remaining:0})()", value -> {
                int limit;
                try { limit = Integer.parseInt(value); } catch (NumberFormatException ignored) { limit = 0; }
                if (pendingPhotos != null) {
                    filePathCallback.onReceiveValue(null);
                    return;
                }
                if (limit > 1) {
                    photoLimit = Math.min(limit, MediaStore.getPickImagesMaxLimit());
                    pendingPhotos = filePathCallback;
                    try {
                        photos.launch(new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
                            .putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, photoLimit)
                            // Each photo picked shows its number (1, 2, 3...)
                            // and they come back in that order. Named by its
                            // value (MediaStore.EXTRA_PICK_IMAGES_IN_ORDER is
                            // newer than the SDK in use); pickers that do not
                            // know it ignore it.
                            .putExtra(PICK_IMAGES_IN_ORDER, true));
                        return;
                    } catch (android.content.ActivityNotFoundException unavailable) {
                        pendingPhotos = null;
                    }
                }
                if (!super.onShowFileChooser(webView, remembering, fileChooserParams)) remembering.onReceiveValue(null);
            });
            return true;
        }
        return super.onShowFileChooser(webView, remembering, fileChooserParams);
    }
}
