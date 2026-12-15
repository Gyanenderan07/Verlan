import {
  NativeHardwareProfile,
  VerlanConcurrentCamera,
  queryHardwareCameraProfile,
} from './NativeConcurrentCamera';

export type OpticalZoomStop = 0.5 | 1 | 2 | 5 | 10;

export interface LensOption {
  stop: OpticalZoomStop;
  label: string;
  focalEquiv: string;
  specBadge: string;
  isOptical: boolean;
  deviceId?: string;
  hardwareZoomMultiplier: number;
  shaderZoomMultiplier: number;
}

export type FlashMode = 'off' | 'auto' | 'on' | 'torch';

/**
 * Nothing CMF Phone 2 Pro Optical Architecture Reference:
 * - 0.5x Ultra-Wide: 8MP f/2.2 120° FOV (13mm equiv)
 * - 1x Main Wide: 50MP f/1.88 Samsung GN9 1/1.57" (24mm equiv)
 * - 2x Optical Telephoto: 50MP f/1.85 Optical Telephoto (50mm equiv)
 * - 5x / 10x Hybrid Super-Res Zoom (120mm / 240mm equiv)
 */
export const NOTHING_CMF2_PRO_LENS_STOPS: LensOption[] = [
  {
    stop: 0.5,
    label: '0.5x',
    focalEquiv: '13mm',
    specBadge: '8MP f/2.2 120° Ultra-Wide',
    isOptical: true,
    hardwareZoomMultiplier: 1.0,
    shaderZoomMultiplier: 1.0,
  },
  {
    stop: 1,
    label: '1x',
    focalEquiv: '24mm',
    specBadge: '50MP f/1.88 GN9 Main Wide',
    isOptical: true,
    hardwareZoomMultiplier: 1.0,
    shaderZoomMultiplier: 1.0,
  },
  {
    stop: 2,
    label: '2x',
    focalEquiv: '50mm',
    specBadge: '50MP f/1.85 Optical Tele',
    isOptical: true,
    hardwareZoomMultiplier: 2.0,
    shaderZoomMultiplier: 1.0,
  },
  {
    stop: 5,
    label: '5x',
    focalEquiv: '120mm',
    specBadge: 'Hybrid Optical Matrix',
    isOptical: false,
    hardwareZoomMultiplier: 5.0,
    shaderZoomMultiplier: 1.0,
  },
  {
    stop: 10,
    label: '10x',
    focalEquiv: '240mm',
    specBadge: 'Max Hybrid Tele',
    isOptical: false,
    hardwareZoomMultiplier: 10.0,
    shaderZoomMultiplier: 1.0,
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
      deviceModel: 'Nothing CMF Phone 2 Pro Profile',
      isNothingCmf: false,
      concurrentCameraSupported: true,
      concurrentCameraPairs: [],
      physicalLenses: [],
    },
    lensOptions: [...NOTHING_CMF2_PRO_LENS_STOPS],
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
      if (/ultra|wide angle|0\.5|0\.6|camera2 2|back ultra/i.test(lbl) && !rearUltraWideId) {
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
    if (!rearUltraWideId && backDevices.length >= 2) {
      // Many Android Camera2 WebViews expose [0]=Main Back, [1]=Front, [2]=Ultra-Wide, [3]=Telephoto
      const secondBack = backDevices.find((d) => d.deviceId !== rearMainId);
      if (secondBack) rearUltraWideId = secondBack.deviceId;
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

    const lensOptions: LensOption[] = NOTHING_CMF2_PRO_LENS_STOPS.map((preset) => {
      if (preset.stop === 0.5) {
        return {
          ...preset,
          deviceId: rearUltraWideId || rearMainId,
          // If no separate 0.5x deviceId is exposed in WebView, keep hardware zoom at min (1.0)
          hardwareZoomMultiplier: 1.0,
          shaderZoomMultiplier: 1.0,
        };
      }
      if (preset.stop === 1) {
        return {
          ...preset,
          deviceId: rearMainId,
          hardwareZoomMultiplier: 1.0,
          shaderZoomMultiplier: 1.0,
        };
      }
      if (preset.stop === 2) {
        return {
          ...preset,
          deviceId: rearTeleId || rearMainId,
          hardwareZoomMultiplier: rearTeleId ? 1.0 : 2.0,
          shaderZoomMultiplier: 1.0,
        };
      }
      if (preset.stop === 5) {
        return {
          ...preset,
          deviceId: rearTeleId || rearMainId,
          hardwareZoomMultiplier: rearTeleId ? 2.5 : 5.0,
          shaderZoomMultiplier: 1.0,
        };
      }
      return {
        ...preset,
        deviceId: rearTeleId || rearMainId,
        hardwareZoomMultiplier: rearTeleId ? 5.0 : 10.0,
        shaderZoomMultiplier: 1.0,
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
   * Applies optical/hardware zoom to the active MediaStreamTrack and returns the residual
   * GPU shader zoom factor so any zoom level from 0.5x to 10x is butter-smooth at 60fps.
   */
  public async applyZoomToTrack(
    track: MediaStreamTrack | null,
    targetZoom: number,
    activeLensStop: OpticalZoomStop
  ): Promise<number> {
    const effectiveRatio =
      activeLensStop === 0.5 && this.enumerated.rearUltraWideId
        ? Math.max(1.0, targetZoom / 0.5)
        : activeLensStop >= 2 && this.enumerated.rearTeleId
        ? Math.max(1.0, targetZoom / 2.0)
        : Math.max(1.0, targetZoom);

    if (!track || typeof track.getCapabilities !== 'function') {
      return effectiveRatio;
    }

    try {
      const caps = track.getCapabilities();
      if (caps.zoom && caps.zoom.max > 1) {
        const clampedHw = Math.max(caps.zoom.min || 1, Math.min(caps.zoom.max, effectiveRatio));
        await track.applyConstraints({ advanced: [{ zoom: clampedHw }] });
        const residualShaderZoom = Math.max(1.0, effectiveRatio / clampedHw);
        return residualShaderZoom;
      }
    } catch {
      // Fallback to GPU shader optical crop interpolation
    }

    return effectiveRatio;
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
        // Fall through to native bridge
      }
    }
    try {
      await VerlanConcurrentCamera.setTorch({ enabled });
      return true;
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
      // GPU shader EV compensation handles visual exposure seamlessly on devices without manual Camera2 WebRTC constraints
    }
  }
}
