package org.shalomtabernacle.app;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String JS_BRIDGE_NAME = "ShalomSystemBars";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        registerSystemBarsBridge();
    }

    @Override
    public void onStart() {
        super.onStart();
        registerSystemBarsBridge();
    }

    private void registerSystemBarsBridge() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebView webView = getBridge().getWebView();
                webView.removeJavascriptInterface(JS_BRIDGE_NAME);
                webView.addJavascriptInterface(new SystemBarsBridge(), JS_BRIDGE_NAME);
            }
        } catch (Exception ignored) {
        }
    }

    private class SystemBarsBridge {
        @JavascriptInterface
        public void setSystemBars(final String colorHex, final boolean isLight) {
            runOnUiThread(() -> {
                try {
                    int parsedColor = Color.parseColor(
                        (colorHex != null && colorHex.startsWith("#")) ? colorHex : (isLight ? "#F4F8FD" : "#06101D")
                    );
                    Window window = getWindow();
                    if (window == null) return;

                    window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
                    window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

                    // Repaint decorView & content background so Android 15+ edge-to-edge notch/status bar matches theme
                    View decorView = window.getDecorView();
                    decorView.setBackgroundColor(parsedColor);
                    View contentView = findViewById(android.R.id.content);
                    if (contentView != null) {
                        contentView.setBackgroundColor(parsedColor);
                    }

                    // Set status & navigation bar colors on Android 5–14 (safe no-op where deprecated on 15+)
                    window.setStatusBarColor(parsedColor);
                    window.setNavigationBarColor(parsedColor);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        window.setStatusBarContrastEnforced(false);
                        window.setNavigationBarContrastEnforced(false);
                    }

                    // Set dark icons on light background, white icons on dark background
                    WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
                    if (controller != null) {
                        controller.setAppearanceLightStatusBars(isLight);
                        controller.setAppearanceLightNavigationBars(isLight);
                    }
                } catch (Exception ignored) {
                }
            });
        }
    }
}
