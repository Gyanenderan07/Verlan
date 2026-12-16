import type {
  LensCategory,
  NativeHardwareProfile,
  NativePhysicalLens,
} from './NativeConcurrentCamera';

export interface VerifiedLensStop {
  /** Exact optical zoom ratio relative to main wide camera (e.g. 0.6, 1, 2) */
  ratio: number;
  /** Display label on pill/ruler (e.g. "0.6", "1", "2") */
  label: string;
  /** Category of backing camera */
  category: LensCategory;
  /** True only when backed by an actual accessible physical lens or verified logical multi-cam range */
  isPhysicalOptical: boolean;
  /** Verified 35mm-equivalent focal length (e.g. 15, 24, 50) — undefined when unverified! */
  verifiedFocalMm?: number;
  /** WebRTC deviceId when exposed as a discrete openable stream */
  webDeviceId?: string;
  /** Native Android Camera2 ID when observed */
  nativeCameraId?: string;
  /** Whether OEM restricts direct third-party opening of this physical sub-camera */
  restrictedByOem?: boolean;
}

export interface ZoomRulerScaleConfig {
  minZoom: number;
  maxZoom: number;
  /** Major labeled stops on the Nothing-style horizontal zoom ruler */
  majorStops: number[];
  /** Physical optical stops that show verified mm labels & trigger haptic ticks */
  opticalStops: VerifiedLensStop[];
  /** Threshold where tick marks transition into sleek range bars (e.g. >= 6x) */
  barSegmentStartZoom: number;
}

export interface ResolvedZoomTarget {
  /** Requested user zoom ratio (e.g. 1.5x, 2.0x, 4.2x) */
  worldZoom: number;
  /** Selected optical lens stop to drive the stream */
  activeOpticalStop: VerifiedLensStop;
  /** Hardware track zoom constraint to request on the active stream */
  trackZoomConstraint: number;
  /** Residual GPU shader crop zoom when hardware zoom maxes out */
  residualShaderZoom: number;
  /** Whether a discrete WebRTC deviceId switch is required */
  requiresStreamSwitch: boolean;
}

export interface ValidatedVideoMatrix {
  supports1080p30: boolean;
  supports1080p60: boolean;
  supports4k30: boolean;
  supports4k60: boolean;
}

export interface PhotoResolutionOption {
  id: 'standard' | 'high';
  label: string; // e.g. "12MP" or "12.5MP" or "50MP"
  megapixels: number;
  width: number;
  height: number;
  supported: boolean;
}

/**
 * Computes 35mm full-frame equivalent focal length from physical focal length & sensor size.
 * Full-frame 35mm diagonal = sqrt(36^2 + 24^2) = 43.2666mm.
 */
export function computeEquivalentFocalMm(
  focalLengthMm: number,
  sensorWidthMm: number,
  sensorHeightMm?: number
): number | undefined {
  if (focalLengthMm <= 0.1 || sensorWidthMm <= 0.5) return undefined;
  const h = sensorHeightMm && sensorHeightMm > 0.5 ? sensorHeightMm : sensorWidthMm * 0.75;
  const diag = Math.hypot(sensorWidthMm, h);
  if (diag <= 0.5) return undefined;
  return Math.round((focalLengthMm * 43.2666) / diag);
}

/**
 * Resolves accessible rear physical/logical lenses dynamically without hardcoding camera IDs.
 * Never marks an inaccessible OEM-restricted physical lens as available.
 */
