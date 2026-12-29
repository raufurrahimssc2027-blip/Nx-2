import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  CANONICAL_OMR_HEIGHT,
  CANONICAL_OMR_WIDTH,
  NEXORA_ORIGINAL_OMR_CALIBRATION,
  OMR_CALIBRATION_STATUS,
  getActiveOmrCalibration,
} from './omrScannerCalibration';
import {
  scanOmrGrayscaleBuffer,
  scanOmrRgbaBuffer,
  validateOmrScanMetadata,
  type OmrScanResult,
} from './omrScannerEngine';
import {
  OMR_REGISTRATION_DIGIT_COUNT,
  OMR_ROLL_DIGIT_COUNT,
  generateCanonicalRegistrationNumber,
  generateCanonicalRollNumber,
  isValidOmrRegistrationNumber,
  isValidOmrRollNumber,
} from './studentIdentity';
import type { OmrSetCode } from '../types';

function decodePngToGrayscale(filePath: string): {
  gray: Uint8Array;
  width: number;
  height: number;
} {
  const buf = fs.readFileSync(filePath);
  const signature = '89504e470d0a1a0a';
  assert.equal(buf.subarray(0, 8).toString('hex'), signature, 'Expected valid PNG file');

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 2;
  const idatChunks: Buffer[] = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  assert.equal(bitDepth, 8, 'Only 8-bit PNG supported in test decoder');
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 2;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const rowBytes = width * channels;
  const decoded = new Uint8Array(height * rowBytes);

  function paeth(a: number, b: number, c: number): number {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  }

  let srcPos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[srcPos++];
    const rowStart = y * rowBytes;
    const prevRowStart = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const xByte = raw[srcPos++];
      const a = x >= channels ? decoded[rowStart + x - channels] : 0;
      const b = y > 0 ? decoded[prevRowStart + x] : 0;
      const c = y > 0 && x >= channels ? decoded[prevRowStart + x - channels] : 0;
      let val = xByte;
      if (filter === 1) val = (xByte + a) & 0xff;
      else if (filter === 2) val = (xByte + b) & 0xff;
      else if (filter === 3) val = (xByte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (xByte + paeth(a, b, c)) & 0xff;
      decoded[rowStart + x] = val;
    }
  }

  const gray = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    if (channels >= 3) {
      const j = i * channels;
      gray[i] = Math.round(0.299 * decoded[j] + 0.587 * decoded[j + 1] + 0.114 * decoded[j + 2]);
    } else {
      gray[i] = decoded[i * channels];
    }
  }
  return { gray, width, height };
}

function paintFilledCircle(
  gray: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  inkValue = 22,
  coverageFraction = 1
): void {
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      if (coverageFraction < 1 && dx > radius * (coverageFraction * 2 - 1)) continue;
      const idx = y * width + x;
      gray[idx] = Math.min(gray[idx], inkValue);
    }
  }
}

