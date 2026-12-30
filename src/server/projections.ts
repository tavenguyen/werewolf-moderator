import { canHostTallyEarly, getEffectiveVoterWeight } from '../engine/voting';
import { checkWinCondition } from '../engine/winConditions';
import { SEANCE_QUESTIONS } from '../engine/lunarEvents';
import { getRawWolfTargets, getWitchVictimsPreview } from '../engine/nightResolution';
import { buildPublicTimeline, getMorningAnnouncements } from '../engine/matchLog';
import { getArsonistMaxDousePerNight, ROLES_BY_ID, isWolfSpeciesPlayer } from '../engine/roles';
import { getAliveNeighbors } from '../engine/seating';
import { isPausablePhase } from '../effects/pauseMachine';
import type {
  HostBoardView,
  PlayerPrivateView,
  PostGameView,
  PublicLunarView,
  PublicPlayerView,
  PublicRoomView,
  RoomPlayer,
  RoomState,
  VoteRevealCard,
} from './types';
import type { DeathCause, PlayerId, SeanceQuestionId } from '../engine/types';

const PUBLIC_WITNESSED_DEATH_CAUSES = new Set<DeathCause>([
  'VILLAGE_VOTE',
  'HUNTER_SHOT',
  'EMERGENCY_ELIMINATE',
]);

/**
 * Tạo PublicRoomView:
 * Dữ liệu công khai dành cho bảng trung tâm, màn hình chiếu hoặc thông tin chung.
 * TUYỆT ĐỐI không bao gồm role, faction hay thông tin nhạy cảm của người chơi còn sống.
 */
const PUBLIC_TIMELINE_CACHE_MAX = 128;
const publicTimelineCache = new Map<string, ReturnType<typeof buildPublicTimeline>>();

function getCachedPublicTimeline(
  roomCode: string,
  gameGeneration: number,
  timelineState: NonNullable<RoomState['gameState']>
): ReturnType<typeof buildPublicTimeline> {
  const eventLog = timelineState.eventLog;
  const lastSeq = eventLog.length > 0 ? eventLog[eventLog.length - 1].seq : -1;
  const revealKey = timelineState.settings.revealOnDeath ? 1 : 0;
  const cacheKey = `${roomCode}|${gameGeneration}|${eventLog.length}|${lastSeq}|${revealKey}`;
  const cached = publicTimelineCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const built = buildPublicTimeline(timelineState);
  if (publicTimelineCache.size >= PUBLIC_TIMELINE_CACHE_MAX) {
    const oldestKey = publicTimelineCache.keys().next().value;
    if (oldestKey !== undefined) {
      publicTimelineCache.delete(oldestKey);
    }
  }
  publicTimelineCache.set(cacheKey, built);
  return built;
}

