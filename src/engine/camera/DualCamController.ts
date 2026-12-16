import { FlashMode, LensManager, OpticalZoomStop } from './LensManager';
import { StorageGalleryManager, VerlanMediaItem } from './StorageGalleryManager';
import {
  DualViewMode,
  Lut3DPayload,
  SingleAspectMode,
  WebGL2LutRenderer,
} from './WebGL2LutRenderer';

export type CaptureMode = 'photo' | 'video';
export type VideoQualityPreset = '4k30' | '1080p60';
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
  singleAspect: SingleAspectMode;
  qualityPreset: VideoQualityPreset;
  activeLensStop: OpticalZoomStop;
  flashMode: FlashMode;
  ev: number;
  naturalColor: boolean;
  lutIntensity: number;
  activePresetName: string;
  recording: boolean;
  paused: boolean;
  recordingSeconds: number;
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
        return { mimeType: mime, bitrate4k: 28_000_000, bitrate1080: 20_000_000 };
      }
    }
  }
  return { mimeType: 'video/webm', bitrate4k: 24_000_000, bitrate1080: 18_000_000 };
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
      // If permission is explicitly denied, stop retrying lower constraints immediately
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        throw err;
      }
    }
  }
  // Final universal fallback: let the OS pick any working camera
  return navigator.mediaDevices.getUserMedia({ video: true, audio: false }).catch((finalErr) => {
    throw lastError || finalErr;
  });
}

export class DualCamController {
  public readonly lensManager = new LensManager();
  public readonly renderer = new WebGL2LutRenderer();
  public readonly storageManager = new StorageGalleryManager();

  private video: HTMLVideoElement | null = null;
  private canvas9x16: HTMLCanvasElement | null = null;
  private canvas16x9: HTMLCanvasElement | null = null;

  private activeStream: MediaStream | null = null;
  private sharedAudioTrack: MediaStreamTrack | null = null;

  private rec9x16: MediaRecorder | null = null;
  private rec16x9: MediaRecorder | null = null;
  private chunks9x16: Blob[] = [];
  private chunks16x9: Blob[] = [];
  private recordStartMs = 0;
  private pausedAccumMs = 0;
  private pauseStartMs = 0;
  private recordTimer: number | null = null;