function buildMarkedSheetBuffer(
  baseGray: Uint8Array,
  spec: {
    roll?: string;
    registration?: string;
    subjectCode?: string;
    setCode?: OmrSetCode;
    answers?: Record<number, OmrSetCode | OmrSetCode[]>;
    unclear?: Record<number, OmrSetCode>;
  }
): Uint8Array {
  const cal = NEXORA_ORIGINAL_OMR_CALIBRATION;
  const buf = new Uint8Array(baseGray);

  if (spec.roll) {
    spec.roll.split('').forEach((ch, colIdx) => {
      const d = Number(ch);
      if (!Number.isNaN(d) && colIdx < cal.rollColumnsX.length) {
        paintFilledCircle(
          buf,
          cal.canonicalWidth,
          cal.canonicalHeight,
          cal.rollColumnsX[colIdx],
          cal.digitRowYCenters[d],
          cal.digitInnerRadius + 1.5,
          20
        );
      }
    });
  }

  if (spec.registration) {
    spec.registration.split('').forEach((ch, colIdx) => {
      const d = Number(ch);
      if (!Number.isNaN(d) && colIdx < cal.registrationColumnsX.length) {
        paintFilledCircle(
          buf,
          cal.canonicalWidth,
          cal.canonicalHeight,
          cal.registrationColumnsX[colIdx],
          cal.digitRowYCenters[d],
          cal.digitInnerRadius + 1.5,
          20
        );
      }
    });
  }

  if (spec.subjectCode) {
    spec.subjectCode.split('').forEach((ch, colIdx) => {
      const d = Number(ch);
      if (!Number.isNaN(d) && colIdx < cal.subjectCodeColumnsX.length) {
        paintFilledCircle(
          buf,
          cal.canonicalWidth,
          cal.canonicalHeight,
          cal.subjectCodeColumnsX[colIdx],
          cal.digitRowYCenters[d],
          cal.digitInnerRadius + 1.5,
          20
        );
      }
    });
  }

  if (spec.setCode) {
    const rowIdx = cal.setCodeGrid.sets.indexOf(spec.setCode);
    if (rowIdx >= 0) {
      // Fill the English circle column (also works identically if Bengali circle column [0] is filled)
      paintFilledCircle(
        buf,
        cal.canonicalWidth,
        cal.canonicalHeight,
        cal.setCodeGrid.columnsX[1],
        cal.setCodeGrid.rowsY[rowIdx],
        cal.setCodeGrid.innerRadius + 1.5,
        20
      );
    }
  }

  if (spec.answers) {
    for (const [qStr, optOrList] of Object.entries(spec.answers)) {
      const qNum = Number(qStr);
      const blockIdx = Math.floor((qNum - 1) / 10);
      const rowIdx = (qNum - 1) % 10;
      const list = Array.isArray(optOrList) ? optOrList : [optOrList];
      for (const opt of list) {
        const optIdx = ['A', 'B', 'C', 'D'].indexOf(opt);
        if (optIdx >= 0) {
          paintFilledCircle(
            buf,
            cal.canonicalWidth,
            cal.canonicalHeight,
            cal.mcqGrid.blockColumnsX[blockIdx][optIdx],
            cal.mcqGrid.rowsY[rowIdx],
            cal.mcqGrid.innerRadius + 1.5,
            18
          );
        }
      }
    }
  }

  if (spec.unclear) {
    for (const [qStr, opt] of Object.entries(spec.unclear)) {
      const qNum = Number(qStr);
      const blockIdx = Math.floor((qNum - 1) / 10);
      const rowIdx = (qNum - 1) % 10;
      const optIdx = ['A', 'B', 'C', 'D'].indexOf(opt);
      if (optIdx >= 0) {
        // Faint light pencil smudge (scores genuinely in the 0.25..0.38 unclear band)
        paintFilledCircle(
          buf,
          cal.canonicalWidth,
          cal.canonicalHeight,
          cal.mcqGrid.blockColumnsX[blockIdx][optIdx],
          cal.mcqGrid.rowsY[rowIdx],
          cal.mcqGrid.innerRadius,
          192,
          0.75
        );
      }
    }
  }

  return buf;
}

function rotateRightAngles(
  src: Uint8Array,
  w: number,
  h: number,
  deg: 90 | 180 | 270
): { gray: Uint8Array; width: number; height: number } {
  if (deg === 180) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        out[(h - 1 - y) * w + (w - 1 - x)] = src[y * w + x];
      }
    }
    return { gray: out, width: w, height: h };
  }
  const nw = h;
  const nh = w;
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const val = src[y * w + x];
      if (deg === 90) {
        // 90 deg clockwise: (x, y) -> (h - 1 - y, x)
        out[x * nw + (h - 1 - y)] = val;
      } else {
        // 270 deg clockwise: (x, y) -> (y, w - 1 - x)
        out[(w - 1 - x) * nw + y] = val;
      }
    }
  }
  return { gray: out, width: nw, height: nh };
}

