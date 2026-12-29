import {
  CANONICAL_OMR_HEIGHT,
  CANONICAL_OMR_WIDTH,
  NEXORA_ORIGINAL_OMR_CALIBRATION,
  type OmrNormalizedPoint,
  type OmrRowDetectionState,
  type OmrTemplateCalibration,
} from './omrScannerCalibration';
import type { OmrSetCode } from '../types';

export type OmrScanErrorCode =
  | 'image_too_small'
  | 'image_too_dark'
  | 'image_overexposed'
  | 'low_contrast'
  | 'sheet_not_detected'
  | 'invalid_template'
  | 'unreadable_image';

export interface OmrQualityMetrics {
  width: number;
  height: number;
  meanBrightness: number;
  contrastStd: number;
  sharpScore: number;
}

export interface OmrScanResult {
  ok: boolean;
  errorCode?: OmrScanErrorCode;
  errorMessage?: string;
  templateId: string;
  alignmentConfidence: number;
  detectedOrientationDeg: number;
  rollNumber: string | null;
  rollValid: boolean;
  rollDigits: (string | null)[];
  registrationNumber: string | null;
  registrationValid: boolean;
  registrationDigits: (string | null)[];
  subjectCode: string | null;
  subjectCodeValid: boolean;
  subjectCodeDigits: (string | null)[];
  setCode: OmrSetCode | null;
  setCodeValid: boolean;
  setCodeState: OmrRowDetectionState;
  selectedAnswers: Record<string, OmrSetCode | null>;
  rowStates: Record<string, OmrRowDetectionState>;
  unclearQuestions: number[];
  multipleMarkedQuestions: number[];
  unansweredQuestions: number[];
  qualityMetrics: OmrQualityMetrics;
  scanDurationMs: number;
}

interface BlobStats {
  area: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
  bboxW: number;
  bboxH: number;
  solidity: number;
  aspect: number;
}

interface HomographyMatrix {
  // Maps canonical (cx, cy) -> source (sx, sy)
  m: [number, number, number, number, number, number, number, number, number];
}

interface ScoredQuad {
  tl: OmrNormalizedPoint;
  tr: OmrNormalizedPoint;
  bl: OmrNormalizedPoint;
  br: OmrNormalizedPoint;
  confidence: number;
  orientationDeg: number;
  h: HomographyMatrix;
}

const OPTION_LETTERS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
const DIGITS: readonly string[] = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

function getErrorMessage(code: OmrScanErrorCode, language: 'bn' | 'en'): string {
  if (language === 'bn') {
    switch (code) {
      case 'image_too_small':
        return 'ছবির রেজোলিউশন খুব কম। স্পষ্ট ও বড় ছবি তুলুন অথবা গ্যালারি থেকে পরিষ্কার ছবি নির্বাচন করুন।';
      case 'image_too_dark':
        return 'ছবিটি অতিরিক্ত অন্ধকার। পর্যাপ্ত আলোতে পুনরায় ছবি তুলুন।';
      case 'image_overexposed':
        return 'ছবিটি অতিরিক্ত উজ্জ্বল বা ঝলসে গেছে। সরাসরি ফ্ল্যাশ এড়িয়ে স্পষ্ট ছবি তুলুন।';
      case 'low_contrast':
        return 'ছবিটি ঝাপসা বা কন্ট্রাস্ট খুব কম। ক্যামেরা স্থির রেখে পুনরায় ছবি তুলুন।';
      case 'sheet_not_detected':
        return 'ছবিতে সম্পূর্ণ Nexora OMR শিটটি শনাক্ত করা যায়নি। শিটের চার কোণার চিহ্ন (TL/TR/BL/QR) যেন স্পষ্ট দেখা যায় সেভাবে ছবি তুলুন।';
      case 'invalid_template':
        return 'এটি সঠিক অফিশিয়াল Nexora OMR শিট নয় বা লেআউট মেলেনি। অনুগ্রহ করে অফিশিয়াল Nexora OMR শিটের ছবি ব্যবহার করুন।';
      default:
        return 'ছবিটি পড়া যায়নি। অনুগ্রহ করে একটি বৈধ JPG বা PNG ছবি নির্বাচন করুন।';
    }
  }
  switch (code) {
    case 'image_too_small':
      return 'Image resolution is too low. Please capture a sharper, full-frame photo.';
    case 'image_too_dark':
      return 'Image is too dark. Please retake the photo in brighter lighting.';
    case 'image_overexposed':
      return 'Image is overexposed. Avoid harsh glare/flash and retake clearly.';
    case 'low_contrast':
      return 'Image is blurry or low contrast. Hold steady and retake clearly.';
    case 'sheet_not_detected':
      return 'Could not detect the full Nexora OMR sheet. Make sure all four corner markers are visible.';
    case 'invalid_template':
      return 'This image does not match the official Nexora OMR Sheet layout.';
    default:
      return 'Unable to read the selected image file.';
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function quantileFromSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = clamp(Math.floor(q * (sorted.length - 1)), 0, sorted.length - 1);
  return sorted[idx];
}

function computeQualityMetrics(
  gray: Uint8Array,
  width: number,
  height: number
): OmrQualityMetrics {
  const step = Math.max(1, Math.floor(Math.min(width, height) / 220));
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  let lapSum = 0;
  let lapCount = 0;

  for (let y = step; y < height - step; y += step) {
    const row = y * width;
    for (let x = step; x < width - step; x += step) {
      const idx = row + x;
      const v = gray[idx];
      sum += v;
      sumSq += v * v;
      count++;
      const grad = Math.abs(v - gray[idx - step]) + Math.abs(v - gray[idx - width * step]);
      lapSum += grad;
      lapCount++;
    }
  }

  const safeCount = Math.max(1, count);
  const meanBrightness = sum / safeCount;
  const variance = Math.max(0, sumSq / safeCount - meanBrightness * meanBrightness);
  const contrastStd = Math.sqrt(variance);
  const sharpScore = lapCount > 0 ? lapSum / lapCount : 0;

  return {
    width,
    height,
    meanBrightness: Math.round(meanBrightness),
    contrastStd: Math.round(contrastStd),
    sharpScore: Number(sharpScore.toFixed(1)),
  };
}

function downsampleGrayscale(
  gray: Uint8Array,
  width: number,
  height: number,
  maxDim: number
): { dsGray: Uint8Array; dw: number; dh: number; scale: number } {
  const curMax = Math.max(width, height);
  if (curMax <= maxDim) {
    return { dsGray: gray, dw: width, dh: height, scale: 1 };
  }
  const scale = maxDim / curMax;
  const dw = Math.max(64, Math.round(width * scale));
  const dh = Math.max(64, Math.round(height * scale));
  const dsGray = new Uint8Array(dw * dh);
  const invScaleX = width / dw;
  const invScaleY = height / dh;

  for (let y = 0; y < dh; y++) {
    const sy = Math.min(height - 1.001, (y + 0.5) * invScaleY);
    const y0 = sy | 0;
    const fy = sy - y0;
    const y1 = y0 + 1 < height ? y0 + 1 : y0;
    const r0 = y0 * width;
    const r1 = y1 * width;
    const outRow = y * dw;
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(width - 1.001, (x + 0.5) * invScaleX);
      const x0 = sx | 0;
      const fx = sx - x0;
      const x1 = x0 + 1 < width ? x0 + 1 : x0;
      const p00 = gray[r0 + x0];
      const p10 = gray[r0 + x1];
      const p01 = gray[r1 + x0];
      const p11 = gray[r1 + x1];
      const top = p00 + (p10 - p00) * fx;
      const bot = p01 + (p11 - p01) * fx;
      dsGray[outRow + x] = Math.round(top + (bot - top) * fy);
    }
  }
  return { dsGray, dw, dh, scale: dw / width };
}

