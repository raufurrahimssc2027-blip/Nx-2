/**
 * Soft, realistic paper-flipping sound engine using pure Web Audio API synthesis.
 *
 * Design rules:
 * - Zero external audio URLs, zero copyrighted assets, 100% offline-safe for Android WebView.
 * - Never autoplays before explicit user interaction.
 * - Distinct subtle acoustic envelopes for forward ('next') and reverse ('prev') page turns.
 * - Strictly non-blocking: failures silently degrade without affecting reading or animation.
 * - Cleanly releases audio resources via `releaseEbookAudio()` on reader unmount.
 */

export type PageFlipDirection = 'next' | 'prev';

export interface PaperFlipEnvelopeParams {
  durationSec: number;
  startFreqHz: number;
  peakFreqHz: number;
  endFreqHz: number;
  highpassHz: number;
  peakGain: number;
  settleTimeRatio: number;
  settleFreqHz: number;
  settleGain: number;
}

/**
 * Pure acoustic parameter helper (unit-testable without Web Audio globals).
 */
export function buildPaperFlipEnvelopeParams(direction: PageFlipDirection): PaperFlipEnvelopeParams {
  if (direction === 'prev') {
    return {
      durationSec: 0.30,
      startFreqHz: 1750,
      peakFreqHz: 1180,
      endFreqHz: 860,
      highpassHz: 420,
      peakGain: 0.125,
      settleTimeRatio: 0.72,
      settleFreqHz: 690,
      settleGain: 0.055,
    };
  }
  return {
    durationSec: 0.32,
    startFreqHz: 940,
    peakFreqHz: 2050,
    endFreqHz: 1120,
    highpassHz: 480,
    peakGain: 0.145,
    settleTimeRatio: 0.74,
    settleFreqHz: 760,
    settleGain: 0.06,
  };
}

let sharedCtx: AudioContext | null = null;
let cachedNoiseBuffer: AudioBuffer | null = null;
let activeSources: Set<AudioBufferSourceNode> = new Set();
let lastPlayTimestampMs = 0;

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

function ensureAudioContext(): AudioContext | null {
  if (sharedCtx && sharedCtx.state !== 'closed') {
    return sharedCtx;
  }
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor();
    cachedNoiseBuffer = null;
    return sharedCtx;
  } catch {
    return null;
  }
}

/**
 * Generates a soft pink-ish paper fiber noise buffer once and reuses it.
 * Subtle micro-grain amplitude modulation reproduces dry uncoated paper sliding through air.
 */
function ensurePaperNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuffer;
  }
  const durationSec = 0.45;
  const sampleCount = Math.floor(ctx.sampleRate * durationSec);
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < sampleCount; i++) {
    const white = Math.random() * 2 - 1;
    // Soft Paul Kellet pink-noise approximation for warm, non-hissy paper timbre
    b0 = 0.997 * b0 + white * 0.029;
    b1 = 0.985 * b1 + white * 0.032;
    b2 = 0.950 * b2 + white * 0.048;
    const pink = (b0 + b1 + b2 + white * 0.18) * 1.4;
    // Fine paper-grain texture
    const t = i / ctx.sampleRate;
    const grain = 0.85 + 0.15 * Math.sin(t * 210 + Math.sin(t * 53) * 2.1);
    data[i] = Math.max(-1, Math.min(1, pink * grain));
  }

  cachedNoiseBuffer = buffer;
  return buffer;
}

/**
 * Must only be invoked inside a user-initiated event handler (pointerdown / click / touchend).
 */
export function unlockEbookAudio(): void {
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    ensurePaperNoiseBuffer(ctx);
  } catch {
    // Ignore audio initialization failures cleanly
  }
}

/**
 * Plays a single soft, natural paper page-flipping sound synchronized with manual Book Mode turns.
 * Guards against overlapping double-triggers within 90ms.
 */
