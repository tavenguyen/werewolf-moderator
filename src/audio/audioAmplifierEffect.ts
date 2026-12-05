import { Data, Effect, Result, Schema } from 'effect';
import type { KeyValueStorage } from '../changelog/releaseService';

export const MIN_AMPLIFIER_PERCENT = 0;
export const DEFAULT_AMPLIFIER_PERCENT = 125;
export const MAX_AMPLIFIER_PERCENT = 350;
export const AMPLIFIER_PRESETS = [100, 175, 250, 350] as const;
export const AMPLIFIER_STORAGE_KEY = 'werewolf_audio_amp_v1';

export const DEFAULT_SOFT_CLIP_SAMPLES = 2049;
export const SOFT_CLIP_CEILING = 0.96;
export const DEFAULT_TARGET_RMS_DBFS = -16;
export const DEFAULT_GATE_DBFS = -45;
export const MIN_CLIP_NORMALIZATION_GAIN = 0.75;
export const MAX_CLIP_NORMALIZATION_GAIN = 2.0;
export const MAX_NORMALIZED_RAW_PEAK = 1.6;

export type AmplifierZone = 'muted' | 'normal' | 'boost' | 'max';

export const AmplifierPrefsSchema = Schema.Struct({
  levelPercent: Schema.Finite.pipe(
    Schema.check(
      Schema.isBetween({
        minimum: MIN_AMPLIFIER_PERCENT,
        maximum: MAX_AMPLIFIER_PERCENT,
      })
    )
  ),
});

const AmplifierPrefsJsonSchema = Schema.fromJsonString(AmplifierPrefsSchema);

export class InvalidAmplifierLevelError extends Data.TaggedError('InvalidAmplifierLevelError')<{
  readonly raw: unknown;
  readonly message: string;
}> {}

export class AmplifierStorageError extends Data.TaggedError('AmplifierStorageError')<{
  readonly operation: 'read' | 'write';
  readonly message: string;
  readonly cause?: unknown;
}> {}

export interface AmplifierDspParams {
  readonly levelPercent: number;
  readonly voiceGain: number;
  readonly boostGain: number;
  readonly makeupGain: number;
  readonly highPass: {
    readonly frequencyHz: number;
    readonly Q: number;
  };
  readonly presenceDb: number;
  readonly presenceFrequencyHz: number;
  readonly presenceQ: number;
  readonly clarityShelf: {
    readonly frequencyHz: number;
    readonly gainDb: number;
  };
  readonly compressor: {
    readonly threshold: number;
    readonly knee: number;
    readonly ratio: number;
    readonly attack: number;
    readonly release: number;
  };
  readonly softClipDrive: number;
  readonly limiter: {
    readonly threshold: number;
    readonly knee: number;
    readonly ratio: number;
    readonly attack: number;
    readonly release: number;
  };
  readonly boostFactor: number;
  readonly zone: AmplifierZone;
  readonly isLimiterActive: boolean;
}

export interface BufferLoudnessInput {
  readonly channels: ReadonlyArray<Float32Array>;
  readonly targetRmsDbfs?: number;
  readonly gateDbfs?: number;
  readonly minGain?: number;
  readonly maxGain?: number;
}

export interface BufferLoudnessAnalysis {
  readonly activeRmsDbfs: number;
  readonly peakLinear: number;
  readonly normalizationGain: number;
  readonly gatedSampleCount: number;
}

const softClipCurveCache = new Map<string, Float32Array>();

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clampAmplifierPercent(value: number): number {
  const rounded = Math.round(value);
  return Math.min(MAX_AMPLIFIER_PERCENT, Math.max(MIN_AMPLIFIER_PERCENT, rounded));
}

function resolveZone(levelPercent: number): AmplifierZone {
  if (levelPercent === 0) return 'muted';
  if (levelPercent <= 100) return 'normal';
  if (levelPercent < 250) return 'boost';
  return 'max';
}

function resolveStorage(storage?: KeyValueStorage): KeyValueStorage | undefined {
  if (storage) return storage;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Normalizes and validates an amplifier level percent to an integer in `[0, 350]`.
 * Fails with `InvalidAmplifierLevelError` on non-numbers or non-finite values.
 */
export function normalizeAmplifierLevelEffect(
  raw: unknown
): Effect.Effect<number, InvalidAmplifierLevelError> {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return Effect.fail(
      new InvalidAmplifierLevelError({
        raw,
        message: 'Mức khuếch đại âm thanh phải là số hữu hạn.',
      })
    );
  }
  return Effect.succeed(clampAmplifierPercent(raw));
}

