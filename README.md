# VERLAN — Spatial DualCam & WebGL2 3D LUT Camera

**VERLAN** is a zero-lag universal mobile camera application built with **React 18 + TypeScript + WebGL2 + Glisse (`glisse`) + Capacitor 6 (Android Camera2/CameraX)**, optimized for **Nothing CMF Phone 2 Pro** and universal across Android and iOS devices.

---

## Core Systems

### 1. iOS 27 Liquid Glass UI (`glisse` + Real-Time SVG Snell Refraction)
- Powered by **`glisse`** (`<Glass>`, `<Slider>`) combined with a custom real-time Snell's-law bevel displacement normal map (`<feDisplacementMap>`) and 3-channel RGB chromatic prism dispersion shader.
- **Live 6-Parameter Liquid Glass Tuner** (`Size`, `Depth`, `Bend`, `Dispersion`, `Zoom`, `Frost`) accessible straight from the top toolbar (`Sparkles` icon) or `Pro Controls`.

### 2. DualCam Simultaneous Capture & Dual-Aspect Engine (`9:16` + `16:9`)
- **Native Android Camera2/CameraX Bridge (`VerlanConcurrentCameraPlugin`):** Detects `FEATURE_CAMERA_CONCURRENT`, concurrent ISP camera pairs, and physical focal lengths (`0.5x` 13mm Ultra-Wide, `1x` 24mm Samsung GN9 Main, `2x` 50mm Optical Telephoto, `5x`/`10x` Hybrid Zoom), with automatic seamless fallback to Single-Sensor Dual-Pipeline rendering.
- **Simultaneous Dual-Aspect Output:** Single shutter press captures and encodes **both a full-clarity `9:16` Portrait file and a full-clarity `16:9` Cinema file simultaneously**, saving directly to `DCIM/VERLAN/` and the in-app side-by-side **VERLAN Studio Gallery**.
- **4 Interactive Viewfinder Layouts:** `PiP Window` (spring-physics drag, auto-docking vertical side toolbar, tap-to-swap), `Split View` (50/50 + floating swap pill), `Dual Frame` (`9:16 + 16:9` glowing framing guide), and `Cinema 16:9`.

### 3. Nothing Camera Presets & QR Code 3D LUT Studio
- **60fps WebGL2 `#version 300 es` `sampler3D` Pipeline:** Hardware trilinear 3D `.CUBE` LUT color grading (`17x17x17` & `33x33x33`), CMF anti-green natural color calibration, and gyroscope EIS horizon stabilization.
- **5 Preloaded Signature Presets:** *Nothing Classic*, *Fuji Classic Chrome*, *Mono Dot*, *Warm Cine*, and *Teal & Orange Pro*.
- **QR Preset Ecosystem:** Scan Nothing/VERLAN QR presets directly through the live viewfinder, import/export `.CUBE` LUT files, and generate shareable **Nothing Dot-Matrix + Liquid Glass QR Preset Cards**.

---

## Local Development & Android APK Compilation

```bash
# 1. Install dependencies
npm install

# 2. Start local Vite development server
npm run dev

# 3. Typecheck & build production bundle
npm run build

# 4. Sync Capacitor Android & open in Android Studio
npx cap sync android
npx cap open android
```

### Automated GitHub Actions APK Build
Pushing to `main` / `master` or tagging `v*` triggers `.github/workflows/build-apk.yml`, compiling a signed **`VERLAN-universal.apk`** with JDK 17 + Android SDK 34 and publishing it directly to **GitHub Releases**.