export function createPublicRoomView(room: RoomState): PublicRoomView {
  const gameState = room.gameState;

  const publicPlayers: PublicPlayerView[] = Array.from(room.players.values())
    .sort((a, b) => a.seatIndex - b.seatIndex)
    .map((p: RoomPlayer) => {
      const pState = gameState?.players.find((pl) => pl.id === p.id);
      return {
        id: p.id,
        name: p.name,
        seatIndex: p.seatIndex,
        isAlive: pState ? pState.isAlive : p.isAlive,
        isConnected: p.isConnected,
        leftRoom: Boolean(p.leftRoom),
        disconnectedAt: p.disconnectedAt ?? null,
        voteWeight: pState ? pState.voteWeight : 1,
        isMayor: gameState ? gameState.mayorId === p.id : false,
      };
    });

  const isNightIntroActive =
    gameState?.phase === 'NIGHT' &&
    (room.nightIntroUntil != null || room.nightIntroRemainingMs != null);

  let currentTurnInfo: PublicRoomView['currentTurnInfo'] = undefined;
  if (gameState?.phase === 'NIGHT' && !isNightIntroActive && room.nightTurnPlan.length > 0) {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (currentTurn) {
      const nextTurn = room.nightTurnPlan[room.currentNightTurnIndex + 1];
      currentTurnInfo = {
        turnKey: currentTurn.turnKey,
        titleVi: currentTurn.titleVi,
        titleEn: currentTurn.titleEn,
        turnIndex: room.currentNightTurnIndex + 1,
        totalTurns: room.nightTurnPlan.length,
        nextTurnTitleVi: nextTurn ? nextTurn.titleVi : null,
      };
    }
  }

  let roleRevealProgress: PublicRoomView['roleRevealProgress'] = null;
  if (gameState?.phase === 'FIRST_NIGHT_SETUP') {
    const activeAliveIds = gameState.players
      .filter((p) => p.isAlive && !room.players.get(p.id)?.leftRoom)
      .map((p) => p.id);
    const aliveIds =
      activeAliveIds.length > 0
        ? activeAliveIds
        : gameState.players.filter((p) => p.isAlive).map((p) => p.id);
    const confirmedPlayerIds = aliveIds.filter((id) => room.roleRevealAcks?.has(id));
    roleRevealProgress = {
      confirmedPlayerIds,
      confirmedCount: confirmedPlayerIds.length,
      totalCount: aliveIds.length,
    };
  }

  // Nếu revealOnDeath = false thì giấu vai trò, nguyên nhân ngầm và độ sâu chuỗi chết cho đến khi GAME_OVER
  // Ngoại lệ: Trăng Máu (bloodMoonRevealedPlayerIds) vẫn công bố roleId của nạn nhân đêm đó
  const bloodMoonRevealedIds = gameState?.lunarState?.bloodMoonRevealedPlayerIds ?? [];
  const deaths = (gameState?.deaths ?? []).map((d) => {
    if (room.settings.revealOnDeath) {
      return d;
    }
    const isBloodMoonRevealed = bloodMoonRevealedIds.includes(d.playerId);
    return {
      playerId: d.playerId,
      roleId: isBloodMoonRevealed ? d.roleId : 'unknown',
      roundNumber: d.roundNumber,
      phase: d.phase,
      cause: PUBLIC_WITNESSED_DEATH_CAUSES.has(d.cause) ? d.cause : ('UNKNOWN' as const),
    };
  });

  const leftRoomIds = new Set(
    Array.from(room.players.values())
      .filter((p) => p.leftRoom)
      .map((p) => p.id)
  );

  let voteProgress: PublicRoomView['voteProgress'] = null;
  if (
    gameState &&
    !room.pendingDayVerdict?.isPendingNextNight &&
    (gameState.phase === 'DAY_DISCUSS' ||
      gameState.phase === 'DAY_RUNOFF' ||
      gameState.phase === 'DAY_MAYOR_ELECTION')
  ) {
    const eligibleVoterIds = new Set(
      gameState.players
        .filter(
          (p) =>
            p.isAlive &&
            !leftRoomIds.has(p.id) &&
            (gameState.phase === 'DAY_MAYOR_ELECTION' || getEffectiveVoterWeight(gameState, p) > 0)
        )
        .map((p) => p.id)
    );
    const ballotMap =
      gameState.phase === 'DAY_MAYOR_ELECTION'
        ? gameState.dayState?.mayorBallots
        : gameState.phase === 'DAY_RUNOFF'
        ? gameState.dayState?.runoffBallots
        : gameState.dayState?.ballots;
    const submitted = ballotMap
      ? Object.keys(ballotMap).filter((id) => eligibleVoterIds.has(id)).length
      : 0;
    voteProgress = { submitted, total: eligibleVoterIds.size };
  }

  const timelineState =
    gameState && room.settings.revealOnDeath !== gameState.settings.revealOnDeath
      ? {
          ...gameState,
          settings: {
            ...gameState.settings,
            revealOnDeath: room.settings.revealOnDeath,
          },
        }
      : gameState;
  const publicTimeline = timelineState
    ? getCachedPublicTimeline(room.roomCode, room.gameGeneration, timelineState)
    : [];
  const morningAnnouncements = gameState
    ? getMorningAnnouncements(publicTimeline, gameState.roundNumber)
    : [];
  const operationalNotices =
    gameState?.phase === 'DAY_DISCUSS'
      ? Array.from(
          new Set(
            (room.publicHistoryLogs ?? []).filter(
              (msg) => msg === 'Quản trò đã mở hòm phiếu sớm!'
            )
          )
        )
      : [];
  const publicLogs = gameState
    ? [...publicTimeline.map((item) => item.text), ...operationalNotices]
    : (room.publicHistoryLogs ?? []);

  const lunarState = gameState?.lunarState;
  const lunarView: PublicLunarView | null = lunarState
    ? {
        currentDayEvent: lunarState.currentDayEvent ?? null,
        lastEchoPermanentActive: Boolean(lunarState.lastEchoPermanentActive),
        neighborsFuryPlayerIds: lunarState.neighborsFuryPlayerIds ?? [],
        flashTrialActiveToday: Boolean(lunarState.flashTrialActiveToday),
        openBallotActiveToday: Boolean(lunarState.openBallotActiveToday),
        todayPenaltyVotes: lunarState.todayPenaltyVotes ?? {},
        seance: lunarState.seanceState
          ? {
              stage: lunarState.seanceState.stage,
              mediumPlayerId: lunarState.seanceState.mediumPlayerId,
              targetDeadPlayerId: lunarState.seanceState.targetDeadPlayerId,
              selectedQuestionId: lunarState.seanceState.selectedQuestionId,
              selectedQuestionText: lunarState.seanceState.selectedQuestionText ?? null,
              answer: lunarState.seanceState.answer,
            }
          : null,
        activeLastEchoExecutorId: lunarState.lastEchoState?.activeExecutorId ?? null,
        dayVoteVariant: lunarState.dayVoteVariant ?? 'NORMAL',
        retribution: lunarState.retributionState ?? null,
        nightmare: lunarState.nightmareState ?? null,
      }
    : null;

  const voteRevealCards: VoteRevealCard[] = [];
  if (gameState) {
    const seenRevealIds = new Set<string>();
    for (const ev of gameState.eventLog) {
      if (
        ev.actionType === 'VOTE_SURVIVED_REVEAL' &&
        ev.visibility === 'PUBLIC' &&
        ev.actor &&
        (ev.actor.roleId === 'prince' || ev.actor.roleId === 'village_idiot') &&
        !seenRevealIds.has(ev.actor.playerId)
      ) {
        seenRevealIds.add(ev.actor.playerId);
        voteRevealCards.push({
          playerId: ev.actor.playerId,
          playerName: ev.actor.name,
          seatIndex: ev.actor.seatIndex,
          roleId: ev.actor.roleId,
          losesVote: ev.actor.roleId === 'village_idiot',
          roundNumber: ev.roundNumber,
        });
      }
    }
  }

  const hideNightTurnTimer = gameState?.phase === 'NIGHT' && !isNightIntroActive;
  const extendedPublicGameState = gameState as
    | (NonNullable<typeof gameState> & {
        alphaWolfHowlActiveToday?: boolean;
        voodooSilencedPlayerId?: PlayerId | null;
        mutedPlayerIds?: PlayerId[];
      })
    | null;

  return {
    roomCode: room.roomCode,
    gameGeneration: room.gameGeneration,
    phase: gameState?.phase ?? 'LOBBY',
    roundNumber: gameState?.roundNumber ?? 0,
    isLobbyLocked: Boolean(room.isLobbyLocked),
    reactionsDisabled: Boolean(room.reactionsDisabled),
    hasPassword: Boolean(room.roomPasswordHash),
    isHostPlayer: room.host.isPlayer,
    hostPlayerId: room.host.isPlayer ? (room.host.playerId ?? null) : null,
    players: publicPlayers,
    deadlineAt: hideNightTurnTimer ? null : room.timers.deadlineAt,
    serverNow: Date.now(),
    isPaused: room.timers.isPaused,
    pausedRemainingSeconds: hideNightTurnTimer
      ? null
      : room.timers.isPaused && room.timers.remainingBeforePause != null
        ? Math.max(0, Math.ceil(room.timers.remainingBeforePause / 1000))
        : null,
    voteLocked: gameState?.dayState?.voteLocked ?? false,
    voteLockRemainingSeconds: gameState?.dayState?.voteLockRemainingSeconds ?? null,
    voteLockDeadlineAt: room.timers.voteLockDeadlineAt ?? null,
    extensionsUsed: gameState?.dayState?.extensionsUsed ?? 0,
    settings: room.settings,
    deaths,
    publicLogs,
    publicTimeline,
    morningAnnouncements,
    currentTurnInfo,
    lastVoteTally: room.lastVoteTally,
    dayVerdict: room.pendingDayVerdict ?? null,
    bearGrowled: gameState?.players.some((p) => p.roleId === 'bear_tamer')
      ? gameState.bearGrowled
      : undefined,
    princeRevealed: gameState?.princeRevealed,
    voteRevealCards: voteRevealCards.length > 0 ? voteRevealCards : undefined,
    mutedPlayerId:
      room.settings.spellcasterAnnounceMutedPublicly === false
        ? null
        : (gameState?.mutedPlayerId ?? null),
    mutedPlayerIds: [...(extendedPublicGameState?.mutedPlayerIds ?? [])],
    voodooSilencedPlayerId: extendedPublicGameState?.voodooSilencedPlayerId ?? null,
    alphaWolfHowlActiveToday: Boolean(extendedPublicGameState?.alphaWolfHowlActiveToday),
    doubleVoteDay: Boolean(gameState?.doubleVoteDay),
    runoffCandidates:
      gameState?.phase === 'DAY_RUNOFF' ? (gameState.dayState?.runoffCandidates ?? []) : undefined,
    activeHunterPlayerId:
      gameState?.phase === 'HUNTER_SHOT' ? (gameState.pendingHunterShotPlayerId ?? null) : null,
    activeMayorSuccessionPlayerId:
      gameState?.phase === 'MAYOR_SUCCESSION'
        ? (gameState.pendingMayorSuccessionPlayerId ?? null)
        : null,
    voteProgress,
    nightIntroUntil: room.nightIntroUntil ?? null,
    nightIntroPausedRemainingMs: room.timers.isPaused
      ? (room.nightIntroRemainingMs ?? null)
      : null,
    roleRevealProgress,
    priestUsed: Boolean(gameState?.priestUsed),
    hasPriestInGame: false,
    hasAccursedWolfInGame: Boolean(
      gameState?.players.some(
        (p) => p.initialRoleId === 'wolf_accursed' || p.roleId === 'wolf_accursed'
      )
    ),
    lunarView,
  };
}