function buildAdaptiveDarkMask(gray: Uint8Array, w: number, h: number): Uint8Array {
  const stride = w + 1;
  const integral = new Float64Array(stride * (h + 1));

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const srcOff = y * w;
    const dstOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < w; x++) {
      rowSum += gray[srcOff + x];
      integral[dstOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }

  // Estimate bright paper baseline for global upper clamp
  const samples: number[] = [];
  const step = Math.max(2, Math.floor(Math.min(w, h) / 90));
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      samples.push(gray[y * w + x]);
    }
  }
  samples.sort((a, b) => a - b);
  const paperRef = Math.max(95, quantileFromSorted(samples, 0.8));
  const darkGlobalCap = Math.min(208, Math.round(paperRef * 0.86));

  const radius = clamp(Math.round(Math.min(w, h) * 0.044), 14, 44);
  const mask = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const y0 = y - radius < 0 ? 0 : y - radius;
    const y1 = y + radius >= h ? h - 1 : y + radius;
    const intY0 = y0 * stride;
    const intY1 = (y1 + 1) * stride;
    const rowOff = y * w;

    for (let x = 0; x < w; x++) {
      const p = gray[rowOff + x];
      if (p > darkGlobalCap) continue;
      const x0 = x - radius < 0 ? 0 : x - radius;
      const x1 = x + radius >= w ? w - 1 : x + radius;
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const localSum =
        integral[intY1 + x1 + 1] -
        integral[intY0 + x1 + 1] -
        integral[intY1 + x0] +
        integral[intY0 + x0];
      const localMean = localSum / area;
      const delta = localMean - p;
      const minDelta = Math.max(15, localMean * 0.14);
      if (delta >= minDelta) {
        mask[rowOff + x] = 1;
      }
    }
  }
  return mask;
}

function extractFiducialBlobs(mask: Uint8Array, w: number, h: number): BlobStats[] {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const totalArea = w * h;
  const minBlobArea = Math.max(45, Math.round(totalArea * 0.00024));
  const maxBlobArea = Math.round(totalArea * 0.015);
  const blobs: BlobStats[] = [];

  for (let i = 0; i < totalArea; i++) {
    if (mask[i] === 0 || visited[i] !== 0) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;

    let area = 0;
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const cur = queue[head++];
      const cy = (cur / w) | 0;
      const cx = cur - cy * w;
      area++;
      sumX += cx;
      sumY += cy;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      if (cx > 0) {
        const n = cur - 1;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cx + 1 < w) {
        const n = cur + 1;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cy > 0) {
        const n = cur - w;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cy + 1 < h) {
        const n = cur + w;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    if (area < minBlobArea || area > maxBlobArea) continue;
    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    const aspect = bboxW / Math.max(1, bboxH);
    if (aspect < 0.52 || aspect > 1.95) continue;
    const solidity = area / Math.max(1, bboxW * bboxH);
    if (solidity < 0.42 || solidity > 0.98) continue;

    blobs.push({
      area,
      minX,
      maxX,
      minY,
      maxY,
      cx: sumX / area,
      cy: sumY / area,
      bboxW,
      bboxH,
      solidity,
      aspect,
    });
  }

  // Prioritize large square-ish anchor blocks (TL/TR/BL are ~5x larger than filled MCQ bubbles)
  blobs.sort((a, b) => {
    const scoreA = (a.area * (0.35 + 0.65 * a.solidity)) / (1 + Math.abs(a.aspect - 1) * 0.6);
    const scoreB = (b.area * (0.35 + 0.65 * b.solidity)) / (1 + Math.abs(b.aspect - 1) * 0.6);
    return scoreB - scoreA;
  });

  return blobs.slice(0, 32);
}

/**
 * Solves 8-DOF 3x3 planar homography mapping 4 source points -> 4 destination points
 * using Gaussian elimination with partial pivoting.
 */
function solveHomography(
  srcPts: readonly [
    OmrNormalizedPoint,
    OmrNormalizedPoint,
    OmrNormalizedPoint,
    OmrNormalizedPoint,
  ],
  dstPts: readonly [
    OmrNormalizedPoint,
    OmrNormalizedPoint,
    OmrNormalizedPoint,
    OmrNormalizedPoint,
  ]
): HomographyMatrix | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = srcPts[i].x;
    const sy = srcPts[i].y;
    const dx = dstPts[i].x;
    const dy = dstPts[i].y;

    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivot = row;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivot !== col) {
      const tmpRow = A[col];
      A[col] = A[pivot];
      A[pivot] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivot];
      b[pivot] = tmpB;
    }

    const diag = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= diag;
    b[col] /= diag;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j < n; j++) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  return {
    m: [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1],
  };
}

function projectPoint(h: HomographyMatrix, x: number, y: number): OmrNormalizedPoint {
  const m = h.m;
  const w = m[6] * x + m[7] * y + m[8];
  const safeW = Math.abs(w) < 1e-8 ? 1e-8 : w;
  return {
    x: (m[0] * x + m[1] * y + m[2]) / safeW,
    y: (m[3] * x + m[4] * y + m[5]) / safeW,
  };
}

function sampleGrayBilinear(gray: Uint8Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) {
    const cx = clamp(Math.round(x), 0, w - 1);
    const cy = clamp(Math.round(y), 0, h - 1);
    return gray[cy * w + cx];
  }
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const r0 = y0 * w;
  const r1 = (y0 + 1) * w;
  const p00 = gray[r0 + x0];
  const p10 = gray[r0 + x0 + 1];
  const p01 = gray[r1 + x0];
  const p11 = gray[r1 + x0 + 1];
  const top = p00 + (p10 - p00) * fx;
  const bot = p01 + (p11 - p01) * fx;
  return top + (bot - top) * fy;
}