/**
 * Computes 7-stage NELE/SSDRC Web Audio DSP parameters for speech leveling,
 * speaker excursion protection, intelligible presence/clarity shaping, soft clipping,
 * and ceiling safety limiting.
 */
export function computeAmplifierDspParams(levelPercent: number): AmplifierDspParams {
  const normalized = Number.isFinite(levelPercent)
    ? clampAmplifierPercent(levelPercent)
    : DEFAULT_AMPLIFIER_PERCENT;

  const t = normalized <= 100 ? 0 : (normalized - 100) / (MAX_AMPLIFIER_PERCENT - 100);
  const voiceGain = Math.min(1, normalized / 100);

  const highPassFrequencyHz = t === 0 ? 60 : Math.round(60 + 130 * Math.pow(t, 0.65));
  const presenceDb = t === 0 ? 0 : round2(5.5 * Math.pow(t, 0.8));
  const clarityGainDb = t === 0 ? 0 : round2(2.5 * Math.pow(t, 0.85));

  const compressorThreshold = t === 0 ? -8 : round2(-8 - 18 * Math.pow(t, 0.8));
  const compressorKnee = round2(12 - 4 * t);
  const compressorRatio = t === 0 ? 1.5 : round2(1.5 + 4.0 * Math.pow(t, 0.85));

  const makeupGain = t === 0 ? 1 : round3(1 + 1.85 * Math.pow(t, 0.78));
  const boostFactor = round3(makeupGain - 1);
  const softClipDrive = t === 0 ? 0 : round2(2.4 * t);

  return {
    levelPercent: normalized,
    voiceGain,
    boostGain: makeupGain,
    makeupGain,
    highPass: {
      frequencyHz: highPassFrequencyHz,
      Q: 0.707,
    },
    presenceDb,
    presenceFrequencyHz: 2800,
    presenceQ: 0.9,
    clarityShelf: {
      frequencyHz: 4800,
      gainDb: clarityGainDb,
    },
    compressor: {
      threshold: compressorThreshold,
      knee: compressorKnee,
      ratio: compressorRatio,
      attack: 0.005,
      release: 0.12,
    },
    softClipDrive,
    limiter: {
      threshold: -1.0,
      knee: 1.5,
      ratio: 20,
      attack: 0.001,
      release: 0.08,
    },
    boostFactor,
    zone: resolveZone(normalized),
    isLimiterActive: normalized > 100,
  };
}

/**
 * Generates and caches an odd-symmetric normalized tanh waveshaper curve bounded to `[-SOFT_CLIP_CEILING, SOFT_CLIP_CEILING]`.
 */
export function generateSoftClipCurve(
  drive: number,
  samples = DEFAULT_SOFT_CLIP_SAMPLES
): Float32Array {
  const finiteSamples = Number.isFinite(samples) ? Math.floor(samples) : DEFAULT_SOFT_CLIP_SAMPLES;
  const clampedSamples = Math.max(3, finiteSamples);
  const safeSamples = clampedSamples % 2 === 0 ? clampedSamples + 1 : clampedSamples;

  const quantizedDrive = Number.isFinite(drive)
    ? Math.round(Math.max(0, Math.min(5, drive)) * 10) / 10
    : 0;

  const cacheKey = `${quantizedDrive.toFixed(1)}:${safeSamples}`;
  const cached = softClipCurveCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const curve = new Float32Array(safeSamples);
  const mid = (safeSamples - 1) / 2;

  if (quantizedDrive === 0) {
    for (let i = 0; i < safeSamples; i += 1) {
      curve[i] = (2 * i) / (safeSamples - 1) - 1;
    }
  } else {
    const denom = Math.tanh(quantizedDrive);
    for (let i = 0; i < safeSamples; i += 1) {
      const x = (2 * i) / (safeSamples - 1) - 1;
      curve[i] = (SOFT_CLIP_CEILING * Math.tanh(quantizedDrive * x)) / denom;
    }
  }

  curve[mid] = 0;
  softClipCurveCache.set(cacheKey, curve);
  return curve;
}

/**
 * Computes a gated speech RMS normalization gain for a decoded voice buffer so quiet clips
 * are lifted cleanly and loud clips stay balanced before the NELE/SSDRC chain.
 */
