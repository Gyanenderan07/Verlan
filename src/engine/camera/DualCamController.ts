import {
  CameraPerformanceMonitor,
  HardwareDiagnosticsReport,
} from './CameraPerformanceMonitor';
import {
  HdrCapabilityService,
  HdrPostProcessor,
  HdrRuntimeStatus,
  HdrVideoEffect,
} from './HdrServices';
import {
  DEFAULT_DETECTED_CAPABILITIES,
  DetectedCameraCapabilities,
  FlashMode,
  LensManager,
} from './LensManager';
import type { VerifiedLensStop } from './PhysicalLensResolver';
import { StorageGalleryManager, VerlanMediaItem } from './StorageGalleryManager';
import {
  CameraAspectRatio,
  DualViewMode,
  Lut3DPayload,
  WebGL2LutRenderer,
} from './WebGL2LutRenderer';

export type CaptureMode = 'photo' | 'video';
export type VideoResolutionTier = '1080p' | '4k';
export type VideoFrameRateTier = 30 | 60;
export type PhotoQualityTier = 'standard' | 'high';
export type SelfTimerSeconds = 0 | 3 | 5 | 10;
export type GridOverlayMode = 'off' | '3x3' | 'golden';

export interface DualCamEngineState {
  ready: boolean;
  switchingCamera: boolean;
  permissionError: string | null;
  facing: 'back' | 'front';
  captureMode: CaptureMode;
  dualEnabled: boolean;
  dualViewMode: DualViewMode;
  primaryAspect: CameraAspectRatio;
  secondaryAspect: CameraAspectRatio;
  videoResolution: VideoResolutionTier;
  videoFps: VideoFrameRateTier;
  photoQuality: PhotoQualityTier;
  photoTimer: SelfTimerSeconds;
  countdownRemaining: number;
  hdrEnabled: boolean;
  hdrStatus: HdrRuntimeStatus;
  activeOpticalStop: VerifiedLensStop;
  continuousZoom: number;
  pipZoom: number;
  flashMode: FlashMode;
  ev: number;
  naturalColor: boolean;
  lutIntensity: number;
  activePresetName: string;
  recording: boolean;
  paused: boolean;
  recordingSeconds: number;
  sceneLuminance: number;
  thermalWarning: string | null;
  capabilities: DetectedCameraCapabilities;
}

const SETTINGS_STORAGE_KEY = 'verlan_camera_prefs_v3';

interface PersistedCameraPrefs {
  dualEnabled?: boolean;
  dualViewMode?: DualViewMode;
  primaryAspect?: CameraAspectRatio;
  secondaryAspect?: CameraAspectRatio;
  videoResolution?: VideoResolutionTier;
  videoFps?: VideoFrameRateTier;
  photoTimer?: SelfTimerSeconds;
  hdrEnabled?: boolean;
  naturalColor?: boolean;
  rearPhotoZoom?: number;
  rearVideoZoom?: number;
  frontZoom?: number;
}

function loadSavedPrefs(): PersistedCameraPrefs {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PersistedCameraPrefs) : {};
  } catch {
    return {};
  }
}

function savePrefs(prefs: PersistedCameraPrefs): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore private storage quota errors
  }
}

function describeCameraError(err: unknown): string {
  if (!err) return 'Camera error. Tap Retry.';
  const e = err as { name?: string; message?: string };
  switch (e.name || '') {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Camera permission denied. Allow Camera in Android Settings, then tap Retry.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera hardware detected on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Camera is currently in use by another app. Close other camera apps and tap Retry.';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'Selected camera configuration is unsupported on this device. Tap Retry.';
    case 'SecurityError':
      return 'Secure context required for camera access.';
    default:
      return e.message ? `Camera unavailable: ${e.message}` : 'Unable to initialize camera. Tap Retry.';
  }
}

function selectHardwareMimeType(): { mimeType: string; bitrate4k: number; bitrate1080: number } {
  const list = [
    'video/mp4;codecs=hvc1.1.6.L150.B0,mp4a.40.2',
    'video/mp4;codecs=avc1.640034,mp4a.40.2',
    'video/mp4;codecs=avc1.64002A,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  if (typeof MediaRecorder !== 'undefined') {
    for (const mime of list) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return { mimeType: mime, bitrate4k: 28_000_000, bitrate1080: 18_000_000 };
      }
    }
  }
  return { mimeType: 'video/webm', bitrate4k: 24_000_000, bitrate1080: 16_000_000 };
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.96): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Photo capture failed'))),
      'image/jpeg',
      quality
    );
  });
}

function sampleCanvasImageData(canvas: HTMLCanvasElement): ImageData | null {
  try {
    const tmp = document.createElement('canvas');
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    const ctx = tmp.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(0, 0, tmp.width, tmp.height);
    tmp.width = 1;
    tmp.height = 1;
    return data;
  } catch {
    return null;
  }
}

async function acquireVideoStreamWithFallback(
  candidates: MediaTrackConstraints[]
): Promise<MediaStream> {
  let lastError: unknown = new Error('No camera constraints succeeded');
  for (const constraints of candidates) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
    } catch (err) {
      lastError = err;
      const name = (err as { name?: string })?.name || '';
      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError'
      ) {
        throw err;
      }
    }
  }
  return navigator.mediaDevices.getUserMedia({ video: true, audio: false }).catch((finalErr) => {
    throw lastError || finalErr;
  });
}

export class DualCamController {
  public readonly lensManager = new LensManager();
  public readonly renderer = new WebGL2LutRenderer();
  public readonly storageManager = new StorageGalleryManager();
  public readonly hdrCapabilityService = new HdrCapabilityService();
  public readonly hdrVideoEffect = new HdrVideoEffect();
  public readonly hdrPostProcessor = new HdrPostProcessor();
  public readonly perfMonitor = new CameraPerformanceMonitor();

  private video: HTMLVideoElement | null = null;
  private primaryCanvas: HTMLCanvasElement | null = null;
  private secondaryCanvas: HTMLCanvasElement | null = null;
  private meterCanvas: HTMLCanvasElement | null = null;
  private meterCtx: CanvasRenderingContext2D | null = null;

  private activeStream: MediaStream | null = null;
  private activeWebDeviceId = '';
  private sharedAudioTrack: MediaStreamTrack | null = null;
  private activeEncoderMime = '';

  private recPrimary: MediaRecorder | null = null;
  private recSecondary: MediaRecorder | null = null;
  private chunksPrimary: Blob[] = [];
  private chunksSecondary: Blob[] = [];
  private recordStartMs = 0;
  private pausedAccumMs = 0;
  private pauseStartMs = 0;
  private recordTimer: number | null = null;
  private monitorTimer: number | null = null;
  private captureTorchActive = false;
  private autoTorchHysteresisOn = false;
  private hdrAbortController: AbortController | null = null;

