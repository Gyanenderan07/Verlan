package com.verlan.camera;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.OutputStream;

/**
 * VERLAN Native Android Camera2 / CameraX Hardware Bridge.
 * Provides universal hardware capability & physical lens discovery, video encoder & HDR validation,
 * hardware torch control, 65% window brightness control, thermal/memory telemetry,
 * and Android MediaStore scoped storage persistence.
 */
@CapacitorPlugin(name = "VerlanConcurrentCamera")
public class VerlanConcurrentCameraPlugin extends Plugin {

    private JSObject cachedHardwareProfile = null;
    private boolean torchCurrentlyOn = false;

    @PluginMethod
    public void getHardwareProfile(PluginCall call) {
        boolean forceRefresh = Boolean.TRUE.equals(call.getBoolean("forceRefresh", false));
        if (cachedHardwareProfile != null && !forceRefresh) {
            call.resolve(cachedHardwareProfile);
            return;
        }

        Context context = getContext();
        Activity activity = getActivity();

        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "Android";
        String model = Build.MODEL != null ? Build.MODEL : "Universal Android";
        boolean isNothingCmf = manufacturer.toLowerCase().contains("nothing")
                || model.toLowerCase().contains("cmf")
                || model.toLowerCase().contains("a001")
                || model.toLowerCase().contains("a015")
                || model.toLowerCase().contains("tetris");

        JSObject camReport = CameraCapabilityService.discoverAllCameras(context);
        JSObject encoderReport = VideoEncoderCapabilityService.inspectVideoEncoders();
        boolean has10BitHevc = encoderReport.optBoolean("hardwareHevc10Bit", false);
        JSObject hdrReport = HdrCapabilityService.inspectHdrSupport(context, activity, has10BitHevc);

        JSObject result = new JSObject();
        result.put("isNativeAndroid", true);
        result.put("sdkInt", Build.VERSION.SDK_INT);
        result.put("manufacturer", manufacturer);
        result.put("deviceModel", isNothingCmf && !model.toLowerCase().contains("nothing")
                ? "Nothing " + model
                : manufacturer + " " + model);
        result.put("isNothingCmf", isNothingCmf);
        result.put("concurrentCameraSupported", camReport.optBoolean("concurrentCameraSupported", false));
        result.put("concurrentCameraPairs", camReport.opt("concurrentCameraPairs"));
        result.put("availableCameraIds", camReport.opt("availableCameraIds"));
        result.put("physicalCameraIds", camReport.opt("physicalCameraIds"));
        result.put("physicalLenses", camReport.opt("physicalLenses"));
        result.put("discoveryLatencyMs", camReport.optDouble("discoveryLatencyMs", 0.0));
        result.put("videoEncoders", encoderReport);
        result.put("hdrCapabilities", hdrReport);

        cachedHardwareProfile = result;
        call.resolve(result);
    }

    @PluginMethod
    public void setTorch(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        String preferredId = call.getString("cameraId", null);
        Context context = getContext();
        CameraManager cameraManager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
        JSObject res = new JSObject();

        if (cameraManager != null) {
            try {
                if (preferredId != null && !preferredId.isEmpty()) {
                    CameraCharacteristics chars = cameraManager.getCameraCharacteristics(preferredId);
                    if (Boolean.TRUE.equals(chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE))) {
                        cameraManager.setTorchMode(preferredId, enabled);
                        torchCurrentlyOn = enabled;
                        res.put("enabled", enabled);
                        call.resolve(res);
                        return;
                    }
                }

                for (String camId : cameraManager.getCameraIdList()) {
                    CameraCharacteristics chars = cameraManager.getCameraCharacteristics(camId);
                    Integer facing = chars.get(CameraCharacteristics.LENS_FACING);
                    Boolean hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                    if (facing != null
                            && facing == CameraCharacteristics.LENS_FACING_BACK
                            && Boolean.TRUE.equals(hasFlash)) {
                        cameraManager.setTorchMode(camId, enabled);
                        torchCurrentlyOn = enabled;
                        res.put("enabled", enabled);
                        call.resolve(res);
                        return;
                    }
                }
            } catch (Exception ignored) {
                // Active camera session owns flash unit; WebRTC track torch constraint handles it
            }
        }

