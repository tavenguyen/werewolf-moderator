import { processDeathCascade } from './deathCascade';
import {
  appendMatchEvent,
  recordWinOutcomeEvent,
  resolveFollowupEventStage,
  snapshotPlayer,
} from './matchLog';
import { resolveNight, type NightResolutionOutput } from './nightResolution';
import { getEffectiveRoleIdForRound, isWolfSpeciesPlayer, ROLES_BY_ID } from './roles';
import { getAliveNeighbors } from './seating';
import {
  createInitialLunarState,
  emitExecutionerRevealIfNeeded,
  resetDayLunarFlagsOnNightStart,
} from './lunarEvents';
import type {
  GameState,
  MadmanFakeState,
  MatchEventMetadata,
  NightActions,
  PlayerId,
  PlayerState,
  RoomSettings,
  WinOutcome,
} from './types';
import { createInitialDayState, passMayorTitle } from './voting';
import { checkWinCondition } from './winConditions';

export interface PlayerSetupInput {
  id: PlayerId;
  name: string;
  seatIndex: number;
  drunkRealRoleId?: string;
  madmanFakeRoleId?: string;
  madmanNoiseSeed?: number;
}

export const MADMAN_FAKE_ROLE_POOL = [
  'seer',
  'aura_seer',
  'fox',
  'pi',
  'medium',
  'witch',
  'bodyguard',
  'transporter',
] as const;

export type MadmanFakeRoleId = (typeof MADMAN_FAKE_ROLE_POOL)[number];

function isMadmanFakeRoleId(roleId: string): roleId is MadmanFakeRoleId {
  return (MADMAN_FAKE_ROLE_POOL as readonly string[]).includes(roleId);
}

function generateMadmanNoiseSeed(): number {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    cryptoObj.getRandomValues(buf);
    return (buf[0] >>> 0) || 1;
  }
  return Math.floor(Math.random() * 0xffffffff) + 1;
}

function pickMadmanFakeRoleId(
  assignedRoleIds: readonly string[],
  usedFakeRoleIds: ReadonlySet<string>,
  seedIndex: number
): MadmanFakeRoleId {
  const inDeck = MADMAN_FAKE_ROLE_POOL.filter((roleId) => assignedRoleIds.includes(roleId));
  const basePool: readonly MadmanFakeRoleId[] = inDeck.length > 0 ? inDeck : MADMAN_FAKE_ROLE_POOL;
  const unused = basePool.filter((roleId) => !usedFakeRoleIds.has(roleId));
  const pool = unused.length > 0 ? unused : basePool;
  return pool[Math.abs(seedIndex) % pool.length] ?? 'seer';
}

export function createInitialMadmanState(
  fakeRoleId: MadmanFakeRoleId,
  noiseSeed?: number
): MadmanFakeState {
  const state: MadmanFakeState = {
    fakeRoleId,
    noiseSeed: noiseSeed ?? generateMadmanNoiseSeed(),
    inspectionCount: 0,
    hasDeliveredMisinfo: false,
    reportedWolfTargetIds: [],
    cachedInfoResults: {},
  };
  if (fakeRoleId === 'witch') {
    state.witchHealUsed = false;
    state.witchPoisonUsed = false;
  } else if (fakeRoleId === 'fox') {
    state.foxLostPower = false;
  } else if (fakeRoleId === 'pi') {
    state.piUsed = false;
  } else if (fakeRoleId === 'bodyguard') {
    state.lastProtectedPlayerId = null;
  }
  return state;
}

const DRUNK_ELIGIBLE_ROLE_POOL = [
  'seer',
  'bodyguard',
  'witch',
  'hunter',
  'aura_seer',
  'fox',
  'pi',
  'spellcaster',
  'troublemaker',
  'bear_tamer',
  'elder',
  'village_idiot',
  'prince',
  'tough_guy',
  'rusty_knight',
  'villager',
] as const;

function pickDrunkRealRoleId(usedRoleIds: Set<string>, seedIndex: number): string {
  const unused = DRUNK_ELIGIBLE_ROLE_POOL.filter((roleId) => !usedRoleIds.has(roleId));
  const pool = unused.length > 0 ? unused : DRUNK_ELIGIBLE_ROLE_POOL;
  return pool[Math.abs(seedIndex) % pool.length] ?? 'villager';
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  revealOnDeath: false,
  allowWolfSkip: false,
  allowWolfFriendlyFire: false,
  witchHealMode: 'AOE',
  witchKnowsVictim: false,
  witchWasteHealOnEmpty: false,
  allowWitchSelfHeal: true,
  tieVoteMode: 'ESCAPE',
  ghostMode: false,
  hasMayor: false,
  allowBodyguardSelfProtect: true,
  allowWitchBothPotionsSameNight: true,
  witchDoubleProtectKills: false,
  firstNightNoKill: false,
  seerRevealMode: 'FACTION',
  allowCupidSelfMatch: true,
  nightWolfTurnSeconds: 120,
  nightRoleTurnSeconds: 30,
  dayDiscussionSeconds: 180,
  autoScaleDayDiscussion: true,
  dayVoteLockSeconds: 60,
  revealVoterIdentities: false,
  lynchThreshold: 'MAJORITY',
  hunterShootsOnPoison: true,
  allowHunterSkipShot: true,
  lunarEventsEnabled: false,
  lunarEventCadence: 'ALTERNATE_DAYS',
  lunarAllowSpiritism: false,
  arsonistTargetKnowsDoused: false,
  spellcasterAnnounceMutedPublicly: true,
  customDeck: {
    werewolf: 2,
    seer: 1,
    bodyguard: 1,
    villager: 2,
  },
};

/**
 * Khởi tạo GameState ban đầu từ danh sách người chơi và role đã gán.
 */
