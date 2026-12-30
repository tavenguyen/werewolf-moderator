import { Effect, Result } from 'effect';
import {
  assertGameNotPausedEffect,
  planPauseEffect,
  planResumeEffect,
} from '../effects/pauseMachine';
import * as gameEngine from '../engine/gameEngine';
import {
  computeDayDiscussionSeconds,
  createInitialGameState,
  executeDayVote,
  executeEmergencyEliminate,
  executeHunterShot,
  executeMayorSuccession,
  executeNightPhase,
  executePriestHolyWater,
  DEFAULT_ROOM_SETTINGS,
} from '../engine/gameEngine';
import { appendMatchEvent, recordWinOutcomeEvent, snapshotPlayer } from '../engine/matchLog';
import { ROLES_BY_ID } from '../engine/roles';
import { generateNightTurnPlan } from '../engine/turnPlan';
import { getSmartPreset } from '../engine/presets';
import { assignRolesWithAntiRepeat, recordAssignedRoles } from '../engine/roleAssignment';
import { applyAndValidateNightAction } from '../engine/nightActionValidator';
import { applyNightTurnTimeoutFallback } from '../engine/nightTurnTimeoutFallback';
import {
  applyLastEchoChoice,
  applySeanceAnswer,
  applySeancePickQuestion,
  drawLunarEventIfNeeded,
  pickRetributionTarget,
  resolveLastEchoTimeout,
  resolveRetributionTimeout,
  resolveSeanceTimeout,
  submitNightmarePoint,
  submitRetributionGuarantee,
} from '../engine/lunarEvents';
import {
  buildVoteMetadata,
  getEffectiveVoterWeight,
  tallyDayVotes,
  tallyMayorElection,
  tallyRunoffVotes,
} from '../engine/voting';
import {
  createHostBoardView,
  createPlayerPrivateView,
  createPostGameView,
  createPublicRoomView,
} from '../server/projections';
import type {
  CreateRoomOptions,
  GameSessionAdapter,
  GameSessionState,
  HostMode,
  NightActionInput,
} from './types';
import type {
  GamePhase,
  LunarEventCategory,
  PlayerId,
  RoomSettings,
  SeanceQuestionId,
  WinOutcome,
} from '../engine/types';
import type {
  PublicRoomSummary,
  RoomPlayer,
  RoomReactionEventPayload,
  RoomReactionKind,
  RoomState,
  VoteRevealCard,
} from '../server/types';
import { audioController } from '../audio/audioController';
import {
  getMemeSoundById,
  isSingleValidEmoji,
  isValidReactionEffect,
  type ReactionEffectStyle,
} from '../audio/memeSoundboard';
import { getCustomEmojiById } from '../audio/customEmojiManifest';

const LOCAL_STORAGE_KEY = 'werewolf_local_game_session';

const LUNAR_CATEGORY_LABELS_VI: Record<LunarEventCategory, string> = {
  FULL_MOON: 'Trăng Tròn',
  CRESCENT: 'Trăng Khuyết',
  NEW_MOON: 'Trăng Non',
  SPIRITISM: 'Chiêu Hồn',
};

const OFFLINE_SESSION_TTL_MS = 60 * 60 * 1000; // 1 giờ cho ván đang chơi dở
const OFFLINE_LOBBY_TTL_MS = 5 * 60 * 1000; // 5 phút cho sảnh chờ chưa bắt đầu
const AUTO_RESUME_IMMEDIATE_MS = 15 * 60 * 1000; // >15 phút sẽ hỏi trên Trang chủ thay vì tự kéo vào phòng

export interface RecoverableSessionSummary {
  roomCode: string;
  phase: GamePhase;
  savedAt: number;
  isStale: boolean;
}

export class LocalEngineAdapter implements GameSessionAdapter {
  private roomState: RoomState;
  private state: GameSessionState;
  private listeners: Set<(state: GameSessionState) => void> = new Set();
  private reactionCallback: ((evt: RoomReactionEventPayload) => void) | null = null;
  private activeLocalPlayerId?: PlayerId;
  private nextPlayerIdSeq: number = 1;
  private dayTimerInterval: number | null = null;
  private seanceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEchoTimer: ReturnType<typeof setTimeout> | null = null;
  private nightIntroTimer: ReturnType<typeof setTimeout> | null = null;
  private nightTurnTimer: ReturnType<typeof setTimeout> | null = null;
  private nightIntroUntil: number | null = null;
  private nightIntroRemainingMs: number | null = null;
  private nightIntroSeq = 0;
  private nightIntroAudioDone = false;
  private pendingDayVerdict: {
    headline: string;
    detail: string;
    isPendingNextNight: boolean;
    reveals?: VoteRevealCard[];
  } | null = null;
  private dayVoteRevealCards: VoteRevealCard[] = [];

  constructor() {
    this.roomState = this.createEmptyRoomState('7290', false);
    this.state = {
      roomCode: '7290',
      deviceMode: 'SINGLE_DEVICE',
      hostMode: 'CENTER_BOARD',
      isHost: true,
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      serverClockOffsetMs: 0,
      onlineCount: null,
      isConnected: true,
      isConnecting: false,
      error: null,
      roomClosedNotice: null,
    };
    this.emitState(false);
  }

  private createEmptyRoomState(
    roomCode: string,
    isPlayer = false,
    hostUsername?: string
  ): RoomState {
    const playersMap = new Map<PlayerId, RoomPlayer>();
    let hostPlayerId: PlayerId | undefined = undefined;

    if (isPlayer) {
      const name = hostUsername?.trim() || 'Host';
      hostPlayerId = 'player_1';
      this.nextPlayerIdSeq = 2;
      playersMap.set(hostPlayerId, {
        id: hostPlayerId,
        name,
        normalizedName: name.toLowerCase(),
        playerToken: 'local_token_1',
        socketId: null,
        seatIndex: 1,
        isAlive: true,
        isConnected: true,
      });
    } else {
      this.nextPlayerIdSeq = 1;
    }

    return {
      roomCode,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      gameGeneration: 1,
      host: {
        hostToken: 'local_host_token',
        socketId: null,
        isPlayer,
        playerId: hostPlayerId,
      },
      players: playersMap,
      settings: { ...DEFAULT_ROOM_SETTINGS },
      gameState: null,
      currentNightTurnIndex: 0,
      nightTurnPlan: [],
      nightActionsAccumulator: {},
      nightActionAcks: new Set(),
      roleRevealAcks: new Set(),
      nightIntroUntil: null,
      nightIntroRemainingMs: null,
      currentNightTurnStartedAt: null,
      forcedEndReason: null,
      reactionsDisabled: false,
      timers: {
        timerId: null,
        deadlineAt: null,
        serverCutoffAt: null,
        isPaused: false,
        phase: 'LOBBY',
      },
      publicHistoryLogs: [],
      roleHistoryByPlayerId: new Map(),
    };
  }

  public getState(): GameSessionState {
    return this.state;
  }

  public subscribe(listener: (state: GameSessionState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private isGamePaused(action: string): boolean {
    return Result.isFailure(
      Effect.runSync(
        Effect.result(assertGameNotPausedEffect(this.roomState.timers.isPaused, action))
      )
    );
  }

  private emitState(shouldPersist = true): void {
    this.roomState.nightIntroUntil = this.nightIntroUntil;
    this.roomState.nightIntroRemainingMs = this.nightIntroRemainingMs;
    const publicView = createPublicRoomView(this.roomState);
    publicView.dayVerdict = this.pendingDayVerdict;
    publicView.nightIntroUntil = this.nightIntroUntil;
    publicView.nightIntroPausedRemainingMs = this.roomState.timers.isPaused
      ? this.nightIntroRemainingMs
      : null;
    if (this.dayVoteRevealCards.length > 0) {
      const merged = [...(publicView.voteRevealCards ?? [])];
      for (const card of this.dayVoteRevealCards) {
        const exists = merged.some(
          (c) =>
            c.playerId === card.playerId &&
            c.roleId === card.roleId &&
            c.roundNumber === card.roundNumber
        );
        if (!exists) {
          merged.push(card);
        }
      }
      publicView.voteRevealCards = merged;
    }
    const hostView = createHostBoardView(this.roomState);
    let postGameView = createPostGameView(this.roomState);
    if (postGameView && !postGameView.winOutcome) {
      postGameView = {
        ...postGameView,
        winOutcome: {
          winner: 'DRAW',
          reason: 'Quản trò đã kết thúc ván chơi.',
          winningPlayerIds: [],
        },
      };
    }

    let privateView = null;
    const playerId = this.activeLocalPlayerId ?? Array.from(this.roomState.players.keys())[0];
    if (this.roomState.gameState && playerId) {
      privateView = createPlayerPrivateView(this.roomState, playerId);
    }

    this.state = {
      ...this.state,
      roomCode: this.roomState.roomCode,
      publicView,
      hostView,
      privateView,
      postGameView,
      playerId,
      error: null,
    };

    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // ignore
      }
    }

    if (shouldPersist) {
      this.persistState();
    }
  }

  private persistState(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const currentPhase: GamePhase = this.roomState.gameState?.phase ?? 'LOBBY';
      // Ván đã kết thúc (GAME_OVER) không tự động khôi phục khi mở lại trình duyệt
      if (currentPhase === 'GAME_OVER') {
        localStorage.removeItem(LOCAL_STORAGE_KEY);
        return;
      }
      const now = Date.now();
      const ttlMs = currentPhase === 'LOBBY' ? OFFLINE_LOBBY_TTL_MS : OFFLINE_SESSION_TTL_MS;
      const serializable = {
        roomCode: this.roomState.roomCode,
        gameGeneration: this.roomState.gameGeneration,
        hostMode: this.state.hostMode,
        host: {
          isPlayer: this.roomState.host.isPlayer,
          playerId: this.roomState.host.playerId,
        },
        activePlayerId: this.activeLocalPlayerId,
        nextPlayerIdSeq: this.nextPlayerIdSeq,
        settings: this.roomState.settings,
        gameState: this.roomState.gameState,
        players: Array.from(this.roomState.players.values()),
        currentNightTurnIndex: this.roomState.currentNightTurnIndex,
        nightTurnPlan: this.roomState.nightTurnPlan,
        nightActionsAccumulator: this.roomState.nightActionsAccumulator,
        nightActionAcks: Array.from(this.roomState.nightActionAcks),
        timers: {
          deadlineAt: this.roomState.timers.deadlineAt,
          serverCutoffAt: this.roomState.timers.serverCutoffAt,
          isPaused: this.roomState.timers.isPaused,
          phase: this.roomState.timers.phase,
          turnKey: this.roomState.timers.turnKey,
          remainingBeforePause: this.roomState.timers.remainingBeforePause,
          pausedAt: this.roomState.timers.pausedAt,
          voteLockDeadlineAt: this.roomState.timers.voteLockDeadlineAt,
          remainingVoteLockMs: this.roomState.timers.remainingVoteLockMs,
        },
        nightIntroRemainingMs: this.nightIntroRemainingMs,
        seerInvestigationResult: this.roomState.seerInvestigationResult,
        sorcererInvestigationResult: this.roomState.sorcererInvestigationResult,
        auraInvestigationResult: this.roomState.auraInvestigationResult,
        foxInvestigationResult: this.roomState.foxInvestigationResult,
        piInvestigationResult: this.roomState.piInvestigationResult,
        mediumInvestigationResult: this.roomState.mediumInvestigationResult,
        lastVoteTally: this.roomState.lastVoteTally,
        publicHistoryLogs: this.roomState.publicHistoryLogs,
        pendingDayVerdict: this.pendingDayVerdict,
        dayVoteRevealCards: this.dayVoteRevealCards,
        savedAt: now,
        expiresAt: now + ttlMs,
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore
    }
  }