export function resolveRearOpticalStops(
  profile: NativeHardwareProfile,
  webBackDevices: MediaDeviceInfo[],
  trackZoomRange?: { min: number; max: number }
): VerifiedLensStop[] {
  const rearNative = profile.physicalLenses.filter((l) => l.facing === 'back');

  // Identify primary 1.0x main wide camera
  const mainNative: NativePhysicalLens | undefined =
    rearNative.find((l) => l.lensType === 'main-wide' && l.directlyOpenable !== false) ||
    rearNative.find((l) => l.directlyOpenable !== false) ||
    rearNative[0];

  const mainWeb = webBackDevices[0];
  const mainFocal =
    mainNative && mainNative.equiv35mm >= 18 && mainNative.equiv35mm <= 35
      ? Math.round(mainNative.equiv35mm)
      : undefined;

  // Map extra WebRTC rear videoinputs by label or discovery order
  let uwWeb: MediaDeviceInfo | undefined;
  let teleWeb: MediaDeviceInfo | undefined;

  for (const dev of webBackDevices) {
    if (dev.deviceId === mainWeb?.deviceId) continue;
    const lbl = dev.label.toLowerCase();
    if (/ultra|wide-angle|wide angle|0\.5|0\.6|camera2 2|back ultra/i.test(lbl) && !uwWeb) {
      uwWeb = dev;
    } else if (/tele|zoom|2x|3x|5x|periscope|camera2 3/i.test(lbl) && !teleWeb) {
      teleWeb = dev;
    }
  }

  const uwNative = rearNative.find((l) => l.lensType === 'ultra-wide');
  const teleNativeList = rearNative
    .filter((l) => l.lensType === 'telephoto' || l.lensType === 'periscope')
    .sort((a, b) => a.opticalZoomTier - b.opticalZoomTier);

  if (!uwWeb && uwNative?.directlyOpenable && webBackDevices.length >= 2) {
    uwWeb = webBackDevices.find((d) => d.deviceId !== mainWeb?.deviceId);
  }
  if (!teleWeb && teleNativeList.some((t) => t.directlyOpenable) && webBackDevices.length >= 3) {
    teleWeb = webBackDevices.find(
      (d) => d.deviceId !== mainWeb?.deviceId && d.deviceId !== uwWeb?.deviceId
    );
  }

  const logicalSupportsUwZoom =
    (typeof trackZoomRange?.min === 'number' && trackZoomRange.min < 0.92) ||
    (typeof mainNative?.minZoomRatio === 'number' && mainNative.minZoomRatio < 0.92);

  const stops: VerifiedLensStop[] = [];

  // 1. Ultra-Wide stop (only added as accessible when either discrete stream OR logical < 1.0x zoom ratio exists!)
  if (uwWeb || logicalSupportsUwZoom) {
    const rawUwRatio =
      uwNative && uwNative.opticalZoomTier >= 0.45 && uwNative.opticalZoomTier <= 0.85
        ? uwNative.opticalZoomTier
        : typeof trackZoomRange?.min === 'number' && trackZoomRange.min < 0.92
        ? Math.round(trackZoomRange.min * 10) / 10
        : typeof mainNative?.minZoomRatio === 'number' && mainNative.minZoomRatio < 0.92
        ? Math.round(mainNative.minZoomRatio * 10) / 10
        : profile.isNothingCmf
        ? 0.6
        : 0.6;

    const cleanRatio = Math.max(0.5, Math.min(0.8, Math.round(rawUwRatio * 10) / 10));
    const uwFocal =
      uwNative && uwNative.equiv35mm >= 10 && uwNative.equiv35mm <= 20
        ? Math.round(uwNative.equiv35mm)
        : mainFocal
        ? Math.round(mainFocal * cleanRatio)
        : undefined;

    stops.push({
      ratio: cleanRatio,
      label: String(cleanRatio),
      category: 'ultra-wide',
      isPhysicalOptical: true,
      verifiedFocalMm: uwFocal,
      webDeviceId: uwWeb?.deviceId || mainWeb?.deviceId,
      nativeCameraId: uwNative?.cameraId || mainNative?.cameraId,
      restrictedByOem: false,
    });
  }

  // 2. Main 1x Wide stop (always present on rear camera)
  stops.push({
    ratio: 1,
    label: '1',
    category: 'main-wide',
    isPhysicalOptical: true,
    verifiedFocalMm: mainFocal,
    webDeviceId: mainWeb?.deviceId,
    nativeCameraId: mainNative?.cameraId,
    restrictedByOem: false,
  });

  // 3. Telephoto / Periscope optical stops
  if (teleNativeList.length > 0) {
    for (const tele of teleNativeList) {
      const ratio = Math.max(1.8, Math.round(tele.opticalZoomTier * 10) / 10);
      const accessibleViaLogicalZoom =
        (mainNative?.isLogicalMultiCamera && (mainNative.maxZoomRatio ?? 1) >= ratio) ||
        (trackZoomRange && trackZoomRange.max >= ratio);
      const accessible = Boolean(teleWeb) || Boolean(tele.directlyOpenable) || Boolean(accessibleViaLogicalZoom);
      if (!accessible) continue;

      const teleFocal =
        tele.equiv35mm >= 38 && tele.equiv35mm <= 260 ? Math.round(tele.equiv35mm) : undefined;

      stops.push({
        ratio: Math.abs(ratio - Math.round(ratio)) < 0.12 ? Math.round(ratio) : ratio,
        label: String(Math.abs(ratio - Math.round(ratio)) < 0.12 ? Math.round(ratio) : ratio),
        category: tele.lensType === 'periscope' ? 'periscope' : 'telephoto',
        isPhysicalOptical: true,
        verifiedFocalMm: teleFocal,
        webDeviceId: teleWeb?.deviceId || mainWeb?.deviceId,
        nativeCameraId: tele.cameraId,
        restrictedByOem: !tele.directlyOpenable && !accessibleViaLogicalZoom,
      });
    }
  } else if (teleWeb) {
    stops.push({
      ratio: 2,
      label: '2',
      category: 'telephoto',
      isPhysicalOptical: true,
      verifiedFocalMm: mainFocal ? mainFocal * 2 : undefined,
      webDeviceId: teleWeb.deviceId,
      restrictedByOem: false,
    });
  } else {
    // Single-lens or logical-zoom rear camera: add 2x digital/sensor-crop shortcut (honestly marked non-optical unless CMF/logical multi-cam)
    const maxHw = Math.max(trackZoomRange?.max || 1, mainNative?.maxZoomRatio || 1);
    if (maxHw >= 2 || webBackDevices.length > 0) {
      stops.push({
        ratio: 2,
        label: '2',
        category: 'telephoto',
        isPhysicalOptical: Boolean(mainNative?.isLogicalMultiCamera),
        verifiedFocalMm:
          mainNative?.isLogicalMultiCamera && mainFocal ? mainFocal * 2 : undefined,
        webDeviceId: mainWeb?.deviceId,
      });
    }
  }

  return stops.sort((a, b) => a.ratio - b.ratio);
}