export function createInitialGameState(
  playersInput: PlayerSetupInput[],
  assignedRoleIds: string[],
  settings: Partial<RoomSettings> = {},
  generation: number = 1
): GameState {
  if (playersInput.length < 6 || playersInput.length > 16) {
    throw new Error(`Số lượng người chơi phải từ 6 đến 16 (hiện tại: ${playersInput.length})`);
  }

  if (playersInput.length !== assignedRoleIds.length) {
    throw new Error('Số lượng người chơi không khớp với số lượng vai trò được chia');
  }

  const mergedSettings: RoomSettings = { ...DEFAULT_ROOM_SETTINGS, ...settings };
  const usedRoleIds = new Set<string>(assignedRoleIds);
  const usedMadmanFakeRoles = new Set<string>();

  const players: PlayerState[] = playersInput.map((input, idx) => {
    const roleId = assignedRoleIds[idx] ?? 'villager';
    const def = ROLES_BY_ID[roleId];
    if (!def || !def.implementedInEngine) {
      throw new Error(`Vai trò [${roleId}] chưa được hỗ trợ trong Game Engine`);
    }

    let drunkRealRoleId: string | undefined;
    if (roleId === 'drunk') {
      if (input.drunkRealRoleId && ROLES_BY_ID[input.drunkRealRoleId]?.implementedInEngine) {
        drunkRealRoleId = input.drunkRealRoleId;
      } else {
        drunkRealRoleId = pickDrunkRealRoleId(usedRoleIds, generation - 1 + idx);
        usedRoleIds.add(drunkRealRoleId);
      }
    }

    let madmanState: MadmanFakeState | undefined;
    if (roleId === 'madman') {
      const fakeRoleId =
        input.madmanFakeRoleId && isMadmanFakeRoleId(input.madmanFakeRoleId)
          ? input.madmanFakeRoleId
          : pickMadmanFakeRoleId(assignedRoleIds, usedMadmanFakeRoles, generation - 1 + idx);
      usedMadmanFakeRoles.add(fakeRoleId);
      madmanState = createInitialMadmanState(fakeRoleId, input.madmanNoiseSeed);
    }

    return {
      id: input.id,
      name: input.name,
      seatIndex: input.seatIndex,
      roleId,
      initialRoleId: roleId,
      faction: def?.faction ?? 'VILLAGER',
      isAlive: true,
      voteWeight: 1,
      elderHp: roleId === 'elder' ? 2 : undefined,
      vigilanteBulletsLeft: roleId === 'vigilante' ? 2 : undefined,
      voodooChargesLeft:
        roleId === 'voodoo_wolf' ? (playersInput.length >= 12 ? 3 : 2) : undefined,
      isDoused: false,
      isInfected: roleId === 'plaguebearer',
      drunkRealRoleId,
      ...(madmanState ? { madmanState } : {}),
    };
  });

  return {
    generation,
    roundNumber: 1,
    phase: 'LOBBY',
    players,
    settings: mergedSettings,
    deaths: [],
    witchHealUsed: false,
    witchPoisonUsed: false,
    wolfCubDoubleKillNextNight: false,
    dreamWolfAwakened: false,
    foxLostPower: false,
    piUsed: false,
    troublemakerUsed: false,
    accursedWolfUsed: false,
    alchemistCleanseUsed: false,
    alchemistSustainUsed: false,
    alchemistPoisonUsed: false,
    alchemistCleanseResult: null,
    pestilenceAwakened: false,
    priestUsed: false,
    doubleVoteDay: false,
    villagePowerStripped: false,
    lastMutedPlayerId: null,
    mutedPlayerId: null,
    mutedPlayerIds: [],
    voodooSilencedPlayerId: null,
    lastVoodooTargetId: null,
    alphaWolfHowlUsed: false,
    alphaWolfHowlActiveToday: false,
    mayorId: null,
    pendingHunterShotPlayerId: null,
    pendingHunterQueue: [],
    pendingHunterDeathEventIds: {},
    pendingMayorSuccessionPlayerId: null,
    lunarState: createInitialLunarState(),
    historyLogs: [],
    eventLog: [],
    eventSeq: 0,
  };
}

/**
 * Trả về danh sách người chơi còn sống cần bị nhiễm dịch (tất cả người sống trừ Kẻ gieo dịch).
 */
export function getLivingPlayersForPlague(state: GameState): PlayerState[] {
  return state.players.filter((p) => p.isAlive && p.roleId !== 'plaguebearer');
}

/**
 * Đánh giá tiếng gầm của Gấu thuần hóa (Bear Tamer).
 */
export function evaluateBearGrowl(state: GameState): boolean | undefined {
  const hasBearTamerInGame = state.players.some((p) => p.roleId === 'bear_tamer');
  if (!hasBearTamerInGame) return undefined;

  const bearTamer = state.players.find((p) => p.roleId === 'bear_tamer' && p.isAlive);
  if (!bearTamer) return false;

  if (bearTamer.faction === 'WEREWOLF') {
    return true;
  }

  const neighbors = getAliveNeighbors(state.players, bearTamer.id);
  if (!neighbors) return false;

  return (
    isWolfSpeciesPlayer(neighbors.left, state.roundNumber) ||
    isWolfSpeciesPlayer(neighbors.right, state.roundNumber)
  );
}

/**
 * Phát sinh các thông báo bị động đầu ngày (Gấu gầm, Cấm nói, Phá rối) đúng 1 lần cho vòng hiện tại
 * sau khi mọi pha xen giữa (HUNTER_SHOT, MAYOR_SUCCESSION) đã hoàn tất.
 */
export function emitMorningAnnouncements(state: GameState): void {
  state.bearGrowled = evaluateBearGrowl(state);

  if (state.morningAnnouncedRound === state.roundNumber) {
    return;
  }
  state.morningAnnouncedRound = state.roundNumber;

  if (state.bearGrowled) {
    state.historyLogs.push('Sáng sớm nay, tiếng gấu gầm dữ dội vang vọng khắp ngôi làng!');
    appendMatchEvent(state, {
      roundNumber: state.roundNumber,
      stage: 'DAY_ANNOUNCEMENT',
      actionType: 'BEAR_GROWL',
      visibility: 'PUBLIC',
      actor: null,
      targets: [],
      outcome: 'SUCCESS',
    });
  }

  if (state.mutedPlayerId) {
    const mutedPlayer = state.players.find(
      (p) => p.id === state.mutedPlayerId && p.isAlive
    );
    if (mutedPlayer) {
      const announcePublicly = state.settings.spellcasterAnnounceMutedPublicly !== false;
      if (announcePublicly) {
        state.historyLogs.push(
          `[${mutedPlayer.name}] đã bị phù phép câm lặng và không được phát biểu trong hôm nay!`
        );
      }
      appendMatchEvent(state, {
        roundNumber: state.roundNumber,
        stage: 'DAY_ANNOUNCEMENT',
        actionType: 'MUTE_ANNOUNCE',
        visibility: announcePublicly ? 'PUBLIC' : 'SECRET_NIGHT',
        actor: null,
        targets: [snapshotPlayer(mutedPlayer)],
        outcome: 'SUCCESS',
      });
    } else {
      state.mutedPlayerId = null;
    }
  }

  if (state.doubleVoteDay) {
    appendMatchEvent(state, {
      roundNumber: state.roundNumber,
      stage: 'DAY_ANNOUNCEMENT',
      actionType: 'TROUBLEMAKER_ANNOUNCE',
      visibility: 'PUBLIC',
      actor: null,
      targets: [],
      outcome: 'SUCCESS',
    });
  }
}

/**
 * Bắt đầu pha ban ngày (Day Phase).
 */
