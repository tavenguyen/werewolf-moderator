import { describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import type { KeyValueStorage } from '../../changelog/releaseService';
import {
  AMPLIFIER_PRESETS,
  AMPLIFIER_STORAGE_KEY,
  AmplifierStorageError,
  DEFAULT_AMPLIFIER_PERCENT,
  InvalidAmplifierLevelError,
  MAX_AMPLIFIER_PERCENT,
  MIN_AMPLIFIER_PERCENT,
  computeAmplifierDspParams,
  loadAmplifierPrefsEffect,
  normalizeAmplifierLevelEffect,
  saveAmplifierPrefsEffect,
} from '../audioAmplifierEffect';
import {
  BgmPolicyDeniedError,
  evaluateBgmPolicyEffect,
  resolveBgmOnDeviceModeChange,
} from '../audioPolicyEffect';

function createMemoryStorage(initial: Record<string, string> = {}): KeyValueStorage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('audioPolicyEffect', () => {
  it('blocks bgm_night in SINGLE_DEVICE mode with SINGLE_DEVICE_NIGHT_PRIVACY even when unmuted or muted', () => {
    const unmuted = Effect.runSync(
      Effect.result(
        evaluateBgmPolicyEffect({
          key: 'bgm_night',
          deviceMode: 'SINGLE_DEVICE',
          isMuted: false,
        })
      )
    );
    expect(Result.isFailure(unmuted)).toBe(true);
    if (Result.isFailure(unmuted)) {
      expect(unmuted.failure).toBeInstanceOf(BgmPolicyDeniedError);
      expect(unmuted.failure.reason).toBe('SINGLE_DEVICE_NIGHT_PRIVACY');
    }

    // Privacy check precedes mute check
    const muted = Effect.runSync(
      Effect.result(
        evaluateBgmPolicyEffect({
          key: 'bgm_night',
          deviceMode: 'SINGLE_DEVICE',
          isMuted: true,
        })
      )
    );
    expect(Result.isFailure(muted)).toBe(true);
    if (Result.isFailure(muted)) {
      expect(muted.failure.reason).toBe('SINGLE_DEVICE_NIGHT_PRIVACY');
    }
  });

  it('allows bgm_lobby in SINGLE_DEVICE and bgm_night in MULTI_DEVICE when unmuted, and denies when muted', () => {
    const lobbySingle = Effect.runSync(
      evaluateBgmPolicyEffect({
        key: 'bgm_lobby',
        deviceMode: 'SINGLE_DEVICE',
        isMuted: false,
      })
    );
    expect(lobbySingle).toEqual({ allowed: true });

    const nightMulti = Effect.runSync(
      evaluateBgmPolicyEffect({
        key: 'bgm_night',
        deviceMode: 'MULTI_DEVICE',
        isMuted: false,
      })
    );
    expect(nightMulti).toEqual({ allowed: true });

    const mutedMulti = Effect.runSync(
      Effect.result(
        evaluateBgmPolicyEffect({
          key: 'bgm_night',
          deviceMode: 'MULTI_DEVICE',
          isMuted: true,
        })
      )
    );
    expect(Result.isFailure(mutedMulti)).toBe(true);
    if (Result.isFailure(mutedMulti)) {
      expect(mutedMulti.failure.reason).toBe('MASTER_MUTED');
    }
  });

  it('resolves BGM stop/pending cleanup when switching to SINGLE_DEVICE mode', () => {
    expect(resolveBgmOnDeviceModeChange('bgm_night', 'bgm_night', 'SINGLE_DEVICE')).toEqual({
      stopActiveBgm: true,
      clearPendingBgm: true,
    });
    expect(resolveBgmOnDeviceModeChange('bgm_lobby', 'bgm_night', 'SINGLE_DEVICE')).toEqual({
      stopActiveBgm: false,
      clearPendingBgm: true,
    });
    expect(resolveBgmOnDeviceModeChange('bgm_night', 'bgm_night', 'MULTI_DEVICE')).toEqual({
      stopActiveBgm: false,
      clearPendingBgm: false,
    });
  });
});

describe('audioAmplifierEffect', () => {
  it('exposes expected constants and presets', () => {
    expect(MIN_AMPLIFIER_PERCENT).toBe(0);
    expect(DEFAULT_AMPLIFIER_PERCENT).toBe(125);
    expect(MAX_AMPLIFIER_PERCENT).toBe(350);
    expect(AMPLIFIER_PRESETS).toEqual([100, 175, 250, 350]);
  });

  it('normalizes and clamps valid numeric levels and rejects invalid inputs', () => {
    expect(Effect.runSync(normalizeAmplifierLevelEffect(-50))).toBe(0);
    expect(Effect.runSync(normalizeAmplifierLevelEffect(124.6))).toBe(125);
    expect(Effect.runSync(normalizeAmplifierLevelEffect(500))).toBe(350);

    for (const invalid of [NaN, Infinity, -Infinity, '200', null, undefined]) {
      const res = Effect.runSync(Effect.result(normalizeAmplifierLevelEffect(invalid)));
      expect(Result.isFailure(res)).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure).toBeInstanceOf(InvalidAmplifierLevelError);
      }
    }
  });

  it('computes DSP parameters across muted, normal, boost, and max zones', () => {
    const muted = computeAmplifierDspParams(0);
    expect(muted.zone).toBe('muted');
    expect(muted.voiceGain).toBe(0);
    expect(muted.boostGain).toBe(1);
    expect(muted.presenceDb).toBe(0);
    expect(muted.isLimiterActive).toBe(false);

    const normal = computeAmplifierDspParams(100);
    expect(normal.zone).toBe('normal');
    expect(normal.voiceGain).toBe(1);
    expect(normal.boostGain).toBe(1);
    expect(normal.boostFactor).toBe(0);
    expect(normal.presenceDb).toBe(0);
    expect(normal.isLimiterActive).toBe(false);

    const boost = computeAmplifierDspParams(175);
    expect(boost.zone).toBe('boost');
    expect(boost.voiceGain).toBe(1);
    expect(boost.boostGain).toBeCloseTo(1.75, 5);
    expect(boost.boostFactor).toBeCloseTo(0.75, 5);
    expect(boost.presenceDb).toBeCloseTo(1.5, 5);
    expect(boost.isLimiterActive).toBe(true);
    expect(boost.limiter).toEqual({
      threshold: -4,
      knee: 6,
      ratio: 12,
      attack: 0.003,
      release: 0.15,
    });

    const max = computeAmplifierDspParams(350);
    expect(max.zone).toBe('max');
    expect(max.voiceGain).toBe(1);
    expect(max.boostGain).toBeCloseTo(3.5, 5);
    expect(max.presenceDb).toBeCloseTo(5, 5);
    expect(max.isLimiterActive).toBe(true);
  });

  it('persists and loads amplifier preferences with corrupt/throwing storage fallback', () => {
    const storage = createMemoryStorage();
    expect(Effect.runSync(loadAmplifierPrefsEffect(storage))).toBe(DEFAULT_AMPLIFIER_PERCENT);

    const saved = Effect.runSync(saveAmplifierPrefsEffect(250, storage));
    expect(saved).toBe(250);
    expect(Effect.runSync(loadAmplifierPrefsEffect(storage))).toBe(250);

    // Out-of-range or corrupt JSON falls back to default
    const corrupt = createMemoryStorage({
      [AMPLIFIER_STORAGE_KEY]: JSON.stringify({ levelPercent: 999 }),
    });
    expect(Effect.runSync(loadAmplifierPrefsEffect(corrupt))).toBe(DEFAULT_AMPLIFIER_PERCENT);

    const throwingStorage: KeyValueStorage = {
      getItem: () => {
        throw new Error('Read failed');
      },
      setItem: () => {
        throw new Error('Write failed');
      },
    };
    expect(Effect.runSync(loadAmplifierPrefsEffect(throwingStorage))).toBe(DEFAULT_AMPLIFIER_PERCENT);

    const writeErr = Effect.runSync(Effect.result(saveAmplifierPrefsEffect(200, throwingStorage)));
    expect(Result.isFailure(writeErr)).toBe(true);
    if (Result.isFailure(writeErr)) {
      expect(writeErr.failure).toBeInstanceOf(AmplifierStorageError);
    }
  });
});