  // Separate saved zoom states for Photo Rear, Video Rear, and Front Selfie (1.2x default!)
  private savedRearPhotoZoom = 1.0;
  private savedRearVideoZoom = 1.0;
  private savedFrontZoom = 1.2;

  private rvfcHandle: number | null = null;
  private rafHandle: number | null = null;
  private lastRenderedVideoTime = -1;
  private uniformsDirty = true;
  private isMounted = false;
  private isOpeningStream = false;
  private shaderZoom = 1.0;

  private state: DualCamEngineState;

  private onStateChange?: (snap: DualCamEngineState) => void;
  private onMediaSaved?: (item: VerlanMediaItem) => void;
  private onShutterFlash?: () => void;
  private onNotice?: (msg: string) => void;
  private onPhysicalLensDetent?: (ratio: number) => void;

  constructor() {
    const prefs = loadSavedPrefs();
    this.savedRearPhotoZoom = prefs.rearPhotoZoom ?? 1.0;
    this.savedRearVideoZoom = prefs.rearVideoZoom ?? 1.0;
    this.savedFrontZoom = prefs.frontZoom ?? 1.2;

    const initialMainStop = DEFAULT_DETECTED_CAPABILITIES.opticalStops[0];
    this.state = {
      ready: false,
      switchingCamera: false,
      permissionError: null,
      facing: 'back',
      captureMode: 'photo',
      dualEnabled: prefs.dualEnabled ?? true,
      dualViewMode: prefs.dualViewMode ?? 'unified',
      primaryAspect: prefs.primaryAspect ?? '9:16',
      secondaryAspect: prefs.secondaryAspect ?? '16:9',
      videoResolution: prefs.videoResolution ?? '1080p',
      videoFps: prefs.videoFps ?? 30,
      photoQuality: 'standard',
      photoTimer: prefs.photoTimer ?? 0,
      countdownRemaining: 0,
      hdrEnabled: prefs.hdrEnabled ?? false,
      hdrStatus: {
        enabled: false,
        activeMode: 'SDR',
        enableSoftwareVideoHdrLook: false,
        hardwarePhotoHdrSupported: false,
        hardwareVideoHdrSupported: false,
        displayHdrCapable: false,
        supportedProfiles: [],
      },
      activeOpticalStop: initialMainStop,
      continuousZoom: this.savedRearPhotoZoom,
      pipZoom: 1,
      flashMode: 'off',
      ev: 0,
      naturalColor: prefs.naturalColor ?? true,
      lutIntensity: 0.85,
      activePresetName: 'Nothing Classic',
      recording: false,
      paused: false,
      recordingSeconds: 0,
      sceneLuminance: 0.5,
      thermalWarning: null,
      capabilities: { ...DEFAULT_DETECTED_CAPABILITIES },
    };
  }

  private persistUserPreferences(): void {
    savePrefs({
      dualEnabled: this.state.dualEnabled,
      dualViewMode: this.state.dualViewMode,
      primaryAspect: this.state.primaryAspect,
      secondaryAspect: this.state.secondaryAspect,
      videoResolution: this.state.videoResolution,
      videoFps: this.state.videoFps,
      photoTimer: this.state.photoTimer,
      hdrEnabled: this.state.hdrEnabled,
      naturalColor: this.state.naturalColor,
      rearPhotoZoom: this.savedRearPhotoZoom,
      rearVideoZoom: this.savedRearVideoZoom,
      frontZoom: this.savedFrontZoom,
    });
  }

  private handleVisibilityChange = (): void => {
    if (!this.isMounted) return;
    if (document.hidden) {
      // Safely extinguish torch & finalize interrupted recording on backgrounding
      const track = this.activeStream?.getVideoTracks()[0] ?? null;
      if (track) void this.lensManager.applyTorch(track, false, this.state.activeOpticalStop.nativeCameraId);
      if (this.state.recording) {
        void this.stopRecording();
      }
      return;
    }
    const track = this.activeStream?.getVideoTracks()[0];
    if (!track || track.readyState !== 'live' || !this.state.ready) {
      void this.openCameraStream(this.state.facing, this.state.continuousZoom);
    }
  };

  private handlePermissionsGranted = (): void => {
    if (!this.isMounted || this.state.recording) return;
    void this.openCameraStream(this.state.facing, this.state.continuousZoom);
  };

  public bindCallbacks(cb: {
    onStateChange: (snap: DualCamEngineState) => void;
    onMediaSaved: (item: VerlanMediaItem) => void;
    onShutterFlash: () => void;
    onNotice?: (msg: string) => void;
    onPhysicalLensDetent?: (ratio: number) => void;
  }): void {
    this.onStateChange = cb.onStateChange;
    this.onMediaSaved = cb.onMediaSaved;
    this.onShutterFlash = cb.onShutterFlash;
    this.onNotice = cb.onNotice;
    this.onPhysicalLensDetent = cb.onPhysicalLensDetent;
    this.emitState();
  }

  private emitState(): void {
    this.onStateChange?.({ ...this.state });
  }

  public async mount(
    primaryCanvas: HTMLCanvasElement,
    secondaryCanvas: HTMLCanvasElement,
    initialLut: Lut3DPayload
  ): Promise<void> {
    this.isMounted = true;
    this.primaryCanvas = primaryCanvas;
    this.secondaryCanvas = secondaryCanvas;

    const mc = document.createElement('canvas');
    mc.width = 24;
    mc.height = 24;
    this.meterCanvas = mc;
    this.meterCtx = mc.getContext('2d', { willReadFrequently: true });

    const vid = document.createElement('video');
    vid.autoplay = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.setAttribute('playsinline', 'true');
    vid.setAttribute('webkit-playsinline', 'true');
    vid.setAttribute('muted', 'true');
    vid.style.position = 'fixed';
    vid.style.left = '-2px';
    vid.style.top = '-2px';
    vid.style.width = '2px';
    vid.style.height = '2px';
    vid.style.opacity = '0.001';
    vid.style.pointerEvents = 'none';
    vid.style.zIndex = '-1';
    document.body.appendChild(vid);
    this.video = vid;

    this.renderer.initializeTargets(primaryCanvas, secondaryCanvas);
    this.syncCanvasDimensionsForCurrentMode(false);
    this.renderer.setLut(initialLut);

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('verlan:permissions-granted', this.handlePermissionsGranted);

    // Periodic thermal, storage, and hysteresis Auto-Torch monitor (every 2.5s — zero main-thread load)
    this.monitorTimer = window.setInterval(() => {
      if (!this.isMounted || document.hidden) return;

      if (this.state.flashMode === 'auto' && this.video && this.video.readyState >= 2) {
        const lum = this.sampleSceneLuminance();
        // Hysteresis video auto-torch: turn ON below 0.21, turn OFF only above 0.34 (prevents flicker!)
        if (this.state.recording && this.state.facing === 'back') {
          if (!this.autoTorchHysteresisOn && lum < 0.21) {
            this.autoTorchHysteresisOn = true;
            this.captureTorchActive = true;
            const trk = this.activeStream?.getVideoTracks()[0] ?? null;
            void this.lensManager.applyTorch(trk, true, this.state.activeOpticalStop.nativeCameraId);
          } else if (this.autoTorchHysteresisOn && lum > 0.34) {
            this.autoTorchHysteresisOn = false;
            this.captureTorchActive = false;
            const trk = this.activeStream?.getVideoTracks()[0] ?? null;
            void this.lensManager.applyTorch(trk, false, this.state.activeOpticalStop.nativeCameraId);
          }
        }
      }

      void this.perfMonitor.pollThermalState().then((tm) => {
        const nextWarn =
          tm.thermalStatus === 'severe'
            ? 'Device temperature high — 4K/60fps may drop frames'
            : tm.lowMemory
            ? 'System memory low'
            : null;
        if (nextWarn !== this.state.thermalWarning) {
          this.state.thermalWarning = nextWarn;
          if (nextWarn) this.onNotice?.(nextWarn);
          this.emitState();
        }
      });
    }, 2500);

    await this.openCameraStream(this.state.facing, this.state.continuousZoom);
    this.perfMonitor.markInitialized();
    this.startFrameLoop();
  }