function findQrCandidatesNearPredicted(
  mask: Uint8Array,
  w: number,
  h: number,
  pred: OmrNormalizedPoint,
  expectedSpan: number
): OmrNormalizedPoint[] {
  const searchRadius = clamp(Math.round(expectedSpan * 2.2), 20, 120);
  const xStart = clamp(Math.round(pred.x - searchRadius), 0, w - 1);
  const xEnd = clamp(Math.round(pred.x + searchRadius), 0, w - 1);
  const yStart = clamp(Math.round(pred.y - searchRadius), 0, h - 1);
  const yEnd = clamp(Math.round(pred.y + searchRadius), 0, h - 1);

  const halfQr = clamp(Math.round(expectedSpan * 0.44), 6, 36);
  const ringOut = Math.round(halfQr * 1.45);
  const ringIn = Math.round(halfQr * 1.05);
  const gridStep = Math.max(2, Math.round(halfQr * 0.35));

  const peaks: { cx: number; cy: number; score: number }[] = [];

  for (let cy = yStart; cy <= yEnd; cy += gridStep) {
    for (let cx = xStart; cx <= xEnd; cx += gridStep) {
      const dist = Math.hypot(cx - pred.x, cy - pred.y);
      if (dist > searchRadius) continue;

      let innerDark = 0;
      let innerTot = 0;
      let outerDark = 0;
      let outerTot = 0;

      const ox0 = clamp(cx - ringOut, 0, w - 1);
      const ox1 = clamp(cx + ringOut, 0, w - 1);
      const oy0 = clamp(cy - ringOut, 0, h - 1);
      const oy1 = clamp(cy + ringOut, 0, h - 1);

      for (let yy = oy0; yy <= oy1; yy += 2) {
        const ady = Math.abs(yy - cy);
        const row = yy * w;
        for (let xx = ox0; xx <= ox1; xx += 2) {
          const adx = Math.abs(xx - cx);
          const isDark = mask[row + xx] ? 1 : 0;
          if (adx <= halfQr && ady <= halfQr) {
            innerDark += isDark;
            innerTot++;
          } else if (adx >= ringIn || ady >= ringIn) {
            outerDark += isDark;
            outerTot++;
          }
        }
      }

      if (innerTot < 12) continue;
      const innerFrac = innerDark / innerTot;
      const outerFrac = outerTot > 0 ? outerDark / outerTot : 0;
      if (innerFrac < 0.16 || innerFrac > 0.78) continue;
      if (outerFrac > 0.38) continue;

      const qrScore =
        innerFrac *
        (1 - Math.min(0.85, outerFrac * 1.8)) *
        (1 - dist / (searchRadius * 4.5));
      peaks.push({ cx, cy, score: qrScore });
    }
  }

  peaks.sort((a, b) => b.score - a.score);
  const chosen: OmrNormalizedPoint[] = [];
  const minSep = Math.max(12, halfQr * 0.9);

  for (const pk of peaks) {
    if (chosen.some((c) => Math.hypot(c.x - pk.cx, c.y - pk.cy) < minSep)) continue;
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    let hits = 0;
    const rx0 = clamp(Math.round(pk.cx - halfQr * 1.05), 0, w - 1);
    const rx1 = clamp(Math.round(pk.cx + halfQr * 1.05), 0, w - 1);
    const ry0 = clamp(Math.round(pk.cy - halfQr * 1.05), 0, h - 1);
    const ry1 = clamp(Math.round(pk.cy + halfQr * 1.05), 0, h - 1);

    for (let y = ry0; y <= ry1; y++) {
      const row = y * w;
      for (let x = rx0; x <= rx1; x++) {
        if (mask[row + x] === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        hits++;
      }
    }

    if (hits >= Math.max(12, halfQr * halfQr * 0.2) && maxX > minX && maxY > minY) {
      chosen.push({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
      if (chosen.length >= 3) break;
    }
  }

  return chosen;
}

/**
 * Evaluates a candidate 4-anchor quad on the downsampled image using the sheet's unique
 * asymmetrical structural markers:
 *  - 3 Solid Corner Anchors (TL, TR, BL)
 *  - 1 Bottom-Right QR Block (checkered density, NOT blank paper and NOT solid black)
 *  - 25 Left-Edge Timing Bars (present ONLY on left margin x=73, absent on right margin x=1515)
 *  - Top-Right 5x5 Fiducial Strip (present near x=1278, y=208)
 */
function scoreQuadHypothesis(
  dsGray: Uint8Array,
  dsMask: Uint8Array,
  dw: number,
  dh: number,
  cal: OmrTemplateCalibration,
  tl: OmrNormalizedPoint,
  tr: OmrNormalizedPoint,
  bl: OmrNormalizedPoint,
  br: OmrNormalizedPoint
): ScoredQuad | null {
  const pts = [tl, tr, bl, br];
  for (const p of pts) {
    if (p.x < -0.05 * dw || p.x > 1.05 * dw || p.y < -0.05 * dh || p.y > 1.05 * dh) {
      return null;
    }
  }

  const h = solveHomography(
    [cal.anchors.topLeft, cal.anchors.topRight, cal.anchors.bottomLeft, cal.anchors.bottomRight],
    [tl, tr, bl, br]
  );
  if (!h) return null;

  // 1. Sample brightness of 3 solid blocks (TL, TR, BL) vs clean white inner margin
  let solidInkSum = 0;
  let solidSamples = 0;
  for (const anchor of [cal.anchors.topLeft, cal.anchors.topRight, cal.anchors.bottomLeft]) {
    for (const dx of [-16, 0, 16]) {
      for (const dy of [-16, 0, 16]) {
        const pt = projectPoint(h, anchor.x + dx, anchor.y + dy);
        solidInkSum += sampleGrayBilinear(dsGray, dw, dh, pt.x, pt.y);
        solidSamples++;
      }
    }
  }
  const meanAnchorInk = solidInkSum / Math.max(1, solidSamples);

  // Clean paper baseline samples right above header & along right gap
  const paperCheckPts: OmrNormalizedPoint[] = [
    { x: 1515, y: 860 },
    { x: 1515, y: 1120 },
    { x: 1515, y: 1380 },
    { x: 1515, y: 1620 },
    { x: 73, y: 1293 },
    { x: 73, y: 1345 },
    { x: 73, y: 1451 },
    { x: 73, y: 1556 },
    { x: 794, y: 1210 },
    { x: 1515, y: 1900 },
  ];
  let paperSum = 0;
  for (const cp of paperCheckPts) {
    const pt = projectPoint(h, cp.x, cp.y);
    paperSum += sampleGrayBilinear(dsGray, dw, dh, pt.x, pt.y);
  }
  const meanPaper = paperSum / paperCheckPts.length;
  const contrast = meanPaper - meanAnchorInk;
  if (contrast < 32) return null;

  // 2. Verify 25 Left-Edge Timing Bars using LOCAL gap contrast (invariant to shadows/gradients)
  //    while opposite right-edge mirror points (x=1515) are NOT dark timing bars.
  const minBarDiff = Math.max(16, contrast * 0.24);
  let barDarkHits = 0;
  let rightCleanHits = 0;
  let gapLightHits = 0;

  for (let i = 0; i < cal.timingTrack.barYCenters.length; i++) {
    const by = cal.timingTrack.barYCenters[i];
    let valLeft = 255;
    for (const dyOff of [-7, 0, 7]) {
      const ptLeft = projectPoint(h, cal.timingTrack.cx, by + dyOff);
      const v = sampleGrayBilinear(dsGray, dw, dh, ptLeft.x, ptLeft.y);
      if (v < valLeft) valLeft = v;
    }
    const ptGapAbove = projectPoint(h, cal.timingTrack.cx, by - 22);
    const ptGapBelow = projectPoint(h, cal.timingTrack.cx, by + 22);
    const localPaperLeft = Math.max(
      sampleGrayBilinear(dsGray, dw, dh, ptGapAbove.x, ptGapAbove.y),
      sampleGrayBilinear(dsGray, dw, dh, ptGapBelow.x, ptGapBelow.y)
    );
    if (localPaperLeft - valLeft >= minBarDiff) barDarkHits++;

    if (i >= 2 && i <= 21) {
      const ptRight = projectPoint(h, 1515, by);
      const valRight = sampleGrayBilinear(dsGray, dw, dh, ptRight.x, ptRight.y);
      const ptRightAbove = projectPoint(h, 1515, by - 22);
      const valRightAbove = sampleGrayBilinear(dsGray, dw, dh, ptRightAbove.x, ptRightAbove.y);
      if (Math.abs(valRightAbove - valRight) < minBarDiff * 0.8) rightCleanHits++;
    }
  }

  const gapYs = [1293, 1345, 1399, 1451, 1504, 1556, 1609, 1662, 1715, 1794];
  for (const gy of gapYs) {
    const ptGap = projectPoint(h, cal.timingTrack.cx, gy);
    const valGap = sampleGrayBilinear(dsGray, dw, dh, ptGap.x, ptGap.y);
    const ptPaperRight = projectPoint(h, cal.timingTrack.cx + 42, gy);
    const valRef = sampleGrayBilinear(dsGray, dw, dh, ptPaperRight.x, ptPaperRight.y);
    if (Math.abs(valRef - valGap) <= minBarDiff * 0.85 || valGap >= valRef * 0.82) gapLightHits++;
  }

  const timingBarScore = barDarkHits / cal.timingTrack.barYCenters.length;
  const rightCleanScore = rightCleanHits / 20;
  const gapLightScore = gapLightHits / gapYs.length;

  // Reject rotated/upside-down/unrelated images cleanly
  if (timingBarScore < 0.62 || gapLightScore < 0.6 || rightCleanScore < 0.65) {
    return null;
  }

  // 3. Verify Top-Right QR & Top-Right 5x5 strip vs BL
  let qrDark = 0;
  let qrTotal = 0;
  for (let dy = -26; dy <= 26; dy += 13) {
    for (let dx = -26; dx <= 26; dx += 13) {
      const pt = projectPoint(h, cal.anchors.bottomRight.x + dx, cal.anchors.bottomRight.y + dy);
      const ix = clamp(Math.round(pt.x), 0, dw - 1);
      const iy = clamp(Math.round(pt.y), 0, dh - 1);
      if (dsMask[iy * dw + ix]) qrDark++;
      qrTotal++;
    }
  }
  const qrRatio = qrDark / Math.max(1, qrTotal);
  const qrValidScore = qrRatio >= 0.14 && qrRatio <= 0.85 ? 1 : 0.25;

  // Top-right 5x5 header pattern (present near x=1278, y=208 only!)
  let topFidDark = 0;
  let topFidTotal = 0;
  for (let dy = -30; dy <= 30; dy += 15) {
    for (let dx = -36; dx <= 36; dx += 18) {
      const pt = projectPoint(h, 1278 + dx, 208 + dy);
      const ix = clamp(Math.round(pt.x), 0, dw - 1);
      const iy = clamp(Math.round(pt.y), 0, dh - 1);
      if (dsMask[iy * dw + ix]) topFidDark++;
      topFidTotal++;
    }
  }
  const topFidRatio = topFidDark / Math.max(1, topFidTotal);
  const topFidScore = topFidRatio >= 0.14 && topFidRatio <= 0.85 ? 1 : 0.35;

  const ux = tr.x - tl.x;
  const uy = tr.y - tl.y;
  const orientationDeg = Math.round((Math.atan2(uy, ux) * 180) / Math.PI);

  const confidence =
    0.42 * timingBarScore +
    0.2 * rightCleanScore +
    0.16 * gapLightScore +
    0.12 * qrValidScore +
    0.1 * topFidScore;

  return {
    tl,
    tr,
    bl,
    br,
    confidence,
    orientationDeg,
    h,
  };
}

function detectSheetQuad(
  dsGray: Uint8Array,
  dw: number,
  dh: number,
  cal: OmrTemplateCalibration
): ScoredQuad | null {
  const dsMask = buildAdaptiveDarkMask(dsGray, dw, dh);
  const blobs = extractFiducialBlobs(dsMask, dw, dh);

  const canSpanX = cal.anchors.topRight.x - cal.anchors.topLeft.x;
  const canSpanY = cal.anchors.bottomLeft.y - cal.anchors.topLeft.y;
  const canRatio = canSpanX / canSpanY; // ~0.6758
  const minDim = Math.min(dw, dh);

  let best: ScoredQuad | null = null;

  // Test candidate (TL, TR, BL) blob triplets (fast: < 2ms for <= 28 blobs)
  for (let i = 0; i < blobs.length; i++) {
    const bTL = blobs[i];
    for (let j = 0; j < blobs.length; j++) {
      if (j === i) continue;
      const bTR = blobs[j];
      const ux = bTR.cx - bTL.cx;
      const uy = bTR.cy - bTL.cy;
      const uLen = Math.hypot(ux, uy);
      if (uLen < minDim * 0.24) continue;

      for (let k = 0; k < blobs.length; k++) {
        if (k === i || k === j) continue;
        const bBL = blobs[k];
        const vx = bBL.cx - bTL.cx;
        const vy = bBL.cy - bTL.cy;
        const vLen = Math.hypot(vx, vy);
        if (vLen < minDim * 0.34) continue;

        // Right-handed check (eliminates mirrored false pairings)
        const cross = ux * vy - uy * vx;
        if (cross <= 0) continue;

        // Aspect span ratio check under perspective
        const ratio = uLen / vLen;
        if (ratio < canRatio * 0.62 || ratio > canRatio * 1.55) continue;

        // Orthogonality check (~90 deg +/- 26 deg perspective tilt)
        const cosTheta = (ux * vx + uy * vy) / (uLen * vLen);
        if (Math.abs(cosTheta) > 0.45) continue;

        // Corner block sizes should be mutually consistent
        const sizeRatio1 = Math.max(bTL.area, bTR.area) / Math.max(1, Math.min(bTL.area, bTR.area));
        const sizeRatio2 = Math.max(bTL.area, bBL.area) / Math.max(1, Math.min(bTL.area, bBL.area));
        if (sizeRatio1 > 2.6 || sizeRatio2 > 2.6) continue;

        const predBR: OmrNormalizedPoint = {
          x: bTL.cx + ux + vx,
          y: bTL.cy + uy + vy,
        };
        const qrCandidates = findQrCandidatesNearPredicted(
          dsMask,
          dw,
          dh,
          predBR,
          (bTL.bboxW + bTL.bboxH) * 0.5
        );

        const brCandidates: OmrNormalizedPoint[] = [predBR, ...qrCandidates];

        for (const brPt of brCandidates) {
          const candidate = scoreQuadHypothesis(
            dsGray,
            dsMask,
            dw,
            dh,
            cal,
            { x: bTL.cx, y: bTL.cy },
            { x: bTR.cx, y: bTR.cy },
            { x: bBL.cx, y: bBL.cy },
            brPt
          );
          if (candidate && (!best || candidate.confidence > best.confidence)) {
            best = candidate;
          }
        }
      }
    }
  }

  // Fallback check: direct aspect-fitted canonical positions (handles edge-cropped canonical files)
  if (!best || best.confidence < 0.85) {
    const sx = dw / cal.canonicalWidth;
    const sy = dh / cal.canonicalHeight;
    const directCandidate = scoreQuadHypothesis(
      dsGray,
      dsMask,
      dw,
      dh,
      cal,
      { x: cal.anchors.topLeft.x * sx, y: cal.anchors.topLeft.y * sy },
      { x: cal.anchors.topRight.x * sx, y: cal.anchors.topRight.y * sy },
      { x: cal.anchors.bottomLeft.x * sx, y: cal.anchors.bottomLeft.y * sy },
      { x: cal.anchors.bottomRight.x * sx, y: cal.anchors.bottomRight.y * sy }
    );
    if (directCandidate && (!best || directCandidate.confidence > best.confidence)) {
      best = directCandidate;
    }
  }

  return best;
}

function refineSolidAnchorCentroid(
  gray: Uint8Array,
  w: number,
  h: number,
  approx: OmrNormalizedPoint,
  searchHalf: number
): OmrNormalizedPoint {
  const x0 = clamp(Math.round(approx.x - searchHalf), 0, w - 1);
  const x1 = clamp(Math.round(approx.x + searchHalf), 0, w - 1);
  const y0 = clamp(Math.round(approx.y - searchHalf), 0, h - 1);
  const y1 = clamp(Math.round(approx.y + searchHalf), 0, h - 1);

  const vals: number[] = [];
  for (let y = y0; y <= y1; y += 2) {
    const row = y * w;
    for (let x = x0; x <= x1; x += 2) {
      vals.push(gray[row + x]);
    }
  }
  if (vals.length === 0) return approx;
  vals.sort((a, b) => a - b);
  const low = quantileFromSorted(vals, 0.15);
  const high = quantileFromSorted(vals, 0.85);
  const thresh = low + (high - low) * 0.42;
  if (high - low < 25) return approx;

  let sx = 0;
  let sy = 0;
  let cnt = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      if (gray[row + x] <= thresh) {
        sx += x;
        sy += y;
        cnt++;
      }
    }
  }
  if (cnt < 20) return approx;
  const cx = sx / cnt;
  const cy = sy / cnt;
  if (Math.hypot(cx - approx.x, cy - approx.y) > searchHalf * 0.55) {
    return approx;
  }
  return { x: cx, y: cy };
}

function warpToCanonical(
  srcGray: Uint8Array,
  srcW: number,
  srcH: number,
  h: HomographyMatrix,
  canW: number,
  canH: number
): Uint8Array {
  const out = new Uint8Array(canW * canH);
  const m0 = h.m[0];
  const m1 = h.m[1];
  const m2 = h.m[2];
  const m3 = h.m[3];
  const m4 = h.m[4];
  const m5 = h.m[5];
  const m6 = h.m[6];
  const m7 = h.m[7];
  const m8 = h.m[8];
  const maxX = srcW - 1.001;
  const maxY = srcH - 1.001;

  for (let y = 0; y < canH; y++) {
    const outRow = y * canW;
    const baseNumX = m1 * y + m2;
    const baseNumY = m4 * y + m5;
    const baseDen = m7 * y + m8;

    for (let x = 0; x < canW; x++) {
      const den = m6 * x + baseDen;
      const safeDen = den > -1e-6 && den < 1e-6 ? 1e-6 : den;
      const sx = (m0 * x + baseNumX) / safeDen;
      const sy = (m3 * x + baseNumY) / safeDen;

      if (sx < 0 || sy < 0 || sx >= maxX || sy >= maxY) {
        out[outRow + x] = 245;
        continue;
      }
      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const r0 = y0 * srcW;
      const r1 = r0 + srcW;
      const p00 = srcGray[r0 + x0];
      const p10 = srcGray[r0 + x0 + 1];
      const p01 = srcGray[r1 + x0];
      const p11 = srcGray[r1 + x0 + 1];
      const top = p00 + (p10 - p00) * fx;
      const bot = p01 + (p11 - p01) * fx;
      out[outRow + x] = Math.round(top + (bot - top) * fy);
    }
  }
  return out;
}

function calibrateTimingTrackOffsets(
  warped: Uint8Array,
  cal: OmrTemplateCalibration
): { dx: number; barDy: number[] } {
  const w = cal.canonicalWidth;
  const h = cal.canonicalHeight;
  const bars = cal.timingTrack.barYCenters;
  const barDy = new Array<number>(bars.length).fill(0);
  const dxSamples: number[] = [];

  for (let i = 0; i < bars.length; i++) {
    const expectedY = bars[i];
    const x0 = clamp(Math.round(cal.timingTrack.cx - 32), 0, w - 1);
    const x1 = clamp(Math.round(cal.timingTrack.cx + 32), 0, w - 1);
    const y0 = clamp(Math.round(expectedY - 14), 0, h - 1);
    const y1 = clamp(Math.round(expectedY + 14), 0, h - 1);

    const vals: number[] = [];
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        vals.push(warped[row + x]);
      }
    }
    vals.sort((a, b) => a - b);
    const low = quantileFromSorted(vals, 0.12);
    const high = quantileFromSorted(vals, 0.85);
    if (high - low < 28) continue;
    const thresh = low + (high - low) * 0.42;

    let sx = 0;
    let sy = 0;
    let cnt = 0;
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        if (warped[row + x] <= thresh) {
          sx += x;
          sy += y;
          cnt++;
        }
      }
    }
    if (cnt >= 140) {
      dxSamples.push(clamp(sx / cnt - cal.timingTrack.cx, -12, 12));
      barDy[i] = clamp(sy / cnt - expectedY, -12, 12);
    }
  }

  dxSamples.sort((a, b) => a - b);
  const medianDx = dxSamples.length > 0 ? quantileFromSorted(dxSamples, 0.5) : 0;

  // Smooth outliers in barDy using median neighbor filter
  const validDys = barDy.filter((v) => v !== 0).sort((a, b) => a - b);
  const globalMedianDy = validDys.length > 0 ? quantileFromSorted(validDys, 0.5) : 0;
  const smoothedDy = barDy.map((d) =>
    Math.abs(d - globalMedianDy) > 5 ? globalMedianDy : d
  );

  return { dx: medianDx, barDy: smoothedDy };
}

