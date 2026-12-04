import { describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import {
  StalePlaybackSnapshotError,
  computeBgmPauseSnapshotEffect,
  computeVoicePauseSnapshotEffect,
  planVoiceResumeEffect,
} from '../audioPlaybackPauseEffect';

const mockBuffer = { duration: 6.5 } as AudioBuffer;

describe('audioPlaybackPauseEffect', () => {
  it('computes single and repeated voice pause offsets using AudioContext.currentTime', () => {
    const firstPause = Effect.runSync(
      computeVoicePauseSnapshotEffect({
        active: {
          seq: 1,
          audioKey: 'wolf_pack',
          buffer: mockBuffer,
          startOffsetSec: 0,
          startedAtCtxTime: 10.0,
          startedAtWallMs: 1_000_000,
          durationSec: 6.5,
          turnKey: 'wolf_pack',
          ignoreVoicePolicy: false,
        },
        nowCtxTime: 11.5,
        nowWallMs: 1_001_500,
      })
    );

    expect(firstPause.pausedOffsetSec).toBeCloseTo(1.5, 5);
    expect(firstPause.remainingSec).toBeCloseTo(5.0, 5);

    const secondPause = Effect.runSync(
      computeVoicePauseSnapshotEffect({
        active: {
          seq: 1,
          audioKey: 'wolf_pack',
          buffer: mockBuffer,
          startOffsetSec: firstPause.pausedOffsetSec,
          startedAtCtxTime: 25.0,
          startedAtWallMs: 1_015_000,
          durationSec: 6.5,
          turnKey: 'wolf_pack',
          ignoreVoicePolicy: false,
        },
        nowCtxTime: 26.7,
        nowWallMs: 1_016_700,
      })
    );

    expect(secondPause.pausedOffsetSec).toBeCloseTo(3.2, 5);
    expect(secondPause.remainingSec).toBeCloseTo(3.3, 5);
  });

  it('falls back to wall-clock elapsed time when AudioContext.currentTime is constant and clamps to durationSec', () => {
    const snap = Effect.runSync(
      computeVoicePauseSnapshotEffect({
        active: {
          seq: 2,
          audioKey: 'seer',
          buffer: mockBuffer,
          startOffsetSec: 2.0,
          startedAtCtxTime: 0,
          startedAtWallMs: 5_000,
          durationSec: 6.5,
          ignoreVoicePolicy: false,
        },
        nowCtxTime: 0,
        nowWallMs: 15_000,
      })
    );

    expect(snap.pausedOffsetSec).toBe(6.5);
    expect(snap.remainingSec).toBe(0);
  });

  it('plans RESUME_AT_OFFSET for remaining > 50ms and COMPLETE_IMMEDIATELY when <= 50ms or muted', () => {
    const resumeDecision = Effect.runSync(
      planVoiceResumeEffect({
        snapshot: {
          seq: 3,
          audioKey: 'witch',
          buffer: mockBuffer,
          pausedOffsetSec: 2.4,
          remainingSec: 4.1,
          turnKey: 'witch',
          ignoreVoicePolicy: false,
        },
        currentSeq: 3,
        isMuted: false,
        isVoiceEffectivelyMuted: false,
      })
    );
    expect(resumeDecision).toEqual({
      action: 'RESUME_AT_OFFSET',
      offsetSec: 2.4,
      safetyMs: 6600,
    });

    const nearEndDecision = Effect.runSync(
      planVoiceResumeEffect({
        snapshot: {
          seq: 3,
          audioKey: 'witch',
          buffer: mockBuffer,
          pausedOffsetSec: 6.46,
          remainingSec: 0.04,
          ignoreVoicePolicy: false,
        },
        currentSeq: 3,
        isMuted: false,
        isVoiceEffectivelyMuted: false,
      })
    );
    expect(nearEndDecision).toEqual({ action: 'COMPLETE_IMMEDIATELY' });

    const mutedWhilePaused = Effect.runSync(
      planVoiceResumeEffect({
        snapshot: {
          seq: 3,
          audioKey: 'witch',
          buffer: mockBuffer,
          pausedOffsetSec: 1.0,
          remainingSec: 5.5,
          turnKey: 'witch',
          ignoreVoicePolicy: false,
        },
        currentSeq: 3,
        isMuted: false,
        isVoiceEffectivelyMuted: true,
      })
    );
    expect(mutedWhilePaused).toEqual({ action: 'COMPLETE_IMMEDIATELY' });

    // ignoreVoicePolicy ignores voice-only mute, but still respects master isMuted
    const sampleUnmutedMaster = Effect.runSync(
      planVoiceResumeEffect({
        snapshot: {
          seq: 3,
          audioKey: 'sample',
          buffer: mockBuffer,
          pausedOffsetSec: 1.0,
          remainingSec: 1.2,
          ignoreVoicePolicy: true,
        },
        currentSeq: 3,
        isMuted: false,
        isVoiceEffectivelyMuted: true,
      })
    );
    expect(sampleUnmutedMaster).toEqual({
      action: 'RESUME_AT_OFFSET',
      offsetSec: 1.0,
      safetyMs: 3700,
    });
  });

  it('rejects stale narration sequences with StalePlaybackSnapshotError', () => {
    const staleResult = Effect.runSync(
      Effect.result(
        planVoiceResumeEffect({
          snapshot: {
            seq: 4,
            audioKey: 'seer',
            buffer: mockBuffer,
            pausedOffsetSec: 1.0,
            remainingSec: 5.0,
            ignoreVoicePolicy: false,
          },
          currentSeq: 5,
          isMuted: false,
          isVoiceEffectivelyMuted: false,
        })
      )
    );
    expect(Result.isFailure(staleResult)).toBe(true);
    if (Result.isFailure(staleResult)) {
      expect(staleResult.failure).toBeInstanceOf(StalePlaybackSnapshotError);
      expect(staleResult.failure.expectedSeq).toBe(5);
      expect(staleResult.failure.actualSeq).toBe(4);
    }
  });

  it('computes BGM loop offset modulo trimDurationSec', () => {
    const bgmSnap = Effect.runSync(
      computeBgmPauseSnapshotEffect({
        active: {
          key: 'bgm_night',
          buffer: { duration: 12 } as AudioBuffer,
          trimStartOffsetSec: 0.5,
          trimDurationSec: 10.0,
          deckStartOffsetSec: 3.5,
          deckStartedAtCtxTime: 100,
          deckStartedAtWallMs: 1_000_000,
        },
        nowCtxTime: 108.5, // +8.5s from offset 3.0 -> 11.5 % 10.0 = 1.5s
        nowWallMs: 1_008_500,
      })
    );

    expect(bgmSnap.key).toBe('bgm_night');
    expect(bgmSnap.trimStartOffsetSec).toBe(0.5);
    expect(bgmSnap.trimDurationSec).toBe(10.0);
    expect(bgmSnap.pausedOffsetSec).toBeCloseTo(1.5, 5);
  });
});
