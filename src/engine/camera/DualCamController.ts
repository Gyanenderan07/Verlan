import { AudioMeterSnapshot, AudioMixer } from './AudioMixer';
import {
  EnumeratedCameras,
  FlashMode,
  LensManager,
  NOTHING_CMF2_PRO_LENS_STOPS,
  OpticalZoomStop,
} from './LensManager';
import { StorageGalleryManager, StorageQuotaInfo, VerlanMediaItem } from './StorageGalleryManager';
import {
  Lut3DPayload,
  PipNormalizedRect,
  ViewfinderLayoutMode,
  WebGL2LutRenderer,
} from './WebGL2LutRenderer';

export type CaptureMode = 'photo' | 'video' | 'slow-mo' | 'time-lapse';
export type VideoResolutionPreset = '4k30' | '1080p60';
export type GridOverlayMode = 'off' | '3x3' | 'golden' | 'level';
export type SelfTimerSeconds = 0 | 3 | 10;

export interface DualCamEngineState {
  ready: boolean;
  permissionError: string | null;
  concurrentHardwareActive: boolean;
  singleSensorFallback: boolean;
  deviceModelLabel: string;
  captureMode: CaptureMode;
  layoutMode: ViewfinderLayoutMode;
  dualOutputEnabled: boolean;
  resolutionPreset: VideoResolutionPreset;
  activeLensStop: OpticalZoomStop;
  continuousZoom: number;
  flashMode: FlashMode;
  ev: number;
  aeAfLocked: boolean;
  eisEnabled: boolean;
  naturalColorCalibration: boolean;
  lutIntensity: number;
  activePresetName: string;
  swappedFeeds: boolean;
  recording: boolean;
  paused: boolean;
  recordingSeconds: number;
  countdownRemaining: number;
  horizonTiltDeg: number;
}

function negotiateHighBitrateMimeType(): { mimeType: string; bitrate4k: number; bitrate1080: number } {
  const candidates = [
    'video/mp4;codecs=hvc1.1.6.L150.B0,mp4a.40.2',
    'video/mp4;codecs=avc1.640034,mp4a.40.2',
    'video/mp4;codecs=avc1.64002A,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=h264,opus',
    'video/webm',
  ];

  if (typeof MediaRecorder !== 'undefined') {
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return {
          mimeType: mime,
          bitrate4k: 32_000_000, // 32 Mbps studio 4K clarity
          bitrate1080: 24_000_000, // 24 Mbps 1080p60 clarity
        };
      }
    }
  }

  return {
    mimeType: 'video/webm',
    bitrate4k: 30_000_000,
    bitrate1080: 24_000_000,
  };
}

function canvasToHighClarityBlob(
  canvas: HTMLCanvasElement,
  mimeType = 'image/jpeg',
  quality = 0.99
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas frame capture failed'));
      },
      mimeType,
      quality
    );
  });
}

export class DualCamController {
  public readonly lensManager = new LensManager();
  public readonly renderer = new WebGL2LutRenderer();
  public readonly audioMixer = new AudioMixer();
  public readonly storageManager = new StorageGalleryManager();

  private primaryVideo: HTMLVideoElement | null = null;
  private secondaryVideo: HTMLVideoElement | null = null;
  private canvas9x16: HTMLCanvasElement | null = null;
  private canvas16x9: HTMLCanvasElement | null = null;

  private primaryStream: MediaStream | null = null;
  private secondaryStream: MediaStream | null = null;
  private rawAudioStream: MediaStream | null = null;

  private recorder9x16: MediaRecorder | null = null;
  private recorder16x9: MediaRecorder | null = null;
  private chunks9x16: Blob[] = [];
  private chunks16x9: Blob[] = [];
  private recordStartMs = 0;
  private pausedAccumMs = 0;
  private pauseStartedMs = 0;
  private recordTickTimer: number | null = null;
  private timelapseFrameTimer: number | null = null;

  private rafId: number | null = null;
  private shaderZoom = 1.0;
  private pipRect: PipNormalizedRect = { x: 0.65, y: 0.14, w: 0.3, h: 0.25 };
  private eisRollRad = 0;
  private orientationListener: ((e: DeviceOrientationEvent) => void) | null = null;