/**
 * Tạo HostBoardView:
 * Dành riêng cho màn hình Host / Bảng điều khiển quản trị.
 * Kế thừa publicRoomView và bổ sung metadata quyền thao tác.
 * TUYỆT ĐỐI không hiển thị vai trò người chơi còn sống nếu Host là bảng trung tâm.
 */
export function createHostBoardView(
  room: RoomState,
  prebuiltPublicRoom?: PublicRoomView
): HostBoardView {
  const publicRoom = prebuiltPublicRoom ?? createPublicRoomView(room);
  const gameState = room.gameState;
  const playerCount = room.players.size;

  const canStart = !gameState && playerCount >= 6 && playerCount <= 16;
  const canPause = Boolean(gameState && isPausablePhase(gameState.phase) && !room.timers.isPaused);
  const canResume = Boolean(gameState && room.timers.isPaused);
  const canExtend = Boolean(
    gameState &&
      gameState.phase === 'DAY_DISCUSS' &&
      (gameState.dayState?.extensionsUsed ?? 0) < 2
  );
  const hostLeftRoomIds = new Set(
    Array.from(room.players.values())
      .filter((p) => p.leftRoom)
      .map((p) => p.id)
  );
  const canTallyEarlyCheck = Boolean(
    gameState &&
      !room.pendingDayVerdict?.isPendingNextNight &&
      gameState.phase === 'DAY_DISCUSS' &&
      !gameState.dayState?.voteLocked &&
      canHostTallyEarly(gameState, hostLeftRoomIds)
  );

  const connectedPlayerCount = Array.from(room.players.values()).filter(
    (p) => p.isConnected
  ).length;

  return {
    publicRoom,
    isHostPlayer: room.host.isPlayer,
    hostPlayerId: room.host.playerId ?? null,
    roomPassword: room.hostRoomPassword ?? null,
    invitePassToken: room.invitePassToken ?? null,
    canStart,
    canPause,
    canResume,
    canExtend,
    canTallyEarly: canTallyEarlyCheck,
    connectedPlayerCount,
  };
}

/**
 * Tạo PlayerPrivateView:
 * Góc nhìn riêng tư trên thiết bị của từng người chơi.
 * Chỉ phát vai trò của chính người chơi, mục tiêu hợp lệ, và đồng đội được phép thấy.
 */
