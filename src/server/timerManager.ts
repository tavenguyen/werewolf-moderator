import { Effect, Result } from 'effect';
import { computeDayDiscussionSeconds } from '../engine/gameEngine';
import { getMinNightTurnFloorSec } from '../engine/nightTurnPolicy';
import { planPauseEffect, planResumeEffect } from '../effects/pauseMachine';
import type { GamePhase } from '../engine/types';
import type { RoomState, TimerSnapshotPayload } from './types';

export const GRACE_PERIOD_MS = 1000; // 1 giây bù trễ mạng ngầm
export const DEFAULT_HUNTER_TIMEOUT_SEC = 15;
export const DEFAULT_MAYOR_TIMEOUT_SEC = 10;
export const DEFAULT_DAY_DISCUSS_SEC = 180;
export const DEFAULT_VOTE_LOCK_SEC = 60;
export const DEFAULT_MAYOR_ELECTION_SEC = 45;
export const DEFAULT_LUNAR_SEANCE_SEC = 20;
export const DEFAULT_LAST_ECHO_SEC = 10;
export const DEFAULT_LUNAR_STEP_SEC = 15;
export const DEFAULT_NIGHT_DISCONNECT_GRACE_SEC = 30;
export const FLASH_TRIAL_DISCUSS_SEC = 90;
export const FLASH_TRIAL_VOTE_LOCK_SEC = 15;

export const DEFAULT_NIGHT_INTRO_MS = 9_000;
export const DEFAULT_DUSK_VERDICT_MS = 5_000;
export const DEFAULT_HOST_FAILOVER_GRACE_MS = 30_000;

export interface TimerOptions {
  minNightDelaySec?: number;
  maxNightDelaySec?: number;
  nightIntroDurationMs?: number;
  duskVerdictDurationMs?: number;
  hostFailoverGraceMs?: number;
  nowFn?: () => number;
}

export class TimerManager {
  private minNightDelaySec: number;
  private maxNightDelaySec: number;
  private nightIntroDurationMs: number;
  private duskVerdictDurationMs: number;
  private hostFailoverGraceMs: number;
  private nowFn: () => number;
  private voteUnlockTimers = new Map<string, NodeJS.Timeout>();
  private nightDisconnectGraceTimers = new Map<string, NodeJS.Timeout>();
  private hostFailoverTimers = new Map<string, NodeJS.Timeout>();

