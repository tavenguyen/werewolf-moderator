import type {
  ActiveLunarAnnouncement,
  DeathCause,
  DeathRecord,
  GamePhase,
  GameState,
  LunarDayVoteVariant,
  LunarNightmareState,
  LunarRetributionState,
  MatchEvent,
  NightActions,
  NightResolutionEvent,
  PlayerId,
  PublicMatchLogItem,
  RoomSettings,
  SeanceQuestionId,
  WinOutcome,
} from '../engine/types';
import type { Faction, SeerResult } from '../engine/roles';
import type { NightTurnPlanItem } from '../engine/turnPlan';
import type { ReactionEffectStyle } from '../audio/memeSoundboard';

// -------------------------------------------------------------
// Response Envelope & Error Codes
// -------------------------------------------------------------

export type ServerResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ServerErrorCode; message: string } };

export type ServerErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'NAME_TAKEN'
  | 'INVALID_TOKEN'
  | 'NOT_HOST'
  | 'NOT_AUTHORIZED'
  | 'NOT_ENOUGH_PLAYERS'
  | 'TOO_MANY_PLAYERS'
  | 'GAME_ALREADY_STARTED'
  | 'GAME_NOT_STARTED'
  | 'INVALID_PHASE'
  | 'NOT_YOUR_TURN'
  | 'PLAYER_DEAD'
  | 'ALREADY_ACTED'
  | 'ALREADY_VOTED'
  | 'VOTE_LOCKED'
  | 'INVALID_TARGET'
  | 'MAX_EXTENSIONS_REACHED'
  | 'PAUSE_NOT_ALLOWED'
  | 'GAME_PAUSED'
  | 'CANNOT_START_YET'
  | 'CANNOT_TALLY_YET'
  | 'INVALID_SETTINGS'
  | 'INVALID_PAYLOAD'
  | 'WOLF_PACK_NOT_ALL_PICKED'
  | 'ROOM_LOCKED'
  | 'PASSWORD_REQUIRED'
  | 'INVALID_PASSWORD'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

// -------------------------------------------------------------
// Room State in RAM (Multi-Device)
// -------------------------------------------------------------

export interface RoomPlayer {
  id: PlayerId;
  name: string;
  normalizedName: string; // trim().toLowerCase()
  playerToken: string; // CSPRNG secret
  socketId: string | null;
  seatIndex: number;
  isAlive: boolean;
  isConnected: boolean;
  leftRoom?: boolean;
  disconnectedAt?: number | null;
}

export interface RoomHost {
  hostToken: string; // CSPRNG secret
  socketId: string | null;
  isPlayer: boolean;
  playerId?: PlayerId; // null nếu là host bảng trung tâm
}

export interface RoomTimers {
  timerId: NodeJS.Timeout | null;
  deadlineAt: number | null; // Mốc client đếm ngược về 0
  serverCutoffAt: number | null; // Mốc server ngắt lệnh = deadlineAt + 1000ms
  isPaused: boolean;
  phase: GamePhase;
  turnKey?: string;
  pausedAt?: number;
  remainingBeforePause?: number;
  voteLockDeadlineAt?: number;
  remainingVoteLockMs?: number;
}

export interface RoomState {
  roomCode: string; // 4 chữ số ngẫu nhiên không trùng lặp
  createdAt: number;
  lastActivityAt: number;
  gameGeneration: number;
  host: RoomHost;
  players: Map<PlayerId, RoomPlayer>;
  settings: RoomSettings;
  gameState: GameState | null;

  // Lượt đêm
  currentNightTurnIndex: number;
  nightTurnPlan: NightTurnPlanItem[];
  nightActionsAccumulator: NightActions;
  nightActionAcks: Set<PlayerId>;
  wolfPackDraftTargets?: Record<PlayerId, PlayerId | null>;
  wolfPackFinalConfirmIds?: Set<PlayerId>;
  hostTransferPending?: boolean;
  isLobbyLocked?: boolean;
  reactionsDisabled?: boolean;
  roomPasswordSalt?: string | null;
  roomPasswordHash?: string | null;
  hostRoomPassword?: string | null;
  invitePassToken?: string | null;
  allDisconnectedSince?: number | null;
  audioCueSeq?: number;
  currentNightSeed?: number;
  roleRevealAcks: Set<PlayerId>;
  nightIntroUntil?: number | null;
  nightIntroRemainingMs?: number | null;
  currentNightTurnStartedAt?: number | null;
  nightPostActionPending?: boolean;
  pendingDayVerdict?: PublicRoomView['dayVerdict'];
  pendingDayVerdictDraft?: PublicRoomView['dayVerdict'];
  pendingNextNightRound?: number | null;
  forcedEndReason?: 'HOST_ENDED' | null;