export function startDayPhase(state: GameState): GameState {
  const nextState: GameState = structuredClone(state);
  nextState.dayState = createInitialDayState();

  if (nextState.roundNumber === 1 && nextState.settings.hasMayor) {
    nextState.phase = 'DAY_MAYOR_ELECTION';
    nextState.historyLogs.push('Bắt đầu Ngày 1: Toàn làng tiến hành bầu Trưởng làng!');
  } else {
    nextState.phase = 'DAY_DISCUSS';
    nextState.historyLogs.push(`Bắt đầu Ngày ${nextState.roundNumber}: Mở phiên thảo luận làng.`);
  }

  emitMorningAnnouncements(nextState);
  return nextState;
}

/**
 * Điều phối Pha Đêm (Pure Function):
 * Chạy phân giải đêm, chốt người chết, nối pha Thợ săn / Trưởng làng và kiểm tra thắng thua.
 */
export function executeNightPhase(
  state: GameState,
  actions: NightActions,
  randomSeed: number = 42
): {
  nextState: GameState;
  nightOutput: NightResolutionOutput;
  winOutcome: WinOutcome | null;
} {
  const inputWithPhase: GameState =
    state.phase === 'NIGHT' ? state : { ...state, phase: 'NIGHT' };

  const { nextState, output: nightOutput } = resolveNight(inputWithPhase, actions, randomSeed);
  const hasAlivePlayers = nextState.players.some((p) => p.isAlive);

  if (nextState.pendingHunterShotPlayerId && hasAlivePlayers) {
    nextState.phase = 'HUNTER_SHOT';
    nextState.previousPhaseBeforeHunter =
      nextState.roundNumber === 1 && nextState.settings.hasMayor
        ? 'DAY_MAYOR_ELECTION'
        : 'DAY_DISCUSS';
    return { nextState, nightOutput, winOutcome: null };
  }

  if (nextState.pendingMayorSuccessionPlayerId && hasAlivePlayers) {
    nextState.phase = 'MAYOR_SUCCESSION';
    nextState.previousPhaseBeforeMayorSuccession =
      nextState.roundNumber === 1 && nextState.settings.hasMayor
        ? 'DAY_MAYOR_ELECTION'
        : 'DAY_DISCUSS';
    return { nextState, nightOutput, winOutcome: null };
  }

  const winOutcome = checkWinCondition(nextState);
  if (winOutcome) {
    nextState.phase = 'GAME_OVER';
    recordWinOutcomeEvent(nextState, winOutcome, nextState.roundNumber);
  } else if (nextState.phase === 'DAY_DISCUSS' || nextState.phase === 'DAY_MAYOR_ELECTION') {
    emitMorningAnnouncements(nextState);
  } else {
    nextState.dayState = createInitialDayState();
    nextState.phase =
      nextState.roundNumber === 1 && nextState.settings.hasMayor
        ? 'DAY_MAYOR_ELECTION'
        : 'DAY_DISCUSS';
    emitMorningAnnouncements(nextState);
  }

  return { nextState, nightOutput, winOutcome };
}

function transitionAngelDay1Survival(state: GameState, dayRound: number): void {
  if (dayRound !== 1) return;
  for (const p of state.players) {
    if (p.isAlive && p.roleId === 'angel' && p.faction !== 'VILLAGER') {
      const oldSnap = snapshotPlayer(p);
      p.faction = 'VILLAGER';
      state.historyLogs.push(
        `Thiên sứ (${p.name}) đã sống sót qua Ngày 1 và hòa mình thành Dân làng thường.`
      );
      appendMatchEvent(state, {
        roundNumber: dayRound,
        stage: 'DAY_VOTE',
        actionType: 'ANGEL_TO_VILLAGER',
        visibility: 'SECRET_NIGHT',
        actor: oldSnap,
        targets: [],
        outcome: 'SUCCESS',
        metadata: {
          roleChange: {
            oldRoleId: 'angel',
            newRoleId: 'angel',
            oldFaction: oldSnap.faction,
            newFaction: 'VILLAGER',
          },
        },
      });
    }
  }
}

/**
 * Kết liễu mọi người chơi còn sống có hẹn giờ chết trễ trong ngày hiện tại (`delayedDeathDay === roundNumber`).
 * Gọi ngay trước khi mở bỏ phiếu treo cổ ban ngày.
 */
export function resolveDelayedDayDeaths(state: GameState): {
  state: GameState;
  deadPlayerIds: PlayerId[];
  logs: string[];
} {
  const nextState: GameState = structuredClone(state);
  const victims = nextState.players.filter(
    (p) => p.isAlive && p.delayedDeathDay === nextState.roundNumber
  );
  if (victims.length === 0) {
    return { state: nextState, deadPlayerIds: [], logs: [] };
  }

  const logs: string[] = [];
  const deathInputs: Array<{
    playerId: PlayerId;
    cause: 'ALCHEMIST_POISON' | 'SUSTAINED_FATAL';
    parentEventId: string;
  }> = [];

  for (const victim of victims) {
    const cause: 'ALCHEMIST_POISON' | 'SUSTAINED_FATAL' =
      victim.delayedDeathCause === 'SUSTAINED_FATAL'
        ? 'SUSTAINED_FATAL'
        : 'ALCHEMIST_POISON';
    victim.delayedDeathDay = null;
    victim.delayedDeathCause = null;

    const msg =
      cause === 'SUSTAINED_FATAL'
        ? `[${victim.name}] hết hiệu lực Trì Mệnh và gục ngã ngay trước giờ bỏ phiếu!`
        : `[${victim.name}] phát tác Độc Đan của Luyện đan sư và gục ngã ngay trước giờ bỏ phiếu!`;
    logs.push(msg);
    nextState.historyLogs.push(msg);

    const evt = appendMatchEvent(nextState, {
      roundNumber: nextState.roundNumber,
      stage: 'DAY_VOTE',
      actionType: 'DELAYED_DEATH',
      visibility: 'PUBLIC',
      actor: null,
      targets: [snapshotPlayer(victim)],
      outcome: 'SUCCESS',
      metadata: { cascadeCause: cause },
    });

    deathInputs.push({
      playerId: victim.id,
      cause,
      parentEventId: evt.id,
    });
  }

  const records = processDeathCascade(nextState, deathInputs);
  return {
    state: nextState,
    deadPlayerIds: records.map((r) => r.playerId),
    logs,
  };
}

/**
 * Điều phối Pha Biểu Quyết Ban Ngày (Day Vote Resolution) — Pure Function.
 */
