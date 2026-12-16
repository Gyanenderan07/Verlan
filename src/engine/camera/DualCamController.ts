import {
  DEFAULT_DETECTED_CAPABILITIES,
  DetectedCameraCapabilities,
  FlashMode,
  LensManager,
  OpticalZoomStop,
} from './LensManager';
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
export type PhotoQualityTier = '12MP' | '50MP';
export type SelfTimerSeconds = 0 | 3 | 10;
export type GridOverlayMode = 'off' | '3x3' | 'golden';

export interface DualCamEngineState {
  ready: boolean;
  switchingCamera: boolean;
  statusMessage: string | null;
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
  activeLensStop: OpticalZoomStop;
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
  capabilities: DetectedCameraCapabilities;
}

function describeCameraError(err: unknown): string {
  if (!err) return 'Camera error. Tap Retry.';
  const e = err as { name?: string; message?: string };
  const name = e.name || '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Camera permission denied. Allow Camera in Android Settings, then tap Retry.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera found on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Camera is busy or used by another app. Close other camera apps and tap Retry.';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'Camera resolution unsupported on this device. Tap Retry.';
    case 'SecurityError':
      return 'Secure context required for camera access.';
    default:
      return e.message ? `Camera unavailable: ${e.message}` : 'Unable to start camera. Tap Retry.';
  }
}