  // Timers
  timers: RoomTimers;

  // Log công khai an toàn (không chứa thông tin đêm nhạy cảm)
  publicHistoryLogs: string[];

  // Vé khôi phục ghế dùng 1 lần (Reclaim Ticket) và chống trùng request khi retry
  reclaimTickets?: Map<PlayerId, { ticket: string; expiresAt: number }>;
  pendingReclaimRequests?: Map<string, PendingReclaimRequest>;
  recentRequestIds?: Map<string, { createdAt: number; result: unknown }>;
  roleHistoryByPlayerId?: Map<PlayerId, string[]>;

  // Kết quả điều tra tạm thời trong đêm (chỉ gửi riêng cho người có quyền)
  seerInvestigationResult?: {
    targetId: PlayerId;
    result: SeerResult | string;
    hasWerewolf?: boolean;
    inspectedPlayerIds?: PlayerId[];
    mistyMoon?: boolean;
  };
  sorcererInvestigationResult?: {
    targetId: PlayerId;
    isSeer: boolean;
    hasWerewolf?: boolean;
    inspectedPlayerIds?: PlayerId[];
    mistyMoon?: boolean;
  };
  auraInvestigationResult?: { targetId: PlayerId; result: 'NORMAL' | 'SPECIAL' };
  piInvestigationResult?: { targetId: PlayerId; hasWerewolf: boolean; inspectedPlayerIds: PlayerId[] };
  foxInvestigationResult?: {
    targetId: PlayerId;
    hasWerewolf: boolean;
    inspectedPlayerIds: PlayerId[];
    keptPower?: boolean;
  };
  mediumInvestigationResult?: {
    targetId: PlayerId;
    roleId: string;
    faction: Faction;
  };
  investigationResultsByPlayer?: Record<
    PlayerId,
    NonNullable<PlayerPrivateView['investigationResult']>
  >;

  // Kết quả vote công khai sau cùng
  lastVoteTally?: {
    tallies: Record<PlayerId, number>;
    abstainCount: number;
    voterDetails?: Record<PlayerId, PlayerId[]>;
  };
}

// -------------------------------------------------------------
// Projections (Dữ liệu gửi tới từng loại Client)
// -------------------------------------------------------------

export interface PublicPlayerView {
  id: PlayerId;
  name: string;
  seatIndex: number;
  isAlive: boolean;
  isConnected: boolean;
  leftRoom?: boolean;
  disconnectedAt?: number | null;
  voteWeight: number;
  isMayor: boolean;
}

export type PublicDeathRecord = Omit<DeathRecord, 'cause' | 'cascadeDepth'> & {
  cause: DeathCause | 'UNKNOWN';
  cascadeDepth?: number;
};

export interface PublicLunarView {
  currentDayEvent: ActiveLunarAnnouncement | null;
  lastEchoPermanentActive: boolean;
  neighborsFuryPlayerIds: PlayerId[];
  flashTrialActiveToday: boolean;
  openBallotActiveToday: boolean;
  todayPenaltyVotes: Record<PlayerId, number>;
  seance: {
    stage: 'PICK_QUESTION' | 'WAIT_ANSWER' | 'RESOLVED';
    mediumPlayerId: PlayerId;
    targetDeadPlayerId: PlayerId;
    selectedQuestionId: SeanceQuestionId | null;
    selectedQuestionText: string | null;
    answer: 'YES' | 'NO' | null;
  } | null;
  activeLastEchoExecutorId: PlayerId | null;
  dayVoteVariant?: LunarDayVoteVariant;
  retribution?: LunarRetributionState | null;
  nightmare?: LunarNightmareState | null;
}

export interface VoteRevealCard {
  playerId: PlayerId;
  playerName: string;
  seatIndex: number;
  roleId: 'prince' | 'village_idiot' | 'hunter' | 'tanner' | 'angel';
  losesVote: boolean;
  roundNumber: number;
}