export function executeDayVote(
  state: GameState,
  targetPlayerId: PlayerId | PlayerId[] | null,
  voteSummary?: MatchEventMetadata['vote']
): {
  nextState: GameState;
  survivedByReveal: boolean;
  winOutcome: WinOutcome | null;
} {
  const nextState: GameState = structuredClone(state);
  const dayRound = state.roundNumber;
  nextState.phase = 'DAY_VOTE';

  const targets: PlayerId[] = (
    Array.isArray(targetPlayerId) ? targetPlayerId : [targetPlayerId]
  ).filter((id): id is PlayerId => Boolean(id));

  let survivedByReveal = false;

  // Trường hợp không có ai bị vote (bỏ phiếu trắng hoặc hòa)
  if (targets.length === 0) {
    transitionAngelDay1Survival(nextState, dayRound);
    nextState.historyLogs.push('Hòa phiếu hoặc bỏ phiếu trắng: Không ai bị treo cổ hôm nay.');

    const hasTallyInThisRound = (nextState.eventLog ?? []).some(
      (e) =>
        e.roundNumber === dayRound &&
        e.stage === 'DAY_VOTE' &&
        e.actionType === 'VOTE_TALLY'
    );
    if (!hasTallyInThisRound) {
      appendMatchEvent(nextState, {
        roundNumber: dayRound,
        stage: 'DAY_VOTE',
        actionType: 'VOTE_NO_EXECUTION',
        visibility: 'PUBLIC',
        actor: null,
        targets: [],
        outcome: 'NO_EFFECT',
      });
    }

    if (nextState.lunarState?.bloodOathPendingToday) {
      nextState.lunarState.wolfDoubleKillTonight = true;
      nextState.lunarState.bloodOathPendingToday = false;
      nextState.historyLogs.push(
        'Lời Thề Máu kích hoạt: Không ai bị treo cổ hôm nay, đêm nay Ma Sói được cắn 2 người!'
      );
      appendMatchEvent(nextState, {
        roundNumber: dayRound,
        stage: 'DAY_VOTE',
        actionType: 'LUNAR_BLOOD_OATH_TRIGGERED',
        visibility: 'PUBLIC',
        actor: null,
        targets: [],
        outcome: 'SUCCESS',
        metadata: {
          lunar: {
            eventId: 'blood_oath',
            category: 'CRESCENT',
            titleVi: 'Lời Thề Máu',
            summaryVi: 'Không ai bị treo cổ hôm nay — đêm nay Ma Sói được cắn 2 người!',
          },
        },
      });
    }

    nextState.doubleVoteDay = false;
    const winOutcome = checkWinCondition(nextState);
    if (winOutcome) {
      nextState.phase = 'GAME_OVER';
      recordWinOutcomeEvent(nextState, winOutcome, dayRound);
      return { nextState, survivedByReveal: false, winOutcome };
    }

    nextState.roundNumber += 1;
    nextState.phase = 'NIGHT';
    resetDayLunarFlagsOnNightStart(nextState);
    return { nextState, survivedByReveal: false, winOutcome: null };
  }

  const isDoubleVote = Boolean(nextState.doubleVoteDay || targets.length > 1);

  for (let idx = 0; idx < targets.length; idx++) {
    const tId = targets[idx];
    const step: 1 | 2 = idx === 0 ? 1 : 2;
    const target = nextState.players.find((p) => p.id === tId);
    if (!target) continue;

    const stepVoteMeta: MatchEventMetadata['vote'] | undefined = voteSummary
      ? {
          ...voteSummary,
          isDoubleVoteDay: isDoubleVote,
          executionStep: isDoubleVote ? step : undefined,
        }
      : isDoubleVote
        ? {
            voteKind: 'DAY',
            tallies: [],
            abstainVotes: 0,
            isDoubleVoteDay: true,
            executionStep: step,
          }
        : undefined;

    // Nếu nạn nhân lượt 2 đã chết ngay trong chuỗi cascade của lượt 1 (vd: cặp đôi Cupid / Sói tuyết)
    if (!target.isAlive) {
      appendMatchEvent(nextState, {
        roundNumber: dayRound,
        stage: 'DAY_VOTE',
        actionType: 'VOTE_EXECUTION',
        visibility: 'PUBLIC',
        actor: null,
        targets: [snapshotPlayer(target)],
        outcome: 'NO_EFFECT',
        metadata: {
          vote: {
            ...(stepVoteMeta ?? { voteKind: 'DAY', tallies: [], abstainVotes: 0 }),
            executionStep: step,
            cancelledReason: 'ALREADY_DEAD',
          },
        },
      });
      continue;
    }

    // 1. Thằng ngốc (Village Idiot) lật bài thoát chết (mất quyền vote)
    if (target.roleId === 'village_idiot' && target.voteWeight > 0) {
      target.voteWeight = 0;
      survivedByReveal = true;
      nextState.historyLogs.push(
        `Thằng ngốc (${target.name}) lật bài thoát chết nhưng bị tước vĩnh viễn quyền bỏ phiếu!`
      );
      appendMatchEvent(nextState, {
        roundNumber: dayRound,
        stage: 'DAY_VOTE',
        actionType: 'VOTE_SURVIVED_REVEAL',
        visibility: 'PUBLIC',
        actor: snapshotPlayer(target),
        targets: [snapshotPlayer(target)],
        outcome: 'IMMUNE',
        ...(stepVoteMeta ? { metadata: { vote: stepVoteMeta } } : {}),
      });
      continue;
    }

    // 1b. Hoàng tử (Prince) lật bài thoát chết (giữ nguyên quyền vote)
    if (target.roleId === 'prince' && !nextState.princeRevealed) {
      nextState.princeRevealed = true;
      survivedByReveal = true;
      nextState.historyLogs.push(
        `Hoàng tử (${target.name}) lật bài thoát chết và giữ nguyên quyền bỏ phiếu!`
      );
      appendMatchEvent(nextState, {
        roundNumber: dayRound,
        stage: 'DAY_VOTE',
        actionType: 'VOTE_SURVIVED_REVEAL',
        visibility: 'PUBLIC',
        actor: snapshotPlayer(target),
        targets: [snapshotPlayer(target)],
        outcome: 'IMMUNE',
        ...(stepVoteMeta ? { metadata: { vote: stepVoteMeta } } : {}),
      });
      continue;
    }

    // 1c. Sấp Hay Ngửa (Heads or Tails) — tung đồng xu trước khi treo cổ
    if (nextState.lunarState?.headsOrTailsActiveToday) {
      const presetResult = nextState.lunarState.lastCoinFlipResult;
      const hash =
        dayRound * 31 +
        target.seatIndex * 17 +
        nextState.eventLog.length +
        nextState.players.filter((p) => p.isAlive).length;
      const coinResult: 'HEADS' | 'TAILS' = presetResult ?? (hash % 2 === 0 ? 'HEADS' : 'TAILS');
      nextState.lunarState.lastCoinFlipResult = coinResult;
      appendMatchEvent(nextState, {
        roundNumber: dayRound,
        stage: 'DAY_VOTE',
        actionType: 'LUNAR_COIN_FLIP',
        visibility: 'PUBLIC',
        actor: null,
        targets: [snapshotPlayer(target)],
        outcome: coinResult === 'HEADS' ? 'IMMUNE' : 'SUCCESS',
        metadata: {
          lunar: {
            eventId: 'heads_or_tails',
            category: 'CRESCENT',
            titleVi: 'Sấp Hay Ngửa',
            coinFlipResult: coinResult,
          },
        },
      });
      if (coinResult === 'HEADS') {
        survivedByReveal = true;
        nextState.historyLogs.push(
          `Sấp Hay Ngửa: Đồng xu ra mặt NGỬA — [${target.name}] may mắn được tha sống!`
        );
        continue;
      }
      nextState.historyLogs.push(
        `Sấp Hay Ngửa: Đồng xu ra mặt SẤP — [${target.name}] vẫn bị treo cổ!`
      );
    }

    // 2. Treo cổ đưa vào Death Cascade
    const execEvt = appendMatchEvent(nextState, {
      roundNumber: dayRound,
      stage: 'DAY_VOTE',
      actionType: 'VOTE_EXECUTION',
      visibility: 'PUBLIC',
      actor: null,
      targets: [snapshotPlayer(target)],
      outcome: 'SUCCESS',
      ...(stepVoteMeta ? { metadata: { vote: stepVoteMeta } } : {}),
    });

    processDeathCascade(nextState, [
      { playerId: target.id, cause: 'VILLAGE_VOTE', parentEventId: execEvt.id },
    ]);

    if (!target.isAlive) {
      emitExecutionerRevealIfNeeded(nextState, target);
    }

    const immediateWin = checkWinCondition(nextState);
    if (immediateWin && (immediateWin.winner === 'ANGEL' || immediateWin.winner === 'TANNER')) {
      if (idx === 0 && targets.length > 1) {
        const skippedTarget = nextState.players.find((p) => p.id === targets[1]);
        if (skippedTarget) {
          appendMatchEvent(nextState, {
            roundNumber: dayRound,
            stage: 'DAY_VOTE',
            actionType: 'VOTE_EXECUTION',
            visibility: 'PUBLIC',
            actor: null,
            targets: [snapshotPlayer(skippedTarget)],
            outcome: 'NO_EFFECT',
            metadata: {
              vote: {
                ...(voteSummary ?? { voteKind: 'DAY', tallies: [], abstainVotes: 0 }),
                isDoubleVoteDay: true,
                executionStep: 2,
                cancelledReason: 'IMMEDIATE_WIN',
              },
            },
          });
        }
      }
      nextState.phase = 'GAME_OVER';
      nextState.doubleVoteDay = false;
      recordWinOutcomeEvent(nextState, immediateWin, dayRound);
      return { nextState, survivedByReveal, winOutcome: immediateWin };
    }
  }

  nextState.doubleVoteDay = false;
  transitionAngelDay1Survival(nextState, dayRound);

  const hasAlivePlayers = nextState.players.some((p) => p.isAlive);
  const lynchedInRound = nextState.deaths.filter(
    (d) => d.roundNumber === dayRound && d.cause === 'VILLAGE_VOTE'
  );

  if (lynchedInRound.length === 0 && nextState.lunarState?.bloodOathPendingToday) {
    nextState.lunarState.wolfDoubleKillTonight = true;
    nextState.lunarState.bloodOathPendingToday = false;
    nextState.historyLogs.push(
      'Lời Thề Máu kích hoạt: Không ai bị treo cổ hôm nay, đêm nay Ma Sói được cắn 2 người!'
    );
    appendMatchEvent(nextState, {
      roundNumber: dayRound,
      stage: 'DAY_VOTE',
      actionType: 'LUNAR_BLOOD_OATH_TRIGGERED',
      visibility: 'PUBLIC',
      actor: null,
      targets: [],
      outcome: 'SUCCESS',
      metadata: {
        lunar: {
          eventId: 'blood_oath',
          category: 'CRESCENT',
          titleVi: 'Lời Thề Máu',
          summaryVi: 'Không ai bị treo cổ hôm nay — đêm nay Ma Sói được cắn 2 người!',
        },
      },
    });
  }

  const finalWin = checkWinCondition(nextState);
  if (finalWin) {
    nextState.phase = 'GAME_OVER';
    recordWinOutcomeEvent(nextState, finalWin, dayRound);
    return { nextState, survivedByReveal, winOutcome: finalWin };
  }

  if (
    lynchedInRound.length >= 1 &&
    nextState.lunarState?.lastEchoPermanentActive &&
    hasAlivePlayers
  ) {
    const queue = lynchedInRound.map((d) => d.playerId);
    nextState.lunarState.lastEchoState = {
      pendingQueuePlayerIds: queue,
      activeExecutorId: queue[0] ?? null,
      hasPendingHunterAfter: Boolean(nextState.pendingHunterShotPlayerId),
      hasPendingMayorAfter: Boolean(nextState.pendingMayorSuccessionPlayerId),
    };
    nextState.phase = 'LAST_ECHO_MARK';
    return { nextState, survivedByReveal, winOutcome: null };
  }

  if (nextState.pendingHunterShotPlayerId && hasAlivePlayers) {
    nextState.phase = 'HUNTER_SHOT';
    nextState.previousPhaseBeforeHunter = 'NIGHT';
    return { nextState, survivedByReveal, winOutcome: null };
  }

  if (nextState.pendingMayorSuccessionPlayerId && hasAlivePlayers) {
    nextState.phase = 'MAYOR_SUCCESSION';
    nextState.previousPhaseBeforeMayorSuccession = 'NIGHT';
    return { nextState, survivedByReveal, winOutcome: null };
  }

  // Thừa Thắng Xông Lên (Euphoria): nếu treo cổ trúng phe Ma Sói & còn >= 3 người sống -> mở lượt vote thứ 2
  const executedWolf = lynchedInRound.some((d) => {
    const p = nextState.players.find((pl) => pl.id === d.playerId);
    return p?.faction === 'WEREWOLF';
  });
  const livingCountAfter = nextState.players.filter((p) => p.isAlive).length;
  if (
    executedWolf &&
    livingCountAfter >= 3 &&
    nextState.lunarState?.euphoriaActiveToday &&
    !nextState.lunarState.euphoriaUsedToday
  ) {
    nextState.lunarState.euphoriaUsedToday = true;
    nextState.dayState = createInitialDayState();
    nextState.phase = 'DAY_VOTE';
    nextState.historyLogs.push(
      'Thừa Thắng Xông Lên: Người bị treo cổ thuộc phe Ma Sói! Cả làng mở ngay lượt bỏ phiếu thứ 2.'
    );
    appendMatchEvent(nextState, {
      roundNumber: dayRound,
      stage: 'DAY_VOTE',
      actionType: 'LUNAR_EUPHORIA',
      visibility: 'PUBLIC',
      actor: null,
      targets: [],
      outcome: 'SUCCESS',
      metadata: {
        lunar: {
          eventId: 'euphoria',
          category: 'FULL_MOON',
          titleVi: 'Thừa Thắng Xông Lên',
        },
      },
    });
    return { nextState, survivedByReveal, winOutcome: null };
  }

  nextState.roundNumber += 1;
  nextState.phase = 'NIGHT';
  resetDayLunarFlagsOnNightStart(nextState);

  return { nextState, survivedByReveal, winOutcome: null };
}