export function createPlayerPrivateView(
  room: RoomState,
  playerId: PlayerId
): PlayerPrivateView | null {
  const roomPlayer = room.players.get(playerId);
  if (!roomPlayer) return null;

  const isCurrentHost = Boolean(room.host.isPlayer && room.host.playerId === playerId);
  const hostSecretFields = isCurrentHost
    ? {
        roomPassword: room.hostRoomPassword ?? null,
        invitePassToken: room.invitePassToken ?? null,
      }
    : {};

  const gameState = room.gameState;
  if (!gameState) {
    // Trạng thái LOBBY trước khi bắt đầu ván
    return {
      playerId: roomPlayer.id,
      seatIndex: roomPlayer.seatIndex,
      isAlive: true,
      roleId: '',
      initialRoleId: '',
      faction: 'VILLAGER',
      isMayor: false,
      canActCurrentTurn: false,
      turnKey: null,
      validTargets: [],
      skills: {},
      teammates: [],
      investigationResult: null,
      lunarActions: null,
      ...hostSecretFields,
    };
  }

  const pState = gameState.players.find((p) => p.id === playerId);
  if (!pState) return null;

  let canActCurrentTurn = false;
  let hasVotedCurrentPhase = false;
  let myVoteTargetId: PlayerId | null = null;
  let turnKey: string | null = null;
  let validTargets: PlayerId[] = [];

  const getEffectiveIdentity = (pl: (typeof gameState.players)[number]) => {
    if (pl.roleId === 'drunk' && gameState.roundNumber >= 3 && pl.drunkRealRoleId) {
      return {
        roleId: pl.drunkRealRoleId,
        faction: ROLES_BY_ID[pl.drunkRealRoleId]?.faction ?? pl.faction,
      };
    }
    return { roleId: pl.roleId, faction: pl.faction };
  };

  const isMadman = pState.roleId === 'madman' && Boolean(pState.madmanState?.fakeRoleId);
  const madmanState = isMadman ? pState.madmanState : undefined;
  const madmanFakeActions = (
    room.nightActionsAccumulator as {
      madmanFakeActions?: Record<
        PlayerId,
        {
          fakeRoleId?: string;
          action?: { heal?: boolean; poisonTargetId?: PlayerId | null };
        }
      >;
    }
  ).madmanFakeActions;
  const madmanFakeAction = isMadman ? madmanFakeActions?.[playerId] : undefined;

  const isDrunkAwakened =
    !isMadman &&
    pState.roleId === 'drunk' &&
    gameState.roundNumber >= 3 &&
    Boolean(pState.drunkRealRoleId);
  const effectiveRoleId = isMadman
    ? madmanState!.fakeRoleId
    : isDrunkAwakened
      ? pState.drunkRealRoleId!
      : pState.roleId;
  const effectiveInitialRoleId = isMadman ? madmanState!.fakeRoleId : pState.initialRoleId;
  const effectiveFaction = isMadman
    ? 'VILLAGER'
    : isDrunkAwakened
      ? (ROLES_BY_ID[pState.drunkRealRoleId!]?.faction ?? pState.faction)
      : pState.faction;

  const usedHealThisNight = isMadman
    ? Boolean(madmanFakeAction?.action?.heal)
    : Boolean(room.nightActionsAccumulator.witch?.heal);
  const usedPoisonThisNight = isMadman
    ? Boolean(madmanFakeAction?.action?.poisonTargetId)
    : Boolean(room.nightActionsAccumulator.witch?.poisonTargetId);
  const disallowBothPotions = room.settings.allowWitchBothPotionsSameNight === false;
  const baseWitchHealUsed = isMadman
    ? Boolean(madmanState?.witchHealUsed)
    : Boolean(gameState.witchHealUsed);
  const baseWitchPoisonUsed = isMadman
    ? Boolean(madmanState?.witchPoisonUsed)
    : Boolean(gameState.witchPoisonUsed);
  const effectiveWitchHealUsed = Boolean(
    baseWitchHealUsed || usedHealThisNight || (disallowBothPotions && usedPoisonThisNight)
  );
  const effectiveWitchPoisonUsed = Boolean(
    baseWitchPoisonUsed || usedPoisonThisNight || (disallowBothPotions && usedHealThisNight)
  );

  const extendedGameState = gameState as typeof gameState & {
    alphaWolfHowlUsed?: boolean;
    alphaWolfHowlActiveToday?: boolean;
    voodooSilencedPlayerId?: PlayerId | null;
    lastVoodooTargetId?: PlayerId | null;
    mutedPlayerIds?: PlayerId[];
  };
  const extendedPlayerState = pState as typeof pState & {
    voodooChargesLeft?: number;
  };

  const skills: PlayerPrivateView['skills'] = {
    witchHealUsed: effectiveWitchHealUsed,
    witchPoisonUsed: effectiveWitchPoisonUsed,
    lastProtectedPlayerId: isMadman
      ? (madmanState?.lastProtectedPlayerId ?? null)
      : gameState.lastProtectedPlayerId,
    elderHp: pState.elderHp ?? (isDrunkAwakened && effectiveRoleId === 'elder' ? 2 : undefined),
    accursedWolfUsed: gameState.accursedWolfUsed,
    isMuted: pState.id === gameState.mutedPlayerId || Boolean(pState.isMuted),
    isVoteSilencedToday: Boolean(
      extendedGameState.voodooSilencedPlayerId &&
        extendedGameState.voodooSilencedPlayerId === playerId
    ),
    foxLostPower: isMadman ? Boolean(madmanState?.foxLostPower) : Boolean(gameState.foxLostPower),
    piUsed: isMadman ? Boolean(madmanState?.piUsed) : Boolean(gameState.piUsed),
    troublemakerUsed: isMadman
      ? Boolean(madmanState?.troublemakerUsed)
      : Boolean(gameState.troublemakerUsed),
    isEnchanted: Boolean(pState.isEnchanted),
    isCultMember: Boolean(pState.isCultMember),
    doppelgangerTargetId:
      pState.doppelgangerTargetId ?? (room.nightActionsAccumulator.doppelganger?.targetId ?? null),
    drunkRealRoleId:
      (pState.roleId === 'drunk' || pState.initialRoleId === 'drunk') && gameState.roundNumber >= 3
        ? (pState.drunkRealRoleId ?? null)
        : undefined,
    silverShieldActiveTonight: Boolean(gameState.lunarState?.silverShieldActiveTonight),
    mistyMoonActiveTonight: Boolean(gameState.lunarState?.mistyMoonActiveTonight),
  };

  if (!isMadman && effectiveRoleId === 'alpha_wolf') {
    const hasAnyWolfDied = gameState.players.some(
      (p) => !p.isAlive && isWolfSpeciesPlayer(p, gameState.roundNumber)
    );
    const alphaWolfHowlUsed = Boolean(extendedGameState.alphaWolfHowlUsed);
    skills.alphaWolfHowlUsed = alphaWolfHowlUsed;
    skills.canUseAlphaWolfHowl = Boolean(
      pState.isAlive &&
        !alphaWolfHowlUsed &&
        hasAnyWolfDied &&
        (gameState.phase === 'DAY_DISCUSS' || gameState.phase === 'DAY_VOTE')
    );
    skills.alphaWolfHowlLockedReason =
      !alphaWolfHowlUsed && !hasAnyWolfDied
        ? 'Cần có ít nhất 1 đồng đội Sói ngã xuống để mở khóa.'
        : null;
  }

  if (!isMadman && effectiveRoleId === 'voodoo_wolf') {
    skills.voodooChargesLeft =
      extendedPlayerState.voodooChargesLeft ?? (gameState.players.length >= 12 ? 3 : 2);
    skills.lastVoodooTargetId = extendedGameState.lastVoodooTargetId ?? null;
  }

  if (
    !isMadman &&
    gameState.phase !== 'FIRST_NIGHT_SETUP' &&
    (effectiveRoleId === 'mason' || pState.initialRoleId === 'mason')
  ) {
    skills.masonPartnerIds = gameState.players
      .filter((p) => {
        const otherRole =
          p.roleId === 'drunk' && gameState.roundNumber >= 3 && p.drunkRealRoleId
            ? p.drunkRealRoleId
            : p.roleId;
        return (p.initialRoleId === 'mason' || otherRole === 'mason') && p.id !== playerId;
      })
      .map((p) => p.id);
  }

  if (effectiveRoleId === 'wild_child' || pState.initialRoleId === 'wild_child') {
    skills.roleModelId =
      pState.roleModelId ?? (room.nightActionsAccumulator.wildChild?.targetId ?? null);
  }

  if (effectiveRoleId === 'dire_wolf' || pState.initialRoleId === 'dire_wolf') {
    skills.companionId =
      pState.companionId ?? (room.nightActionsAccumulator.direWolf?.targetId ?? null);
  }

  if (effectiveRoleId === 'hoodlum' || pState.initialRoleId === 'hoodlum') {
    skills.hoodlumTargetIds =
      pState.hoodlumTargetIds ??
      (room.nightActionsAccumulator.hoodlum
        ? [
            room.nightActionsAccumulator.hoodlum.target1,
            room.nightActionsAccumulator.hoodlum.target2,
          ]
        : null);
  }

  if (effectiveRoleId === 'arsonist') {
    skills.dousedPlayerIds = gameState.players
      .filter((p) => p.isAlive && p.isDoused === true)
      .map((p) => p.id);
    skills.arsonistMaxDouse = getArsonistMaxDousePerNight(gameState.players.length);
  }

  if (!isMadman && effectiveRoleId === 'plaguebearer') {
    const plagueState = gameState as typeof gameState & {
      plagueLastNightInfectedIds?: PlayerId[];
    };
    skills.infectedPlayerIds = gameState.players
      .filter((p) => p.isAlive && p.isInfected && p.id !== playerId)
      .map((p) => p.id);
    skills.pestilenceAwakened = Boolean(gameState.pestilenceAwakened);
    (skills as typeof skills & { lastNightInfectedIds?: PlayerId[] }).lastNightInfectedIds = (
      plagueState.plagueLastNightInfectedIds ?? []
    ).filter(
      (id) =>
        id !== playerId && gameState.players.some((p) => p.id === id && p.isAlive && p.isInfected)
    );
  }

  if (!isMadman && effectiveRoleId === 'alchemist') {
    const alchemistState = gameState as typeof gameState & {
      alchemistCleanseUsed?: boolean;
      alchemistSustainUsed?: boolean;
      alchemistPoisonUsed?: boolean;
      alchemistCleanseResult?: { targetId: PlayerId; hadDebuff: boolean } | null;
    };
    skills.alchemistCleanseUsed = Boolean(alchemistState.alchemistCleanseUsed);
    skills.alchemistSustainUsed = Boolean(alchemistState.alchemistSustainUsed);
    skills.alchemistPoisonUsed = Boolean(alchemistState.alchemistPoisonUsed);
    skills.alchemistCleanseResult = alchemistState.alchemistCleanseResult ?? null;
  }

  const delayedPlayerState = pState as typeof pState & {
    delayedDeathDay?: number | null;
    delayedDeathCause?: 'ALCHEMIST_POISON' | 'SUSTAINED_FATAL' | null;
  };
  if (
    pState.isAlive &&
    delayedPlayerState.delayedDeathDay === gameState.roundNumber &&
    delayedPlayerState.delayedDeathCause
  ) {
    skills.delayedDeathWarning = delayedPlayerState.delayedDeathCause;
  }

  if (
    room.settings.arsonistTargetKnowsDoused === true &&
    pState.isAlive &&
    pState.isDoused === true
  ) {
    skills.isDoused = true;
  }

  if (effectiveRoleId === 'vigilante') {
    skills.vigilanteBulletsLeft = isMadman
      ? (madmanState?.vigilanteBulletsLeft ?? 2)
      : (pState.vigilanteBulletsLeft ?? 2);
  }

  if (
    effectiveRoleId === 'priest' &&
    pState.isAlive &&
    gameState.phase === 'DAY_DISCUSS' &&
    !gameState.priestUsed &&
    !gameState.villagePowerStripped
  ) {
    skills.canUsePriestHolyWater = true;
  }

  let investigationResult: PlayerPrivateView['investigationResult'] = null;
  let lunarActions: PlayerPrivateView['lunarActions'] = null;
  let turnDeadlineAt: number | null = null;
  let turnPausedRemainingSeconds: number | null = null;

  // Xử lý theo từng pha game
  const isNightIntroActive =
    gameState.phase === 'NIGHT' &&
    (room.nightIntroUntil != null || room.nightIntroRemainingMs != null);

  if (gameState.phase === 'NIGHT' && !isNightIntroActive && room.nightTurnPlan.length > 0) {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (currentTurn) {
      const isMyTurn = currentTurn.activePlayerIds.includes(playerId);
      if (isMyTurn && currentTurn.canAct && pState.isAlive) {
        canActCurrentTurn = !room.nightActionAcks.has(playerId);
        turnKey = currentTurn.turnKey;
        turnDeadlineAt = room.timers.deadlineAt ?? null;
        turnPausedRemainingSeconds =
          room.timers.isPaused && room.timers.remainingBeforePause != null
            ? Math.max(0, Math.ceil(room.timers.remainingBeforePause / 1000))
            : null;

        // Tính mục tiêu hợp lệ cho từng lượt
        validTargets = calculateNightValidTargets(room, playerId, currentTurn.turnKey);

        // Lưu thông tin nạn nhân bầy Sói cho Sói nguyền và Phù thủy
        if (
          !isMadman &&
          (currentTurn.turnKey === 'wolf_accursed' ||
            currentTurn.turnKey === 'night_wolf_accursed' ||
            (currentTurn.turnKey === 'witch' && room.settings.witchKnowsVictim))
        ) {
          skills.wolfPackVictimId = getRawWolfPackVictim(room);
        }

        if (currentTurn.turnKey === 'wolf_pack' && gameState.wolfCubDoubleKillNextNight) {
          skills.wolfCubDoubleKillNextNight = true;
        }

        // Nếu Phù thủy biết nạn nhân bị cắn đêm nay (đã lọc qua Bảo vệ và Sói nguyền)
        if (currentTurn.turnKey === 'witch' && room.settings.witchKnowsVictim) {
          if (isMadman) {
            const victims = pickMadmanDecoyVictimIds(room, playerId);
            skills.witchVictimIds = victims;
            skills.witchVictimId = victims[0] ?? null;
          } else {
            const victims = getWolfPackVictimCandidates(room);
            skills.witchVictimIds = victims;
            skills.witchVictimId = victims[0] ?? null;
          }
        }
      }
    }

    if (isMadman) {
      investigationResult = room.investigationResultsByPlayer?.[playerId] ?? null;
    } else if (room.investigationResultsByPlayer?.[playerId]) {
      investigationResult = room.investigationResultsByPlayer[playerId];
    } else if (effectiveRoleId === 'seer' && room.seerInvestigationResult) {
      investigationResult = room.seerInvestigationResult;
    } else if (
      effectiveRoleId === 'apprentice_seer' &&
      room.seerInvestigationResult &&
      !gameState.players.some((p) => p.isAlive && getEffectiveIdentity(p).roleId === 'seer')
    ) {
      investigationResult = room.seerInvestigationResult;
    } else if (effectiveRoleId === 'sorcerer' && room.sorcererInvestigationResult) {
      investigationResult = {
        targetId: room.sorcererInvestigationResult.targetId,
        result: room.sorcererInvestigationResult.mistyMoon
          ? Boolean(room.sorcererInvestigationResult.hasWerewolf)
          : room.sorcererInvestigationResult.isSeer,
        hasWerewolf: room.sorcererInvestigationResult.hasWerewolf,
        inspectedPlayerIds: room.sorcererInvestigationResult.inspectedPlayerIds,
        mistyMoon: room.sorcererInvestigationResult.mistyMoon,
      };
    } else if (
      (effectiveRoleId === 'aura_seer' || pState.initialRoleId === 'aura_seer') &&
      room.auraInvestigationResult
    ) {
      investigationResult = room.auraInvestigationResult;
    } else if (
      (effectiveRoleId === 'fox' || pState.initialRoleId === 'fox') &&
      room.foxInvestigationResult
    ) {
      investigationResult = {
        targetId: room.foxInvestigationResult.targetId,
        result: room.foxInvestigationResult.hasWerewolf,
        hasWerewolf: room.foxInvestigationResult.hasWerewolf,
        inspectedPlayerIds: room.foxInvestigationResult.inspectedPlayerIds,
        keptPower: room.foxInvestigationResult.keptPower,
      };
    } else if (
      (effectiveRoleId === 'pi' || pState.initialRoleId === 'pi') &&
      room.piInvestigationResult
    ) {
      investigationResult = {
        targetId: room.piInvestigationResult.targetId,
        result: room.piInvestigationResult.hasWerewolf,
        hasWerewolf: room.piInvestigationResult.hasWerewolf,
        inspectedPlayerIds: room.piInvestigationResult.inspectedPlayerIds,
      };
    } else if (effectiveRoleId === 'medium' && room.mediumInvestigationResult) {
      investigationResult = {
        targetId: room.mediumInvestigationResult.targetId,
        result: room.mediumInvestigationResult.roleId,
        inspectedRoleId: room.mediumInvestigationResult.roleId,
        inspectedFaction: room.mediumInvestigationResult.faction,
      };
    }
  } else if (gameState.phase === 'DAY_MAYOR_ELECTION') {
    const mayorBallots = gameState.dayState?.mayorBallots ?? {};
    hasVotedCurrentPhase = Object.prototype.hasOwnProperty.call(mayorBallots, playerId);
    myVoteTargetId = hasVotedCurrentPhase ? (mayorBallots[playerId] ?? null) : null;
    if (pState.isAlive) {
      canActCurrentTurn = !hasVotedCurrentPhase;
      turnKey = 'mayor_election';
      validTargets = gameState.players.filter((p) => p.isAlive).map((p) => p.id);
    }
  } else if (
    (gameState.phase === 'DAY_DISCUSS' ||
      (gameState.phase === 'DAY_VOTE' &&
        !gameState.lunarState?.retributionState &&
        !gameState.lunarState?.nightmareState)) &&
    !room.pendingDayVerdict?.isPendingNextNight
  ) {
    const isLocked = gameState.dayState?.voteLocked ?? true;
    const ballots = gameState.dayState?.ballots ?? {};
    hasVotedCurrentPhase = Object.prototype.hasOwnProperty.call(ballots, playerId);
    myVoteTargetId = hasVotedCurrentPhase ? (ballots[playerId] ?? null) : null;
    if (pState.isAlive && getEffectiveVoterWeight(gameState, pState) > 0 && !isLocked) {
      canActCurrentTurn = !hasVotedCurrentPhase;
      turnKey = 'day_vote';
      validTargets = gameState.players
        .filter((p) => p.isAlive && p.id !== playerId)
        .map((p) => p.id);
    }
  } else if (gameState.phase === 'DAY_RUNOFF') {
    const candidates = gameState.dayState?.runoffCandidates ?? [];
    const runoffBallots = gameState.dayState?.runoffBallots ?? {};
    hasVotedCurrentPhase = Object.prototype.hasOwnProperty.call(runoffBallots, playerId);
    myVoteTargetId = hasVotedCurrentPhase ? (runoffBallots[playerId] ?? null) : null;
    if (pState.isAlive && getEffectiveVoterWeight(gameState, pState) > 0) {
      canActCurrentTurn = !hasVotedCurrentPhase;
      turnKey = 'runoff_vote';
      validTargets = candidates;
    }
  } else if (gameState.phase === 'HUNTER_SHOT') {
    if (gameState.pendingHunterShotPlayerId === playerId) {
      canActCurrentTurn = true;
      turnKey = 'hunter_shot';
      validTargets = gameState.players
        .filter((p) => p.isAlive && p.id !== playerId)
        .map((p) => p.id);
    }
  } else if (gameState.phase === 'MAYOR_SUCCESSION') {
    if (gameState.pendingMayorSuccessionPlayerId === playerId) {
      canActCurrentTurn = true;
      turnKey = 'mayor_succession';
      validTargets = gameState.players
        .filter((p) => p.isAlive && p.id !== playerId)
        .map((p) => p.id);
    }
  } else if (gameState.phase === 'LUNAR_SEANCE' && gameState.lunarState?.seanceState) {
    const seance = gameState.lunarState.seanceState;
    const canPickSeanceQuestion =
      seance.stage === 'PICK_QUESTION' && seance.mediumPlayerId === playerId;
    const canAnswerSeance =
      seance.stage === 'WAIT_ANSWER' && seance.targetDeadPlayerId === playerId;
    if (canPickSeanceQuestion || canAnswerSeance) {
      canActCurrentTurn = true;
      turnKey = canPickSeanceQuestion ? 'lunar_seance_pick' : 'lunar_seance_answer';
    }
    lunarActions = {
      canPickSeanceQuestion,
      canAnswerSeance,
      canMarkLastEcho: false,
      seanceQuestions: canPickSeanceQuestion
        ? (Object.entries(SEANCE_QUESTIONS) as Array<[SeanceQuestionId, string]>).map(
            ([id, text]) => ({ id, text })
          )
        : undefined,
    };
  } else if (gameState.phase === 'LAST_ECHO_MARK') {
    const activeExecutorId = gameState.lunarState?.lastEchoState?.activeExecutorId ?? null;
    if (activeExecutorId === playerId) {
      canActCurrentTurn = true;
      turnKey = 'last_echo_mark';
      validTargets = gameState.players.filter((p) => p.isAlive).map((p) => p.id);
    }
    lunarActions = {
      canPickSeanceQuestion: false,
      canAnswerSeance: false,
      canMarkLastEcho: activeExecutorId === playerId,
    };
  }

  // Đồng đội (Teammates):
  // 1. Sói thấy nhau (bao gồm White Wolf; Dream Wolf chỉ thấy khi đã thức tỉnh)
  // 2. Kẻ phản bội (Minion) chỉ thấy Sói ở Đêm 1
  const teammates: PlayerPrivateView['teammates'] = [];

  if (gameState.phase !== 'FIRST_NIGHT_SETUP') {
    const isWolfMember = effectiveFaction === 'WEREWOLF' || effectiveRoleId === 'white_wolf';

    if (isWolfMember && (effectiveRoleId !== 'dream_wolf' || gameState.dreamWolfAwakened)) {
      for (const pl of gameState.players) {
        if (pl.id === playerId) continue;
        const other = getEffectiveIdentity(pl);
        const isOtherWolf = other.faction === 'WEREWOLF' || other.roleId === 'white_wolf';
        if (isOtherWolf && other.roleId !== 'minion') {
          // Sói thường chỉ thấy Sói trắng là 'werewolf' bình thường để bảo mật danh tính
          const displayedRoleId =
            other.roleId === 'white_wolf' && effectiveRoleId !== 'white_wolf'
              ? 'werewolf'
              : other.roleId;

          teammates.push({
            id: pl.id,
            name: pl.name,
            roleId: displayedRoleId,
          });
        }
      }
    } else if (effectiveRoleId === 'minion' && gameState.roundNumber === 1) {
      // Minion thấy ai là Sói ở Đêm 1 (Sói trắng cũng hiển thị là 'werewolf')
      for (const pl of gameState.players) {
        if (pl.id === playerId) continue;
        const other = getEffectiveIdentity(pl);
        const isOtherWolf = other.faction === 'WEREWOLF' || other.roleId === 'white_wolf';
        if (isOtherWolf && other.roleId !== 'minion') {
          const displayedRoleId = other.roleId === 'white_wolf' ? 'werewolf' : other.roleId;

          teammates.push({
            id: pl.id,
            name: pl.name,
            roleId: displayedRoleId,
          });
        }
      }
    }

    // 3. Hội Tam Điểm (Mason) nhận diện anh em
    if (!isMadman && (effectiveRoleId === 'mason' || pState.initialRoleId === 'mason')) {
      for (const pl of gameState.players) {
        if (pl.id === playerId) continue;
        const other = getEffectiveIdentity(pl);
        if (pl.initialRoleId === 'mason' || other.roleId === 'mason') {
          teammates.push({
            id: pl.id,
            name: pl.name,
            roleId: 'mason',
          });
        }
      }
    }
  }

  if (
    gameState.phase === 'NIGHT' &&
    room.nightIntroUntil == null &&
    pState.isAlive
  ) {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (
      currentTurn &&
      (currentTurn.turnKey === 'wolf_pack' || currentTurn.turnKey === 'night_wolf_pack') &&
      currentTurn.activePlayerIds.includes(playerId)
    ) {
      const livingActiveWolves = currentTurn.activePlayerIds.filter((id) => {
        const gsWolf = gameState.players.find((p) => p.id === id);
        const rpWolf = room.players.get(id);
        return Boolean(gsWolf?.isAlive && !rpWolf?.leftRoom);
      });
      skills.wolfPackDrafts = { ...(room.wolfPackDraftTargets ?? {}) };
      skills.wolfPackConfirmedIds = currentTurn.activePlayerIds.filter((id) =>
        room.nightActionAcks.has(id)
      );
      skills.wolfPackLocked = Boolean(room.nightPostActionPending);
      skills.wolfPackRequiresFinalConfirm = livingActiveWolves.length >= 2;
      skills.wolfPackAllPicked =
        livingActiveWolves.length > 0 &&
        livingActiveWolves.every((id) => room.nightActionAcks.has(id));
      skills.wolfPackFinalConfirmedIds = livingActiveWolves.filter((id) =>
        room.wolfPackFinalConfirmIds?.has(id)
      );
    }
  }

  if (room.timers.isPaused) {
    canActCurrentTurn = false;
    if (lunarActions) {
      lunarActions = {
        ...lunarActions,
        canPickSeanceQuestion: false,
        canAnswerSeance: false,
        canMarkLastEcho: false,
      };
    }
  }

  const isNightRiderView = effectiveRoleId === 'night_rider';
  let nightRiderBoostUsed: boolean | undefined;
  let nightRiderSteerDirection: 'LEFT' | 'RIGHT' | null | undefined;
  let aliveLeftNeighbor: PlayerPrivateView['aliveLeftNeighbor'];
  let aliveRightNeighbor: PlayerPrivateView['aliveRightNeighbor'];

  if (isNightRiderView) {
    const nightRiderPlayerState = pState as typeof pState & {
      nightRiderBoostUsed?: boolean;
      nightRiderSteerDirection?: 'LEFT' | 'RIGHT' | null;
    };
    const madmanNightRiderState = madmanState as
      | (NonNullable<typeof madmanState> & {
          nightRiderBoostUsed?: boolean;
          nightRiderSteerDirection?: 'LEFT' | 'RIGHT' | null;
        })
      | undefined;
    nightRiderBoostUsed = isMadman
      ? Boolean(madmanNightRiderState?.nightRiderBoostUsed)
      : Boolean(nightRiderPlayerState.nightRiderBoostUsed);
    nightRiderSteerDirection = isMadman
      ? (madmanNightRiderState?.nightRiderSteerDirection ?? null)
      : (nightRiderPlayerState.nightRiderSteerDirection ?? null);

    const neighbors = getAliveNeighbors(gameState.players, playerId);
    aliveLeftNeighbor = neighbors
      ? {
          id: neighbors.left.id,
          seatIndex: neighbors.left.seatIndex,
          username: neighbors.left.name,
        }
      : null;
    aliveRightNeighbor = neighbors
      ? {
          id: neighbors.right.id,
          seatIndex: neighbors.right.seatIndex,
          username: neighbors.right.name,
        }
      : null;
  }

  return {
    playerId: pState.id,
    seatIndex: pState.seatIndex,
    isAlive: pState.isAlive,
    roleId: effectiveRoleId,
    initialRoleId: effectiveInitialRoleId,
    faction: effectiveFaction,
    isMayor: gameState.mayorId === playerId,
    loverId: pState.loverId ?? null,
    isCrossFactionCouple: pState.isCrossFactionCouple,
    canActCurrentTurn,
    hasVotedCurrentPhase,
    myVoteTargetId,
    turnKey,
    turnDeadlineAt,
    turnPausedRemainingSeconds,
    validTargets,
    skills,
    teammates,
    investigationResult,
    lunarActions,
    ...(isNightRiderView
      ? {
          nightRiderBoostUsed,
          nightRiderSteerDirection,
          aliveLeftNeighbor,
          aliveRightNeighbor,
        }
      : {}),
    ...hostSecretFields,
  };
}

