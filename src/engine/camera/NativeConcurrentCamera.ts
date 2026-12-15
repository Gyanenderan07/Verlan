import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativePhysicalLens {
  cameraId: string;
  facing: 'back' | 'front' | 'external';
  focalLengthMm: number;
  aperture: number;
  sensorWidthMm: number;
  equiv35mm: number;
  opticalZoomTier: number;
  maxDigitalZoom: number;
  hasFlash: boolean;
}

export interface NativeHardwareProfile {
  isNativeAndroid: boolean;
  manufacturer: string;
  deviceModel: string;
  isNothingCmf: boolean;
  concurrentCameraSupported: boolean;
  concurrentCameraPairs: string[][];
  physicalLenses: NativePhysicalLens[];
}

export interface VerlanConcurrentCameraPlugin {
  getHardwareProfile(): Promise<NativeHardwareProfile>;
  setTorch(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  scanMediaFile(options: { path: string; mimeType: string }): Promise<{ scanned: boolean; uri?: string }>;
}

const DEFAULT_WEB_PROFILE: NativeHardwareProfile = {
  isNativeAndroid: false,
  manufacturer: typeof navigator !== 'undefined' ? navigator.vendor || 'Web' : 'Web',
  deviceModel:
    typeof navigator !== 'undefined' && /Nothing|CMF|A001|A015|Pong|Pacman|Tetris/i.test(navigator.userAgent)
      ? 'Nothing CMF Phone 2 Pro'
      : 'Universal WebGL2 Device',
  isNothingCmf:
    typeof navigator !== 'undefined' && /Nothing|CMF|A001|A015/i.test(navigator.userAgent),
  concurrentCameraSupported: true,
  concurrentCameraPairs: [],
  physicalLenses: [],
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
      async scanMediaFile(): Promise<{ scanned: boolean }> {
        return { scanned: false };
      },
    }),
  }
);

export async function queryHardwareCameraProfile(): Promise<NativeHardwareProfile> {
  try {
    if (Capacitor.isNativePlatform()) {
      const profile = await VerlanConcurrentCamera.getHardwareProfile();
      return {
        ...DEFAULT_WEB_PROFILE,
        ...profile,
        isNativeAndroid: Capacitor.getPlatform() === 'android',
      };
    }
  } catch {
    // Fallback cleanly if native plugin not yet bound
  }
  return DEFAULT_WEB_PROFILE;
}