/**
 * Điều phối phát súng của Thợ săn (Hunter Shot) — Pure Function.
 * Hỗ trợ hàng đợi nhiều Thợ săn nối tiếp và truyền đúng parentEventId về cái chết gốc.
 */
export function executeHunterShot(
  state: GameState,
  targetPlayerId: PlayerId | null
): {
  nextState: GameState;
  winOutcome: WinOutcome | null;
  resumedInterruptedNight?: boolean;
} {
  const nextState: GameState = structuredClone(state);
  const queue =
    nextState.pendingHunterQueue && nextState.pendingHunterQueue.length > 0
      ? [...nextState.pendingHunterQueue]
      : nextState.pendingHunterShotPlayerId
        ? [nextState.pendingHunterShotPlayerId]
        : [];

  const shooterId = queue.shift() ?? null;
  nextState.pendingHunterQueue = queue;
  nextState.pendingHunterShotPlayerId = queue[0] ?? null;

  const shooter = shooterId
    ? nextState.players.find((p) => p.id === shooterId)
    : undefined;
  const shooterSnap = shooter ? snapshotPlayer(shooter, { roleId: 'hunter' }) : null;

  const parentDeathEventId =
    shooterId && nextState.pendingHunterDeathEventIds
      ? nextState.pendingHunterDeathEventIds[shooterId]
      : undefined;
  if (shooterId && nextState.pendingHunterDeathEventIds) {
    delete nextState.pendingHunterDeathEventIds[shooterId];
  }

  const shotRound = nextState.roundNumber;
  const shotStage = resolveFollowupEventStage(
    nextState,
    nextState.previousPhaseBeforeHunter,
    parentDeathEventId
  );

  if (targetPlayerId) {
    const target = nextState.players.find((p) => p.id === targetPlayerId);
    if (target && target.isAlive) {
      nextState.historyLogs.push(`Thợ săn đã nổ phát súng sau cùng tiêu diệt [${target.name}]!`);
      const shotEvt = appendMatchEvent(nextState, {
        roundNumber: shotRound,
        stage: shotStage,
        actionType: 'HUNTER_SHOT',
        visibility: 'PUBLIC',
        actor: shooterSnap,
        targets: [snapshotPlayer(target)],
        outcome: 'SUCCESS',
        parentEventId: parentDeathEventId ?? null,
      });
      processDeathCascade(nextState, [
        { playerId: target.id, cause: 'HUNTER_SHOT', parentEventId: shotEvt.id },
      ]);
    } else {
      nextState.historyLogs.push('Thợ săn không chọn ai hoặc đã bắn trượt.');
      appendMatchEvent(nextState, {
        roundNumber: shotRound,
        stage: shotStage,
        actionType: 'HUNTER_SHOT',
        visibility: 'PUBLIC',
        actor: shooterSnap,
        targets: [],
        outcome: 'NO_EFFECT',
        parentEventId: parentDeathEventId ?? null,
        metadata: { noShotReason: 'TIMEOUT_OR_SKIP' },
      });
    }
  } else {
    nextState.historyLogs.push('Thợ săn không chọn ai hoặc đã bắn trượt.');
    appendMatchEvent(nextState, {
      roundNumber: shotRound,
      stage: shotStage,
      actionType: 'HUNTER_SHOT',
      visibility: 'PUBLIC',
      actor: shooterSnap,
      targets: [],
      outcome: 'NO_EFFECT',
      parentEventId: parentDeathEventId ?? null,
      metadata: { noShotReason: 'TIMEOUT_OR_SKIP' },
    });
  }

  const hasAlivePlayers = nextState.players.some((p) => p.isAlive);

  // Nếu vẫn còn Thợ săn kế tiếp trong hàng đợi và còn người sống -> bắn tiếp trước khi checkWinCondition
  if (nextState.pendingHunterShotPlayerId && hasAlivePlayers) {
    nextState.phase = 'HUNTER_SHOT';
    return { nextState, winOutcome: null };
  }

  const winOutcome = checkWinCondition(nextState);
  if (winOutcome) {
    nextState.phase = 'GAME_OVER';
    recordWinOutcomeEvent(nextState, winOutcome, shotRound);
    return { nextState, winOutcome };
  }

  if (nextState.pendingMayorSuccessionPlayerId && hasAlivePlayers) {
    nextState.phase = 'MAYOR_SUCCESSION';
    nextState.previousPhaseBeforeMayorSuccession =
      nextState.previousPhaseBeforeHunter ?? 'DAY_DISCUSS';
    nextState.previousPhaseBeforeHunter = undefined;
    return { nextState, winOutcome: null };
  }

  let resumedInterruptedNight = false;
  if (nextState.phase === 'DAY_DISCUSS' || nextState.phase === 'DAY_MAYOR_ELECTION') {
    nextState.previousPhaseBeforeHunter = undefined;
    emitMorningAnnouncements(nextState);
  } else {
    const targetPhase =
      nextState.previousPhaseBeforeHunter &&
      nextState.previousPhaseBeforeHunter !== 'HUNTER_SHOT' &&
      nextState.previousPhaseBeforeHunter !== 'MAYOR_SUCCESSION'
        ? nextState.previousPhaseBeforeHunter
        : 'DAY_DISCUSS';
    nextState.phase = targetPhase;
    nextState.previousPhaseBeforeHunter = undefined;
    if (nextState.phase === 'NIGHT') {
      if (nextState.interruptedPhaseDuringNight) {
        nextState.interruptedPhaseDuringNight = false;
        resumedInterruptedNight = true;
      } else {
        nextState.roundNumber += 1;
        resetDayLunarFlagsOnNightStart(nextState);
      }
    } else if (nextState.phase === 'DAY_DISCUSS' || nextState.phase === 'DAY_MAYOR_ELECTION') {
      if (!nextState.dayState) {
        nextState.dayState = createInitialDayState();
      }
      emitMorningAnnouncements(nextState);
    }
  }

  return { nextState, winOutcome, ...(resumedInterruptedNight ? { resumedInterruptedNight } : {}) };
}

