import jsQR from 'jsqr';
import { create as createQrCode, toDataURL as qrToDataUrl } from 'qrcode';
import type { OpticalZoomStop } from '../camera/LensManager';
import { buildProceduralLut3D, resampleLut3D } from './CubeLutParser';
import type { NothingCameraPreset } from './NothingPresetLibrary';

interface VerlanQrWirePayloadV1 {
  schema: 'VERLAN_NOTHING_PRESET_V1';
  n: string; // Preset Name
  sub?: string; // Subtitle
  l: OpticalZoomStop; // Focal lens stop (0.5 | 1 | 2 | 5 | 10)
  ev: number; // EV exposure
  i: number; // LUT intensity 0..1
  nc: 0 | 1; // Natural Color Calibration
  sw?: [string, string]; // Swatch colors
  // Compact 5x5x5 3D LUT control lattice (375 RGB bytes base64-encoded = 500 chars!)
  lat5: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function normalizeLensStop(val: unknown): OpticalZoomStop {
  const num = Number(val);
  if (Number.isNaN(num) || num <= 0) return 1;
  if (num < 0.85) return Math.max(0.5, Math.min(0.8, Math.round(num * 10) / 10));
  if (num < 1.6) return 1;
  if (num < 3.5) return 2;
  if (num < 7.5) return 5;
  return 10;
}

/**
 * Encodes any VERLAN or custom .CUBE preset into a compact scannable QR payload
 * containing its 3D LUT color lattice, focal length, EV exposure, and intensity.
 */
export function encodePresetToQrPayload(preset: NothingCameraPreset): string {
  const compact5 = resampleLut3D(preset.lut, 5);
  const payload: VerlanQrWirePayloadV1 = {
    schema: 'VERLAN_NOTHING_PRESET_V1',
    n: preset.name.slice(0, 28),
    sub: preset.subtitle.slice(0, 28),
    l: preset.recommendedLensStop,
    ev: Math.round(preset.recommendedEv * 100) / 100,
    i: Math.round(preset.defaultIntensity * 100) / 100,
    nc: preset.naturalColor ? 1 : 0,
    sw: preset.swatchColors,
    lat5: uint8ToBase64(compact5.data),
  };
  return JSON.stringify(payload);
}

/**
 * Decodes BOTH native VERLAN 3D-lattice QR codes AND Nothing OS Camera Preset JSON/URI QR codes!
 */
export function decodeNothingOrVerlanQrPayload(rawQrText: string): NothingCameraPreset {
  const trimmed = rawQrText.trim();
  let parsed: Record<string, unknown> | null = null;

  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // Check if QR is a URL with base64 / query parameters (e.g. nothing://camera/preset?data=...)
    try {
      const url = new URL(trimmed);
      const dataParam =
        url.searchParams.get('data') ||
        url.searchParams.get('preset') ||
        url.searchParams.get('p');
      if (dataParam) {
        const decodedStr = dataParam.trim().startsWith('{') ? dataParam : atob(dataParam);
        parsed = JSON.parse(decodedStr) as Record<string, unknown>;
      } else {
        // Construct preset directly from query params
        parsed = Object.fromEntries(url.searchParams.entries());
      }
    } catch {
      // Try pure base64 JSON
      try {
        parsed = JSON.parse(atob(trimmed)) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed) {
    throw new Error('Unrecognized QR code. Scan a VERLAN or Nothing Camera Preset QR code.');
  }

  // Case 1: Native VERLAN 3D-Lattice Preset QR
  if (parsed.schema === 'VERLAN_NOTHING_PRESET_V1' && typeof parsed.lat5 === 'string') {
    const bytes = base64ToUint8(parsed.lat5);
    if (bytes.length !== 5 * 5 * 5 * 3) {
      throw new Error('Corrupted 3D LUT lattice inside QR payload.');
    }
    const name = String(parsed.n || 'Scanned Preset');
    const upsampled17 = resampleLut3D({ title: name, size: 5, data: bytes }, 17);
    const sw = Array.isArray(parsed.sw) && parsed.sw.length >= 2
      ? ([String(parsed.sw[0]), String(parsed.sw[1])] as [string, string])
      : (['#d71921', '#ffffff'] as [string, string]);

    return {
      id: `qr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      subtitle: String(parsed.sub || 'QR Optical Preset'),
      swatchColors: sw,
      defaultIntensity: Math.max(0, Math.min(1, Number(parsed.i ?? 0.9))),
      recommendedLensStop: normalizeLensStop(parsed.l ?? 1),
      recommendedEv: Math.max(-2.5, Math.min(2.5, Number(parsed.ev ?? 0))),
      naturalColor: parsed.nc !== 0,
      isCustom: true,
      lut: upsampled17,
    };
  }

  // Case 2: Nothing OS Camera Ecosystem Parametric JSON Preset
  const name = String(
    parsed.name || parsed.presetName || parsed.title || parsed.filter || 'Nothing QR Preset'
  );
  const contrast = Number(parsed.contrast ?? parsed.c ?? 0.15); // -1..1
  const saturation = Number(parsed.saturation ?? parsed.sat ?? 1.0); // 0..2
  const warmth = Number(parsed.warmth ?? parsed.temperature ?? parsed.temp ?? 0); // -1..1
  const tint = Number(parsed.tint ?? 0); // -1..1
  const ev = Number(parsed.ev ?? parsed.exposure ?? 0);
  const focalMm = Number(parsed.focalLength ?? parsed.focal_length ?? 24);
  const zoomVal =
    parsed.zoom !== undefined
      ? Number(parsed.zoom)
      : focalMm <= 16
      ? 0.5
      : focalMm >= 100
      ? 5
      : focalMm >= 45
      ? 2
      : 1;
  const isMono = Boolean(parsed.monochrome || parsed.bw || /mono|b&w/i.test(name));

  const lut = buildProceduralLut3D(name, 17, (r, g, b) => {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const satFactor = isMono ? 0 : Math.max(0, Math.min(2.2, saturation));
    let nr = luma + (r - luma) * satFactor;
    let ng = luma + (g - luma) * satFactor;
    let nb = luma + (b - luma) * satFactor;

    const cAmt = Math.max(-0.6, Math.min(0.8, contrast));
    nr = (nr - 0.5) * (1 + cAmt) + 0.5 + warmth * 0.06;
    ng = (ng - 0.5) * (1 + cAmt) + 0.5 + tint * 0.04;
    nb = (nb - 0.5) * (1 + cAmt) + 0.5 - warmth * 0.06;

    return [
      Math.max(0, Math.min(1, nr)),
      Math.max(0, Math.min(1, ng)),
      Math.max(0, Math.min(1, nb)),
    ];
  });

  return {
    id: `nothing_qr_${Date.now()}`,
    name,
    subtitle: 'Nothing QR Ecosystem',
    swatchColors: isMono ? ['#ffffff', '#1c1c1e'] : ['#d71921', '#f2f2f7'],
    defaultIntensity: 0.92,
    recommendedLensStop: normalizeLensStop(zoomVal),
    recommendedEv: Math.max(-2.5, Math.min(2.5, ev)),
    naturalColor: true,
    isCustom: true,
    lut,
  };
}

/**
 * Scans an RGBA camera frame for a Nothing / VERLAN QR code in real time.
 */
export function scanImageDataForPresetQr(imageData: ImageData): NothingCameraPreset | null {
  const code = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (!code || !code.data) return null;
  return decodeNothingOrVerlanQrPayload(code.data);
}

/**
 * Generates a Nothing Dot-Matrix + iOS 27 Liquid Glass styled shareable QR Preset Card PNG Data URL.
 */
export async function renderNothingQrShareCard(preset: NothingCameraPreset): Promise<string> {
  const payload = encodePresetToQrPayload(preset);
  const qrMatrix = createQrCode(payload, { errorCorrectionLevel: 'M' });
  const moduleCount = qrMatrix.modules.size;
  const moduleData = qrMatrix.modules.data;

  const cardW = 720;
  const cardH = 920;
  const canvas = document.createElement('canvas');
  canvas.width = cardW;
  canvas.height = cardH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return qrToDataUrl(payload, { width: 512, margin: 2 });
  }

  // Obsidian spatial glass background with subtle dual-swatch ambient glow
  const bgGrad = ctx.createLinearGradient(0, 0, cardW, cardH);
  bgGrad.addColorStop(0, '#0a0b10');
  bgGrad.addColorStop(0.5, '#12131c');
  bgGrad.addColorStop(1, '#07080c');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, cardW, cardH);

  // Subtle ambient preset swatch orb
  const orb = ctx.createRadialGradient(cardW * 0.8, cardH * 0.16, 10, cardW * 0.8, cardH * 0.16, 320);
  orb.addColorStop(0, `${preset.swatchColors[0]}44`);
  orb.addColorStop(1, 'transparent');
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, cardW, cardH);

  // Nothing Dot-Matrix Grid Background Accent
  ctx.fillStyle = 'rgba(255, 255, 255, 0.055)';
  for (let y = 28; y < cardH - 28; y += 20) {
    for (let x = 28; x < cardW - 28; x += 20) {
      ctx.beginPath();
      ctx.arc(x, y, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Outer Liquid Glass Card Frame
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(28, 28, cardW - 56, cardH - 56, 40);
  ctx.stroke();

  // Header Brand & Red Nothing Accent Dot
  ctx.fillStyle = '#d71921';
  ctx.beginPath();
  ctx.arc(76, 86, 8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 24px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('VERLAN · NOTHING LUT', 98, 94);

  // White High-Contrast Rounded QR Quiet Zone Plate (guarantees instant scan reliability)
  const plateSize = 520;
  const plateX = (cardW - plateSize) / 2;
  const plateY = 148;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(plateX, plateY, plateSize, plateSize, 36);
  ctx.fill();

  // Render QR Modules in Signature Nothing Dot-Matrix Style
  const quietPad = 38;
  const qrDrawSize = plateSize - quietPad * 2;
  const cell = qrDrawSize / moduleCount;

  ctx.fillStyle = '#090a0f';
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (moduleData[row * moduleCount + col]) {
        const cx = plateX + quietPad + col * cell + cell / 2;
        const cy = plateY + quietPad + row * cell + cell / 2;
        const isFinderCorner =
          (row < 7 && col < 7) ||
          (row < 7 && col >= moduleCount - 7) ||
          (row >= moduleCount - 7 && col < 7);

        if (isFinderCorner) {
          // Solid crisp finder patterns for instantaneous camera lock-on
          ctx.fillRect(
            plateX + quietPad + col * cell - 0.35,
            plateY + quietPad + row * cell - 0.35,
            cell + 0.7,
            cell + 0.7
          );
        } else {
          // Signature Nothing circular dot-matrix data modules
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 0.44, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // Preset Title & Optical Metadata Footer
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 38px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(preset.name, 72, 742);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.font = '600 20px "Inter", -apple-system, sans-serif';
  ctx.fillText(preset.subtitle, 72, 778);

  // Optical Specs Pill Row
  const specsText = `LENS ${preset.recommendedLensStop}x   ·   EV ${
    preset.recommendedEv >= 0 ? '+' : ''
  }${preset.recommendedEv.toFixed(1)}   ·   LUT ${Math.round(preset.defaultIntensity * 100)}%`;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.roundRect(72, 808, cardW - 144, 52, 26);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 17px "JetBrains Mono", monospace';
  ctx.fillText(specsText, 98, 840);

  return canvas.toDataURL('image/png');
}
