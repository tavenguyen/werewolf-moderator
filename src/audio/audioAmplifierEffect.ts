import { Data, Effect, Result, Schema } from 'effect';
import type { KeyValueStorage } from '../changelog/releaseService';

export const MIN_AMPLIFIER_PERCENT = 0;
export const DEFAULT_AMPLIFIER_PERCENT = 125;
export const MAX_AMPLIFIER_PERCENT = 350;
export const AMPLIFIER_PRESETS = [100, 175, 250, 350] as const;
export const AMPLIFIER_STORAGE_KEY = 'werewolf_audio_amp_v1';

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
  readonly presenceDb: number;
  readonly presenceFrequencyHz: number;
  readonly presenceQ: number;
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
 * Computes Web Audio DSP parameters for voice gain, presence EQ, and anti-clipping limiter.
 */
export function computeAmplifierDspParams(levelPercent: number): AmplifierDspParams {
  const normalized = Number.isFinite(levelPercent)
    ? clampAmplifierPercent(levelPercent)
    : DEFAULT_AMPLIFIER_PERCENT;

  const linearGain = normalized / 100;
  const voiceGain = Math.min(1, linearGain);
  const boostGain = linearGain > 1 ? linearGain : 1;
  const boostFactor = linearGain > 1 ? linearGain - 1 : 0;
  const presenceDb = normalized > 100 ? ((normalized - 100) / (MAX_AMPLIFIER_PERCENT - 100)) * 5 : 0;

  return {
    levelPercent: normalized,
    voiceGain,
    boostGain,
    presenceDb,
    presenceFrequencyHz: 2600,
    presenceQ: 1.0,
    limiter: {
      threshold: -4,
      knee: 6,
      ratio: 12,
      attack: 0.003,
      release: 0.15,
    },
    boostFactor,
    zone: resolveZone(normalized),
    isLimiterActive: normalized > 100,
  };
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
