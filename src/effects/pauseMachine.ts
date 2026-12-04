import { Data, Effect } from 'effect';
import type { GamePhase } from '../engine/types';

export const PAUSABLE_PHASES = [
  'FIRST_NIGHT_SETUP',
  'NIGHT',
  'LUNAR_SEANCE',
  'DAY_DISCUSS',
  'DAY_MAYOR_ELECTION',
  'DAY_VOTE',
  'DAY_RUNOFF',
  'LAST_ECHO_MARK',
  'HUNTER_SHOT',
  'MAYOR_SUCCESSION',
] as const;

export type PausablePhase = (typeof PAUSABLE_PHASES)[number];

const PAUSABLE_PHASE_SET: ReadonlySet<string> = new Set(PAUSABLE_PHASES);
const DEFAULT_RESUME_GRACE_PERIOD_MS = 1000;

export function isPausablePhase(phase: GamePhase | null | undefined): phase is PausablePhase {
  return typeof phase === 'string' && PAUSABLE_PHASE_SET.has(phase);
}

export class PauseTransitionError extends Data.TaggedError('PauseTransitionError')<{
  readonly reason: 'NOT_HOST' | 'NO_ACTIVE_GAME' | 'INVALID_PHASE' | 'ALREADY_PAUSED' | 'NOT_PAUSED';
  readonly message: string;
  readonly phase?: GamePhase | null;
}> {}

export class GamePausedBlockedError extends Data.TaggedError('GamePausedBlockedError')<{
  readonly action: string;
  readonly message: string;
}> {}

export interface PlanPauseInput {
  readonly isHost: boolean;
  readonly hasActiveGame: boolean;
  readonly phase: GamePhase | null | undefined;
  readonly isPaused: boolean;
  readonly now: number;
  readonly deadlineAt?: number | null;
  readonly voteLockDeadlineAt?: number | null;
  readonly nightIntroUntil?: number | null;
}

export interface PausePlan {
  readonly pausedAt: number;
  readonly remainingBeforePause?: number;
  readonly remainingVoteLockMs?: number;
  readonly remainingNightIntroMs?: number;
}

export interface PlanResumeInput {
  readonly isHost: boolean;
  readonly hasActiveGame: boolean;
  readonly phase: GamePhase | null | undefined;
  readonly isPaused: boolean;
  readonly now: number;
  readonly gracePeriodMs?: number;
  readonly remainingBeforePause?: number | null;
  readonly remainingVoteLockMs?: number | null;
  readonly remainingNightIntroMs?: number | null;
}

export interface ResumePlan {
  readonly deadlineAt: number | null;
  readonly serverCutoffAt: number | null;
  readonly voteLockDeadlineAt?: number;
  readonly nightIntroUntil?: number | null;
}

function validateHostAndActivePhase(
  isHost: boolean,
  hasActiveGame: boolean,
  phase: GamePhase | null | undefined
): Effect.Effect<PausablePhase, PauseTransitionError> {
  if (!isHost) {
    return Effect.fail(
      new PauseTransitionError({
        reason: 'NOT_HOST',
        message: 'Chỉ Quản trò mới có thể tạm dừng hoặc tiếp tục ván đấu.',
        phase: phase ?? null,
      })
    );
  }
  if (!hasActiveGame) {
    return Effect.fail(
      new PauseTransitionError({
        reason: 'NO_ACTIVE_GAME',
        message: 'Chưa có ván đấu nào đang diễn ra.',
        phase: phase ?? null,
      })
    );
  }
  if (!isPausablePhase(phase)) {
    return Effect.fail(
      new PauseTransitionError({
        reason: 'INVALID_PHASE',
        message: 'Không thể tạm dừng ở sảnh chờ hoặc khi ván đã kết thúc.',
        phase: phase ?? null,
      })
    );
  }
  return Effect.succeed(phase);
}

function computeRemainingMs(targetTimestamp: number | null | undefined, now: number): number | undefined {
  if (targetTimestamp === null || targetTimestamp === undefined || !Number.isFinite(targetTimestamp)) {
    return undefined;
  }
  return Math.max(0, targetTimestamp - now);
}

