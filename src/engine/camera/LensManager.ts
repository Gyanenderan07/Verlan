import {
  NativeHardwareProfile,
  VerlanConcurrentCamera,
  queryHardwareCameraProfile,
  readCachedHardwareProfile,
} from './NativeConcurrentCamera';
import {
  PhotoResolutionOption,
  ValidatedVideoMatrix,
  VerifiedLensStop,
  ZoomRulerScaleConfig,
  buildZoomRulerScale,
  resolveActivePhysicalLens,
  resolvePhotoQualityOptions,
  resolveRearOpticalStops,
  validateVideoConfigMatrix,
} from './PhysicalLensResolver';

export type OpticalZoomStop = number;

export type FlashMode = 'off' | 'capture' | 'always' | 'auto';

export interface DetectedCameraCapabilities {
  deviceModel: string;
  isNothingCmf: boolean;
  hasUltraWide: boolean;
  hasTelephoto: boolean;
  minZoom: number;
  maxZoom: number;
  opticalStops: VerifiedLensStop[];
  photoRuler: ZoomRulerScaleConfig;
  videoRuler: ZoomRulerScaleConfig;
  videoMatrix: ValidatedVideoMatrix;
  photoResolutions: PhotoResolutionOption[];
  supports4K: boolean;
  supports4K60: boolean;
  supports60Fps: boolean;
  supports50Mp: boolean;
  supportsTorch: boolean;
  supportsHdr: boolean;
  frontSupports12xFraming: boolean;
}

const DEFAULT_MAIN_STOP: VerifiedLensStop = {
  ratio: 1,
  label: '1',
  category: 'main-wide',
  isPhysicalOptical: true,
};

export const DEFAULT_DETECTED_CAPABILITIES: DetectedCameraCapabilities = {
  deviceModel: 'Universal Camera',
  isNothingCmf: false,
  hasUltraWide: false,
  hasTelephoto: true,
  minZoom: 1,
  maxZoom: 10,
  opticalStops: [
    DEFAULT_MAIN_STOP,
    { ratio: 2, label: '2', category: 'telephoto', isPhysicalOptical: false },
  ],
  photoRuler: {
    minZoom: 1,
    maxZoom: 10,
    majorStops: [1, 2, 3, 4, 5, 6, 10],
    opticalStops: [DEFAULT_MAIN_STOP],
    barSegmentStartZoom: 6,
  },
  videoRuler: {
    minZoom: 1,
    maxZoom: 6,
    majorStops: [1, 2, 3, 4, 5, 6],
    opticalStops: [DEFAULT_MAIN_STOP],
    barSegmentStartZoom: 6,
  },
  videoMatrix: {
    supports1080p30: true,
    supports1080p60: true,
    supports4k30: true,
    supports4k60: false,
  },
  photoResolutions: [
    {
      id: 'standard',
      label: '12MP',
      megapixels: 12,
      width: 4000,
      height: 3000,
      supported: true,
    },
  ],
  supports4K: true,
  supports4K60: false,
  supports60Fps: true,
  supports50Mp: false,
  supportsTorch: true,
  supportsHdr: true,
  frontSupports12xFraming: true,
};

export interface EnumeratedCameras {
  backDevices: MediaDeviceInfo[];
  frontDevices: MediaDeviceInfo[];
  frontId?: string;
  rearMainId?: string;
  hardwareProfile: NativeHardwareProfile;
  rearOpticalStops: VerifiedLensStop[];
}

export class LensManager {
  private enumerated: EnumeratedCameras = {
    backDevices: [],
    frontDevices: [],
    hardwareProfile:
      readCachedHardwareProfile() || {
        isNativeAndroid: false,
        manufacturer: 'Universal',
        deviceModel: 'Universal Camera',
        isNothingCmf: false,
        concurrentCameraSupported: false,
        concurrentCameraPairs: [],
        physicalLenses: [],
      },
    rearOpticalStops: [DEFAULT_MAIN_STOP],
  };

  private pendingZoomTimer: number | null = null;
  private lastAppliedTrackZoom = -1;

  public async discoverLenses(forceRefresh = false): Promise<EnumeratedCameras> {
    const hardwareProfile = await queryHardwareCameraProfile(forceRefresh);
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

    const rearMainId = backDevices[0]?.deviceId;
    const frontId =
      frontDevices[0]?.deviceId ||
      (devices.length >= 2 ? devices.find((d) => d.deviceId !== rearMainId)?.deviceId : undefined);

    const rearOpticalStops = resolveRearOpticalStops(hardwareProfile, backDevices);

    this.enumerated = {
      backDevices,
      frontDevices,
      frontId,
      rearMainId,
      hardwareProfile,
      rearOpticalStops,
    };

    return this.enumerated;
  }

  public getEnumerated(): EnumeratedCameras {
    return this.enumerated;
  }

