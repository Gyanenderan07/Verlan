# VERLAN — Hardware-Aware Dual-Aspect Android Camera & Liquid Glass Studio

**VERLAN** (`com.verlan.camera`) is an open-source, hardware-aware dual-aspect universal Android camera application built with **React 18 + TypeScript + Vite + WebGL2 + Glisse (`glisse` v1.0.2) + Capacitor 6 + Android Camera2 / CameraX**.

---

## Architecture Overview

```text
React + TypeScript + Glisse Liquid Glass UI
                   |
   Capacitor Native Bridge (VerlanConcurrentCamera)
                   |
CameraCapabilityService / VideoEncoderCapabilityService / HdrCapabilityService (Android Camera2 + MediaCodecList)
                   |
PhysicalLensResolver (FOV-based Lens Classification + Hysteresis Optical Switching)
                   |
WebGL2 Dual-Target GPU Pipeline (texSubImage2D + 3D .CUBE LUT + Software HDR Look)
                   |
Synchronized Dual-Aspect MediaRecorder / Adaptive Multi-Frame HDR Photo Post-Processor
                   |
Android MediaStore Scoped Storage (DCIM/VERLAN) + In-App IndexedDB Studio Gallery
```

### Core Capabilities

1. **Universal Android Camera2 Hardware Discovery (`CameraCapabilityService.java` & `PhysicalLensResolver.ts`)**
   - Dynamically inspects `CameraManager`, `CameraCharacteristics` (`LENS_INFO_AVAILABLE_FOCAL_LENGTHS`, `SENSOR_INFO_PHYSICAL_SIZE`, `SENSOR_INFO_ACTIVE_ARRAY_SIZE`, `SCALER_STREAM_CONFIGURATION_MAP`, `CONTROL_ZOOM_RATIO_RANGE`, `CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES`, `REQUEST_AVAILABLE_DYNAMIC_RANGE_PROFILES`, `getPhysicalCameraIds()`), and `MediaCodecList` hardware encoders.
   - Calculates true horizontal FOV and 35mm-equivalent focal length from physical sensor geometry (e.g., identifying an accessible `15mm` ultra-wide as **`0.6x`** rather than hardcoding `0.5x`, and hiding inaccessible OEM-restricted physical sub-cameras).
   - Implements optical lens switching with `±0.05x` downward hysteresis (`1.1x–1.9x` remains on the `1.0x` main wide sensor rather than jumping prematurely to a `2.0x` telephoto) and locks discrete stream switching during active video recordings.

2. **Nothing Camera-Inspired Photo & Video Zoom Rulers + Front `1.2x` Framing (`ZoomRuler.tsx`)**
   - Separate dynamically calibrated zoom scales and saved states for **Rear Photo** (e.g. `0.6x..20x` on Nothing CMF Phone 2 Pro), **Rear Video** (`0.6x..8x` calibrated by active resolution & FPS), and **Front Selfie** (`1.2x` default portrait framing toggleable with `1.0x` wide).
   - Verified equivalent focal lengths (`15mm`, `24mm`, `50mm`) shown only when verified by device characteristics.

3. **Hardware-First HDR & Adaptive Computational Photography (`HdrCapabilityService.java` & `HdrServices.ts`)**
   - Strictly separates Display HDR support from Camera 10-bit `HLG10`/`HDR10` + 10-bit HEVC encoder support and Android 14+ Ultra HDR `JPEG_R`.
   - Clearly distinguishes `Hardware HDR`, `Adaptive HDR Photo` (asynchronous off-UI-thread multi-frame exposure fusion with motion/ghosting rejection and automatic SDR fallback), `Software HDR Look` (`enableSoftwareVideoHdrLook` GPU shader without fake HDR container metadata), and isolated zero-overhead `SDR`.

4. **Simultaneous Dual-Aspect Capture & Calibrated Real-Time `glisse` Liquid Glass UI**
   - Captures independent Portrait (`9:16`, `3:4`, `1:1`) and Landscape (`16:9`, `4:3`, `1:1`) outputs simultaneously across `Unified`, freely draggable + pinch-zoomable `PiP`, and `50/50 Split` viewfinder modes.
   - Fixed pre-calibrated `glisse` v1.0.2 real-time Liquid Glass optical configuration (`Depth: 0.55`, `Bend: 1.70`, `Dispersion: 1.40`, `Zoom: 1.29`, `Frost: 0.0`, `Rim Shine: 0.8`) sampling the live WebGL2 camera canvas (`data-glisse-backdrop`), with automatic lightweight refraction fallback under severe thermal throttling.
   - Applies **65% foreground window brightness** (`WindowManager.LayoutParams.screenBrightness = 0.65f`) in `MainActivity.java`, restoring prior window brightness on pause without modifying global system settings.

---

## Local Development, Testing & APK Generation

```bash
# 1. Install dependencies
npm install

# 2. Run automated hardware capability, optical switching, zoom ruler & HDR unit tests
npm test

# 3. Typecheck & build production bundle
npm run build

# 4. Synchronize Capacitor Android native project
npx cap sync android

# 5. Compile universal debug APK locally (requires JDK 17 + Android SDK 34)
cd android && ./gradlew assembleDebug
```

### Installing `VERLAN-universal.apk` on Nothing CMF Phone 2 Pro / Android Devices

1. Push to `main` (or trigger **Build VERLAN Android APK** manually in GitHub Actions) and download the **`VERLAN-universal-apk`** artifact containing `VERLAN-universal.apk` (or push a version tag such as `v1.1.0` to attach `VERLAN-universal.apk` to GitHub Releases).
2. Transfer `VERLAN-universal.apk` to your Android phone (or run `adb install -r VERLAN-universal.apk`).
3. Launch **VERLAN**, grant Camera & Microphone permissions, and open **Settings → Hardware Diagnostics** to inspect the live Camera2 physical lens graph, verified focal lengths, active HDR pipeline mode, and frame-rate telemetry on your physical hardware.
