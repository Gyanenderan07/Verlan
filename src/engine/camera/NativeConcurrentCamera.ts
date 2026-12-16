import { Capacitor, registerPlugin } from '@capacitor/core';

export type LensCategory =
  | 'ultra-wide'
  | 'main-wide'
  | 'telephoto'
  | 'periscope'
  | 'front'
  | 'auxiliary';

export interface NativePhysicalLens {
  cameraId: string;
  parentLogicalId?: string | null;
  directlyOpenable?: boolean;
  isLogicalMultiCamera?: boolean;
  facing: 'back' | 'front' | 'external';
  lensType?: LensCategory;
  focalLengthMm: number;
  aperture: number;
  sensorWidthMm: number;
  sensorHeightMm?: number;
  equiv35mm: number;
  fovDegrees?: number;
  opticalZoomTier: number;
  minZoomRatio?: number;
  maxZoomRatio?: number;
  maxDigitalZoom: number;
  maxMegapixels?: number;
  standardMegapixels?: number;
  maxPhotoWidth?: number;
  maxPhotoHeight?: number;
  hasFlash: boolean;
  supports1080p30?: boolean;
  supports1080p60?: boolean;
  supports4k30?: boolean;
  supports4k60?: boolean;
  physicalSubIds?: string[];
}

export interface NativeVideoEncoderReport {
  hardwareAvc: boolean;
  hardwareHevc: boolean;
  hardwareHevc10Bit: boolean;
  encoderSupports1080p60: boolean;
  encoderSupports4k30: boolean;
  encoderSupports4k60: boolean;
  maxConcurrentInstances: number;
  supportsSimultaneousDual1080p: boolean;
  hardwareCodecs?: Array<{ name: string; mimeType: string }>;
}

export type HdrPipelineMode =
  | 'Hardware HDR'
  | 'Adaptive HDR Photo'
  | 'Software HDR Look'
  | 'SDR';

export interface NativeHdrCapabilitiesReport {
  hardwareVideoHdrSupported: boolean;
  hardwarePhotoHdrSupported: boolean;
  displayHdrCapable: boolean;
  supportedProfiles: string[];
  photoHdrMode: HdrPipelineMode;
  videoHdrMode: HdrPipelineMode;
}

export interface NativeHardwareProfile {
  isNativeAndroid: boolean;
  sdkInt?: number;
  manufacturer: string;
  deviceModel: string;
  isNothingCmf: boolean;
  concurrentCameraSupported: boolean;
  concurrentCameraPairs: string[][];
  availableCameraIds?: string[];
  physicalCameraIds?: string[];
  physicalLenses: NativePhysicalLens[];
  discoveryLatencyMs?: number;
  videoEncoders?: NativeVideoEncoderReport;
  hdrCapabilities?: NativeHdrCapabilitiesReport;
}

export interface ThermalMemorySnapshot {
  thermalStatus: 'nominal' | 'light' | 'moderate' | 'severe';
  thermalCode: number;
  availableRamMb: number;
  lowMemory: boolean;
}

export interface VerlanConcurrentCameraPlugin {
  getHardwareProfile(options?: { forceRefresh?: boolean }): Promise<NativeHardwareProfile>;
  setTorch(options: { cameraId?: string; enabled: boolean }): Promise<{ enabled: boolean }>;
  setWindowBrightness(options: { brightness: number }): Promise<{ applied: boolean; brightness?: number }>;
  getThermalAndMemoryState(): Promise<ThermalMemorySnapshot>;
  saveToMediaStore(options: {
    fileName: string;
    base64Data: string;
    mimeType: string;
    isVideo: boolean;
  }): Promise<{ saved: boolean; uri?: string }>;
  scanMediaFile(options: { path: string; mimeType: string }): Promise<{ scanned: boolean; uri?: string }>;
}

const PROFILE_CACHE_KEY = 'verlan_hw_profile_cache_v2';

