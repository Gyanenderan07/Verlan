import type { HdrPipelineMode, NativeHardwareProfile } from './NativeConcurrentCamera';

export interface HdrRuntimeStatus {
  enabled: boolean;
  activeMode: HdrPipelineMode;
  enableSoftwareVideoHdrLook: boolean;
  hardwarePhotoHdrSupported: boolean;
  hardwareVideoHdrSupported: boolean;
  displayHdrCapable: boolean;
  supportedProfiles: string[];
}

export interface AdaptiveHdrParams {
  shadowRecovery: number; // Clamped 0..0.35
  highlightCompression: number; // Clamped 0..0.35
  localContrast: number; // Clamped 0..0.25
  ghostRejectionThreshold: number; // 0.08..0.25 normalized luma delta
}

export const DEFAULT_ADAPTIVE_HDR_PARAMS: AdaptiveHdrParams = {
  shadowRecovery: 0.22,
  highlightCompression: 0.24,
  localContrast: 0.14,
  ghostRejectionThreshold: 0.14,
};

/**
 * Hardware-first HDR capability service.
 * Never activates HDR merely because the display is HDR-capable; distinguishes
 * Hardware HDR, Adaptive HDR Photo, Software HDR Look, and SDR honestly.
 */
export class HdrCapabilityService {
  public evaluate(
    profile: NativeHardwareProfile,
    captureMode: 'photo' | 'video',
    hdrEnabled: boolean
  ): HdrRuntimeStatus {
    const hw = profile.hdrCapabilities;
    const hwPhoto = Boolean(hw?.hardwarePhotoHdrSupported);
    const hwVideo = Boolean(hw?.hardwareVideoHdrSupported);
    const displayHdr = Boolean(hw?.displayHdrCapable);
    const profiles = hw?.supportedProfiles || [];

    if (!hdrEnabled) {
      return {
        enabled: false,
        activeMode: 'SDR',
        enableSoftwareVideoHdrLook: false,
        hardwarePhotoHdrSupported: hwPhoto,
        hardwareVideoHdrSupported: hwVideo,
        displayHdrCapable: displayHdr,
        supportedProfiles: profiles,
      };
    }

    if (captureMode === 'photo') {
      return {
        enabled: true,
        activeMode: hwPhoto ? 'Hardware HDR' : 'Adaptive HDR Photo',
        enableSoftwareVideoHdrLook: false,
        hardwarePhotoHdrSupported: hwPhoto,
        hardwareVideoHdrSupported: hwVideo,
        displayHdrCapable: displayHdr,
        supportedProfiles: profiles,
      };
    }

    return {
      enabled: true,
      activeMode: hwVideo ? 'Hardware HDR' : 'Software HDR Look',
      enableSoftwareVideoHdrLook: !hwVideo,
      hardwarePhotoHdrSupported: hwPhoto,
      hardwareVideoHdrSupported: hwVideo,
      displayHdrCapable: displayHdr,
      supportedProfiles: profiles,
    };
  }
}

/**
 * GPU Video HDR Effect descriptor (isolated cleanly so SDR incurs zero shader branches/cost).
 */
export class HdrVideoEffect {
  public getShaderUniformValue(status: HdrRuntimeStatus): number {
    if (!status.enabled) return 0;
    return 1;
  }
}

/**
 * Asynchronous Adaptive Computational Photography Post-Processor.
 * Fuses multi-frame exposure brackets (under/normal/over) with per-pixel motion & ghosting
 * rejection, clamped highlight preservation, and noise-aware shadow recovery.
 * Guarantees safe fallback to the untouched SDR frame on cancellation or error.
 */
export class HdrPostProcessor {
  private readonly params: AdaptiveHdrParams;

  constructor(params: Partial<AdaptiveHdrParams> = {}) {
    this.params = {
      shadowRecovery: Math.max(0, Math.min(0.35, params.shadowRecovery ?? DEFAULT_ADAPTIVE_HDR_PARAMS.shadowRecovery)),
      highlightCompression: Math.max(0, Math.min(0.35, params.highlightCompression ?? DEFAULT_ADAPTIVE_HDR_PARAMS.highlightCompression)),
      localContrast: Math.max(0, Math.min(0.25, params.localContrast ?? DEFAULT_ADAPTIVE_HDR_PARAMS.localContrast)),
      ghostRejectionThreshold: Math.max(0.05, Math.min(0.3, params.ghostRejectionThreshold ?? DEFAULT_ADAPTIVE_HDR_PARAMS.ghostRejectionThreshold)),
    };
  }