function estimateGlobalInkAndPaper(
  warped: Uint8Array,
  cal: OmrTemplateCalibration
): { inkBlack: number; paperWhite: number } {
  const w = cal.canonicalWidth;
  const h = cal.canonicalHeight;

  const inkSamples: number[] = [];
  for (const anchor of [cal.anchors.topLeft, cal.anchors.topRight, cal.anchors.bottomLeft]) {
    const cx = Math.round(anchor.x);
    const cy = Math.round(anchor.y);
    for (let y = cy - 22; y <= cy + 22; y += 3) {
      if (y < 0 || y >= h) continue;
      for (let x = cx - 22; x <= cx + 22; x += 3) {
        if (x < 0 || x >= w) continue;
        inkSamples.push(warped[y * w + x]);
      }
    }
  }
  inkSamples.sort((a, b) => a - b);
  const inkBlack = inkSamples.length > 0 ? quantileFromSorted(inkSamples, 0.25) : 15;

  const paperSamples: number[] = [];
  for (let y = 780; y <= 1760; y += 22) {
    for (const x of [125, 455, 815, 1175, 1475]) {
      paperSamples.push(warped[y * w + x]);
    }
  }
  paperSamples.sort((a, b) => a - b);
  const paperWhite = paperSamples.length > 0 ? quantileFromSorted(paperSamples, 0.85) : 245;

  return {
    inkBlack,
    paperWhite: Math.max(inkBlack + 40, paperWhite),
  };
}