/**
 * Selects the correct physical lens for a target zoom ratio using strict optical thresholds
 * and downward hysteresis (±0.05x) so:
 * - 1.1x..1.94x stays on the 1.0x Main Wide camera (NEVER jumping prematurely to a 2.0x telephoto!)
 * - Continuous zoom gestures near 1.0x or 2.0x never thrash camera sessions.
 * - Active video recordings lock discrete stream switching so recordings are never corrupted.
 */
export function resolveActivePhysicalLens(params: {
  targetZoom: number;
  opticalStops: VerifiedLensStop[];
  currentStop: VerifiedLensStop;
  currentWebDeviceId?: string;
  trackZoomCaps?: { min: number; max: number };
  isRecordingVideo: boolean;
}): ResolvedZoomTarget {
  const {
    targetZoom,
    opticalStops,
    currentStop,
    currentWebDeviceId,
    trackZoomCaps,
    isRecordingVideo,
  } = params;

  const mainStop =
    opticalStops.find((s) => s.category === 'main-wide') ||
    opticalStops[0] || {
      ratio: 1,
      label: '1',
      category: 'main-wide',
      isPhysicalOptical: true,
    };

  const minAllowed = opticalStops[0]?.ratio ?? 1.0;
  const clampedWorld = Math.max(minAllowed, Math.round(targetZoom * 100) / 100);
  const HYSTERESIS = 0.05;

  let chosen: VerifiedLensStop = mainStop;

  if (isRecordingVideo && currentWebDeviceId) {
    // During active recording, only allow stops sharing the same open WebRTC stream deviceId
    const sameStreamStops = opticalStops.filter(
      (s) => !s.webDeviceId || s.webDeviceId === currentWebDeviceId
    );
    chosen = selectStopWithHysteresis(clampedWorld, sameStreamStops.length ? sameStreamStops : [currentStop], currentStop, HYSTERESIS);
  } else {
    chosen = selectStopWithHysteresis(clampedWorld, opticalStops, currentStop, HYSTERESIS);
  }

  const requiresStreamSwitch = Boolean(
    !isRecordingVideo &&
      chosen.webDeviceId &&
      currentWebDeviceId &&
      chosen.webDeviceId !== currentWebDeviceId
  );

  // Compute hardware track zoom vs residual GPU shader zoom
  const streamBaseRatio =
    chosen.webDeviceId && chosen.webDeviceId !== mainStop.webDeviceId ? chosen.ratio : 1.0;

  if (trackZoomCaps && trackZoomCaps.max > (trackZoomCaps.min || 1)) {
    const hwMin = trackZoomCaps.min || 1.0;
    const hwMax = trackZoomCaps.max;
    // If logical multi-camera exposes native <1.0..max zoom directly from 1.0x reference
    const desiredTrackZoom =
      hwMin < 0.92 && streamBaseRatio === 1.0
        ? clampedWorld
        : clampedWorld / Math.max(0.1, streamBaseRatio);

    const appliedHw = Math.max(hwMin, Math.min(hwMax, desiredTrackZoom));
    const achievedWorld =
      hwMin < 0.92 && streamBaseRatio === 1.0 ? appliedHw : streamBaseRatio * appliedHw;
    const residualShaderZoom = Math.max(1.0, clampedWorld / Math.max(0.1, achievedWorld));

    return {
      worldZoom: clampedWorld,
      activeOpticalStop: chosen,
      trackZoomConstraint: appliedHw,
      residualShaderZoom,
      requiresStreamSwitch,
    };
  }

  return {
    worldZoom: clampedWorld,
    activeOpticalStop: chosen,
    trackZoomConstraint: 1.0,
    residualShaderZoom: Math.max(1.0, clampedWorld / Math.max(0.1, streamBaseRatio)),
    requiresStreamSwitch,
  };
}

