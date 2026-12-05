import { describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import type { KeyValueStorage } from '../../changelog/releaseService';
import {
  AMPLIFIER_PRESETS,
  AMPLIFIER_STORAGE_KEY,
  AmplifierStorageError,
  DEFAULT_AMPLIFIER_PERCENT,
  DEFAULT_SOFT_CLIP_SAMPLES,
  InvalidAmplifierLevelError,
  MAX_AMPLIFIER_PERCENT,
  MIN_AMPLIFIER_PERCENT,
  SOFT_CLIP_CEILING,
  computeAmplifierDspParams,
  computeBufferLoudnessGainEffect,
  generateSoftClipCurve,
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

  it('computes 7-stage NELE/SSDRC DSP parameters across muted, normal, boost, and max zones', () => {
    const p0 = computeAmplifierDspParams(0);
    expect(p0.zone).toBe('muted');
    expect(p0.voiceGain).toBe(0);
    expect(p0.boostGain).toBe(1);
    expect(p0.makeupGain).toBe(1);
    expect(p0.highPass).toEqual({ frequencyHz: 60, Q: 0.707 });
    expect(p0.presenceDb).toBe(0);
    expect(p0.clarityShelf).toEqual({ frequencyHz: 4800, gainDb: 0 });
    expect(p0.softClipDrive).toBe(0);
    expect(p0.isLimiterActive).toBe(false);

    const p100 = computeAmplifierDspParams(100);
    expect(p100.zone).toBe('normal');
    expect(p100.voiceGain).toBe(1);
    expect(p100.boostGain).toBe(1);
    expect(p100.makeupGain).toBe(1);
    expect(p100.boostFactor).toBe(0);
    expect(p100.highPass).toEqual({ frequencyHz: 60, Q: 0.707 });
    expect(p100.presenceFrequencyHz).toBe(2800);
    expect(p100.presenceQ).toBe(0.9);
    expect(p100.presenceDb).toBe(0);
    expect(p100.clarityShelf).toEqual({ frequencyHz: 4800, gainDb: 0 });
    expect(p100.compressor).toEqual({
      threshold: -8,
      knee: 12,
      ratio: 1.5,
      attack: 0.005,
      release: 0.12,
    });
    expect(p100.softClipDrive).toBe(0);
    expect(p100.isLimiterActive).toBe(false);

    const p125 = computeAmplifierDspParams(125);
    expect(p125.zone).toBe('boost');
    expect(p125.highPass.frequencyHz).toBe(89);
    expect(p125.makeupGain).toBeCloseTo(1.307, 3);
    expect(p125.isLimiterActive).toBe(true);

    const p175 = computeAmplifierDspParams(175);
    expect(p175.zone).toBe('boost');
    expect(p175.voiceGain).toBe(1);
    expect(p175.highPass.frequencyHz).toBe(119);
    expect(p175.makeupGain).toBeCloseTo(1.723, 3);
    expect(p175.boostGain).toBe(p175.makeupGain);
    expect(p175.boostFactor).toBeCloseTo(0.723, 3);
    expect(p175.isLimiterActive).toBe(true);
    expect(p175.limiter).toEqual({
      threshold: -1.0,
      knee: 1.5,
      ratio: 20,
      attack: 0.001,
      release: 0.08,
    });

    const p250 = computeAmplifierDspParams(250);
    expect(p250.zone).toBe('max');
    expect(p250.highPass.frequencyHz).toBe(153);
    expect(p250.makeupGain).toBeCloseTo(2.242, 3);

    const p350 = computeAmplifierDspParams(350);
    expect(p350.zone).toBe('max');
    expect(p350.voiceGain).toBe(1);
    expect(p350.highPass.frequencyHz).toBe(190);
    expect(p350.presenceDb).toBe(5.5);
    expect(p350.clarityShelf.gainDb).toBe(2.5);
    expect(p350.compressor).toEqual({
      threshold: -26,
      knee: 8,
      ratio: 5.5,
      attack: 0.005,
      release: 0.12,
    });
    expect(p350.makeupGain).toBe(2.85);
    expect(p350.boostGain).toBe(2.85);
    expect(p350.softClipDrive).toBe(2.4);
    expect(p350.isLimiterActive).toBe(true);

    // Strict monotonicity from 100% -> 350%
    const progression = [p100, p125, p175, p250, p350];
    for (let i = 1; i < progression.length; i += 1) {
      const prev = progression[i - 1]!;
      const curr = progression[i]!;
      expect(curr.highPass.frequencyHz).toBeGreaterThan(prev.highPass.frequencyHz);
      expect(curr.presenceDb).toBeGreaterThan(prev.presenceDb);
      expect(curr.clarityShelf.gainDb).toBeGreaterThan(prev.clarityShelf.gainDb);
      expect(curr.compressor.ratio).toBeGreaterThan(prev.compressor.ratio);
      expect(curr.compressor.threshold).toBeLessThan(prev.compressor.threshold);
      expect(curr.makeupGain).toBeGreaterThan(prev.makeupGain);
      expect(curr.softClipDrive).toBeGreaterThan(prev.softClipDrive);
    }
  });

  it('generates cached odd-symmetric tanh soft-clipper curves bounded by SOFT_CLIP_CEILING', () => {
    const identity = generateSoftClipCurve(0);
    expect(identity.length).toBe(DEFAULT_SOFT_CLIP_SAMPLES);
    const mid = (identity.length - 1) / 2;
    expect(identity[mid]).toBe(0);
    expect(identity[0]).toBeCloseTo(-1, 5);
    expect(identity[identity.length - 1]).toBeCloseTo(1, 5);

    const drivenA = generateSoftClipCurve(2.4);
    const drivenB = generateSoftClipCurve(2.43); // quantizes to 2.4 -> cache hit
    expect(drivenA).toBe(drivenB);
    expect(drivenA[mid]).toBe(0);
    expect(drivenA[0]).toBeCloseTo(-SOFT_CLIP_CEILING, 5);
    expect(drivenA[drivenA.length - 1]).toBeCloseTo(SOFT_CLIP_CEILING, 5);

    for (let i = 0; i < 40; i += 1) {
      expect(drivenA[i]! + drivenA[drivenA.length - 1 - i]!).toBeCloseTo(0, 5);
    }

    // Even sample count is normalized up to odd length
    const evenRequested = generateSoftClipCurve(1.2, 512);
    expect(evenRequested.length).toBe(513);
    expect(evenRequested[256]).toBe(0);
  });

  it('computes gated RMS loudness normalization gains for quiet, nominal, loud, and silent clips', async () => {
    const makeSineClip = (rmsDbfs: number, length = 4096): Float32Array => {
      const targetRms = Math.pow(10, rmsDbfs / 20);
      const peak = targetRms * Math.SQRT2;
      const buf = new Float32Array(length);
      for (let i = 0; i < length; i += 1) {
        buf[i] = peak * Math.sin((2 * Math.PI * i) / 32);
      }
      return buf;
    };

    // Quiet -26 dBFS clip -> target -16 dBFS (+10 dB ~3.16x) clamped to 2.0x maxGain
    const quiet = Effect.runSync(
      computeBufferLoudnessGainEffect({ channels: [makeSineClip(-26)] })
    );
    expect(quiet.activeRmsDbfs).toBeCloseTo(-26, 0);
    expect(quiet.normalizationGain).toBe(2);

    // Nominal -16 dBFS clip -> ~1.0x
    const nominal = Effect.runSync(
      computeBufferLoudnessGainEffect({ channels: [makeSineClip(-16)] })
    );
    expect(nominal.activeRmsDbfs).toBeCloseTo(-16, 0);
    expect(nominal.normalizationGain).toBeCloseTo(1, 1);

    // Loud -8 dBFS clip -> trimmed down toward 0.75x
    const loud = Effect.runSync(
      computeBufferLoudnessGainEffect({ channels: [makeSineClip(-8)] })
    );
    expect(loud.activeRmsDbfs).toBeCloseTo(-8, 0);
    expect(loud.normalizationGain).toBe(0.75);

    // Silent & empty clips -> never boost, return 1.0
    const silent = Effect.runSync(
      computeBufferLoudnessGainEffect({ channels: [new Float32Array(1024)] })
    );
    expect(silent.normalizationGain).toBe(1);
    expect(silent.activeRmsDbfs).toBe(-Infinity);

    const empty = Effect.runSync(computeBufferLoudnessGainEffect({ channels: [] }));
    expect(empty.normalizationGain).toBe(1);
    expect(empty.gatedSampleCount).toBe(0);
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