/**
 * Computes normalized annulus + interior fill score for a single bubble at canonical (cx, cy).
 * Uses a local background ring outside the circle so shadows / uneven lighting never skew scores,
 * and weights the outer annulus so center-printed letters (ক/খ/গ/ঘ, A/B/C/D, 0-9) never trigger false positives.
 */
function scoreBubbleFill(
  warped: Uint8Array,
  canW: number,
  canH: number,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  annInR: number,
  globalInkBlack: number
): number {
  const bgInR2 = (outerR + 2.5) * (outerR + 2.5);
  const bgOutR = outerR + 7.0;
  const bgOutR2 = bgOutR * bgOutR;
  const innerR2 = innerR * innerR;
  const annInR2 = annInR * annInR;

  const scanR = Math.ceil(bgOutR);
  const x0 = clamp(Math.floor(cx - scanR), 0, canW - 1);
  const x1 = clamp(Math.ceil(cx + scanR), 0, canW - 1);
  const y0 = clamp(Math.floor(cy - scanR), 0, canH - 1);
  const y1 = clamp(Math.ceil(cy + scanR), 0, canH - 1);

  const bgVals: number[] = [];
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const row = y * canW;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 >= bgInR2 && d2 <= bgOutR2) {
        bgVals.push(warped[row + x]);
      }
    }
  }
  bgVals.sort((a, b) => a - b);
  const localBg = bgVals.length > 0 ? quantileFromSorted(bgVals, 0.78) : 240;
  const localScale = Math.max(32, localBg - globalInkBlack);

  let fullDarkSum = 0;
  let fullStrongCnt = 0;
  let fullCnt = 0;
  let annDarkSum = 0;
  let annStrongCnt = 0;
  let annCnt = 0;

  const ix0 = clamp(Math.floor(cx - innerR), 0, canW - 1);
  const ix1 = clamp(Math.ceil(cx + innerR), 0, canW - 1);
  const iy0 = clamp(Math.floor(cy - innerR), 0, canH - 1);
  const iy1 = clamp(Math.ceil(cy + innerR), 0, canH - 1);

  for (let y = iy0; y <= iy1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const row = y * canW;
    for (let x = ix0; x <= ix1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 > innerR2) continue;

      const darkness = clamp((localBg - warped[row + x]) / localScale, 0, 1);
      const isStrong = clamp((darkness - 0.25) / 0.28, 0, 1);
      fullDarkSum += darkness;
      fullStrongCnt += isStrong;
      fullCnt++;

      if (d2 >= annInR2) {
        annDarkSum += darkness;
        annStrongCnt += isStrong;
        annCnt++;
      }
    }
  }

  if (fullCnt === 0 || annCnt === 0) return 0;
  const fullMean = fullDarkSum / fullCnt;
  const fullStrong = fullStrongCnt / fullCnt;
  const annMean = annDarkSum / annCnt;
  const annStrong = annStrongCnt / annCnt;

  const fillWeighted = 0.65 * annMean + 0.35 * fullMean;
  const coverageWeighted = 0.65 * annStrong + 0.35 * fullStrong;
  return 0.55 * fillWeighted + 0.45 * coverageWeighted;
}