function selectStopWithHysteresis(
  zoom: number,
  stops: VerifiedLensStop[],
  current: VerifiedLensStop,
  hysteresis: number
): VerifiedLensStop {
  const sorted = [...stops].sort((a, b) => a.ratio - b.ratio);
  const main = sorted.find((s) => s.category === 'main-wide') || sorted[0];

  // Ultra-wide region (< 1.0x)
  const uw = sorted.find((s) => s.ratio < 0.95);
  if (uw) {
    const uwExitThreshold = current.ratio < 0.95 ? 1.0 - hysteresis * 0.4 : 1.0 - hysteresis;
    if (zoom <= uwExitThreshold) {
      return uw;
    }
  }

  // Telephoto / Periscope stops (>= 1.8x): NEVER switch before reaching native optical ratio!
  let candidate = main;
  for (const s of sorted) {
    if (s.ratio <= 1.05) continue;
    const enterThreshold = s.ratio - 0.02;
    const stayThreshold = s.ratio - hysteresis;
    const threshold = current.ratio === s.ratio ? stayThreshold : enterThreshold;
    if (zoom >= threshold) {
      candidate = s;
    }
  }
  return candidate;
}

/**
 * Generates Nothing Camera-inspired Photo vs. Video zoom ruler configurations dynamically
 * (matching Reference Image 1 for Photo up to 20x and Reference Image 2 for Video up to 8x).
 */