  constructor(options: TimerOptions = {}) {
    this.minNightDelaySec = options.minNightDelaySec ?? 7;
    this.maxNightDelaySec = options.maxNightDelaySec ?? 14;
    this.nightIntroDurationMs = options.nightIntroDurationMs ?? DEFAULT_NIGHT_INTRO_MS;
    this.duskVerdictDurationMs = options.duskVerdictDurationMs ?? DEFAULT_DUSK_VERDICT_MS;
    this.hostFailoverGraceMs = options.hostFailoverGraceMs ?? DEFAULT_HOST_FAILOVER_GRACE_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public getNow(): number {
    return this.nowFn();
  }

  public getNightIntroDurationMs(): number {
    return this.nightIntroDurationMs;
  }

  public getDuskVerdictDurationMs(): number {
    return this.duskVerdictDurationMs;
  }

  public getNightDelayRangeSec(): { minSec: number; maxSec: number } {
    return { minSec: this.minNightDelaySec, maxSec: this.maxNightDelaySec };
  }

  /**
   * Kiểm tra xem thời điểm gửi gói tin có nằm trong khung hợp lệ
   * (tính cả 1 giây bù trễ mạng ngầm serverCutoffAt = deadlineAt + 1000ms) hay không.
   */
  public isWithinGracePeriod(room: RoomState, timestamp?: number): boolean {
    if (room.timers.isPaused) return false;
    if (!room.timers.serverCutoffAt) return true;
    const now = timestamp ?? this.getNow();
    return now <= room.timers.serverCutoffAt;
  }

  /**
   * Tạo snapshot timer để gửi tới client.
   * Client chỉ nhận deadlineAt và đếm ngược; serverCutoffAt không lộ ra UI.
   */
  public createTimerSnapshot(room: RoomState): TimerSnapshotPayload {
    const gameState = room.gameState;
    const isNightIntroActive =
      gameState?.phase === 'NIGHT' &&
      (room.nightIntroUntil != null || room.nightIntroRemainingMs != null);
    const currentTurn =
      gameState?.phase === 'NIGHT' && !isNightIntroActive && room.nightTurnPlan.length > 0
        ? room.nightTurnPlan[room.currentNightTurnIndex]
        : undefined;

    const hideNightTurnTimer = gameState?.phase === 'NIGHT' && !isNightIntroActive;

    return {
      deadlineAt: hideNightTurnTimer ? null : room.timers.deadlineAt,
      serverNow: this.getNow(),
      isPaused: room.timers.isPaused,
      phase: gameState?.phase ?? 'LOBBY',
      turnKey: currentTurn?.turnKey,
      discussionSecondsRemaining: gameState?.dayState?.discussionSecondsRemaining,
      voteLockRemainingSeconds: gameState?.dayState?.voteLockRemainingSeconds,
      voteLockDeadlineAt: room.timers.voteLockDeadlineAt ?? null,
      voteLocked: gameState?.dayState?.voteLocked,
      extensionsUsed: gameState?.dayState?.extensionsUsed,
      titleVi: currentTurn?.titleVi,
      titleEn: currentTurn?.titleEn,
    };
  }

  /**
   * Xóa toàn bộ timer đang chạy của phòng.
   */
  public clearRoomTimer(room: RoomState): void {
    if (room.timers.timerId) {
      clearTimeout(room.timers.timerId);
      room.timers.timerId = null;
    }
    const unlockTimer = this.voteUnlockTimers.get(room.roomCode);
    if (unlockTimer) {
      clearTimeout(unlockTimer);
      this.voteUnlockTimers.delete(room.roomCode);
    }
    this.clearNightDisconnectGraceTimer(room.roomCode);
    this.clearHostFailoverTimer(room.roomCode);
    room.timers.deadlineAt = null;
    room.timers.serverCutoffAt = null;
    room.timers.isPaused = false;
    room.timers.pausedAt = undefined;
    room.timers.remainingBeforePause = undefined;
    room.timers.voteLockDeadlineAt = undefined;
    room.timers.remainingVoteLockMs = undefined;
    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
  }

  /**
   * Chuyển phòng sang pha không có đồng hồ đếm ngược (chờ người chơi hoặc Host bỏ qua khi AFK).
   */
  public enterUntimedPhase(room: RoomState, phase: GamePhase): void {
    this.clearRoomTimer(room);
    room.timers.phase = phase;
    room.timers.deadlineAt = null;
    room.timers.serverCutoffAt = null;
    room.timers.isPaused = false;
  }

  /**
   * Bắt đầu bộ đếm intro trước khi gọi lượt đầu tiên của ban đêm.
   */
  public startNightIntroTimer(
    room: RoomState,
    onIntroComplete: () => void,
    customDurationMs?: number
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const durationMs = Math.max(0, customDurationMs ?? this.nightIntroDurationMs);
    const expectedGeneration = room.gameGeneration;
    const now = this.getNow();
    const introUntil = now + durationMs;

    room.timers.phase = 'NIGHT';
    room.nightIntroUntil = introUntil;
    room.nightIntroRemainingMs = null;
    room.timers.deadlineAt = introUntil;
    room.timers.serverCutoffAt = introUntil;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, introUntil - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      if (room.gameGeneration !== expectedGeneration) return;
      onIntroComplete();
    }, timeoutDelay);