/**
 * Tính toán danh sách target hợp lệ cho từng lượt đêm.
 */
function calculateNightValidTargets(
  room: RoomState,
  playerId: PlayerId,
  turnKey: string
): PlayerId[] {
  const gameState = room.gameState;
  if (!gameState) return [];

  const livingPlayers = gameState.players.filter((p) => p.isAlive);

  switch (turnKey) {
    case 'cupid':
      return room.settings.allowCupidSelfMatch === false
        ? livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id)
        : livingPlayers.map((p) => p.id);

    case 'bodyguard': {
      const disallowSelfProtect = gameState.settings.allowBodyguardSelfProtect === false;
      // Không được bảo vệ cùng 1 người 2 đêm liên tiếp (trừ khi Khiên Bạc đang hiệu lực)
      if (gameState.lunarState?.silverShieldActiveTonight) {
        return livingPlayers
          .filter((p) => !disallowSelfProtect || p.id !== playerId)
          .map((p) => p.id);
      }
      const actorState = gameState.players.find((p) => p.id === playerId);
      const lastProtectedId =
        actorState?.roleId === 'madman' && actorState.madmanState?.fakeRoleId
          ? (actorState.madmanState.lastProtectedPlayerId ?? null)
          : gameState.lastProtectedPlayerId;
      return livingPlayers
        .filter((p) => p.id !== lastProtectedId && (!disallowSelfProtect || p.id !== playerId))
        .map((p) => p.id);
    }

    case 'wolf_pack':
      if (room.settings.allowWolfFriendlyFire) {
        return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);
      }
      return livingPlayers
        .filter((p) => p.faction !== 'WEREWOLF' && !isWolfSpeciesPlayer(p, gameState.roundNumber))
        .map((p) => p.id);

    case 'white_wolf':
    case 'night_white_wolf':
      // Sói trắng cắn các Sói khác (kể cả shadow_wolf)
      return livingPlayers
        .filter(
          (p) =>
            p.id !== playerId &&
            (p.faction === 'WEREWOLF' || isWolfSpeciesPlayer(p, gameState.roundNumber))
        )
        .map((p) => p.id);

    case 'transporter':
    case 'night_transporter':
      return livingPlayers.map((p) => p.id);

    case 'medium':
    case 'night_medium':
      return gameState.players.filter((p) => !p.isAlive).map((p) => p.id);

    case 'arsonist':
    case 'night_arsonist':
    case 'vigilante':
    case 'night_vigilante':
      return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);

    case 'plaguebearer':
    case 'night_plaguebearer': {
      if (gameState.pestilenceAwakened) {
        return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);
      }
      const uninfected = livingPlayers.filter((p) => p.id !== playerId && !p.isInfected);
      return (uninfected.length > 0 ? uninfected : livingPlayers.filter((p) => p.id !== playerId)).map(
        (p) => p.id
      );
    }

    case 'seer':
    case 'apprentice_seer':
    case 'sorcerer':
      // Soi người khác còn sống
      return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);

    case 'witch':
      // Khóa Bình Độc không tự đầu độc chính mình (Bình Cứu dùng witchVictims & allowWitchSelfHeal)
      return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);

    case 'alchemist':
    case 'night_alchemist':
      // Trả về tất cả người còn sống (UI tự lọc self cho POISON / SUSTAIN khi allowWitchSelfHeal === false)
      return livingPlayers.map((p) => p.id);

    case 'night_rider':
    case 'night_night_rider':
      return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);

    case 'wild_child':
    case 'night_wild_child':
    case 'dire_wolf':
    case 'night_dire_wolf':
    case 'hoodlum':
    case 'night_hoodlum':
      return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);

    case 'mason':
    case 'night_mason':
      return [];

    case 'aura_seer':
    case 'night_aura_seer':
      return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);

    case 'fox':
    case 'night_fox':
    case 'pi':
    case 'night_pi':
      return livingPlayers.map((p) => p.id);

    case 'spellcaster':
    case 'night_spellcaster': {
      const actorState = gameState.players.find((p) => p.id === playerId);
      const lastMutedId =
        actorState?.roleId === 'madman' && actorState.madmanState?.fakeRoleId
          ? (actorState.madmanState.lastMutedPlayerId ?? null)
          : gameState.lastMutedPlayerId;
      return livingPlayers
        .filter((p) => !lastMutedId || p.id !== lastMutedId)
        .map((p) => p.id);
    }

    case 'voodoo_wolf':
    case 'night_voodoo_wolf': {
      const lastVoodooTargetId = (
        gameState as typeof gameState & { lastVoodooTargetId?: PlayerId | null }
      ).lastVoodooTargetId;
      return livingPlayers
        .filter((p) => !lastVoodooTargetId || p.id !== lastVoodooTargetId)
        .map((p) => p.id);
    }

    case 'troublemaker':
    case 'night_troublemaker':
      return [];

    case 'big_bad_wolf':
    case 'night_big_bad_wolf': {
      const packVictims = new Set(getWolfPackVictimCandidates(room));
      return livingPlayers
        .filter((p) => {
          if (p.id === playerId) return false;
          if (packVictims.has(p.id)) return false;
          if (!room.settings.allowWolfFriendlyFire) {
            if (p.faction === 'WEREWOLF' || p.roleId === 'white_wolf') {
              return false;
            }
          }
          return true;
        })
        .map((p) => p.id);
    }

    case 'wolf_accursed':
    case 'night_wolf_accursed': {
      const victimId = getRawWolfPackVictim(room);
      if (victimId) {
        const victimPlayer = gameState.players.find((p) => p.id === victimId);
        if (victimPlayer && victimPlayer.isAlive) {
          if (
            !room.settings.allowWolfFriendlyFire &&
            (victimPlayer.faction === 'WEREWOLF' ||
              isWolfSpeciesPlayer(victimPlayer, gameState.roundNumber))
          ) {
            return [];
          }
          return [victimId];
        }
      }
      return [];
    }

    case 'doppelganger':
    case 'night_doppelganger':
      return livingPlayers.filter((p) => p.id !== playerId).map((p) => p.id);

    case 'pied_piper':
    case 'night_pied_piper':
      return livingPlayers.filter((p) => p.id !== playerId && !p.isEnchanted).map((p) => p.id);

    case 'cult_leader':
    case 'night_cult_leader':
      return livingPlayers.filter((p) => p.id !== playerId && !p.isCultMember).map((p) => p.id);

    default:
      return [];
  }
}