  /**
   * Pure buffer fusion kernel (unit-testable without DOM canvas dependencies).
   * @param normalRgba Reference 0.0 EV RGBA buffer
   * @param underRgba Optional -0.7 EV highlight-recovery RGBA buffer
   * @param overRgba Optional +0.55 EV shadow-detail RGBA buffer
   */
  public fuseExposureBuffers(
    normalRgba: Uint8ClampedArray,
    underRgba?: Uint8ClampedArray | null,
    overRgba?: Uint8ClampedArray | null,
    signal?: AbortSignal
  ): { output: Uint8ClampedArray; fallbackToSdr: boolean } {
    if (signal?.aborted) {
      return { output: normalRgba, fallbackToSdr: true };
    }

    const len = normalRgba.length;
    const out = new Uint8ClampedArray(len);
    const hasUnder = Boolean(underRgba && underRgba.length === len);
    const hasOver = Boolean(overRgba && overRgba.length === len);
    const ghostThresh = this.params.ghostRejectionThreshold * 255;

    for (let i = 0; i < len; i += 4) {
      if ((i & 65535) === 0 && signal?.aborted) {
        return { output: normalRgba, fallbackToSdr: true };
      }

      const nr = normalRgba[i];
      const ng = normalRgba[i + 1];
      const nb = normalRgba[i + 2];
      const na = normalRgba[i + 3];

      const nLuma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
      let fr = nr;
      let fg = ng;
      let fb = nb;

      // Blend highlight detail from underexposed bracket if no motion ghosting is detected
      if (hasUnder && underRgba && nLuma > 168) {
        const ur = underRgba[i];
        const ug = underRgba[i + 1];
        const ub = underRgba[i + 2];
        // Compensate expected ~1.5x exposure gain before checking motion delta
        const expectedLuma = Math.min(255, (0.2126 * ur + 0.7152 * ug + 0.0722 * ub) * 1.48);
        if (Math.abs(expectedLuma - nLuma) <= ghostThresh) {
          const hiWeight = Math.min(0.65, ((nLuma - 168) / 87) * (0.4 + this.params.highlightCompression));
          fr = fr * (1 - hiWeight) + Math.min(255, ur * 1.32) * hiWeight;
          fg = fg * (1 - hiWeight) + Math.min(255, ug * 1.32) * hiWeight;
          fb = fb * (1 - hiWeight) + Math.min(255, ub * 1.32) * hiWeight;
        }
      }

      // Blend clean shadow detail from overexposed bracket above deep noise floor (> 10/255)
      if (hasOver && overRgba && nLuma > 10 && nLuma < 96) {
        const or = overRgba[i];
        const og = overRgba[i + 1];
        const ob = overRgba[i + 2];
        const expectedLuma = (0.2126 * or + 0.7152 * og + 0.0722 * ob) * 0.7;
        if (Math.abs(expectedLuma - nLuma) <= ghostThresh) {
          const shWeight = Math.min(0.55, ((96 - nLuma) / 86) * (0.35 + this.params.shadowRecovery));
          fr = fr * (1 - shWeight) + or * 0.82 * shWeight;
          fg = fg * (1 - shWeight) + og * 0.82 * shWeight;
          fb = fb * (1 - shWeight) + ob * 0.82 * shWeight;
        }
      }

      // Clamped single-pass natural S-curve micro-contrast (halo-free)
      const normL = (0.2126 * fr + 0.7152 * fg + 0.0722 * fb) / 255;
      const shadowBoost = (1 - Math.min(1, normL / 0.45)) * this.params.shadowRecovery * 0.22;
      const hiGuard = Math.max(0, (normL - 0.74) / 0.26) * this.params.highlightCompression * 0.22;
      const gain = 1 + shadowBoost - hiGuard + (normL - 0.5) * this.params.localContrast * 0.25;

      out[i] = Math.max(0, Math.min(255, Math.round(fr * gain)));
      out[i + 1] = Math.max(0, Math.min(255, Math.round(fg * gain)));
      out[i + 2] = Math.max(0, Math.min(255, Math.round(fb * gain)));
      out[i + 3] = na;
    }

    return { output: out, fallbackToSdr: false };
  }

  /**
   * Runs off the synchronous UI capture turn (yielding between chunks) and returns an HDR JPEG Blob,
   * or safely returns the original SDR Blob if aborted or unsupported.
   */
  public async processCanvasCaptureAsync(
    sdrBlob: Blob,
    normalImageData: ImageData | null,
    underImageData?: ImageData | null,
    overImageData?: ImageData | null,
    quality = 0.97,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; usedFallbackSdr: boolean }> {
    if (!normalImageData || signal?.aborted || typeof document === 'undefined') {
      return { blob: sdrBlob, usedFallbackSdr: true };
    }

    // Yield to UI event loop before pixel fusion so shutter UI responds instantaneously
    await new Promise((resolve) => setTimeout(resolve, 0));

    try {
      const fused = this.fuseExposureBuffers(
        normalImageData.data,
        underImageData?.data,
        overImageData?.data,
        signal
      );
      if (fused.fallbackToSdr) {
        return { blob: sdrBlob, usedFallbackSdr: true };
      }

      const outCanvas = document.createElement('canvas');
      outCanvas.width = normalImageData.width;
      outCanvas.height = normalImageData.height;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return { blob: sdrBlob, usedFallbackSdr: true };

      const outImg = new ImageData(
        new Uint8ClampedArray(fused.output),
        normalImageData.width,
        normalImageData.height
      );
      ctx.putImageData(outImg, 0, 0);

      const hdrBlob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
      );
      outCanvas.width = 1;
      outCanvas.height = 1;

      if (!hdrBlob) return { blob: sdrBlob, usedFallbackSdr: true };
      return { blob: hdrBlob, usedFallbackSdr: false };
    } catch {
      return { blob: sdrBlob, usedFallbackSdr: true };
    }
  }
}
