import type { OmrSetCode } from '../types';

/**
 * Calibrated geometry measured directly from Nexora's original OMR Sheet
 * (`/public/assets/aistudio/Main_2x__1__9c500fea.png`, 1588 × 2246 px).
 */
export type OmrCalibrationStatus = 'calibrated';

export type OmrRowDetectionState =
  | 'detected'
  | 'unanswered'
  | 'unclear'
  | 'multiple_marked';

export interface OmrNormalizedPoint {
  x: number;
  y: number;
}

export interface OmrNormalizedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OmrBubblePoint {
  cx: number;
  cy: number;
}

export interface OmrTemplateCalibration {
  templateId: string;
  sheetName: string;
  status: OmrCalibrationStatus;
  canonicalWidth: number;
  canonicalHeight: number;
  aspectRatio: number;
  maxQuestions: 40;
  options: readonly OmrSetCode[];
  /** Primary corner registration anchor centroids in canonical 1588×2246 pixel space */
  anchors: {
    topLeft: OmrNormalizedPoint;
    topRight: OmrNormalizedPoint;
    bottomLeft: OmrNormalizedPoint;
    bottomRight: OmrNormalizedPoint;
  };
  /** Outer L-bracket corners in canonical 1588×2246 pixel space */
  outerBrackets: {
    topLeft: OmrNormalizedPoint;
    topRight: OmrNormalizedPoint;
    bottomLeft: OmrNormalizedPoint;
    bottomRight: OmrNormalizedPoint;
  };
  /** Left-edge timing track x-center & 25 bar y-centers in canonical 1588×2246 space */
  timingTrack: {
    cx: number;
    halfWidth: number;
    halfHeight: number;
    barYCenters: readonly number[];
    digitRowBarIndices: readonly number[];
    mcqRowBarIndices: readonly number[];
  };
  /** Top digit grid Y-centers for digits 0..9 */
  digitRowYCenters: readonly number[];
  digitBubbleRadius: number;
  digitInnerRadius: number;
  digitAnnulusInnerRadius: number;
  /** Roll No (6 cols × 10 rows) */
  rollColumnsX: readonly number[];
  /** Registration No (10 cols × 10 rows) */
  registrationColumnsX: readonly number[];
  /** Subject Code (3 cols × 10 rows) */
  subjectCodeColumnsX: readonly number[];
  /** Set Code (4 rows A/B/C/D × 2 cols: Bengali ক/খ/গ/ঘ + English A/B/C/D) */
  setCodeGrid: {
    rowsY: readonly number[];
    columnsX: readonly [number, number];
    sets: readonly OmrSetCode[];
    bubbleRadius: number;
    innerRadius: number;
    annulusInnerRadius: number;
  };
  /** MCQ Answer Area (4 blocks × 10 rows × 4 options = 40 questions max) */
  mcqGrid: {
    blockColumnsX: readonly (readonly [number, number, number, number])[];
    rowsY: readonly number[];
    bubbleRadius: number;
    innerRadius: number;
    annulusInnerRadius: number;
  };
}

export interface OmrDetectedAnswerRow {
  position: number;
  selectedOption: OmrSetCode | null;
  state: OmrRowDetectionState;
  confidence?: number;
}

export const OMR_CALIBRATION_STATUS: OmrCalibrationStatus = 'calibrated';

export const CANONICAL_OMR_WIDTH = 1588;
export const CANONICAL_OMR_HEIGHT = 2246;

const DIGIT_ROWS_Y: readonly number[] = Array.from({ length: 10 }, (_, r) =>
  Number((797.0 + r * ((1169.5 - 797.0) / 9)).toFixed(2))
);

const MCQ_ROWS_Y: readonly number[] = Array.from({ length: 10 }, (_, r) =>
  Number((1267.5 + r * ((1742.0 - 1267.5) / 9)).toFixed(2))
);

const LEFT_TIMING_BARS_Y: readonly number[] = [
  672.0,
  743.5,
  795.5,
  837.5,
  877.5,
  920.5,
  960.5,
  1002.5,
  1043.5,
  1085.5,
  1126.0,
  1168.5,
  1267.5,
  1319.0,
  1372.5,
  1425.5,
  1477.0,
  1530.5,
  1581.5,
  1636.5,
  1688.5,
  1741.5,
  1846.5,
  1897.5,
  1951.5,
];

