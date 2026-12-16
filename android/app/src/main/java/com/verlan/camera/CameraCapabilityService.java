package com.verlan.camera;

import android.content.Context;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.MediaRecorder;
import android.os.Build;
import android.util.Range;
import android.util.Size;
import android.util.SizeF;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Universal Android Camera2 Hardware Capability & Physical Lens Discovery Service.
 * Dynamically inspects logical and physical cameras, computes true horizontal/diagonal FOV
 * and 35mm-equivalent focal lengths from sensor geometry, classifies lenses, and discovers
 * supported photo megapixel tiers and per-resolution video frame rates.
 */
public final class CameraCapabilityService {

    private CameraCapabilityService() {}

    public static JSObject discoverAllCameras(Context context) {
        long startNs = System.nanoTime();
        JSObject report = new JSObject();
        JSArray lensesArray = new JSArray();
        JSArray logicalIdsArray = new JSArray();
        JSArray physicalIdsArray = new JSArray();
        JSArray concurrentPairsJson = new JSArray();

        CameraManager manager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
        if (manager == null) {
            report.put("availableCameraIds", logicalIdsArray);
            report.put("physicalCameraIds", physicalIdsArray);
            report.put("concurrentCameraPairs", concurrentPairsJson);
            report.put("physicalLenses", lensesArray);
            report.put("discoveryLatencyMs", 0.0);
            return report;
        }

        boolean hasConcurrent = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                Set<Set<String>> concurrentSets = manager.getConcurrentCameraIds();
                if (concurrentSets != null && !concurrentSets.isEmpty()) {
                    hasConcurrent = true;
                    for (Set<String> set : concurrentSets) {
                        JSArray pair = new JSArray();
                        for (String id : set) {
                            pair.put(id);
                        }
                        concurrentPairsJson.put(pair);
                    }
                }
            } catch (Exception ignored) {
                // Concurrent camera query restricted or unsupported
            }
        }

        Set<String> publicLogicalIds = new HashSet<>();
        Set<String> discoveredPhysicalIds = new HashSet<>();
        List<LensRecord> rawRecords = new ArrayList<>();

        try {
            String[] cameraIds = manager.getCameraIdList();
            publicLogicalIds.addAll(Arrays.asList(cameraIds));
            for (String id : cameraIds) {
                logicalIdsArray.put(id);
            }

            // First pass: inspect all publicly accessible camera IDs
            for (String camId : cameraIds) {
                try {
                    CameraCharacteristics chars = manager.getCameraCharacteristics(camId);
                    LensRecord rec = parseCharacteristics(camId, chars, true, null);
                    rawRecords.add(rec);

                    // Inspect backing physical cameras of logical multi-cameras (API 28+)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        Set<String> physIds = chars.getPhysicalCameraIds();
                        if (physIds != null && !physIds.isEmpty()) {
                            for (String physId : physIds) {
                                discoveredPhysicalIds.add(physId);
                                if (!publicLogicalIds.contains(physId)) {
                                    try {
                                        CameraCharacteristics physChars = manager.getCameraCharacteristics(physId);
                                        LensRecord physRec = parseCharacteristics(physId, physChars, false, camId);
                                        rawRecords.add(physRec);
                                    } catch (Exception ignored) {
                                        // OEM hides characteristics of restricted auxiliary physical ID
                                    }
                                }
                            }
                        }
                    }
                } catch (CameraAccessException ignored) {
                    // Skip inaccessible camera entry safely
                }
            }
        } catch (CameraAccessException ignored) {
            // Safe fallback when camera service is temporarily locked
        }

        for (String pid : discoveredPhysicalIds) {
            physicalIdsArray.put(pid);
        }

        // Determine reference 1.0x rear primary wide-angle camera (widest standard back camera around 22-30mm equiv, or first back logical camera)
        LensRecord mainRearRef = null;
        for (LensRecord r : rawRecords) {
            if ("back".equals(r.facing) && r.directlyOpenable) {
                if (mainRearRef == null) {
                    mainRearRef = r;
                } else if (r.equiv35mm >= 20.0f && r.equiv35mm <= 32.0f
                        && (mainRearRef.equiv35mm < 20.0f || mainRearRef.equiv35mm > 32.0f)) {
                    mainRearRef = r;
                }
            }
        }

        float refEquivMm = (mainRearRef != null && mainRearRef.equiv35mm > 1.0f)
                ? mainRearRef.equiv35mm
                : 24.0f;

        // Classify each lens dynamically by true FOV / equivalent focal ratio relative to primary rear lens
        Set<String> emittedIds = new HashSet<>();
        for (LensRecord r : rawRecords) {
            if (emittedIds.contains(r.cameraId)) continue;
            emittedIds.add(r.cameraId);

            String lensType;
            float opticalRatio;

            if ("front".equals(r.facing)) {
                lensType = "front";
                opticalRatio = 1.0f;
            } else if ("external".equals(r.facing)) {
                lensType = "auxiliary";
                opticalRatio = 1.0f;
            } else {
                float rawRatio = (r.equiv35mm > 1.0f) ? (r.equiv35mm / refEquivMm) : 1.0f;
                opticalRatio = Math.round(rawRatio * 10.0f) / 10.0f;
                if (opticalRatio <= 0.82f || r.horizFovDeg >= 96.0f) {
                    lensType = "ultra-wide";
                    if (opticalRatio < 0.45f) opticalRatio = 0.5f;
                } else if (opticalRatio >= 3.8f) {
                    lensType = "periscope";
                } else if (opticalRatio >= 1.65f) {
                    lensType = "telephoto";
                } else if (mainRearRef != null && r.cameraId.equals(mainRearRef.cameraId)) {
                    lensType = "main-wide";
                    opticalRatio = 1.0f;
                } else {
                    lensType = r.isLogicalMultiCamera ? "main-wide" : "auxiliary";
                }
            }

            JSObject obj = new JSObject();
            obj.put("cameraId", r.cameraId);
            obj.put("parentLogicalId", r.parentLogicalId);
            obj.put("directlyOpenable", r.directlyOpenable);
            obj.put("isLogicalMultiCamera", r.isLogicalMultiCamera);
            obj.put("facing", r.facing);
            obj.put("lensType", lensType);
            obj.put("focalLengthMm", r.focalMm);
            obj.put("aperture", r.aperture);
            obj.put("sensorWidthMm", r.sensorWidthMm);
            obj.put("sensorHeightMm", r.sensorHeightMm);
            obj.put("equiv35mm", Math.round(r.equiv35mm));
            obj.put("fovDegrees", Math.round(r.horizFovDeg * 10.0f) / 10.0f);
            obj.put("opticalZoomTier", opticalRatio);
            obj.put("minZoomRatio", r.minZoomRatio);
            obj.put("maxZoomRatio", r.maxZoomRatio);
            obj.put("maxDigitalZoom", r.maxZoomRatio);
            obj.put("maxMegapixels", r.maxMegapixels);
            obj.put("standardMegapixels", r.standardMegapixels);
            obj.put("maxPhotoWidth", r.maxPhotoWidth);
            obj.put("maxPhotoHeight", r.maxPhotoHeight);
            obj.put("hasFlash", r.hasFlash);
            obj.put("supports1080p30", r.supports1080p30);
            obj.put("supports1080p60", r.supports1080p60);
            obj.put("supports4k30", r.supports4k30);
            obj.put("supports4k60", r.supports4k60);
            obj.put("physicalSubIds", r.physicalSubIdsJson);
            lensesArray.put(obj);
        }

        double elapsedMs = Math.round(((System.nanoTime() - startNs) / 1_000_000.0) * 100.0) / 100.0;
        report.put("concurrentCameraSupported", hasConcurrent);
        report.put("concurrentCameraPairs", concurrentPairsJson);
        report.put("availableCameraIds", logicalIdsArray);
        report.put("physicalCameraIds", physicalIdsArray);
        report.put("physicalLenses", lensesArray);
        report.put("discoveryLatencyMs", elapsedMs);
        return report;
    }

    private static final class LensRecord {
        String cameraId;
        String parentLogicalId;
        boolean directlyOpenable;
        boolean isLogicalMultiCamera;
        String facing = "back";
        float focalMm = 4.7f;
        float aperture = 1.88f;
        float sensorWidthMm = 6.4f;
        float sensorHeightMm = 4.8f;
        float equiv35mm = 24.0f;
        float horizFovDeg = 73.7f;
        float minZoomRatio = 1.0f;
        float maxZoomRatio = 10.0f;
        double maxMegapixels = 12.0;
        double standardMegapixels = 12.0;
        int maxPhotoWidth = 4000;
        int maxPhotoHeight = 3000;
        boolean hasFlash = false;
        boolean supports1080p30 = true;
        boolean supports1080p60 = false;
        boolean supports4k30 = false;
        boolean supports4k60 = false;
        JSArray physicalSubIdsJson = new JSArray();
    }

    private static LensRecord parseCharacteristics(
            String camId,
            CameraCharacteristics chars,
            boolean directlyOpenable,
            String parentLogicalId
    ) {
        LensRecord r = new LensRecord();
        r.cameraId = camId;
        r.directlyOpenable = directlyOpenable;
        r.parentLogicalId = parentLogicalId;

        Integer lensFacing = chars.get(CameraCharacteristics.LENS_FACING);
        if (lensFacing != null) {
            if (lensFacing == CameraCharacteristics.LENS_FACING_FRONT) {
                r.facing = "front";
            } else if (lensFacing == CameraCharacteristics.LENS_FACING_EXTERNAL) {
                r.facing = "external";
            }
        }

        int[] caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
        if (caps != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            for (int c : caps) {
                if (c == CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA) {
                    r.isLogicalMultiCamera = true;
                    break;
                }
            }
            Set<String> subIds = chars.getPhysicalCameraIds();
            if (subIds != null) {
                for (String s : subIds) {
                    r.physicalSubIdsJson.put(s);
                }
            }
        }

        float[] focals = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        if (focals != null && focals.length > 0 && focals[0] > 0.1f) {
            r.focalMm = focals[0];
        }

        float[] apertures = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES);
        if (apertures != null && apertures.length > 0) {
            r.aperture = apertures[0];
        }

        SizeF sensorSize = chars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        if (sensorSize != null && sensorSize.getWidth() > 0.5f && sensorSize.getHeight() > 0.5f) {
            r.sensorWidthMm = sensorSize.getWidth();
            r.sensorHeightMm = sensorSize.getHeight();
            double sensorDiag = Math.hypot(r.sensorWidthMm, r.sensorHeightMm);
            // Full-frame 35mm diagonal is 43.2666mm (36mm x 24mm)
            r.equiv35mm = (float) (r.focalMm * 43.2666 / sensorDiag);
            r.horizFovDeg = (float) Math.toDegrees(2.0 * Math.atan(r.sensorWidthMm / (2.0 * r.focalMm)));
        }

        // Inspect zoom ratio range (API 30+) or legacy max digital zoom
        Float maxDigital = chars.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
        if (maxDigital != null && maxDigital > 1.0f) {
            r.maxZoomRatio = maxDigital;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Range<Float> zoomRange = chars.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
            if (zoomRange != null) {
                r.minZoomRatio = zoomRange.getLower();
                r.maxZoomRatio = zoomRange.getUpper();
            }
        }

        Boolean flashAvail = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
        r.hasFlash = Boolean.TRUE.equals(flashAvail);

        // Inspect active sensor pixel array & stream configurations for genuine photo MP & video FPS
        Rect activeArray = chars.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
        if (activeArray != null && activeArray.width() > 0 && activeArray.height() > 0) {
            r.maxPhotoWidth = activeArray.width();
            r.maxPhotoHeight = activeArray.height();
            double mp = (activeArray.width() * (double) activeArray.height()) / 1_000_000.0;
            r.maxMegapixels = Math.round(mp * 10.0) / 10.0;
        }

        boolean aeAllows60 = false;
        Range<Integer>[] fpsRanges = chars.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
        if (fpsRanges != null) {
            for (Range<Integer> rng : fpsRanges) {
                if (rng.getUpper() >= 59) {
                    aeAllows60 = true;
                    break;
                }
            }
        }

        StreamConfigurationMap map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
        if (map != null) {
            Size[] jpegSizes = map.getOutputSizes(ImageFormat.JPEG);
            Size[] highResJpeg = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                    ? map.getHighResolutionOutputSizes(ImageFormat.JPEG)
                    : null;

            long maxPixels = 0;
            long stdPixels = 0;
            if (jpegSizes != null) {
                for (Size sz : jpegSizes) {
                    long px = (long) sz.getWidth() * sz.getHeight();
                    if (px > stdPixels) stdPixels = px;
                    if (px > maxPixels) {
                        maxPixels = px;
                        r.maxPhotoWidth = sz.getWidth();
                        r.maxPhotoHeight = sz.getHeight();
                    }
                }
            }
            if (highResJpeg != null) {
                for (Size sz : highResJpeg) {
                    long px = (long) sz.getWidth() * sz.getHeight();
                    if (px > maxPixels) {
                        maxPixels = px;
                        r.maxPhotoWidth = sz.getWidth();
                        r.maxPhotoHeight = sz.getHeight();
                    }
                }
            }

            if (stdPixels > 0) {
                r.standardMegapixels = Math.round((stdPixels / 1_000_000.0) * 10.0) / 10.0;
            }
            if (maxPixels > 0) {
                double discoveredMaxMp = Math.round((maxPixels / 1_000_000.0) * 10.0) / 10.0;
                if (discoveredMaxMp > r.maxMegapixels) {
                    r.maxMegapixels = discoveredMaxMp;
                }
            }

            // Validate actual video sizes & minimum frame durations
            Size[] videoSizes = map.getOutputSizes(MediaRecorder.class);
            if (videoSizes != null) {
                for (Size vs : videoSizes) {
                    int w = Math.max(vs.getWidth(), vs.getHeight());
                    int h = Math.min(vs.getWidth(), vs.getHeight());
                    long minDurNs = map.getOutputMinFrameDuration(MediaRecorder.class, vs);
                    // 60fps requires minFrameDuration <= ~17.5ms (17_500_000 ns)
                    boolean sizeSupports60 = aeAllows60 && (minDurNs > 0 && minDurNs <= 17_500_000L);
                    boolean sizeSupports30 = (minDurNs == 0 || minDurNs <= 34_500_000L);

                    if (w == 1920 && h == 1080) {
                        if (sizeSupports30) r.supports1080p30 = true;
                        if (sizeSupports60) r.supports1080p60 = true;
                    } else if (w == 3840 && h == 2160) {
                        if (sizeSupports30) r.supports4k30 = true;
                        if (sizeSupports60) r.supports4k60 = true;
                    }
                }
            }
        }

        return r;
    }
}