export interface PublicRoomSummary {
  roomCode: string;
  roomName: string;
  hostName: string;
  status: 'LOBBY' | 'PLAYING' | 'GAME_OVER';
  playerCount: number;
  connectedCount: number;
  maxPlayers: number;
  hasPassword: boolean;
  isLobbyLocked: boolean;
  createdAt: number;
}

export interface PublicRoomView {
  roomCode: string;
  gameGeneration: number;
  phase: GamePhase;
  roundNumber: number;
  isLobbyLocked?: boolean;
  reactionsDisabled?: boolean;
  hasPassword?: boolean;
  isHostPlayer?: boolean;
  hostPlayerId?: PlayerId | null;
  players: PublicPlayerView[];
  deadlineAt: number | null;
  serverNow?: number;
  isPaused: boolean;
  pausedRemainingSeconds?: number | null;
  voteLocked: boolean;
  voteLockRemainingSeconds: number | null;
  voteLockDeadlineAt?: number | null;
  extensionsUsed: number;
  settings: RoomSettings;
  deaths: PublicDeathRecord[];
  publicLogs: string[];
  publicTimeline: PublicMatchLogItem[];
  morningAnnouncements: PublicMatchLogItem[];
  currentTurnInfo?: {
    turnKey: string;
    titleVi: string;
    titleEn: string;
    turnIndex?: number;
    totalTurns?: number;
    nextTurnTitleVi?: string | null;
  };
  lastVoteTally?: {
    tallies: Record<PlayerId, number>;
    abstainCount: number;
    voterDetails?: Record<PlayerId, PlayerId[]>;
  };
  bearGrowled?: boolean;
  princeRevealed?: boolean;
  voteRevealCards?: VoteRevealCard[];
  mutedPlayerId?: PlayerId | null;
  mutedPlayerIds?: PlayerId[];
  voodooSilencedPlayerId?: PlayerId | null;
  alphaWolfHowlActiveToday?: boolean;
  doubleVoteDay?: boolean;
  runoffCandidates?: PlayerId[];
  activeHunterPlayerId?: PlayerId | null;
  activeMayorSuccessionPlayerId?: PlayerId | null;
  voteProgress?: { submitted: number; total: number } | null;
  dayVerdict?: {
    headline: string;
    detail: string;
    isPendingNextNight: boolean;
    reveals?: VoteRevealCard[];
  } | null;
  nightIntroUntil?: number | null;
  nightIntroPausedRemainingMs?: number | null;
  roleRevealProgress?: {
    confirmedPlayerIds: PlayerId[];
    confirmedCount: number;
    totalCount: number;
  } | null;
  priestUsed?: boolean;
  hasPriestInGame?: boolean;
  hasAccursedWolfInGame?: boolean;
  lunarView?: PublicLunarView | null;
}

export interface HostBoardView {
  publicRoom: PublicRoomView;
  isHostPlayer: boolean;
  hostPlayerId?: PlayerId | null;
  roomPassword?: string | null;
  invitePassToken?: string | null;
  canStart: boolean;
  canPause: boolean;
  canResume: boolean;
  canExtend: boolean;
  canTallyEarly: boolean;
  connectedPlayerCount: number;
}