  private state: DualCamEngineState = {
    ready: false,
    permissionError: null,
    concurrentHardwareActive: false,
    singleSensorFallback: false,
    deviceModelLabel: 'Nothing CMF Phone 2 Pro',
    captureMode: 'photo',
    layoutMode: 'pip',
    dualOutputEnabled: true,
    resolutionPreset: '4k30',
    activeLensStop: 1,
    continuousZoom: 1,
    flashMode: 'off',
    ev: 0,
    aeAfLocked: false,
    eisEnabled: true,
    naturalColorCalibration: true,
    lutIntensity: 0.88,
    activePresetName: 'Nothing Classic',
    swappedFeeds: false,
    recording: false,
    paused: false,
    recordingSeconds: 0,
    countdownRemaining: 0,
    horizonTiltDeg: 0,
  };

  private onStateChange?: (snapshot: DualCamEngineState) => void;
  private onMediaSaved?: (item: VerlanMediaItem) => void;
  private onShutterFlash?: () => void;

  public bindCallbacks(callbacks: {
    onStateChange: (snapshot: DualCamEngineState) => void;
    onMediaSaved: (item: VerlanMediaItem) => void;
    onShutterFlash: () => void;
  }): void {
    this.onStateChange = callbacks.onStateChange;
    this.onMediaSaved = callbacks.onMediaSaved;
    this.onShutterFlash = callbacks.onShutterFlash;
    this.emitState();
  }

  private emitState(): void {
    this.onStateChange?.({ ...this.state });
  }

  public getState(): DualCamEngineState {
    return { ...this.state };
  }

  public async mount(
    canvas9x16: HTMLCanvasElement,
    canvas16x9: HTMLCanvasElement,
    initialLut: Lut3DPayload
  ): Promise<EnumeratedCameras> {
    this.canvas9x16 = canvas9x16;
    this.canvas16x9 = canvas16x9;

    this.primaryVideo = this.createHiddenVideoElement();
    this.secondaryVideo = this.createHiddenVideoElement();

    this.renderer.initializeTargets(canvas9x16, canvas16x9);
    this.applyCanvasResolutionForPreset(this.state.resolutionPreset);
    this.renderer.setLut(initialLut);

    this.attachGyroscopeStabilizer();
    const cameras = await this.startCameraPipelines(this.state.activeLensStop);
    this.startRenderLoop();
    return cameras;
  }

  private createHiddenVideoElement(): HTMLVideoElement {
    const v = document.createElement('video');
    v.autoplay = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', 'true');
    v.setAttribute('webkit-playsinline', 'true');
    return v;
  }

  private applyCanvasResolutionForPreset(preset: VideoResolutionPreset): void {
    // Use high-clarity 1440x2560 / 1080x1920 GPU render buffers tuned for 60fps mobile WebGL2 throughput
    if (preset === '4k30') {
      this.renderer.setTargetResolutions(1440, 2560);
    } else {
      this.renderer.setTargetResolutions(1080, 1920);
    }
  }