  private rvfcHandle: number | null = null;
  private rafHandle: number | null = null;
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
    singleAspect: '9:16',
    qualityPreset: '1080p60',
    activeLensStop: 1,
    flashMode: 'off',
    ev: 0,
    naturalColor: true,
    lutIntensity: 0.85,
    activePresetName: 'Nothing Classic',
    recording: false,
    paused: false,
    recordingSeconds: 0,
  };

  private onStateChange?: (snap: DualCamEngineState) => void;
  private onMediaSaved?: (item: VerlanMediaItem) => void;
  private onShutterFlash?: () => void;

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
  }): void {
    this.onStateChange = cb.onStateChange;
    this.onMediaSaved = cb.onMediaSaved;
    this.onShutterFlash = cb.onShutterFlash;
    this.emitState();
  }

  private emitState(): void {
    this.onStateChange?.({ ...this.state });
  }

  public async mount(
    canvas9x16: HTMLCanvasElement,
    canvas16x9: HTMLCanvasElement,
    initialLut: Lut3DPayload
  ): Promise<void> {
    this.isMounted = true;
    this.canvas9x16 = canvas9x16;
    this.canvas16x9 = canvas16x9;

    // IMPORTANT: Attach hidden <video> to DOM so Android WebView actively decodes frames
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

    this.renderer.initializeTargets(canvas9x16, canvas16x9);
    this.applyTargetResolutions();
    this.renderer.setLut(initialLut);

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('verlan:permissions-granted', this.handlePermissionsGranted);

    await this.openCameraStream(this.state.facing, this.state.activeLensStop);
    this.startFrameLoop();
  }

  private applyTargetResolutions(): void {
    this.renderer.setTargetSizes(1080, 1920);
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

    const width = this.state.qualityPreset === '4k30' ? 3840 : 1920;
    const height = this.state.qualityPreset === '4k30' ? 2160 : 1080;
    const fps = this.state.qualityPreset === '1080p60' ? 60 : 30;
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
            frameRate: { ideal: fps },
          });
        }
        candidates.push({
          facingMode: { ideal: facingIdeal },
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: fps },
        });
      } else {
        candidates.push({
          facingMode: { ideal: facingIdeal },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        });
      }

      // Relaxed HD fallback & bare facingMode fallback for universal Android hardware compatibility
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

      // Acquire single shared crisp ambient audio track once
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
      this.shaderZoom =
        facing === 'back'
          ? await this.lensManager.applyZoomToTrack(track, lensStop, lensStop)
          : 1.0;

      if (this.state.flashMode === 'torch' && facing === 'back') {
        await this.lensManager.applyTorch(track, true);
      }

      this.state.facing = facing;
      this.state.activeLensStop = facing === 'back' ? lensStop : 1;
      this.state.ready = true;
      this.state.permissionError = null;
      this.state.statusMessage = null;
      this.state.switchingCamera = false;
      this.emitState();

      // Restart frame loop cleanly bound to active video element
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

  private renderCurrentVideoFrame = (): void => {
    const vid = this.video;
    if (!vid || vid.readyState < 2) return;

    const needPortrait = this.state.dualEnabled || this.state.singleAspect === '9:16';
    const needLandscape = this.state.dualEnabled || this.state.singleAspect === '16:9';

    this.renderer.drawTargets(
      vid,
      needPortrait,
      needLandscape,
      this.shaderZoom,
      this.state.ev,
      this.state.lutIntensity,
      this.state.facing === 'front',
      this.state.naturalColor
    );
  };

  private startFrameLoop(): void {
    this.cancelFrameLoop();

    const vid = this.video;
    if (vid && typeof vid.requestVideoFrameCallback === 'function') {
      const onVideoFrame = () => {
        if (!this.isMounted) return;
        this.renderCurrentVideoFrame();
        if (this.video && typeof this.video.requestVideoFrameCallback === 'function') {
          this.rvfcHandle = this.video.requestVideoFrameCallback(onVideoFrame);
        }
      };
      this.rvfcHandle = vid.requestVideoFrameCallback(onVideoFrame);
      return;
    }

    const onRaf = () => {
      if (!this.isMounted) return;
      this.renderCurrentVideoFrame();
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
    this.state.captureMode = mode;
    this.emitState();
  }

  public toggleDualEnabled(): void {
    if (this.state.recording) return;
    this.state.dualEnabled = !this.state.dualEnabled;
    this.emitState();
  }

  public setDualViewMode(mode: DualViewMode): void {
    this.state.dualViewMode = mode;
    this.emitState();
  }

  public setSingleAspect(aspect: SingleAspectMode): void {
    if (this.state.recording) return;
    this.state.singleAspect = aspect;
    this.emitState();
  }

  public async setQualityPreset(preset: VideoQualityPreset): Promise<void> {
    if (this.state.recording) return;
    this.state.qualityPreset = preset;
    this.applyTargetResolutions();
    this.emitState();
    await this.openCameraStream(this.state.facing, this.state.activeLensStop);
  }

  public async flipCamera(): Promise<void> {
    if (this.state.recording || this.state.switchingCamera) return;
    const nextFacing = this.state.facing === 'back' ? 'front' : 'back';
    await this.openCameraStream(nextFacing, nextFacing === 'back' ? this.state.activeLensStop : 1);
  }

  public async selectLensStop(stop: OpticalZoomStop): Promise<void> {
    if (this.state.facing === 'front' || this.state.switchingCamera) {
      this.state.activeLensStop = stop;
      this.emitState();
      await this.openCameraStream('back', stop);
      return;
    }

    const enumerated = this.lensManager.getEnumerated();
    const prevOpt = enumerated.lensOptions.find((l) => l.stop === this.state.activeLensStop);
    const nextOpt = enumerated.lensOptions.find((l) => l.stop === stop);

    this.state.activeLensStop = stop;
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

    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    this.shaderZoom = await this.lensManager.applyZoomToTrack(track, stop, stop);
  }

  public async cycleFlash(): Promise<FlashMode> {
    const order: FlashMode[] = ['off', 'auto', 'on'];
    const idx = (order.indexOf(this.state.flashMode) + 1) % order.length;
    const next = order[idx];
    this.state.flashMode = next;
    this.emitState();
    return next;
  }

  public setEv(ev: number): void {
    this.state.ev = Math.max(-2.0, Math.min(2.0, Math.round(ev * 20) / 20));
    this.emitState();
  }

  public async tapToFocus(normX: number, normY: number): Promise<void> {
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    await this.lensManager.applyFocusAndExposure(track, normX, normY, false, this.state.ev);
  }

  public setNaturalColor(enabled: boolean): void {
    this.state.naturalColor = enabled;
    this.emitState();
  }

  public applyLut(name: string, lut: Lut3DPayload, intensity?: number): void {
    this.state.activePresetName = name;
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

  public async triggerShutter(): Promise<void> {
    if (!this.state.ready) return;
    if (this.state.recording) {
      await this.stopRecording();
      return;
    }
    if (this.state.captureMode === 'photo') {
      await this.capturePhoto();
    } else {
      this.startRecording();
    }
  }

  private async capturePhoto(): Promise<void> {
    if (!this.canvas9x16 || !this.canvas16x9) return;
    const track = this.activeStream?.getVideoTracks()[0] ?? null;
    const pulseFlash =
      this.state.facing === 'back' &&
      (this.state.flashMode === 'on' || this.state.flashMode === 'auto');

    if (pulseFlash) {
      await this.lensManager.applyTorch(track, true);
      await new Promise((r) => setTimeout(r, 80));
    }

    this.renderCurrentVideoFrame();
    this.onShutterFlash?.();

    const want9 = this.state.dualEnabled || this.state.singleAspect === '9:16';
    const want16 = this.state.dualEnabled || this.state.singleAspect === '16:9';

    const [blob9x16, blob16x9] = await Promise.all([
      want9 ? canvasToJpeg(this.canvas9x16, 0.96) : Promise.resolve(undefined),
      want16 ? canvasToJpeg(this.canvas16x9, 0.96) : Promise.resolve(undefined),
    ]);

    if (pulseFlash) {
      await this.lensManager.applyTorch(track, false);
    }

    const saved = await this.storageManager.saveCapture({
      type: 'photo',
      createdAt: Date.now(),
      presetName: this.state.activePresetName,
      lensLabel: this.state.facing === 'front' ? 'Front' : `${this.state.activeLensStop}x`,
      dualOutput: Boolean(want9 && want16),
      aspectLabel: want9 && want16 ? '9:16 + 16:9' : want9 ? '9:16' : '16:9',
      mimeType: 'image/jpeg',
      blob9x16,
      blob16x9,
    });

    this.onMediaSaved?.(saved);
  }

  private startRecording(): void {
    if (!this.canvas9x16 || !this.canvas16x9 || typeof MediaRecorder === 'undefined') return;

    const { mimeType, bitrate4k, bitrate1080 } = selectHardwareMimeType();
    const bps = this.state.qualityPreset === '4k30' ? bitrate4k : bitrate1080;
    const fps = this.state.qualityPreset === '1080p60' ? 60 : 30;

    const want9 = this.state.dualEnabled || this.state.singleAspect === '9:16';
    const want16 = this.state.dualEnabled || this.state.singleAspect === '16:9';

    this.chunks9x16 = [];
    this.chunks16x9 = [];

    if (want9) {
      const s9 = this.canvas9x16.captureStream(fps);
      if (this.sharedAudioTrack && this.sharedAudioTrack.readyState === 'live') {
        s9.addTrack(this.sharedAudioTrack.clone());
      }
      this.rec9x16 = new MediaRecorder(s9, { mimeType, videoBitsPerSecond: bps });
      this.rec9x16.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks9x16.push(e.data);
      };
      this.rec9x16.start(500);
    } else {
      this.rec9x16 = null;
    }

    if (want16) {
      const s16 = this.canvas16x9.captureStream(fps);
      if (this.sharedAudioTrack && this.sharedAudioTrack.readyState === 'live') {
        s16.addTrack(this.sharedAudioTrack.clone());
      }
      this.rec16x9 = new MediaRecorder(s16, { mimeType, videoBitsPerSecond: bps });
      this.rec16x9.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks16x9.push(e.data);
      };
      this.rec16x9.start(500);
    } else {
      this.rec16x9 = null;
    }

    this.recordStartMs = Date.now();
    this.pausedAccumMs = 0;
    this.state.recording = true;
    this.state.paused = false;
    this.state.recordingSeconds = 0;
    this.emitState();

    this.recordTimer = window.setInterval(() => {
      if (!this.state.paused && this.state.recording) {
        const elapsed = Date.now() - this.recordStartMs - this.pausedAccumMs;
        this.state.recordingSeconds = Math.max(0, Math.floor(elapsed / 1000));
        this.emitState();
      }
    }, 300);
  }

  public togglePauseRecording(): void {
    if (!this.state.recording) return;
    if (!this.state.paused) {
      if (this.rec9x16?.state === 'recording') this.rec9x16.pause();
      if (this.rec16x9?.state === 'recording') this.rec16x9.pause();
      this.pauseStartMs = Date.now();
      this.state.paused = true;
    } else {
      if (this.rec9x16?.state === 'paused') this.rec9x16.resume();
      if (this.rec16x9?.state === 'paused') this.rec16x9.resume();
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
    const r9 = this.rec9x16;
    const r16 = this.rec16x9;
    const mimeType = r9?.mimeType || r16?.mimeType || 'video/webm';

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

    const [blob9x16, blob16x9] = await Promise.all([
      finishRec(r9, this.chunks9x16),
      finishRec(r16, this.chunks16x9),
    ]);

    this.rec9x16 = null;
    this.rec16x9 = null;
    this.chunks9x16 = [];
    this.chunks16x9 = [];
    this.state.recording = false;
    this.state.paused = false;
    this.state.recordingSeconds = 0;
    this.emitState();

    if (blob9x16 || blob16x9) {
      const dual = Boolean(blob9x16 && blob16x9);
      const saved = await this.storageManager.saveCapture({
        type: 'video',
        createdAt: Date.now(),
        presetName: this.state.activePresetName,
        lensLabel: this.state.facing === 'front' ? 'Front' : `${this.state.activeLensStop}x`,
        durationSec,
        dualOutput: dual,
        aspectLabel: dual ? '9:16 + 16:9' : blob9x16 ? '9:16' : '16:9',
        mimeType,
        blob9x16,
        blob16x9,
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
