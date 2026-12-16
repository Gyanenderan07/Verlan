import {
  NativeHardwareProfile,
  VerlanConcurrentCamera,
  queryHardwareCameraProfile,
} from './NativeConcurrentCamera';

export type OpticalZoomStop = 0.5 | 1 | 2 | 5 | 10;

/**
 * 4-Mode Flash / Torch Controller:
 * - 'off': Flash Off
 * - 'capture': Flash On While Capturing (activates during photo/video capture, turns off after)
 * - 'always': Flash Always (continuous torch while active)
 * - 'auto': Flash Auto (activates during capture automatically when scene luminance is low)
 */
export type FlashMode = 'off' | 'capture' | 'always' | 'auto';

export interface LensOption {
  stop: OpticalZoomStop;
  label: string;
  focalEquiv: string;
  specBadge: string;
  isOptical: boolean;
  available: boolean;
  deviceId?: string;
}

export interface DetectedCameraCapabilities {
  deviceModel: string;
  isNothingCmf: boolean;
  hasSeparateUltraWideStream: boolean;
  hasUltraWideZoom: boolean;
  hasTelephotoStream: boolean;
  minZoom: number;
  maxZoom: number;
  availableStops: OpticalZoomStop[];
  supports4K: boolean;
  supports60Fps: boolean;
  supports50Mp: boolean;
  supportsTorch: boolean;
  supportsHdr: boolean;
  maxSensorWidth: number;
  maxSensorHeight: number;
}

export const DEFAULT_DETECTED_CAPABILITIES: DetectedCameraCapabilities = {
  deviceModel: 'Universal Camera',
  isNothingCmf: false,
  hasSeparateUltraWideStream: false,
  hasUltraWideZoom: false,
  hasTelephotoStream: false,
  minZoom: 0.5,
  maxZoom: 10,
  availableStops: [0.5, 1, 2, 5, 10],
  supports4K: true,
  supports60Fps: true,
  supports50Mp: true,
  supportsTorch: true,
  supportsHdr: true,
  maxSensorWidth: 4096,
  maxSensorHeight: 3072,
};

export const BASE_LENS_STOPS: LensOption[] = [
  {
    stop: 0.5,
    label: '0.5x',
    focalEquiv: '13mm',
    specBadge: '8MP f/2.2 Ultra-Wide',
    isOptical: true,
    available: true,
  },
  {
    stop: 1,
    label: '1x',
    focalEquiv: '24mm',
    specBadge: '50MP f/1.88 Main Wide',
    isOptical: true,
    available: true,
  },
  {
    stop: 2,
    label: '2x',
    focalEquiv: '50mm',
    specBadge: '50MP f/1.85 Optical Tele',
    isOptical: true,
    available: true,
  },
  {
    stop: 5,
    label: '5x',
    focalEquiv: '120mm',
    specBadge: 'Hybrid Telephoto',
    isOptical: false,
    available: true,
  },
  {
    stop: 10,
    label: '10x',
    focalEquiv: '240mm',
    specBadge: 'Super-Res Tele',
    isOptical: false,
    available: true,
  },
];

export interface EnumeratedCameras {
  rearMainId?: string;
  rearUltraWideId?: string;
  rearTeleId?: string;
  frontId?: string;
  allVideoInputs: MediaDeviceInfo[];
  hardwareProfile: NativeHardwareProfile;
  lensOptions: LensOption[];
}

export class LensManager {
  private enumerated: EnumeratedCameras = {
    allVideoInputs: [],
    hardwareProfile: {
      isNativeAndroid: false,
      manufacturer: 'Universal',
      deviceModel: 'Universal Mobile Camera',
      isNothingCmf: false,
      concurrentCameraSupported: true,
      concurrentCameraPairs: [],
      physicalLenses: [],
    },
    lensOptions: [...BASE_LENS_STOPS],
  };

