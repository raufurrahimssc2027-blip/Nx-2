/**
 * Samples a student's profile photo on a tiny offscreen canvas to derive a
 * harmonious primary + secondary border color palette that visually matches
 * the actual image. Falls back deterministically if CORS blocks pixel access.
 */

export interface AvatarBorderPalette {
  primaryRgb: string;   // "r, g, b"
  secondaryRgb: string; // "r, g, b"
  glowRgb: string;      // "r, g, b"
}

const DEFAULT_PALETTE: AvatarBorderPalette = {
  primaryRgb: '56, 189, 248',
  secondaryRgb: '99, 102, 241',
  glowRgb: '56, 189, 248',
};

const paletteCache = new Map<string, AvatarBorderPalette>();

function clamp(v: number, min = 0, max = 255): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function boostColor(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const avg = (r + g + b) / 3;
  // Boost saturation mildly so muted skin/fabric tones still read as a refined accent border
  const boost = max - min < 32 ? 1.05 : 1.38;
  let nr = avg + (r - avg) * boost;
  let ng = avg + (g - avg) * boost;
  let nb = avg + (b - avg) * boost;

  // Lift very dark colors slightly so the border stays legible against night themes
  const lum = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
  if (lum < 95) {
    const lift = 95 - lum;
    nr += lift * 0.85;
    ng += lift * 0.85;
    nb += lift * 0.85;
  } else if (lum > 225) {
    const dim = lum - 210;
    nr -= dim * 0.7;
    ng -= dim * 0.7;
    nb -= dim * 0.7;
  }
  return [clamp(nr), clamp(ng), clamp(nb)];
}

function hashFallbackPalette(seed: string): AvatarBorderPalette {
  if (!seed) return DEFAULT_PALETTE;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const presets: AvatarBorderPalette[] = [
    { primaryRgb: '56, 189, 248', secondaryRgb: '59, 130, 246', glowRgb: '56, 189, 248' },
    { primaryRgb: '251, 146, 60', secondaryRgb: '244, 63, 94', glowRgb: '251, 146, 60' },
    { primaryRgb: '52, 211, 153', secondaryRgb: '14, 165, 233', glowRgb: '52, 211, 153' },
    { primaryRgb: '167, 139, 250', secondaryRgb: '236, 72, 153', glowRgb: '167, 139, 250' },
    { primaryRgb: '250, 204, 21', secondaryRgb: '249, 115, 22', glowRgb: '250, 204, 21' },
    { primaryRgb: '45, 212, 191', secondaryRgb: '59, 130, 246', glowRgb: '45, 212, 191' },
  ];
  return presets[Math.abs(h) % presets.length];
}

export function getInitialAvatarBorderPalette(src?: string | null, name?: string | null): AvatarBorderPalette {
  const key = (src || name || '').trim();
  if (!key) return DEFAULT_PALETTE;
  return paletteCache.get(key) || hashFallbackPalette(key);
}

export function extractAvatarBorderPalette(
  src?: string | null,
  fallbackSeed?: string | null
): Promise<AvatarBorderPalette> {
  const cleanSrc = (src || '').trim();
  if (!cleanSrc) {
    return Promise.resolve(hashFallbackPalette((fallbackSeed || '').trim()));
  }

  const cached = paletteCache.get(cleanSrc);
  if (cached) {
    return Promise.resolve(cached);
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(hashFallbackPalette(cleanSrc));
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    let settled = false;
    const finish = (palette: AvatarBorderPalette) => {
      if (settled) return;
      settled = true;
      if (paletteCache.size > 120) {
        paletteCache.clear();
      }
      paletteCache.set(cleanSrc, palette);
      resolve(palette);
    };

    const timeoutId = window.setTimeout(() => {
      finish(hashFallbackPalette(cleanSrc));
    }, 3000);

    img.onload = () => {
      window.clearTimeout(timeoutId);
      try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          finish(hashFallbackPalette(cleanSrc));
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        // Bucket colors by coarse hue so we extract distinct primary + secondary accents
        const buckets = new Map<number, { r: number; g: number; b: number; w: number }>();
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumW = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 140) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          const lum = (r + g + b) / 3;

          // Skip blown-out white or pure black background pixels
          if (lum > 246 || lum < 12) continue;

          // Slightly prefer outer/edge + saturated pixels to harmonize with the border frame
          const pxIdx = i / 4;
          const x = pxIdx % size;
          const y = Math.floor(pxIdx / size);
          const edgeDist = Math.min(x, y, size - 1 - x, size - 1 - y);
          const edgeBonus = edgeDist <= 4 ? 1.45 : 1.0;
          const weight = (0.35 + sat * 2.2) * edgeBonus;

          sumR += r * weight;
          sumG += g * weight;
          sumB += b * weight;
          sumW += weight;

          const bin = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
          const cur = buckets.get(bin);
          if (cur) {
            cur.r += r * weight;
            cur.g += g * weight;
            cur.b += b * weight;
            cur.w += weight;
          } else {
            buckets.set(bin, { r: r * weight, g: g * weight, b: b * weight, w: weight });
          }
        }

        if (sumW <= 0) {
          finish(hashFallbackPalette(cleanSrc));
          return;
        }

        const sorted = Array.from(buckets.values()).sort((a, b) => b.w - a.w);
        const top1 = sorted[0];
        const avgR = sumR / sumW;
        const avgG = sumG / sumW;
        const avgB = sumB / sumW;

        const [pR, pG, pB] = top1
          ? boostColor(top1.r / top1.w, top1.g / top1.w, top1.b / top1.w)
          : boostColor(avgR, avgG, avgB);

        // Pick a second distinct bucket for a richer gradient edge
        const top2 = sorted.find((cand) => {
          const dr = cand.r / cand.w - (top1 ? top1.r / top1.w : avgR);
          const dg = cand.g / cand.w - (top1 ? top1.g / top1.w : avgG);
          const db = cand.b / cand.w - (top1 ? top1.b / top1.w : avgB);
          return Math.sqrt(dr * dr + dg * dg + db * db) > 48;
        });

        const [sR, sG, sB] = top2
          ? boostColor(top2.r / top2.w, top2.g / top2.w, top2.b / top2.w)
          : boostColor(
              clamp(pR + 28),
              clamp(pG + 14),
              clamp(pB + 34)
            );

        finish({
          primaryRgb: `${pR}, ${pG}, ${pB}`,
          secondaryRgb: `${sR}, ${sG}, ${sB}`,
          glowRgb: `${pR}, ${pG}, ${pB}`,
        });
      } catch {
        // Canvas tainted by CORS — gracefully fall back to deterministic matching palette
        finish(hashFallbackPalette(cleanSrc));
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeoutId);
      finish(hashFallbackPalette(cleanSrc));
    };

    img.src = cleanSrc;
  });
}