  public getRecoverableSessionSummary(): RecoverableSessionSummary | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || !data.roomCode || !data.players) return null;
      const phase: GamePhase = data.gameState?.phase ?? 'LOBBY';
      if (phase === 'GAME_OVER' || (data.expiresAt && Date.now() > data.expiresAt)) {
        localStorage.removeItem(LOCAL_STORAGE_KEY);
        return null;
      }
      const savedAt = typeof data.savedAt === 'number' ? data.savedAt : Date.now();
      return {
        roomCode: String(data.roomCode),
        phase,
        savedAt,
        isStale: Date.now() - savedAt > AUTO_RESUME_IMMEDIATE_MS,
      };
    } catch {
      return null;
    }
  }

  public hasRecoverableSession(): boolean {
    return this.getRecoverableSessionSummary() !== null;
  }

  public async resumeSession(): Promise<boolean> {
    if (typeof localStorage === 'undefined') return false;
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return false;

      const data = JSON.parse(raw);
      if (!data || !data.roomCode || !data.players) return false;

      // Tự dọn nếu phiên offline đã quá hạn 3 giờ
      if (data.expiresAt && Date.now() > data.expiresAt) {
        localStorage.removeItem(LOCAL_STORAGE_KEY);
        return false;
      }

      this.nightIntroSeq += 1;
      this.clearNightIntroTimer();
      this.clearDayTimer();
      this.nightIntroUntil = null;
      this.nightIntroRemainingMs =
        typeof data.nightIntroRemainingMs === 'number' &&
        Number.isFinite(data.nightIntroRemainingMs) &&
        data.nightIntroRemainingMs > 0
          ? data.nightIntroRemainingMs
          : null;
      this.nightIntroAudioDone = this.nightIntroRemainingMs !== null;
      this.pendingDayVerdict = data.pendingDayVerdict ?? null;
      this.dayVoteRevealCards = Array.isArray(data.dayVoteRevealCards)
        ? data.dayVoteRevealCards
        : [];

      this.roomState.roomCode = data.roomCode;
      this.roomState.gameGeneration = data.gameGeneration || 1;
      this.roomState.settings = data.settings || { ...DEFAULT_ROOM_SETTINGS };
      this.roomState.gameState = data.gameState ?? null;
      this.roomState.currentNightTurnIndex = data.currentNightTurnIndex || 0;
      this.roomState.nightTurnPlan = data.nightTurnPlan || [];
      this.roomState.nightActionsAccumulator = data.nightActionsAccumulator || {};
      this.roomState.nightActionAcks = new Set(
        Array.isArray(data.nightActionAcks) ? data.nightActionAcks : []
      );
      this.roomState.seerInvestigationResult = data.seerInvestigationResult;
      this.roomState.sorcererInvestigationResult = data.sorcererInvestigationResult;
      this.roomState.auraInvestigationResult = data.auraInvestigationResult;
      this.roomState.foxInvestigationResult = data.foxInvestigationResult;
      this.roomState.piInvestigationResult = data.piInvestigationResult;
      this.roomState.mediumInvestigationResult = data.mediumInvestigationResult;
      this.roomState.lastVoteTally = data.lastVoteTally;
      this.roomState.publicHistoryLogs = data.publicHistoryLogs || [];

      if (data.host) {
        this.roomState.host.isPlayer = Boolean(data.host.isPlayer);
        this.roomState.host.playerId = data.host.playerId ?? undefined;
      } else {
        const isPlayerHost = data.hostMode === 'PLAYER_HOST';
        this.roomState.host.isPlayer = isPlayerHost;
        this.roomState.host.playerId = isPlayerHost ? (data.players[0]?.id ?? undefined) : undefined;
      }

      if (data.timers) {
        this.roomState.timers = {
          timerId: null,
          deadlineAt: data.timers.deadlineAt ?? null,
          serverCutoffAt: data.timers.serverCutoffAt ?? null,
          isPaused: Boolean(data.timers.isPaused),
          phase: data.timers.phase ?? this.roomState.gameState?.phase ?? 'LOBBY',
          turnKey: data.timers.turnKey,
          pausedAt: data.timers.pausedAt,
          remainingBeforePause: data.timers.remainingBeforePause,
          voteLockDeadlineAt: data.timers.voteLockDeadlineAt,
          remainingVoteLockMs: data.timers.remainingVoteLockMs,
        };
      }

      this.roomState.players.clear();
      let maxSeq = 0;
      for (const p of data.players) {
        this.roomState.players.set(p.id, p);
        const match = /^player_(\d+)$/.exec(p.id);
        if (match) {
          maxSeq = Math.max(maxSeq, Number(match[1]));
        }
      }

      this.nextPlayerIdSeq =
        typeof data.nextPlayerIdSeq === 'number' && data.nextPlayerIdSeq >= 1
          ? data.nextPlayerIdSeq
          : Math.max(maxSeq + 1, this.roomState.players.size + 1);

      this.activeLocalPlayerId = data.activePlayerId;
      this.state.hostMode = data.hostMode || 'CENTER_BOARD';

      const restoredPhase = this.roomState.gameState?.phase;
      if (
        (restoredPhase === 'DAY_DISCUSS' ||
          restoredPhase === 'DAY_MAYOR_ELECTION' ||
          restoredPhase === 'DAY_RUNOFF') &&
        !this.roomState.timers.isPaused &&
        !this.pendingDayVerdict?.isPendingNextNight
      ) {
        this.startLocalDayTimer(true);
      } else if (restoredPhase === 'NIGHT' && !this.roomState.timers.isPaused) {
        if (this.nightIntroRemainingMs !== null && this.nightIntroRemainingMs > 0) {
          const remainingIntro = this.nightIntroRemainingMs;
          this.nightIntroRemainingMs = null;
          const seq = this.nightIntroSeq;
          this.nightIntroUntil = Date.now() + remainingIntro;
          this.nightIntroTimer = setTimeout(
            () => this.finishNightIntroAndAnnounceFirstTurn(seq),
            remainingIntro
          );
        } else if (this.roomState.timers.deadlineAt !== null) {
          this.startLocalNightTurnTimer(Math.max(250, this.roomState.timers.deadlineAt - Date.now()));
        }
      } else if (restoredPhase === 'LUNAR_SEANCE' && !this.roomState.timers.isPaused) {
        this.roomState.timers.deadlineAt = null;
      } else if (restoredPhase === 'LAST_ECHO_MARK' && !this.roomState.timers.isPaused) {
        this.roomState.timers.deadlineAt = null;
      }

      // Không tự gia hạn expiresAt khi chỉ vừa khôi phục phiên
      this.emitState(false);
      return true;
    } catch {
      return false;
    }
  }

  public async createRoom(options: CreateRoomOptions): Promise<{ roomCode: string }> {
    const code = Math.floor(1000 + Math.random() * 9000).toString();
    const isPlayer = Boolean(options.isPlayer);
    this.roomState = this.createEmptyRoomState(code, isPlayer, options.username);

    const hostMode: HostMode = isPlayer ? 'PLAYER_HOST' : 'CENTER_BOARD';
    this.activeLocalPlayerId = this.roomState.host.playerId;

    this.state.hostMode = hostMode;
    this.state.isHost = true;
    this.state.deviceMode = 'SINGLE_DEVICE';

    this.emitState();
    return { roomCode: code };
  }

  public async joinRoom(
    _roomCode: string,
    username: string,
    _options?: { password?: string; inviteToken?: string }
  ): Promise<{ playerId: PlayerId; seatIndex: number }> {
    const seq = this.nextPlayerIdSeq++;
    const seatIndex = this.roomState.players.size + 1;
    const id = `player_${seq}`;
    const newPlayer: RoomPlayer = {
      id,
      name: username,
      normalizedName: username.trim().toLowerCase(),
      playerToken: `local_token_${seq}`,
      socketId: null,
      seatIndex,
      isAlive: true,
      isConnected: true,
    };
    this.roomState.players.set(id, newPlayer);
    this.activeLocalPlayerId = id;
    this.emitState();
    return { playerId: id, seatIndex };
  }

  public async fetchRoomList(): Promise<PublicRoomSummary[]> {
    return [];
  }

  public async leaveRoom(): Promise<void> {
    this.nightIntroSeq += 1;
    this.nightIntroAudioDone = false;
    this.clearNightIntroTimer();
    this.clearDayTimer();
    this.clearSeanceTimer();
    this.clearLastEchoTimer();
    this.nightIntroUntil = null;
    this.nightIntroRemainingMs = null;
    this.pendingDayVerdict = null;
    this.dayVoteRevealCards = [];
    this.activeLocalPlayerId = undefined;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(LOCAL_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    this.roomState = this.createEmptyRoomState('7290', false);
    this.state = {
      ...this.state,
      roomCode: '',
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      error: null,
      roomClosedNotice: null,
    };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // ignore
      }
    }
  }

  public async updateSettings(settings: Partial<RoomSettings>): Promise<void> {
    this.roomState.settings = { ...this.roomState.settings, ...settings };
    if (this.roomState.gameState) {
      this.roomState.gameState.settings = { ...this.roomState.gameState.settings, ...settings };
    }
    this.emitState();
  }

  public async startGame(customRoleIds?: string[]): Promise<void> {
    const playersList = Array.from(this.roomState.players.values()).sort(
      (a, b) => a.seatIndex - b.seatIndex
    );
    const count = playersList.length;

    let roles = customRoleIds;
    if (!roles || roles.length !== count) {
      const preset = getSmartPreset(count);
      if (!preset) {
        throw new Error(`Số lượng người chơi (${count}) không hợp lệ (cần 6–16 người)`);
      }
      roles = preset.roles;
    }

    // Xáo trộn vai ngẫu nhiên (CSPRNG Fisher-Yates + Soft Anti-Repeat qua các ván)
    if (!this.roomState.roleHistoryByPlayerId) {
      this.roomState.roleHistoryByPlayerId = new Map();
    }
    const playerIds = playersList.map((p) => p.id);
    const shuffledRoles = assignRolesWithAntiRepeat(
      playerIds,
      roles,
      this.roomState.roleHistoryByPlayerId
    );
    recordAssignedRoles(this.roomState.roleHistoryByPlayerId, playerIds, shuffledRoles);

    this.roomState.gameState = createInitialGameState(
      playersList.map((p) => ({ id: p.id, name: p.name, seatIndex: p.seatIndex })),
      shuffledRoles,
      this.roomState.settings,
      this.roomState.gameGeneration
    );

    // Chuyển sang FIRST_NIGHT_SETUP để lần lượt từng người xem vai bí mật (1 máy dùng chung)
    this.roomState.gameState.phase = 'FIRST_NIGHT_SETUP';
    this.roomState.publicHistoryLogs = [];
    this.roomState.lastVoteTally = undefined;
    this.pendingDayVerdict = null;
    this.dayVoteRevealCards = [];
    this.activeLocalPlayerId = playersList[0]?.id;
    audioController.stopBGM(500);
    audioController.playTurnNarration('setup_role_reveal', undefined, true);
    this.emitState();
  }

  public async startFirstNight(): Promise<void> {
    if (this.isGamePaused('startFirstNight')) return;
    if (!this.roomState.gameState || this.roomState.gameState.phase !== 'FIRST_NIGHT_SETUP') return;
    this.clearUnlockVoteNotice();
    this.roomState.gameState.phase = 'NIGHT';
    this.roomState.timers.phase = 'NIGHT';
    this.roomState.nightTurnPlan = generateNightTurnPlan(this.roomState.gameState);
    this.roomState.currentNightTurnIndex = 0;
    this.roomState.nightActionsAccumulator = {};
    this.roomState.nightActionAcks.clear();
    this.roomState.seerInvestigationResult = undefined;
    this.roomState.sorcererInvestigationResult = undefined;
    this.roomState.auraInvestigationResult = undefined;
    this.roomState.foxInvestigationResult = undefined;
    this.roomState.piInvestigationResult = undefined;
    this.roomState.mediumInvestigationResult = undefined;

    const firstTurn = this.roomState.nightTurnPlan[0];
    if (firstTurn && firstTurn.activePlayerIds.length > 0) {
      this.activeLocalPlayerId = firstTurn.activePlayerIds[0];
    }

    this.startNightIntroAndFirstTurn();
    this.emitState();
  }

  private clearLocalNightTurnTimer(): void {
    if (this.nightTurnTimer !== null) {
      clearTimeout(this.nightTurnTimer);
      this.nightTurnTimer = null;
    }
  }

  private clearNightIntroTimer(): void {
    if (this.nightIntroTimer !== null) {
      clearTimeout(this.nightIntroTimer);
      this.nightIntroTimer = null;
    }
    this.clearLocalNightTurnTimer();
    this.nightIntroUntil = null;
  }

  private startNightIntroAndFirstTurn(): void {
    this.clearNightIntroTimer();
    const seq = ++this.nightIntroSeq;
    this.nightIntroAudioDone = false;
    this.nightIntroRemainingMs = null;
    audioController.setPlaybackContext({
      phase: this.roomState.gameState?.phase ?? 'NIGHT',
      isPaused: Boolean(this.roomState.timers?.isPaused),
    });
    audioController.resetLastPlayedTurn();
    audioController.stopNightBGM();

    const minIntroMs = 7_000;
    const safetyIntroMs = 10_500;
    this.nightIntroUntil = Date.now() + minIntroMs;
    this.roomState.timers.phase = 'NIGHT';
    this.roomState.timers.deadlineAt = this.nightIntroUntil;

    if (typeof window !== 'undefined') {
      this.nightIntroTimer = setTimeout(
        () => this.finishNightIntroAndAnnounceFirstTurn(seq),
        safetyIntroMs
      );
    }

    audioController.playTurnNarration('night_start', () => this.handleNightIntroAudioCompleted(seq));
  }

  private handleNightIntroAudioCompleted(seq: number): void {
    if (seq !== this.nightIntroSeq) return;
    if (this.roomState.gameState?.phase !== 'NIGHT' || this.roomState.currentNightTurnIndex !== 0) {
      return;
    }

    this.nightIntroAudioDone = true;

    if (this.roomState.timers.isPaused) {
      this.nightIntroRemainingMs = Math.max(3500, this.nightIntroRemainingMs ?? 3500);
      return;
    }

    if (typeof window === 'undefined' || typeof window.Audio === 'undefined') {
      this.finishNightIntroAndAnnounceFirstTurn(seq);
      return;
    }

    if (this.nightIntroTimer !== null) {
      clearTimeout(this.nightIntroTimer);
      this.nightIntroTimer = null;
    }
    const remainingBufferMs = Math.max(800, (this.nightIntroUntil ?? 0) - Date.now());
    this.nightIntroUntil = Date.now() + remainingBufferMs;
    this.roomState.timers.deadlineAt = this.nightIntroUntil;
    this.emitState(false);
    this.nightIntroTimer = setTimeout(
      () => this.finishNightIntroAndAnnounceFirstTurn(seq),
      remainingBufferMs
    );
  }

  private finishNightIntroAndAnnounceFirstTurn(seq: number): void {
    if (seq !== this.nightIntroSeq || this.roomState.timers.isPaused) return;
    const remainingVoiceMs = audioController.getActiveVoiceRemainingMs();
    if (remainingVoiceMs > 0 && typeof window !== 'undefined') {
      this.clearNightIntroTimer();
      this.nightIntroUntil = Date.now() + remainingVoiceMs + 800;
      this.roomState.timers.deadlineAt = this.nightIntroUntil;
      this.emitState(false);
      this.nightIntroTimer = setTimeout(
        () => this.finishNightIntroAndAnnounceFirstTurn(seq),
        remainingVoiceMs + 800
      );
      return;
    }
    this.nightIntroSeq += 1;
    this.clearNightIntroTimer();
    this.nightIntroRemainingMs = null;
    this.nightIntroAudioDone = true;

    if (
      this.roomState.gameState?.phase === 'NIGHT' &&
      this.roomState.currentNightTurnIndex === 0
    ) {
      this.startLocalNightTurnTimer();
      this.emitState(false);
      this.announceCurrentNightTurn();
    }
  }

  private startLocalNightTurnTimer(_customRemainingMs?: number): void {
    // Chế độ 1 máy: không tự cắt lượt ở 30s/120s khi đang cầm máy thao tác;
    // NightScreen sẽ hiện banner nhắc ở giây 25 và đợi người chơi hoặc Host chủ động chốt.
    this.clearLocalNightTurnTimer();
    this.roomState.timers.deadlineAt = null;
  }

  private announceCurrentNightTurn(): void {
    const currentTurn = this.roomState.nightTurnPlan[this.roomState.currentNightTurnIndex];
    if (currentTurn) {
      audioController.playTurnNarration(currentTurn.turnKey);
    }
  }

  public setLocalActivePlayer(playerId: PlayerId): void {
    this.activeLocalPlayerId = playerId;
    this.emitState();
  }

  public addOfflinePlayer(name: string): void {
    if (this.roomState.gameState) return;
    if (this.roomState.players.size >= 16) return;
    const seq = this.nextPlayerIdSeq++;
    const seatIndex = this.roomState.players.size + 1;
    const id = `player_${seq}`;
    this.roomState.players.set(id, {
      id,
      name,
      normalizedName: name.trim().toLowerCase(),
      playerToken: `local_token_${seq}`,
      socketId: null,
      seatIndex,
      isAlive: true,
      isConnected: true,
    });
    this.emitState();
  }

  public removeOfflinePlayer(playerId: PlayerId): void {
    if (this.roomState.gameState) return;
    this.roomState.players.delete(playerId);
    this.roomState.roleHistoryByPlayerId?.delete(playerId);
    // Cập nhật lại seat index
    let idx = 1;
    for (const p of this.roomState.players.values()) {
      p.seatIndex = idx++;
    }
    if (this.activeLocalPlayerId === playerId) {
      this.activeLocalPlayerId = Array.from(this.roomState.players.keys())[0];
    }
    this.emitState();
  }

  public async sendNightAction(_roleId: string, action: NightActionInput): Promise<void> {
    if (this.isGamePaused('sendNightAction')) return;
    const currentTurn = this.roomState.nightTurnPlan[this.roomState.currentNightTurnIndex];
    const gameState = this.roomState.gameState;
    if (!currentTurn || !currentTurn.canAct || !gameState) return;

    const acc = this.roomState.nightActionsAccumulator;
    const actorId = this.activeLocalPlayerId ?? currentTurn.activePlayerIds[0] ?? 'local_actor';

    const isNightRiderTurn =
      currentTurn.turnKey === 'night_rider' || currentTurn.turnKey === 'night_night_rider';
    const isVoodooWolfTurn =
      currentTurn.turnKey === 'voodoo_wolf' || currentTurn.turnKey === 'night_voodoo_wolf';

    const normalizedAction =
      currentTurn.turnKey === 'witch' &&
      this.roomState.settings.allowWitchBothPotionsSameNight === false &&
      action.heal &&
      !gameState.witchHealUsed
        ? { ...action, poisonTargetId: null }
        : isNightRiderTurn
          ? {
              isSkip: action.isSkip,
              steerDirection:
                action.steerDirection === 'LEFT' || action.steerDirection === 'RIGHT'
                  ? action.steerDirection
                  : undefined,
              patrolTargetId:
                typeof action.patrolTargetId === 'string' ? action.patrolTargetId : null,
            }
          : isVoodooWolfTurn
            ? {
                targetId: action.isSkip
                  ? null
                  : typeof action.targetId === 'string'
                    ? action.targetId
                    : null,
                isSkip: Boolean(action.isSkip),
              }
            : action;

    const results = applyAndValidateNightAction({
      gameState,
      settings: this.roomState.settings,
      accumulator: acc,
      playerId: actorId,
      turnKey: currentTurn.turnKey,
      action: normalizedAction,
      mode: 'SINGLE_DEVICE',
      rawWolfPackVictim:
        currentTurn.turnKey === 'wolf_accursed' || currentTurn.turnKey === 'night_wolf_accursed'
          ? (acc.wolfPack?.targets?.[0] ?? null)
          : undefined,
      wolfPackVictimCandidates:
        currentTurn.turnKey === 'big_bad_wolf' || currentTurn.turnKey === 'night_big_bad_wolf'
          ? (acc.wolfPack?.targets ?? [])
          : undefined,
    });

    if (results.seerInvestigationResult) {
      this.roomState.seerInvestigationResult = results.seerInvestigationResult;
    }
    if (results.sorcererInvestigationResult) {
      this.roomState.sorcererInvestigationResult = results.sorcererInvestigationResult;
    }
    if (results.auraInvestigationResult) {
      this.roomState.auraInvestigationResult = results.auraInvestigationResult;
    }
    if (results.piInvestigationResult) {
      this.roomState.piInvestigationResult = results.piInvestigationResult;
    }
    if (results.foxInvestigationResult) {
      this.roomState.foxInvestigationResult = results.foxInvestigationResult;
    }
    if (results.mediumInvestigationResult) {
      this.roomState.mediumInvestigationResult = results.mediumInvestigationResult;
    }

    if (this.activeLocalPlayerId ?? currentTurn.activePlayerIds[0]) {
      this.roomState.nightActionAcks.add(actorId);
    }

    this.clearLocalNightTurnTimer();
    this.roomState.timers.deadlineAt = null;
    this.emitState();
  }

  public advanceLocalTurn(): void {
    if (this.isGamePaused('advanceLocalTurn')) return;
    if (this.roomState.gameState?.phase !== 'NIGHT') return;
    this.clearNightIntroTimer();

    const finishedTurn = this.roomState.nightTurnPlan[this.roomState.currentNightTurnIndex];
    if (finishedTurn && this.roomState.gameState) {
      const seed =
        this.roomState.currentNightSeed ??
        (this.roomState.currentNightSeed = Math.floor(Math.random() * 1_000_000) + 1);
      applyNightTurnTimeoutFallback({
        gameState: this.roomState.gameState,
        settings: this.roomState.settings,
        accumulator: this.roomState.nightActionsAccumulator,
        turn: finishedTurn,
        mode: 'SINGLE_DEVICE',
        randomSeed: seed,
      });
    }

    this.roomState.currentNightTurnIndex += 1;

    if (this.roomState.currentNightTurnIndex < this.roomState.nightTurnPlan.length) {
      this.roomState.nightActionAcks.clear();
      this.roomState.timers.deadlineAt = null;
      const currentTurn = this.roomState.nightTurnPlan[this.roomState.currentNightTurnIndex];
      if (currentTurn && currentTurn.activePlayerIds.length > 0) {
        this.activeLocalPlayerId = currentTurn.activePlayerIds[0];
      }
      this.startLocalNightTurnTimer();
      this.announceCurrentNightTurn();
      this.emitState();
    } else {
      // Hết các lượt đêm -> Phân giải đêm
      this.resolveLocalNight();
    }
  }

  private resolveLocalNight(): void {
    if (!this.roomState.gameState) return;
    this.clearNightIntroTimer();
    this.clearUnlockVoteNotice();

    audioController.stopNightBGM();

    const { nextState, winOutcome } = executeNightPhase(
      this.roomState.gameState,
      this.roomState.nightActionsAccumulator
    );

    this.roomState.gameState = nextState;

    if (winOutcome) {
      this.roomState.gameState.phase = 'GAME_OVER';
      this.roomState.timers.phase = 'GAME_OVER';
      this.roomState.timers.isPaused = false;
      this.roomState.timers.pausedAt = undefined;
      this.roomState.timers.remainingBeforePause = undefined;
      this.nightIntroSeq += 1;
      this.nightIntroAudioDone = false;
      this.nightIntroRemainingMs = null;
      this.clearNightIntroTimer();
      this.playWinOutcomeAudio(winOutcome);
      this.emitState();
      return;
    }

    if (this.roomState.gameState.phase === 'HUNTER_SHOT') {
      this.enterLocalUntimedPhase('HUNTER_SHOT');
      if (this.roomState.gameState.pendingHunterShotPlayerId) {
        this.activeLocalPlayerId = this.roomState.gameState.pendingHunterShotPlayerId;
      }
    } else if (this.roomState.gameState.phase === 'MAYOR_SUCCESSION') {
      this.enterLocalUntimedPhase('MAYOR_SUCCESSION');
      if (this.roomState.gameState.pendingMayorSuccessionPlayerId) {
        this.activeLocalPlayerId = this.roomState.gameState.pendingMayorSuccessionPlayerId;
      }
    } else if (
      this.roomState.gameState.phase === 'DAY_DISCUSS' ||
      this.roomState.gameState.phase === 'DAY_MAYOR_ELECTION'
    ) {
      this.handleDawnLunarTransition(true);
    }

    const resolvedRound = this.roomState.gameState.roundNumber;
    const resolvedGeneration = this.roomState.gameGeneration;
    const resolvedPhase = this.roomState.gameState.phase;
    const drawnEvent =
      this.roomState.gameState.lunarState?.currentDayEvent?.roundDrawn === resolvedRound
        ? this.roomState.gameState.lunarState.currentDayEvent
        : null;

    const playFollowUpDayNarration = () => {
      const current = this.roomState.gameState;
      if (
        !current ||
        this.roomState.gameGeneration !== resolvedGeneration ||
        current.roundNumber !== resolvedRound ||
        current.phase !== resolvedPhase
      ) {
        return;
      }
      if (current.phase === 'DAY_MAYOR_ELECTION') {
        audioController.playTurnNarration('mayor_election');
      } else if (current.phase === 'DAY_DISCUSS') {
        audioController.playTurnNarration('day_discuss');
      }
    };

    audioController.playTurnNarration('night_end', () => {
      const current = this.roomState.gameState;
      if (
        !current ||
        this.roomState.gameGeneration !== resolvedGeneration ||
        current.roundNumber !== resolvedRound ||
        current.phase !== resolvedPhase
      ) {
        return;
      }
      if (drawnEvent) {
        audioController.playLunarAnnouncement(
          drawnEvent.titleVi,
          LUNAR_CATEGORY_LABELS_VI[drawnEvent.category] ?? '',
          playFollowUpDayNarration
        );
      } else {
        playFollowUpDayNarration();
      }
    });

    this.emitState();
  }

  private handleDawnLunarTransition(deferAudioToNightEnd = false): void {
    if (!this.roomState.gameState) return;
    const prevDrawnRound = this.roomState.gameState.lunarState?.currentDayEvent?.roundDrawn;
    this.roomState.gameState = drawLunarEventIfNeeded(
      this.roomState.gameState,
      this.roomState.currentNightSeed,
      'SINGLE_DEVICE'
    );
    const currentEvent = this.roomState.gameState.lunarState?.currentDayEvent;
    const newlyDrawn =
      currentEvent &&
      currentEvent.roundDrawn === this.roomState.gameState.roundNumber &&
      prevDrawnRound !== currentEvent.roundDrawn
        ? currentEvent
        : null;

    if (this.roomState.gameState.phase === 'LUNAR_SEANCE') {
      this.enterLocalUntimedPhase('LUNAR_SEANCE');
      if (!deferAudioToNightEnd && newlyDrawn) {
        audioController.playLunarAnnouncement(
          newlyDrawn.titleVi,
          LUNAR_CATEGORY_LABELS_VI[newlyDrawn.category] ?? ''
        );
      }
      return;
    }

    if (this.roomState.gameState.phase === 'DAY_VOTE') {
      this.enterLocalUntimedPhase('DAY_VOTE');
      if (!deferAudioToNightEnd && newlyDrawn) {
        audioController.playLunarAnnouncement(
          newlyDrawn.titleVi,
          LUNAR_CATEGORY_LABELS_VI[newlyDrawn.category] ?? ''
        );
      }
      return;
    }

    if (deferAudioToNightEnd) {
      this.startLocalDayTimer(false, undefined, true);
      return;
    }

    if (newlyDrawn) {
      this.startLocalDayTimer(false, undefined, true);
      const gen = this.roomState.gameGeneration;
      const round = this.roomState.gameState.roundNumber;
      const phase = this.roomState.gameState.phase;
      audioController.playLunarAnnouncement(
        newlyDrawn.titleVi,
        LUNAR_CATEGORY_LABELS_VI[newlyDrawn.category] ?? '',
        () => {
          const cur = this.roomState.gameState;
          if (
            !cur ||
            this.roomState.gameGeneration !== gen ||
            cur.roundNumber !== round ||
            cur.phase !== phase
          ) {
            return;
          }
          if (cur.phase === 'DAY_MAYOR_ELECTION') {
            audioController.playTurnNarration('mayor_election');
          } else if (cur.phase === 'DAY_DISCUSS') {
            audioController.playTurnNarration('day_discuss');
          }
        }
      );
    } else {
      this.startLocalDayTimer();
    }
  }

  private enterLocalUntimedPhase(phase: GamePhase): void {
    this.clearDayTimer();
    this.clearSeanceTimer();
    this.clearLastEchoTimer();
    this.clearNightIntroTimer();
    this.roomState.timers.phase = phase;
    this.roomState.timers.deadlineAt = null;
    this.roomState.timers.serverCutoffAt = null;
    this.roomState.timers.isPaused = false;
    this.roomState.timers.pausedAt = undefined;
    this.roomState.timers.remainingBeforePause = undefined;
  }

  private clearSeanceTimer(): void {
    if (this.seanceTimer !== null) {
      clearTimeout(this.seanceTimer);
      this.seanceTimer = null;
    }
  }

  private clearLastEchoTimer(): void {
    if (this.lastEchoTimer !== null) {
      clearTimeout(this.lastEchoTimer);
      this.lastEchoTimer = null;
    }
  }

  private handleAfterLastEchoStep(): void {
    const gameState = this.roomState.gameState;
    if (!gameState) return;
    if (gameState.phase === 'GAME_OVER') {
      this.clearLastEchoTimer();
      this.clearDayTimer();
      this.clearNightIntroTimer();
      this.roomState.timers.phase = 'GAME_OVER';
      this.roomState.timers.deadlineAt = null;
      this.roomState.timers.isPaused = false;
      return;
    }
    if (gameState.phase === 'LAST_ECHO_MARK') {
      if (gameState.lunarState?.lastEchoState?.activeExecutorId) {
        this.activeLocalPlayerId = gameState.lunarState.lastEchoState.activeExecutorId;
      }
      this.enterLocalUntimedPhase('LAST_ECHO_MARK');
      return;
    }

    this.clearLastEchoTimer();
    if (gameState.phase === 'HUNTER_SHOT') {
      this.enterLocalUntimedPhase('HUNTER_SHOT');
      if (gameState.pendingHunterShotPlayerId) {
        this.activeLocalPlayerId = gameState.pendingHunterShotPlayerId;
      }
    } else if (gameState.phase === 'MAYOR_SUCCESSION') {
      this.enterLocalUntimedPhase('MAYOR_SUCCESSION');
      if (gameState.pendingMayorSuccessionPlayerId) {
        this.activeLocalPlayerId = gameState.pendingMayorSuccessionPlayerId;
      }
    } else if (gameState.phase === 'NIGHT') {
      this.startNewLocalNight();
    }
  }

  public async sendSeancePickQuestion(questionId: SeanceQuestionId): Promise<void> {
    if (this.isGamePaused('sendSeancePickQuestion')) return;
    if (!this.roomState.gameState) return;
    const seance = this.roomState.gameState.lunarState?.seanceState;
    if (this.roomState.gameState.phase !== 'LUNAR_SEANCE' || !seance) return;
    this.roomState.gameState = applySeancePickQuestion(
      this.roomState.gameState,
      seance.mediumPlayerId,
      questionId
    );
    this.emitState();
  }

  public async sendSeanceAnswer(answer: 'YES' | 'NO'): Promise<void> {
    if (this.isGamePaused('sendSeanceAnswer')) return;
    if (!this.roomState.gameState) return;
    const seance = this.roomState.gameState.lunarState?.seanceState;
    if (this.roomState.gameState.phase !== 'LUNAR_SEANCE' || !seance) return;
    this.roomState.gameState = applySeanceAnswer(
      this.roomState.gameState,
      seance.targetDeadPlayerId,
      answer
    );
    if (this.roomState.gameState.phase === 'DAY_DISCUSS') {
      this.clearSeanceTimer();
      this.startLocalDayTimer();
    }
    this.emitState();
  }

  public async sendLastEchoTarget(targetPlayerId: PlayerId | null): Promise<void> {
    if (this.isGamePaused('sendLastEchoTarget')) return;
    if (!this.roomState.gameState) return;
    const activeExecutorId = this.roomState.gameState.lunarState?.lastEchoState?.activeExecutorId;
    if (this.roomState.gameState.phase !== 'LAST_ECHO_MARK' || !activeExecutorId) return;
    this.roomState.gameState = applyLastEchoChoice(
      this.roomState.gameState,
      activeExecutorId,
      targetPlayerId
    );
    this.handleAfterLastEchoStep();
    this.emitState();
  }

  public async sendRetributionPickTarget(targetPlayerId: PlayerId): Promise<void> {
    if (this.isGamePaused('sendRetributionPickTarget')) return;
    if (!this.roomState.gameState) return;
    const ret = this.roomState.gameState.lunarState?.retributionState;
    if (!ret || ret.stage !== 'PICK_TARGET') return;
    this.roomState.gameState = pickRetributionTarget(
      this.roomState.gameState,
      ret.accuserId,
      targetPlayerId
    );
    this.emitState();
  }

  public async sendRetributionGuarantee(guarantorPlayerId?: PlayerId): Promise<void> {
    if (this.isGamePaused('sendRetributionGuarantee')) return;
    if (!this.roomState.gameState) return;
    const ret = this.roomState.gameState.lunarState?.retributionState;
    if (!ret || ret.stage !== 'GUARANTEE') return;
    const actorId = guarantorPlayerId ?? this.activeLocalPlayerId;
    if (!actorId) return;
    this.roomState.gameState = submitRetributionGuarantee(this.roomState.gameState, actorId);
    if (this.roomState.gameState.phase !== 'DAY_VOTE') {
      this.handleAfterLastEchoStep();
    }
    this.emitState();
  }

  public async sendNightmarePoint(targetPlayerId: PlayerId | null): Promise<void> {
    if (this.isGamePaused('sendNightmarePoint')) return;
    if (!this.roomState.gameState) return;
    const nm = this.roomState.gameState.lunarState?.nightmareState;
    if (!nm || !nm.activeVoterId) return;
    this.roomState.gameState = submitNightmarePoint(
      this.roomState.gameState,
      nm.activeVoterId,
      targetPlayerId
    );
    if (this.roomState.gameState.phase === 'DAY_RUNOFF') {
      this.roomState.timers.phase = 'DAY_RUNOFF';
      audioController.playTurnNarration('day_runoff', undefined, true);
    } else if (this.roomState.gameState.phase !== 'DAY_VOTE') {
      this.handleAfterLastEchoStep();
    }
    this.emitState();
  }

  public async hostSkipSpecialPhase(params: {
    expectedPhase: GamePhase;
    expectedActorId?: PlayerId | null;
  }): Promise<void> {
    if (this.isGamePaused('hostSkipSpecialPhase')) return;
    if (!this.roomState.gameState) {
      throw new Error('Ván chơi chưa bắt đầu.');
    }
    const currentPhase = this.roomState.gameState.phase;
    if (currentPhase !== params.expectedPhase) {
      throw new Error('Pha hiện tại đã thay đổi, không thể bỏ qua.');
    }

    if (currentPhase === 'HUNTER_SHOT') {
      const currentActorId = this.roomState.gameState.pendingHunterShotPlayerId ?? null;
      if (params.expectedActorId !== undefined && params.expectedActorId !== currentActorId) {
        throw new Error('Người giữ lượt Thợ Săn đã thay đổi.');
      }
      await this.sendHunterShot(null);
      return;
    }

    if (currentPhase === 'MAYOR_SUCCESSION') {
      const currentActorId = this.roomState.gameState.pendingMayorSuccessionPlayerId ?? null;
      if (params.expectedActorId !== undefined && params.expectedActorId !== currentActorId) {
        throw new Error('Người giữ lượt kế vị Trưởng Làng đã thay đổi.');
      }
      await this.sendMayorTransfer(null);
      return;
    }

    if (currentPhase === 'LUNAR_SEANCE') {
      const seance = this.roomState.gameState.lunarState?.seanceState;
      if (!seance || seance.stage === 'RESOLVED') {
        throw new Error('Phiên Cầu Hồn đã kết thúc.');
      }
      const currentActorId =
        seance.stage === 'PICK_QUESTION' ? seance.mediumPlayerId : seance.targetDeadPlayerId;
      if (params.expectedActorId !== undefined && params.expectedActorId !== currentActorId) {
        throw new Error('Người giữ lượt Cầu Hồn đã thay đổi.');
      }
      this.roomState.gameState = resolveSeanceTimeout(this.roomState.gameState, {
        reason: 'HOST_SKIP',
      });
      if (this.roomState.gameState.phase === 'DAY_DISCUSS') {
        this.startLocalDayTimer();
      }
      this.emitState();
      return;
    }

    if (currentPhase === 'LAST_ECHO_MARK') {
      const currentActorId =
        this.roomState.gameState.lunarState?.lastEchoState?.activeExecutorId ?? null;
      if (!currentActorId) {
        throw new Error('Không có người giữ lượt Lời Trăng Trối.');
      }
      if (params.expectedActorId !== undefined && params.expectedActorId !== currentActorId) {
        throw new Error('Người giữ lượt Lời Trăng Trối đã thay đổi.');
      }
      this.roomState.gameState = resolveLastEchoTimeout(this.roomState.gameState);
      this.handleAfterLastEchoStep();
      this.emitState();
      return;
    }

    if (currentPhase === 'DAY_VOTE') {
      const ret = this.roomState.gameState.lunarState?.retributionState;
      if (ret && (ret.stage === 'PICK_TARGET' || ret.stage === 'GUARANTEE')) {
        const currentActorId =
          ret.stage === 'PICK_TARGET' ? ret.accuserId : (ret.targetId ?? null);
        if (params.expectedActorId !== undefined && params.expectedActorId !== currentActorId) {
          throw new Error('Trạng thái Oan Hồn Chỉ Mặt đã thay đổi.');
        }
        const seed = Math.floor(Math.random() * 999_999) + 1;
        this.roomState.gameState = resolveRetributionTimeout(this.roomState.gameState, seed);
        if (this.roomState.gameState.phase !== 'DAY_VOTE') {
          this.handleAfterLastEchoStep();
        }
        this.emitState();
        return;
      }

      const nm = this.roomState.gameState.lunarState?.nightmareState;
      if (nm?.activeVoterId) {
        const currentActorId = nm.activeVoterId;
        if (params.expectedActorId !== undefined && params.expectedActorId !== currentActorId) {
          throw new Error('Người giữ lượt Ác Mộng đã thay đổi.');
        }
        await this.sendNightmarePoint(null);
        return;
      }
    }

    throw new Error('Pha hiện tại không phải pha đặc biệt có thể bỏ qua.');
  }

  private clearUnlockVoteNotice(): void {
    this.roomState.publicHistoryLogs = this.roomState.publicHistoryLogs.filter(
      (msg) => msg !== 'Quản trò đã mở hòm phiếu sớm!'
    );
  }

  private clearDayTimer(): void {
    if (this.dayTimerInterval !== null) {
      clearInterval(this.dayTimerInterval);
      this.dayTimerInterval = null;
    }
  }

  private startLocalDayTimer(
    isResume: boolean = false,
    customDurationSec?: number,
    skipNarration: boolean = false
  ): void {
    this.clearDayTimer();

    const isFlashTrial = Boolean(this.roomState.gameState?.lunarState?.flashTrialActiveToday);
    const aliveCount = this.roomState.gameState
      ? this.roomState.gameState.players.filter((p) => p.isAlive).length
      : this.roomState.players.size;
    const durationSec =
      customDurationSec ??
      computeDayDiscussionSeconds(
        this.roomState.settings.dayDiscussionSeconds ?? 180,
        aliveCount,
        this.roomState.settings.autoScaleDayDiscussion !== false,
        isFlashTrial
      );
    const lockSec = isFlashTrial
      ? Math.min(15, durationSec)
      : (this.roomState.settings.dayVoteLockSeconds ?? 60);

    if (!isResume) {
      this.clearUnlockVoteNotice();
      this.roomState.timers.deadlineAt = Date.now() + durationSec * 1000;
      this.roomState.timers.isPaused = false;
      this.roomState.timers.remainingBeforePause = undefined;

      // DAY_RUNOFF never locks voting
      const phase = this.roomState.gameState?.phase;
      if (phase) {
        this.roomState.timers.phase = phase;
      }
      const isRunoff = phase === 'DAY_RUNOFF';
      if (this.roomState.gameState?.dayState) {
        this.roomState.gameState.dayState.voteLocked = !isRunoff && lockSec > 0;
        this.roomState.gameState.dayState.voteLockRemainingSeconds = isRunoff ? 0 : lockSec;
      }

      if (!skipNarration) {
        if (isRunoff) {
          audioController.playTurnNarration('day_runoff', undefined, true);
        } else if (phase === 'DAY_MAYOR_ELECTION') {
          audioController.playTurnNarration('mayor_election');
        } else {
          audioController.playTurnNarration('day_discuss');
        }
      }
    } else if (this.roomState.timers.deadlineAt === null) {
      this.roomState.timers.deadlineAt = Date.now() + durationSec * 1000;
    }

    this.dayTimerInterval = setInterval(() => {
      if (this.roomState.timers.isPaused) return;

      const remainingSec = Math.max(
        0,
        Math.ceil(((this.roomState.timers.deadlineAt ?? 0) - Date.now()) / 1000)
      );

      let shouldPersist = false;

      // Tách đếm voteLockRemainingSeconds giảm độc lập theo giây để +30s không kéo dài khóa vote 60s
      const dayState = this.roomState.gameState?.dayState;
      if (dayState && dayState.voteLocked) {
        const nextLock = Math.max(0, dayState.voteLockRemainingSeconds - 1);
        dayState.voteLockRemainingSeconds = nextLock;
        if (nextLock <= 0) {
          dayState.voteLocked = false;
          shouldPersist = true;
          if (this.roomState.gameState?.phase === 'DAY_DISCUSS') {
            audioController.playTurnNarration('day_vote', undefined, true);
          }
        }
      }

      if (remainingSec <= 0) {
        this.clearDayTimer();
        shouldPersist = true;
        // Hết giờ thảo luận -> Có thể chốt vote
      }

      this.emitState(shouldPersist);
    }, 1000) as unknown as number;
  }

  public async sendDayVote(targetPlayerId: PlayerId | null): Promise<void> {
    if (this.isGamePaused('sendDayVote')) return;
    if (!this.roomState.gameState) return;
    const actorId = this.activeLocalPlayerId;
    if (!actorId) return;

    if (!this.roomState.gameState.dayState) return;
    if (this.roomState.gameState.phase === 'DAY_RUNOFF') {
      if (!this.roomState.gameState.dayState.runoffBallots) {
        this.roomState.gameState.dayState.runoffBallots = {};
      }
      this.roomState.gameState.dayState.runoffBallots[actorId] = targetPlayerId ?? null;
    } else {
      this.roomState.gameState.dayState.ballots[actorId] = targetPlayerId ?? '';
    }
    this.emitState();
  }

  private startNewLocalNight(): void {
    if (!this.roomState.gameState) return;
    this.clearUnlockVoteNotice();
    this.dayVoteRevealCards = [];
    this.roomState.gameState.dayState = undefined;
    this.roomState.timers.phase = 'NIGHT';
    this.roomState.nightTurnPlan = generateNightTurnPlan(this.roomState.gameState);
    this.roomState.currentNightTurnIndex = 0;
    this.roomState.nightActionsAccumulator = {};
    this.roomState.nightActionAcks.clear();
    this.roomState.seerInvestigationResult = undefined;
    this.roomState.sorcererInvestigationResult = undefined;
    this.roomState.auraInvestigationResult = undefined;
    this.roomState.foxInvestigationResult = undefined;
    this.roomState.piInvestigationResult = undefined;
    this.roomState.mediumInvestigationResult = undefined;

    const firstTurn = this.roomState.nightTurnPlan[0];
    if (firstTurn && firstTurn.activePlayerIds.length > 0) {
      this.activeLocalPlayerId = firstTurn.activePlayerIds[0];
    }

    this.startNightIntroAndFirstTurn();
  }

  public async sendHunterShot(targetPlayerId: PlayerId | null): Promise<void> {
    if (this.isGamePaused('sendHunterShot')) return;
    if (!this.roomState.gameState) return;
    const { nextState, winOutcome, resumedInterruptedNight } = executeHunterShot(
      this.roomState.gameState,
      targetPlayerId
    );
    this.roomState.gameState = nextState;
    if (winOutcome) {
      this.roomState.gameState.phase = 'GAME_OVER';
      this.roomState.timers.phase = 'GAME_OVER';
      this.pendingDayVerdict = null;
      this.dayVoteRevealCards = [];
      this.clearUnlockVoteNotice();
      this.clearDayTimer();
      this.clearNightIntroTimer();
      audioController.stopNightBGM();
      this.playWinOutcomeAudio(winOutcome);
    } else if (this.roomState.gameState.phase === 'HUNTER_SHOT') {
      this.enterLocalUntimedPhase('HUNTER_SHOT');
      if (this.roomState.gameState.pendingHunterShotPlayerId) {
        this.activeLocalPlayerId = this.roomState.gameState.pendingHunterShotPlayerId;
      }
    } else if (this.roomState.gameState.phase === 'MAYOR_SUCCESSION') {
      this.dayVoteRevealCards = [];
      this.enterLocalUntimedPhase('MAYOR_SUCCESSION');
      if (this.roomState.gameState.pendingMayorSuccessionPlayerId) {
        this.activeLocalPlayerId = this.roomState.gameState.pendingMayorSuccessionPlayerId;
      }
    } else if (this.roomState.gameState.phase === 'DAY_RUNOFF') {
      this.dayVoteRevealCards = [];
      this.roomState.timers.phase = 'DAY_RUNOFF';
      this.startLocalDayTimer(false, 30);
    } else if (
      this.roomState.gameState.phase === 'DAY_DISCUSS' ||
      this.roomState.gameState.phase === 'DAY_MAYOR_ELECTION'
    ) {
      this.dayVoteRevealCards = [];
      this.handleDawnLunarTransition(false);
    } else if (this.roomState.gameState.phase === 'NIGHT') {
      this.dayVoteRevealCards = [];
      if (resumedInterruptedNight) {
        this.clearUnlockVoteNotice();
        this.roomState.timers.phase = 'NIGHT';
        const aliveIds = new Set(
          this.roomState.gameState.players.filter((pl) => pl.isAlive).map((pl) => pl.id)
        );
        const currentTurn = this.roomState.nightTurnPlan[this.roomState.currentNightTurnIndex];
        const nextTurnActor = currentTurn?.activePlayerIds.find((id) => aliveIds.has(id));
        this.activeLocalPlayerId = nextTurnActor ?? Array.from(aliveIds)[0];
      } else {
        this.startNewLocalNight();
      }
    }
    this.emitState();
  }

  public async sendMayorTransfer(successorPlayerId: PlayerId | null): Promise<void> {
    if (this.isGamePaused('sendMayorTransfer')) return;
    if (!this.roomState.gameState) return;
    const { nextState, winOutcome, resumedInterruptedNight } = executeMayorSuccession(
      this.roomState.gameState,
      successorPlayerId
    );
    this.roomState.gameState = nextState;
    if (winOutcome) {
      this.roomState.gameState.phase = 'GAME_OVER';
      this.roomState.timers.phase = 'GAME_OVER';
      this.pendingDayVerdict = null;
      this.dayVoteRevealCards = [];
      this.clearUnlockVoteNotice();
      this.clearDayTimer();
      this.clearNightIntroTimer();
      audioController.stopNightBGM();
      this.playWinOutcomeAudio(winOutcome);
    } else if (this.roomState.gameState.phase === 'DAY_RUNOFF') {
      this.roomState.timers.phase = 'DAY_RUNOFF';
      this.startLocalDayTimer(false, 30);
    } else if (
      this.roomState.gameState.phase === 'DAY_DISCUSS' ||
      this.roomState.gameState.phase === 'DAY_MAYOR_ELECTION'
    ) {
      this.handleDawnLunarTransition(false);
    } else if (this.roomState.gameState.phase === 'NIGHT') {
      if (resumedInterruptedNight) {
        this.clearUnlockVoteNotice();
        this.roomState.timers.phase = 'NIGHT';
        const aliveIds = new Set(
          this.roomState.gameState.players.filter((pl) => pl.isAlive).map((pl) => pl.id)
        );
        const currentTurn = this.roomState.nightTurnPlan[this.roomState.currentNightTurnIndex];
        const nextTurnActor = currentTurn?.activePlayerIds.find((id) => aliveIds.has(id));
        this.activeLocalPlayerId = nextTurnActor ?? Array.from(aliveIds)[0];
      } else {
        this.startNewLocalNight();
      }
    }
    this.emitState();
  }

  public async sendMayorElect(candidateId: PlayerId | null): Promise<void> {
    if (this.isGamePaused('sendMayorElect')) return;
    if (!this.roomState.gameState) return;
    const actorId = this.activeLocalPlayerId;
    if (!actorId) return;
    if (!this.roomState.gameState.dayState) return;
    if (!this.roomState.gameState.dayState.mayorBallots) {
      this.roomState.gameState.dayState.mayorBallots = {};
    }
    this.roomState.gameState.dayState.mayorBallots[actorId] = candidateId ?? '';
    this.emitState();
  }

  public async finalizePublicVote(): Promise<void> {
    if (this.isGamePaused('finalizePublicVote')) return;
    if (!this.roomState.gameState) return;
    if (this.pendingDayVerdict?.isPendingNextNight) return;
    const phase = this.roomState.gameState.phase;
    if (
      phase !== 'DAY_MAYOR_ELECTION' &&
      phase !== 'DAY_DISCUSS' &&
      phase !== 'DAY_VOTE' &&
      phase !== 'DAY_RUNOFF'
    ) {
      return;
    }
    if (this.dayTimerInterval) {
      clearInterval(this.dayTimerInterval);
      this.dayTimerInterval = null;
    }

    if (phase === 'DAY_MAYOR_ELECTION') {
      const livingVoters = this.roomState.gameState.players.filter((p) => p.isAlive);
      const mayorBallots = this.roomState.gameState.dayState?.mayorBallots ?? {};
      const tallies: Record<PlayerId, number> = {};
      const voterDetails: Record<PlayerId, PlayerId[]> = {};
      let abstainCount = 0;

      for (const voter of livingVoters) {
        const targetId = mayorBallots[voter.id];
        if (!targetId) {
          abstainCount += 1;
          continue;
        }
        const target = this.roomState.gameState.players.find((pl) => pl.id === targetId && pl.isAlive);
        if (!target) {
          abstainCount += 1;
          continue;
        }
        tallies[targetId] = (tallies[targetId] ?? 0) + 1;
        if (!voterDetails[targetId]) voterDetails[targetId] = [];
        voterDetails[targetId].push(voter.id);
      }

      this.roomState.lastVoteTally = this.roomState.settings.revealVoterIdentities
        ? { tallies, abstainCount, voterDetails }
        : { tallies, abstainCount };

      const { nextState } = tallyMayorElection(
        this.roomState.gameState,
        Math.floor(Math.random() * 1_000_000) + 1
      );
      this.roomState.gameState = nextState;
      this.startLocalDayTimer();
      this.emitState();
      return;
    }

    const isRunoff = phase === 'DAY_RUNOFF';
    const livingVoters = this.roomState.gameState.players.filter(
      (p) => p.isAlive && getEffectiveVoterWeight(this.roomState.gameState!, p) > 0
    );
    const ballots = isRunoff
      ? (this.roomState.gameState.dayState?.runoffBallots ?? {})
      : (this.roomState.gameState.dayState?.ballots ?? {});

    const tallies: Record<PlayerId, number> = {};
    const voterDetails: Record<PlayerId, PlayerId[]> = {};
    let abstainCount = 0;

    if (!isRunoff) {
      const penaltyVotes = this.roomState.gameState.lunarState?.todayPenaltyVotes ?? {};
      for (const [targetId, count] of Object.entries(penaltyVotes)) {
        if (count > 0 && this.roomState.gameState.players.some((p) => p.id === targetId && p.isAlive)) {
          tallies[targetId] = (tallies[targetId] ?? 0) + count;
        }
      }
    }

    for (const voter of livingVoters) {
      const weight = getEffectiveVoterWeight(this.roomState.gameState, voter);
      const targetId = ballots[voter.id];
      if (!targetId) {
        abstainCount += weight;
        continue;
      }

      const target = this.roomState.gameState.players.find(
        (pl) => pl.id === targetId && pl.isAlive
      );
      if (!target) {
        abstainCount += weight;
        continue;
      }

      tallies[targetId] = (tallies[targetId] ?? 0) + weight;
      if (!voterDetails[targetId]) voterDetails[targetId] = [];
      voterDetails[targetId].push(voter.id);
    }

    if (this.roomState.settings.revealVoterIdentities) {
      this.roomState.lastVoteTally = { tallies, abstainCount, voterDetails };
    } else {
      this.roomState.lastVoteTally = { tallies, abstainCount };
    }

    let targetsToExecute: PlayerId[] = [];

    if (isRunoff) {
      const { nextState: runoffState, outcome } = tallyRunoffVotes(this.roomState.gameState);
      this.roomState.gameState = runoffState;
      if (outcome.type === 'EXECUTE' && outcome.targetPlayerId) {
        targetsToExecute = [outcome.targetPlayerId];
      }
    } else {
      const { nextState: talliedState, outcome } = tallyDayVotes(this.roomState.gameState);
      this.roomState.gameState = talliedState;

      if (outcome.type === 'RUNOFF' && outcome.candidateIds) {
        this.clearUnlockVoteNotice();
        this.roomState.timers.phase = 'DAY_RUNOFF';
        this.startLocalDayTimer(false, 30);
        this.emitState();
        return;
      }

      if (outcome.type === 'EXECUTE' && outcome.targetPlayerId) {
        targetsToExecute = [outcome.targetPlayerId];

        if (this.roomState.gameState.doubleVoteDay) {
          const secondCandidate = Object.entries(tallies)
            .sort((a, b) => b[1] - a[1])
            .find(([id]) => id !== outcome.targetPlayerId);
          if (secondCandidate) {
            targetsToExecute.push(secondCandidate[0]);
          }
        }
      }
    }

    const voteSummary = buildVoteMetadata(
      this.roomState.gameState,
      isRunoff ? 'RUNOFF' : 'DAY',
      { tallies, abstainCount, voterDetails },
      { includeVoters: true }
    );

    this.applyDayVoteExecution(targetsToExecute, voteSummary);
  }

  private playNarrationSequence(turnKeys: string[], expectedPhase?: GamePhase): void {
    if (turnKeys.length === 0) return;
    const gen = this.roomState.gameGeneration;
    const playAt = (idx: number) => {
      if (idx >= turnKeys.length) return;
      audioController.playTurnNarration(
        turnKeys[idx],
        () => {
          if (
            this.roomState.gameGeneration !== gen ||
            !this.roomState.gameState ||
            (expectedPhase && this.roomState.gameState.phase !== expectedPhase)
          ) {
            return;
          }
          playAt(idx + 1);
        },
        true
      );
    };
    playAt(0);
  }

  private playWinOutcomeAudio(winOutcome: WinOutcome): void {
    switch (winOutcome.winner) {
      case 'ANGEL':
        audioController.playTurnNarration('angel_win', undefined, true);
        break;
      case 'TANNER':
        audioController.playTurnNarration('tanner_win_reveal', undefined, true);
        break;
      case 'VILLAGER':
        audioController.playTurnNarration('game_over_village', undefined, true);
        break;
      case 'WEREWOLF':
        audioController.playTurnNarration('game_over_werewolf', undefined, true);
        break;
      case 'COUPLE':
      case 'WHITE_WOLF':
      case 'PIED_PIPER':
      case 'CULT_LEADER':
      case 'HOODLUM':
      case 'LONE_WOLF':
      case 'ARSONIST':
        audioController.playTurnNarration('game_over_third_party', undefined, true);
        break;
      default:
        break;
    }
  }

  private applyDayVoteExecution(
    targetsToExecute: PlayerId[],
    voteSummary?: ReturnType<typeof buildVoteMetadata>
  ): void {
    if (!this.roomState.gameState) return;
    this.clearUnlockVoteNotice();
    this.dayVoteRevealCards = [];
    const { nextState, winOutcome } = executeDayVote(
      this.roomState.gameState,
      targetsToExecute.length > 0 ? targetsToExecute : null,
      voteSummary
    );
    this.roomState.gameState = nextState;

    if (winOutcome) {
      this.roomState.gameState.phase = 'GAME_OVER';
      this.roomState.timers.phase = 'GAME_OVER';
      this.pendingDayVerdict = null;
      this.clearDayTimer();
      this.clearNightIntroTimer();
      audioController.stopNightBGM();
      if (winOutcome.winner === 'ANGEL' || winOutcome.winner === 'TANNER') {
        const expectedRole = winOutcome.winner === 'ANGEL' ? 'angel' : 'tanner';
        for (const tId of targetsToExecute) {
          const p = nextState.players.find((pl) => pl.id === tId);
          if (p && !p.isAlive && p.roleId === expectedRole) {
            this.dayVoteRevealCards.push({
              playerId: p.id,
              playerName: p.name,
              seatIndex: p.seatIndex,
              roleId: expectedRole,
              losesVote: false,
              roundNumber: nextState.roundNumber,
            });
          }
        }
      }
      this.playWinOutcomeAudio(winOutcome);
    } else if (this.roomState.gameState.phase === 'HUNTER_SHOT') {
      this.enterLocalUntimedPhase('HUNTER_SHOT');
      this.pendingDayVerdict = null;
      const hunterId = this.roomState.gameState.pendingHunterShotPlayerId;
      if (hunterId) {
        this.activeLocalPlayerId = hunterId;
      }
      const hunterPlayer = hunterId
        ? nextState.players.find((pl) => pl.id === hunterId)
        : undefined;
      if (hunterPlayer && targetsToExecute.includes(hunterPlayer.id)) {
        this.dayVoteRevealCards.push({
          playerId: hunterPlayer.id,
          playerName: hunterPlayer.name,
          seatIndex: hunterPlayer.seatIndex,
          roleId: 'hunter',
          losesVote: false,
          roundNumber: nextState.roundNumber,
        });
        this.playNarrationSequence(['hunter_vote_reveal', 'hunter_shot'], 'HUNTER_SHOT');
      } else {
        audioController.playTurnNarration('hunter_shot', undefined, true);
      }
    } else if (this.roomState.gameState.phase === 'MAYOR_SUCCESSION') {
      this.enterLocalUntimedPhase('MAYOR_SUCCESSION');
      this.pendingDayVerdict = null;
      if (this.roomState.gameState.pendingMayorSuccessionPlayerId) {
        this.activeLocalPlayerId = this.roomState.gameState.pendingMayorSuccessionPlayerId;
      }
      audioController.playTurnNarration('mayor_succession', undefined, true);
    } else if (this.roomState.gameState.phase === 'LAST_ECHO_MARK') {
      this.pendingDayVerdict = null;
      this.enterLocalUntimedPhase('LAST_ECHO_MARK');
      if (this.roomState.gameState.lunarState?.lastEchoState?.activeExecutorId) {
        this.activeLocalPlayerId = this.roomState.gameState.lunarState.lastEchoState.activeExecutorId;
      }
    } else if (this.roomState.gameState.phase === 'DAY_VOTE') {
      this.pendingDayVerdict = null;
      this.enterLocalUntimedPhase('DAY_VOTE');
    } else if (this.roomState.gameState.phase === 'NIGHT') {
      // Giữ ở màn hình Ban Ngày & giữ nguyên roundNumber của ngày hiện tại cho tới khi bấm sang Đêm tiếp theo
      const currentDayRound = Math.max(1, this.roomState.gameState.roundNumber - 1);
      this.roomState.gameState.roundNumber = currentDayRound;
      this.clearDayTimer();
      this.roomState.gameState.phase = 'DAY_DISCUSS';
      this.roomState.timers.deadlineAt = null;
      this.roomState.timers.isPaused = false;
      this.roomState.timers.phase = 'DAY_DISCUSS';

      if (targetsToExecute.length === 0) {
        this.pendingDayVerdict = {
          headline: 'Không ai bị treo cổ',
          detail: '',
          isPendingNextNight: true,
        };
        audioController.playTurnNarration('day_no_execution', undefined, true);
      } else {
        const deadParts: string[] = [];
        const revealParts: string[] = [];
        const revealCards: VoteRevealCard[] = [];
        for (const tId of targetsToExecute) {
          const p = nextState.players.find((pl) => pl.id === tId);
          if (!p) continue;
          if (!p.isAlive) {
            const roleName = ROLES_BY_ID[p.roleId]?.nameVi ?? p.roleId;
            deadParts.push(
              this.roomState.settings.revealOnDeath ? `${p.name} (${roleName})` : p.name
            );
          } else if (p.roleId === 'prince') {
            revealParts.push(`${p.name} lật bài Hoàng tử thoát chết!`);
            revealCards.push({
              playerId: p.id,
              playerName: p.name,
              seatIndex: p.seatIndex,
              roleId: 'prince',
              losesVote: false,
              roundNumber: nextState.roundNumber,
            });
          } else if (p.roleId === 'village_idiot') {
            revealParts.push(`${p.name} lật bài Thằng ngốc thoát chết nhưng mất quyền bỏ phiếu!`);
            revealCards.push({
              playerId: p.id,
              playerName: p.name,
              seatIndex: p.seatIndex,
              roleId: 'village_idiot',
              losesVote: true,
              roundNumber: nextState.roundNumber,
            });
          }
        }

        const headline =
          deadParts.length > 0
            ? `${deadParts.join(', ')} đã bị treo cổ`
            : revealParts.length > 0
              ? 'Lật bài thoát chết!'
              : 'Không ai bị treo cổ';

        this.pendingDayVerdict = {
          headline,
          detail: revealParts.join(' '),
          isPendingNextNight: true,
          ...(revealCards.length > 0 ? { reveals: revealCards } : {}),
        };

        const narrationQueue: string[] = [];
        for (const card of revealCards) {
          narrationQueue.push(
            card.roleId === 'prince' ? 'day_prince_reveal' : 'day_village_idiot_reveal'
          );
        }
        if (deadParts.length > 0) {
          narrationQueue.push('day_execution');
        } else if (revealCards.length === 0) {
          narrationQueue.push('day_no_execution');
        }
        this.playNarrationSequence(narrationQueue, 'DAY_DISCUSS');
      }
    }

    this.emitState();
  }

  public async proceedToNextNight(): Promise<void> {
    if (this.isGamePaused('proceedToNextNight')) return;
    if (!this.roomState.gameState) return;
    this.clearUnlockVoteNotice();
    this.pendingDayVerdict = null;
    this.roomState.gameState.roundNumber += 1;
    this.roomState.gameState.phase = 'NIGHT';
    this.startNewLocalNight();
    this.emitState();
  }

  public async submitPublicHandVotes(rawTallies: Record<PlayerId, number>): Promise<void> {
    if (this.isGamePaused('submitPublicHandVotes')) return;
    if (!this.roomState.gameState) return;
    if (this.pendingDayVerdict?.isPendingNextNight) return;
    const gameState = this.roomState.gameState;
    const phase = gameState.phase;
    if (
      phase !== 'DAY_MAYOR_ELECTION' &&
      phase !== 'DAY_DISCUSS' &&
      phase !== 'DAY_VOTE' &&
      phase !== 'DAY_RUNOFF'
    ) {
      return;
    }
    if (this.dayTimerInterval) {
      clearInterval(this.dayTimerInterval);
      this.dayTimerInterval = null;
    }

    const isRunoff = phase === 'DAY_RUNOFF';
    const runoffSet =
      isRunoff && gameState.dayState?.runoffCandidates?.length
        ? new Set(gameState.dayState.runoffCandidates)
        : null;

    const sanitizedTallies: Record<PlayerId, number> = {};
    let totalVotesCast = 0;

    for (const player of gameState.players) {
      if (!player.isAlive) continue;
      if (runoffSet && !runoffSet.has(player.id)) continue;
      const rawCount = rawTallies[player.id] ?? 0;
      const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;
      if (count > 0) {
        sanitizedTallies[player.id] = count;
        totalVotesCast += count;
      }
    }

    if (phase === 'DAY_MAYOR_ELECTION') {
      const livingCount = gameState.players.filter((p) => p.isAlive).length;
      const abstainCount = Math.max(0, livingCount - totalVotesCast);
      this.roomState.lastVoteTally = { tallies: sanitizedTallies, abstainCount };

      const sorted = Object.entries(sanitizedTallies).sort((a, b) => b[1] - a[1]);
      if (sorted.length > 0) {
        const highest = sorted[0][1];
        const top = sorted.filter((entry) => entry[1] === highest);
        if (top.length === 1) {
          const winnerId = top[0][0];
          const mayor = gameState.players.find((p) => p.id === winnerId);
          if (mayor) {
            gameState.mayorId = winnerId;
            mayor.voteWeight = 2;
            appendMatchEvent(gameState, {
              roundNumber: gameState.roundNumber,
              stage: 'DAY_VOTE',
              actionType: 'MAYOR_ELECTED',
              visibility: 'PUBLIC',
              actor: null,
              targets: [snapshotPlayer(mayor)],
              outcome: 'SUCCESS',
              metadata: {
                vote: buildVoteMetadata(gameState, 'MAYOR', {
                  tallies: sanitizedTallies,
                  abstainCount,
                }),
              },
            });
          }
        } else {
          const tiedIds = top.map((c) => c[0]);
          const winnerIndex = Math.floor(Math.random() * top.length);
          const winnerId = top[winnerIndex][0];
          const mayor = gameState.players.find((p) => p.id === winnerId);
          if (mayor) {
            gameState.mayorId = winnerId;
            mayor.voteWeight = 2;
            gameState.historyLogs.push(
              `Hòa phiếu bầu Trưởng làng, chọn ngẫu nhiên (${mayor.name}) đắc cử Trưởng làng với quyền lực 2 phiếu!`
            );
            appendMatchEvent(gameState, {
              roundNumber: gameState.roundNumber,
              stage: 'DAY_VOTE',
              actionType: 'MAYOR_ELECTED',
              visibility: 'PUBLIC',
              actor: null,
              targets: [snapshotPlayer(mayor)],
              outcome: 'SUCCESS',
              metadata: {
                vote: buildVoteMetadata(
                  gameState,
                  'MAYOR',
                  { tallies: sanitizedTallies, abstainCount },
                  { tiedIds }
                ),
              },
            });
          }
        }
      } else {
        appendMatchEvent(gameState, {
          roundNumber: gameState.roundNumber,
          stage: 'DAY_VOTE',
          actionType: 'MAYOR_TIE',
          visibility: 'PUBLIC',
          actor: null,
          targets: [],
          outcome: 'NO_EFFECT',
        });
      }

      gameState.phase = 'DAY_DISCUSS';
      this.startLocalDayTimer();
      this.emitState();
      return;
    }

    const voteKind = isRunoff ? 'RUNOFF' : 'DAY';
    const totalPossibleWeight = gameState.players
      .filter((p) => p.isAlive && getEffectiveVoterWeight(gameState, p) > 0)
      .reduce((sum, p) => sum + getEffectiveVoterWeight(gameState, p), 0);
    const abstainCount = Math.max(0, totalPossibleWeight - totalVotesCast);

    if (!isRunoff) {
      const penaltyVotes = gameState.lunarState?.todayPenaltyVotes ?? {};
      for (const [targetId, penaltyCount] of Object.entries(penaltyVotes)) {
        if (penaltyCount > 0 && gameState.players.some((p) => p.id === targetId && p.isAlive)) {
          sanitizedTallies[targetId] = (sanitizedTallies[targetId] ?? 0) + penaltyCount;
        }
      }
    }

    this.roomState.lastVoteTally = { tallies: sanitizedTallies, abstainCount };

    const sorted = Object.entries(sanitizedTallies).sort((a, b) => b[1] - a[1]);
    let targetsToExecute: PlayerId[] = [];
    let voteSummary: ReturnType<typeof buildVoteMetadata> | undefined;

    if (sorted.length === 0) {
      appendMatchEvent(gameState, {
        roundNumber: gameState.roundNumber,
        stage: 'DAY_VOTE',
        actionType: 'VOTE_TALLY',
        visibility: 'PUBLIC',
        actor: null,
        targets: [],
        outcome: 'NO_EFFECT',
        metadata: {
          vote: buildVoteMetadata(gameState, voteKind, { tallies: {}, abstainCount }),
        },
      });
    } else {
      const highestWeight = sorted[0][1];
      const topCandidates = sorted.filter((entry) => entry[1] === highestWeight);

      if (topCandidates.length === 1) {
        const targetId = topCandidates[0][0];
        const targetPlayer = gameState.players.find((p) => p.id === targetId);
        // Luôn yêu cầu quá bán (> livingCount / 2) khi treo cổ
        const livingCount = gameState.players.filter((p) => p.isAlive).length;
        const threshold = Math.floor(livingCount / 2);
        if (highestWeight <= livingCount / 2) {
          appendMatchEvent(gameState, {
            roundNumber: gameState.roundNumber,
            stage: 'DAY_VOTE',
            actionType: 'VOTE_TALLY',
            visibility: 'PUBLIC',
            actor: null,
            targets: targetPlayer ? [snapshotPlayer(targetPlayer)] : [],
            outcome: 'BELOW_MAJORITY',
            metadata: {
              vote: buildVoteMetadata(
                gameState,
                voteKind,
                { tallies: sanitizedTallies, abstainCount },
                { majorityThreshold: threshold }
              ),
            },
          });
          this.applyDayVoteExecution([]);
          return;
        }

        targetsToExecute = [targetId];

        if (!isRunoff && gameState.doubleVoteDay && sorted.length > 1) {
          targetsToExecute.push(sorted[1][0]);
        }
        voteSummary = buildVoteMetadata(
          gameState,
          voteKind,
          { tallies: sanitizedTallies, abstainCount }
        );
      } else if (!isRunoff && this.roomState.settings.tieVoteMode === 'RUNOFF') {
        const candidateIds = topCandidates.map((c) => c[0]);
        const tiedPlayers = candidateIds
          .map((id) => gameState.players.find((p) => p.id === id))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
          .map((p) => snapshotPlayer(p));
        gameState.phase = 'DAY_RUNOFF';
        if (!gameState.dayState) {
          gameState.dayState = {
            discussionSecondsRemaining: 180,
            voteLockRemainingSeconds: 0,
            voteLocked: false,
            isPaused: false,
            extensionsUsed: 0,
            ballots: {},
          };
        }
        gameState.dayState.runoffCandidates = candidateIds;
        gameState.dayState.runoffBallots = {};
        appendMatchEvent(gameState, {
          roundNumber: gameState.roundNumber,
          stage: 'DAY_VOTE',
          actionType: 'VOTE_TALLY',
          visibility: 'PUBLIC',
          actor: null,
          targets: tiedPlayers,
          outcome: 'TIED_RUNOFF',
          metadata: {
            vote: buildVoteMetadata(
              gameState,
              'DAY',
              { tallies: sanitizedTallies, abstainCount },
              { tiedIds: candidateIds }
            ),
          },
        });
        this.clearUnlockVoteNotice();
        this.roomState.timers.phase = 'DAY_RUNOFF';
        this.startLocalDayTimer(false, 30);
        this.emitState();
        return;
      } else {
        const tiedIds = topCandidates.map((c) => c[0]);
        const tiedPlayers = tiedIds
          .map((id) => gameState.players.find((p) => p.id === id))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
          .map((p) => snapshotPlayer(p));
        appendMatchEvent(gameState, {
          roundNumber: gameState.roundNumber,
          stage: 'DAY_VOTE',
          actionType: 'VOTE_TALLY',
          visibility: 'PUBLIC',
          actor: null,
          targets: tiedPlayers,
          outcome: 'TIED_ESCAPE',
          metadata: {
            vote: buildVoteMetadata(
              gameState,
              voteKind,
              { tallies: sanitizedTallies, abstainCount },
              { tiedIds }
            ),
          },
        });
      }
    }

    this.applyDayVoteExecution(targetsToExecute, voteSummary);
  }

  public async hostPause(): Promise<void> {
    const planResult = Effect.runSync(
      Effect.result(
        planPauseEffect({
          isHost: true,
          hasActiveGame: Boolean(this.roomState.gameState),
          phase: this.roomState.gameState?.phase,
          isPaused: this.roomState.timers.isPaused,
          now: Date.now(),
          deadlineAt: this.roomState.timers.deadlineAt,
          nightIntroUntil: this.nightIntroUntil,
        })
      )
    );
    if (Result.isFailure(planResult)) {
      return;
    }

    const plan = planResult.success;
    this.roomState.timers.isPaused = true;
    this.roomState.timers.pausedAt = plan.pausedAt;
    this.roomState.timers.remainingBeforePause = plan.remainingBeforePause;
    if (this.roomState.gameState?.dayState) {
      this.roomState.gameState.dayState.isPaused = true;
    }

    audioController.setPlaybackContext({
      phase: this.roomState.gameState?.phase ?? null,
      isPaused: true,
    });

    if (
      (plan.remainingNightIntroMs !== undefined && plan.remainingNightIntroMs > 0) ||
      (!this.nightIntroAudioDone && this.nightIntroUntil !== null)
    ) {
      this.nightIntroRemainingMs = Math.max(
        this.nightIntroAudioDone ? 500 : 3500,
        plan.remainingNightIntroMs ?? 0
      );
      this.clearNightIntroTimer();
    } else {
      this.clearLocalNightTurnTimer();
    }

    this.clearSeanceTimer();
    this.clearLastEchoTimer();
    this.emitState();
  }

  public async hostResume(): Promise<void> {
    const now = Date.now();
    const planResult = Effect.runSync(
      Effect.result(
        planResumeEffect({
          isHost: true,
          hasActiveGame: Boolean(this.roomState.gameState),
          phase: this.roomState.gameState?.phase,
          isPaused: this.roomState.timers.isPaused,
          now,
          gracePeriodMs: 0,
          remainingBeforePause: this.roomState.timers.remainingBeforePause,
          remainingNightIntroMs: this.nightIntroRemainingMs,
        })
      )
    );
    if (Result.isFailure(planResult)) {
      return;
    }

    const plan = planResult.success;
    this.roomState.timers.isPaused = false;
    this.roomState.timers.pausedAt = undefined;
    this.roomState.timers.remainingBeforePause = undefined;
    this.roomState.timers.deadlineAt = plan.deadlineAt;
    if (this.roomState.gameState?.dayState) {
      this.roomState.gameState.dayState.isPaused = false;
    }

    const phase = this.roomState.gameState?.phase;
    if (
      (phase === 'DAY_DISCUSS' || phase === 'DAY_MAYOR_ELECTION' || phase === 'DAY_RUNOFF') &&
      this.dayTimerInterval === null &&
      !this.pendingDayVerdict?.isPendingNextNight
    ) {
      this.startLocalDayTimer(true, undefined, true);
    } else if (phase === 'NIGHT') {
      if (this.nightIntroRemainingMs !== null && this.nightIntroRemainingMs > 0) {
        const remainingIntro = this.nightIntroRemainingMs;
        this.nightIntroRemainingMs = null;
        const seq = this.nightIntroSeq;
        this.nightIntroUntil = now + remainingIntro;
        if (!this.nightIntroAudioDone) {
          if (typeof window !== 'undefined') {
            this.nightIntroTimer = setTimeout(
              () => this.finishNightIntroAndAnnounceFirstTurn(seq),
              remainingIntro + 3000
            );
          }
        } else {
          this.nightIntroTimer = setTimeout(
            () => this.finishNightIntroAndAnnounceFirstTurn(seq),
            remainingIntro
          );
        }
      } else if (plan.deadlineAt !== null) {
        this.startLocalNightTurnTimer(Math.max(250, plan.deadlineAt - now));
      }
    } else if (phase === 'LUNAR_SEANCE' || phase === 'LAST_ECHO_MARK') {
      this.roomState.timers.deadlineAt = null;
      this.roomState.timers.isPaused = false;
    }

    audioController.setPlaybackContext({
      phase: this.roomState.gameState?.phase ?? null,
      isPaused: false,
    });

    this.emitState();
  }

  public async hostUnlockVote(): Promise<void> {
    if (this.isGamePaused('hostUnlockVote')) return;
    const gameState = this.roomState.gameState;
    if (
      !gameState ||
      this.pendingDayVerdict?.isPendingNextNight ||
      gameState.phase !== 'DAY_DISCUSS' ||
      !gameState.dayState?.voteLocked
    ) {
      return;
    }
    gameState.dayState.voteLocked = false;
    gameState.dayState.voteLockRemainingSeconds = 0;
    this.roomState.timers.voteLockDeadlineAt = undefined;
    this.roomState.timers.remainingVoteLockMs = undefined;
    const unlockNotice = 'Quản trò đã mở hòm phiếu sớm!';
    if (!this.roomState.publicHistoryLogs.includes(unlockNotice)) {
      this.roomState.publicHistoryLogs.push(unlockNotice);
    }
    audioController.playTurnNarration('day_vote', undefined, true);
    this.emitState();
  }

  public async hostExtendTime(): Promise<void> {
    if (!this.roomState.gameState?.dayState) return;
    const ext = this.roomState.gameState.dayState.extensionsUsed;
    if (ext >= 2) return;
    this.roomState.gameState.dayState.extensionsUsed += 1;
    if (this.roomState.timers.isPaused && this.roomState.timers.remainingBeforePause !== undefined) {
      this.roomState.timers.remainingBeforePause += 30 * 1000;
    }
    if (this.roomState.timers.deadlineAt) {
      this.roomState.timers.deadlineAt += 30 * 1000;
    }
    this.emitState();
  }

  public async hostEmergencyEliminate(targetPlayerId: PlayerId): Promise<void> {
    if (!this.roomState.gameState) return;
    const prevPhase = this.roomState.gameState.phase;
    const prevLastEchoExecutorId =
      this.roomState.gameState.lunarState?.lastEchoState?.activeExecutorId ?? null;
    const p = this.roomState.gameState.players.find((pl) => pl.id === targetPlayerId);
    if (p && p.isAlive) {
      const { nextState, winOutcome } = executeEmergencyEliminate(
        this.roomState.gameState,
        targetPlayerId
      );
      this.roomState.gameState = nextState;

      if (this.roomState.gameState.phase !== 'LUNAR_SEANCE') {
        this.clearSeanceTimer();
      }
      if (this.roomState.gameState.phase !== 'LAST_ECHO_MARK') {
        this.clearLastEchoTimer();
      }

      if (winOutcome || this.roomState.gameState.phase === 'GAME_OVER') {
        this.roomState.timers.phase = 'GAME_OVER';
        this.roomState.timers.isPaused = false;
        this.roomState.timers.pausedAt = undefined;
        this.roomState.timers.remainingBeforePause = undefined;
        this.nightIntroSeq += 1;
        this.nightIntroAudioDone = false;
        this.nightIntroRemainingMs = null;
        this.pendingDayVerdict = null;
        this.dayVoteRevealCards = [];
        this.clearUnlockVoteNotice();
        this.clearDayTimer();
        this.clearNightIntroTimer();
        audioController.stopNightBGM();
        if (winOutcome) {
          this.playWinOutcomeAudio(winOutcome);
        }
      } else if (this.roomState.gameState.phase === 'HUNTER_SHOT') {
        this.enterLocalUntimedPhase('HUNTER_SHOT');
        this.pendingDayVerdict = null;
        this.clearUnlockVoteNotice();
        if (this.roomState.gameState.pendingHunterShotPlayerId) {
          this.activeLocalPlayerId = this.roomState.gameState.pendingHunterShotPlayerId;
        }
      } else if (this.roomState.gameState.phase === 'MAYOR_SUCCESSION') {
        this.enterLocalUntimedPhase('MAYOR_SUCCESSION');
        this.pendingDayVerdict = null;
        this.clearUnlockVoteNotice();
        if (this.roomState.gameState.pendingMayorSuccessionPlayerId) {
          this.activeLocalPlayerId = this.roomState.gameState.pendingMayorSuccessionPlayerId;
        }
      } else if (this.roomState.gameState.phase === 'LAST_ECHO_MARK') {
        const nextExecutorId =
          this.roomState.gameState.lunarState?.lastEchoState?.activeExecutorId ?? null;
        if (nextExecutorId) {
          this.activeLocalPlayerId = nextExecutorId;
        }
        if (nextExecutorId !== prevLastEchoExecutorId) {
          this.enterLocalUntimedPhase('LAST_ECHO_MARK');
        }
      } else if (
        prevPhase === 'LUNAR_SEANCE' &&
        this.roomState.gameState.phase === 'DAY_DISCUSS'
      ) {
        this.startLocalDayTimer();
      } else if (this.roomState.gameState.phase !== 'DAY_DISCUSS') {
        this.clearUnlockVoteNotice();
      }

      if (this.roomState.gameState.phase === 'NIGHT') {
        if (prevPhase === 'LAST_ECHO_MARK') {
          this.startNewLocalNight();
        } else {
          const aliveIds = new Set(
            this.roomState.gameState.players.filter((pl) => pl.isAlive).map((pl) => pl.id)
          );
          if (!this.activeLocalPlayerId || !aliveIds.has(this.activeLocalPlayerId)) {
            const currentTurn = this.roomState.nightTurnPlan[this.roomState.currentNightTurnIndex];
            const nextTurnActor = currentTurn?.activePlayerIds.find((id) => aliveIds.has(id));
            this.activeLocalPlayerId = nextTurnActor ?? Array.from(aliveIds)[0];
          }
        }
      }
    }
    this.emitState();
  }

  private resetRoomToLobby(): void {
    this.nightIntroSeq += 1;
    this.nightIntroAudioDone = false;
    this.clearNightIntroTimer();
    this.clearDayTimer();
    this.clearSeanceTimer();
    this.clearLastEchoTimer();
    audioController.stopAll();

    this.roomState.gameState = null;
    this.roomState.gameGeneration += 1;
    for (const p of this.roomState.players.values()) {
      p.isAlive = true;
    }

    this.roomState.currentNightTurnIndex = 0;
    this.roomState.nightTurnPlan = [];
    this.roomState.nightActionsAccumulator = {};
    this.roomState.nightActionAcks.clear();
    this.roomState.currentNightSeed = undefined;
    this.roomState.publicHistoryLogs = [];
    this.roomState.seerInvestigationResult = undefined;
    this.roomState.sorcererInvestigationResult = undefined;
    this.roomState.auraInvestigationResult = undefined;
    this.roomState.foxInvestigationResult = undefined;
    this.roomState.piInvestigationResult = undefined;
    this.roomState.mediumInvestigationResult = undefined;
    this.roomState.lastVoteTally = undefined;
    this.roomState.timers = {
      timerId: null,
      deadlineAt: null,
      serverCutoffAt: null,
      isPaused: false,
      phase: 'LOBBY',
    };

    this.pendingDayVerdict = null;
    this.dayVoteRevealCards = [];
    this.nightIntroUntil = null;
    this.nightIntroRemainingMs = null;
    const playersList = Array.from(this.roomState.players.values()).sort(
      (a, b) => a.seatIndex - b.seatIndex
    );
    this.activeLocalPlayerId = this.roomState.host.playerId ?? playersList[0]?.id;

    this.state.postGameView = null;
    this.state.privateView = null;
    this.emitState(true);
  }

  public async sendPriestAction(
    targetPlayerId: PlayerId,
    claimedActorId?: PlayerId
  ): Promise<{ hitWolf: boolean; killedPlayerId: PlayerId }> {
    if (this.isGamePaused('sendPriestAction')) {
      throw new Error('Ván đấu đang tạm dừng.');
    }
    const gameState = this.roomState.gameState;
    if (!gameState || gameState.phase !== 'DAY_DISCUSS') {
      throw new Error('Chỉ có thể dùng Nước Thánh trong giờ thảo luận ban ngày.');
    }
    if (gameState.priestUsed || gameState.villagePowerStripped) {
      throw new Error('Thao tác không hợp lệ.');
    }

    const actorId = claimedActorId ?? this.activeLocalPlayerId;
    const actor = actorId ? gameState.players.find((p) => p.id === actorId) : undefined;
    const effectiveActorRole =
      actor && actor.roleId === 'drunk' && gameState.roundNumber >= 3 && actor.drunkRealRoleId
        ? actor.drunkRealRoleId
        : actor?.roleId;

    // Chống bấm thử ở chế độ 1 máy: báo trung tính tuyệt đối không lộ ai là Mục sư
    if (!actor || !actor.isAlive || effectiveActorRole !== 'priest') {
      throw new Error('Thao tác không hợp lệ.');
    }

    const { nextState, hitWolf, killedPlayerId, winOutcome } = executePriestHolyWater(
      gameState,
      actor.id,
      targetPlayerId
    );
    this.roomState.gameState = nextState;

    if (winOutcome || this.roomState.gameState.phase === 'GAME_OVER') {
      this.roomState.timers.phase = 'GAME_OVER';
      this.pendingDayVerdict = null;
      this.clearUnlockVoteNotice();
      this.clearDayTimer();
      this.clearNightIntroTimer();
      audioController.stopNightBGM();
      if (winOutcome) {
        this.playWinOutcomeAudio(winOutcome);
      }
    } else if (this.roomState.gameState.phase === 'HUNTER_SHOT') {
      this.enterLocalUntimedPhase('HUNTER_SHOT');
      this.pendingDayVerdict = null;
      this.clearUnlockVoteNotice();
      if (this.roomState.gameState.pendingHunterShotPlayerId) {
        this.activeLocalPlayerId = this.roomState.gameState.pendingHunterShotPlayerId;
      }
      audioController.playTurnNarration(hitWolf ? 'day_priest_hit' : 'day_priest_backfire', undefined, true);
    } else if (this.roomState.gameState.phase === 'MAYOR_SUCCESSION') {
      this.enterLocalUntimedPhase('MAYOR_SUCCESSION');
      this.pendingDayVerdict = null;
      this.clearUnlockVoteNotice();
      if (this.roomState.gameState.pendingMayorSuccessionPlayerId) {
        this.activeLocalPlayerId = this.roomState.gameState.pendingMayorSuccessionPlayerId;
      }
      audioController.playTurnNarration(hitWolf ? 'day_priest_hit' : 'day_priest_backfire', undefined, true);
    } else {
      audioController.playTurnNarration(hitWolf ? 'day_priest_hit' : 'day_priest_backfire', undefined, true);
    }

    this.emitState(true);
    return { hitWolf, killedPlayerId };
  }

  public async sendAlphaWolfHowl(claimedActorId?: PlayerId): Promise<{ activated: boolean }> {
    if (this.isGamePaused('sendAlphaWolfHowl')) {
      throw new Error('Ván đấu đang tạm dừng.');
    }
    const gameState = this.roomState.gameState;
    if (!gameState || (gameState.phase !== 'DAY_DISCUSS' && gameState.phase !== 'DAY_VOTE')) {
      throw new Error('Chỉ có thể thực hiện thao tác này trong pha ban ngày.');
    }

    const actorId = claimedActorId ?? this.activeLocalPlayerId;
    const actor = actorId ? gameState.players.find((p) => p.id === actorId) : undefined;
    const effectiveActorRole =
      actor && actor.roleId === 'drunk' && gameState.roundNumber >= 3 && actor.drunkRealRoleId
        ? actor.drunkRealRoleId
        : actor?.roleId;

    if (!actor || !actor.isAlive || effectiveActorRole !== 'alpha_wolf') {
      throw new Error('Thao tác không hợp lệ.');
    }

    const executeAlphaWolfHowlFn = (
      gameEngine as typeof gameEngine & {
        executeAlphaWolfHowl?: (
          state: typeof gameState,
          id: PlayerId
        ) => { nextState: typeof gameState };
      }
    ).executeAlphaWolfHowl;
    if (typeof executeAlphaWolfHowlFn !== 'function') {
      throw new Error('Thao tác chưa khả dụng.');
    }

    const { nextState } = executeAlphaWolfHowlFn(gameState, actor.id);
    this.roomState.gameState = nextState;
    this.emitState(true);
    return { activated: true };
  }

  public async hostRematch(): Promise<void> {
    this.resetRoomToLobby();
  }

  public async abortGameToLobby(): Promise<void> {
    this.resetRoomToLobby();
  }

  public async endGameToSummary(): Promise<void> {
    this.nightIntroSeq += 1;
    this.nightIntroAudioDone = false;
    this.clearNightIntroTimer();
    this.clearDayTimer();
    this.clearSeanceTimer();
    this.clearLastEchoTimer();
    this.clearUnlockVoteNotice();
    audioController.stopNightBGM();
    this.pendingDayVerdict = null;
    this.dayVoteRevealCards = [];
    this.nightIntroUntil = null;
    this.nightIntroRemainingMs = null;
    this.roomState.timers.isPaused = false;
    this.roomState.timers.pausedAt = undefined;
    this.roomState.timers.remainingBeforePause = undefined;

    if (this.roomState.gameState) {
      const hasWinEvent = (this.roomState.gameState.eventLog ?? []).some(
        (e) => e.actionType === 'WIN'
      );
      this.roomState.gameState.phase = 'GAME_OVER';
      this.roomState.timers.phase = 'GAME_OVER';
      if (!hasWinEvent) {
        recordWinOutcomeEvent(
          this.roomState.gameState,
          {
            winner: 'DRAW',
            reason: 'Quản trò đã kết thúc ván chơi.',
            winningPlayerIds: [],
          },
          this.roomState.gameState.roundNumber
        );
      }
    }
    this.emitState(true);
  }

  public async hostCloseRoom(): Promise<void> {
    await this.leaveRoom();
  }

  public setReactionHandler(handler: ((evt: RoomReactionEventPayload) => void) | null): void {
    this.reactionCallback = handler;
  }

  public async hostSetReactionsEnabled(enabled: boolean): Promise<{ reactionsDisabled: boolean }> {
    this.roomState.reactionsDisabled = !enabled;
    this.emitState(true);
    return { reactionsDisabled: this.roomState.reactionsDisabled };
  }

  public async sendReaction(payload: {
    kind: RoomReactionKind;
    emoji?: string;
    memeId?: string;
    customEmojiId?: string;
    effect?: ReactionEffectStyle;
  }): Promise<{ cooldownUntil: number }> {
    if (this.roomState.reactionsDisabled) {
      throw new Error('Quản trò đã tạm tắt phản ứng vui trong phòng.');
    }
    if (this.roomState.timers.isPaused || this.roomState.gameState?.dayState?.isPaused) {
      throw new Error('Ván đấu đang tạm dừng, không thể thả phản ứng.');
    }
    const phase = this.roomState.gameState?.phase ?? 'LOBBY';
    if (phase === 'FIRST_NIGHT_SETUP' || phase === 'NIGHT') {
      throw new Error('Không thể thả phản ứng vào ban đêm.');
    }

    const activePlayer = this.activeLocalPlayerId
      ? this.roomState.players.get(this.activeLocalPlayerId)
      : undefined;
    const senderId: PlayerId = activePlayer?.id ?? 'host';
    const senderName = activePlayer?.name ?? 'Quản trò';
    const seatIndex = activePlayer ? activePlayer.seatIndex : null;
    const reactionEffect = isValidReactionEffect(payload.effect) ? payload.effect : undefined;

    const now = Date.now();
    if (payload.kind === 'EMOJI') {
      const emoji = typeof payload.emoji === 'string' ? payload.emoji.trim() : '';
      if (!emoji || !isSingleValidEmoji(emoji)) {
        throw new Error('Chỉ chấp nhận một biểu tượng cảm xúc hợp lệ.');
      }
      this.reactionCallback?.({
        id: `local_${now}_${Math.random().toString(36).slice(2, 8)}`,
        senderId,
        senderName,
        seatIndex,
        kind: 'EMOJI',
        emoji,
        ...(reactionEffect !== undefined ? { effect: reactionEffect } : {}),
        createdAt: now,
      });
      return { cooldownUntil: now + 3_000 };
    }

    if (payload.kind === 'CUSTOM_EMOJI') {
      const customEmojiId =
        typeof payload.customEmojiId === 'string' ? payload.customEmojiId.trim() : '';
      const customEmoji = customEmojiId ? getCustomEmojiById(customEmojiId) : undefined;
      if (!customEmoji) {
        throw new Error('Sticker không hợp lệ hoặc không có trong danh sách.');
      }
      this.reactionCallback?.({
        id: `local_${now}_${Math.random().toString(36).slice(2, 8)}`,
        senderId,
        senderName,
        seatIndex,
        kind: 'CUSTOM_EMOJI',
        customEmojiId: customEmoji.id,
        label: customEmoji.title,
        imageUrl: customEmoji.url,
        ...(reactionEffect !== undefined ? { effect: reactionEffect } : {}),
        createdAt: now,
      });
      return { cooldownUntil: now + 3_000 };
    }

    const memeId = typeof payload.memeId === 'string' ? payload.memeId.trim() : '';
    const meme = memeId ? getMemeSoundById(memeId) : undefined;
    if (!meme) {
      throw new Error('Âm thanh meme không hợp lệ hoặc không tồn tại.');
    }
    this.reactionCallback?.({
      id: `local_${now}_${Math.random().toString(36).slice(2, 8)}`,
      senderId,
      senderName,
      seatIndex,
      kind: 'MEME',
      memeId: meme.id,
      emoji: meme.emoji,
      label: meme.label,
      audioKey: meme.audioKey,
      ...(reactionEffect !== undefined ? { effect: reactionEffect } : {}),
      createdAt: now,
    });
    return { cooldownUntil: now + 8_000 };
  }

  public clearRoomClosedNotice(): void {
    this.state = { ...this.state, roomClosedNotice: null };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // ignore listener errors
      }
    }
  }
}