function pickMadmanDecoyVictimIds(
  room: RoomState,
  madmanPlayerId: PlayerId
): PlayerId[] {
  const gameState = room.gameState;
  if (!gameState) return [];
  if (gameState.settings.firstNightNoKill && gameState.roundNumber === 1) {
    return [];
  }
  const candidates = gameState.players
    .filter((p) => p.isAlive && p.id !== madmanPlayerId)
    .sort((a, b) => a.seatIndex - b.seatIndex);
  if (candidates.length === 0) return [];

  const actorState = gameState.players.find((p) => p.id === madmanPlayerId);
  const madmanNoiseSeed = (
    actorState?.madmanState as { noiseSeed?: number } | undefined
  )?.noiseSeed;
  const baseSeed =
    typeof madmanNoiseSeed === 'number' && Number.isFinite(madmanNoiseSeed)
      ? madmanNoiseSeed
      : (room.currentNightSeed ?? 0);
  const seed = baseSeed + gameState.roundNumber * 31 + madmanPlayerId.length * 7;
  const isDoubleKillNight = Boolean(
    gameState.wolfCubDoubleKillNextNight || gameState.lunarState?.wolfDoubleKillTonight
  );
  const targetCount = Math.min(isDoubleKillNight ? 2 : 1, candidates.length);

  const firstIdx = Math.abs(Math.floor(seed)) % candidates.length;
  const result: PlayerId[] = [candidates[firstIdx].id];
  if (targetCount > 1) {
    const secondOffset = 1 + (Math.abs(Math.floor(seed * 7 + 13)) % (candidates.length - 1));
    const secondIdx = (firstIdx + secondOffset) % candidates.length;
    result.push(candidates[secondIdx].id);
  }
  return result;
}