    return { deadlineAt: introUntil, serverCutoffAt: introUntil };
  }

  /**
   * Bắt đầu timer cho một lượt Đêm với Fake Delay ngẫu nhiên (tối thiểu đủ cho lời gọi vai trên máy Host).
   */
  public startNightTurnTimer(
    room: RoomState,
    onCutoffExpire: () => void,
    customDurationSec?: number,
    turnKey?: string
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const effectiveMinSec = getMinNightTurnFloorSec(turnKey, this.minNightDelaySec);
    const effectiveMaxSec =
      this.minNightDelaySec >= 7
        ? Math.max(this.maxNightDelaySec, effectiveMinSec + 4)
        : Math.max(this.maxNightDelaySec, effectiveMinSec);

    const durationSec =
      customDurationSec ??
      Math.floor(
        Math.random() * (effectiveMaxSec - effectiveMinSec + 1)
      ) + effectiveMinSec;

    const expectedGeneration = room.gameGeneration;
    const expectedTurnIndex = room.currentNightTurnIndex;
    const now = this.getNow();
    const durationMs = durationSec * 1000;
    const deadlineAt = now + durationMs;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'NIGHT';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    // Timeout server ngắt đúng tại serverCutoffAt (bù +1s trễ mạng)
    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      if (
        room.gameGeneration !== expectedGeneration ||
        room.currentNightTurnIndex !== expectedTurnIndex
      ) {
        return;
      }
      onCutoffExpire();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  /**
   * Bắt đầu timer Ban ngày (Thảo luận 180s, khóa vote 60s đầu tiên).
   */
  public startDayDiscussTimer(
    room: RoomState,
    onCutoffExpire: () => void,
    onVoteUnlock?: () => void,
    customDiscussSec: number = DEFAULT_DAY_DISCUSS_SEC,
    customLockSec: number = DEFAULT_VOTE_LOCK_SEC
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const flashTrialActive = room.gameState?.lunarState?.flashTrialActiveToday === true;
    const aliveCount = room.gameState
      ? room.gameState.players.filter((p) => p.isAlive).length
      : room.players.size;
    const effectiveDiscussSec = computeDayDiscussionSeconds(
      customDiscussSec,
      aliveCount,
      room.settings.autoScaleDayDiscussion !== false,
      flashTrialActive
    );
    const effectiveLockSec = flashTrialActive ? FLASH_TRIAL_VOTE_LOCK_SEC : customLockSec;

    const now = this.getNow();
    const deadlineAt = now + effectiveDiscussSec * 1000;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'DAY_DISCUSS';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    // Timeout chuyển pha khi hết giờ thảo luận
    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      onCutoffExpire();
    }, timeoutDelay);

    // Đồng bộ ngay cấu hình thời lượng vào dayState để client không chớp 180s / 60s mặc định
    if (room.gameState?.dayState) {
      room.gameState.dayState.discussionSecondsRemaining = effectiveDiscussSec;
      room.gameState.dayState.voteLockRemainingSeconds = Math.max(0, effectiveLockSec);
      room.gameState.dayState.voteLocked = effectiveLockSec > 0;
    }

    // Timeout độc lập để mở khóa biểu quyết
    if (effectiveLockSec <= 0) {
      room.timers.voteLockDeadlineAt = undefined;
      room.timers.remainingVoteLockMs = undefined;
    } else {
      const lockDelayMs = effectiveLockSec * 1000;
      room.timers.voteLockDeadlineAt = now + lockDelayMs;
      room.timers.remainingVoteLockMs = undefined;

      const expectedGeneration = room.gameGeneration;
      const unlockTimer = setTimeout(() => {
        this.voteUnlockTimers.delete(room.roomCode);
        if (room.gameGeneration !== expectedGeneration || room.gameState?.phase !== 'DAY_DISCUSS') {
          return;
        }
        room.timers.voteLockDeadlineAt = undefined;
        room.timers.remainingVoteLockMs = undefined;
        if (room.gameState.dayState) {
          room.gameState.dayState.voteLocked = false;
          room.gameState.dayState.voteLockRemainingSeconds = 0;
        }
        if (onVoteUnlock) {
          onVoteUnlock();
        }
      }, lockDelayMs);

      this.voteUnlockTimers.set(room.roomCode, unlockTimer);
    }

    return { deadlineAt, serverCutoffAt };
  }

  /**
   * Bắt đầu timer Bầu cử Trưởng làng Ngày 1 (mặc định 45s).
   */
  public startMayorElectionTimer(
    room: RoomState,
    onCutoffExpire: () => void,
    durationSec: number = DEFAULT_MAYOR_ELECTION_SEC
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const now = this.getNow();
    const deadlineAt = now + durationSec * 1000;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'DAY_MAYOR_ELECTION';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      onCutoffExpire();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  /**
   * Bắt đầu timer Phát súng Thợ săn (15s).
   */
  public startHunterShotTimer(
    room: RoomState,
    onCutoffExpire: () => void,
    durationSec: number = DEFAULT_HUNTER_TIMEOUT_SEC
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const now = this.getNow();
    const deadlineAt = now + durationSec * 1000;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'HUNTER_SHOT';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      onCutoffExpire();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  /**
   * Bắt đầu timer Truyền danh hiệu Trưởng làng (10s).
   */
  public startMayorSuccessionTimer(
    room: RoomState,
    onCutoffExpire: () => void,
    durationSec: number = DEFAULT_MAYOR_TIMEOUT_SEC
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const now = this.getNow();
    const deadlineAt = now + durationSec * 1000;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'MAYOR_SUCCESSION';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      onCutoffExpire();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  /**
   * Bắt đầu timer Cầu Hồn (20s mặc định), có guard gameGeneration để tránh timer mồ côi.
   */
  public startLunarSeanceTimer(
    room: RoomState,
    onTimeout: () => void,
    durationSeconds: number = DEFAULT_LUNAR_SEANCE_SEC
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const expectedGeneration = room.gameGeneration;
    const now = this.getNow();
    const deadlineAt = now + durationSeconds * 1000;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'LUNAR_SEANCE';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      if (room.gameGeneration !== expectedGeneration) return;
      onTimeout();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  /**
   * Bắt đầu timer Dư Âm Cuối Cùng (10s mặc định), có guard gameGeneration để tránh timer mồ côi.
   */
  public startLastEchoTimer(
    room: RoomState,
    onTimeout: () => void,
    durationSeconds: number = DEFAULT_LAST_ECHO_SEC
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const expectedGeneration = room.gameGeneration;
    const now = this.getNow();
    const deadlineAt = now + durationSeconds * 1000;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'LAST_ECHO_MARK';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      if (room.gameGeneration !== expectedGeneration) return;
      onTimeout();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  public startDuskVerdictTimer(
    room: RoomState,
    onTimeout: () => void,
    durationMs: number = this.duskVerdictDurationMs
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const expectedGeneration = room.gameGeneration;
    const now = this.getNow();
    const deadlineAt = now + durationMs;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = 'DAY_DISCUSS';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      if (room.gameGeneration !== expectedGeneration) return;
      onTimeout();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  /**
   * Bắt đầu timer 15s cho các bước phụ Trăng tròn trong pha DAY_VOTE (Oan hồn chỉ mặt / Bóng ma điểm mặt).
   */
  public startLunarStepTimer(
    room: RoomState,
    onTimeout: () => void,
    durationSeconds: number = DEFAULT_LUNAR_STEP_SEC
  ): { deadlineAt: number; serverCutoffAt: number } {
    this.clearRoomTimer(room);

    const expectedGeneration = room.gameGeneration;
    const now = this.getNow();
    const deadlineAt = now + durationSeconds * 1000;
    const serverCutoffAt = deadlineAt + GRACE_PERIOD_MS;

    room.timers.phase = room.gameState?.phase ?? 'DAY_VOTE';
    room.timers.deadlineAt = deadlineAt;
    room.timers.serverCutoffAt = serverCutoffAt;
    room.timers.isPaused = false;

    const timeoutDelay = Math.max(0, serverCutoffAt - now);
    room.timers.timerId = setTimeout(() => {
      room.timers.timerId = null;
      if (room.gameGeneration !== expectedGeneration) return;
      onTimeout();
    }, timeoutDelay);

    return { deadlineAt, serverCutoffAt };
  }

  public clearNightDisconnectGraceTimer(roomCode: string): void {
    const graceTimer = this.nightDisconnectGraceTimers.get(roomCode);
    if (graceTimer) {
      clearTimeout(graceTimer);
      this.nightDisconnectGraceTimers.delete(roomCode);
    }
  }

  public hasNightDisconnectGraceTimer(roomCode: string): boolean {
    return this.nightDisconnectGraceTimers.has(roomCode);
  }

  public startNightDisconnectGraceTimer(
    room: RoomState,
    onTimeout: () => void,
    graceSeconds: number = DEFAULT_NIGHT_DISCONNECT_GRACE_SEC
  ): void {
    if (this.nightDisconnectGraceTimers.has(room.roomCode)) return;
    const expectedGeneration = room.gameGeneration;
    const expectedTurnIndex = room.currentNightTurnIndex;
    const timer = setTimeout(() => {
      this.nightDisconnectGraceTimers.delete(room.roomCode);
      if (room.gameGeneration !== expectedGeneration) return;
      if (room.currentNightTurnIndex !== expectedTurnIndex) return;
      onTimeout();
    }, Math.max(0, graceSeconds * 1000));
    if (timer.unref) {
      timer.unref();
    }
    this.nightDisconnectGraceTimers.set(room.roomCode, timer);
  }

  /**
   * Tạm dừng timer (Pause):
   * Lưu lại phần thời gian còn lại (remainingBeforePause).
   */
  public pauseTimer(room: RoomState): boolean {
    const now = this.getNow();
    const effectivePhase =
      room.gameState?.phase ?? (room.timers.deadlineAt !== null ? room.timers.phase : undefined);
    const hasActiveGame = Boolean(
      room.gameState ||
        (room.timers.deadlineAt !== null &&
          room.timers.phase !== 'LOBBY' &&
          room.timers.phase !== 'GAME_OVER')
    );
    const planResult = Effect.runSync(
      Effect.result(
        planPauseEffect({
          isHost: true,
          hasActiveGame,
          phase: effectivePhase,
          isPaused: room.timers.isPaused,
          now,
          deadlineAt: room.timers.deadlineAt,
          voteLockDeadlineAt: room.gameState?.dayState?.voteLocked
            ? room.timers.voteLockDeadlineAt
            : undefined,
          nightIntroUntil: room.nightIntroUntil ?? null,
        })
      )
    );

    if (Result.isFailure(planResult)) {
      return false;
    }

    const plan = planResult.success;
    room.timers.isPaused = true;
    room.timers.pausedAt = plan.pausedAt;
    room.timers.remainingBeforePause = plan.remainingBeforePause;
    room.nightIntroRemainingMs = plan.remainingNightIntroMs ?? null;
    if (room.nightIntroUntil != null) {
      room.nightIntroUntil = null;
    }

    if (room.timers.timerId) {
      clearTimeout(room.timers.timerId);
      room.timers.timerId = null;
    }

    if (room.gameState?.dayState?.voteLocked && plan.remainingVoteLockMs !== undefined) {
      room.timers.remainingVoteLockMs = plan.remainingVoteLockMs;
      room.gameState.dayState.voteLockRemainingSeconds = Math.ceil(plan.remainingVoteLockMs / 1000);
    }

    const unlockTimer = this.voteUnlockTimers.get(room.roomCode);
    if (unlockTimer) {
      clearTimeout(unlockTimer);
      this.voteUnlockTimers.delete(room.roomCode);
    }
    this.clearNightDisconnectGraceTimer(room.roomCode);

    if (room.gameState?.dayState) {
      room.gameState.dayState.isPaused = true;
    }

    return true;
  }

  /**
   * Tiếp tục timer (Resume):
   * Khôi phục deadlineAt + serverCutoffAt (nếu pha có timer) và hỗ trợ cả pha không có deadline.
   */
  public resumeTimer(
    room: RoomState,
    onCutoffExpire: () => void,
    onVoteUnlock?: () => void
  ): boolean {
    const now = this.getNow();
    const effectivePhase =
      room.gameState?.phase ?? (room.timers.deadlineAt !== null ? room.timers.phase : undefined);
    const hasActiveGame = Boolean(
      room.gameState ||
        (room.timers.deadlineAt !== null &&
          room.timers.phase !== 'LOBBY' &&
          room.timers.phase !== 'GAME_OVER')
    );
    const hadNightIntro = room.nightIntroRemainingMs != null;
    const planResult = Effect.runSync(
      Effect.result(
        planResumeEffect({
          isHost: true,
          hasActiveGame,
          phase: effectivePhase,
          isPaused: room.timers.isPaused,
          now,
          gracePeriodMs: GRACE_PERIOD_MS,
          remainingBeforePause: room.timers.remainingBeforePause,
          remainingVoteLockMs: room.gameState?.dayState?.voteLocked
            ? room.timers.remainingVoteLockMs
            : undefined,
          remainingNightIntroMs: room.nightIntroRemainingMs ?? null,
        })
      )
    );

    if (Result.isFailure(planResult)) {
      return false;
    }

    const plan = planResult.success;
    room.timers.isPaused = false;
    room.timers.pausedAt = undefined;
    room.timers.remainingBeforePause = undefined;
    room.timers.deadlineAt = plan.deadlineAt;
    room.timers.serverCutoffAt = plan.serverCutoffAt;

    if (plan.nightIntroUntil != null) {
      room.nightIntroUntil = plan.nightIntroUntil;
      room.nightIntroRemainingMs = null;
      room.timers.deadlineAt = plan.nightIntroUntil;
      room.timers.serverCutoffAt = plan.nightIntroUntil;
      const introDelay = Math.max(0, plan.nightIntroUntil - now);
      room.timers.timerId = setTimeout(() => {
        room.timers.timerId = null;
        onCutoffExpire();
      }, introDelay);
    } else if (hadNightIntro) {
      room.nightIntroUntil = now;
      room.nightIntroRemainingMs = null;
      room.timers.deadlineAt = now;
      room.timers.serverCutoffAt = now;
      room.timers.timerId = setTimeout(() => {
        room.timers.timerId = null;
        onCutoffExpire();
      }, 0);
    } else {
      room.nightIntroUntil = null;
      room.nightIntroRemainingMs = null;
      if (plan.serverCutoffAt !== null) {
        const timeoutDelay = Math.max(0, plan.serverCutoffAt - now);
        room.timers.timerId = setTimeout(() => {
          room.timers.timerId = null;
          onCutoffExpire();
        }, timeoutDelay);
      }
    }

    // Khôi phục lại timer mở khóa vote nếu chưa mở khóa
    if (room.gameState?.dayState?.voteLocked && plan.voteLockDeadlineAt !== undefined) {
      const lockDelay = Math.max(0, plan.voteLockDeadlineAt - now);
      room.timers.voteLockDeadlineAt = plan.voteLockDeadlineAt;
      room.timers.remainingVoteLockMs = undefined;

      const expectedGeneration = room.gameGeneration;
      const unlockTimer = setTimeout(() => {
        this.voteUnlockTimers.delete(room.roomCode);
        if (room.gameGeneration !== expectedGeneration || room.gameState?.phase !== 'DAY_DISCUSS') {
          return;
        }
        room.timers.voteLockDeadlineAt = undefined;
        room.timers.remainingVoteLockMs = undefined;
        if (room.gameState.dayState) {
          room.gameState.dayState.voteLocked = false;
          room.gameState.dayState.voteLockRemainingSeconds = 0;
        }
        if (onVoteUnlock) {
          onVoteUnlock();
        }
      }, lockDelay);

      this.voteUnlockTimers.set(room.roomCode, unlockTimer);
    }

    if (room.gameState?.dayState) {
      room.gameState.dayState.isPaused = false;
    }

    return true;
  }

  /**
   * Hủy timer mở khóa biểu quyết theo mã phòng (dùng khi xóa phòng / destroy).
   */
  public clearVoteUnlockTimer(roomCode: string): void {
    const unlockTimer = this.voteUnlockTimers.get(roomCode);
    if (unlockTimer) {
      clearTimeout(unlockTimer);
      this.voteUnlockTimers.delete(roomCode);
    }
  }

  public startHostFailoverTimer(
    roomCode: string,
    onExpire: () => void,
    customMs?: number
  ): void {
    this.clearHostFailoverTimer(roomCode);
    const delayMs = Math.max(0, customMs ?? this.hostFailoverGraceMs);
    const timer = setTimeout(() => {
      this.hostFailoverTimers.delete(roomCode);
      onExpire();
    }, delayMs);
    if (timer.unref) {
      timer.unref();
    }
    this.hostFailoverTimers.set(roomCode, timer);
  }

  public clearHostFailoverTimer(roomCode: string): void {
    const timer = this.hostFailoverTimers.get(roomCode);
    if (timer) {
      clearTimeout(timer);
      this.hostFailoverTimers.delete(roomCode);
    }
  }

  public destroy(): void {
    for (const timer of this.voteUnlockTimers.values()) {
      clearTimeout(timer);
    }
    this.voteUnlockTimers.clear();
    for (const timer of this.nightDisconnectGraceTimers.values()) {
      clearTimeout(timer);
    }
    this.nightDisconnectGraceTimers.clear();
    for (const timer of this.hostFailoverTimers.values()) {
      clearTimeout(timer);
    }
    this.hostFailoverTimers.clear();
  }

  /**
   * Gia hạn thời gian thảo luận (+30s): Tối đa 2 lần.
   * Chú ý: voteLockRemainingSeconds không bị kéo dài khi gia hạn.
   */
  public extendDayTimer(
    room: RoomState,
    onCutoffExpire: () => void,
    extraSeconds: number = 30
  ): boolean {
    const gameState = room.gameState;
    if (
      !gameState?.dayState ||
      gameState.phase !== 'DAY_DISCUSS' ||
      gameState.dayState.extensionsUsed >= 2
    ) {
      return false;
    }

    if (!room.timers.deadlineAt || !room.timers.serverCutoffAt) {
      return false;
    }

    gameState.dayState.extensionsUsed += 1;
    gameState.dayState.discussionSecondsRemaining += extraSeconds;
    gameState.historyLogs.push(
      `Host đã gia hạn thêm +${extraSeconds}s thảo luận (${gameState.dayState.extensionsUsed}/2 lần)!`
    );

    const extraMs = extraSeconds * 1000;
    room.timers.deadlineAt += extraMs;
    room.timers.serverCutoffAt += extraMs;

    // Nếu đang Pause, cộng thêm thời gian vào remainingBeforePause
    if (room.timers.isPaused && room.timers.remainingBeforePause !== undefined) {
      room.timers.remainingBeforePause += extraMs;
    }

    // Reset lại timeout server với mốc mới nếu không bị pause
    if (room.timers.timerId && !room.timers.isPaused) {
      clearTimeout(room.timers.timerId);
      const now = this.getNow();
      const timeoutDelay = Math.max(0, room.timers.serverCutoffAt - now);
      room.timers.timerId = setTimeout(() => {
        room.timers.timerId = null;
        onCutoffExpire();
      }, timeoutDelay);
    }

    return true;
  }

  /**
   * Mở khóa hòm phiếu ngay lập tức (bỏ qua thời gian khóa thảo luận ban đầu).
   */
  public unlockVoteEarly(room: RoomState): boolean {
    const gameState = room.gameState;
    if (!gameState || gameState.phase !== 'DAY_DISCUSS' || !gameState.dayState?.voteLocked) {
      return false;
    }

    const unlockTimer = this.voteUnlockTimers.get(room.roomCode);
    if (unlockTimer) {
      clearTimeout(unlockTimer);
      this.voteUnlockTimers.delete(room.roomCode);
    }
    this.clearNightDisconnectGraceTimer(room.roomCode);

    room.timers.voteLockDeadlineAt = undefined;
    room.timers.remainingVoteLockMs = undefined;
    gameState.dayState.voteLocked = false;
    gameState.dayState.voteLockRemainingSeconds = 0;
    return true;
  }
}