/**
 * Điều phối phiên truyền danh hiệu Trưởng làng khi Trưởng làng qua đời.
 */
export function executeMayorSuccession(
  state: GameState,
  successorPlayerId: PlayerId | null
): {
  nextState: GameState;
  winOutcome: WinOutcome | null;
  resumedInterruptedNight?: boolean;
} {
  const successionRound = state.roundNumber;
  const wasInterruptedNight = Boolean(
    state.previousPhaseBeforeMayorSuccession === 'NIGHT' && state.interruptedPhaseDuringNight
  );
  const nextState = passMayorTitle(
    state,
    state.pendingMayorSuccessionPlayerId ?? '',
    successorPlayerId
  );

  const winOutcome = checkWinCondition(nextState);
  if (winOutcome) {
    nextState.phase = 'GAME_OVER';
    nextState.interruptedPhaseDuringNight = false;
    nextState.previousPhaseBeforeMayorSuccession = undefined;
    recordWinOutcomeEvent(nextState, winOutcome, successionRound);
    return { nextState, winOutcome };
  }

  if (nextState.phase === 'DAY_DISCUSS' || nextState.phase === 'DAY_MAYOR_ELECTION') {
    emitMorningAnnouncements(nextState);
  } else if (nextState.phase === 'NIGHT' && !wasInterruptedNight) {
    resetDayLunarFlagsOnNightStart(nextState);
  }

  return {
    nextState,
    winOutcome,
    ...(wasInterruptedNight && nextState.phase === 'NIGHT' ? { resumedInterruptedNight: true } : {}),
  };
}