export interface PlayerPrivateView {
  playerId: PlayerId;
  seatIndex: number;
  isAlive: boolean;
  roleId: string; // Role của chính mình
  initialRoleId: string;
  faction: Faction;
  isMayor: boolean;
  loverId?: PlayerId | null;
  isCrossFactionCouple?: boolean;
  canActCurrentTurn: boolean;
  hasVotedCurrentPhase?: boolean;
  myVoteTargetId?: PlayerId | null;
  turnKey: string | null;
  turnDeadlineAt?: number | null;
  turnPausedRemainingSeconds?: number | null;
  validTargets: PlayerId[];
  skills: {
    witchHealUsed?: boolean;
    witchPoisonUsed?: boolean;
    witchVictimId?: PlayerId | null; // Chỉ có khi Phù thủy thức và settings.witchKnowsVictim = true
    witchVictimIds?: PlayerId[]; // Toàn bộ nạn nhân bị bầy Sói cắn đêm nay (khi Sói con chết / Sói đại ca)
    wolfCubDoubleKillNextNight?: boolean;
    lastProtectedPlayerId?: PlayerId | null;
    elderHp?: number;
    masonPartnerIds?: PlayerId[];
    roleModelId?: PlayerId | null;
    companionId?: PlayerId | null;
    hoodlumTargetIds?: [PlayerId, PlayerId] | null;
    wolfPackVictimId?: PlayerId | null;
    wolfPackDrafts?: Record<PlayerId, PlayerId | null>;
    wolfPackConfirmedIds?: PlayerId[];
    wolfPackLocked?: boolean;
    wolfPackRequiresFinalConfirm?: boolean;
    wolfPackAllPicked?: boolean;
    wolfPackFinalConfirmedIds?: PlayerId[];
    accursedWolfUsed?: boolean;
    isMuted?: boolean;
    foxLostPower?: boolean;
    piUsed?: boolean;
    troublemakerUsed?: boolean;
    isEnchanted?: boolean;
    isCultMember?: boolean;
    doppelgangerTargetId?: PlayerId | null;
    drunkRealRoleId?: string | null;
    silverShieldActiveTonight?: boolean;
    mistyMoonActiveTonight?: boolean;
    dousedPlayerIds?: PlayerId[];
    arsonistMaxDouse?: 1 | 2;
    isDoused?: boolean;
    vigilanteBulletsLeft?: number;
    canUsePriestHolyWater?: boolean;
    infectedPlayerIds?: PlayerId[];
    pestilenceAwakened?: boolean;
    alchemistCleanseUsed?: boolean;
    alchemistSustainUsed?: boolean;
    alchemistPoisonUsed?: boolean;
    alchemistCleanseResult?: { targetId: PlayerId; hadDebuff: boolean } | null;
    delayedDeathWarning?: 'ALCHEMIST_POISON' | 'SUSTAINED_FATAL' | null;
    canUseAlphaWolfHowl?: boolean;
    alphaWolfHowlUsed?: boolean;
    alphaWolfHowlLockedReason?: string | null;
    voodooChargesLeft?: number;
    lastVoodooTargetId?: PlayerId | null;
    isVoteSilencedToday?: boolean;
  };
  teammates: Array<{ id: PlayerId; name: string; roleId: string }>;
  investigationResult?: {
    targetId: PlayerId;
    result: SeerResult | boolean | 'NORMAL' | 'SPECIAL' | string;
    hasWerewolf?: boolean;
    inspectedPlayerIds?: PlayerId[];
    mistyMoon?: boolean;
    keptPower?: boolean;
    inspectedRoleId?: string;
    inspectedFaction?: Faction;
  } | null;
  lunarActions?: {
    canPickSeanceQuestion: boolean;
    canAnswerSeance: boolean;
    canMarkLastEcho: boolean;
    seanceQuestions?: Array<{ id: SeanceQuestionId; text: string }>;
  } | null;
  nightRiderBoostUsed?: boolean;
  nightRiderSteerDirection?: 'LEFT' | 'RIGHT' | null;
  aliveLeftNeighbor?: { id: string; seatIndex: number; username: string } | null;
  aliveRightNeighbor?: { id: string; seatIndex: number; username: string } | null;
  roomPassword?: string | null;
  invitePassToken?: string | null;
}

export interface PostGameView {
  winOutcome: WinOutcome | null;
  allRoles: Array<{
    id: PlayerId;
    name: string;
    seatIndex: number;
    initialRoleId: string;
    finalRoleId: string;
    drunkRealRoleId?: string | null;
    madmanFakeRoleId?: string | null;
    faction: Faction;
    isAlive: boolean;
  }>;
  deaths: DeathRecord[];
  historyLogs: string[];
  timeline: NightResolutionEvent[];
  matchEvents: MatchEvent[];
}

// -------------------------------------------------------------
// Socket Event Payloads
// -------------------------------------------------------------

export interface ClientCreateRoomPayload {
  isPlayer: boolean;
  username?: string;
  clientRequestId?: string;
  password?: string;
}

export interface ClientJoinRoomPayload {
  roomCode: string;
  username: string;
  clientRequestId?: string;
  password?: string;
  inviteToken?: string;
}

export interface ClientIssueReclaimTicketPayload {
  roomCode: string;
  token: string;
  targetPlayerId: PlayerId;
}

export interface ClientReclaimSeatPayload {
  roomCode: string;
  ticket: string;
}

export interface ClientResumePayload {
  roomCode: string;
  token: string;
}

export interface ClientLeavePayload {
  roomCode: string;
  token: string;
}

export interface ClientRevealConfirmPayload {
  roomCode: string;
  token: string;
}