const DEFAULT_WEB_PROFILE: NativeHardwareProfile = {
  isNativeAndroid: false,
  sdkInt: 0,
  manufacturer: typeof navigator !== 'undefined' ? navigator.vendor || 'Web' : 'Web',
  deviceModel:
    typeof navigator !== 'undefined' && /Nothing|CMF|A001|A015|Tetris/i.test(navigator.userAgent)
      ? 'Nothing CMF Phone 2 Pro'
      : 'Universal Camera Device',
  isNothingCmf:
    typeof navigator !== 'undefined' && /Nothing|CMF|A001|A015|Tetris/i.test(navigator.userAgent),
  concurrentCameraSupported: false,
  concurrentCameraPairs: [],
  availableCameraIds: [],
  physicalCameraIds: [],
  physicalLenses: [],
  discoveryLatencyMs: 0,
  videoEncoders: {
    hardwareAvc: true,
    hardwareHevc: false,
    hardwareHevc10Bit: false,
    encoderSupports1080p60: true,
    encoderSupports4k30: true,
    encoderSupports4k60: false,
    maxConcurrentInstances: 2,
    supportsSimultaneousDual1080p: true,
  },
  hdrCapabilities: {
    hardwareVideoHdrSupported: false,
    hardwarePhotoHdrSupported: false,
    displayHdrCapable: false,
    supportedProfiles: [],
    photoHdrMode: 'Adaptive HDR Photo',
    videoHdrMode: 'Software HDR Look',
  },
};

export const VerlanConcurrentCamera = registerPlugin<VerlanConcurrentCameraPlugin>(
  'VerlanConcurrentCamera',
  {
    web: () => ({
      async getHardwareProfile(): Promise<NativeHardwareProfile> {
        return DEFAULT_WEB_PROFILE;
      },
      async setTorch(options: { enabled: boolean }): Promise<{ enabled: boolean }> {
        return { enabled: options.enabled };
      },
      async setWindowBrightness(): Promise<{ applied: boolean }> {
        return { applied: false };
      },
      async getThermalAndMemoryState(): Promise<ThermalMemorySnapshot> {
        return {
          thermalStatus: 'nominal',
          thermalCode: 0,
          availableRamMb: 2048,
          lowMemory: false,
        };
      },
      async saveToMediaStore(): Promise<{ saved: boolean }> {
        return { saved: false };
      },
      async scanMediaFile(): Promise<{ scanned: boolean }> {
        return { scanned: false };
      },
    }),
  }
);

export function readCachedHardwareProfile(): NativeHardwareProfile | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as NativeHardwareProfile;
  } catch {
    return null;
  }
}

export async function queryHardwareCameraProfile(
  forceRefresh = false
): Promise<NativeHardwareProfile> {
  if (!forceRefresh) {
    const cached = readCachedHardwareProfile();
    if (cached && (!Capacitor.isNativePlatform() || cached.isNativeAndroid)) {
      // Refresh asynchronously in background so startup is instantaneous
      if (Capacitor.isNativePlatform()) {
        void VerlanConcurrentCamera.getHardwareProfile({ forceRefresh: false })
          .then((fresh) => {
            try {
              localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(fresh));
            } catch {
              // Ignore quota errors
            }
          })
          .catch(() => undefined);
      }
      return cached;
    }
  }

  try {
    if (Capacitor.isNativePlatform()) {
      const profile = await VerlanConcurrentCamera.getHardwareProfile({ forceRefresh });
      const merged: NativeHardwareProfile = {
        ...DEFAULT_WEB_PROFILE,
        ...profile,
        isNativeAndroid: Capacitor.getPlatform() === 'android',
      };
      try {
        localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(merged));
      } catch {
        // Ignore quota errors
      }
      return merged;
    }
  } catch {
    // Fallback cleanly to default web profile
  }
  return DEFAULT_WEB_PROFILE;
}