  public evaluateCapabilities(params: {
    track: MediaStreamTrack | null;
    facing: 'back' | 'front';
    activeStop: VerifiedLensStop;
    videoResolution: '1080p' | '4k';
    videoFps: 30 | 60;
  }): DetectedCameraCapabilities {
    const { track, facing, activeStop, videoResolution, videoFps } = params;
    const profile = this.enumerated.hardwareProfile;

    let caps: MediaTrackCapabilities = {};
    if (track && typeof track.getCapabilities === 'function') {
      try {
        caps = track.getCapabilities();
      } catch {
        caps = {};
      }
    }

    const trackZoomRange =
      caps.zoom && typeof caps.zoom.max === 'number'
        ? { min: caps.zoom.min || 1, max: caps.zoom.max }
        : undefined;

    const opticalStops =
      facing === 'back'
        ? resolveRearOpticalStops(profile, this.enumerated.backDevices, trackZoomRange)
        : [
            {
              ratio: 1.0,
              label: '1x',
              category: 'front' as const,
              isPhysicalOptical: true,
              webDeviceId: this.enumerated.frontId,
            },
          ];

    if (facing === 'back') {
      this.enumerated.rearOpticalStops = opticalStops;
    }

    const photoRuler = buildZoomRulerScale({
      mode: 'photo',
      facing,
      opticalStops,
      profile,
      trackZoomCaps: trackZoomRange,
      videoResolution,
      videoFps,
    });

    const videoRuler = buildZoomRulerScale({
      mode: 'video',
      facing,
      opticalStops,
      profile,
      trackZoomCaps: trackZoomRange,
      videoResolution,
      videoFps,
    });

    const videoMatrix = validateVideoConfigMatrix(profile, facing, caps);
    const photoResolutions = resolvePhotoQualityOptions(profile, facing, activeStop.category);

    const matchingNativeLens = profile.physicalLenses.find(
      (l) =>
        l.facing === facing &&
        (activeStop.nativeCameraId ? l.cameraId === activeStop.nativeCameraId : true)
    );

    const supportsTorch =
      facing === 'back' &&
      (Boolean(caps.torch) ||
        Boolean(matchingNativeLens?.hasFlash) ||
        profile.physicalLenses.some((l) => l.facing === 'back' && l.hasFlash));

    return {
      deviceModel: profile.deviceModel,
      isNothingCmf: profile.isNothingCmf,
      hasUltraWide: opticalStops.some((s) => s.ratio < 0.95),
      hasTelephoto: opticalStops.some(
        (s) => (s.category === 'telephoto' || s.category === 'periscope') && s.isPhysicalOptical
      ),
      minZoom: photoRuler.minZoom,
      maxZoom: photoRuler.maxZoom,
      opticalStops,
      photoRuler,
      videoRuler,
      videoMatrix,
      photoResolutions,
      supports4K: videoMatrix.supports4k30,
      supports4K60: videoMatrix.supports4k60,
      supports60Fps:
        videoResolution === '4k' ? videoMatrix.supports4k60 : videoMatrix.supports1080p60,
      supports50Mp: photoResolutions.some((p) => p.id === 'high' && p.supported),
      supportsTorch,
      supportsHdr: true,
      frontSupports12xFraming: true,
    };
  }

  /**
   * Resolves optical lens + debounced native hardware track zoom so continuous gestures
   * never hammer Camera2 IPC or prematurely switch lenses.
   */
  public resolveAndApplyZoom(params: {
    track: MediaStreamTrack | null;
    targetZoom: number;
    opticalStops: VerifiedLensStop[];
    currentStop: VerifiedLensStop;
    currentWebDeviceId?: string;
    isRecordingVideo: boolean;
    immediate?: boolean;
  }): {
    worldZoom: number;
    nextStop: VerifiedLensStop;
    residualShaderZoom: number;
    requiresStreamSwitch: boolean;
  } {
    const {
      track,
      targetZoom,
      opticalStops,
      currentStop,
      currentWebDeviceId,
      isRecordingVideo,
      immediate = false,
    } = params;

    let trackZoomCaps: { min: number; max: number } | undefined;
    if (track && typeof track.getCapabilities === 'function') {
      try {
        const c = track.getCapabilities();
        if (c.zoom && c.zoom.max > (c.zoom.min || 1)) {
          trackZoomCaps = { min: c.zoom.min || 1, max: c.zoom.max };
        }
      } catch {
        trackZoomCaps = undefined;
      }
    }

    const resolved = resolveActivePhysicalLens({
      targetZoom,
      opticalStops,
      currentStop,
      currentWebDeviceId,
      trackZoomCaps,
      isRecordingVideo,
    });

    if (!resolved.requiresStreamSwitch && track && trackZoomCaps) {
      const applyHw = () => {
        if (Math.abs(this.lastAppliedTrackZoom - resolved.trackZoomConstraint) < 0.015) return;
        this.lastAppliedTrackZoom = resolved.trackZoomConstraint;
        void track
          .applyConstraints({ advanced: [{ zoom: resolved.trackZoomConstraint }] })
          .catch(() => undefined);
      };

      if (this.pendingZoomTimer !== null) {
        window.clearTimeout(this.pendingZoomTimer);
        this.pendingZoomTimer = null;
      }

      if (immediate) {
        applyHw();
      } else {
        this.pendingZoomTimer = window.setTimeout(applyHw, 22);
      }
    }

    return {
      worldZoom: resolved.worldZoom,
      nextStop: resolved.activeOpticalStop,
      residualShaderZoom: resolved.residualShaderZoom,
      requiresStreamSwitch: resolved.requiresStreamSwitch,
    };
  }

  public resetTrackZoomCache(): void {
    this.lastAppliedTrackZoom = -1;
    if (this.pendingZoomTimer !== null) {
      window.clearTimeout(this.pendingZoomTimer);
      this.pendingZoomTimer = null;
    }
  }

  public async applyTorch(
    track: MediaStreamTrack | null,
    enabled: boolean,
    nativeCameraId?: string
  ): Promise<boolean> {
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
      const res = await VerlanConcurrentCamera.setTorch({
        cameraId: nativeCameraId,
        enabled,
      });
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
      // GPU shader EV curve maintains exposure responsiveness when manual Camera2 WebRTC constraints are locked
    }
  }
}