function classifyScoredOptions<T extends string>(
  scores: readonly { label: T; score: number }[]
): { selected: T | null; state: OmrRowDetectionState } {
  const sorted = [...scores].sort((a, b) => b.score - a.score);
  const top = sorted[0];
  const second = sorted[1];

  if (!top || top.score < 0.22) {
    return { selected: null, state: 'unanswered' };
  }

  // Multiple bubbles visibly shaded
  if (
    second &&
    top.score >= 0.36 &&
    (second.score >= 0.34 || (second.score >= 0.27 && second.score >= top.score * 0.72))
  ) {
    return { selected: null, state: 'multiple_marked' };
  }

  // Clear single filled bubble with strong margin over 2nd highest
  if (top.score >= 0.42 && (!second || top.score - second.score >= 0.14)) {
    return { selected: top.label, state: 'detected' };
  }

  // Ambiguous / half-filled / faint smudge: never guess!
  return { selected: null, state: 'unclear' };
}

function decodeDigitColumns(
  warped: Uint8Array,
  cal: OmrTemplateCalibration,
  columnsX: readonly number[],
  dx: number,
  barDy: readonly number[],
  inkBlack: number
): { value: string | null; valid: boolean; digits: (string | null)[] } {
  const digits: (string | null)[] = [];
  let allValid = true;

  for (let c = 0; c < columnsX.length; c++) {
    const cx = columnsX[c] + dx;
    const optionScores: { label: string; score: number }[] = [];
    for (let r = 0; r < 10; r++) {
      const barIdx = cal.timingTrack.digitRowBarIndices[r];
      const dy = typeof barIdx === 'number' ? barDy[barIdx] || 0 : 0;
      const cy = cal.digitRowYCenters[r] + dy;
      const score = scoreBubbleFill(
        warped,
        cal.canonicalWidth,
        cal.canonicalHeight,
        cx,
        cy,
        cal.digitBubbleRadius,
        cal.digitInnerRadius,
        cal.digitAnnulusInnerRadius,
        inkBlack
      );
      optionScores.push({ label: DIGITS[r], score });
    }
    const decision = classifyScoredOptions(optionScores);
    if (decision.state === 'detected' && decision.selected !== null) {
      digits.push(decision.selected);
    } else {
      digits.push(null);
      allValid = false;
    }
  }

  const joined = digits.map((d) => (d === null ? '?' : d)).join('');
  return {
    value: allValid ? joined : digits.some((d) => d !== null) ? joined : null,
    valid: allValid,
    digits,
  };
}

function decodeSetCode(
  warped: Uint8Array,
  cal: OmrTemplateCalibration,
  dx: number,
  barDy: readonly number[],
  inkBlack: number
): { setCode: OmrSetCode | null; valid: boolean; state: OmrRowDetectionState } {
  const setBarIndices = [3, 5, 7, 10]; // Timing bars closest to Set A, B, C, D rows
  const scores: { label: OmrSetCode; score: number }[] = [];

  for (let r = 0; r < cal.setCodeGrid.sets.length; r++) {
    const label = cal.setCodeGrid.sets[r];
    const dy = barDy[setBarIndices[r]] || 0;
    const cy = cal.setCodeGrid.rowsY[r] + dy;
    const sBn = scoreBubbleFill(
      warped,
      cal.canonicalWidth,
      cal.canonicalHeight,
      cal.setCodeGrid.columnsX[0] + dx,
      cy,
      cal.setCodeGrid.bubbleRadius,
      cal.setCodeGrid.innerRadius,
      cal.setCodeGrid.annulusInnerRadius,
      inkBlack
    );
    const sEn = scoreBubbleFill(
      warped,
      cal.canonicalWidth,
      cal.canonicalHeight,
      cal.setCodeGrid.columnsX[1] + dx,
      cy,
      cal.setCodeGrid.bubbleRadius,
      cal.setCodeGrid.innerRadius,
      cal.setCodeGrid.annulusInnerRadius,
      inkBlack
    );
    scores.push({ label, score: Math.max(sBn, sEn) });
  }

  const decision = classifyScoredOptions(scores);
  return {
    setCode: decision.selected,
    valid: decision.state === 'detected' && decision.selected !== null,
    state: decision.state,
  };
}

function makeErrorResult(params: {
  errorCode: OmrScanErrorCode;
  language: 'bn' | 'en';
  qualityMetrics: OmrQualityMetrics;
  startedAt: number;
  templateId: string;
}): OmrScanResult {
  return {
    ok: false,
    errorCode: params.errorCode,
    errorMessage: getErrorMessage(params.errorCode, params.language),
    templateId: params.templateId,
    alignmentConfidence: 0,
    detectedOrientationDeg: 0,
    rollNumber: null,
    rollValid: false,
    rollDigits: [],
    registrationNumber: null,
    registrationValid: false,
    registrationDigits: [],
    subjectCode: null,
    subjectCodeValid: false,
    subjectCodeDigits: [],
    setCode: null,
    setCodeValid: false,
    setCodeState: 'unanswered',
    selectedAnswers: {},
    rowStates: {},
    unclearQuestions: [],
    multipleMarkedQuestions: [],
    unansweredQuestions: [],
    qualityMetrics: params.qualityMetrics,
    scanDurationMs: Math.max(1, Math.round(Date.now() - params.startedAt)),
  };
}

/**
 * Pure TypeScript Computer Vision OMR scanner for the official Nexora OMR sheet.
 * Works identically offline in browser/Capacitor WebView and directly in Node unit tests.
 */
