import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import 'glisse/styles.css';

export interface LiquidGlassParams {
  /** Base optical reference dimension in px (e.g. 122) */
  size: number;
  /** Edge bevel refraction width ratio (e.g. 0.29) */
  depth: number;
  /** Lens curvature distortion factor (e.g. 1.30) */
  bend: number;
  /** RGB chromatic prism edge separation (e.g. 3.00) */
  dispersion: number;
  /** Background optical magnification through glass (e.g. 1.29) */
  zoom: number;
  /** Backdrop Gaussian blur factor 0.00 - 0.50 */
  frost: number;
}

export const DEFAULT_LIQUID_GLASS_PARAMS: LiquidGlassParams = {
  size: 122,
  depth: 0.29,
  bend: 1.3,
  dispersion: 3.0,
  zoom: 1.29,
  frost: 0.14,
};

export interface GlassOpticalPreset {
  id: string;
  name: string;
  subtitle: string;
  params: LiquidGlassParams;
}

export const GLASS_OPTICAL_PRESETS: GlassOpticalPreset[] = [
  {
    id: 'ios27-signature',
    name: 'iOS 27 Signature',
    subtitle: 'Balanced prism & bevel',
    params: { ...DEFAULT_LIQUID_GLASS_PARAMS },
  },
  {
    id: 'nothing-prism',
    name: 'Nothing Prism',
    subtitle: 'High RGB edge dispersion',
    params: { size: 136, depth: 0.34, bend: 1.55, dispersion: 5.2, zoom: 1.34, frost: 0.06 },
  },
  {
    id: 'crystal-dome',
    name: 'Crystal Dome',
    subtitle: 'Zero frost optical lens',
    params: { size: 148, depth: 0.45, bend: 1.75, dispersion: 3.8, zoom: 1.42, frost: 0.02 },
  },
  {
    id: 'velvet-frost',
    name: 'Velvet Frost',
    subtitle: 'Soft diffused studio glass',
    params: { size: 112, depth: 0.22, bend: 0.95, dispersion: 1.6, zoom: 1.16, frost: 0.38 },
  },
];

interface GlisseContextValue {
  params: LiquidGlassParams;
  updateParam: <K extends keyof LiquidGlassParams>(key: K, value: LiquidGlassParams[K]) => void;
  setParams: (next: LiquidGlassParams) => void;
  resetParams: () => void;
  filterId: string;
}

const STORAGE_KEY = 'verlan_liquid_glass_v1';
const FILTER_ID = 'verlan-liquid-refraction';

const GlisseContext = createContext<GlisseContextValue>({
  params: DEFAULT_LIQUID_GLASS_PARAMS,
  updateParam: () => undefined,
  setParams: () => undefined,
  resetParams: () => undefined,
  filterId: FILTER_ID,
});

/**
 * Generates a physical Snell's-law rounded-bevel + lens zoom normal map in R/G channels
 * for SVG <feDisplacementMap xChannelSelector="R" yChannelSelector="G">.
 */
