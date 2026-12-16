import {
  HdrPipelineMode,
  NativeHardwareProfile,
  ThermalMemorySnapshot,
  VerlanConcurrentCamera,
} from './NativeConcurrentCamera';
import type { VerifiedLensStop } from './PhysicalLensResolver';

export interface PerformanceMetricsSnapshot {
  launchToInitMs: number;
  launchToFirstFrameMs: number;
  lastShutterResponseMs: number;
  lastPhotoSaveMs: number;
  lastLensSwitchMs: number;
  lastRecordingStartMs: number;
  measuredPreviewFps: number;
  requestedRecordingFps: number;
  measuredRecordingFps: number;
  droppedFrames: number;
  jsHeapUsedMb: number;
  availableSystemRamMb: number;
  thermalStatus: 'nominal' | 'light' | 'moderate' | 'severe';
}

export interface HardwareDiagnosticsReport {
  manufacturer: string;
  deviceModel: string;
  sdkInt: number;
  availableCameraIds: string[];
  physicalCameraIds: string[];
  detectedLenses: Array<{
    id: string;
    facing: string;
    type: string;
    nativeFocalMm: number;
    equivFocalMm: number;
    zoomRange: string;
    maxMp: number;
    hasFlash: boolean;
    directlyOpenable: boolean;
  }>;
  resolvedOpticalStops: VerifiedLensStop[];
  supportedPhotoResolutions: string[];
  supportedVideoModes: string[];
  supportedHdrProfiles: string[];
  activeHdrMode: HdrPipelineMode;
  activeWebDeviceId: string;
  activePhysicalCameraId: string;
  activeEncoderMime: string;
  metrics: PerformanceMetricsSnapshot;
}

/**
 * Zero-React-overhead camera telemetry & hardware diagnostics service.
 * Records frame timestamps and latencies in primitive fields without triggering UI re-renders.
 */
export class CameraPerformanceMonitor {
  private readonly appBootMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  private initCompletedMs = 0;
  private firstFrameMs = 0;
  private lastShutterMs = 0;
  private lastPhotoSaveMs = 0;
  private lastLensSwitchMs = 0;
  private lastRecordStartMs = 0;

  private frameCountWindow = 0;
  private windowStartMs = 0;
  private measuredPreviewFps = 0;
  private lastFrameTimestampMs = 0;
  private droppedFrames = 0;

  private requestedRecFps = 30;
  private recFramesEncoded = 0;
  private recStartTimestampMs = 0;
  private measuredRecFps = 0;

  private thermalCache: ThermalMemorySnapshot = {
    thermalStatus: 'nominal',
    thermalCode: 0,
    availableRamMb: 0,
    lowMemory: false,
  };