  private sampleSceneLuminance(): number {
    const vid = this.video;
    const ctx = this.meterCtx;
    if (!vid || !ctx || vid.readyState < 2 || vid.videoWidth === 0) {
      return this.state.sceneLuminance;
    }
    try {
      ctx.drawImage(vid, 0, 0, 24, 24);
      const data = ctx.getImageData(0, 0, 24, 24).data;
      let sum = 0;
      const pixels = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      }
      const lum = Math.max(0, Math.min(1, sum / pixels));
      this.state.sceneLuminance = Math.round(lum * 100) / 100;
      return lum;
    } catch {
      return this.state.sceneLuminance;
    }
  }

  private syncCanvasDimensionsForCurrentMode(highResPhotoBurst: boolean): void {
    if (highResPhotoBurst && this.state.photoQuality === 'high' && this.state.capabilities.supports50Mp) {
      // Scale only up to the actual live video sensor source dimension (never upscale beyond actual sensor!)
      const actualSrcShort = this.video && this.video.videoHeight > 0
        ? Math.min(this.video.videoWidth, this.video.videoHeight)
        : 2160;
      const targetShort = Math.max(1080, Math.min(3060, actualSrcShort));
      this.renderer.configureTargetAspects(
        this.state.primaryAspect,
        this.state.secondaryAspect,
        targetShort,
        this.state.dualEnabled ? Math.min(1800, targetShort) : 1080
      );
      this.uniformsDirty = true;
      return;
    }

    if (this.state.captureMode === 'video' && this.state.videoResolution === '4k') {
      if (!this.state.dualEnabled) {
        // Genuine 2160p UHD output when recording single-aspect 4K 30fps!
        this.renderer.configureTargetAspects(
          this.state.primaryAspect,
          this.state.secondaryAspect,
          2160,
          720
        );
      } else {
        // Simultaneous dual-encoder compatibility: hardware MediaCodec supports dual 1080p concurrently
        this.renderer.configureTargetAspects(
          this.state.primaryAspect,
          this.state.secondaryAspect,
          1080,
          1080
        );
      }
      this.uniformsDirty = true;
      return;
    }

    const secShort =
      this.state.recording || this.state.dualViewMode === 'split' ? 1080 : 720;
    this.renderer.configureTargetAspects(
      this.state.primaryAspect,
      this.state.secondaryAspect,
      1080,
      secShort
    );
    this.uniformsDirty = true;
  }

  public async openCameraStream(
    facing: 'back' | 'front',
    requestedZoom: number,
    explicitDeviceId?: string
  ): Promise<void> {
    if (this.isOpeningStream) return;
    const switchStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.state.permissionError = 'Camera API unavailable in this WebView.';
      this.state.ready = false;
      this.emitState();
      return;
    }

    this.isOpeningStream = true;
    this.state.switchingCamera = this.state.ready; // Clean black canvas on cold launch (zero loading popup!)
    this.state.permissionError = null;
    this.emitState();

    // Extinguish torch before closing previous session
    const prevTrack = this.activeStream?.getVideoTracks()[0] ?? null;
    if (prevTrack) {
      await this.lensManager.applyTorch(prevTrack, false, this.state.activeOpticalStop.nativeCameraId);
    }
    this.stopVideoTracksOnly();
    this.lensManager.resetTrackZoomCache();

    const wantHighResStream =
      (this.state.captureMode === 'video' && this.state.videoResolution === '4k') ||
      (this.state.captureMode === 'photo' && this.state.photoQuality === 'high');
    const width = facing === 'back' && wantHighResStream ? 3840 : 1920;
    const height = facing === 'back' && wantHighResStream ? 2160 : 1080;
    const fps =
      this.state.captureMode === 'video' ? this.state.videoFps : 30;
    const facingIdeal: 'user' | 'environment' = facing === 'front' ? 'user' : 'environment';

    try {
      const enumerated = await this.lensManager.discoverLenses(false).catch(() => null);
      const candidates: MediaTrackConstraints[] = [];

      if (facing === 'back') {
        const stops = enumerated?.rearOpticalStops || [];
        const preResolved = resolveTargetDeviceForOpen(stops, requestedZoom, explicitDeviceId);
        if (preResolved) {
          candidates.push({
            deviceId: { exact: preResolved },
            width: { ideal: width },
            height: { ideal: height },
            frameRate: { ideal: fps, max: fps === 60 ? 60 : 30 },
          });
          candidates.push({
            deviceId: { ideal: preResolved },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          });
        }
        candidates.push({
          facingMode: { ideal: facingIdeal },
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: fps, max: fps === 60 ? 60 : 30 },
        });
      } else {
        if (enumerated?.frontId) {
          candidates.push({
            deviceId: { exact: enumerated.frontId },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          });
        }
        candidates.push({
          facingMode: { ideal: facingIdeal },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        });
      }

      candidates.push({
        facingMode: { ideal: facingIdeal },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      });
      candidates.push({
        facingMode: { ideal: facingIdeal },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      });
      candidates.push({ facingMode: { ideal: facingIdeal } });

      const stream = await acquireVideoStreamWithFallback(candidates);

      if (!this.isMounted) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.activeStream = stream;
      const track = stream.getVideoTracks()[0] ?? null;
      this.activeWebDeviceId = track?.getSettings?.().deviceId || explicitDeviceId || '';

      // Lazy-acquire ambient audio track asynchronously so first preview frame isn't delayed
      if (!this.sharedAudioTrack || this.sharedAudioTrack.readyState !== 'live') {
        void navigator.mediaDevices
          .getUserMedia({
            video: false,
            audio: {
              autoGainControl: true,
              noiseSuppression: false,
              echoCancellation: false,
            },
          })
          .then((audioStream) => {
            if (!this.isMounted) {
              audioStream.getTracks().forEach((t) => t.stop());
              return;
            }
            this.sharedAudioTrack = audioStream.getAudioTracks()[0] || null;
          })
          .catch(() => {
            this.sharedAudioTrack = null;
          });
      }

      if (this.video) {
        this.video.srcObject = stream;
        await this.video.play().catch(() => undefined);
      }

      // Refresh full WebRTC device labels once camera permission is active
      const freshEnum = await this.lensManager.discoverLenses(false);

      const provisionalStop =
        facing === 'back'
          ? freshEnum.rearOpticalStops.find((s) => s.webDeviceId === this.activeWebDeviceId) ||
            freshEnum.rearOpticalStops.find((s) => s.category === 'main-wide') ||
            DEFAULT_DETECTED_CAPABILITIES.opticalStops[0]
          : { ratio: 1, label: '1x', category: 'front' as const, isPhysicalOptical: true };

      const caps = this.lensManager.evaluateCapabilities({
        track,
        facing,
        activeStop: provisionalStop,
        videoResolution: this.state.videoResolution,
        videoFps: this.state.videoFps,
      });
      this.state.capabilities = caps;

      // Enforce verified resolution/FPS limits honestly (no fake 4K60 or unsupported front 60fps!)
      if (this.state.videoResolution === '4k' && !caps.videoMatrix.supports4k30) {
        this.state.videoResolution = '1080p';
        this.onNotice?.('4K unsupported on active camera — switched to 1080p');
      }
      if (this.state.videoFps === 60) {
        const valid60 =
          this.state.videoResolution === '4k'
            ? caps.videoMatrix.supports4k60
            : caps.videoMatrix.supports1080p60;
        if (!valid60) {
          this.state.videoFps = 30;
          this.onNotice?.('60fps unsupported in active mode — switched to 30fps');
        }
      }
      if (this.state.photoQuality === 'high' && !caps.supports50Mp) {
        this.state.photoQuality = 'standard';
      }

      const activeRuler = this.state.captureMode === 'video' ? caps.videoRuler : caps.photoRuler;
      const clampedZoom = Math.max(
        activeRuler.minZoom,
        Math.min(activeRuler.maxZoom, requestedZoom)
      );

      const zoomResult = this.lensManager.resolveAndApplyZoom({
        track,
        targetZoom: clampedZoom,
        opticalStops: caps.opticalStops,
        currentStop: provisionalStop,
        currentWebDeviceId: this.activeWebDeviceId,
        isRecordingVideo: false,
        immediate: true,
      });

      this.shaderZoom = zoomResult.residualShaderZoom;
      this.state.activeOpticalStop = zoomResult.nextStop;
      this.state.continuousZoom = zoomResult.worldZoom;
      this.state.facing = facing;

      // Disable flash if active lens has no flash hardware
      if (!caps.supportsTorch && this.state.flashMode === 'always') {
        await this.lensManager.applyTorch(track, false);
      } else if (caps.supportsTorch && this.state.flashMode === 'always') {
        await this.lensManager.applyTorch(track, true, zoomResult.nextStop.nativeCameraId);
      }

      this.state.hdrStatus = this.hdrCapabilityService.evaluate(
        freshEnum.hardwareProfile,
        this.state.captureMode,
        this.state.hdrEnabled
      );

      this.syncCanvasDimensionsForCurrentMode(false);
      this.lastRenderedVideoTime = -1;
      this.uniformsDirty = true;

      const switchEndMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.perfMonitor.recordLensSwitchLatency(switchEndMs - switchStartMs);

      this.state.ready = true;
      this.state.permissionError = null;
      this.state.switchingCamera = false;
      this.emitState();

      this.startFrameLoop();
    } catch (err) {
      this.state.switchingCamera = false;
      this.state.ready = false;
      this.state.permissionError = describeCameraError(err);
      this.emitState();
    } finally {
      this.isOpeningStream = false;
    }
  }

  public retryCamera(): void {
    void this.openCameraStream(this.state.facing, this.state.continuousZoom);
  }

  private renderCurrentVideoFrame = (forceRedraw = false): void => {
    const vid = this.video;
    if (!vid || vid.readyState < 2) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const vTime = vid.currentTime;
    if (!forceRedraw && !this.uniformsDirty && vTime === this.lastRenderedVideoTime) {
      return;
    }

    if (vTime !== this.lastRenderedVideoTime) {
      const expectedFps = this.state.captureMode === 'video' ? this.state.videoFps : 30;
      this.perfMonitor.recordPreviewFrame(nowMs, expectedFps);
    }

    this.lastRenderedVideoTime = vTime;
    this.uniformsDirty = false;

    const drawPrimary = true;
    const drawSecondary =
      this.state.dualEnabled &&
      (forceRedraw ||
        this.state.recording ||
        this.state.dualViewMode === 'pip' ||
        this.state.dualViewMode === 'split');

    const secZoom = Math.max(1.0, this.shaderZoom * this.state.pipZoom);
    const hdrShaderActive = this.hdrVideoEffect.getShaderUniformValue(this.state.hdrStatus) === 1;

    this.renderer.drawTargets(
      vid,
      drawPrimary,
      drawSecondary,
      this.shaderZoom,
      secZoom,
      this.state.ev,
      this.state.lutIntensity,
      this.state.facing === 'front',
      this.state.naturalColor,
      hdrShaderActive
    );
  };

  private startFrameLoop(): void {
    this.cancelFrameLoop();

    const vid = this.video;
    if (vid && typeof vid.requestVideoFrameCallback === 'function') {
      const onVideoFrame = () => {
        if (!this.isMounted) return;
        this.renderCurrentVideoFrame(false);
        if (this.video && typeof this.video.requestVideoFrameCallback === 'function') {
          this.rvfcHandle = this.video.requestVideoFrameCallback(onVideoFrame);
        }
      };
      this.rvfcHandle = vid.requestVideoFrameCallback(onVideoFrame);
      return;
    }

    const onRaf = () => {
      if (!this.isMounted) return;
      this.renderCurrentVideoFrame(false);
      this.rafHandle = requestAnimationFrame(onRaf);
    };
    this.rafHandle = requestAnimationFrame(onRaf);
  }

  private cancelFrameLoop(): void {
    if (
      this.rvfcHandle !== null &&
      this.video &&
      typeof this.video.cancelVideoFrameCallback === 'function'
    ) {
      this.video.cancelVideoFrameCallback(this.rvfcHandle);
    }
    if (this.rafHandle !== null) {
      cancelAnimationFrame(this.rafHandle);
    }
    this.rvfcHandle = null;
    this.rafHandle = null;
  }

  public setCaptureMode(mode: CaptureMode): void {
    if (this.state.recording || mode === this.state.captureMode) return;
    const prevWas4k = this.state.captureMode === 'video' && this.state.videoResolution === '4k';
    this.state.captureMode = mode;

    // Restore independent saved zoom state for Photo vs. Video!
    const targetModeZoom =
      this.state.facing === 'front'
        ? this.savedFrontZoom
        : mode === 'video'
        ? this.savedRearVideoZoom
        : this.savedRearPhotoZoom;

    this.state.hdrStatus = this.hdrCapabilityService.evaluate(
      this.lensManager.getEnumerated().hardwareProfile,
      mode,
      this.state.hdrEnabled
    );

    const nextIs4k = mode === 'video' && this.state.videoResolution === '4k';
    this.syncCanvasDimensionsForCurrentMode(false);
    this.setContinuousZoom(targetModeZoom, true);
    this.emitState();

    if (prevWas4k !== nextIs4k && this.state.ready && this.state.facing === 'back') {
      void this.openCameraStream(this.state.facing, targetModeZoom);
    }
  }

  public toggleDualEnabled(): void {
    if (this.state.recording) return;
    this.state.dualEnabled = !this.state.dualEnabled;
    if (this.state.dualEnabled && this.state.captureMode === 'video' && this.state.videoResolution === '4k') {
      this.onNotice?.('Dual Recording active — encoding synchronized dual 1080p streams');
    }
    this.syncCanvasDimensionsForCurrentMode(false);
    this.persistUserPreferences();
    this.emitState();
  }

  public setDualViewMode(mode: DualViewMode): void {
    if (this.state.recording) return; // Prevent viewfinder layout mutation from disrupting active recording
    this.state.dualViewMode = mode;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.persistUserPreferences();
    this.emitState();
  }

  public setPrimaryAspect(aspect: CameraAspectRatio): void {
    if (this.state.recording) return;
    this.state.primaryAspect = aspect;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.persistUserPreferences();
    this.emitState();
  }

  public setSecondaryAspect(aspect: CameraAspectRatio): void {
    if (this.state.recording) return;
    this.state.secondaryAspect = aspect;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.persistUserPreferences();
    this.emitState();
  }

  public async setVideoResolution(res: VideoResolutionTier): Promise<void> {
    if (this.state.recording) return;
    if (res === '4k' && !this.state.capabilities.videoMatrix.supports4k30) {
      this.onNotice?.('4K unsupported on active camera');
      return;
    }
    this.state.videoResolution = res;
    // Immediately recalculate valid FPS for the new resolution
    if (res === '4k' && this.state.videoFps === 60 && !this.state.capabilities.videoMatrix.supports4k60) {
      this.state.videoFps = 30;
      this.onNotice?.('4K 30fps selected (4K 60fps unsupported by hardware)');
    }
    if (res === '4k' && this.state.dualEnabled) {
      this.onNotice?.('4K Dual ON: simultaneous dual 1080p hardware encoding (turn Dual OFF for native single 4K)');
    }
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    this.state.capabilities = this.lensManager.evaluateCapabilities({
      track,
      facing: this.state.facing,
      activeStop: this.state.activeOpticalStop,
      videoResolution: this.state.videoResolution,
      videoFps: this.state.videoFps,
    });
    this.syncCanvasDimensionsForCurrentMode(false);
    this.persistUserPreferences();
    this.emitState();
    if (this.state.ready) {
      await this.openCameraStream(this.state.facing, this.state.continuousZoom);
    }
  }

  public async setVideoFps(fps: VideoFrameRateTier): Promise<void> {
    if (this.state.recording) return;
    const matrix = this.state.capabilities.videoMatrix;
    if (fps === 60) {
      if (this.state.videoResolution === '4k' && !matrix.supports4k60) {
        this.onNotice?.('60fps unavailable at 4K — select 1080p first');
        return;
      }
      if (this.state.videoResolution === '1080p' && !matrix.supports1080p60) {
        this.onNotice?.('60fps unsupported on active camera');
        return;
      }
    }
    this.state.videoFps = fps;
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    this.state.capabilities = this.lensManager.evaluateCapabilities({
      track,
      facing: this.state.facing,
      activeStop: this.state.activeOpticalStop,
      videoResolution: this.state.videoResolution,
      videoFps: this.state.videoFps,
    });
    this.syncCanvasDimensionsForCurrentMode(false);
    this.persistUserPreferences();
    this.emitState();
    if (this.state.ready) {
      await this.openCameraStream(this.state.facing, this.state.continuousZoom);
    }
  }

  public setPhotoQuality(q: PhotoQualityTier): void {
    if (q === 'high' && !this.state.capabilities.supports50Mp) {
      this.onNotice?.('High-resolution capture unavailable on active lens');
      return;
    }
    this.state.photoQuality = q;
    this.emitState();
    if (this.state.ready && this.state.facing === 'back') {
      void this.openCameraStream('back', this.state.continuousZoom);
    }
  }

  public setPhotoTimer(sec: SelfTimerSeconds): void {
    this.state.photoTimer = sec;
    this.persistUserPreferences();
    this.emitState();
  }

  public setHdrEnabled(enabled: boolean): void {
    this.state.hdrEnabled = enabled;
    this.state.hdrStatus = this.hdrCapabilityService.evaluate(
      this.lensManager.getEnumerated().hardwareProfile,
      this.state.captureMode,
      enabled
    );
    this.uniformsDirty = true;
    this.persistUserPreferences();
    this.emitState();
  }

  public async flipCamera(): Promise<void> {
    if (this.state.recording || this.state.switchingCamera) return;
    const nextFacing = this.state.facing === 'back' ? 'front' : 'back';
    const nextZoom =
      nextFacing === 'front'
        ? this.savedFrontZoom
        : this.state.captureMode === 'video'
        ? this.savedRearVideoZoom
        : this.savedRearPhotoZoom;
    await this.openCameraStream(nextFacing, nextZoom);
  }

  public toggleFrontFraming(): void {
    if (this.state.facing !== 'front') return;
    const next = Math.abs(this.state.continuousZoom - 1.2) < 0.08 ? 1.0 : 1.2;
    this.savedFrontZoom = next;
    this.setContinuousZoom(next, true);
    this.persistUserPreferences();
  }

  public setContinuousZoom(zoom: number, immediate = false): void {
    const ruler =
      this.state.captureMode === 'video'
        ? this.state.capabilities.videoRuler
        : this.state.capabilities.photoRuler;
    const clamped = Math.max(
      ruler.minZoom,
      Math.min(ruler.maxZoom, Math.round(zoom * 100) / 100)
    );

    if (this.state.facing === 'front') {
      this.savedFrontZoom = clamped;
    } else if (this.state.captureMode === 'video') {
      this.savedRearVideoZoom = clamped;
    } else {
      this.savedRearPhotoZoom = clamped;
    }

    const prevOpticalRatio = this.state.activeOpticalStop.ratio;
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    const res = this.lensManager.resolveAndApplyZoom({
      track,
      targetZoom: clamped,
      opticalStops: this.state.capabilities.opticalStops,
      currentStop: this.state.activeOpticalStop,
      currentWebDeviceId: this.activeWebDeviceId,
      isRecordingVideo: this.state.recording,
      immediate,
    });

    this.state.continuousZoom = res.worldZoom;
    this.state.activeOpticalStop = res.nextStop;
    this.shaderZoom = res.residualShaderZoom;
    this.uniformsDirty = true;

    // Trigger subtle haptic tick when crossing an optical lens threshold
    if (Math.abs(res.nextStop.ratio - prevOpticalRatio) > 0.05 && res.nextStop.isPhysicalOptical) {
      this.onPhysicalLensDetent?.(res.nextStop.ratio);
    }

    // Refresh truthful photo MP options when switching between 8MP ultra-wide and 50MP main/tele
    this.state.capabilities = this.lensManager.evaluateCapabilities({
      track,
      facing: this.state.facing,
      activeStop: res.nextStop,
      videoResolution: this.state.videoResolution,
      videoFps: this.state.videoFps,
    });
    if (this.state.photoQuality === 'high' && !this.state.capabilities.supports50Mp) {
      this.state.photoQuality = 'standard';
    }

    this.emitState();

    // Perform discrete physical camera session switch ONLY when idle (not mid-gesture / not recording)
    if (res.requiresStreamSwitch && immediate && res.nextStop.webDeviceId) {
      void this.openCameraStream('back', res.worldZoom, res.nextStop.webDeviceId);
    }
  }

  public commitGestureStreamSwitchIfNeeded(): void {
    if (this.state.recording || this.state.facing !== 'back') return;
    const desiredDev = this.state.activeOpticalStop.webDeviceId;
    if (desiredDev && this.activeWebDeviceId && desiredDev !== this.activeWebDeviceId) {
      void this.openCameraStream('back', this.state.continuousZoom, desiredDev);
    }
    this.persistUserPreferences();
  }

  public selectLensShortcut(ratio: number): void {
    this.setContinuousZoom(ratio, true);
    this.persistUserPreferences();
  }

  public setPipZoom(zoom: number): void {
    this.state.pipZoom = Math.max(1.0, Math.min(8.0, Math.round(zoom * 100) / 100));
    this.uniformsDirty = true;
    this.emitState();
  }

  public async setFlashMode(next: FlashMode): Promise<FlashMode> {
    if (!this.state.capabilities.supportsTorch && next !== 'off') {
      this.onNotice?.('Flash unavailable on active camera');
      this.state.flashMode = 'off';
      this.emitState();
      return 'off';
    }
    this.state.flashMode = next;
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    if (this.state.facing === 'back') {
      if (next === 'always') {
        const ok = await this.lensManager.applyTorch(
          track,
          true,
          this.state.activeOpticalStop.nativeCameraId
        );
        if (!ok) this.onNotice?.('Torch locked by camera session');
      } else if (!this.captureTorchActive) {
        await this.lensManager.applyTorch(
          track,
          false,
          this.state.activeOpticalStop.nativeCameraId
        );
      }
    }
    if (next === 'auto') {
      this.sampleSceneLuminance();
    }
    this.emitState();
    return next;
  }

  public async cycleFlash(): Promise<FlashMode> {
    const order: FlashMode[] = ['off', 'capture', 'always', 'auto'];
    const idx = (order.indexOf(this.state.flashMode) + 1) % order.length;
    return this.setFlashMode(order[idx]);
  }

  private shouldActivateCaptureTorch(): boolean {
    if (this.state.facing !== 'back' || !this.state.capabilities.supportsTorch) return false;
    if (this.state.flashMode === 'capture') return true;
    if (this.state.flashMode === 'auto') {
      const lum = this.sampleSceneLuminance();
      return lum < 0.25;
    }
    return false;
  }

  public setEv(ev: number): void {
    this.state.ev = Math.max(-2.0, Math.min(2.0, Math.round(ev * 20) / 20));
    this.uniformsDirty = true;
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    void this.lensManager.applyFocusAndExposure(track, 0.5, 0.5, false, this.state.ev);
    this.emitState();
  }

  public async tapToFocus(normX: number, normY: number): Promise<void> {
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    await this.lensManager.applyFocusAndExposure(track, normX, normY, false, this.state.ev);
  }

  public setNaturalColor(enabled: boolean): void {
    this.state.naturalColor = enabled;
    this.uniformsDirty = true;
    this.persistUserPreferences();
    this.emitState();
  }

  public applyLut(name: string, lut: Lut3DPayload, intensity?: number): void {
    this.state.activePresetName = name;
    if (typeof intensity === 'number') {
      this.state.lutIntensity = Math.max(0, Math.min(1, intensity));
    }
    this.renderer.setLut(lut);
    this.uniformsDirty = true;
    this.emitState();
  }

  public setLutIntensity(intensity: number): void {
    this.state.lutIntensity = Math.max(0, Math.min(1, intensity));
    this.uniformsDirty = true;
    this.emitState();
  }

  public async triggerShutter(): Promise<void> {
    if (!this.state.ready || this.state.countdownRemaining > 0) return;
    if (this.state.recording) {
      await this.stopRecording();
      return;
    }

    const storageWarn = await this.storageManager.checkLowStorageWarning();
    if (storageWarn) {
      this.onNotice?.(storageWarn);
    }

    if (this.state.captureMode === 'photo') {
      if (this.state.photoTimer > 0) {
        for (let rem = this.state.photoTimer; rem > 0; rem--) {
          if (!this.isMounted) return;
          this.state.countdownRemaining = rem;
          this.emitState();
          await new Promise((r) => setTimeout(r, 1000));
        }
        this.state.countdownRemaining = 0;
        this.emitState();
      }
      await this.capturePhoto();
    } else {
      await this.startRecording();
    }
  }

  private async capturePhoto(): Promise<void> {
    if (!this.primaryCanvas || !this.secondaryCanvas) return;
    const shutterStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    const activateCaptureFlash = this.shouldActivateCaptureTorch();

    if (activateCaptureFlash) {
      this.captureTorchActive = true;
      await this.lensManager.applyTorch(
        track,
        true,
        this.state.activeOpticalStop.nativeCameraId
      );
      await new Promise((r) => setTimeout(r, 90));
    }

    const useHighRes = this.state.photoQuality === 'high' && this.state.capabilities.supports50Mp;
    if (useHighRes) {
      this.syncCanvasDimensionsForCurrentMode(true);
    }

    const baseEv = this.state.ev;
    const doAdaptiveHdr =
      this.state.hdrEnabled && this.state.hdrStatus.activeMode === 'Adaptive HDR Photo';

    let underPrimary: ImageData | null = null;
    let overPrimary: ImageData | null = null;

    // Optional fast GPU exposure bracket pass on the live frame before main capture
    if (doAdaptiveHdr) {
      this.state.ev = Math.max(-2.0, baseEv - 0.65);
      this.renderCurrentVideoFrame(false);
      underPrimary = sampleCanvasImageData(this.primaryCanvas);

      this.state.ev = Math.min(2.0, baseEv + 0.5);
      this.renderCurrentVideoFrame(false);
      overPrimary = sampleCanvasImageData(this.primaryCanvas);

      this.state.ev = baseEv;
    }

    this.renderCurrentVideoFrame(true);
    this.onShutterFlash?.();
    const shutterDone = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const normalPrimaryData = doAdaptiveHdr ? sampleCanvasImageData(this.primaryCanvas) : null;
    const jpegQuality = useHighRes ? 0.98 : 0.96;

    const [sdrPrimary, sdrSecondary] = await Promise.all([
      canvasToJpeg(this.primaryCanvas, jpegQuality),
      this.state.dualEnabled
        ? canvasToJpeg(this.secondaryCanvas, jpegQuality)
        : Promise.resolve(undefined),
    ]);

    if (useHighRes) {
      this.syncCanvasDimensionsForCurrentMode(false);
    }

    if (activateCaptureFlash) {
      this.captureTorchActive = false;
      if (this.state.flashMode !== 'always') {
        await this.lensManager.applyTorch(
          track,
          false,
          this.state.activeOpticalStop.nativeCameraId
        );
      }
    }

    let finalPrimary = sdrPrimary;
    let finalHdrBadge = this.state.hdrStatus.activeMode;

    if (doAdaptiveHdr && normalPrimaryData) {
      this.hdrAbortController?.abort();
      this.hdrAbortController = new AbortController();
      const hdrRes = await this.hdrPostProcessor.processCanvasCaptureAsync(
        sdrPrimary,
        normalPrimaryData,
        underPrimary,
        overPrimary,
        jpegQuality,
        this.hdrAbortController.signal
      );
      finalPrimary = hdrRes.blob;
      if (hdrRes.usedFallbackSdr) {
        finalHdrBadge = 'SDR';
        this.onNotice?.('HDR fallback: preserved clean SDR image');
      }
    }

    const activePhotoOpt =
      this.state.capabilities.photoResolutions.find((p) => p.id === this.state.photoQuality) ||
      this.state.capabilities.photoResolutions[0];

    const aspectLabel = this.state.dualEnabled
      ? `${this.state.primaryAspect} + ${this.state.secondaryAspect}`
      : this.state.primaryAspect;

    const saved = await this.storageManager.saveCapture({
      type: 'photo',
      createdAt: Date.now(),
      presetName: this.state.activePresetName,
      lensLabel:
        this.state.facing === 'front'
          ? `Front ${this.state.continuousZoom.toFixed(1)}x · ${activePhotoOpt?.label || '12MP'}`
          : `${this.state.continuousZoom.toFixed(1)}x · ${activePhotoOpt?.label || '12MP'}`,
      dualOutput: Boolean(this.state.dualEnabled && sdrSecondary),
      aspectLabel,
      hdrMode: finalHdrBadge,
      mimeType: 'image/jpeg',
      blob9x16: finalPrimary,
      blob16x9: sdrSecondary,
    });

    const saveDone = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.perfMonitor.recordShutterLatency(shutterDone - shutterStart, saveDone - shutterDone);
    this.onMediaSaved?.(saved);
  }

  private async startRecording(): Promise<void> {
    if (!this.primaryCanvas || !this.secondaryCanvas || typeof MediaRecorder === 'undefined') return;
    const recInitStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    if (this.shouldActivateCaptureTorch()) {
      this.captureTorchActive = true;
      this.autoTorchHysteresisOn = true;
      await this.lensManager.applyTorch(
        track,
        true,
        this.state.activeOpticalStop.nativeCameraId
      );
    }

    this.state.recording = true;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.renderCurrentVideoFrame(true);

    const { mimeType, bitrate4k, bitrate1080 } = selectHardwareMimeType();
    this.activeEncoderMime = mimeType;
    const bps = this.state.videoResolution === '4k' && !this.state.dualEnabled ? bitrate4k : bitrate1080;
    const fps = this.state.videoFps;

    this.chunksPrimary = [];
    this.chunksSecondary = [];

    try {
      const sPrimary = this.primaryCanvas.captureStream(fps);
      if (this.sharedAudioTrack && this.sharedAudioTrack.readyState === 'live') {
        sPrimary.addTrack(this.sharedAudioTrack.clone());
      }
      this.recPrimary = new MediaRecorder(sPrimary, { mimeType, videoBitsPerSecond: bps });
      this.recPrimary.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunksPrimary.push(e.data);
      };
      this.recPrimary.onerror = () => {
        void this.handleRecordingErrorRecovery();
      };
      this.recPrimary.start(500);

      if (this.state.dualEnabled) {
        const sSecondary = this.secondaryCanvas.captureStream(fps);
        if (this.sharedAudioTrack && this.sharedAudioTrack.readyState === 'live') {
          sSecondary.addTrack(this.sharedAudioTrack.clone());
        }
        this.recSecondary = new MediaRecorder(sSecondary, { mimeType, videoBitsPerSecond: bps });
        this.recSecondary.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) this.chunksSecondary.push(e.data);
        };
        this.recSecondary.onerror = () => {
          void this.handleRecordingErrorRecovery();
        };
        this.recSecondary.start(500);
      } else {
        this.recSecondary = null;
      }
    } catch {
      await this.handleRecordingErrorRecovery();
      return;
    }

    const recInitDone = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.perfMonitor.markRecordingStarted(fps, recInitDone - recInitStart);

    this.recordStartMs = Date.now();
    this.pausedAccumMs = 0;
    this.state.paused = false;
    this.state.recordingSeconds = 0;
    this.emitState();

    this.recordTimer = window.setInterval(() => {
      if (!this.state.paused && this.state.recording) {
        const elapsed = Date.now() - this.recordStartMs - this.pausedAccumMs;
        this.state.recordingSeconds = Math.max(0, Math.floor(elapsed / 1000));
        this.emitState();
      }
    }, 350);
  }

  private async handleRecordingErrorRecovery(): Promise<void> {
    if (this.captureTorchActive) {
      this.captureTorchActive = false;
      this.autoTorchHysteresisOn = false;
      if (this.state.flashMode !== 'always') {
        const track = this.activeStream?.getVideoTracks()[0] ?? null;
        await this.lensManager.applyTorch(track, false, this.state.activeOpticalStop.nativeCameraId);
      }
    }
    this.state.recording = false;
    this.state.paused = false;
    this.perfMonitor.markRecordingStopped();
    this.onNotice?.('Hardware encoder busy — try 1080p 30fps or single aspect');
    this.emitState();
  }

  public togglePauseRecording(): void {
    if (!this.state.recording) return;
    if (!this.state.paused) {
      if (this.recPrimary?.state === 'recording') this.recPrimary.pause();
      if (this.recSecondary?.state === 'recording') this.recSecondary.pause();
      this.pauseStartMs = Date.now();
      this.state.paused = true;
    } else {
      if (this.recPrimary?.state === 'paused') this.recPrimary.resume();
      if (this.recSecondary?.state === 'paused') this.recSecondary.resume();
      this.pausedAccumMs += Date.now() - this.pauseStartMs;
      this.state.paused = false;
    }
    this.emitState();
  }

  public async stopRecording(): Promise<void> {
    if (!this.state.recording) return;

    if (this.recordTimer !== null) {
      window.clearInterval(this.recordTimer);
      this.recordTimer = null;
    }

    const durationSec = Math.max(1, this.state.recordingSeconds);
    const measuredFps = this.perfMonitor.getMetricsSnapshot().measuredRecordingFps || this.state.videoFps;
    this.perfMonitor.markRecordingStopped();

    const r1 = this.recPrimary;
    const r2 = this.recSecondary;
    const mimeType = r1?.mimeType || r2?.mimeType || 'video/webm';

    const finishRec = (rec: MediaRecorder | null, chunks: Blob[]): Promise<Blob | undefined> => {
      if (!rec || rec.state === 'inactive') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        rec.onstop = () => {
          rec.stream.getTracks().forEach((t) => t.stop());
          resolve(chunks.length > 0 ? new Blob(chunks, { type: mimeType }) : undefined);
        };
        rec.stop();
      });
    };

    const [blobPrimary, blobSecondary] = await Promise.all([
      finishRec(r1, this.chunksPrimary),
      finishRec(r2, this.chunksSecondary),
    ]);

    if (this.captureTorchActive) {
      this.captureTorchActive = false;
      this.autoTorchHysteresisOn = false;
      if (this.state.flashMode !== 'always') {
        const track = this.activeStream?.getVideoTracks()[0] ?? null;
        await this.lensManager.applyTorch(
          track,
          false,
          this.state.activeOpticalStop.nativeCameraId
        );
      }
    }

    this.recPrimary = null;
    this.recSecondary = null;
    this.chunksPrimary = [];
    this.chunksSecondary = [];
    this.state.recording = false;
    this.state.paused = false;
    this.state.recordingSeconds = 0;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();

    if (blobPrimary || blobSecondary) {
      const dual = Boolean(blobPrimary && blobSecondary);
      const aspectLabel = dual
        ? `${this.state.primaryAspect} + ${this.state.secondaryAspect}`
        : this.state.primaryAspect;
      const actualResTag =
        this.state.videoResolution === '4k' && !dual ? '4K' : '1080P';

      const saved = await this.storageManager.saveCapture({
        type: 'video',
        createdAt: Date.now(),
        presetName: this.state.activePresetName,
        lensLabel:
          this.state.facing === 'front'
            ? `Front ${this.state.continuousZoom.toFixed(1)}x · ${actualResTag} ${measuredFps}fps`
            : `${this.state.continuousZoom.toFixed(1)}x · ${actualResTag} ${measuredFps}fps`,
        durationSec,
        dualOutput: dual,
        aspectLabel,
        hdrMode: this.state.hdrStatus.activeMode,
        mimeType,
        blob9x16: blobPrimary,
        blob16x9: blobSecondary,
      });
      this.onMediaSaved?.(saved);
    }
  }

  public getDiagnosticsReport(): HardwareDiagnosticsReport {
    const profile = this.lensManager.getEnumerated().hardwareProfile;
    const matrix = this.state.capabilities.videoMatrix;
    const videoModes: string[] = [];
    if (matrix.supports1080p30) videoModes.push('1080p 30fps');
    if (matrix.supports1080p60) videoModes.push('1080p 60fps');
    if (matrix.supports4k30) videoModes.push('4K 30fps');
    if (matrix.supports4k60) videoModes.push('4K 60fps');

    return this.perfMonitor.buildDiagnosticsReport({
      profile,
      resolvedStops: this.state.capabilities.opticalStops,
      photoResolutions: this.state.capabilities.photoResolutions.map(
        (p) => `${p.label} (${p.width}×${p.height})`
      ),
      videoModes,
      activeHdrMode: this.state.hdrStatus.activeMode,
      activeWebDeviceId: this.activeWebDeviceId,
      activePhysicalCameraId:
        this.state.activeOpticalStop.nativeCameraId || 'unobservable (WebView logical)',
      activeEncoderMime: this.activeEncoderMime,
    });
  }

  public grabQrScanFrame(scratchCanvas: HTMLCanvasElement): ImageData | null {
    const vid = this.video;
    if (!vid || vid.readyState < 2 || vid.videoWidth === 0) return null;
    const w = 480;
    const h = Math.round((vid.videoHeight / vid.videoWidth) * w) || 640;
    if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
      scratchCanvas.width = w;
      scratchCanvas.height = h;
    }
    const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(vid, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }

  private stopVideoTracksOnly(): void {
    this.activeStream?.getTracks().forEach((t) => t.stop());
    this.activeStream = null;
    if (this.video) {
      this.video.srcObject = null;
    }
  }

  public dispose(): void {
    this.isMounted = false;
    this.hdrAbortController?.abort();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('verlan:permissions-granted', this.handlePermissionsGranted);
    this.cancelFrameLoop();
    if (this.recordTimer !== null) {
      window.clearInterval(this.recordTimer);
      this.recordTimer = null;
    }
    if (this.monitorTimer !== null) {
      window.clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    if (track) {
      void this.lensManager.applyTorch(track, false, this.state.activeOpticalStop.nativeCameraId);
    }
    this.lensManager.resetTrackZoomCache();
    this.stopVideoTracksOnly();
    if (this.video && this.video.parentElement) {
      this.video.parentElement.removeChild(this.video);
    }
    this.video = null;
    if (this.sharedAudioTrack) {
      this.sharedAudioTrack.stop();
      this.sharedAudioTrack = null;
    }
    this.renderer.dispose();
  }
}

function resolveTargetDeviceForOpen(
  stops: VerifiedLensStop[],
  requestedZoom: number,
  explicitDeviceId?: string
): string | undefined {
  if (explicitDeviceId) return explicitDeviceId;
  if (stops.length === 0) return undefined;
  const uw = stops.find((s) => s.ratio < 0.95);
  if (uw && requestedZoom <= 0.96) return uw.webDeviceId;
  const teles = stops.filter((s) => s.ratio >= 1.8).sort((a, b) => b.ratio - a.ratio);
  for (const t of teles) {
    if (requestedZoom >= t.ratio - 0.02 && t.webDeviceId) {
      return t.webDeviceId;
    }
  }
  const main = stops.find((s) => s.category === 'main-wide') || stops[0];
  return main?.webDeviceId;
}