  public async discoverLenses(): Promise<EnumeratedCameras> {
    const hardwareProfile = await queryHardwareCameraProfile();
    let devices: MediaDeviceInfo[] = [];

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        devices = all.filter((d) => d.kind === 'videoinput');
      } catch {
        devices = [];
      }
    }

    const frontDevices = devices.filter((d) => /front|user|selfie|facing front/i.test(d.label));
    const backDevices = devices.filter((d) => !frontDevices.includes(d));

    let rearUltraWideId: string | undefined;
    let rearMainId: string | undefined;
    let rearTeleId: string | undefined;

    for (const dev of backDevices) {
      const lbl = dev.label.toLowerCase();
      if (/ultra|wide-angle|wide angle|0\.5|0\.6|camera2 2|back ultra/i.test(lbl) && !rearUltraWideId) {
        rearUltraWideId = dev.deviceId;
      } else if (/tele|zoom|2x|3x|camera2 3/i.test(lbl) && !rearTeleId) {
        rearTeleId = dev.deviceId;
      } else if (!rearMainId) {
        rearMainId = dev.deviceId;
      }
    }

    if (!rearMainId && backDevices.length > 0) {
      rearMainId = backDevices[0].deviceId;
    }

    // Match additional rear cameras using native Camera2 physical lens focal lengths if exposed
    if (!rearUltraWideId && backDevices.length >= 2) {
      const extraBack = backDevices.find((d) => d.deviceId !== rearMainId);
      const nativeHasUw = hardwareProfile.physicalLenses.some(
        (l) => l.facing === 'back' && l.equiv35mm <= 18.5
      );
      if (extraBack && (nativeHasUw || backDevices.length >= 2)) {
        rearUltraWideId = extraBack.deviceId;
      }
    }

    if (!rearTeleId && backDevices.length >= 3) {
      const thirdBack = backDevices.find(
        (d) => d.deviceId !== rearMainId && d.deviceId !== rearUltraWideId
      );
      if (thirdBack) rearTeleId = thirdBack.deviceId;
    }

    const frontId =
      frontDevices[0]?.deviceId ||
      (devices.length >= 2 ? devices.find((d) => d.deviceId !== rearMainId)?.deviceId : undefined);

    const lensOptions: LensOption[] = BASE_LENS_STOPS.map((preset) => {
      if (preset.stop === 0.5) {
        return {
          ...preset,
          deviceId: rearUltraWideId || rearMainId,
          available: true,
        };
      }
      if (preset.stop === 1) {
        return {
          ...preset,
          deviceId: rearMainId,
          available: true,
        };
      }
      return {
        ...preset,
        deviceId: rearTeleId || rearMainId,
        available: true,
      };
    });

    this.enumerated = {
      rearMainId,
      rearUltraWideId,
      rearTeleId,
      frontId,
      allVideoInputs: devices,
      hardwareProfile,
      lensOptions,
    };

    return this.enumerated;
  }

  public getEnumerated(): EnumeratedCameras {
    return this.enumerated;
  }

  /**
   * Dynamically inspects live MediaStreamTrack capabilities + native Camera2 profile
   * on startup and every camera/lens switch.
   */
  public inspectTrackCapabilities(
    track: MediaStreamTrack | null,
    facing: 'back' | 'front'
  ): DetectedCameraCapabilities {
    const hw = this.enumerated.hardwareProfile;
    const isCmf =
      hw.isNothingCmf ||
      (typeof navigator !== 'undefined' &&
        /Nothing|CMF|A001|A015|Tet|Pong|Pacman/i.test(navigator.userAgent));

    let caps: MediaTrackCapabilities = {};
    if (track && typeof track.getCapabilities === 'function') {
      try {
        caps = track.getCapabilities();
      } catch {
        caps = {};
      }
    }

    const nativeHasUw = hw.physicalLenses.some((l) => l.facing === 'back' && l.equiv35mm <= 18.5);
    const nativeHasTele = hw.physicalLenses.some((l) => l.facing === 'back' && l.equiv35mm >= 44);
    const nativeBackFlash = hw.physicalLenses.some((l) => l.facing === 'back' && l.hasFlash);

    const hasSeparateUltraWideStream =
      facing === 'back' && (Boolean(this.enumerated.rearUltraWideId) || nativeHasUw);
    const hasUltraWideZoom =
      facing === 'back' && typeof caps.zoom?.min === 'number' && caps.zoom.min < 0.95;
    const hasTelephotoStream =
      facing === 'back' && (Boolean(this.enumerated.rearTeleId) || nativeHasTele);

    const hwZoomMin = typeof caps.zoom?.min === 'number' ? caps.zoom.min : 1.0;
    const hwZoomMax = typeof caps.zoom?.max === 'number' ? caps.zoom.max : 1.0;

    const minZoom =
      facing === 'front'
        ? 1.0
        : hasSeparateUltraWideStream || hasUltraWideZoom
        ? Math.min(0.5, hwZoomMin)
        : 0.5; // Keep 0.5x selectable with transparent wide fallback notification if stream lacks UW

    // Nothing CMF Phone 2 Pro features 50MP 2x Optical Telephoto with up to 20x hybrid zoom
    const maxZoom =
      facing === 'front'
        ? Math.min(4, Math.max(2, hwZoomMax))
        : isCmf || hasTelephotoStream
        ? Math.max(20, hwZoomMax)
        : Math.max(10, hwZoomMax);

    const maxW = caps.width?.max || (facing === 'back' ? 4096 : 1920);
    const maxH = caps.height?.max || (facing === 'back' ? 3072 : 1080);
    const maxFps = caps.frameRate?.max || 60;

    const supports4K = facing === 'back' ? maxW >= 3200 || !caps.width?.max : maxW >= 3840;
    const supports60Fps = maxFps >= 50 || !caps.frameRate?.max;
    const supports50Mp =
      facing === 'back' && (isCmf || maxW >= 3840 || !caps.width?.max);
    const supportsTorch =
      facing === 'back' && (Boolean(caps.torch) || nativeBackFlash || hw.isNativeAndroid);

    const availableStops: OpticalZoomStop[] =
      facing === 'front'
        ? [1, 2]
        : maxZoom >= 10
        ? [0.5, 1, 2, 5, 10]
        : [0.5, 1, 2, 5];

    return {
      deviceModel: isCmf ? 'Nothing CMF Phone 2 Pro' : hw.deviceModel,
      isNothingCmf: isCmf,
      hasSeparateUltraWideStream,
      hasUltraWideZoom,
      hasTelephotoStream,
      minZoom,
      maxZoom,
      availableStops,
      supports4K,
      supports60Fps,
      supports50Mp,
      supportsTorch,
      supportsHdr: true,
      maxSensorWidth: maxW,
      maxSensorHeight: maxH,
    };
  }

  /**
   * Applies hardware zoom on the active video track and returns residual GPU shader zoom
   * so zoom from 0.5x up to 20x is butter-smooth at 60fps.
   */
  public async applyZoomToTrack(
    track: MediaStreamTrack | null,
    targetZoom: number,
    activeLensStop: OpticalZoomStop
  ): Promise<number> {
    const baseSensorZoom =
      activeLensStop === 0.5 && this.enumerated.rearUltraWideId
        ? 0.5
        : activeLensStop >= 2 && this.enumerated.rearTeleId
        ? 2.0
        : 1.0;

    if (!track || typeof track.getCapabilities !== 'function') {
      return Math.max(1.0, targetZoom / baseSensorZoom);
    }

    try {
      const caps = track.getCapabilities();
      if (caps.zoom && caps.zoom.max > (caps.zoom.min || 1)) {
        const desiredTrackZoom =
          caps.zoom.min < 0.95 && baseSensorZoom === 1.0
            ? targetZoom
            : Math.max(caps.zoom.min || 1.0, targetZoom / baseSensorZoom);
        const clampedHw = Math.max(
          caps.zoom.min || 1.0,
          Math.min(caps.zoom.max, desiredTrackZoom)
        );
        await track.applyConstraints({ advanced: [{ zoom: clampedHw }] });

        const achievedWorldZoom =
          caps.zoom.min < 0.95 && baseSensorZoom === 1.0
            ? clampedHw
            : baseSensorZoom * clampedHw;
        return Math.max(1.0, targetZoom / Math.max(0.1, achievedWorldZoom));
      }
    } catch {
      // Fallback cleanly to GPU shader zoom
    }

    return Math.max(1.0, targetZoom / baseSensorZoom);
  }

  public async applyTorch(track: MediaStreamTrack | null, enabled: boolean): Promise<boolean> {
    if (track && typeof track.getCapabilities === 'function') {
      try {
        const caps = track.getCapabilities();
        if (caps.torch) {
          await track.applyConstraints({ advanced: [{ torch: enabled }] });
          return true;
        }
      } catch {
        // Fall through to native Camera2 bridge
      }
    }
    try {
      const res = await VerlanConcurrentCamera.setTorch({ enabled });
      return Boolean(res.enabled === enabled);
    } catch {
      return false;
    }
  }

  public async applyFocusAndExposure(
    track: MediaStreamTrack | null,
    normX: number,
    normY: number,
    locked: boolean,
    ev: number
  ): Promise<void> {
    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities();
      const constraint: MediaTrackConstraintSet = {};

      if (caps.focusMode && caps.focusMode.length > 0) {
        const desiredFocus = locked ? 'manual' : 'continuous';
        if (caps.focusMode.includes(desiredFocus)) {
          constraint.focusMode = desiredFocus;
        } else if (caps.focusMode.includes('single-shot')) {
          constraint.focusMode = 'single-shot';
        }
      }

      if (caps.exposureMode && caps.exposureMode.length > 0) {
        const desiredExp = locked ? 'manual' : 'continuous';
        if (caps.exposureMode.includes(desiredExp)) {
          constraint.exposureMode = desiredExp;
        }
      }

      if (caps.exposureCompensation) {
        const { min, max } = caps.exposureCompensation;
        constraint.exposureCompensation = Math.max(min, Math.min(max, ev));
      }

      constraint.pointsOfInterest = [{ x: normX, y: normY }];

      if (Object.keys(constraint).length > 0) {
        await track.applyConstraints({ advanced: [constraint] });
      }
    } catch {
      // GPU shader EV compensation handles exposure visually on all devices
    }
  }
}