export interface ClientUpdateSettingsPayload {
  roomCode: string;
  token: string;
  settings: Partial<RoomSettings>;
}

export interface ClientStartGamePayload {
  roomCode: string;
  token: string;
  customRoleIds?: string[];
}

export interface ClientNightActionPayload {
  roomCode: string;
  token: string;
  roleId: string;
  action: {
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
  };
}

export interface ClientPriestActionPayload {
  roomCode: string;
  token: string;
  targetPlayerId: PlayerId;
}

export interface ClientAlphaWolfHowlPayload {
  roomCode: string;
  token?: string;
  playerToken?: string;
  hostToken?: string;
  claimedActorId?: PlayerId;
  requestId?: string;
}

export interface ClientDayVotePayload {
  roomCode: string;
  token: string;
  targetPlayerId: PlayerId | null; // null = abstain
}

export interface ClientHunterShotPayload {
  roomCode: string;
  token: string;
  targetPlayerId: PlayerId | null;
}

export interface ClientMayorTransferPayload {
  roomCode: string;
  token: string;
  successorPlayerId: PlayerId | null;
}

export interface ClientMayorElectPayload {
  roomCode: string;
  token: string;
  candidateId: PlayerId | null;
}

export interface ClientHostControlPayload {
  roomCode: string;
  token: string;
}

export interface ClientSkipSpecialPhasePayload {
  roomCode: string;
  token: string;
  expectedPhase: GamePhase;
  expectedActorId?: PlayerId | null;
}

export interface ClientEmergencyEliminatePayload {
  roomCode: string;
  token: string;
  targetPlayerId: PlayerId;
}

export interface ClientSeancePickQuestionPayload {
  roomCode: string;
  token: string;
  questionId: SeanceQuestionId;
}

export interface ClientSeanceAnswerPayload {
  roomCode: string;
  token: string;
  answer: 'YES' | 'NO';
}

export interface ClientLastEchoSubmitPayload {
  roomCode: string;
  token: string;
  targetPlayerId: PlayerId | null;
}

export interface TimerSnapshotPayload {
  deadlineAt: number | null;
  serverNow?: number;
  isPaused: boolean;
  phase: GamePhase;
  turnKey?: string;
  discussionSecondsRemaining?: number;
  voteLockRemainingSeconds?: number;
  voteLockDeadlineAt?: number | null;
  voteLocked?: boolean;
  extensionsUsed?: number;
  titleVi?: string;
  titleEn?: string;
}

export interface PresenceUpdatePayload {
  onlineCount: number;
}

export interface AudioCuePayload {
  seq: number;
  audioKey: string;
  variationIndex: number;
  playAtServerMs: number;
  mode: 'turn' | 'overlay';
  force?: boolean;
}

export interface HostTransferredPayload {
  newHostPlayerId: PlayerId;
  newHostName: string;
  previousHostWasPlayer: boolean;
}

export interface RoomKickedPayload {
  reason: string;
  message: string;
}

export interface PendingReclaimRequest {
  requestId: string;
  playerId: PlayerId;
  name: string;
  seatIndex: number;
  requesterSocketId: string;
  expiresAt: number;
}

export interface HostReclaimRequestedPayload {
  requestId: string;
  playerId: PlayerId;
  name: string;
  seatIndex: number;
  expiresAt: number;
}

export interface RoomReclaimResolvedPayload {
  approved: boolean;
  roomCode: string;
  playerId?: PlayerId;
  playerToken?: string;
  seatIndex?: number;
  name?: string;
  message?: string;
}

export type RoomReactionKind = 'EMOJI' | 'MEME' | 'CUSTOM_EMOJI';

export interface RoomReactionEventPayload {
  id: string;
  senderId: PlayerId;
  senderName: string;
  seatIndex: number | null;
  kind: RoomReactionKind;
  emoji?: string;
  memeId?: string;
  customEmojiId?: string;
  imageUrl?: string;
  label?: string;
  audioKey?: string;
  effect?: ReactionEffectStyle;
  createdAt: number;
}

export interface ClientReactionPayload {
  roomCode: string;
  token?: string;
  playerToken?: string;
  hostToken?: string;
  kind: RoomReactionKind;
  emoji?: string;
  memeId?: string;
  customEmojiId?: string;
  effect?: ReactionEffectStyle;
}

export interface ClientSetReactionsEnabledPayload {
  roomCode: string;
  token: string;
  enabled: boolean;
}
