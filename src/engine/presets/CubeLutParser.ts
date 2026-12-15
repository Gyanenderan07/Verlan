import type { Lut3DPayload } from '../camera/WebGL2LutRenderer';

export type ColorTransform3D = (r: number, g: number, b: number) => [number, number, number];

/**
 * Parses standard Adobe / Iridas .CUBE 3D LUT files (17x17x17, 33x33x33, 64x64x64, etc.)
 * into a packed RGB8 Uint8Array ready for hardware WebGL2 sampler3D trilinear lookup.
 */
export function parseCubeLut(cubeText: string, fallbackTitle = 'Imported LUT'): Lut3DPayload {
  const lines = cubeText.split(/\r?\n/);
  let title = fallbackTitle;
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const floatTriples: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    if (line.toUpperCase().startsWith('TITLE')) {
      const match = line.match(/TITLE\s+"?([^"]+)"?/i);
      if (match?.[1]) title = match[1].trim();
      continue;
    }

    if (line.toUpperCase().startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      const parsed = parseInt(parts[1], 10);
      if (!Number.isNaN(parsed) && parsed >= 2 && parsed <= 129) {
        size = parsed;
      }
      continue;
    }

    if (line.toUpperCase().startsWith('LUT_1D_SIZE')) {
      throw new Error('1D LUT detected. Please import a 3D .CUBE LUT (17x17x17 or 33x33x33).');
    }

    if (line.toUpperCase().startsWith('DOMAIN_MIN')) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length >= 3 && p.every((n) => !Number.isNaN(n))) {
        domainMin = [p[0], p[1], p[2]];
      }
      continue;
    }

    if (line.toUpperCase().startsWith('DOMAIN_MAX')) {
      const p = line.split(/\s+/).slice(1).map(Number);
      if (p.length >= 3 && p.every((n) => !Number.isNaN(n))) {
        domainMax = [p[0], p[1], p[2]];
      }
      continue;
    }

    // Numeric RGB triplet line
    const firstChar = line[0];
    if (
      (firstChar >= '0' && firstChar <= '9') ||
      firstChar === '-' ||
      firstChar === '+' ||
      firstChar === '.'
    ) {
      const nums = line.split(/\s+/);
      if (nums.length >= 3) {
        const r = parseFloat(nums[0]);
        const g = parseFloat(nums[1]);
        const b = parseFloat(nums[2]);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
          floatTriples.push(r, g, b);
        }
      }
    }
  }

  const totalEntries = floatTriples.length / 3;
  if (size === 0 && totalEntries >= 8) {
    const inferred = Math.round(Math.cbrt(totalEntries));
    if (inferred * inferred * inferred === totalEntries) {
      size = inferred;
    }
  }

  if (size < 2 || totalEntries < size * size * size) {
    throw new Error(
      `Invalid .CUBE LUT file: expected ${size > 0 ? size ** 3 : 'N³'} RGB triplets, found ${totalEntries}.`
    );
  }

  const expectedValues = size * size * size * 3;
  const data = new Uint8Array(expectedValues);
  const spanR = domainMax[0] - domainMin[0] || 1;
  const spanG = domainMax[1] - domainMin[1] || 1;
  const spanB = domainMax[2] - domainMin[2] || 1;

  for (let idx = 0; idx < expectedValues; idx += 3) {
    const nr = (floatTriples[idx] - domainMin[0]) / spanR;
    const ng = (floatTriples[idx + 1] - domainMin[1]) / spanG;
    const nb = (floatTriples[idx + 2] - domainMin[2]) / spanB;

    data[idx] = Math.max(0, Math.min(255, Math.round(nr * 255)));
    data[idx + 1] = Math.max(0, Math.min(255, Math.round(ng * 255)));
    data[idx + 2] = Math.max(0, Math.min(255, Math.round(nb * 255)));
  }

  return { title, size, data };
}

/**
 * Procedurally builds a 3D LUT (17x17x17 or 33x33x33) in standard .CUBE R-fastest order.
 */