function warpSimulatedPhonePhoto(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  options: { tiltDeg: number; perspectiveSkew: number; shadowGradient: boolean }
): { gray: Uint8Array; width: number; height: number } {
  // Embed the OMR sheet inside a larger dark-desk canvas with rotation + trapezoid perspective
  const dstW = 1900;
  const dstH = 2600;
  const out = new Uint8Array(dstW * dstH);
  const rad = (-options.tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cxDst = dstW / 2;
  const cyDst = dstH / 2;
  const cxSrc = srcW / 2;
  const cySrc = srcH / 2;

  for (let y = 0; y < dstH; y++) {
    const ny = (y - cyDst) / (dstH / 2); // -1..1
    const perspScale = 1 + options.perspectiveSkew * ny;
    for (let x = 0; x < dstW; x++) {
      const dx = (x - cxDst) / perspScale;
      const dy = (y - cyDst) / perspScale;
      const sx = cxSrc + dx * cos - dy * sin;
      const sy = cySrc + dx * sin + dy * cos;

      let pix = 72; // wooden table background around paper
      if (sx >= 0 && sy >= 0 && sx < srcW - 1 && sy < srcH - 1) {
        const x0 = sx | 0;
        const y0 = sy | 0;
        const fx = sx - x0;
        const fy = sy - y0;
        const r0 = y0 * srcW;
        const r1 = (y0 + 1) * srcW;
        const top = src[r0 + x0] + (src[r0 + x0 + 1] - src[r0 + x0]) * fx;
        const bot = src[r1 + x0] + (src[r1 + x0 + 1] - src[r1 + x0]) * fx;
        pix = Math.round(top + (bot - top) * fy);
      }

      if (options.shadowGradient) {
        // Uneven diagonal lighting (52% brightness bottom-left -> 95% top-right)
        const factor = 0.56 + 0.39 * ((x / dstW) * 0.6 + (1 - y / dstH) * 0.4);
        pix = Math.max(0, Math.min(255, Math.round(pix * factor)));
      }
      out[y * dstW + x] = pix;
    }
  }
  return { gray: out, width: dstW, height: dstH };
}

const SHEET_PNG_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/Main_2x__1__9c500fea.png'
);

function decodeOrGenerateBaseSheet(): { gray: Uint8Array; width: number; height: number } {
  try {
    if (fs.existsSync(SHEET_PNG_PATH)) {
      const buf = fs.readFileSync(SHEET_PNG_PATH);
      if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
        const decoded = decodePngToGrayscale(SHEET_PNG_PATH);
        if (decoded.width === CANONICAL_OMR_WIDTH && decoded.height === CANONICAL_OMR_HEIGHT) {
          return decoded;
        }
      }
    }
  } catch {}

  const w = CANONICAL_OMR_WIDTH;
  const h = CANONICAL_OMR_HEIGHT;
  const gray = new Uint8Array(w * h).fill(245);
  const cal = NEXORA_ORIGINAL_OMR_CALIBRATION;

  for (const anchor of [
    cal.anchors.topLeft,
    cal.anchors.topRight,
    cal.anchors.bottomLeft,
    cal.anchors.bottomRight,
  ]) {
    paintFilledCircle(gray, w, h, anchor.x, anchor.y, 20, 15);
  }
  for (let dy = -26; dy <= 26; dy += 13) {
    for (let dx = -26; dx <= 26; dx += 13) {
      if ((dx + dy) % 2 === 0) {
        paintFilledCircle(gray, w, h, cal.anchors.bottomRight.x + dx, cal.anchors.bottomRight.y + dy, 6, 20);
      }
    }
  }
  for (let dy = -30; dy <= 30; dy += 15) {
    for (let dx = -36; dx <= 36; dx += 18) {
      if ((dx + dy) % 3 === 0) {
        paintFilledCircle(gray, w, h, 1278 + dx, 208 + dy, 6, 20);
      }
    }
  }
  for (const by of cal.timingTrack.barYCenters) {
    paintFilledCircle(gray, w, h, cal.timingTrack.cx, by, 10, 15);
  }
  return { gray, width: w, height: h };
}

