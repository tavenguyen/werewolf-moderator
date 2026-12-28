import type {
  HostBoardView,
  PlayerPrivateView,
  PostGameView,
  PublicRoomSummary,
  PublicRoomView,
  RoomReactionEventPayload,
  RoomReactionKind,
  TimerSnapshotPayload,
} from '../server/types';
import type { GamePhase, PlayerId, RoomSettings, SeanceQuestionId } from '../engine/types';
import type { ReactionEffectStyle } from '../audio/memeSoundboard';

export interface FloatingReactionBurst {
  id: string;
  event: RoomReactionEventPayload;
  effect: ReactionEffectStyle;
  seed: number;
}

export type DeviceMode = 'SINGLE_DEVICE' | 'MULTI_DEVICE';
export type HostMode = 'CENTER_BOARD' | 'PLAYER_HOST';

export type ResumeFailureReason =
  | 'NO_SESSION'
  | 'ROOM_NOT_FOUND'
  | 'INVALID_TOKEN'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'CANCELLED'
  | 'UNKNOWN';

export type ResumeSessionResult =
  | { ok: true }
  | { ok: false; reason: ResumeFailureReason; message?: string };

export interface GameSessionState {
  roomCode: string;
  deviceMode: DeviceMode;
  hostMode: HostMode;
  isHost: boolean;
  playerId?: PlayerId;
  mySeatIndex?: number;
  publicView: PublicRoomView | null;
  privateView: PlayerPrivateView | null;
  hostView: HostBoardView | null;
  postGameView: PostGameView | null;
  timerSnapshot: TimerSnapshotPayload | null;
  serverClockOffsetMs?: number;
  onlineCount: number | null;
  isConnected: boolean;
  isConnecting: boolean;
  error?: { code: string; message: string } | null;
  roomClosedNotice?: string | null;
  hostTransferredNotice?: { newHostPlayerId: PlayerId; newHostName: string; message: string } | null;
  pendingReclaimRequests?: Array<{
    requestId: string;
    playerId: PlayerId;
    name: string;
    seatIndex: number;
    expiresAt: number;
  }>;
}

export interface CreateRoomOptions {
  isPlayer: boolean;
  username?: string;
  deviceMode?: DeviceMode;
  hostMode?: HostMode;
  initialPlayerCount?: number;
  password?: string;
}

export interface NightActionInput {
  targetId?: PlayerId | null;
  target1?: PlayerId;
  target2?: PlayerId;
  targetIds?: PlayerId[];
  heal?: boolean;
  healTargetId?: PlayerId | null;
  poisonTargetId?: PlayerId | null;
  isSkip?: boolean;
  curseTargetId?: PlayerId | null;
  activate?: boolean;
  mode?: 'DOUSE' | 'IGNITE' | 'CLEANSE' | 'SUSTAIN' | 'POISON';
  steerDirection?: 'LEFT' | 'RIGHT';
  patrolTargetId?: PlayerId | null;
}

export interface GameSessionAdapter {
  getState(): GameSessionState;
  subscribe(listener: (state: GameSessionState) => void): () => void;

  createRoom(options: CreateRoomOptions): Promise<{ roomCode: string }>;
  joinRoom(
    roomCode: string,
    username: string,
    options?: { password?: string; inviteToken?: string }
  ): Promise<{ playerId: PlayerId; seatIndex: number }>;
  fetchRoomList?(): Promise<PublicRoomSummary[]>;
  resumeSession(): Promise<boolean>;
  resumeSessionWithResult?(): Promise<ResumeSessionResult>;
  hasRecoverableSession?(): boolean;
  connectPresence?(): void;
  leaveRoom(): Promise<void>;
  issueReclaimTicket?(targetPlayerId: PlayerId): Promise<{ ticket: string; expiresAt: number }>;
  reclaimSeat?(
    roomCode: string,
    ticket: string
  ): Promise<{ playerId: PlayerId; seatIndex: number; name: string }>;
  requestSeatReclaim?(
    roomCode: string,
    username: string
  ): Promise<{ requestId: string; seatIndex: number; name: string; expiresAt: number }>;
  resolveSeatReclaim?(
    requestId: string,
    approve: boolean
  ): Promise<{ resolved: boolean; approved: boolean }>;
  forceReconnect?(): Promise<ResumeSessionResult>;

  updateSettings(settings: Partial<RoomSettings>): Promise<void>;
  startGame(customRoleIds?: string[]): Promise<void>;
  confirmRoleReveal?(): Promise<void>;
  startFirstNight?(): Promise<void>;

  sendNightAction(roleId: string, action: NightActionInput): Promise<void>;
  sendWolfDraft?(targetPlayerId: PlayerId | null): Promise<void>;
  confirmWolfPackFinal?(): Promise<void>;
  sendDayVote(targetPlayerId: PlayerId | null): Promise<void>;
  sendPriestAction?(
    targetPlayerId: PlayerId,
    claimedActorId?: PlayerId
  ): Promise<{ hitWolf: boolean; killedPlayerId: PlayerId }>;
  sendAlphaWolfHowl?(claimedActorId?: PlayerId): Promise<{ activated: boolean }>;
  sendHunterShot(targetPlayerId: PlayerId | null): Promise<void>;
  sendMayorTransfer(successorPlayerId: PlayerId | null): Promise<void>;
  sendMayorElect(candidateId: PlayerId | null): Promise<void>;
  sendSeancePickQuestion?(questionId: SeanceQuestionId): Promise<void>;
  sendSeanceAnswer?(answer: 'YES' | 'NO'): Promise<void>;
  sendLastEchoTarget?(targetPlayerId: PlayerId | null): Promise<void>;
  sendRetributionPickTarget?(targetPlayerId: PlayerId): Promise<void>;
  sendRetributionGuarantee?(guarantorPlayerId?: PlayerId): Promise<void>;
  sendNightmarePoint?(targetPlayerId: PlayerId | null): Promise<void>;
  finalizePublicVote(): Promise<void>;

  hostPause(): Promise<void>;
  hostResume(): Promise<void>;
  hostExtendTime(): Promise<void>;
  hostUnlockVote?(): Promise<void>;
  hostSkipNightTurn?(): Promise<void>;
  hostSkipSpecialPhase?(params: {
    expectedPhase: GamePhase;
    expectedActorId?: PlayerId | null;
  }): Promise<void>;
  hostEmergencyEliminate(targetPlayerId: PlayerId): Promise<void>;
  hostRematch(): Promise<void>;
  abortGameToLobby(): Promise<void>;
  endGameToSummary(): Promise<void>;
  hostCloseRoom(): Promise<void>;
  hostSetLobbyLocked?(locked: boolean): Promise<void>;
  sendReaction?(payload: {
    kind: RoomReactionKind;
    emoji?: string;
    memeId?: string;
    customEmojiId?: string;
    effect?: ReactionEffectStyle;
  }): Promise<{ cooldownUntil: number }>;
  hostSetReactionsEnabled?(enabled: boolean): Promise<{ reactionsDisabled: boolean }>;
  setReactionHandler?(handler: ((evt: RoomReactionEventPayload) => void) | null): void;
  clearRoomClosedNotice?(): void;
  clearHostTransferredNotice?(): void;

  // Dành riêng cho chế độ Single-device 1 máy chung
  setLocalActivePlayer?(playerId: PlayerId): void;
  advanceLocalTurn?(): void;
  addOfflinePlayer?(name: string): void;
  removeOfflinePlayer?(playerId: PlayerId): void;
  submitPublicHandVotes?(tallies: Record<PlayerId, number>): Promise<void>;
  proceedToNextNight?(): Promise<void>;
}
