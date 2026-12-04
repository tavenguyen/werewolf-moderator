import { describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import type { GamePhase } from '../../engine/types';
import {
  GamePausedBlockedError,
  PAUSABLE_PHASES,
  PauseTransitionError,
  assertGameNotPausedEffect,
  isPausablePhase,
  planPauseEffect,
  planResumeEffect,
} from '../pauseMachine';

describe('pauseMachine', () => {
  it('identifies all active game phases as pausable and excludes LOBBY / GAME_OVER', () => {
    for (const phase of PAUSABLE_PHASES) {
      expect(isPausablePhase(phase)).toBe(true);
    }

    const nonPausable: Array<GamePhase | null | undefined> = [
      'LOBBY',
      'GAME_OVER',
      null,
      undefined,
    ];
    for (const phase of nonPausable) {
      expect(isPausablePhase(phase)).toBe(false);
    }
  });

  it('plans pause and resume for timed phases including vote lock and night intro timers', () => {
    const pauseResult = Effect.runSync(
      planPauseEffect({
        isHost: true,
        hasActiveGame: true,
        phase: 'NIGHT',
        isPaused: false,
        now: 10_000,
        deadlineAt: 40_000,
        voteLockDeadlineAt: 22_500,
        nightIntroUntil: 15_000,
      })
    );

    expect(pauseResult).toEqual({
      pausedAt: 10_000,
      remainingBeforePause: 30_000,
      remainingVoteLockMs: 12_500,
      remainingNightIntroMs: 5_000,
    });

    const resumeResult = Effect.runSync(
      planResumeEffect({
        isHost: true,
        hasActiveGame: true,
        phase: 'NIGHT',
        isPaused: true,
        now: 50_000,
        gracePeriodMs: 1_000,
        remainingBeforePause: pauseResult.remainingBeforePause,
        remainingVoteLockMs: pauseResult.remainingVoteLockMs,
        remainingNightIntroMs: pauseResult.remainingNightIntroMs,
      })
    );

    expect(resumeResult).toEqual({
      deadlineAt: 80_000,
      serverCutoffAt: 81_000,
      voteLockDeadlineAt: 62_500,
      nightIntroUntil: 55_000,
    });
  });

  it('supports untimed phases (deadlineAt == null) cleanly on pause and resume', () => {
    const pauseResult = Effect.runSync(
      planPauseEffect({
        isHost: true,
        hasActiveGame: true,
        phase: 'HUNTER_SHOT',
        isPaused: false,
        now: 25_000,
        deadlineAt: null,
      })
    );
    expect(pauseResult.pausedAt).toBe(25_000);
    expect(pauseResult.remainingBeforePause).toBeUndefined();

    const resumeResult = Effect.runSync(
      planResumeEffect({
        isHost: true,
        hasActiveGame: true,
        phase: 'HUNTER_SHOT',
        isPaused: true,
        now: 35_000,
        remainingBeforePause: pauseResult.remainingBeforePause,
      })
    );
    expect(resumeResult).toEqual({
      deadlineAt: null,
      serverCutoffAt: null,
      voteLockDeadlineAt: undefined,
      nightIntroUntil: undefined,
    });
  });

  it('handles remainingBeforePause === 0 without treating 0 as falsy', () => {
    const pauseResult = Effect.runSync(
      planPauseEffect({
        isHost: true,
        hasActiveGame: true,
        phase: 'DAY_VOTE',
        isPaused: false,
        now: 20_000,
        deadlineAt: 19_000,
      })
    );
    expect(pauseResult.remainingBeforePause).toBe(0);

    const resumeResult = Effect.runSync(
      planResumeEffect({
        isHost: true,
        hasActiveGame: true,
        phase: 'DAY_VOTE',
        isPaused: true,
        now: 30_000,
        gracePeriodMs: 1_500,
        remainingBeforePause: 0,
      })
    );
    expect(resumeResult.deadlineAt).toBe(30_000);
    expect(resumeResult.serverCutoffAt).toBe(31_500);
  });

  it('returns typed PauseTransitionError for unauthorized or invalid transitions', () => {
    const cases: Array<{
      run: () => Result.Result<unknown, PauseTransitionError>;
      reason: PauseTransitionError['reason'];
    }> = [
      {
        reason: 'NOT_HOST',
        run: () =>
          Effect.runSync(
            Effect.result(
              planPauseEffect({
                isHost: false,
                hasActiveGame: true,
                phase: 'DAY_DISCUSS',
                isPaused: false,
                now: 1000,
              })
            )
          ),
      },
      {
        reason: 'NO_ACTIVE_GAME',
        run: () =>
          Effect.runSync(
            Effect.result(
              planPauseEffect({
                isHost: true,
                hasActiveGame: false,
                phase: 'DAY_DISCUSS',
                isPaused: false,
                now: 1000,
              })
            )
          ),
      },
      {
        reason: 'INVALID_PHASE',
        run: () =>
          Effect.runSync(
            Effect.result(
              planPauseEffect({
                isHost: true,
                hasActiveGame: true,
                phase: 'LOBBY',
                isPaused: false,
                now: 1000,
              })
            )
          ),
      },
      {
        reason: 'ALREADY_PAUSED',
        run: () =>
          Effect.runSync(
            Effect.result(
              planPauseEffect({
                isHost: true,
                hasActiveGame: true,
                phase: 'NIGHT',
                isPaused: true,
                now: 1000,
              })
            )
          ),
      },
      {
        reason: 'NOT_PAUSED',
        run: () =>
          Effect.runSync(
            Effect.result(
              planResumeEffect({
                isHost: true,
                hasActiveGame: true,
                phase: 'NIGHT',
                isPaused: false,
                now: 1000,
              })
            )
          ),
      },
    ];

    for (const c of cases) {
      const res = c.run();
      expect(Result.isFailure(res)).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure).toBeInstanceOf(PauseTransitionError);
        expect(res.failure.reason).toBe(c.reason);
      }
    }
  });

  it('blocks gameplay actions when paused via assertGameNotPausedEffect', () => {
    const ok = Effect.runSync(Effect.result(assertGameNotPausedEffect(false, 'SUBMIT_VOTE')));
    expect(Result.isSuccess(ok)).toBe(true);

    const blocked = Effect.runSync(Effect.result(assertGameNotPausedEffect(true, 'SUBMIT_VOTE')));
    expect(Result.isFailure(blocked)).toBe(true);
    if (Result.isFailure(blocked)) {
      expect(blocked.failure).toBeInstanceOf(GamePausedBlockedError);
      expect(blocked.failure.action).toBe('SUBMIT_VOTE');
    }
  });
});
