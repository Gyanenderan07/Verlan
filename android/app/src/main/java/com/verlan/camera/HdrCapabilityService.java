package com.verlan.camera;

import android.app.Activity;
import android.content.Context;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.params.DynamicRangeProfiles;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.os.Build;
import android.util.Size;
import android.view.Display;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.Set;

/**
 * Hardware-First HDR Capability Discovery Service.
 * Strictly separates Display HDR capability from Camera + Encoder Hardware 10-bit HDR
 * (HLG10, HDR10, HDR10+) and Android 14+ Ultra HDR JPEG_R gain-map support.
 */
public final class HdrCapabilityService {

    private HdrCapabilityService() {}

    public static JSObject inspectHdrSupport(Context context, Activity activity, boolean has10BitHevcEncoder) {
        JSObject res = new JSObject();
        JSArray profilesJson = new JSArray();

        boolean cameraHlg10 = false;
        boolean cameraHdr10 = false;
        boolean cameraHdr10Plus = false;
        boolean supportsUltraHdrJpegR = false;
        boolean displaySupportsHdr = false;

        if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                Display display = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
                        ? activity.getDisplay()
                        : activity.getWindowManager().getDefaultDisplay();
                if (display != null) {
                    Display.HdrCapabilities hdrCaps = display.getHdrCapabilities();
                    if (hdrCaps != null && hdrCaps.getSupportedHdrTypes() != null) {
                        displaySupportsHdr = hdrCaps.getSupportedHdrTypes().length > 0;
                    }
                }
            } catch (Exception ignored) {
                // Safe fallback
            }
        }

        CameraManager manager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
        if (manager != null) {
            try {
                for (String camId : manager.getCameraIdList()) {
                    CameraCharacteristics chars = manager.getCameraCharacteristics(camId);

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        DynamicRangeProfiles drp = chars.get(
                                CameraCharacteristics.REQUEST_AVAILABLE_DYNAMIC_RANGE_PROFILES
                        );
                        if (drp != null) {
                            Set<Long> supported = drp.getSupportedProfiles();
                            if (supported != null) {
                                if (supported.contains(DynamicRangeProfiles.HLG10)) {
                                    cameraHlg10 = true;
                                }
                                if (supported.contains(DynamicRangeProfiles.HDR10)) {
                                    cameraHdr10 = true;
                                }
                                if (supported.contains(DynamicRangeProfiles.HDR10_PLUS)) {
                                    cameraHdr10Plus = true;
                                }
                            }
                        }
                    }

                    // Android 14 (API 34) Ultra HDR JPEG_R (ImageFormat.JPEG_R == 0x1005)
                    if (Build.VERSION.SDK_INT >= 34) {
                        StreamConfigurationMap map = chars.get(
                                CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP
                        );
                        if (map != null) {
                            try {
                                Size[] ultraSizes = map.getOutputSizes(0x1005);
                                if (ultraSizes != null && ultraSizes.length > 0) {
                                    supportsUltraHdrJpegR = true;
                                }
                            } catch (Exception ignored) {
                                // JPEG_R not supported on this camera ID
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
                // Safe fallback
            }
        }

        if (cameraHlg10) profilesJson.put("HLG10");
        if (cameraHdr10) profilesJson.put("HDR10");
        if (cameraHdr10Plus) profilesJson.put("HDR10+");
        if (supportsUltraHdrJpegR) profilesJson.put("UltraHDR_JPEG_R");

        boolean genuineHardwareVideoHdr = (cameraHlg10 || cameraHdr10 || cameraHdr10Plus) && has10BitHevcEncoder;
        boolean genuineHardwarePhotoHdr = supportsUltraHdrJpegR;

        res.put("hardwareVideoHdrSupported", genuineHardwareVideoHdr);
        res.put("hardwarePhotoHdrSupported", genuineHardwarePhotoHdr);
        res.put("displayHdrCapable", displaySupportsHdr);
        res.put("supportedProfiles", profilesJson);
        res.put("photoHdrMode", genuineHardwarePhotoHdr ? "Hardware HDR" : "Adaptive HDR Photo");
        res.put("videoHdrMode", genuineHardwareVideoHdr ? "Hardware HDR" : "Software HDR Look");
        return res;
    }
}