  public markInitialized(): void {
    if (this.initCompletedMs === 0) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.initCompletedMs = Math.max(1, Math.round(now - this.appBootMs));
    }
  }

  public recordPreviewFrame(nowMs: number, expectedFps: number): void {
    if (this.firstFrameMs === 0) {
      this.firstFrameMs = Math.max(1, Math.round(nowMs - this.appBootMs));
    }

    if (this.lastFrameTimestampMs > 0) {
      const dt = nowMs - this.lastFrameTimestampMs;
      const expectedBudget = 1000 / Math.max(24, expectedFps);
      if (dt > expectedBudget * 2.2 && dt < 2000) {
        this.droppedFrames += Math.min(5, Math.floor(dt / expectedBudget) - 1);
      }
    }
    this.lastFrameTimestampMs = nowMs;

    if (this.windowStartMs === 0) {
      this.windowStartMs = nowMs;
      this.frameCountWindow = 1;
      return;
    }

    this.frameCountWindow += 1;
    const span = nowMs - this.windowStartMs;
    if (span >= 1000) {
      this.measuredPreviewFps = Math.round((this.frameCountWindow * 1000) / span);
      this.windowStartMs = nowMs;
      this.frameCountWindow = 0;
    }

    if (this.recStartTimestampMs > 0) {
      this.recFramesEncoded += 1;
      const recSpan = nowMs - this.recStartTimestampMs;
      if (recSpan >= 500) {
        this.measuredRecFps = Math.min(
          this.requestedRecFps,
          Math.round((this.recFramesEncoded * 1000) / recSpan)
        );
      }
    }
  }

  public markRecordingStarted(requestedFps: number, startupLatencyMs: number): void {
    this.requestedRecFps = requestedFps;
    this.lastRecordStartMs = Math.round(startupLatencyMs);
    this.recStartTimestampMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.recFramesEncoded = 0;
    this.measuredRecFps = requestedFps;
  }

  public markRecordingStopped(): void {
    this.recStartTimestampMs = 0;
  }

  public recordShutterLatency(shutterMs: number, saveMs: number): void {
    this.lastShutterMs = Math.round(shutterMs);
    this.lastPhotoSaveMs = Math.round(saveMs);
  }

  public recordLensSwitchLatency(durationMs: number): void {
    this.lastLensSwitchMs = Math.round(durationMs);
  }

  public async pollThermalState(): Promise<ThermalMemorySnapshot> {
    try {
      this.thermalCache = await VerlanConcurrentCamera.getThermalAndMemoryState();
    } catch {
      // Keep last cached snapshot
    }
    return this.thermalCache;
  }

  public getMetricsSnapshot(): PerformanceMetricsSnapshot {
    let jsHeapMb = 0;
    if (typeof performance !== 'undefined' && 'memory' in performance) {
      const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
      if (mem?.usedJSHeapSize) {
        jsHeapMb = Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
      }
    }

    return {
      launchToInitMs: this.initCompletedMs,
      launchToFirstFrameMs: this.firstFrameMs,
      lastShutterResponseMs: this.lastShutterMs,
      lastPhotoSaveMs: this.lastPhotoSaveMs,
      lastLensSwitchMs: this.lastLensSwitchMs,
      lastRecordingStartMs: this.lastRecordStartMs,
      measuredPreviewFps: this.measuredPreviewFps,
      requestedRecordingFps: this.requestedRecFps,
      measuredRecordingFps: this.measuredRecFps,
      droppedFrames: this.droppedFrames,
      jsHeapUsedMb: jsHeapMb,
      availableSystemRamMb: this.thermalCache.availableRamMb,
      thermalStatus: this.thermalCache.thermalStatus,
    };
  }

  public buildDiagnosticsReport(params: {
    profile: NativeHardwareProfile;
    resolvedStops: VerifiedLensStop[];
    photoResolutions: string[];
    videoModes: string[];
    activeHdrMode: HdrPipelineMode;
    activeWebDeviceId: string;
    activePhysicalCameraId: string;
    activeEncoderMime: string;
  }): HardwareDiagnosticsReport {
    const { profile } = params;
    return {
      manufacturer: profile.manufacturer,
      deviceModel: profile.deviceModel,
      sdkInt: profile.sdkInt || 0,
      availableCameraIds: profile.availableCameraIds || [],
      physicalCameraIds: profile.physicalCameraIds || [],
      detectedLenses: profile.physicalLenses.map((l) => ({
        id: l.cameraId,
        facing: l.facing,
        type: l.lensType || 'unknown',
        nativeFocalMm: Math.round(l.focalLengthMm * 100) / 100,
        equivFocalMm: Math.round(l.equiv35mm),
        zoomRange: `${(l.minZoomRatio ?? 1).toFixed(1)}x–${(l.maxZoomRatio ?? l.maxDigitalZoom).toFixed(1)}x`,
        maxMp: l.maxMegapixels || 12,
        hasFlash: l.hasFlash,
        directlyOpenable: l.directlyOpenable !== false,
      })),
      resolvedOpticalStops: params.resolvedStops,
      supportedPhotoResolutions: params.photoResolutions,
      supportedVideoModes: params.videoModes,
      supportedHdrProfiles: profile.hdrCapabilities?.supportedProfiles || [],
      activeHdrMode: params.activeHdrMode,
      activeWebDeviceId: params.activeWebDeviceId || 'default',
      activePhysicalCameraId: params.activePhysicalCameraId || 'unobservable (WebView logical)',
      activeEncoderMime: params.activeEncoderMime || 'video/mp4 (H.264/AVC)',
      metrics: this.getMetricsSnapshot(),
    };
  }
}