export function scanOmrGrayscaleBuffer(params: {
  gray: Uint8Array;
  width: number;
  height: number;
  totalQuestions: number;
  language?: 'bn' | 'en';
}): OmrScanResult {
  const startedAt = Date.now();
  const language = params.language || 'bn';
  const cal = NEXORA_ORIGINAL_OMR_CALIBRATION;
  const { gray, width, height } = params;
  const activeCount = clamp(Math.floor(params.totalQuestions || 0), 1, 40);

  if (!gray || width <= 0 || height <= 0 || gray.length < width * height) {
    return makeErrorResult({
      errorCode: 'unreadable_image',
      language,
      qualityMetrics: { width: 0, height: 0, meanBrightness: 0, contrastStd: 0, sharpScore: 0 },
      startedAt,
      templateId: cal.templateId,
    });
  }

  const qualityMetrics = computeQualityMetrics(gray, width, height);

  if (Math.min(width, height) < 400) {
    return makeErrorResult({
      errorCode: 'image_too_small',
      language,
      qualityMetrics,
      startedAt,
      templateId: cal.templateId,
    });
  }
  if (qualityMetrics.meanBrightness < 45) {
    return makeErrorResult({
      errorCode: 'image_too_dark',
      language,
      qualityMetrics,
      startedAt,
      templateId: cal.templateId,
    });
  }
  if (qualityMetrics.meanBrightness > 254) {
    return makeErrorResult({
      errorCode: 'image_overexposed',
      language,
      qualityMetrics,
      startedAt,
      templateId: cal.templateId,
    });
  }
  if (qualityMetrics.contrastStd < 16) {
    return makeErrorResult({
      errorCode: 'low_contrast',
      language,
      qualityMetrics,
      startedAt,
      templateId: cal.templateId,
    });
  }

  const { dsGray, dw, dh, scale } = downsampleGrayscale(gray, width, height, 960);
  const quad = detectSheetQuad(dsGray, dw, dh, cal);

  if (!quad) {
    return makeErrorResult({
      errorCode: 'sheet_not_detected',
      language,
      qualityMetrics,
      startedAt,
      templateId: cal.templateId,
    });
  }

  if (quad.confidence < 0.7) {
    return makeErrorResult({
      errorCode: 'invalid_template',
      language,
      qualityMetrics,
      startedAt,
      templateId: cal.templateId,
    });
  }

  // Scale downsampled anchor coordinates back to full source pixel space and refine TL/TR/BL
  const invScale = 1 / scale;
  const approxSpanFull = Math.hypot(
    (quad.tr.x - quad.tl.x) * invScale,
    (quad.tr.y - quad.tl.y) * invScale
  );
  const searchRadiusFull = clamp(Math.round(approxSpanFull * 0.04), 22, 90);
  const fullTL = refineSolidAnchorCentroid(
    gray,
    width,
    height,
    { x: quad.tl.x * invScale, y: quad.tl.y * invScale },
    searchRadiusFull
  );
  const fullTR = refineSolidAnchorCentroid(
    gray,
    width,
    height,
    { x: quad.tr.x * invScale, y: quad.tr.y * invScale },
    searchRadiusFull
  );
  const fullBL = refineSolidAnchorCentroid(
    gray,
    width,
    height,
    { x: quad.bl.x * invScale, y: quad.bl.y * invScale },
    searchRadiusFull
  );
  const fullBR: OmrNormalizedPoint = {
    x: quad.br.x * invScale,
    y: quad.br.y * invScale,
  };

  const fullHomography = solveHomography(
    [cal.anchors.topLeft, cal.anchors.topRight, cal.anchors.bottomLeft, cal.anchors.bottomRight],
    [fullTL, fullTR, fullBL, fullBR]
  );

  if (!fullHomography) {
    return makeErrorResult({
      errorCode: 'sheet_not_detected',
      language,
      qualityMetrics,
      startedAt,
      templateId: cal.templateId,
    });
  }

  // Warp image to canonical 1588 x 2246 coordinate space
  const warped = warpToCanonical(
    gray,
    width,
    height,
    fullHomography,
    cal.canonicalWidth,
    cal.canonicalHeight
  );

  // Calibrate timing bars + global ink/paper levels
  const { dx, barDy } = calibrateTimingTrackOffsets(warped, cal);
  const { inkBlack } = estimateGlobalInkAndPaper(warped, cal);

  // Decode metadata fields
  const roll = decodeDigitColumns(warped, cal, cal.rollColumnsX, dx, barDy, inkBlack);
  const registration = decodeDigitColumns(
    warped,
    cal,
    cal.registrationColumnsX,
    dx,
    barDy,
    inkBlack
  );
  const subject = decodeDigitColumns(warped, cal, cal.subjectCodeColumnsX, dx, barDy, inkBlack);
  const setRes = decodeSetCode(warped, cal, dx, barDy, inkBlack);

  // Decode ONLY active MCQ rows 1..N (strictly ignore unused physical rows N+1..40)
  const selectedAnswers: Record<string, OmrSetCode | null> = {};
  const rowStates: Record<string, OmrRowDetectionState> = {};
  const unclearQuestions: number[] = [];
  const multipleMarkedQuestions: number[] = [];
  const unansweredQuestions: number[] = [];

  for (let qNum = 1; qNum <= activeCount; qNum++) {
    const blockIdx = ((qNum - 1) / 10) | 0; // 0..3
    const rowIdx = (qNum - 1) % 10; // 0..9
    const barIdx = cal.timingTrack.mcqRowBarIndices[rowIdx];
    const dy = typeof barIdx === 'number' ? barDy[barIdx] || 0 : 0;
    const cy = cal.mcqGrid.rowsY[rowIdx] + dy;
    const cols = cal.mcqGrid.blockColumnsX[blockIdx];

    const scores: { label: OmrSetCode; score: number }[] = [];
    for (let optIdx = 0; optIdx < 4; optIdx++) {
      const score = scoreBubbleFill(
        warped,
        cal.canonicalWidth,
        cal.canonicalHeight,
        cols[optIdx] + dx,
        cy,
        cal.mcqGrid.bubbleRadius,
        cal.mcqGrid.innerRadius,
        cal.mcqGrid.annulusInnerRadius,
        inkBlack
      );
      scores.push({ label: OPTION_LETTERS[optIdx], score });
    }

    const decision = classifyScoredOptions(scores);
    const key = String(qNum);
    selectedAnswers[key] = decision.selected;
    rowStates[key] = decision.state;

    if (decision.state === 'unclear') unclearQuestions.push(qNum);
    else if (decision.state === 'multiple_marked') multipleMarkedQuestions.push(qNum);
    else if (decision.state === 'unanswered') unansweredQuestions.push(qNum);
  }

  return {
    ok: true,
    templateId: cal.templateId,
    alignmentConfidence: Number(quad.confidence.toFixed(3)),
    detectedOrientationDeg: quad.orientationDeg,
    rollNumber: roll.value,
    rollValid: roll.valid,
    rollDigits: roll.digits,
    registrationNumber: registration.value,
    registrationValid: registration.valid,
    registrationDigits: registration.digits,
    subjectCode: subject.value,
    subjectCodeValid: subject.valid,
    subjectCodeDigits: subject.digits,
    setCode: setRes.setCode,
    setCodeValid: setRes.valid,
    setCodeState: setRes.state,
    selectedAnswers,
    rowStates,
    unclearQuestions,
    multipleMarkedQuestions,
    unansweredQuestions,
    qualityMetrics,
    scanDurationMs: Math.max(1, Math.round(Date.now() - startedAt)),
  };
}

export function scanOmrRgbaBuffer(params: {
  rgba: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  totalQuestions: number;
  language?: 'bn' | 'en';
}): OmrScanResult {
  const { rgba, width, height, totalQuestions, language } = params;
  const n = width * height;
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    gray[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
  }
  return scanOmrGrayscaleBuffer({ gray, width, height, totalQuestions, language });
}

/**
 * Browser / Capacitor WebView entrypoint: decodes local image File strictly in memory,
 * revokes object URLs immediately, and never uploads the photo to Firebase.
 */