/**
 * Validates and computes remaining timer durations when pausing any active game phase.
 * Untimed phases (`deadlineAt == null`) succeed with `remainingBeforePause: undefined`.
 */
export function planPauseEffect(input: PlanPauseInput): Effect.Effect<PausePlan, PauseTransitionError> {
  return Effect.gen(function* () {
    const phase = yield* validateHostAndActivePhase(input.isHost, input.hasActiveGame, input.phase);
    if (input.isPaused) {
      return yield* Effect.fail(
        new PauseTransitionError({
          reason: 'ALREADY_PAUSED',
          message: 'Ván đấu đang được tạm dừng sẵn.',
          phase,
        })
      );
    }

    return {
      pausedAt: input.now,
      remainingBeforePause: computeRemainingMs(input.deadlineAt, input.now),
      remainingVoteLockMs: computeRemainingMs(input.voteLockDeadlineAt, input.now),
      remainingNightIntroMs: computeRemainingMs(input.nightIntroUntil, input.now),
    };
  });
}

/**
 * Validates and reconstructs deadlines when resuming a paused phase.
 * Preserves untimed phases (`deadlineAt: null, serverCutoffAt: null`) and clamps expired timers (`0`).
 */
export function planResumeEffect(input: PlanResumeInput): Effect.Effect<ResumePlan, PauseTransitionError> {
  return Effect.gen(function* () {
    const phase = yield* validateHostAndActivePhase(input.isHost, input.hasActiveGame, input.phase);
    if (!input.isPaused) {
      return yield* Effect.fail(
        new PauseTransitionError({
          reason: 'NOT_PAUSED',
          message: 'Ván đấu không ở trạng thái tạm dừng.',
          phase,
        })
      );
    }

    const gracePeriodMs =
      input.gracePeriodMs !== undefined && Number.isFinite(input.gracePeriodMs)
        ? Math.max(0, input.gracePeriodMs)
        : DEFAULT_RESUME_GRACE_PERIOD_MS;

    const hasRemainingDeadline =
      input.remainingBeforePause !== null &&
      input.remainingBeforePause !== undefined &&
      Number.isFinite(input.remainingBeforePause);

    const remainingBeforePause = hasRemainingDeadline
      ? Math.max(0, input.remainingBeforePause as number)
      : null;

    const deadlineAt = remainingBeforePause !== null ? input.now + remainingBeforePause : null;
    const serverCutoffAt = deadlineAt !== null ? deadlineAt + gracePeriodMs : null;

    const hasVoteLock =
      input.remainingVoteLockMs !== null &&
      input.remainingVoteLockMs !== undefined &&
      Number.isFinite(input.remainingVoteLockMs);
    const voteLockDeadlineAt = hasVoteLock
      ? input.now + Math.max(0, input.remainingVoteLockMs as number)
      : undefined;

    let nightIntroUntil: number | null | undefined;
    if (input.remainingNightIntroMs === null) {
      nightIntroUntil = null;
    } else if (
      input.remainingNightIntroMs !== undefined &&
      Number.isFinite(input.remainingNightIntroMs)
    ) {
      const clampedIntro = Math.max(0, input.remainingNightIntroMs);
      nightIntroUntil = clampedIntro > 0 ? input.now + clampedIntro : null;
    }

    return {
      deadlineAt,
      serverCutoffAt,
      voteLockDeadlineAt,
      nightIntroUntil,
    };
  });
}

/**
 * Guards gameplay actions from executing while the room is paused.
 */
export function assertGameNotPausedEffect(
  isPaused: boolean,
  action: string
): Effect.Effect<void, GamePausedBlockedError> {
  if (isPaused) {
    return Effect.fail(
      new GamePausedBlockedError({
        action,
        message: 'Ván đấu đang tạm dừng. Hãy bấm Tiếp tục để thao tác tiếp.',
      })
    );
  }
  return Effect.void;
}