/**
 * Điều phối Nước Thánh của Mục sư trong pha Thảo luận ban ngày (DAY_DISCUSS) — Pure Function.
 */
export function executePriestHolyWater(
  state: GameState,
  actorId: PlayerId,
  targetId: PlayerId
): {
  nextState: GameState;
  hitWolf: boolean;
  killedPlayerId: PlayerId;
  winOutcome: WinOutcome | null;
} {
  if (state.phase !== 'DAY_DISCUSS') {
    throw new Error('Chỉ có thể sử dụng Nước Thánh trong pha thảo luận ban ngày.');
  }
  if (state.priestUsed) {
    throw new Error('Mục sư đã sử dụng Nước Thánh rồi.');
  }
  if (state.villagePowerStripped) {
    throw new Error('Phe Dân đã bị tước năng lực, không thể sử dụng Nước Thánh.');
  }

  const nextState: GameState = structuredClone(state);
  const actor = nextState.players.find((p) => p.id === actorId);
  const isActorPriest =
    actor &&
    actor.isAlive &&
    (actor.roleId === 'priest' ||
      (actor.roleId === 'drunk' &&
        nextState.roundNumber >= 3 &&
        actor.drunkRealRoleId === 'priest'));
  if (!actor || !isActorPriest) {
    throw new Error('Người chơi không phải Mục sư còn sống hợp lệ.');
  }

  const target = nextState.players.find((p) => p.id === targetId);
  if (!target || !target.isAlive || target.id === actor.id) {
    throw new Error('Mục tiêu Nước Thánh không hợp lệ.');
  }

  const hitWolf = isWolfSpeciesPlayer(target, nextState.roundNumber);
  nextState.priestUsed = true;

  const killedPlayer = hitWolf ? target : actor;
  const deathCause = hitWolf ? 'PRIEST_HOLY_WATER' : 'PRIEST_BACKFIRE';

  if (hitWolf) {
    nextState.historyLogs.push(
      `Mục sư (${actor.name}) ném Nước Thánh thanh tẩy thành công [${target.name}]!`
    );
  } else {
    nextState.historyLogs.push(
      `Mục sư (${actor.name}) ném Nước Thánh vào [${target.name}] nhưng không trúng Ma Sói và tử nạn ngược!`
    );
  }

  const holyEvt = appendMatchEvent(nextState, {
    roundNumber: nextState.roundNumber,
    stage: 'DAY_VOTE',
    actionType: 'HOLY_WATER',
    visibility: 'PUBLIC',
    actor: snapshotPlayer(actor),
    targets: [snapshotPlayer(target)],
    outcome: hitWolf ? 'SUCCESS' : 'NO_EFFECT',
    metadata: {
      hitWolf,
      killedRoleId: killedPlayer.roleId,
    },
  });

  processDeathCascade(nextState, [
    {
      playerId: killedPlayer.id,
      cause: deathCause,
      parentEventId: holyEvt.id,
    },
  ]);

  const hasAlivePlayers = nextState.players.some((p) => p.isAlive);
  if (nextState.pendingHunterShotPlayerId && hasAlivePlayers) {
    nextState.phase = 'HUNTER_SHOT';
    nextState.previousPhaseBeforeHunter = 'DAY_DISCUSS';
    return { nextState, hitWolf, killedPlayerId: killedPlayer.id, winOutcome: null };
  }

  const winOutcome = checkWinCondition(nextState);
  if (winOutcome) {
    nextState.phase = 'GAME_OVER';
    recordWinOutcomeEvent(nextState, winOutcome, nextState.roundNumber);
    return { nextState, hitWolf, killedPlayerId: killedPlayer.id, winOutcome };
  }

  if (nextState.pendingMayorSuccessionPlayerId && hasAlivePlayers) {
    nextState.phase = 'MAYOR_SUCCESSION';
    nextState.previousPhaseBeforeMayorSuccession = 'DAY_DISCUSS';
    return { nextState, hitWolf, killedPlayerId: killedPlayer.id, winOutcome: null };
  }

  return { nextState, hitWolf, killedPlayerId: killedPlayer.id, winOutcome: null };
}

/**
 * Kích hoạt tiếng hú của Sói Đầu Đàn (Alpha Werewolf) trong pha Thảo luận hoặc Bỏ phiếu ban ngày — Pure Function.
 */
export function executeAlphaWolfHowl(
  state: GameState,
  actorId: PlayerId
): {
  nextState: GameState;
} {
  if (state.phase !== 'DAY_DISCUSS' && state.phase !== 'DAY_VOTE') {
    throw new Error(
      'Chỉ có thể sử dụng tiếng hú của Sói Đầu Đàn trong pha thảo luận hoặc bỏ phiếu ban ngày.'
    );
  }
  if (state.alphaWolfHowlUsed) {
    throw new Error('Sói Đầu Đàn đã sử dụng tiếng hú trong ván này rồi.');
  }

  const nextState: GameState = structuredClone(state);
  const actor = nextState.players.find((p) => p.id === actorId);
  const isActorAlphaWolf =
    actor &&
    actor.isAlive &&
    getEffectiveRoleIdForRound(actor, nextState.roundNumber) === 'alpha_wolf';
  if (!actor || !isActorAlphaWolf) {
    throw new Error('Người chơi không phải Sói Đầu Đàn còn sống hợp lệ.');
  }

  const hasDeadWolf = nextState.players.some(
    (p) => !p.isAlive && isWolfSpeciesPlayer(p, nextState.roundNumber)
  );
  if (!hasDeadWolf) {
    throw new Error('Chỉ có thể cất tiếng hú khi đã có ít nhất 1 Ma Sói ngã xuống.');
  }

  nextState.alphaWolfHowlUsed = true;
  nextState.alphaWolfHowlActiveToday = true;
  nextState.historyLogs.push(
    'Sói Đầu Đàn đã cất tiếng hú! Phiếu bầu của toàn bộ bầy Sói hôm nay sẽ được nhân đôi!'
  );
  appendMatchEvent(nextState, {
    roundNumber: nextState.roundNumber,
    stage: 'DAY_VOTE',
    actionType: 'ALPHA_WOLF_HOWL',
    visibility: 'PUBLIC',
    actor: null,
    targets: [],
    outcome: 'SUCCESS',
  });

  return { nextState };
}