export function buildProceduralLut3D(
  title: string,
  size: number,
  transform: ColorTransform3D
): Lut3DPayload {
  const data = new Uint8Array(size * size * size * 3);
  const denom = size - 1;
  let ptr = 0;

  for (let b = 0; b < size; b++) {
    const bf = b / denom;
    for (let g = 0; g < size; g++) {
      const gf = g / denom;
      for (let r = 0; r < size; r++) {
        const rf = r / denom;
        const [or, og, ob] = transform(rf, gf, bf);
        data[ptr++] = Math.max(0, Math.min(255, Math.round(or * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(og * 255)));
        data[ptr++] = Math.max(0, Math.min(255, Math.round(ob * 255)));
      }
    }
  }

  return { title, size, data };
}

/**
 * Trilinearly resamples any 3D LUT from source size M to target size N
 * (used to compress custom .CUBE LUTs into compact 5x5x5 QR lattices and expand back to 17x17x17).
 */
export function resampleLut3D(source: Lut3DPayload, targetSize: number): Lut3DPayload {
  if (source.size === targetSize) return source;

  const srcN = source.size;
  const srcData = source.data;

  const sampleAt = (ri: number, gi: number, bi: number, chan: number): number => {
    const clampedR = Math.max(0, Math.min(srcN - 1, ri));
    const clampedG = Math.max(0, Math.min(srcN - 1, gi));
    const clampedB = Math.max(0, Math.min(srcN - 1, bi));
    const idx = ((clampedB * srcN + clampedG) * srcN + clampedR) * 3 + chan;
    return srcData[idx] / 255;
  };

  return buildProceduralLut3D(source.title, targetSize, (r, g, b) => {
    const rx = r * (srcN - 1);
    const gy = g * (srcN - 1);
    const bz = b * (srcN - 1);

    const r0 = Math.floor(rx);
    const g0 = Math.floor(gy);
    const b0 = Math.floor(bz);
    const r1 = Math.min(srcN - 1, r0 + 1);
    const g1 = Math.min(srcN - 1, g0 + 1);
    const b1 = Math.min(srcN - 1, b0 + 1);

    const fr = rx - r0;
    const fg = gy - g0;
    const fb = bz - b0;

    const out: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const c000 = sampleAt(r0, g0, b0, c);
      const c100 = sampleAt(r1, g0, b0, c);
      const c010 = sampleAt(r0, g1, b0, c);
      const c110 = sampleAt(r1, g1, b0, c);
      const c001 = sampleAt(r0, g0, b1, c);
      const c101 = sampleAt(r1, g0, b1, c);
      const c011 = sampleAt(r0, g1, b1, c);
      const c111 = sampleAt(r1, g1, b1, c);

      const c00 = c000 * (1 - fr) + c100 * fr;
      const c10 = c010 * (1 - fr) + c110 * fr;
      const c01 = c001 * (1 - fr) + c101 * fr;
      const c11 = c011 * (1 - fr) + c111 * fr;

      const c0 = c00 * (1 - fg) + c10 * fg;
      const c1 = c01 * (1 - fg) + c11 * fg;

      out[c] = c0 * (1 - fb) + c1 * fb;
    }
    return out;
  });
}

/**
 * Exports a Lut3DPayload back into standard Adobe .CUBE ASCII format.
 */
export function serializeLutToCube(lut: Lut3DPayload): string {
  const lines: string[] = [
    '# Generated by VERLAN Optical LUT Engine',
    `TITLE "${lut.title.replace(/"/g, '')}"`,
    `LUT_3D_SIZE ${lut.size}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
  ];

  for (let i = 0; i < lut.data.length; i += 3) {
    const r = (lut.data[i] / 255).toFixed(6);
    const g = (lut.data[i + 1] / 255).toFixed(6);
    const b = (lut.data[i + 2] / 255).toFixed(6);
    lines.push(`${r} ${g} ${b}`);
  }

  return lines.join('\n');
}