export function buildZoomRulerScale(params: {
  mode: 'photo' | 'video';
  facing: 'back' | 'front';
  opticalStops: VerifiedLensStop[];
  profile: NativeHardwareProfile;
  trackZoomCaps?: { min: number; max: number };
  videoResolution: '1080p' | '4k';
  videoFps: 30 | 60;
}): ZoomRulerScaleConfig {
  const { mode, facing, opticalStops, profile, trackZoomCaps, videoResolution, videoFps } = params;

  if (facing === 'front') {
    const frontNative = profile.physicalLenses.find((l) => l.facing === 'front');
    const hwFrontMax = Math.max(trackZoomCaps?.max || 1, frontNative?.maxZoomRatio || 2);
    const maxFront = Math.min(2.5, Math.max(1.2, hwFrontMax));
    return {
      minZoom: 1.0,
      maxZoom: maxFront,
      majorStops: [1.0, 1.2],
      opticalStops: [
        {
          ratio: 1.0,
          label: '1x',
          category: 'front',
          isPhysicalOptical: true,
        },
      ],
      barSegmentStartZoom: 2.0,
    };
  }

  const minOptical = opticalStops[0]?.ratio ?? 1.0;
  const maxNative = Math.max(
    ...profile.physicalLenses
      .filter((l) => l.facing === 'back')
      .map((l) => l.maxZoomRatio || l.maxDigitalZoom || 10),
    trackZoomCaps?.max || 1
  );

  const hasTele = opticalStops.some(
    (s) => (s.category === 'telephoto' || s.category === 'periscope') && s.isPhysicalOptical
  );

  let maxZoom: number;
  if (mode === 'photo') {
    maxZoom = profile.isNothingCmf || hasTele ? Math.max(20, Math.min(30, maxNative)) : Math.max(10, Math.min(20, maxNative));
    if (profile.isNothingCmf && maxZoom > 20) maxZoom = 20;
  } else {
    // Video zoom scale is calibrated independently by resolution & frame rate (e.g. max 8x on CMF Phone 2 Pro)
    const baseVideoMax = profile.isNothingCmf || hasTele ? 8 : 6;
    const highLoadCap = videoResolution === '4k' || videoFps === 60 ? baseVideoMax : Math.min(10, Math.max(baseVideoMax, maxNative));
    maxZoom = profile.isNothingCmf ? 8 : highLoadCap;
  }

  const candidateMajors =
    mode === 'photo'
      ? [minOptical < 1 ? minOptical : null, 1, 2, 3, 4, 5, 6, 10, 20, 30]
      : [minOptical < 1 ? minOptical : null, 1, 2, 3, 4, 5, 6, 8, 10];

  const majorStops: number[] = [];
  for (const val of candidateMajors) {
    if (val === null) continue;
    if (val >= minOptical - 0.01 && val <= maxZoom + 0.01) {
      if (!majorStops.some((existing) => Math.abs(existing - val) < 0.08)) {
        majorStops.push(val);
      }
    }
  }
  if (majorStops[majorStops.length - 1] < maxZoom - 0.2) {
    majorStops.push(Math.round(maxZoom));
  }

  return {
    minZoom: minOptical,
    maxZoom,
    majorStops,
    opticalStops,
    barSegmentStartZoom: 6,
  };
}

/**
 * Validates exact resolution & frame-rate combinations against both camera stream min-frame-durations
 * and hardware MediaCodec capabilities. Never enables 4K 60fps unless genuinely supported.
 */