/**
 * Loại khẩn cấp một người chơi khỏi bàn (Pure Function dùng chung cho Server & LocalAdapter):
 * - Sử dụng cause 'EMERGENCY_ELIMINATE' để không kích hoạt thắng Tanner/Angel hay mất phép Già làng.
 * - Vẫn chạy cascade (cặp đôi, Thợ săn, Trưởng làng) và checkWinCondition theo quân số.
 */
export function executeEmergencyEliminate(
  state: GameState,
  targetPlayerId: PlayerId
): {
  nextState: GameState;
  winOutcome: WinOutcome | null;
} {
  const nextState: GameState = structuredClone(state);
  const target = nextState.players.find((p) => p.id === targetPlayerId);
  if (!target || !target.isAlive) {
    return { nextState, winOutcome: null };
  }

  const prevPhase = nextState.phase;
  const isAlreadySpecialPhase = prevPhase === 'HUNTER_SHOT' || prevPhase === 'MAYOR_SUCCESSION';
  let effectiveReturnPhase = isAlreadySpecialPhase
    ? (nextState.previousPhaseBeforeHunter ??
        nextState.previousPhaseBeforeMayorSuccession ??
        'DAY_DISCUSS')
    : prevPhase;
  const preserveMidNight =
    effectiveReturnPhase === 'NIGHT' &&
    (!isAlreadySpecialPhase || Boolean(nextState.interruptedPhaseDuringNight));
  const eventRound = nextState.roundNumber;

  let seanceClearedByElim = false;
  if (prevPhase === 'LUNAR_SEANCE' && nextState.lunarState?.seanceState) {
    const seance = nextState.lunarState.seanceState;
    if (targetPlayerId === seance.mediumPlayerId || targetPlayerId === seance.targetDeadPlayerId) {
      nextState.lunarState.seanceState = null;
      seanceClearedByElim = true;
      effectiveReturnPhase = 'DAY_DISCUSS';
    }
  }

  let lastEchoQueueEmptiedByElim = false;
  if (prevPhase === 'LAST_ECHO_MARK' && nextState.lunarState?.lastEchoState) {
    const lastEcho = nextState.lunarState.lastEchoState;
    if (
      targetPlayerId === lastEcho.activeExecutorId ||
      lastEcho.pendingQueuePlayerIds.includes(targetPlayerId)
    ) {
      lastEcho.pendingQueuePlayerIds = lastEcho.pendingQueuePlayerIds.filter(
        (id) => id !== targetPlayerId
      );
      lastEcho.activeExecutorId = lastEcho.pendingQueuePlayerIds[0] ?? null;
      if (lastEcho.pendingQueuePlayerIds.length === 0) {
        lastEchoQueueEmptiedByElim = true;
        effectiveReturnPhase = 'NIGHT';
      }
    }
  }

  nextState.historyLogs.push(`Quản trò đã trục xuất khẩn cấp [${target.name}] khỏi bàn.`);
  const elimEvt = appendMatchEvent(nextState, {
    roundNumber: eventRound,
    stage: 'DAY_VOTE',
    actionType: 'EMERGENCY_ELIMINATE',
    visibility: 'PUBLIC',
    actor: null,
    targets: [snapshotPlayer(target)],
    outcome: 'SUCCESS',
  });

  processDeathCascade(nextState, [
    { playerId: targetPlayerId, cause: 'EMERGENCY_ELIMINATE', parentEventId: elimEvt.id },
  ]);

  const hasAlivePlayers = nextState.players.some((p) => p.isAlive);
  if (nextState.pendingHunterShotPlayerId && hasAlivePlayers) {
    nextState.previousPhaseBeforeHunter = effectiveReturnPhase;
    if (preserveMidNight) {
      nextState.interruptedPhaseDuringNight = true;
    }
    if (nextState.pendingMayorSuccessionPlayerId) {
      nextState.previousPhaseBeforeMayorSuccession = effectiveReturnPhase;
    }
    nextState.phase = 'HUNTER_SHOT';
    return { nextState, winOutcome: null };
  }

  if (nextState.pendingMayorSuccessionPlayerId && hasAlivePlayers) {
    nextState.previousPhaseBeforeMayorSuccession = effectiveReturnPhase;
    if (preserveMidNight) {
      nextState.interruptedPhaseDuringNight = true;
    }
    nextState.phase = 'MAYOR_SUCCESSION';
    return { nextState, winOutcome: null };
  }

  const winOutcome = checkWinCondition(nextState);
  if (winOutcome) {
    nextState.phase = 'GAME_OVER';
    nextState.interruptedPhaseDuringNight = false;
    nextState.previousPhaseBeforeHunter = undefined;
    nextState.previousPhaseBeforeMayorSuccession = undefined;
    recordWinOutcomeEvent(nextState, winOutcome, eventRound);
    return { nextState, winOutcome };
  }

  if (seanceClearedByElim) {
    if (!nextState.dayState) {
      nextState.dayState = createInitialDayState();
    }
    nextState.phase = 'DAY_DISCUSS';
  } else if (lastEchoQueueEmptiedByElim) {
    nextState.roundNumber += 1;
    nextState.phase = 'NIGHT';
    resetDayLunarFlagsOnNightStart(nextState);
  }

  return { nextState, winOutcome: null };
}

/**
 * Tái đấu (Rematch) — Pure Function.
 */
export function createRematchGameState(
  state: GameState,
  assignedRoleIds: string[]
): GameState {
  const playersInput: PlayerSetupInput[] = state.players.map((p) => ({
    id: p.id,
    name: p.name,
    seatIndex: p.seatIndex,
  }));

  return createInitialGameState(
    playersInput,
    assignedRoleIds,
    state.settings,
    state.generation + 1
  );
}

/**
 * Tự động co giãn thời gian thảo luận ban ngày theo số người chơi còn sống.
 * Mặc định cộng thêm +30s cho mỗi người sống vượt quá 6 (trần 600s = 10 phút).
 */
export function computeDayDiscussionSeconds(
  baseSeconds: number,
  aliveCount: number,
  autoScale: boolean,
  isFlashTrial: boolean = false
): number {
  const safeBase = Math.max(60, Math.round(baseSeconds));
  const extraAlive = Math.max(0, aliveCount - 6);
  const scaled = autoScale ? Math.min(600, safeBase + extraAlive * 30) : safeBase;
  return isFlashTrial ? Math.max(60, Math.round(scaled / 2)) : scaled;
}