export function computeBufferLoudnessGainEffect(
  input: BufferLoudnessInput
): Effect.Effect<BufferLoudnessAnalysis> {
  const targetRmsDbfs = Number.isFinite(input.targetRmsDbfs)
    ? (input.targetRmsDbfs as number)
    : DEFAULT_TARGET_RMS_DBFS;
  const gateDbfs = Number.isFinite(input.gateDbfs)
    ? (input.gateDbfs as number)
    : DEFAULT_GATE_DBFS;
  const minGain = Number.isFinite(input.minGain)
    ? (input.minGain as number)
    : MIN_CLIP_NORMALIZATION_GAIN;
  const maxGain = Number.isFinite(input.maxGain)
    ? (input.maxGain as number)
    : MAX_CLIP_NORMALIZATION_GAIN;

  let totalSamples = 0;
  for (const channel of input.channels) {
    totalSamples += channel.length;
  }

  if (totalSamples === 0) {
    return Effect.succeed({
      activeRmsDbfs: -Infinity,
      peakLinear: 0,
      normalizationGain: 1,
      gatedSampleCount: 0,
    });
  }

  const stride = Math.max(1, Math.floor(totalSamples / 16000));
  const gateLinear = Math.pow(10, gateDbfs / 20);

  let sumSq = 0;
  let gatedSampleCount = 0;
  let peakLinear = 0;

  for (const channel of input.channels) {
    for (let i = 0; i < channel.length; i += stride) {
      const sample = channel[i]!;
      const abs = Math.abs(sample);
      if (!Number.isFinite(abs)) continue;
      if (abs > peakLinear) {
        peakLinear = abs;
      }
      if (abs >= gateLinear) {
        sumSq += abs * abs;
        gatedSampleCount += 1;
      }
    }
  }

  if (gatedSampleCount < 32 || sumSq <= 0) {
    return Effect.succeed({
      activeRmsDbfs: -Infinity,
      peakLinear,
      normalizationGain: 1,
      gatedSampleCount,
    });
  }

  const rms = Math.sqrt(sumSq / gatedSampleCount);
  const activeRmsDbfs = 20 * Math.log10(rms);
  const rawGain = Math.pow(10, (targetRmsDbfs - activeRmsDbfs) / 20);

  let gain = Math.min(maxGain, Math.max(minGain, rawGain));
  if (peakLinear > 0) {
    const peakCap = Math.max(minGain, MAX_NORMALIZED_RAW_PEAK / peakLinear);
    gain = Math.min(gain, peakCap);
  }

  return Effect.succeed({
    activeRmsDbfs: round2(activeRmsDbfs),
    peakLinear,
    normalizationGain: round3(gain),
    gatedSampleCount,
  });
}

/**
 * Loads amplifier preferences from storage, falling back to `DEFAULT_AMPLIFIER_PERCENT`
 * when storage is absent, throws, or contains corrupt/out-of-range JSON.
 */
export function loadAmplifierPrefsEffect(storage?: KeyValueStorage): Effect.Effect<number> {
  return Effect.gen(function* () {
    const resolvedStorage = resolveStorage(storage);
    if (!resolvedStorage) {
      return DEFAULT_AMPLIFIER_PERCENT;
    }

    const rawResult = yield* Effect.result(
      Effect.try({
        try: () => resolvedStorage.getItem(AMPLIFIER_STORAGE_KEY),
        catch: (cause) =>
          new AmplifierStorageError({
            operation: 'read',
            message: 'Không thể đọc cấu hình khuếch đại âm thanh.',
            cause,
          }),
      })
    );

    if (Result.isFailure(rawResult) || rawResult.success === null) {
      return DEFAULT_AMPLIFIER_PERCENT;
    }

    const decodedResult = yield* Effect.result(
      Schema.decodeUnknownEffect(AmplifierPrefsJsonSchema)(rawResult.success)
    );

    if (Result.isFailure(decodedResult)) {
      return DEFAULT_AMPLIFIER_PERCENT;
    }

    return clampAmplifierPercent(decodedResult.success.levelPercent);
  });
}

/**
 * Validates, normalizes, and saves amplifier preferences to storage.
 */
export function saveAmplifierPrefsEffect(
  levelPercent: number,
  storage?: KeyValueStorage
): Effect.Effect<number, InvalidAmplifierLevelError | AmplifierStorageError> {
  return Effect.gen(function* () {
    const normalized = yield* normalizeAmplifierLevelEffect(levelPercent);
    const resolvedStorage = resolveStorage(storage);
    if (!resolvedStorage) {
      return normalized;
    }

    const payload = JSON.stringify({ levelPercent: normalized });
    yield* Effect.try({
      try: () => {
        resolvedStorage.setItem(AMPLIFIER_STORAGE_KEY, payload);
      },
      catch: (cause) =>
        new AmplifierStorageError({
          operation: 'write',
          message: 'Không thể lưu cấu hình khuếch đại âm thanh.',
          cause,
        }),
    });

    return normalized;
  });
}