export const NEXORA_ORIGINAL_OMR_CALIBRATION: OmrTemplateCalibration = {
  templateId: 'nexora_ssc_omr_40_v1',
  sheetName: 'LH × Nexora SSC OMR Answer Sheet (40 MCQ)',
  status: 'calibrated',
  canonicalWidth: CANONICAL_OMR_WIDTH,
  canonicalHeight: CANONICAL_OMR_HEIGHT,
  aspectRatio: CANONICAL_OMR_WIDTH / CANONICAL_OMR_HEIGHT,
  maxQuestions: 40,
  options: ['A', 'B', 'C', 'D'],
  anchors: {
    topLeft: { x: 171.77, y: 208.83 },
    topRight: { x: 1415.01, y: 206.69 },
    bottomLeft: { x: 169.26, y: 2048.59 },
    bottomRight: { x: 1418.5, y: 2048.5 },
  },
  outerBrackets: {
    topLeft: { x: 87, y: 130 },
    topRight: { x: 1500, y: 130 },
    bottomLeft: { x: 87, y: 2113 },
    bottomRight: { x: 1500, y: 2113 },
  },
  timingTrack: {
    cx: 73.0,
    halfWidth: 21.0,
    halfHeight: 8.5,
    barYCenters: LEFT_TIMING_BARS_Y,
    digitRowBarIndices: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    mcqRowBarIndices: [12, 13, 14, 15, 16, 17, 18, 19, 20, 21],
  },
  digitRowYCenters: DIGIT_ROWS_Y,
  digitBubbleRadius: 16.0,
  digitInnerRadius: 11.5,
  digitAnnulusInnerRadius: 5.5,
  rollColumnsX: [172.5, 220.0, 267.5, 315.0, 362.5, 410.0],
  registrationColumnsX: [517.5, 565.5, 613.5, 661.0, 709.0, 756.5, 804.5, 852.0, 900.0, 947.5],
  subjectCodeColumnsX: [1065.5, 1113.0, 1160.5],
  setCodeGrid: {
    rowsY: [839.0, 933.0, 1025.0, 1118.5],
    columnsX: [1321.0, 1370.5],
    sets: ['A', 'B', 'C', 'D'],
    bubbleRadius: 17.5,
    innerRadius: 13.0,
    annulusInnerRadius: 6.5,
  },
  mcqGrid: {
    blockColumnsX: [
      [233.0, 289.0, 344.5, 400.0],
      [571.0, 627.0, 682.5, 738.0],
      [909.0, 965.0, 1020.5, 1076.0],
      [1247.5, 1303.0, 1359.0, 1414.5],
    ],
    rowsY: MCQ_ROWS_Y,
    bubbleRadius: 18.5,
    innerRadius: 13.5,
    annulusInnerRadius: 6.5,
  },
};

/**
 * Returns the calibrated template measured from Nexora's original OMR Sheet.
 */
export function getActiveOmrCalibration(): OmrTemplateCalibration {
  return NEXORA_ORIGINAL_OMR_CALIBRATION;
}

/**
 * Builds clean structured review rows strictly for the exam's active question count (1–40).
 * Unused physical rows beyond `totalQuestions` are never included and never graded.
 */
export function buildOmrReviewRows(params: {
  totalQuestions: number;
  selectedAnswers: Record<string, number | string | null>;
  flaggedStates?: Record<string, OmrRowDetectionState>;
}): OmrDetectedAnswerRow[] {
  const safeCount = Math.max(0, Math.min(40, Math.floor(params.totalQuestions || 0)));
  const rows: OmrDetectedAnswerRow[] = [];

  for (let pos = 1; pos <= safeCount; pos++) {
    const key = String(pos);
    const rawVal = params.selectedAnswers[key];
    const letter =
      rawVal === 'A' || rawVal === 'B' || rawVal === 'C' || rawVal === 'D'
        ? rawVal
        : null;
    const explicitFlag = params.flaggedStates?.[key];

    let state: OmrRowDetectionState;
    if (explicitFlag === 'multiple_marked' || explicitFlag === 'unclear') {
      state = explicitFlag;
    } else if (letter) {
      state = 'detected';
    } else {
      state = 'unanswered';
    }

    rows.push({
      position: pos,
      selectedOption: letter,
      state,
    });
  }

  return rows;
}