function selectHardwareMimeType(): { mimeType: string; bitrate4k: number; bitrate1080: number } {
  const list = [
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
        return { mimeType: mime, bitrate4k: 26_000_000, bitrate1080: 18_000_000 };
      }
    }
  }
  return { mimeType: 'video/webm', bitrate4k: 22_000_000, bitrate1080: 16_000_000 };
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

  private video: HTMLVideoElement | null = null;
  private primaryCanvas: HTMLCanvasElement | null = null;
  private secondaryCanvas: HTMLCanvasElement | null = null;
  private meterCanvas: HTMLCanvasElement | null = null;
  private meterCtx: CanvasRenderingContext2D | null = null;

  private activeStream: MediaStream | null = null;
  private sharedAudioTrack: MediaStreamTrack | null = null;

  private recPrimary: MediaRecorder | null = null;
  private recSecondary: MediaRecorder | null = null;
  private chunksPrimary: Blob[] = [];
  private chunksSecondary: Blob[] = [];
  private recordStartMs = 0;
  private pausedAccumMs = 0;
  private pauseStartMs = 0;
  private recordTimer: number | null = null;
  private luminanceTimer: number | null = null;
  private captureTorchActive = false;

  private rvfcHandle: number | null = null;
  private rafHandle: number | null = null;
  private lastRenderedVideoTime = -1;
  private uniformsDirty = true;
  private isMounted = false;
  private isOpeningStream = false;
  private shaderZoom = 1.0;

  private state: DualCamEngineState = {
    ready: false,
    switchingCamera: false,
    statusMessage: 'Starting camera…',
    permissionError: null,
    facing: 'back',
    captureMode: 'photo',
    dualEnabled: true,
    dualViewMode: 'unified',
    primaryAspect: '9:16',
    secondaryAspect: '16:9',
    videoResolution: '1080p',
    videoFps: 60,
    photoQuality: '12MP',
    photoTimer: 0,
    countdownRemaining: 0,
    hdrEnabled: false,
    activeLensStop: 1,
    continuousZoom: 1,
    pipZoom: 1,
    flashMode: 'off',
    ev: 0,
    naturalColor: true,
    lutIntensity: 0.85,
    activePresetName: 'Nothing Classic',
    recording: false,
    paused: false,
    recordingSeconds: 0,
    sceneLuminance: 0.5,
    capabilities: { ...DEFAULT_DETECTED_CAPABILITIES },
  };

  private onStateChange?: (snap: DualCamEngineState) => void;
  private onMediaSaved?: (item: VerlanMediaItem) => void;
  private onShutterFlash?: () => void;
  private onNotice?: (msg: string) => void;

  private handleVisibilityChange = (): void => {
    if (!this.isMounted || document.hidden || this.state.recording) return;
    const track = this.activeStream?.getVideoTracks()[0];
    if (!track || track.readyState !== 'live' || !this.state.ready) {
      void this.openCameraStream(this.state.facing, this.state.activeLensStop);
    }
  };

  private handlePermissionsGranted = (): void => {
    if (!this.isMounted || this.state.recording) return;
    void this.openCameraStream(this.state.facing, this.state.activeLensStop);
  };

  public bindCallbacks(cb: {
    onStateChange: (snap: DualCamEngineState) => void;
    onMediaSaved: (item: VerlanMediaItem) => void;
    onShutterFlash: () => void;
    onNotice?: (msg: string) => void;
  }): void {
    this.onStateChange = cb.onStateChange;
    this.onMediaSaved = cb.onMediaSaved;
    this.onShutterFlash = cb.onShutterFlash;
    this.onNotice = cb.onNotice;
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

    // Tiny 24x24 scratch canvas for lightweight Flash Auto scene luminance measurement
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

    // Lightweight 1Hz ambient luminance sampler (used only for Flash Auto)
    this.luminanceTimer = window.setInterval(() => {
      if (this.state.flashMode === 'auto' && this.video && this.video.readyState >= 2) {
        this.sampleSceneLuminance();
      }
    }, 1000);

    await this.openCameraStream(this.state.facing, this.state.activeLensStop);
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

  /**
   * Dynamically scales WebGL2 target resolutions so 4K 30fps preview & dual recording
   * stay locked at full frame rate without overloading mobile MediaCodec / GPU memory bandwidth.
   */
  private syncCanvasDimensionsForCurrentMode(highResPhotoBurst: boolean): void {
    if (highResPhotoBurst && this.state.photoQuality === '50MP') {
      // High-clarity still capture buffer (e.g. 2160x3840 UHD+)
      this.renderer.configureTargetAspects(
        this.state.primaryAspect,
        this.state.secondaryAspect,
        2160,
        this.state.dualEnabled ? 1800 : 1080
      );
      this.uniformsDirty = true;
      return;
    }

    if (this.state.captureMode === 'video' && this.state.videoResolution === '4k') {
      if (!this.state.dualEnabled) {
        // Single-stream 4K 30fps: true 1440p/2160p UHD GPU output
        this.renderer.configureTargetAspects(
          this.state.primaryAspect,
          this.state.secondaryAspect,
          1440,
          720
        );
      } else {
        // Dual simultaneous recording in 4K mode: balanced dual high-clarity buffers for zero dropped frames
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

    // Standard zero-lag 1080p60 / Photo live preview; keep PiP secondary lightweight when not recording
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
    lensStop: OpticalZoomStop
  ): Promise<void> {
    if (this.isOpeningStream) return;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.state.permissionError = 'Camera API unavailable in this WebView.';
      this.state.statusMessage = null;
      this.state.ready = false;
      this.emitState();
      return;
    }

    this.isOpeningStream = true;
    this.state.switchingCamera = true;
    this.state.statusMessage = 'Starting camera…';
    this.state.permissionError = null;
    this.emitState();

    this.stopVideoTracksOnly();

    const want4K =
      (this.state.captureMode === 'video' && this.state.videoResolution === '4k') ||
      (this.state.captureMode === 'photo' && this.state.photoQuality === '50MP');
    const width = want4K ? 3840 : 1920;
    const height = want4K ? 2160 : 1080;
    const fps =
      this.state.captureMode === 'video'
        ? this.state.videoResolution === '4k'
          ? 30
          : this.state.videoFps
        : 30;
    const facingIdeal: 'user' | 'environment' = facing === 'front' ? 'user' : 'environment';

    try {
      const candidates: MediaTrackConstraints[] = [];

      if (facing === 'back') {
        const enumerated = await this.lensManager.discoverLenses().catch(() => null);
        const opt = enumerated?.lensOptions.find((l) => l.stop === lensStop);
        if (opt?.deviceId) {
          candidates.push({
            deviceId: { ideal: opt.deviceId },
            width: { ideal: width },
            height: { ideal: height },
            frameRate: { ideal: fps, max: want4K ? 30 : 60 },
          });
        }
        candidates.push({
          facingMode: { ideal: facingIdeal },
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: fps, max: want4K ? 30 : 60 },
        });
      } else {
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

      if (!this.sharedAudioTrack || this.sharedAudioTrack.readyState !== 'live') {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            video: false,
            audio: {
              autoGainControl: true,
              noiseSuppression: false,
              echoCancellation: false,
            },
          });
          this.sharedAudioTrack = audioStream.getAudioTracks()[0] || null;
        } catch {
          this.sharedAudioTrack = null;
        }
      }

      if (this.video) {
        this.video.srcObject = stream;
        await this.video.play().catch(() => undefined);
      }

      if (facing === 'back') {
        await this.lensManager.discoverLenses().catch(() => undefined);
      }

      const track = stream.getVideoTracks()[0] ?? null;
      const detectedCaps = this.lensManager.inspectTrackCapabilities(track, facing);
      this.state.capabilities = detectedCaps;

      const targetZoom = facing === 'back' ? lensStop : 1;
      this.shaderZoom =
        facing === 'back'
          ? await this.lensManager.applyZoomToTrack(track, targetZoom, lensStop)
          : 1.0;

      // Notify clearly if user picked 0.5x on a device/WebView that doesn't expose a separate ultra-wide stream
      if (
        facing === 'back' &&
        lensStop === 0.5 &&
        !detectedCaps.hasSeparateUltraWideStream &&
        !detectedCaps.hasUltraWideZoom
      ) {
        this.onNotice?.('Ultra-Wide lens not exposed by WebView · Using widest 1x FOV');
      }

      // Sync persistent 'always' torch state on rear camera
      if (facing === 'back' && this.state.flashMode === 'always') {
        await this.lensManager.applyTorch(track, true);
      } else {
        await this.lensManager.applyTorch(track, false);
      }

      this.state.facing = facing;
      this.state.activeLensStop = facing === 'back' ? lensStop : 1;
      this.state.continuousZoom = targetZoom;
      if (!detectedCaps.supports50Mp && this.state.photoQuality === '50MP') {
        this.state.photoQuality = '12MP';
      }
      this.syncCanvasDimensionsForCurrentMode(false);
      this.lastRenderedVideoTime = -1;
      this.uniformsDirty = true;

      this.state.ready = true;
      this.state.permissionError = null;
      this.state.statusMessage = null;
      this.state.switchingCamera = false;
      this.emitState();

      this.startFrameLoop();
    } catch (err) {
      this.state.switchingCamera = false;
      this.state.ready = false;
      this.state.statusMessage = null;
      this.state.permissionError = describeCameraError(err);
      this.emitState();
    } finally {
      this.isOpeningStream = false;
    }
  }

  public retryCamera(): void {
    void this.openCameraStream(this.state.facing, this.state.activeLensStop);
  }

  /**
   * Frame-deduplicated zero-allocation GPU render step.
   * Only draws the secondary WebGL2 canvas when visible (PiP/Split) or actively recording Dual video!
   */
  private renderCurrentVideoFrame = (forceRedraw = false): void => {
    const vid = this.video;
    if (!vid || vid.readyState < 2) return;

    const vTime = vid.currentTime;
    if (!forceRedraw && !this.uniformsDirty && vTime === this.lastRenderedVideoTime) {
      return;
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
      this.state.hdrEnabled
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
    if (this.state.recording) return;
    const prevWas4k = this.state.captureMode === 'video' && this.state.videoResolution === '4k';
    this.state.captureMode = mode;
    const nextIs4k = mode === 'video' && this.state.videoResolution === '4k';
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();
    if (prevWas4k !== nextIs4k && this.state.ready) {
      void this.openCameraStream(this.state.facing, this.state.activeLensStop);
    }
  }

  public toggleDualEnabled(): void {
    if (this.state.recording) return;
    this.state.dualEnabled = !this.state.dualEnabled;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();
  }

  public setDualViewMode(mode: DualViewMode): void {
    this.state.dualViewMode = mode;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();
  }

  public setPrimaryAspect(aspect: CameraAspectRatio): void {
    if (this.state.recording) return;
    this.state.primaryAspect = aspect;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();
  }

  public setSecondaryAspect(aspect: CameraAspectRatio): void {
    if (this.state.recording) return;
    this.state.secondaryAspect = aspect;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();
  }

  public async setVideoResolution(res: VideoResolutionTier): Promise<void> {
    if (this.state.recording) return;
    if (res === '4k' && !this.state.capabilities.supports4K) {
      this.onNotice?.('4K unsupported on active camera · Using 1080p');
      return;
    }
    this.state.videoResolution = res;
    if (res === '4k' && this.state.videoFps === 60) {
      this.state.videoFps = 30;
    }
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();
    if (this.state.ready) {
      await this.openCameraStream(this.state.facing, this.state.activeLensStop);
    }
  }

  public async setVideoFps(fps: VideoFrameRateTier): Promise<void> {
    if (this.state.recording) return;
    if (fps === 60 && !this.state.capabilities.supports60Fps) {
      this.onNotice?.('60fps unsupported on active sensor · Using 30fps');
      return;
    }
    this.state.videoFps = fps;
    if (fps === 60 && this.state.videoResolution === '4k') {
      this.state.videoResolution = '1080p';
      this.onNotice?.('Switched to 1080p 60fps for smooth high-rate capture');
    }
    this.syncCanvasDimensionsForCurrentMode(false);
    this.emitState();
    if (this.state.ready) {
      await this.openCameraStream(this.state.facing, this.state.activeLensStop);
    }
  }

  public setPhotoQuality(q: PhotoQualityTier): void {
    if (q === '50MP' && !this.state.capabilities.supports50Mp) {
      this.onNotice?.('50MP available on rear main/tele sensors only');
      return;
    }
    this.state.photoQuality = q;
    this.emitState();
  }

  public setPhotoTimer(sec: SelfTimerSeconds): void {
    this.state.photoTimer = sec;
    this.emitState();
  }

  public setHdrEnabled(enabled: boolean): void {
    this.state.hdrEnabled = enabled;
    this.uniformsDirty = true;
    this.emitState();
  }

  public async flipCamera(): Promise<void> {
    if (this.state.recording || this.state.switchingCamera) return;
    const nextFacing = this.state.facing === 'back' ? 'front' : 'back';
    await this.openCameraStream(nextFacing, nextFacing === 'back' ? this.state.activeLensStop : 1);
  }

  public async selectLensStop(stop: OpticalZoomStop): Promise<void> {
    if (this.state.facing === 'front' || this.state.switchingCamera) {
      this.state.activeLensStop = stop;
      this.state.continuousZoom = stop;
      this.emitState();
      await this.openCameraStream('back', stop);
      return;
    }

    const enumerated = this.lensManager.getEnumerated();
    const prevOpt = enumerated.lensOptions.find((l) => l.stop === this.state.activeLensStop);
    const nextOpt = enumerated.lensOptions.find((l) => l.stop === stop);

    this.state.activeLensStop = stop;
    this.state.continuousZoom = stop;
    this.uniformsDirty = true;
    this.emitState();

    if (
      !this.state.recording &&
      nextOpt?.deviceId &&
      prevOpt?.deviceId &&
      nextOpt.deviceId !== prevOpt.deviceId
    ) {
      await this.openCameraStream('back', stop);
      return;
    }

    if (
      stop === 0.5 &&
      !this.state.capabilities.hasSeparateUltraWideStream &&
      !this.state.capabilities.hasUltraWideZoom
    ) {
      this.onNotice?.('Ultra-Wide lens not exposed by WebView · Using widest 1x FOV');
    }

    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    this.shaderZoom = await this.lensManager.applyZoomToTrack(track, stop, stop);
    this.uniformsDirty = true;
  }

  public async setContinuousZoom(zoom: number): Promise<void> {
    const minZ = this.state.capabilities.minZoom;
    const maxZ = this.state.capabilities.maxZoom;
    const clamped = Math.max(minZ, Math.min(maxZ, Math.round(zoom * 100) / 100));
    this.state.continuousZoom = clamped;

    const nearestStop: OpticalZoomStop =
      clamped < 0.85 ? 0.5 : clamped < 1.85 ? 1 : clamped < 4.2 ? 2 : clamped < 8.5 ? 5 : 10;
    this.state.activeLensStop = nearestStop;

    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    this.shaderZoom = await this.lensManager.applyZoomToTrack(track, clamped, nearestStop);
    this.uniformsDirty = true;
    this.emitState();
  }

  public setPipZoom(zoom: number): void {
    this.state.pipZoom = Math.max(1.0, Math.min(8.0, Math.round(zoom * 100) / 100));
    this.uniformsDirty = true;
    this.emitState();
  }

  /**
   * Cycles through the 4 requested Flash / Torch modes:
   * 1. off -> 2. capture (On While Capturing) -> 3. always (Flash Always) -> 4. auto (Flash Auto)
   */
  public async setFlashMode(next: FlashMode): Promise<FlashMode> {
    this.state.flashMode = next;
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    if (this.state.facing === 'back') {
      if (next === 'always') {
        const ok = await this.lensManager.applyTorch(track, true);
        if (!ok) this.onNotice?.('Hardware torch unavailable on active lens');
      } else if (!this.captureTorchActive) {
        await this.lensManager.applyTorch(track, false);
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
    if (this.state.facing !== 'back') return false;
    if (this.state.flashMode === 'capture') return true;
    if (this.state.flashMode === 'auto') {
      const lum = this.sampleSceneLuminance();
      return lum < 0.27;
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
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    const activateCaptureFlash = this.shouldActivateCaptureTorch();

    if (activateCaptureFlash) {
      this.captureTorchActive = true;
      await this.lensManager.applyTorch(track, true);
      await new Promise((r) => setTimeout(r, 95));
    }

    if (this.state.photoQuality === '50MP') {
      this.syncCanvasDimensionsForCurrentMode(true);
    }

    // Force fresh synchronous GPU render on required target(s) right before JPEG encode
    this.renderCurrentVideoFrame(true);
    this.onShutterFlash?.();

    const jpegQuality = this.state.photoQuality === '50MP' ? 0.99 : 0.96;
    const [blobPrimary, blobSecondary] = await Promise.all([
      canvasToJpeg(this.primaryCanvas, jpegQuality),
      this.state.dualEnabled
        ? canvasToJpeg(this.secondaryCanvas, jpegQuality)
        : Promise.resolve(undefined),
    ]);

    if (this.state.photoQuality === '50MP') {
      this.syncCanvasDimensionsForCurrentMode(false);
    }

    if (activateCaptureFlash) {
      this.captureTorchActive = false;
      if (this.state.flashMode !== 'always') {
        await this.lensManager.applyTorch(track, false);
      }
    }

    const aspectLabel = this.state.dualEnabled
      ? `${this.state.primaryAspect} + ${this.state.secondaryAspect}`
      : this.state.primaryAspect;

    const saved = await this.storageManager.saveCapture({
      type: 'photo',
      createdAt: Date.now(),
      presetName: this.state.activePresetName,
      lensLabel:
        this.state.facing === 'front'
          ? 'Front'
          : `${this.state.continuousZoom.toFixed(this.state.continuousZoom < 1 ? 1 : 1)}x · ${this.state.photoQuality}`,
      dualOutput: Boolean(this.state.dualEnabled && blobSecondary),
      aspectLabel,
      mimeType: 'image/jpeg',
      blob9x16: blobPrimary,
      blob16x9: blobSecondary,
    });

    this.onMediaSaved?.(saved);
  }

  private async startRecording(): Promise<void> {
    if (!this.primaryCanvas || !this.secondaryCanvas || typeof MediaRecorder === 'undefined') return;

    // Activate torch for duration of recording if Flash On While Capturing or Low-Light Auto
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    if (this.shouldActivateCaptureTorch()) {
      this.captureTorchActive = true;
      await this.lensManager.applyTorch(track, true);
    }

    this.state.recording = true;
    this.syncCanvasDimensionsForCurrentMode(false);
    this.renderCurrentVideoFrame(true);

    const { mimeType, bitrate4k, bitrate1080 } = selectHardwareMimeType();
    const bps = this.state.videoResolution === '4k' ? bitrate4k : bitrate1080;
    const fps = this.state.videoResolution === '4k' ? 30 : this.state.videoFps;

    this.chunksPrimary = [];
    this.chunksSecondary = [];

    const sPrimary = this.primaryCanvas.captureStream(fps);
    if (this.sharedAudioTrack && this.sharedAudioTrack.readyState === 'live') {
      sPrimary.addTrack(this.sharedAudioTrack.clone());
    }
    this.recPrimary = new MediaRecorder(sPrimary, { mimeType, videoBitsPerSecond: bps });
    this.recPrimary.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunksPrimary.push(e.data);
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
      this.recSecondary.start(500);
    } else {
      this.recSecondary = null;
    }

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

    // Turn off capture torch if activated by 'capture' or 'auto' mode
    if (this.captureTorchActive) {
      this.captureTorchActive = false;
      if (this.state.flashMode !== 'always') {
        const track = this.activeStream?.getVideoTracks()[0] ?? null;
        await this.lensManager.applyTorch(track, false);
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
      const saved = await this.storageManager.saveCapture({
        type: 'video',
        createdAt: Date.now(),
        presetName: this.state.activePresetName,
        lensLabel:
          this.state.facing === 'front'
            ? `Front · ${this.state.videoResolution.toUpperCase()}`
            : `${this.state.continuousZoom.toFixed(1)}x · ${this.state.videoResolution.toUpperCase()} ${this.state.videoFps}fps`,
        durationSec,
        dualOutput: dual,
        aspectLabel,
        mimeType,
        blob9x16: blobPrimary,
        blob16x9: blobSecondary,
      });
      this.onMediaSaved?.(saved);
    }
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
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('verlan:permissions-granted', this.handlePermissionsGranted);
    this.cancelFrameLoop();
    if (this.recordTimer !== null) {
      window.clearInterval(this.recordTimer);
      this.recordTimer = null;
    }
    if (this.luminanceTimer !== null) {
      window.clearInterval(this.luminanceTimer);
      this.luminanceTimer = null;
    }
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    if (track) {
      void this.lensManager.applyTorch(track, false);
    }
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
