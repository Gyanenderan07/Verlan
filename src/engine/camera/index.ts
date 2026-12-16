export {
  VerlanConcurrentCamera,
  queryHardwareCameraProfile,
  readCachedHardwareProfile,
} from './NativeConcurrentCamera';
export type {
  LensCategory,
  NativePhysicalLens,
  NativeVideoEncoderReport,
  HdrPipelineMode,
  NativeHdrCapabilitiesReport,
  NativeHardwareProfile,
  ThermalMemorySnapshot,
  VerlanConcurrentCameraPlugin,
} from './NativeConcurrentCamera';

export {
  computeEquivalentFocalMm,
  resolveRearOpticalStops,
  resolveActivePhysicalLens,
  buildZoomRulerScale,
  validateVideoConfigMatrix,
  resolvePhotoQualityOptions,
} from './PhysicalLensResolver';
export type {
  VerifiedLensStop,
  ZoomRulerScaleConfig,
  ResolvedZoomTarget,
  ValidatedVideoMatrix,
  PhotoResolutionOption,
} from './PhysicalLensResolver';

export {
  HdrCapabilityService,
  HdrVideoEffect,
  HdrPostProcessor,
  DEFAULT_ADAPTIVE_HDR_PARAMS,
} from './HdrServices';
export type { HdrRuntimeStatus, AdaptiveHdrParams } from './HdrServices';

export { CameraPerformanceMonitor } from './CameraPerformanceMonitor';
export type {
  PerformanceMetricsSnapshot,
  HardwareDiagnosticsReport,
} from './CameraPerformanceMonitor';

export {
  LensManager,
  DEFAULT_DETECTED_CAPABILITIES,
} from './LensManager';
export type {
  OpticalZoomStop,
  FlashMode,
  EnumeratedCameras,
  DetectedCameraCapabilities,
} from './LensManager';

export { WebGL2LutRenderer, getAspectDimensions } from './WebGL2LutRenderer';
export type {
  DualViewMode,
  CameraAspectRatio,
  SingleAspectMode,
  Lut3DPayload,
} from './WebGL2LutRenderer';

export { StorageGalleryManager } from './StorageGalleryManager';
export type { VerlanMediaItem } from './StorageGalleryManager';

export { DualCamController } from './DualCamController';
export type {
  CaptureMode,
  VideoResolutionTier,
  VideoFrameRateTier,
  PhotoQualityTier,
  SelfTimerSeconds,
  GridOverlayMode,
  DualCamEngineState,
} from './DualCamController';
