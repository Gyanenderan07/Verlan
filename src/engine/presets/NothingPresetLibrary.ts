import type { OpticalZoomStop } from '../camera/LensManager';
import type { Lut3DPayload } from '../camera/WebGL2LutRenderer';
import { buildProceduralLut3D, parseCubeLut } from './CubeLutParser';

export interface NothingCameraPreset {
  id: string;
  name: string;
  subtitle: string;
  swatchColors: [string, string];
  defaultIntensity: number; // 0..1
  recommendedLensStop: OpticalZoomStop;
  recommendedEv: number;
  naturalColor: boolean;
  isCustom?: boolean;
  lut: Lut3DPayload;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function filmicSCurve(x: number, contrast: number, pivot = 0.46): number {
  const centered = x - pivot;
  const curved = centered * (1 + contrast * (1 - Math.abs(centered) * 1.15));
  return clamp01(curved + pivot);
}

/**
 * Preloaded Signature Nothing-Style 3D LUTs (17x17x17 hardware GPU tables):
 * 1. Nothing Classic (Balanced Natural)
 * 2. Fuji Classic Chrome (Crisp Documentary)
 * 3. Mono Dot (High-Contrast Nothing B&W)
 * 4. Warm Cine (Golden Hour Film)
 * 5. Teal & Orange Pro (Blockbuster LUT)
 */
export function buildSignatureNothingPresets(): NothingCameraPreset[] {
  // 1. Nothing Classic (Balanced Natural)
  const nothingClassic = buildProceduralLut3D('Nothing Classic', 17, (r, g, b) => {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let nr = filmicSCurve(r, 0.14);
    let ng = filmicSCurve(g, 0.12);
    let nb = filmicSCurve(b, 0.14);
    // Subtle anti-green balance & clean neutral whites
    const greenSpike = Math.max(0, ng - Math.max(nr, nb));
    ng -= greenSpike * 0.08;
    nr = luma + (nr - luma) * 1.04;
    ng = luma + (ng - luma) * 1.01;
    nb = luma + (nb - luma) * 1.03;
    return [clamp01(nr), clamp01(ng), clamp01(nb)];
  });

  // 2. Fuji Classic Chrome (Crisp Documentary)
  const fujiClassicChrome = buildProceduralLut3D('Fuji Classic Chrome', 17, (r, g, b) => {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Muted saturation with crisp shadow density & slightly cyan-shifted skies
    let nr = luma + (r - luma) * 0.84;
    let ng = luma + (g - luma) * 0.88;
    let nb = luma + (b - luma) * 0.82;

    nr = filmicSCurve(nr, 0.28, 0.44);
    ng = filmicSCurve(ng, 0.27, 0.44);
    nb = filmicSCurve(nb, 0.25, 0.44);

    // Shift high-blue skies slightly toward documentary teal-cyan & warm mid-tones subtly
    const skyMask = Math.max(0, nb - nr) * luma;
    ng += skyMask * 0.11;
    nb -= skyMask * 0.05;
    nr += (1 - Math.abs(luma - 0.5) * 2) * 0.018;

    return [clamp01(nr), clamp01(ng), clamp01(nb)];
  });

  // 3. Mono Dot (High-Contrast Nothing B&W)
  const monoDot = buildProceduralLut3D('Mono Dot', 17, (r, g, b) => {
    // Leica/Tri-X red-orange weighted monochrome luminance for dramatic skies & luminous skin
    const monoLuma = 0.34 * r + 0.56 * g + 0.1 * b;
    // Deep obsidian shadows + silver halide highlight shoulder
    const s = monoLuma * monoLuma * (3 - 2 * monoLuma);
    const blended = monoLuma * 0.36 + s * 0.64;
    const micro = filmicSCurve(blended, 0.22, 0.48);
    // Crisp neutral-cool platinum tone
    return [clamp01(micro * 0.995), clamp01(micro * 0.998), clamp01(micro * 1.01)];
  });

  // 4. Warm Cine (Golden Hour Film)
  const warmCine = buildProceduralLut3D('Warm Cine', 17, (r, g, b) => {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let nr = filmicSCurve(r, 0.2, 0.45);
    let ng = filmicSCurve(g, 0.18, 0.45);
    let nb = filmicSCurve(b, 0.16, 0.45);

    // Kodak 2383 golden hour split-tone: warm amber highlights + lifted cocoa shadows
    const hiMask = Math.pow(luma, 1.3);
    const shMask = Math.pow(1 - luma, 1.8);

    nr += hiMask * 0.075 + shMask * 0.018;
    ng += hiMask * 0.038 + shMask * 0.008;
    nb -= hiMask * 0.055 - shMask * 0.015;

    // Gentle film black-point lift
    nr = 0.022 + nr * 0.978;
    ng = 0.018 + ng * 0.982;
    nb = 0.024 + nb * 0.965;

    return [clamp01(nr), clamp01(ng), clamp01(nb)];
  });

  // 5. Teal & Orange Pro (Blockbuster LUT)
  const tealOrangePro = buildProceduralLut3D('Teal & Orange Pro', 17, (r, g, b) => {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Protect natural skin hues (high R > G > B) while pushing shadows toward cinema teal
    const skinWeight = clamp01((r - b) * 1.8) * (1 - Math.abs(luma - 0.55));
    const shadowWeight = Math.pow(1 - luma, 1.45) * (1 - skinWeight * 0.65);
    const highlightWeight = Math.pow(luma, 1.25);

    let nr = filmicSCurve(r, 0.26, 0.45);
    let ng = filmicSCurve(g, 0.24, 0.45);
    let nb = filmicSCurve(b, 0.24, 0.45);

    // Teal shadows
    nr -= shadowWeight * 0.065;
    ng += shadowWeight * 0.032;
    nb += shadowWeight * 0.088;

    // Warm tungsten/amber highlights & protected skin vibrancy
    nr += highlightWeight * 0.062 + skinWeight * 0.035;
    ng += highlightWeight * 0.022 + skinWeight * 0.012;
    nb -= highlightWeight * 0.058;

    return [clamp01(nr), clamp01(ng), clamp01(nb)];
  });

  return [
    {
      id: 'nothing-classic',
      name: 'Nothing Classic',
      subtitle: 'Balanced Natural',
      swatchColors: ['#f5f5f7', '#8e8e93'],
      defaultIntensity: 0.85,
      recommendedLensStop: 1,
      recommendedEv: 0,
      naturalColor: true,
      lut: nothingClassic,
    },
    {
      id: 'fuji-classic-chrome',
      name: 'Fuji Classic Chrome',
      subtitle: 'Crisp Documentary',
      swatchColors: ['#5e8c8a', '#c9a679'],
      defaultIntensity: 0.9,
      recommendedLensStop: 1,
      recommendedEv: -0.15,
      naturalColor: true,
      lut: fujiClassicChrome,
    },
    {
      id: 'mono-dot',
      name: 'Mono Dot',
      subtitle: 'Nothing B&W Contrast',
      swatchColors: ['#ffffff', '#141416'],
      defaultIntensity: 1.0,
      recommendedLensStop: 2,
      recommendedEv: -0.25,
      naturalColor: true,
      lut: monoDot,
    },
    {
      id: 'warm-cine',
      name: 'Warm Cine',
      subtitle: 'Golden Hour Film',
      swatchColors: ['#ffb347', '#8c4a27'],
      defaultIntensity: 0.88,
      recommendedLensStop: 2,
      recommendedEv: 0.1,
      naturalColor: true,
      lut: warmCine,
    },
    {
      id: 'teal-orange-pro',
      name: 'Teal & Orange Pro',
      subtitle: 'Blockbuster LUT',
      swatchColors: ['#00a8b5', '#ff7b39'],
      defaultIntensity: 0.86,
      recommendedLensStop: 1,
      recommendedEv: -0.1,
      naturalColor: true,
      lut: tealOrangePro,
    },
  ];
}

const CUSTOM_PRESETS_DB = 'verlan_custom_presets_v1';
const CUSTOM_STORE = 'presets';

interface StoredCustomPresetRecord {
  id: string;
  name: string;
  subtitle: string;
  swatchColors: [string, string];
  defaultIntensity: number;
  recommendedLensStop: OpticalZoomStop;
  recommendedEv: number;
  naturalColor: boolean;
  lutTitle: string;
  lutSize: number;
  lutBytes: Uint8Array;
}

function openCustomPresetsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(CUSTOM_PRESETS_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CUSTOM_STORE)) {
        db.createObjectStore(CUSTOM_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSavedCustomPresets(): Promise<NothingCameraPreset[]> {
  try {
    const db = await openCustomPresetsDb();
    const rows = await new Promise<StoredCustomPresetRecord[]>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_STORE, 'readonly');
      const req = tx.objectStore(CUSTOM_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredCustomPresetRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      subtitle: row.subtitle,
      swatchColors: row.swatchColors,
      defaultIntensity: row.defaultIntensity,
      recommendedLensStop: row.recommendedLensStop,
      recommendedEv: row.recommendedEv,
      naturalColor: row.naturalColor,
      isCustom: true,
      lut: {
        title: row.lutTitle,
        size: row.lutSize,
        data: new Uint8Array(row.lutBytes),
      },
    }));
  } catch {
    return [];
  }
}