function buildOpticalDisplacementDataUrl(params: LiquidGlassParams): string {
  if (typeof document === 'undefined') return '';
  const res = 96;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(res, res);
  const data = img.data;
  const bevelWidth = Math.max(0.04, Math.min(0.95, params.depth));
  const zoomPull = (params.zoom - 1.0) * 0.42;
  const cornerRadius = 0.36;

  for (let y = 0; y < res; y++) {
    const ny = (y / (res - 1)) * 2 - 1; // -1 .. 1
    for (let x = 0; x < res; x++) {
      const nx = (x / (res - 1)) * 2 - 1; // -1 .. 1

      // Signed distance to rounded box boundary in normalized [-1, 1] space
      const qx = Math.abs(nx) - (1 - cornerRadius);
      const qy = Math.abs(ny) - (1 - cornerRadius);
      const outX = Math.max(qx, 0);
      const outY = Math.max(qy, 0);
      const outsideDist = Math.hypot(outX, outY);
      const insideDist = Math.min(Math.max(qx, qy), 0);
      const sdf = outsideDist + insideDist - cornerRadius; // <= 0 inside, 0 at rim
      const distFromEdge = Math.max(0, -sdf);

      // Smooth cubic bevel profile near the glass perimeter
      const t = Math.max(0, Math.min(1, 1 - distFromEdge / bevelWidth));
      const bevelSlope = t * t * (3 - 2 * t) * params.bend;

      // Outward surface normal direction
      const len = Math.hypot(nx, ny) || 1;
      const dirX = nx / len;
      const dirY = ny / len;

      // Combine rim refraction bend + center optical magnification zoom
      const dispX = -dirX * bevelSlope * 0.45 - nx * zoomPull;
      const dispY = -dirY * bevelSlope * 0.45 - ny * zoomPull;

      const r = Math.max(0, Math.min(255, Math.round(128 + dispX * 127)));
      const g = Math.max(0, Math.min(255, Math.round(128 + dispY * 127)));

      const idx = (y * res + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export const GlisseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [params, setParamsState] = useState<LiquidGlassParams>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LiquidGlassParams>;
        return { ...DEFAULT_LIQUID_GLASS_PARAMS, ...parsed };
      }
    } catch {
      // Ignore storage quota / private mode failures
    }
    return DEFAULT_LIQUID_GLASS_PARAMS;
  });

  const displacementUrl = useMemo(() => buildOpticalDisplacementDataUrl(params), [
    params.depth,
    params.bend,
    params.zoom,
    params.size,
  ]);

  useEffect(() => {
    const root = document.documentElement;
    const frostPx = Math.round(params.frost * 44 * 10) / 10;
    root.style.setProperty('--lg-glass-size', `${params.size}px`);
    root.style.setProperty('--lg-glass-depth', params.depth.toFixed(3));
    root.style.setProperty('--lg-glass-bend', params.bend.toFixed(3));
    root.style.setProperty('--lg-glass-dispersion', params.dispersion.toFixed(3));
    root.style.setProperty('--lg-glass-zoom', params.zoom.toFixed(3));
    root.style.setProperty('--lg-blur', `${frostPx}px`);
    root.style.setProperty('--verlan-frost-px', `${frostPx}px`);

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
    } catch {
      // Safe no-op
    }
  }, [params]);

  const updateParam = useCallback(
    <K extends keyof LiquidGlassParams>(key: K, value: LiquidGlassParams[K]) => {
      setParamsState((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const setParams = useCallback((next: LiquidGlassParams) => {
    setParamsState(next);
  }, []);

  const resetParams = useCallback(() => {
    setParamsState({ ...DEFAULT_LIQUID_GLASS_PARAMS });
  }, []);

  // Compute RGB chromatic prism scales from size, bend, depth, and dispersion
  const baseScale = useMemo(() => {
    const sizeFactor = params.size / 122;
    return Math.round(params.depth * Math.abs(params.bend) * 28 * sizeFactor * 10) / 10;
  }, [params.size, params.depth, params.bend]);

  const chromaDelta = useMemo(() => {
    return Math.round(params.dispersion * 2.35 * 10) / 10;
  }, [params.dispersion]);

  const scaleR = baseScale + chromaDelta;
  const scaleG = baseScale;
  const scaleB = Math.max(0, baseScale - chromaDelta);
  const frostStdDev = Math.round(params.frost * 7.5 * 100) / 100;

  const value = useMemo<GlisseContextValue>(
    () => ({
      params,
      updateParam,
      setParams,
      resetParams,
      filterId: FILTER_ID,
    }),
    [params, updateParam, setParams, resetParams]
  );

  return (
    <GlisseContext.Provider value={value}>
      {/* Global Real-Time SVG Optical Displacement & RGB Chromatic Dispersion Shader */}
      <svg
        aria-hidden="true"
        width="0"
        height="0"
        style={{ position: 'fixed', width: 0, height: 0, pointerEvents: 'none', opacity: 0 }}
      >
        <defs>
          <filter
            id={FILTER_ID}
            x="-12%"
            y="-12%"
            width="124%"
            height="124%"
            colorInterpolationFilters="sRGB"
          >
            {displacementUrl ? (
              <>
                <feImage
                  href={displacementUrl}
                  x="0%"
                  y="0%"
                  width="100%"
                  height="100%"
                  preserveAspectRatio="none"
                  result="normalMap"
                />

                {/* Red Channel Refraction */}
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="normalMap"
                  scale={scaleR}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispR"
                />
                <feColorMatrix
                  in="dispR"
                  type="matrix"
                  values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
                  result="chanR"
                />

                {/* Green Channel Refraction */}
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="normalMap"
                  scale={scaleG}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispG"
                />
                <feColorMatrix
                  in="dispG"
                  type="matrix"
                  values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
                  result="chanG"
                />

                {/* Blue Channel Refraction */}
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="normalMap"
                  scale={scaleB}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispB"
                />
                <feColorMatrix
                  in="dispB"
                  type="matrix"
                  values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
                  result="chanB"
                />

                {/* Recombine Chromatic Prism Channels */}
                <feBlend in="chanR" in2="chanG" mode="screen" result="rgMix" />
                <feBlend in="rgMix" in2="chanB" mode="screen" result="rgbPrism" />
                {frostStdDev > 0.05 ? (
                  <feGaussianBlur in="rgbPrism" stdDeviation={frostStdDev} result="finalGlass" />
                ) : null}
              </>
            ) : null}
          </filter>
        </defs>
      </svg>
      {children}
    </GlisseContext.Provider>
  );
};

export function useLiquidGlass(): GlisseContextValue {
  return useContext(GlisseContext);
}
