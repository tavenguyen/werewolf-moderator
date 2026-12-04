import { Data, Effect } from 'effect';
import type { BgmKeyPolicy } from './audioPolicyEffect';

export class StalePlaybackSnapshotError extends Data.TaggedError('StalePlaybackSnapshotError')<{
  readonly expectedSeq: number;
  readonly actualSeq: number;
}> {}

export interface ActiveVoicePlayback {
  readonly seq: number;
  readonly audioKey: string;
  readonly buffer: AudioBuffer;
  readonly startOffsetSec: number;
  readonly startedAtCtxTime: number;
  readonly startedAtWallMs: number;
  readonly durationSec: number;
  readonly turnKey?: string;
  readonly ignoreVoicePolicy: boolean;
  readonly onComplete?: () => void;
}

export interface PausedVoiceSnapshot {
  readonly seq: number;
  readonly audioKey: string;
  readonly buffer: AudioBuffer;
  readonly pausedOffsetSec: number;
  readonly remainingSec: number;
  readonly turnKey?: string;
  readonly ignoreVoicePolicy: boolean;
  readonly onComplete?: () => void;
}

export interface ActiveBgmPlayback {
  readonly key: BgmKeyPolicy;
  readonly buffer: AudioBuffer;
  readonly trimStartOffsetSec: number;
  readonly trimDurationSec: number;
  readonly deckStartOffsetSec: number;
  readonly deckStartedAtCtxTime: number;
  readonly deckStartedAtWallMs: number;
}

export interface PausedBgmSnapshot {
  readonly key: BgmKeyPolicy;
  readonly buffer: AudioBuffer | null;
  readonly pausedOffsetSec: number;
  readonly trimStartOffsetSec: number;
  readonly trimDurationSec: number;
}

export type VoiceResumeDecision =
  | { readonly action: 'COMPLETE_IMMEDIATELY' }
  | {
      readonly action: 'RESUME_AT_OFFSET';
      readonly offsetSec: number;
      readonly safetyMs: number;
    };

function resolveElapsedSec(
  startedAtCtxTime: number,
  nowCtxTime: number,
  startedAtWallMs: number,
  nowWallMs: number
): number {
  const rawCtxDelta = nowCtxTime - startedAtCtxTime;
  const ctxDelta = Number.isFinite(rawCtxDelta) ? Math.max(0, rawCtxDelta) : 0;
  const rawWallDelta = (nowWallMs - startedAtWallMs) / 1000;
  const wallDelta = Number.isFinite(rawWallDelta) ? Math.max(0, rawWallDelta) : 0;
  return ctxDelta > 0 ? ctxDelta : wallDelta;
}

/**
 * Computes a clamped voice offset snapshot when pausing playback mid-utterance.
 */
export function computeVoicePauseSnapshotEffect(input: {
  readonly active: ActiveVoicePlayback;
  readonly nowCtxTime: number;
  readonly nowWallMs: number;
}): Effect.Effect<PausedVoiceSnapshot> {
  const elapsedSec = resolveElapsedSec(
    input.active.startedAtCtxTime,
    input.nowCtxTime,
    input.active.startedAtWallMs,
    input.nowWallMs
  );
  const durationSec = Math.max(
    0,
    Number.isFinite(input.active.durationSec) ? input.active.durationSec : 0
  );
  const startOffsetSec = Math.max(
    0,
    Number.isFinite(input.active.startOffsetSec) ? input.active.startOffsetSec : 0
  );
  const pausedOffsetSec = Math.max(0, Math.min(durationSec, startOffsetSec + elapsedSec));
  const remainingSec = Math.max(0, durationSec - pausedOffsetSec);

  return Effect.succeed({
    seq: input.active.seq,
    audioKey: input.active.audioKey,
    buffer: input.active.buffer,
    pausedOffsetSec,
    remainingSec,
    turnKey: input.active.turnKey,
    ignoreVoicePolicy: input.active.ignoreVoicePolicy,
    onComplete: input.active.onComplete,
  });
}

/**
 * Plans whether a paused voice snapshot should resume at its saved offset,
 * complete immediately, or be discarded as stale.
 */
export function planVoiceResumeEffect(input: {
  readonly snapshot: PausedVoiceSnapshot;
  readonly currentSeq: number;
  readonly isMuted: boolean;
  readonly isVoiceEffectivelyMuted: boolean;
}): Effect.Effect<VoiceResumeDecision, StalePlaybackSnapshotError> {
  if (input.snapshot.seq !== input.currentSeq) {
    return Effect.fail(
      new StalePlaybackSnapshotError({
        expectedSeq: input.currentSeq,
        actualSeq: input.snapshot.seq,
      })
    );
  }

  const isBlockedByPolicy = input.snapshot.ignoreVoicePolicy
    ? input.isMuted
    : input.isVoiceEffectivelyMuted;

  if (isBlockedByPolicy || !Number.isFinite(input.snapshot.remainingSec) || input.snapshot.remainingSec <= 0.05) {
    return Effect.succeed({ action: 'COMPLETE_IMMEDIATELY' as const });
  }

  const offsetSec = Math.max(
    0,
    Number.isFinite(input.snapshot.pausedOffsetSec) ? input.snapshot.pausedOffsetSec : 0
  );

  return Effect.succeed({
    action: 'RESUME_AT_OFFSET' as const,
    offsetSec,
    safetyMs: Math.max(2500, Math.ceil(input.snapshot.remainingSec * 1000) + 2500),
  });
}

/**
 * Computes a modulo-wrapped BGM offset snapshot when pausing looping background music.
 */
export function computeBgmPauseSnapshotEffect(input: {
  readonly active: ActiveBgmPlayback;
  readonly nowCtxTime: number;
  readonly nowWallMs: number;
}): Effect.Effect<PausedBgmSnapshot> {
  const elapsedSec = resolveElapsedSec(
    input.active.deckStartedAtCtxTime,
    input.nowCtxTime,
    input.active.deckStartedAtWallMs,
    input.nowWallMs
  );
  const trimDurationSec = Math.max(
    0,
    Number.isFinite(input.active.trimDurationSec) ? input.active.trimDurationSec : 0
  );
  const trimStartOffsetSec = Math.max(
    0,
    Number.isFinite(input.active.trimStartOffsetSec) ? input.active.trimStartOffsetSec : 0
  );
  const deckStartOffsetSec = Math.max(
    0,
    Number.isFinite(input.active.deckStartOffsetSec) ? input.active.deckStartOffsetSec : 0
  );

  const pausedOffsetSec =
    trimDurationSec <= 0
      ? 0
      : (Math.max(0, deckStartOffsetSec - trimStartOffsetSec) + elapsedSec) % trimDurationSec;

  return Effect.succeed({
    key: input.active.key,
    buffer: input.active.buffer,
    pausedOffsetSec,
    trimStartOffsetSec,
    trimDurationSec,
  });
}