/**
 * Lấy mục tiêu thô bầy sói đã vote cắn (chưa kiểm tra bảo vệ hay lời nguyền).
 */
export function getRawWolfPackVictim(room: RoomState): PlayerId | null {
  if (room.gameState?.settings.firstNightNoKill && room.gameState.roundNumber === 1) {
    return null;
  }

  if (room.gameState) {
    const rawTargets = getRawWolfTargets(
      room.gameState,
      room.nightActionsAccumulator,
      room.currentNightSeed
    );
    return rawTargets[0] ?? null;
  }

  const wolfActions = room.nightActionsAccumulator.wolfPack;
  if (wolfActions && !wolfActions.isSkip) {
    if (wolfActions.targets && wolfActions.targets.length > 0) {
      return wolfActions.targets[0];
    }

    // Fallback: Tally trực tiếp từ individualVotes nếu targets chưa được gán
    if (wolfActions.individualVotes) {
      const counts = new Map<PlayerId, number>();
      for (const targetId of Object.values(wolfActions.individualVotes)) {
        if (targetId) {
          counts.set(targetId, (counts.get(targetId) ?? 0) + 1);
        }
      }
      if (counts.size > 0) {
        const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
        return sorted[0][0];
      }
    }
  }

  if (room.nightActionsAccumulator.bigBadWolf?.targetId) {
    return room.nightActionsAccumulator.bigBadWolf.targetId;
  }

  return null;
}