export function playPageFlipSound(direction: PageFlipDirection): void {
  try {
    const nowMs = Date.now();
    if (nowMs - lastPlayTimestampMs < 90) {
      return;
    }
    lastPlayTimestampMs = nowMs;

    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const noiseBuffer = ensurePaperNoiseBuffer(ctx);
    const params = buildPaperFlipEnvelopeParams(direction);
    const startTime = ctx.currentTime + 0.005;
    const peakTime = startTime + params.durationSec * 0.34;
    const endTime = startTime + params.durationSec;

    // 1. Primary curved paper air-swoop
    const swoopSrc = ctx.createBufferSource();
    swoopSrc.buffer = noiseBuffer;
    const offset = Math.random() * 0.08;

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.setValueAtTime(params.highpassHz, startTime);

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.Q.setValueAtTime(direction === 'next' ? 1.15 : 1.0, startTime);
    bandpass.frequency.setValueAtTime(params.startFreqHz, startTime);
    bandpass.frequency.exponentialRampToValueAtTime(params.peakFreqHz, peakTime);
    bandpass.frequency.exponentialRampToValueAtTime(params.endFreqHz, endTime);

    const swoopGain = ctx.createGain();
    swoopGain.gain.setValueAtTime(0.0001, startTime);
    // Gentle finger-lift whisper -> curved mid-turn swoop -> taper
    swoopGain.gain.linearRampToValueAtTime(params.peakGain * 0.38, startTime + 0.035);
    swoopGain.gain.linearRampToValueAtTime(params.peakGain, peakTime);
    swoopGain.gain.exponentialRampToValueAtTime(0.0008, endTime);

    swoopSrc.connect(highpass);
    highpass.connect(bandpass);
    bandpass.connect(swoopGain);
    swoopGain.connect(ctx.destination);

    // 2. Soft paper settling rustle on the opposite page
    const settleSrc = ctx.createBufferSource();
    settleSrc.buffer = noiseBuffer;
    const settleStart = startTime + params.durationSec * params.settleTimeRatio;
    const settleEnd = settleStart + 0.075;

    const settleFilter = ctx.createBiquadFilter();
    settleFilter.type = 'bandpass';
    settleFilter.Q.setValueAtTime(0.9, settleStart);
    settleFilter.frequency.setValueAtTime(params.settleFreqHz, settleStart);

    const settleGain = ctx.createGain();
    settleGain.gain.setValueAtTime(0.0001, settleStart);
    settleGain.gain.linearRampToValueAtTime(params.settleGain, settleStart + 0.015);
    settleGain.gain.exponentialRampToValueAtTime(0.0006, settleEnd);

    settleSrc.connect(settleFilter);
    settleFilter.connect(settleGain);
    settleGain.connect(ctx.destination);

    activeSources.add(swoopSrc);
    activeSources.add(settleSrc);

    swoopSrc.onended = () => {
      activeSources.delete(swoopSrc);
      try {
        swoopSrc.disconnect();
        highpass.disconnect();
        bandpass.disconnect();
        swoopGain.disconnect();
      } catch {
        // Ignore teardown noise
      }
    };

    settleSrc.onended = () => {
      activeSources.delete(settleSrc);
      try {
        settleSrc.disconnect();
        settleFilter.disconnect();
        settleGain.disconnect();
      } catch {
        // Ignore teardown noise
      }
    };

    swoopSrc.start(startTime, offset, params.durationSec + 0.02);
    settleSrc.start(settleStart, offset + 0.04, 0.09);
  } catch {
    // Non-blocking: reader works normally even if Web Audio fails
  }
}

/**
 * Stops any in-flight page-flip sounds and releases the AudioContext when leaving the reader.
 */
export function releaseEbookAudio(): void {
  activeSources.forEach((src) => {
    try {
      src.stop();
      src.disconnect();
    } catch {
      // Already stopped
    }
  });
  activeSources.clear();
  cachedNoiseBuffer = null;
  if (sharedCtx) {
    const ctxToClose = sharedCtx;
    sharedCtx = null;
    try {
      if (ctxToClose.state !== 'closed') {
        void ctxToClose.close().catch(() => {});
      }
    } catch {
      // Ignore close error
    }
  }
}