export function validateVideoConfigMatrix(
  profile: NativeHardwareProfile,
  facing: 'back' | 'front',
  trackCaps?: MediaTrackCapabilities
): ValidatedVideoMatrix {
  const lenses = profile.physicalLenses.filter((l) => l.facing === facing);
  const enc = profile.videoEncoders;

  if (lenses.length > 0 && profile.isNativeAndroid) {
    const lens1080p60 = lenses.some((l) => l.supports1080p60);
    const lens4k30 = lenses.some((l) => l.supports4k30);
    const lens4k60 = lenses.some((l) => l.supports4k60);

    return {
      supports1080p30: true,
      supports1080p60: facing === 'back' ? lens1080p60 && (enc?.encoderSupports1080p60 ?? true) : lens1080p60,
      supports4k30: lens4k30 && (enc?.encoderSupports4k30 ?? true),
      supports4k60: lens4k60 && Boolean(enc?.encoderSupports4k60),
    };
  }

  // Browser / WebView fallback inspection from live MediaTrackCapabilities
  const maxW = trackCaps?.width?.max || (facing === 'back' ? 3840 : 1920);
  const maxFps = trackCaps?.frameRate?.max || (facing === 'back' ? 60 : 30);

  if (facing === 'front') {
    return {
      supports1080p30: true,
      supports1080p60: maxFps >= 59 && Boolean(trackCaps?.frameRate?.max),
      supports4k30: maxW >= 3840 && Boolean(trackCaps?.width?.max),
      supports4k60: false,
    };
  }

  return {
    supports1080p30: true,
    supports1080p60: maxFps >= 55,
    supports4k30: maxW >= 3200,
    supports4k60: false, // Never assume 4K60 without explicit native Camera2 minFrameDuration verification
  };
}

/**
 * Resolves truthful photo resolution options (e.g. 12.5MP / 12MP vs genuine 50MP)
 * without ever faking 50MP by upscaling a low-res sensor.
 */
export function resolvePhotoQualityOptions(
  profile: NativeHardwareProfile,
  facing: 'back' | 'front',
  activeLensCategory: LensCategory
): PhotoResolutionOption[] {
  const matchingLens =
    profile.physicalLenses.find(
      (l) => l.facing === facing && (facing === 'front' || l.lensType === activeLensCategory)
    ) || profile.physicalLenses.find((l) => l.facing === facing);

  if (facing === 'front') {
    const mp = matchingLens?.maxMegapixels || (profile.isNothingCmf ? 16 : 12);
    const label = mp >= 15 && mp <= 17 ? '16MP' : `${Math.round(mp)}MP`;
    return [
      {
        id: 'standard',
        label,
        megapixels: mp,
        width: matchingLens?.maxPhotoWidth || 4608,
        height: matchingLens?.maxPhotoHeight || 3456,
        supported: true,
      },
    ];
  }

  // Rear Ultra-Wide on CMF Phone 2 Pro is 8MP (no fake 50MP option!)
  if (activeLensCategory === 'ultra-wide') {
    const uwMp = matchingLens?.maxMegapixels || (profile.isNothingCmf ? 8 : 12);
    const uwLabel = Math.abs(uwMp - Math.round(uwMp)) >= 0.3 ? `${uwMp.toFixed(1)}MP` : `${Math.round(uwMp)}MP`;
    return [
      {
        id: 'standard',
        label: uwLabel,
        megapixels: uwMp,
        width: matchingLens?.maxPhotoWidth || 3264,
        height: matchingLens?.maxPhotoHeight || 2448,
        supported: true,
      },
    ];
  }

  const maxMp = matchingLens?.maxMegapixels || (profile.isNothingCmf ? 50 : 12);
  const stdMp =
    matchingLens?.standardMegapixels && matchingLens.standardMegapixels < 20
      ? matchingLens.standardMegapixels
      : maxMp >= 46
      ? 12.5
      : Math.min(12, maxMp);

  const stdLabel =
    Math.abs(stdMp - 12.5) < 0.25
      ? '12.5MP'
      : Math.abs(stdMp - Math.round(stdMp)) >= 0.3
      ? `${stdMp.toFixed(1)}MP`
      : `${Math.round(stdMp)}MP`;

  const options: PhotoResolutionOption[] = [
    {
      id: 'standard',
      label: stdLabel,
      megapixels: stdMp,
      width: 4080,
      height: 3060,
      supported: true,
    },
  ];

  if (maxMp >= 45) {
    options.push({
      id: 'high',
      label: `${Math.round(maxMp)}MP`,
      megapixels: maxMp,
      width: matchingLens?.maxPhotoWidth || 8160,
      height: matchingLens?.maxPhotoHeight || 6120,
      supported: true,
    });
  }

  return options;
}