export async function persistCustomPreset(preset: NothingCameraPreset): Promise<void> {
  try {
    const db = await openCustomPresetsDb();
    const record: StoredCustomPresetRecord = {
      id: preset.id,
      name: preset.name,
      subtitle: preset.subtitle,
      swatchColors: preset.swatchColors,
      defaultIntensity: preset.defaultIntensity,
      recommendedLensStop: preset.recommendedLensStop,
      recommendedEv: preset.recommendedEv,
      naturalColor: preset.naturalColor,
      lutTitle: preset.lut.title,
      lutSize: preset.lut.size,
      lutBytes: preset.lut.data,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_STORE, 'readwrite');
      tx.objectStore(CUSTOM_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Graceful no-op in restricted storage environments
  }
}

export async function deleteCustomPreset(id: string): Promise<void> {
  try {
    const db = await openCustomPresetsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_STORE, 'readwrite');
      tx.objectStore(CUSTOM_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Safe no-op
  }
}

export async function importPresetFromFile(file: File): Promise<NothingCameraPreset> {
  const text = await file.text();
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.cube') || text.includes('LUT_3D_SIZE')) {
    const baseName = file.name.replace(/\.cube$/i, '').trim() || 'Imported CUBE';
    const lut = parseCubeLut(text, baseName);
    const custom: NothingCameraPreset = {
      id: `custom_cube_${Date.now()}`,
      name: lut.title || baseName,
      subtitle: `${lut.size}³ .CUBE LUT`,
      swatchColors: ['#d71921', '#64d2ff'],
      defaultIntensity: 0.9,
      recommendedLensStop: 1,
      recommendedEv: 0,
      naturalColor: true,
      isCustom: true,
      lut,
    };
    await persistCustomPreset(custom);
    return custom;
  }

  // Otherwise parse Nothing / VERLAN JSON preset file
  const { decodeNothingOrVerlanQrPayload } = await import('./PresetQrEngine');
  const decoded = decodeNothingOrVerlanQrPayload(text);
  await persistCustomPreset(decoded);
  return decoded;
}