/**
 * Lấy toàn bộ danh sách nạn nhân sói cắn tạm thời để gửi cho Phù thủy biết.
 * Nhất quán với getWitchVictimsPreview (xử lý big_bad_wolf, wolfCubDoubleKillNextNight,
 * bảo vệ trùng đêm trước, villagePowerStripped và lời nguyền Sói nguyền).
 */
export function getWolfPackVictimCandidates(room: RoomState): PlayerId[] {
  if (room.gameState) {
    return getWitchVictimsPreview(
      room.gameState,
      room.nightActionsAccumulator,
      room.currentNightSeed
    );
  }

  const rawVictim = getRawWolfPackVictim(room);
  if (!rawVictim) return [];

  const protectedId = room.nightActionsAccumulator.bodyguard?.targetId;

  if (rawVictim === protectedId) {
    return [];
  }

  return [rawVictim];
}

/**
 * Lấy mục tiêu sói cắn đầu tiên tạm thời để gửi cho Phù thủy biết (tương thích ngược).
 */
export function getWolfPackVictimCandidate(room: RoomState): PlayerId | null {
  return getWolfPackVictimCandidates(room)[0] ?? null;
}

/**
 * Tạo PostGameView:
 * Chỉ công bố toàn bộ vai trò và timeline giải mã khi ván chơi kết thúc (GAME_OVER).
 */
export function createPostGameView(room: RoomState): PostGameView | null {
  const gameState = room.gameState;
  if (!gameState || gameState.phase !== 'GAME_OVER') {
    return null;
  }

  const winOutcome = checkWinCondition(gameState) ?? {
    winner: 'DRAW' as const,
    reason: 'Quản trò đã kết thúc ván chơi sớm.',
    winningPlayerIds: [],
  };

  const allRoles = gameState.players.map((p) => ({
    id: p.id,
    name: p.name,
    seatIndex: p.seatIndex,
    initialRoleId: p.initialRoleId,
    finalRoleId: p.roleId,
    drunkRealRoleId: p.drunkRealRoleId ?? null,
    madmanFakeRoleId: p.madmanState?.fakeRoleId ?? null,
    faction: p.faction,
    isAlive: p.isAlive,
  }));

  return {
    winOutcome,
    allRoles,
    deaths: gameState.deaths,
    historyLogs: gameState.historyLogs,
    timeline: gameState.resolvedEvents ?? [],
    matchEvents: (gameState.eventLog ?? []).filter((e) => e.visibility !== 'SYSTEM_DEBUG'),
  };
}