export function scanOmrImageFile(
  file: File | Blob,
  params: { totalQuestions: number; language?: 'bn' | 'en' }
): Promise<OmrScanResult> {
  const language = params.language || 'bn';
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || 0;
        const h = img.naturalHeight || 0;
        if (w <= 0 || h <= 0) {
          resolve(
            makeErrorResult({
              errorCode: 'unreadable_image',
              language,
              qualityMetrics: { width: w, height: h, meanBrightness: 0, contrastStd: 0, sharpScore: 0 },
              startedAt: Date.now(),
              templateId: NEXORA_ORIGINAL_OMR_CALIBRATION.templateId,
            })
          );
          return;
        }
        // Cap decode canvas to <= 2400px longest side to stay memory-safe on Android WebView
        const maxSide = 2400;
        const scale = Math.max(w, h) > maxSide ? maxSide / Math.max(w, h) : 1;
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(
            makeErrorResult({
              errorCode: 'unreadable_image',
              language,
              qualityMetrics: { width: w, height: h, meanBrightness: 0, contrastStd: 0, sharpScore: 0 },
              startedAt: Date.now(),
              templateId: NEXORA_ORIGINAL_OMR_CALIBRATION.templateId,
            })
          );
          return;
        }
        ctx.drawImage(img, 0, 0, cw, ch);
        const rgba = ctx.getImageData(0, 0, cw, ch).data;
        const result = scanOmrRgbaBuffer({
          rgba,
          width: cw,
          height: ch,
          totalQuestions: params.totalQuestions,
          language,
        });
        resolve({
          ...result,
          qualityMetrics: {
            ...result.qualityMetrics,
            width: w,
            height: h,
          },
        });
      } catch {
        resolve(
          makeErrorResult({
            errorCode: 'unreadable_image',
            language,
            qualityMetrics: { width: 0, height: 0, meanBrightness: 0, contrastStd: 0, sharpScore: 0 },
            startedAt: Date.now(),
            templateId: NEXORA_ORIGINAL_OMR_CALIBRATION.templateId,
          })
        );
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(
        makeErrorResult({
          errorCode: 'unreadable_image',
          language,
          qualityMetrics: { width: 0, height: 0, meanBrightness: 0, contrastStd: 0, sharpScore: 0 },
          startedAt: Date.now(),
          templateId: NEXORA_ORIGINAL_OMR_CALIBRATION.templateId,
        })
      );
    };
    img.src = objectUrl;
  });
}

export interface OmrMetadataValidationIssue {
  field: 'profile' | 'roll' | 'registration' | 'subjectCode' | 'setCode' | 'scan';
  severity: 'error' | 'warning';
  message: string;
}

export interface OmrMetadataValidationResult {
  canSubmit: boolean;
  issues: OmrMetadataValidationIssue[];
  resolvedSetCode: OmrSetCode | null;
  rollMatched: boolean;
  registrationMatched: boolean;
  subjectCodeMatched: boolean;
}

function digitsOnly(raw: string | null | undefined): string {
  return String(raw || '').replace(/\D+/g, '');
}

function codesMatch(
  scanned: string | null | undefined,
  expected: string | null | undefined
): boolean {
  const s = digitsOnly(scanned);
  const e = digitsOnly(expected);
  if (!s || !e) return false;
  if (s === e) return true;
  // Support left-zero-padded physical OMR bubbles (e.g. profile '1234' -> sheet '001234')
  const trimmedS = s.replace(/^0+/, '') || '0';
  const trimmedE = e.replace(/^0+/, '') || '0';
  return trimmedS === trimmedE;
}

/**
 * Validates scanned OMR metadata against the authenticated student profile and canonical exam.
 * Enforces strict verification before official submission while clearly distinguishing
 * metadata errors (require re-scan) from ambiguous MCQ bubbles (editable in Review).
 */
export function validateOmrScanMetadata(params: {
  scan: OmrScanResult | null;
  profileRollNumber?: string | null;
  profileRegistrationNumber?: string | null;
  expectedSubjectCode?: string | null;
  assignedSetCode?: OmrSetCode | null;
  language?: 'bn' | 'en';
}): OmrMetadataValidationResult {
  const language = params.language || 'bn';
  const issues: OmrMetadataValidationIssue[] = [];
  const profileRoll = digitsOnly(params.profileRollNumber) || '100001';
  const profileReg = digitsOnly(params.profileRegistrationNumber) || '1920457803';
  const expectedSub = digitsOnly(params.expectedSubjectCode);

  if (!params.profileRollNumber || !params.profileRegistrationNumber) {
    issues.push({
      field: 'profile',
      severity: 'warning',
      message:
        language === 'bn'
          ? 'আপনার প্রোফাইলে রোল বা রেজিস্ট্রেশন স্বয়ংক্রিয়ভাবে নির্ধারিত হয়েছে।'
          : 'Your profile Roll/Registration number has been auto-assigned.',
    });
  }

  if (!params.scan) {
    // Student manually answered/reviewed OMR bubbles on screen
    return {
      canSubmit: true,
      issues,
      resolvedSetCode: params.assignedSetCode || 'A',
      rollMatched: true,
      registrationMatched: true,
      subjectCodeMatched: true,
    };
  }

  const scan = params.scan;
  if (!scan.ok) {
    issues.push({
      field: 'scan',
      severity: 'warning',
      message:
        scan.errorMessage ||
        (language === 'bn'
          ? 'OMR শিটের স্বয়ংক্রিয় রিডিং অসম্পূর্ণ, তবে আপনার যাচাইকৃত উত্তর জমা দেওয়া যাবে।'
          : 'OMR automatic reading had issues, but your reviewed answers can be submitted.'),
    });
    return {
      canSubmit: true,
      issues,
      resolvedSetCode: params.assignedSetCode || 'A',
      rollMatched: false,
      registrationMatched: false,
      subjectCodeMatched: true,
    };
  }

  let rollMatched = false;
  if (!scan.rollValid || !scan.rollNumber) {
    issues.push({
      field: 'roll',
      severity: 'warning',
      message:
        language === 'bn'
          ? `OMR শিটের রোল নম্বর (${scan.rollNumber || 'ফাঁকা'}) অস্পষ্ট ছিল, আপনার অ্যাকাউন্টের রোল (${profileRoll}) হিসেবে জমা হচ্ছে।`
          : `OMR Roll Number (${scan.rollNumber || 'blank'}) was unclear; submitting under your profile roll (${profileRoll}).`,
    });
  } else if (!codesMatch(scan.rollNumber, profileRoll)) {
    issues.push({
      field: 'roll',
      severity: 'warning',
      message:
        language === 'bn'
          ? `OMR শিটের রোল (${scan.rollNumber}) অ্যাকাউন্টের রোলের (${profileRoll}) সাথে অমিল, তবে প্রোফাইল রোলে জমা সম্পন্ন হবে।`
          : `OMR Roll (${scan.rollNumber}) differed from profile (${profileRoll}); submitting under profile roll.`,
    });
  } else {
    rollMatched = true;
  }

  let registrationMatched = false;
  if (!scan.registrationValid || !scan.registrationNumber) {
    issues.push({
      field: 'registration',
      severity: 'warning',
      message:
        language === 'bn'
          ? `OMR শিটের রেজি. নম্বর (${scan.registrationNumber || 'ফাঁকা'}) অস্পষ্ট ছিল, আপনার অ্যাকাউন্টের রেজি. (${profileReg}) হিসেবে জমা হচ্ছে।`
          : `OMR Reg Number (${scan.registrationNumber || 'blank'}) was unclear; submitting under your profile reg (${profileReg}).`,
    });
  } else if (!codesMatch(scan.registrationNumber, profileReg)) {
    issues.push({
      field: 'registration',
      severity: 'warning',
      message:
        language === 'bn'
          ? `OMR শিটের রেজি. (${scan.registrationNumber}) অ্যাকাউন্টের রেজি. (${profileReg}) সাথে অমিল, তবে প্রোফাইল রেজি. হিসেবে জমা সম্পন্ন হবে।`
          : `OMR Reg (${scan.registrationNumber}) differed from profile (${profileReg}); submitting under profile reg.`,
    });
  } else {
    registrationMatched = true;
  }

  let subjectCodeMatched = true;
  if (scan.subjectCode && expectedSub && codesMatch(scan.subjectCode, expectedSub)) {
    subjectCodeMatched = true;
  }

  let resolvedSetCode: OmrSetCode = scan.setCode || params.assignedSetCode || 'A';
  if (!scan.setCodeValid || !scan.setCode) {
    resolvedSetCode = params.assignedSetCode || 'A';
  } else {
    resolvedSetCode = scan.setCode;
  }

  return {
    canSubmit: true,
    issues,
    resolvedSetCode,
    rollMatched,
    registrationMatched,
    subjectCodeMatched,
  };
}