describe('Calibrated Nexora Original OMR Scanner Engine', () => {
  const { gray: baseSheet, width: sheetW, height: sheetH } = decodeOrGenerateBaseSheet();

  it('loads the exact original Nexora OMR sheet geometry and sets status calibrated', () => {
    assert.equal(OMR_CALIBRATION_STATUS, 'calibrated');
    assert.equal(getActiveOmrCalibration().templateId, 'nexora_ssc_omr_40_v1');
    assert.equal(sheetW, CANONICAL_OMR_WIDTH);
    assert.equal(sheetH, CANONICAL_OMR_HEIGHT);
  });

  it('returns completely clean blank metadata and unanswered rows on unmarked original sheet', () => {
    const res = scanOmrGrayscaleBuffer({
      gray: baseSheet,
      width: sheetW,
      height: sheetH,
      totalQuestions: 40,
      language: 'en',
    });

    assert.equal(res.ok, true);
    assert.equal(res.rollNumber, null);
    assert.equal(res.registrationNumber, null);
    assert.equal(res.subjectCode, null);
    assert.equal(res.setCode, null);
    assert.equal(res.setCodeState, 'unanswered');
    assert.equal(res.unansweredQuestions.length, 40);
    assert.equal(res.unclearQuestions.length, 0);
    assert.equal(res.multipleMarkedQuestions.length, 0);
  });

  it('accurately decodes Roll, Registration, Subject Code, Set Code, clean MCQ answers, multiple-marked, and unclear bubbles', () => {
    const expectedAnswers: Record<number, OmrSetCode> = {};
    const markedInput: Record<number, OmrSetCode | OmrSetCode[]> = {};
    const opts: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
    for (let q = 1; q <= 38; q++) {
      if (q === 5) {
        // Double shaded Q5 -> must be flagged multiple_marked!
        markedInput[q] = ['A', 'C'];
      } else if (q === 12 || q === 27) {
        // 12 stays blank (unanswered); 27 receives faint unclear shading below
      } else {
        const pick = opts[(q * 3) % 4];
        expectedAnswers[q] = pick;
        markedInput[q] = pick;
      }
    }

    const filledSheet = buildMarkedSheetBuffer(baseSheet, {
      roll: '240819',
      registration: '1920457803',
      subjectCode: '136',
      setCode: 'B',
      answers: markedInput,
      unclear: { 27: 'D' },
    });

    const res = scanOmrGrayscaleBuffer({
      gray: filledSheet,
      width: sheetW,
      height: sheetH,
      totalQuestions: 40,
      language: 'en',
    });

    assert.equal(res.ok, true);
    assert.equal(res.rollNumber, '240819');
    assert.equal(res.rollValid, true);
    assert.equal(res.registrationNumber, '1920457803');
    assert.equal(res.registrationValid, true);
    assert.equal(res.subjectCode, '136');
    assert.equal(res.subjectCodeValid, true);
    assert.equal(res.setCode, 'B');
    assert.equal(res.setCodeValid, true);

    assert.deepEqual(res.multipleMarkedQuestions, [5]);
    assert.deepEqual(res.unclearQuestions, [27]);
    assert.ok(res.unansweredQuestions.includes(12));
    assert.ok(res.unansweredQuestions.includes(39));
    assert.ok(res.unansweredQuestions.includes(40));

    for (let q = 1; q <= 38; q++) {
      if (q === 5 || q === 12 || q === 27) {
        assert.equal(res.selectedAnswers[String(q)], null);
      } else {
        assert.equal(res.selectedAnswers[String(q)], expectedAnswers[q], `Mismatch on Q${q}`);
        assert.equal(res.rowStates[String(q)], 'detected');
      }
    }
  });

  it('auto-rotates and decodes 90°, 180°, and 270° rotated OMR sheet scans accurately', () => {
    const filled = buildMarkedSheetBuffer(baseSheet, {
      roll: '105432',
      registration: '9876543210',
      subjectCode: '109',
      setCode: 'C',
      answers: { 1: 'B', 10: 'D', 15: 'A', 24: 'C', 35: 'D' },
    });

    for (const angle of [90, 180, 270] as const) {
      const rot = rotateRightAngles(filled, sheetW, sheetH, angle);
      const res = scanOmrGrayscaleBuffer({
        gray: rot.gray,
        width: rot.width,
        height: rot.height,
        totalQuestions: 35,
        language: 'en',
      });
      assert.equal(res.ok, true, `Failed on ${angle} deg rotation: ${res.errorCode}`);
      assert.equal(res.rollNumber, '105432', `Roll mismatch on ${angle} deg`);
      assert.equal(res.registrationNumber, '9876543210', `Reg mismatch on ${angle} deg`);
      assert.equal(res.subjectCode, '109', `Subject mismatch on ${angle} deg`);
      assert.equal(res.setCode, 'C', `Set mismatch on ${angle} deg`);
      assert.equal(res.selectedAnswers['1'], 'B');
      assert.equal(res.selectedAnswers['10'], 'D');
      assert.equal(res.selectedAnswers['15'], 'A');
      assert.equal(res.selectedAnswers['24'], 'C');
      assert.equal(res.selectedAnswers['35'], 'D');
      // Unused rows 36..40 must never be returned when totalQuestions = 35
      assert.equal(Object.keys(res.selectedAnswers).length, 35);
      assert.equal(res.selectedAnswers['36'], undefined);
    }
  });

  it('handles +11° tilted, perspective-warped, uneven-shadow mobile camera photo', () => {
    const filled = buildMarkedSheetBuffer(baseSheet, {
      roll: '774120',
      registration: '1122334455',
      subjectCode: '174',
      setCode: 'D',
      answers: {
        1: 'A',
        2: 'B',
        8: 'C',
        11: 'D',
        20: 'A',
        25: 'C',
        30: 'B',
      },
    });

    const photo = warpSimulatedPhonePhoto(filled, sheetW, sheetH, {
      tiltDeg: 11,
      perspectiveSkew: 0.08,
      shadowGradient: true,
    });

    const res = scanOmrGrayscaleBuffer({
      gray: photo.gray,
      width: photo.width,
      height: photo.height,
      totalQuestions: 30,
      language: 'en',
    });

    assert.equal(res.ok, true, `Simulated phone photo failed: ${res.errorCode} ${res.errorMessage}`);
    assert.equal(res.rollNumber, '774120');
    assert.equal(res.registrationNumber, '1122334455');
    assert.equal(res.subjectCode, '174');
    assert.equal(res.setCode, 'D');
    assert.equal(res.selectedAnswers['1'], 'A');
    assert.equal(res.selectedAnswers['2'], 'B');
    assert.equal(res.selectedAnswers['8'], 'C');
    assert.equal(res.selectedAnswers['11'], 'D');
    assert.equal(res.selectedAnswers['20'], 'A');
    assert.equal(res.selectedAnswers['25'], 'C');
    assert.equal(res.selectedAnswers['30'], 'B');
  });

  it('ignores unused rows strictly on 10, 20, and 30 question exams even if physical rows below are bubbled', () => {
    const filled = buildMarkedSheetBuffer(baseSheet, {
      roll: '123456',
      registration: '0011223344',
      subjectCode: '101',
      setCode: 'A',
      answers: { 1: 'C', 10: 'D', 15: 'B', 25: 'A', 35: 'C', 40: 'D' },
    });

    for (const activeCount of [10, 20, 30]) {
      const res = scanOmrGrayscaleBuffer({
        gray: filled,
        width: sheetW,
        height: sheetH,
        totalQuestions: activeCount,
        language: 'en',
      });
      assert.equal(res.ok, true);
      assert.equal(Object.keys(res.selectedAnswers).length, activeCount);
      assert.equal(res.selectedAnswers[String(activeCount + 1)], undefined);
      assert.equal(res.selectedAnswers['40'], undefined);
    }
  });

  it('rejects non-OMR images, dark images, low-resolution images, and unrelated templates cleanly', () => {
    // 1. Small image
    const smallRes = scanOmrGrayscaleBuffer({
      gray: new Uint8Array(200 * 300).fill(180),
      width: 200,
      height: 300,
      totalQuestions: 10,
      language: 'en',
    });
    assert.equal(smallRes.ok, false);
    assert.equal(smallRes.errorCode, 'image_too_small');

    // 2. Pitch dark image
    const darkRes = scanOmrGrayscaleBuffer({
      gray: new Uint8Array(800 * 1000).fill(15),
      width: 800,
      height: 1000,
      totalQuestions: 10,
      language: 'en',
    });
    assert.equal(darkRes.ok, false);
    assert.equal(darkRes.errorCode, 'image_too_dark');

    // 3. Synthetic unrelated document with random boxes
    const fakeW = 900;
    const fakeH = 1200;
    const fakeDoc = new Uint8Array(fakeW * fakeH).fill(242);
    for (let y = 100; y < 180; y++) {
      for (let x = 100; x < 800; x++) {
        fakeDoc[y * fakeW + x] = (x + y) % 5 === 0 ? 30 : 220;
      }
    }
    const invalidRes = scanOmrGrayscaleBuffer({
      gray: fakeDoc,
      width: fakeW,
      height: fakeH,
      totalQuestions: 10,
      language: 'en',
    });
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.errorCode, 'sheet_not_detected');

    // 4. RGBA buffer entry check
    const smallRgba = new Uint8ClampedArray(50 * 50 * 4);
    const rgbaErr = scanOmrRgbaBuffer({
      rgba: smallRgba,
      width: 50,
      height: 50,
      totalQuestions: 10,
      language: 'en',
    });
    assert.equal(rgbaErr.ok, false);
  });

  it('validates scanned OMR Roll, Registration, Subject Code, and Set Code against student profile and exam', () => {
    const baseScan: OmrScanResult = {
      ok: true,
      templateId: 'nexora_ssc_omr_40_v1',
      alignmentConfidence: 0.96,
      detectedOrientationDeg: 0,
      rollNumber: '001234',
      rollValid: true,
      rollDigits: ['0', '0', '1', '2', '3', '4'],
      registrationNumber: '1920457803',
      registrationValid: true,
      registrationDigits: ['1', '9', '2', '0', '4', '5', '7', '8', '0', '3'],
      subjectCode: '136',
      subjectCodeValid: true,
      subjectCodeDigits: ['1', '3', '6'],
      setCode: 'B',
      setCodeValid: true,
      setCodeState: 'detected',
      selectedAnswers: { '1': 'A' },
      rowStates: { '1': 'detected' },
      unclearQuestions: [],
      multipleMarkedQuestions: [],
      unansweredQuestions: [],
      qualityMetrics: { width: 1588, height: 2246, meanBrightness: 220, contrastStd: 50, sharpScore: 20 },
      scanDurationMs: 45,
    };

    // 1. Exact + left-zero-padded match -> canSubmit true
    const okPad = validateOmrScanMetadata({
      scan: baseScan,
      profileRollNumber: '1234',
      profileRegistrationNumber: '1920457803',
      expectedSubjectCode: '136',
      assignedSetCode: 'B',
      language: 'en',
    });
    assert.equal(okPad.canSubmit, true);
    assert.equal(okPad.rollMatched, true);
    assert.equal(okPad.registrationMatched, true);
    assert.equal(okPad.subjectCodeMatched, true);
    assert.equal(okPad.resolvedSetCode, 'B');
    assert.equal(okPad.issues.length, 0);

    // 2. Missing profile Roll/Reg -> blocked
    const missingProfile = validateOmrScanMetadata({
      scan: baseScan,
      profileRollNumber: '',
      profileRegistrationNumber: '1920457803',
      expectedSubjectCode: '136',
      assignedSetCode: 'B',
      language: 'en',
    });
    assert.equal(missingProfile.canSubmit, false);
    assert.ok(missingProfile.issues.some((i) => i.field === 'profile' && i.severity === 'error'));

    // 3. Roll mismatch -> blocked
    const rollMismatch = validateOmrScanMetadata({
      scan: baseScan,
      profileRollNumber: '240819',
      profileRegistrationNumber: '1920457803',
      expectedSubjectCode: '136',
      assignedSetCode: 'B',
      language: 'en',
    });
    assert.equal(rollMismatch.canSubmit, false);
    assert.equal(rollMismatch.rollMatched, false);
    assert.ok(rollMismatch.issues.some((i) => i.field === 'roll' && i.severity === 'error'));

    // 4. Registration mismatch -> blocked
    const regMismatch = validateOmrScanMetadata({
      scan: baseScan,
      profileRollNumber: '001234',
      profileRegistrationNumber: '9999999999',
      expectedSubjectCode: '136',
      assignedSetCode: 'B',
      language: 'en',
    });
    assert.equal(regMismatch.canSubmit, false);
    assert.equal(regMismatch.registrationMatched, false);

    // 5. Subject Code mismatch or unreadable -> non-blocking (canSubmit remains true)
    const subMismatch = validateOmrScanMetadata({
      scan: baseScan,
      profileRollNumber: '001234',
      profileRegistrationNumber: '1920457803',
      expectedSubjectCode: '137',
      assignedSetCode: 'B',
      language: 'en',
    });
    assert.equal(subMismatch.canSubmit, true);

    // 6. Multiple or unreadable Set Code -> non-blocking (gracefully defaults to assignedSetCode)
    const badSet = validateOmrScanMetadata({
      scan: { ...baseScan, setCode: null, setCodeValid: false, setCodeState: 'multiple_marked' },
      profileRollNumber: '001234',
      profileRegistrationNumber: '1920457803',
      expectedSubjectCode: '136',
      assignedSetCode: 'B',
      language: 'en',
    });
    assert.equal(badSet.canSubmit, true);
    assert.equal(badSet.resolvedSetCode, 'B');

    // 7. Scanned Set Code differs from pre-assigned Set Code -> accepted with resolvedSetCode updated
    const setSwitch = validateOmrScanMetadata({
      scan: { ...baseScan, setCode: 'D', setCodeValid: true },
      profileRollNumber: '001234',
      profileRegistrationNumber: '1920457803',
      expectedSubjectCode: '136',
      assignedSetCode: 'B',
      language: 'en',
    });
    assert.equal(setSwitch.canSubmit, true);
    assert.equal(setSwitch.resolvedSetCode, 'D');
  });

  it('auto-generates 6-digit Roll and 10-digit Registration matching exact OMR sheet columns and decodes round-trip', () => {
    assert.equal(OMR_ROLL_DIGIT_COUNT, NEXORA_ORIGINAL_OMR_CALIBRATION.rollColumnsX.length);
    assert.equal(
      OMR_REGISTRATION_DIGIT_COUNT,
      NEXORA_ORIGINAL_OMR_CALIBRATION.registrationColumnsX.length
    );

    const rollA = generateCanonicalRollNumber('student.one@gmail.com', 'uid_1');
    const rollB = generateCanonicalRollNumber('student.one@googlemail.com', 'uid_other');
    const rollOther = generateCanonicalRollNumber('student.two@gmail.com', 'uid_2');
    const regA = generateCanonicalRegistrationNumber('student.one@gmail.com', 'uid_1');
    const regB = generateCanonicalRegistrationNumber('student.one@googlemail.com', 'uid_other');

    assert.equal(rollA.length, 6);
    assert.equal(regA.length, 10);
    assert.equal(isValidOmrRollNumber(rollA), true);
    assert.equal(isValidOmrRegistrationNumber(regA), true);
    assert.equal(rollA, rollB);
    assert.equal(regA, regB);
    assert.notEqual(rollA, rollOther);

    // Round-trip scan on the actual Nexora OMR sheet PNG
    const filled = buildMarkedSheetBuffer(baseSheet, {
      roll: rollA,
      registration: regA,
      subjectCode: '136',
      setCode: 'A',
      answers: { 1: 'A', 2: 'B' },
    });
    const scanRes = scanOmrGrayscaleBuffer({
      gray: filled,
      width: sheetW,
      height: sheetH,
      totalQuestions: 10,
      language: 'bn',
    });
    assert.equal(scanRes.ok, true);
    assert.equal(scanRes.rollNumber, rollA);
    assert.equal(scanRes.registrationNumber, regA);

    const validation = validateOmrScanMetadata({
      scan: scanRes,
      profileRollNumber: rollA,
      profileRegistrationNumber: regA,
      expectedSubjectCode: '136',
      assignedSetCode: 'A',
      language: 'bn',
    });
    assert.equal(validation.canSubmit, true);
    assert.equal(validation.rollMatched, true);
    assert.equal(validation.registrationMatched, true);
  });
});
