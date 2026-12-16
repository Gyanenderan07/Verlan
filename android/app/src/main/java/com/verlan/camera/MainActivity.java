package com.verlan.camera;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;

import com.getcapacitor.BridgeActivity;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int VERLAN_PERMISSIONS_REQ_CODE = 2701;
    private static final String KEY_SAVED_BRIGHTNESS = "verlan_prev_window_brightness";
    private static final float VERLAN_ACTIVE_BRIGHTNESS = 0.65f;

    private float previousWindowBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VerlanConcurrentCameraPlugin.class);
        super.onCreate(savedInstanceState);

        if (savedInstanceState != null && savedInstanceState.containsKey(KEY_SAVED_BRIGHTNESS)) {
            previousWindowBrightness = savedInstanceState.getFloat(
                    KEY_SAVED_BRIGHTNESS,
                    WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            );
        } else {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            previousWindowBrightness = lp.screenBrightness;
        }

        // Edge-to-edge viewport & prevent sleep during DualCam recording
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        requestCameraAndMediaPermissionsIfNeeded();
    }

    @Override
    public void onResume() {
        super.onResume();
        applyWindowBrightness(VERLAN_ACTIVE_BRIGHTNESS);
    }

    @Override
    public void onPause() {
        applyWindowBrightness(previousWindowBrightness);
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putFloat(KEY_SAVED_BRIGHTNESS, previousWindowBrightness);
    }

    private void applyWindowBrightness(float value) {
        try {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.screenBrightness = value;
            getWindow().setAttributes(lp);
        } catch (Exception ignored) {
            // Respect Android display/thermal safety restrictions
        }
    }

    private void requestCameraAndMediaPermissionsIfNeeded() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_IMAGES);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_VIDEO)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_VIDEO);
            }
        } else if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }

        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                    this,
                    needed.toArray(new String[0]),
                    VERLAN_PERMISSIONS_REQ_CODE
            );
        }
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            @NonNull String[] permissions,
            @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == VERLAN_PERMISSIONS_REQ_CODE) {
            boolean cameraGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED;
            if (cameraGranted && getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() ->
                        getBridge().getWebView().evaluateJavascript(
                                "window.dispatchEvent(new CustomEvent('verlan:permissions-granted'));",
                                null
                        )
                );
            }
        }
    }
}
