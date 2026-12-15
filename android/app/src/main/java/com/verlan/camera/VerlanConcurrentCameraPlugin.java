package com.verlan.camera;

import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.util.SizeF;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Set;

/**
 * Native Android Camera2 / CameraX Hardware Bridge for VERLAN.
 * Queries concurrent Rear + Front ISP stream capability (e.g., Nothing CMF Phone 2 Pro),
 * enumerates physical optical focal lengths (0.5x Ultra-Wide, 1x GN9 Main, 2x Optical Tele),
 * drives hardware Torch, and indexes saved DCIM/VERLAN media into Android MediaStore.
 */
@CapacitorPlugin(name = "VerlanConcurrentCamera")
public class VerlanConcurrentCameraPlugin extends Plugin {

    @PluginMethod
    public void getHardwareProfile(PluginCall call) {
        Context context = getContext();
        JSObject result = new JSObject();

        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER : "Android";
        String model = Build.MODEL != null ? Build.MODEL : "Universal Android";
        boolean isNothingCmf = manufacturer.toLowerCase().contains("nothing")
                || model.toLowerCase().contains("cmf")
                || model.toLowerCase().contains("a001")
                || model.toLowerCase().contains("a015");

        boolean hasConcurrentFeature = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            hasConcurrentFeature = context.getPackageManager()
                    .hasSystemFeature(PackageManager.FEATURE_CAMERA_CONCURRENT);
        }

        JSArray concurrentPairsJson = new JSArray();
        JSArray lensesJson = new JSArray();

        CameraManager cameraManager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
        if (cameraManager != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    Set<Set<String>> concurrentSets = cameraManager.getConcurrentCameraIds();
                    if (concurrentSets != null && !concurrentSets.isEmpty()) {
                        hasConcurrentFeature = true;
                        for (Set<String> pair : concurrentSets) {
                            JSArray group = new JSArray();
                            for (String id : pair) {
                                group.put(id);
                            }
                            concurrentPairsJson.put(group);
                        }
                    }
                } catch (CameraAccessException ignored) {
                    // Device restricts concurrent query before permission grant
                }
            }

            try {
                String[] cameraIds = cameraManager.getCameraIdList();
                for (String camId : cameraIds) {
                    CameraCharacteristics chars = cameraManager.getCameraCharacteristics(camId);
                    Integer lensFacing = chars.get(CameraCharacteristics.LENS_FACING);
                    String facingStr = "back";
                    if (lensFacing != null) {
                        if (lensFacing == CameraCharacteristics.LENS_FACING_FRONT) {
                            facingStr = "front";
                        } else if (lensFacing == CameraCharacteristics.LENS_FACING_EXTERNAL) {
                            facingStr = "external";
                        }
                    }

                    float[] focals = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                    float focalMm = (focals != null && focals.length > 0) ? focals[0] : 4.7f;

                    float[] apertures = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES);
                    float aperture = (apertures != null && apertures.length > 0) ? apertures[0] : 1.88f;

                    SizeF sensorSize = chars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
                    float sensorWidthMm = (sensorSize != null && sensorSize.getWidth() > 0)
                            ? sensorSize.getWidth()
                            : 6.4f;

                    // Compute 35mm full-frame equivalent focal length (36mm horizontal frame)
                    float equiv35mm = Math.round((focalMm * 36.0f / sensorWidthMm) * 10.0f) / 10.0f;
                    float opticalTier = equiv35mm <= 18.0f ? 0.5f : (equiv35mm >= 44.0f ? 2.0f : 1.0f);

                    Float maxZoomObj = chars.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
                    float maxDigitalZoom = maxZoomObj != null ? maxZoomObj : 10.0f;

                    Boolean flashAvail = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                    boolean hasFlash = flashAvail != null && flashAvail;

                    JSObject lensObj = new JSObject();
                    lensObj.put("cameraId", camId);
                    lensObj.put("facing", facingStr);
                    lensObj.put("focalLengthMm", focalMm);
                    lensObj.put("aperture", aperture);
                    lensObj.put("sensorWidthMm", sensorWidthMm);
                    lensObj.put("equiv35mm", equiv35mm);
                    lensObj.put("opticalZoomTier", opticalTier);
                    lensObj.put("maxDigitalZoom", maxDigitalZoom);
                    lensObj.put("hasFlash", hasFlash);
                    lensesJson.put(lensObj);
                }
            } catch (CameraAccessException ignored) {
                // Safe fallback
            }
        }

        result.put("isNativeAndroid", true);
        result.put("manufacturer", manufacturer);
        result.put("deviceModel", isNothingCmf ? "Nothing " + model : manufacturer + " " + model);
        result.put("isNothingCmf", isNothingCmf);
        result.put("concurrentCameraSupported", hasConcurrentFeature);
        result.put("concurrentCameraPairs", concurrentPairsJson);
        result.put("physicalLenses", lensesJson);

        call.resolve(result);
    }

    @PluginMethod
    public void setTorch(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Context context = getContext();
        CameraManager cameraManager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
        JSObject res = new JSObject();

        if (cameraManager != null) {
            try {
                for (String camId : cameraManager.getCameraIdList()) {
                    CameraCharacteristics chars = cameraManager.getCameraCharacteristics(camId);
                    Integer facing = chars.get(CameraCharacteristics.LENS_FACING);
                    Boolean hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                    if (facing != null
                            && facing == CameraCharacteristics.LENS_FACING_BACK
                            && Boolean.TRUE.equals(hasFlash)) {
                        cameraManager.setTorchMode(camId, enabled);
                        res.put("enabled", enabled);
                        call.resolve(res);
                        return;
                    }
                }
            } catch (Exception ignored) {
                // Camera stream currently holds exclusive torch session; WebRTC track constraint handles it
            }
        }

        res.put("enabled", false);
        call.resolve(res);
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
}