  public async startCameraPipelines(targetStop: OpticalZoomStop): Promise<EnumeratedCameras> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.state.permissionError =
        'Camera hardware API unavailable. Ensure HTTPS or Capacitor Android APK permissions.';
      this.state.ready = false;
      this.emitState();
      return this.lensManager.getEnumerated();
    }

    this.stopMediaStreamsOnly();

    const targetWidth = this.state.resolutionPreset === '4k30' ? 3840 : 1920;
    const targetHeight = this.state.resolutionPreset === '4k30' ? 2160 : 1080;
    const targetFps =
      this.state.captureMode === 'slow-mo' || this.state.resolutionPreset === '1080p60' ? 60 : 30;

    try {
      // 1. Discover physical lenses first (after requesting initial stream if device labels were blank)
      let enumerated = await this.lensManager.discoverLenses();
      const chosenOption =
        enumerated.lensOptions.find((l) => l.stop === targetStop) || NOTHING_CMF2_PRO_LENS_STOPS[1];

      const primaryVideoConstraints: MediaTrackConstraints = chosenOption.deviceId
        ? {
            deviceId: { ideal: chosenOption.deviceId },
            width: { ideal: targetWidth },
            height: { ideal: targetHeight },
            frameRate: { ideal: targetFps },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: targetWidth },
            height: { ideal: targetHeight },
            frameRate: { ideal: targetFps },
          };

      this.primaryStream = await navigator.mediaDevices.getUserMedia({
        video: primaryVideoConstraints,
        audio: false,
      });

      // Re-enumerate once permission is granted so full Camera2 labels & ultra-wide/tele IDs resolve
      enumerated = await this.lensManager.discoverLenses();
      this.state.deviceModelLabel = enumerated.hardwareProfile.deviceModel;

      // Acquire dedicated studio microphone stream for Web Audio DSP chain
      try {
        this.rawAudioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: { ideal: 2 },
            sampleRate: { ideal: 48000 },
          },
          video: false,
        });
        this.audioMixer.attachStream(this.rawAudioStream);
      } catch {
        // Camera works cleanly even if microphone permission is denied in photo-only session
      }

      if (this.primaryVideo) {
        this.primaryVideo.srcObject = this.primaryStream;
        await this.primaryVideo.play().catch(() => undefined);
      }

      // 2. Attempt True Hardware Concurrent Front Camera Stream (CameraX / Concurrent ISP)
      let concurrentSuccess = false;
      try {
        const frontConstraint: MediaTrackConstraints = enumerated.frontId
          ? {
              deviceId: { exact: enumerated.frontId },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
            }
          : {
              facingMode: { exact: 'user' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
            };

        const secStream = await navigator.mediaDevices.getUserMedia({
          video: frontConstraint,
          audio: false,
        });

        // Verify primary stream was not evicted by single-ISP hardware arbiter
        const primaryTrack = this.primaryStream.getVideoTracks()[0];
        if (primaryTrack && primaryTrack.readyState === 'live') {
          this.secondaryStream = secStream;
          if (this.secondaryVideo) {
            this.secondaryVideo.srcObject = secStream;
            await this.secondaryVideo.play().catch(() => undefined);
          }
          concurrentSuccess = true;
        } else {
          secStream.getTracks().forEach((t) => t.stop());
          // Re-acquire primary stream cleanly
          this.primaryStream = await navigator.mediaDevices.getUserMedia({
            video: primaryVideoConstraints,
            audio: false,
          });
          if (this.primaryVideo) {
            this.primaryVideo.srcObject = this.primaryStream;
            await this.primaryVideo.play().catch(() => undefined);
          }
        }
      } catch {
        concurrentSuccess = false;
      }

      this.state.concurrentHardwareActive = concurrentSuccess;
      this.state.singleSensorFallback = !concurrentSuccess;
      this.state.permissionError = null;
      this.state.ready = true;

      // Apply optical/hybrid zoom for target lens stop
      const primaryTrack = this.primaryStream?.getVideoTracks()[0] ?? null;
      this.shaderZoom = await this.lensManager.applyZoomToTrack(
        primaryTrack,
        this.state.continuousZoom,
        targetStop
      );

      if (this.state.flashMode === 'torch') {
        await this.lensManager.applyTorch(primaryTrack, true);
      }

      this.emitState();
      return enumerated;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Camera permission denied. Enable Camera & Mic permissions in Settings.';
      this.state.permissionError = msg;
      this.state.ready = false;
      this.emitState();
      return this.lensManager.getEnumerated();
    }
  }

  private startRenderLoop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);

    const tick = () => {
      const renderBoth = this.state.recording && this.state.dualOutputEnabled;
      this.renderer.renderFrame(
        this.primaryVideo,
        this.secondaryVideo,
        {
          layoutMode: this.state.layoutMode,
          swapped: this.state.swappedFeeds,
          singleSensorFallback: this.state.singleSensorFallback,
          mainMirrored: false,
          secMirrored: !this.state.singleSensorFallback,
          shaderZoom: this.shaderZoom,
          ev: this.state.ev,
          lutIntensity: this.state.lutIntensity,
          naturalColorCalibration: this.state.naturalColorCalibration,
          eisEnabled: this.state.eisEnabled,
          eisRollRadians: this.eisRollRad,
          sharpenAmount: 0.24,
          pipRect: this.pipRect,
        },
        renderBoth
      );
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private attachGyroscopeStabilizer(): void {
    if (typeof window === 'undefined') return;
    this.orientationListener = (e: DeviceOrientationEvent) => {
      if (typeof e.gamma === 'number') {
        const clampedDeg = Math.max(-45, Math.min(45, e.gamma));
        // Smooth low-pass filter for Spirit Level & sub-degree EIS horizon damping
        const prev = this.state.horizonTiltDeg;
        const smoothed = prev * 0.82 + clampedDeg * 0.18;
        this.state.horizonTiltDeg = Math.round(smoothed * 10) / 10;
        // Counter-rotate subtle hand micro-tilt up to ±3.2 degrees when EIS is enabled
        const dampDeg = Math.max(-3.2, Math.min(3.2, -smoothed * 0.45));
        this.eisRollRad = (dampDeg * Math.PI) / 180;
      }
    };
    window.addEventListener('deviceorientation', this.orientationListener, true);
  }

  public setPipNormalizedRect(rect: PipNormalizedRect): void {
    this.pipRect = rect;
  }

  public setLayoutMode(mode: ViewfinderLayoutMode): void {
    this.state.layoutMode = mode;
    this.emitState();
  }

  public toggleSwapFeeds(): void {
    this.state.swappedFeeds = !this.state.swappedFeeds;
    this.emitState();
  }

  public setDualOutputEnabled(enabled: boolean): void {
    this.state.dualOutputEnabled = enabled;
    this.emitState();
  }

  public setCaptureMode(mode: CaptureMode): void {
    if (this.state.recording) return;
    this.state.captureMode = mode;
    this.emitState();
  }

  public async setResolutionPreset(preset: VideoResolutionPreset): Promise<void> {
    if (this.state.recording) return;
    this.state.resolutionPreset = preset;
    this.applyCanvasResolutionForPreset(preset);
    this.emitState();
    await this.startCameraPipelines(this.state.activeLensStop);
  }

  public async selectLensStop(stop: OpticalZoomStop): Promise<void> {
    const prevOption = this.lensManager
      .getEnumerated()
      .lensOptions.find((l) => l.stop === this.state.activeLensStop);
    const nextOption = this.lensManager
      .getEnumerated()
      .lensOptions.find((l) => l.stop === stop);

    this.state.activeLensStop = stop;
    this.state.continuousZoom = stop;
    this.emitState();

    if (
      !this.state.recording &&
      nextOption?.deviceId &&
      prevOption?.deviceId &&
      nextOption.deviceId !== prevOption.deviceId
    ) {
      await this.startCameraPipelines(stop);
      return;
    }

    const track = this.primaryStream?.getVideoTracks()[0] ?? null;
    this.shaderZoom = await this.lensManager.applyZoomToTrack(track, stop, stop);
  }

  public async setContinuousZoom(zoom: number): Promise<void> {
    const clamped = Math.max(0.5, Math.min(10, Math.round(zoom * 100) / 100));
    this.state.continuousZoom = clamped;

    // Snap badge highlight to nearest optical tier
    const tier: OpticalZoomStop =
      clamped < 0.85 ? 0.5 : clamped < 1.85 ? 1 : clamped < 4.2 ? 2 : clamped < 8.5 ? 5 : 10;
    this.state.activeLensStop = tier;

    const track = this.primaryStream?.getVideoTracks()[0] ?? null;
    this.shaderZoom = await this.lensManager.applyZoomToTrack(track, clamped, tier);
    this.emitState();
  }

  public async cycleFlashMode(): Promise<FlashMode> {
    const order: FlashMode[] = ['off', 'auto', 'on', 'torch'];
    const idx = (order.indexOf(this.state.flashMode) + 1) % order.length;
    const next = order[idx];
    this.state.flashMode = next;
    const track = this.primaryStream?.getVideoTracks()[0] ?? null;
    await this.lensManager.applyTorch(track, next === 'torch');
    this.emitState();
    return next;
  }

  public async setExposureEv(ev: number): Promise<void> {
    this.state.ev = Math.max(-2.5, Math.min(2.5, Math.round(ev * 20) / 20));
    const track = this.primaryStream?.getVideoTracks()[0] ?? null;
    await this.lensManager.applyFocusAndExposure(track, 0.5, 0.5, this.state.aeAfLocked, this.state.ev);
    this.emitState();
  }

  public async tapToFocus(normX: number, normY: number, lockAeAf: boolean): Promise<void> {
    this.state.aeAfLocked = lockAeAf;
    const track = this.primaryStream?.getVideoTracks()[0] ?? null;
    await this.lensManager.applyFocusAndExposure(track, normX, normY, lockAeAf, this.state.ev);
    this.emitState();
  }

  public setEisEnabled(enabled: boolean): void {
    this.state.eisEnabled = enabled;
    this.emitState();
  }

  public setNaturalColorCalibration(enabled: boolean): void {
    this.state.naturalColorCalibration = enabled;
    this.emitState();
  }

  public applyLutPreset(title: string, lut: Lut3DPayload, intensity?: number): void {
    this.state.activePresetName = title;
    if (typeof intensity === 'number') {
      this.state.lutIntensity = Math.max(0, Math.min(1, intensity));
    }
    this.renderer.setLut(lut);
    this.emitState();
  }

  public setLutIntensity(intensity: number): void {
    this.state.lutIntensity = Math.max(0, Math.min(1, intensity));
    this.emitState();
  }

  public readAudioMeter(): AudioMeterSnapshot {
    return this.audioMixer.readMeter();
  }

  public async queryStorageQuota(): Promise<StorageQuotaInfo> {
    const mbps = this.state.resolutionPreset === '4k30' ? 32 : 24;
    return this.storageManager.getStorageQuota(mbps, this.state.dualOutputEnabled);
  }

  /**
   * Triggers Shutter with optional 3s/10s Self-Timer:
   * - Photo Mode: Captures BOTH full-clarity 9:16 Portrait and 16:9 Landscape JPEG (99% quality) in one take.
   * - Video / Slow-Mo / Time-Lapse: Starts or stops synchronized Dual-Aspect hardware MediaRecorders.
   */
  public async triggerShutter(timerSeconds: SelfTimerSeconds = 0): Promise<void> {
    if (this.state.countdownRemaining > 0) return;

    if (this.state.recording) {
      await this.stopVideoRecording();
      return;
    }

    if (timerSeconds > 0) {
      for (let rem = timerSeconds; rem > 0; rem--) {
        this.state.countdownRemaining = rem;
        this.emitState();
        await new Promise((r) => setTimeout(r, 1000));
      }
      this.state.countdownRemaining = 0;
      this.emitState();
    }

    if (this.state.captureMode === 'photo') {
      await this.captureDualAspectPhoto();
    } else {
      this.startDualAspectVideoRecording();
    }
  }

  private async captureDualAspectPhoto(): Promise<void> {
    if (!this.canvas9x16 || !this.canvas16x9) return;
    const track = this.primaryStream?.getVideoTracks()[0] ?? null;

    const shouldPulseFlash = this.state.flashMode === 'on' || this.state.flashMode === 'auto';
    if (shouldPulseFlash) {
      await this.lensManager.applyTorch(track, true);
      await new Promise((r) => setTimeout(r, 95));
    }

    // Force fresh simultaneous GPU render on BOTH 9:16 and 16:9 targets before readback
    this.renderer.renderFrame(
      this.primaryVideo,
      this.secondaryVideo,
      {
        layoutMode: this.state.layoutMode,
        swapped: this.state.swappedFeeds,
        singleSensorFallback: this.state.singleSensorFallback,
        mainMirrored: false,
        secMirrored: !this.state.singleSensorFallback,
        shaderZoom: this.shaderZoom,
        ev: this.state.ev,
        lutIntensity: this.state.lutIntensity,
        naturalColorCalibration: this.state.naturalColorCalibration,
        eisEnabled: this.state.eisEnabled,
        eisRollRadians: this.eisRollRad,
        sharpenAmount: 0.28,
        pipRect: this.pipRect,
      },
      true
    );

    this.onShutterFlash?.();

    const [blob9x16, blob16x9] = await Promise.all([
      canvasToHighClarityBlob(this.canvas9x16, 'image/jpeg', 0.99),
      this.state.dualOutputEnabled
        ? canvasToHighClarityBlob(this.canvas16x9, 'image/jpeg', 0.99)
        : Promise.resolve(undefined),
    ]);

    if (shouldPulseFlash && this.state.flashMode !== 'torch') {
      await this.lensManager.applyTorch(track, false);
    }

    const saved = await this.storageManager.saveCapture({
      type: 'photo',
      captureMode: 'photo',
      createdAt: Date.now(),
      presetName: this.state.activePresetName,
      lensLabel: `${this.state.activeLensStop}x Optical`,
      resolutionLabel:
        this.state.resolutionPreset === '4k30' ? 'UHD Full Clarity' : 'FHD+ Full Clarity',
      dualOutput: this.state.dualOutputEnabled,
      mimeType: 'image/jpeg',
      blob9x16,
      blob16x9,
    });

    this.onMediaSaved?.(saved);
  }

  private startDualAspectVideoRecording(): void {
    if (!this.canvas9x16 || !this.canvas16x9 || typeof MediaRecorder === 'undefined') return;

    const { mimeType, bitrate4k, bitrate1080 } = negotiateHighBitrateMimeType();
    const videoBitsPerSecond =
      this.state.resolutionPreset === '4k30' ? bitrate4k : bitrate1080;

    const isTimelapse = this.state.captureMode === 'time-lapse';
    const targetFps =
      isTimelapse
        ? 0
        : this.state.captureMode === 'slow-mo' || this.state.resolutionPreset === '1080p60'
        ? 60
        : 30;

    const stream9x16 = this.canvas9x16.captureStream(targetFps);
    const stream16x9 = this.state.dualOutputEnabled
      ? this.canvas16x9.captureStream(targetFps)
      : null;

    // Mux Web Audio DSP output track into both encoders (except silent Time-Lapse)
    const processedAudio = !isTimelapse ? this.audioMixer.getProcessedStream() : null;
    if (processedAudio) {
      const audioTrack = processedAudio.getAudioTracks()[0];
      if (audioTrack) {
        stream9x16.addTrack(audioTrack.clone());
        stream16x9?.addTrack(audioTrack.clone());
      }
    }

    this.chunks9x16 = [];
    this.chunks16x9 = [];

    this.recorder9x16 = new MediaRecorder(stream9x16, {
      mimeType,
      videoBitsPerSecond,
      audioBitsPerSecond: 192_000,
    });
    this.recorder9x16.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks9x16.push(e.data);
    };

    if (stream16x9) {
      this.recorder16x9 = new MediaRecorder(stream16x9, {
        mimeType,
        videoBitsPerSecond,
        audioBitsPerSecond: 192_000,
      });
      this.recorder16x9.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks16x9.push(e.data);
      };
    } else {
      this.recorder16x9 = null;
    }

    this.recorder9x16.start(500);
    this.recorder16x9?.start(500);

    if (isTimelapse) {
      const track9 = stream9x16.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
      const track16 = stream16x9?.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
      this.timelapseFrameTimer = window.setInterval(() => {
        if (!this.state.paused) {
          track9?.requestFrame?.();
          track16?.requestFrame?.();
        }
      }, 250);
    }

    this.recordStartMs = Date.now();
    this.pausedAccumMs = 0;
    this.state.recording = true;
    this.state.paused = false;
    this.state.recordingSeconds = 0;
    this.emitState();

    this.recordTickTimer = window.setInterval(() => {
      if (!this.state.paused && this.state.recording) {
        const elapsed = Date.now() - this.recordStartMs - this.pausedAccumMs;
        this.state.recordingSeconds = Math.max(0, Math.floor(elapsed / 1000));
        this.emitState();
      }
    }, 350);
  }

  public togglePauseRecording(): void {
    if (!this.state.recording || !this.recorder9x16) return;
    if (!this.state.paused) {
      if (this.recorder9x16.state === 'recording') this.recorder9x16.pause();
      if (this.recorder16x9?.state === 'recording') this.recorder16x9.pause();
      this.pauseStartedMs = Date.now();
      this.state.paused = true;
    } else {
      if (this.recorder9x16.state === 'paused') this.recorder9x16.resume();
      if (this.recorder16x9?.state === 'paused') this.recorder16x9.resume();
      this.pausedAccumMs += Date.now() - this.pauseStartedMs;
      this.state.paused = false;
    }
    this.emitState();
  }

  public async stopVideoRecording(): Promise<void> {
    if (!this.state.recording || !this.recorder9x16) return;

    if (this.recordTickTimer !== null) {
      clearInterval(this.recordTickTimer);
      this.recordTickTimer = null;
    }
    if (this.timelapseFrameTimer !== null) {
      clearInterval(this.timelapseFrameTimer);
      this.timelapseFrameTimer = null;
    }

    const durationSec = Math.max(1, this.state.recordingSeconds);
    const rec9 = this.recorder9x16;
    const rec16 = this.recorder16x9;
    const mimeType = rec9.mimeType || 'video/mp4';

    const stopRec = (rec: MediaRecorder | null, chunks: Blob[]): Promise<Blob | undefined> => {
      if (!rec || rec.state === 'inactive') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        rec.onstop = () => {
          rec.stream.getTracks().forEach((t) => t.stop());
          resolve(new Blob(chunks, { type: mimeType }));
        };
        rec.stop();
      });
    };

    const [blob9x16, blob16x9] = await Promise.all([
      stopRec(rec9, this.chunks9x16),
      stopRec(rec16, this.chunks16x9),
    ]);

    this.recorder9x16 = null;
    this.recorder16x9 = null;
    this.state.recording = false;
    this.state.paused = false;
    this.state.recordingSeconds = 0;
    this.emitState();

    if (blob9x16 && blob9x16.size > 0) {
      const saved = await this.storageManager.saveCapture({
        type: 'video',
        captureMode: this.state.captureMode,
        createdAt: Date.now(),
        presetName: this.state.activePresetName,
        lensLabel: `${this.state.activeLensStop}x Optical`,
        resolutionLabel:
          this.state.resolutionPreset === '4k30' ? '4K 30fps · 32 Mbps' : '1080p 60fps · 24 Mbps',
        durationSec,
        dualOutput: Boolean(this.state.dualOutputEnabled && blob16x9 && blob16x9.size > 0),
        mimeType,
        blob9x16,
        blob16x9: blob16x9 && blob16x9.size > 0 ? blob16x9 : undefined,
      });
      this.onMediaSaved?.(saved);
    }
  }

  /**
   * Samples a lightweight RGBA frame from the live primary camera video for QR Preset Scanning.
   */
  public grabQrScanFrame(scratchCanvas: HTMLCanvasElement): ImageData | null {
    const vid = this.primaryVideo;
    if (!vid || vid.readyState < 2 || vid.videoWidth === 0) return null;
    const targetW = 480;
    const targetH = Math.round((vid.videoHeight / vid.videoWidth) * targetW) || 640;
    if (scratchCanvas.width !== targetW || scratchCanvas.height !== targetH) {
      scratchCanvas.width = targetW;
      scratchCanvas.height = targetH;
    }
    const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(vid, 0, 0, targetW, targetH);
    return ctx.getImageData(0, 0, targetW, targetH);
  }

  private stopMediaStreamsOnly(): void {
    this.primaryStream?.getTracks().forEach((t) => t.stop());
    this.secondaryStream?.getTracks().forEach((t) => t.stop());
    this.rawAudioStream?.getTracks().forEach((t) => t.stop());
    this.primaryStream = null;
    this.secondaryStream = null;
    this.rawAudioStream = null;
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.recordTickTimer !== null) clearInterval(this.recordTickTimer);
    if (this.timelapseFrameTimer !== null) clearInterval(this.timelapseFrameTimer);
    if (this.orientationListener && typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this.orientationListener, true);
    }
    this.stopMediaStreamsOnly();
    this.audioMixer.dispose();
    this.renderer.dispose();
  }
}