        if (!enabled) {
            torchCurrentlyOn = false;
        }
        res.put("enabled", false);
        call.resolve(res);
    }

    @PluginMethod
    public void setWindowBrightness(PluginCall call) {
        float target = call.getFloat("brightness", 0.65f);
        Activity activity = getActivity();
        JSObject res = new JSObject();
        if (activity == null) {
            res.put("applied", false);
            call.resolve(res);
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                WindowManager.LayoutParams lp = activity.getWindow().getAttributes();
                lp.screenBrightness = (target < 0.0f)
                        ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                        : Math.max(0.05f, Math.min(1.0f, target));
                activity.getWindow().setAttributes(lp);
                res.put("applied", true);
                res.put("brightness", lp.screenBrightness);
            } catch (Exception e) {
                res.put("applied", false);
            }
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getThermalAndMemoryState(PluginCall call) {
        Context context = getContext();
        JSObject res = new JSObject();

        String thermalLabel = "nominal";
        int thermalCode = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    thermalCode = pm.getCurrentThermalStatus();
                    if (thermalCode >= PowerManager.THERMAL_STATUS_SEVERE) {
                        thermalLabel = "severe";
                    } else if (thermalCode == PowerManager.THERMAL_STATUS_MODERATE) {
                        thermalLabel = "moderate";
                    } else if (thermalCode == PowerManager.THERMAL_STATUS_LIGHT) {
                        thermalLabel = "light";
                    }
                }
            } catch (Exception ignored) {
                // Safe default
            }
        }

        double availRamMb = 0;
        boolean lowMemory = false;
        try {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                availRamMb = Math.round((mi.availMem / (1024.0 * 1024.0)) * 10.0) / 10.0;
                lowMemory = mi.lowMemory;
            }
        } catch (Exception ignored) {
            // Safe default
        }

        res.put("thermalStatus", thermalLabel);
        res.put("thermalCode", thermalCode);
        res.put("availableRamMb", availRamMb);
        res.put("lowMemory", lowMemory);
        call.resolve(res);
    }

    @PluginMethod
    public void saveToMediaStore(PluginCall call) {
        String fileName = call.getString("fileName");
        String base64Data = call.getString("base64Data");
        String mimeType = call.getString("mimeType", "image/jpeg");
        boolean isVideo = Boolean.TRUE.equals(call.getBoolean("isVideo", false));

        JSObject res = new JSObject();
        if (fileName == null || base64Data == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            res.put("saved", false);
            call.resolve(res);
            return;
        }

        try {
            byte[] rawBytes = Base64.decode(base64Data, Base64.DEFAULT);
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DCIM + "/VERLAN");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri collection = isVideo
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);

            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) {
                res.put("saved", false);
                call.resolve(res);
                return;
            }

            try (OutputStream os = resolver.openOutputStream(itemUri)) {
                if (os != null) {
                    os.write(rawBytes);
                    os.flush();
                }
            }

            ContentValues finishValues = new ContentValues();
            finishValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(itemUri, finishValues, null, null);

            res.put("saved", true);
            res.put("uri", itemUri.toString());
            call.resolve(res);
        } catch (Exception e) {
            res.put("saved", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void scanMediaFile(PluginCall call) {
        String rawPath = call.getString("path");
        String mimeType = call.getString("mimeType", "image/jpeg");
        JSObject res = new JSObject();

        if (rawPath == null || rawPath.isEmpty()) {
            res.put("scanned", false);
            call.resolve(res);
            return;
        }

        String cleanPath = rawPath;
        if (rawPath.startsWith("file://")) {
            Uri parsed = Uri.parse(rawPath);
            if (parsed.getPath() != null) {
                cleanPath = parsed.getPath();
            }
        }

        MediaScannerConnection.scanFile(
                getContext(),
                new String[]{cleanPath},
                new String[]{mimeType},
                (String path, Uri uri) -> {
                    JSObject done = new JSObject();
                    done.put("scanned", true);
                    if (uri != null) {
                        done.put("uri", uri.toString());
                    }
                    call.resolve(done);
                }
        );
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // Guarantee torch is never stranded ON if the app leaves the foreground
        if (torchCurrentlyOn) {
            try {
                CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
                if (cm != null) {
                    for (String id : cm.getCameraIdList()) {
                        CameraCharacteristics chars = cm.getCameraCharacteristics(id);
                        if (Boolean.TRUE.equals(chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE))) {
                            cm.setTorchMode(id, false);
                        }
                    }
                }
            } catch (Exception ignored) {
                // Ignore
            }
            torchCurrentlyOn = false;
        }
    }
}
