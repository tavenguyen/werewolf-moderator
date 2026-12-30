import { processDeathCascade, type DeathInput } from './deathCascade';
import { appendMatchEvent, snapshotPlayer } from './matchLog';
import {
  getApparentFaction,
  getArsonistMaxDousePerNight,
  isWolfSpeciesPlayer,
  ROLES_BY_ID,
  type SeerResult,
} from './roles';
import { getAliveNeighbors } from './seating';
import { hasAnyBitingWolfDied, hasAnyOtherWolfDied } from './turnPlan';
import { isAbilitySilencedByMiracle } from './lunarEvents';
import type {
  DeathRecord,
  EventParticipantSnapshot,
  GameState,
  MatchEvent,
  NightActions,
  NightInfoResults,
  NightResolutionEvent,
  PlayerId,
  PlayerState,
} from './types';

export interface NightResolutionOutput {
  newDeaths: DeathRecord[];
  infoResults: NightInfoResults;
  events: NightResolutionEvent[];
}

interface WolfTallyDetails {
  targets: PlayerId[];
  tieBreakRandom: boolean;
  skipWon: boolean;
  friendlyFireBlocked: boolean;
}

/**
 * Helper xác định kết quả soi của Tiên tri hào quang (Aura Seer):
 * - 'NORMAL' nếu roleId === 'villager', roleId === 'werewolf', hoặc (roleId === 'drunk' && roundNumber < 3).
 * - 'SPECIAL' cho tất cả các vai khác.
 */
export function getAuraSeerResult(
  player: PlayerState,
  roundNumber: number
): 'NORMAL' | 'SPECIAL' {
  if (player.roleId === 'drunk') {
    if (roundNumber < 3) return 'NORMAL';
    if (player.drunkRealRoleId) {
      return player.drunkRealRoleId === 'villager' || player.drunkRealRoleId === 'werewolf'
        ? 'NORMAL'
        : 'SPECIAL';
    }
    return 'SPECIAL';
  }
  if (player.roleId === 'villager' || player.roleId === 'werewolf') {
    return 'NORMAL';
  }
  return 'SPECIAL';
}

export function resolveTransportedTarget(
  targetId: PlayerId,
  transporter?: NightActions['transporter']
): PlayerId {
  if (
    transporter &&
    !transporter.isSkip &&
    'target1' in transporter &&
    transporter.target1 &&
    transporter.target2 &&
    transporter.target1 !== transporter.target2
  ) {
    if (targetId === transporter.target1) return transporter.target2;
    if (targetId === transporter.target2) return transporter.target1;
  }
  return targetId;
}

/**
 * Helper xác định một người chơi có tính là Ma sói khi Con cáo (Fox) và Thám tử (P.I.) điều tra hay không.
 */
export function isWerewolfForInvestigation(
  player: PlayerState,
  roundNumber?: number
): boolean {
  const isDrunkAwakened =
    roundNumber !== undefined &&
    roundNumber >= 3 &&
    player.roleId === 'drunk' &&
    Boolean(player.drunkRealRoleId);
  const effectiveRoleId = isDrunkAwakened ? player.drunkRealRoleId! : player.roleId;
  const effectiveFaction = isDrunkAwakened
    ? (ROLES_BY_ID[effectiveRoleId]?.faction ?? player.faction)
    : player.faction;

  if (
    effectiveRoleId === 'minion' ||
    effectiveRoleId === 'shadow_wolf'
  ) {
    return false;
  }
  if (effectiveRoleId === 'lycan') return true;
  if (effectiveFaction === 'WEREWOLF' || effectiveRoleId === 'white_wolf') return true;
  return false;
}

function pickDeterministic<T>(items: T[], seed: number): T {
  if (items.length === 0) throw new Error('Cannot pick from empty array');
  const index = Math.abs(Math.floor((seed * 9301 + 49297) % 233280)) % items.length;
  return items[index];
}

function tallyWolfPackVotesDetailed(
  votes: Record<PlayerId, PlayerId | null>,
  livingWolves: PlayerState[],
  allowSkip: boolean,
  allowFriendlyFire: boolean,
  targetCount: number,
  seed: number,
  players: PlayerState[],
  multiVotes?: Record<PlayerId, PlayerId[]>
): WolfTallyDetails {
  const validVoterIds = new Set(livingWolves.map((w) => w.id));
  const voteCounts = new Map<string, number>();
  let friendlyFireBlocked = false;

  const recordTargetVote = (targetId: PlayerId | null) => {
    if (targetId === null) {
      if (allowSkip) {
        voteCounts.set('__SKIP__', (voteCounts.get('__SKIP__') ?? 0) + 1);
      }
      return;
    }

    const targetPlayer = players.find((p) => p.id === targetId && p.isAlive);
    if (!targetPlayer) return;

    const isWolfPackAlly =
      targetPlayer.faction === 'WEREWOLF' || targetPlayer.roleId === 'white_wolf';
    if (isWolfPackAlly && !allowFriendlyFire) {
      friendlyFireBlocked = true;
      return;
    }

    voteCounts.set(targetId, (voteCounts.get(targetId) ?? 0) + 1);
  };

  if (multiVotes) {
    for (const [voterId, targetIds] of Object.entries(multiVotes)) {
      if (!validVoterIds.has(voterId)) continue;
      if (!targetIds || targetIds.length === 0) {
        recordTargetVote(null);
        continue;
      }
      const uniqueTargets = Array.from(new Set(targetIds)).slice(0, targetCount);
      for (const targetId of uniqueTargets) {
        recordTargetVote(targetId);
      }
    }
  }

  for (const [voterId, targetId] of Object.entries(votes)) {
    if (!validVoterIds.has(voterId)) continue;
    if (multiVotes && Object.prototype.hasOwnProperty.call(multiVotes, voterId)) continue;
    recordTargetVote(targetId);
  }

  if (voteCounts.size === 0) {
    return { targets: [], tieBreakRandom: false, skipWon: false, friendlyFireBlocked };
  }

  const sortedEntries = Array.from(voteCounts.entries()).sort((a, b) => b[1] - a[1]);
  const chosenTargets: PlayerId[] = [];
  let tieBreakRandom = false;
  let skipWon = false;

  for (let i = 0; i < targetCount; i++) {
    if (sortedEntries.length === 0) break;

    const highestVote = sortedEntries[0][1];
    const topTied = sortedEntries.filter((e) => e[1] === highestVote);

    let pickedKey: string;
    if (topTied.length === 1) {
      pickedKey = topTied[0][0];
    } else {
      tieBreakRandom = true;
      pickedKey = pickDeterministic(
        topTied.map((e) => e[0]),
        seed + i * 17
      );
    }

    const pickedIdx = sortedEntries.findIndex((e) => e[0] === pickedKey);
    if (pickedIdx !== -1) {
      sortedEntries.splice(pickedIdx, 1);
    }

    if (pickedKey === '__SKIP__') {
      skipWon = true;
    } else {
      chosenTargets.push(pickedKey);
    }
  }

  return { targets: chosenTargets, tieBreakRandom, skipWon, friendlyFireBlocked };
}

export function getLivingBitingWolves(state: GameState): PlayerState[] {
  return state.players.filter((p) => {
    if (!p.isAlive) return false;
    if (p.faction !== 'WEREWOLF' && p.roleId !== 'white_wolf') return false;
    if (p.roleId === 'minion') return false;
    if (p.roleId === 'dream_wolf' && !state.dreamWolfAwakened) return false;
    return true;
  });
}

function resolveRawWolfDetails(
  state: GameState,
  actions: NightActions,
  randomSeed: number
): WolfTallyDetails {
  const targetCount = Math.min(
    2,
    state.wolfCubDoubleKillNextNight || state.lunarState?.wolfDoubleKillTonight ? 2 : 1
  );

  if (!actions.wolfPack) {
    return { targets: [], tieBreakRandom: false, skipWon: false, friendlyFireBlocked: false };
  }

  if (actions.wolfPack.multiVotes || actions.wolfPack.individualVotes) {
    const livingWolves = getLivingBitingWolves(state);
    return tallyWolfPackVotesDetailed(
      actions.wolfPack.individualVotes ?? {},
      livingWolves,
      state.settings.allowWolfSkip,
      state.settings.allowWolfFriendlyFire,
      targetCount,
      randomSeed,
      state.players,
      actions.wolfPack.multiVotes
    );
  }

  if (actions.wolfPack.isSkip && state.settings.allowWolfSkip) {
    return { targets: [], tieBreakRandom: false, skipWon: true, friendlyFireBlocked: false };
  }

  if (actions.wolfPack.targets) {
    let friendlyFireBlocked = false;
    let targets = [...actions.wolfPack.targets];
    if (!state.settings.allowWolfFriendlyFire) {
      targets = targets.filter((tId) => {
        const p = state.players.find((pl) => pl.id === tId);
        const isWolf = p?.faction === 'WEREWOLF' || p?.roleId === 'white_wolf';
        if (isWolf) friendlyFireBlocked = true;
        return !isWolf;
      });
    }
    return {
      targets: targets.slice(0, targetCount),
      tieBreakRandom: false,
      skipWon: false,
      friendlyFireBlocked,
    };
  }

  return { targets: [], tieBreakRandom: false, skipWon: false, friendlyFireBlocked: false };
}

/**
 * Lấy danh sách mục tiêu cắn thô của bầy Ma Sói (và Sói đại ca nếu có và hợp lệ).
 */
export function getRawWolfTargets(
  state: GameState,
  actions: NightActions,
  randomSeed: number = 42
): PlayerId[] {
  const details = resolveRawWolfDetails(state, actions, randomSeed);
  const deduplicatedTargets = Array.from(new Set(details.targets));

  const bigBadWolfPlayer = state.players.find(
    (p) => p.isAlive && p.roleId === 'big_bad_wolf'
  );
  if (
    bigBadWolfPlayer &&
    !hasAnyBitingWolfDied(state) &&
    actions.bigBadWolf?.targetId
  ) {
    const bbTargetId = actions.bigBadWolf.targetId;
    const bbTarget = state.players.find((p) => p.id === bbTargetId && p.isAlive);
    if (bbTarget && !deduplicatedTargets.includes(bbTargetId)) {
      deduplicatedTargets.push(bbTargetId);
    }
  }

  return deduplicatedTargets;
}

/**
 * Danh sách nạn nhân xem trước của Phù thủy trong đêm.
 */
export function getWitchVictimsPreview(
  state: GameState,
  actions: NightActions,
  randomSeed: number = 42
): PlayerId[] {
  const transporterPlayer = state.players.find(
    (p) => p.isAlive && p.roleId === 'transporter' && !isAbilitySilencedByMiracle(state, p.id)
  );
  const tr = actions.transporter;
  const validTransporter =
    transporterPlayer &&
    !state.villagePowerStripped &&
    tr &&
    !tr.isSkip &&
    'target1' in tr &&
    tr.target1 &&
    tr.target2 &&
    tr.target1 !== tr.target2 &&
    state.players.some((p) => p.id === tr.target1 && p.isAlive) &&
    state.players.some((p) => p.id === tr.target2 && p.isAlive)
      ? tr
      : undefined;
  const swap = (id: PlayerId): PlayerId => resolveTransportedTarget(id, validTransporter);

  const effectiveActions =
    state.settings.firstNightNoKill && state.roundNumber === 1
      ? { ...actions, wolfPack: undefined }
      : actions;
  const rawTargets = Array.from(
    new Set(getRawWolfTargets(state, effectiveActions, randomSeed).map(swap))
  );

  const bodyguardPlayer = state.players.find(
    (p) => p.isAlive && p.roleId === 'bodyguard' && !isAbilitySilencedByMiracle(state, p.id)
  );
  const rawBgTargetId = actions.bodyguard?.targetId;
  const isBgSelfForbidden =
    Boolean(bodyguardPlayer) &&
    rawBgTargetId === bodyguardPlayer!.id &&
    state.settings.allowBodyguardSelfProtect === false;
  const silverShield = Boolean(state.lunarState?.silverShieldActiveTonight);
  const isProtectedValid =
    Boolean(bodyguardPlayer) &&
    !state.villagePowerStripped &&
    !isBgSelfForbidden &&
    Boolean(rawBgTargetId) &&
    (silverShield || rawBgTargetId !== state.lastProtectedPlayerId);
  const protectedId = isProtectedValid && rawBgTargetId ? swap(rawBgTargetId) : undefined;

  const nightRiderPlayer = state.players.find(
    (p) =>
      p.isAlive &&
      p.roleId === 'night_rider' &&
      !isAbilitySilencedByMiracle(state, p.id)
  );
  const rawPatrolId = actions.night_rider?.patrolTargetId;
  const nightRiderPatrolId =
    nightRiderPlayer &&
    !state.villagePowerStripped &&
    !nightRiderPlayer.nightRiderBoostUsed &&
    rawPatrolId
      ? swap(rawPatrolId)
      : null;

  const afterBg = rawTargets.filter((id) => {
    if (protectedId && id === protectedId) return false;
    return true;
  });

  if (nightRiderPlayer && nightRiderPatrolId) {
    return Array.from(
      new Set(
        afterBg.map((id) =>
          id === nightRiderPatrolId && id !== nightRiderPlayer.id ? nightRiderPlayer.id : id
        )
      )
    );
  }

  return afterBg;
}

function getStartOfNightSnapshot(
  startState: GameState,
  playerId: PlayerId
): EventParticipantSnapshot | null {
  const p = startState.players.find((pl) => pl.id === playerId);
  if (!p) return null;
  if (p.roleId === 'drunk' && startState.roundNumber >= 3 && p.drunkRealRoleId) {
    const realDef = ROLES_BY_ID[p.drunkRealRoleId];
    return snapshotPlayer(p, {
      roleId: p.drunkRealRoleId,
      faction: realDef?.faction ?? p.faction,
    });
  }
  return snapshotPlayer(p);
}

/**
 * Phân giải ban đêm (Night Resolution Engine) — PURE FUNCTION:
 * Không sửa đổi state đầu vào, trả về nextState mới kèm kết quả chi tiết và MatchEvent có cấu trúc.
 */
export function resolveNight(
  state: GameState,
  actions: NightActions,
  randomSeed: number = 42
): { nextState: GameState; output: NightResolutionOutput } {
  const nextState: GameState = structuredClone(state);
  const infoResults: NightInfoResults = {};
  const events: NightResolutionEvent[] = [];
  const pendingDeaths: DeathInput[] = [];
  const round = nextState.roundNumber;
  const isPestilencePlayer = (p: PlayerState | undefined): boolean =>
    Boolean(p && p.roleId === 'plaguebearer' && nextState.pestilenceAwakened === true);
  const startInfectedIds = new Set<PlayerId>(
    nextState.players.filter((p) => p.isAlive && p.isInfected === true).map((p) => p.id)
  );
  const directInfectedIds = new Set<PlayerId>();
  const interactionPairs: Array<[PlayerId, PlayerId]> = [];
  nextState.alchemistCleanseResult = null;
  nextState.plagueLastNightInfectedIds = [];
  nextState.alphaWolfHowlActiveToday = false;
  nextState.voodooSilencedPlayerId = null;
  nextState.mutedPlayerIds = [];

  // =========================================================================
  // 1. KIỂM TRA SÓI CHIÊM BAO THỨC TỈNH (Đầu mỗi đêm)
  // =========================================================================
  if (!nextState.dreamWolfAwakened && hasAnyOtherWolfDied(nextState)) {
    nextState.dreamWolfAwakened = true;
    nextState.historyLogs.push('Một Ma sói đã ngã xuống; thế lực bóng đêm đang âm thầm trỗi dậy.');
    const dreamWolf = nextState.players.find((p) => p.isAlive && p.roleId === 'dream_wolf');
    if (dreamWolf) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'DREAM_WOLF_AWAKEN',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(dreamWolf),
        targets: [],
        outcome: 'SUCCESS',
      });
    }
  }

  // 1b. KIỂM TRA UỐN VÁN (Tetanus) & NGƯỜI CỨNG CỎI SỤP ĐỔ (Tough Guy Collapse)
  for (const p of nextState.players) {
    if (
      p.isAlive &&
      p.infectedWithTetanus &&
      p.tetanusInfectionRound !== undefined &&
      round > p.tetanusInfectionRound
    ) {
      const srcRound = p.tetanusInfectionRound;
      const pSnap = snapshotPlayer(p);
      p.infectedWithTetanus = false;
      nextState.historyLogs.push('Một Ma sói đã gục ngã vì vết thương uốn ván từ Kỵ sĩ gỉ sắt!');
      const tetEvt = appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'TETANUS_DEATH',
        visibility: 'SECRET_NIGHT',
        actor: pSnap,
        targets: [pSnap],
        outcome: 'SUCCESS',
        metadata: { delayedSourceRound: srcRound },
      });
      pendingDeaths.push({ playerId: p.id, cause: 'TETANUS', parentEventId: tetEvt.id });
    }

    if (
      p.isAlive &&
      p.roleId === 'tough_guy' &&
      p.toughGuyBittenNight !== null &&
      p.toughGuyBittenNight !== undefined &&
      round > p.toughGuyBittenNight
    ) {
      const srcRound = p.toughGuyBittenNight;
      const pSnap = snapshotPlayer(p);
      p.toughGuyBittenNight = null;
      nextState.historyLogs.push('Người cứng cỏi đã kiệt sức vì vết cắn đêm trước và gục ngã!');
      const tgEvt = appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'TOUGH_GUY_COLLAPSE',
        visibility: 'SECRET_NIGHT',
        actor: pSnap,
        targets: [pSnap],
        outcome: 'SUCCESS',
        metadata: { delayedSourceRound: srcRound },
      });
      pendingDeaths.push({
        playerId: p.id,
        cause: 'TOUGH_GUY_COLLAPSE',
        parentEventId: tgEvt.id,
      });
    }

    if (p.isAlive && p.vigilanteGuiltPending) {
      const pSnap = snapshotPlayer(p);
      p.vigilanteGuiltPending = false;
      nextState.historyLogs.push(
        `Kẻ báo thù (${p.name}) tự sát vì dằn vặt sau khi bắn nhầm người phe Dân!`
      );
      const guiltEvt = appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: pSnap,
        targets: [pSnap],
        outcome: 'SUCCESS',
        metadata: { note: 'tự sát vì dằn vặt bắn nhầm người phe Dân' },
      });
      pendingDeaths.push({
        playerId: p.id,
        cause: 'VIGILANTE_GUILT',
        parentEventId: guiltEvt.id,
      });
    }
  }

  // 1c. KẺ SAY RƯỢU TỈNH RƯỢU (Drunk - roundNumber >= 3)
  if (round >= 3) {
    for (const p of nextState.players) {
      if (p.isAlive && p.roleId === 'drunk' && p.drunkRealRoleId) {
        const oldSnap = snapshotPlayer(p);
        const realRoleId = p.drunkRealRoleId;
        p.roleId = realRoleId;
        const roleDef = ROLES_BY_ID[realRoleId];
        if (roleDef) {
          p.faction = roleDef.faction;
        }
        if (realRoleId === 'elder' && p.elderHp === undefined) {
          p.elderHp = 2;
        }
        if (realRoleId === 'vigilante' && p.vigilanteBulletsLeft === undefined) {
          p.vigilanteBulletsLeft = 2;
        }
        if (realRoleId === 'voodoo_wolf' && p.voodooChargesLeft === undefined) {
          p.voodooChargesLeft = nextState.players.length >= 12 ? 3 : 2;
        }
        nextState.historyLogs.push(
          `Kẻ say rượu (${p.name}) đã tỉnh rượu ở Đêm 3 và nhận thức được vai trò thật của mình: [${realRoleId}]!`
        );
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'DRUNK_AWAKEN',
          visibility: 'SECRET_NIGHT',
          actor: oldSnap,
          targets: [],
          outcome: 'SUCCESS',
          metadata: {
            roleChange: {
              oldRoleId: 'drunk',
              newRoleId: realRoleId,
              oldFaction: oldSnap.faction,
              newFaction: p.faction,
              drunkRealRoleId: realRoleId,
            },
          },
        });
      }
    }
  }

  // =========================================================================
  // 2. THIẾT LẬP ĐÊM 1 (SETUP)
  // =========================================================================
  if (round === 1) {
    // 2a. Cupid
    const cupidPlayer = nextState.players.find((p) => p.isAlive && p.roleId === 'cupid');
    if (actions.cupid && !nextState.villagePowerStripped) {
      const { target1, target2 } = actions.cupid;
      const p1 = nextState.players.find((p) => p.id === target1);
      const p2 = nextState.players.find((p) => p.id === target2);
      const isSelfMatch = cupidPlayer && (target1 === cupidPlayer.id || target2 === cupidPlayer.id);

      if (isSelfMatch && nextState.settings.allowCupidSelfMatch === false) {
        nextState.historyLogs.push('Cupid tự ghép mình nhưng luật phòng cấm -> Mũi tên vô hiệu!');
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'PAIR_LOVERS',
          visibility: 'SECRET_NIGHT',
          actor: cupidPlayer ? snapshotPlayer(cupidPlayer) : null,
          targets: [],
          outcome: 'NO_EFFECT',
        });
      } else if (p1 && p2 && p1.id !== p2.id && p1.isAlive && p2.isAlive) {
        p1.loverId = p2.id;
        p2.loverId = p1.id;

        const crossFaction = p1.faction !== p2.faction;
        p1.isCrossFactionCouple = crossFaction;
        p2.isCrossFactionCouple = crossFaction;

        nextState.historyLogs.push(
          'Thần tình yêu đã kết nối mũi tên định mệnh cho một cặp đôi trong làng.'
        );
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'PAIR_LOVERS',
          visibility: 'SECRET_NIGHT',
          actor: cupidPlayer ? snapshotPlayer(cupidPlayer) : null,
          targets: [snapshotPlayer(p1), snapshotPlayer(p2)],
          outcome: 'SUCCESS',
          metadata: { setup: { isCrossFactionCouple: crossFaction } },
        });
      }
    } else if (cupidPlayer && !nextState.villagePowerStripped) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'SETUP',
        actionType: 'PAIR_LOVERS',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(cupidPlayer),
        targets: [],
        outcome: 'SKIPPED',
      });
    }

    // 2b. Nhân bản (Doppelganger)
    const dgPlayer = nextState.players.find(
      (p) => (p.roleId === 'doppelganger' || p.initialRoleId === 'doppelganger') && p.isAlive
    );
    if (dgPlayer) {
      const dgTarget = actions.doppelganger?.targetId
        ? nextState.players.find((p) => p.id === actions.doppelganger!.targetId)
        : undefined;
      if (dgTarget) {
        dgPlayer.doppelgangerTargetId = dgTarget.id;
        nextState.historyLogs.push(`Nhân bản (${dgPlayer.name}) đã chọn bản sao bí mật.`);
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_COPY_TARGET',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(dgPlayer),
          targets: [snapshotPlayer(dgTarget)],
          outcome: 'SUCCESS',
        });
      } else {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_COPY_TARGET',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(dgPlayer),
          targets: [],
          outcome: 'SKIPPED',
        });
      }
    }

    // 2c. Đứa con hoang (Wild Child)
    const wcPlayer = nextState.players.find(
      (p) => (p.roleId === 'wild_child' || p.initialRoleId === 'wild_child') && p.isAlive
    );
    if (wcPlayer && !nextState.villagePowerStripped) {
      const idol = actions.wildChild?.targetId
        ? nextState.players.find((p) => p.id === actions.wildChild!.targetId)
        : undefined;
      if (idol) {
        wcPlayer.roleModelId = idol.id;
        nextState.historyLogs.push(`Đứa con hoang (${wcPlayer.name}) đã chọn thần tượng bí mật.`);
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_IDOL',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(wcPlayer),
          targets: [snapshotPlayer(idol)],
          outcome: 'SUCCESS',
        });
      } else {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_IDOL',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(wcPlayer),
          targets: [],
          outcome: 'SKIPPED',
        });
      }
    }

    // 2d. Du côn (Hoodlum)
    const hlPlayer = nextState.players.find(
      (p) => (p.roleId === 'hoodlum' || p.initialRoleId === 'hoodlum') && p.isAlive
    );
    if (hlPlayer) {
      const h1 = actions.hoodlum?.target1
        ? nextState.players.find((p) => p.id === actions.hoodlum!.target1)
        : undefined;
      const h2 = actions.hoodlum?.target2
        ? nextState.players.find((p) => p.id === actions.hoodlum!.target2)
        : undefined;
      if (h1 && h2) {
        hlPlayer.hoodlumTargetIds = [h1.id, h2.id];
        nextState.historyLogs.push(`Du côn (${hlPlayer.name}) đã đưa 2 mục tiêu vào tầm ngắm.`);
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_HOODLUM_TARGETS',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(hlPlayer),
          targets: [snapshotPlayer(h1), snapshotPlayer(h2)],
          outcome: 'SUCCESS',
        });
      } else {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_HOODLUM_TARGETS',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(hlPlayer),
          targets: [],
          outcome: 'SKIPPED',
        });
      }
    }

    // 2e. Hội Tam Điểm (Mason)
    const aliveMasons = nextState.players.filter((p) => p.isAlive && p.roleId === 'mason');
    if (aliveMasons.length > 0 && !nextState.villagePowerStripped) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'SETUP',
        actionType: 'MASON_MEET',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(aliveMasons[0]),
        coActors: aliveMasons.map((m) => snapshotPlayer(m)),
        targets: [],
        outcome: 'SUCCESS',
        metadata: { setup: { soloMason: aliveMasons.length === 1 } },
      });
    }

    // 2f. Kẻ phản bội (Minion)
    const aliveMinion = nextState.players.find((p) => p.isAlive && p.roleId === 'minion');
    if (aliveMinion) {
      const packWolves = nextState.players.filter(
        (p) =>
          p.id !== aliveMinion.id &&
          (p.faction === 'WEREWOLF' || p.roleId === 'white_wolf') &&
          p.roleId !== 'minion'
      );
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'SETUP',
        actionType: 'MINION_REVEAL',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(aliveMinion),
        targets: packWolves.map((w) => snapshotPlayer(w)),
        outcome: 'SUCCESS',
      });
    }

    // 2g. Sói tuyết (Dire Wolf)
    const dwPlayer = nextState.players.find(
      (p) => (p.roleId === 'dire_wolf' || p.initialRoleId === 'dire_wolf') && p.isAlive
    );
    if (dwPlayer) {
      const comp = actions.direWolf?.targetId
        ? nextState.players.find((p) => p.id === actions.direWolf!.targetId)
        : undefined;
      if (comp) {
        dwPlayer.companionId = comp.id;
        nextState.historyLogs.push(`Sói tuyết (${dwPlayer.name}) đã bí mật chọn bạn đồng hành.`);
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_COMPANION',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(dwPlayer),
          targets: [snapshotPlayer(comp)],
          outcome: 'SUCCESS',
        });
      } else {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'SETUP',
          actionType: 'CHOOSE_COMPANION',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(dwPlayer),
          targets: [],
          outcome: 'SKIPPED',
        });
      }
    }

    // 2h. Kẻ say rượu (Drunk) Đêm 1
    const drunkPlayers = nextState.players.filter(
      (p) => p.isAlive && p.roleId === 'drunk'
    );
    for (const dp of drunkPlayers) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'SETUP',
        actionType: 'DRUNK_SLEEP',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(dp),
        targets: [],
        outcome: 'NO_EFFECT',
        metadata: {
          setup: { drunkRealRoleId: dp.drunkRealRoleId ?? undefined },
        },
      });
    }
  }

  // =========================================================================
  // 2b. KẺ ĐỔI CHỖ (Transporter Swap) — hành động trước Bảo vệ, Sói, Soi, Phù thủy
  // =========================================================================
  let activeTransporter: { target1: PlayerId; target2: PlayerId } | undefined;
  const transporterPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'transporter' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  const transporterAction = actions.transporter;
  if (
    transporterPlayer &&
    !nextState.villagePowerStripped &&
    transporterAction &&
    !transporterAction.isSkip &&
    'target1' in transporterAction &&
    transporterAction.target1 &&
    transporterAction.target2 &&
    transporterAction.target1 !== transporterAction.target2
  ) {
    const t1 = nextState.players.find((p) => p.id === transporterAction.target1 && p.isAlive);
    const t2 = nextState.players.find((p) => p.id === transporterAction.target2 && p.isAlive);
    if (t1 && t2) {
      activeTransporter = { target1: t1.id, target2: t2.id };
      interactionPairs.push([transporterPlayer.id, t1.id], [transporterPlayer.id, t2.id]);
      events.push({
        type: 'TRANSPORTED',
        sourceRole: 'transporter',
        targetPlayerId: t1.id,
        isPublic: false,
        details: `Hoán đổi vị trí giữa ${t1.name} và ${t2.name}`,
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'SWAP',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(transporterPlayer),
        targets: [snapshotPlayer(t1), snapshotPlayer(t2)],
        outcome: 'SUCCESS',
      });
    }
  } else if (
    transporterPlayer &&
    !nextState.villagePowerStripped &&
    transporterAction?.isSkip
  ) {
    appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'SWAP',
      visibility: 'SECRET_NIGHT',
      actor: snapshotPlayer(transporterPlayer),
      targets: [],
      outcome: 'SKIPPED',
    });
  }
  const swap = (id: PlayerId): PlayerId => resolveTransportedTarget(id, activeTransporter);

  // =========================================================================
  // 2c. LUYỆN ĐAN SƯ (Alchemist) — phân giải ý định sớm để áp dụng khiên Trì Mệnh
  // =========================================================================
  let alchemistActivatedTonight = false;
  let sustainedTargetId: PlayerId | null = null;
  let cleanseTargetInfo: { rawTargetId: PlayerId; effectiveTargetId: PlayerId } | null = null;
  let poisonedByAlchemistTargetId: PlayerId | null = null;
  const alchemistPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'alchemist' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (
    alchemistPlayer &&
    !nextState.villagePowerStripped &&
    actions.alchemist &&
    !actions.alchemist.isSkip
  ) {
    const alchAction = actions.alchemist;
    const rawAlchTargetId = alchAction.targetId;
    const effectiveAlchTargetId = swap(rawAlchTargetId);
    const alchTarget = nextState.players.find(
      (p) => p.id === effectiveAlchTargetId && p.isAlive
    );

    if (alchTarget) {
      if (alchAction.mode === 'CLEANSE' && !nextState.alchemistCleanseUsed) {
        nextState.alchemistCleanseUsed = true;
        alchemistActivatedTonight = true;
        cleanseTargetInfo = {
          rawTargetId: rawAlchTargetId,
          effectiveTargetId: alchTarget.id,
        };
        interactionPairs.push([alchemistPlayer.id, alchTarget.id]);
      } else if (alchAction.mode === 'SUSTAIN' && !nextState.alchemistSustainUsed) {
        const isSelf = rawAlchTargetId === alchemistPlayer.id;
        if (!(isSelf && nextState.settings.allowWitchSelfHeal === false)) {
          nextState.alchemistSustainUsed = true;
          alchemistActivatedTonight = true;
          sustainedTargetId = alchTarget.id;
          interactionPairs.push([alchemistPlayer.id, alchTarget.id]);
          events.push({
            type: 'ALCHEMIST_SUSTAIN',
            sourceRole: 'alchemist',
            targetPlayerId: alchTarget.id,
            isPublic: false,
            details: 'Được Luyện đan sư cho uống đan Trì Mệnh',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'ALCHEMIST_SUSTAIN',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(alchemistPlayer),
            targets: [snapshotPlayer(alchTarget)],
            outcome: 'SUCCESS',
          });
        }
      } else if (
        alchAction.mode === 'POISON' &&
        !nextState.alchemistPoisonUsed &&
        rawAlchTargetId !== alchemistPlayer.id
      ) {
        nextState.alchemistPoisonUsed = true;
        alchemistActivatedTonight = true;
        interactionPairs.push([alchemistPlayer.id, alchTarget.id]);
        if (isPestilencePlayer(alchTarget)) {
          events.push({
            type: 'SURVIVED',
            sourceRole: 'alchemist',
            targetPlayerId: alchTarget.id,
            isPublic: false,
            details: 'Thần Chết miễn nhiễm Độc Đan của Luyện đan sư',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'ALCHEMIST_POISON',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(alchemistPlayer),
            targets: [snapshotPlayer(alchTarget)],
            outcome: 'IMMUNE',
            metadata: { note: 'Thần Chết miễn nhiễm Độc Đan' },
          });
        } else {
          alchTarget.delayedDeathDay = round;
          alchTarget.delayedDeathCause = 'ALCHEMIST_POISON';
          poisonedByAlchemistTargetId = alchTarget.id;
          events.push({
            type: 'ALCHEMIST_POISON',
            sourceRole: 'alchemist',
            targetPlayerId: alchTarget.id,
            isPublic: false,
            details: 'Bị Luyện đan sư hạ Độc Đan (phát tác trước giờ bỏ phiếu)',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'ALCHEMIST_POISON',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(alchemistPlayer),
            targets: [snapshotPlayer(alchTarget)],
            outcome: 'SUCCESS',
          });
        }
      }
    }
  }

  // =========================================================================
  // 3. KHIÊN BẢO VỆ (Bodyguard Shield) — check isAlive chống hành động sót khi bị trục xuất
  // =========================================================================
  let protectedPlayerId: PlayerId | null = null;
  let bodyguardSnap: EventParticipantSnapshot | null = null;
  let bodyguardFailedNote: string | null = null;
  let bodyguardBlockedAny = false;

  const silverShield = Boolean(nextState.lunarState?.silverShieldActiveTonight);
  const bodyguardPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'bodyguard' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (bodyguardPlayer && actions.bodyguard?.targetId && !nextState.villagePowerStripped) {
    bodyguardSnap = snapshotPlayer(bodyguardPlayer);
    const rawTarget = actions.bodyguard.targetId;
    const isSelf = bodyguardPlayer.id === rawTarget;

    if (isSelf && nextState.settings.allowBodyguardSelfProtect === false) {
      nextState.historyLogs.push('Bảo vệ tự bảo vệ bản thân nhưng luật phòng cấm -> Khiên vô hiệu!');
      nextState.lastProtectedPlayerId = null;
      bodyguardFailedNote = 'tự bảo vệ bản thân nhưng luật phòng cấm (khiên vô hiệu).';
    } else if (silverShield || rawTarget !== nextState.lastProtectedPlayerId) {
      protectedPlayerId = swap(rawTarget);
      interactionPairs.push([bodyguardPlayer.id, protectedPlayerId]);
      nextState.lastProtectedPlayerId = rawTarget;
      events.push({
        type: 'PROTECTED',
        sourceRole: 'bodyguard',
        targetPlayerId: protectedPlayerId,
        isPublic: false,
        details: 'Được Bảo vệ che chắn khỏi đòn cắn của bầy Sói',
      });
    } else {
      nextState.historyLogs.push('Bảo vệ chọn trùng mục tiêu đêm trước -> Khiên vô hiệu!');
      nextState.lastProtectedPlayerId = null;
      bodyguardFailedNote = 'chọn trùng mục tiêu đêm trước (khiên vô hiệu).';
    }
  } else {
    nextState.lastProtectedPlayerId = null;
  }

  if (bodyguardFailedNote && bodyguardSnap) {
    const failedTarget = actions.bodyguard?.targetId
      ? nextState.players.find((p) => p.id === actions.bodyguard!.targetId)
      : undefined;
    appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'PROTECT',
      visibility: 'SECRET_NIGHT',
      actor: bodyguardSnap,
      targets: failedTarget ? [snapshotPlayer(failedTarget)] : [],
      outcome: 'NO_EFFECT',
      metadata: { note: bodyguardFailedNote },
    });
  }

  // =========================================================================
  // 3b. KỴ SĨ ĐÊM (Night Rider) — Chọn hướng Trái/Phải & tùy chọn Băng qua nhà
  // =========================================================================
  const nightRiderPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'night_rider'
  );
  const nightRiderEffective = Boolean(
    nightRiderPlayer &&
      !nextState.villagePowerStripped &&
      !isAbilitySilencedByMiracle(nextState, nightRiderPlayer.id)
  );
  let nightRiderPatrolTargetId: PlayerId | null = null;
  let nightRiderSteerDirection: 'LEFT' | 'RIGHT' =
    nightRiderPlayer?.nightRiderSteerDirection ?? 'LEFT';

  if (nightRiderPlayer && nightRiderEffective && actions.night_rider) {
    const nrAction = actions.night_rider;
    if (nrAction.steerDirection === 'LEFT' || nrAction.steerDirection === 'RIGHT') {
      nightRiderSteerDirection = nrAction.steerDirection;
      nightRiderPlayer.nightRiderSteerDirection = nightRiderSteerDirection;
    }
    if (!nightRiderPlayer.nightRiderBoostUsed && nrAction.patrolTargetId) {
      const effectivePatrolId = swap(nrAction.patrolTargetId);
      const patrolTarget = nextState.players.find(
        (p) => p.id === effectivePatrolId && p.isAlive && p.id !== nightRiderPlayer.id
      );
      if (patrolTarget) {
        nightRiderPatrolTargetId = patrolTarget.id;
        nightRiderPlayer.nightRiderBoostUsed = true;
        interactionPairs.push([nightRiderPlayer.id, patrolTarget.id]);
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'NIGHT_RIDER_PATROL',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(nightRiderPlayer),
          targets: [snapshotPlayer(patrolTarget)],
          outcome: 'SUCCESS',
          metadata: { note: nightRiderSteerDirection },
        });
      }
    }
  }

  // =========================================================================
  // 4. TÍNH TOÁN ĐÒN CẮN, NGUYỀN, SÓI ĐẠI CA, SÓI TRẮNG & PHÙ THỦY
  // =========================================================================
  const targetCount = Math.min(
    2,
    nextState.wolfCubDoubleKillNextNight || nextState.lunarState?.wolfDoubleKillTonight ? 2 : 1
  );

  const isFirstNightPeace = Boolean(nextState.settings.firstNightNoKill && round === 1);
  const livingWakingWolves = getLivingBitingWolves(nextState);
  const wolfActorsSnaps = livingWakingWolves.map((w) => snapshotPlayer(w));

  const wolfVoteDetails = isFirstNightPeace
    ? { targets: [] as PlayerId[], tieBreakRandom: false, skipWon: false, friendlyFireBlocked: false }
    : resolveRawWolfDetails(nextState, actions, randomSeed);

  nextState.wolfCubDoubleKillNextNight = false;
  if (nextState.lunarState) {
    nextState.lunarState.wolfDoubleKillTonight = false;
  }

  const deduplicatedTargets = Array.from(new Set(wolfVoteDetails.targets.map(swap)));
  const individualVotesMeta: NonNullable<
    NonNullable<MatchEvent['metadata']>['wolfPack']
  >['individualVotes'] = [];

  if (actions.wolfPack?.multiVotes) {
    for (const [wId, tIds] of Object.entries(actions.wolfPack.multiVotes)) {
      const wolfP = nextState.players.find((p) => p.id === wId);
      if (!wolfP) continue;
      const targetSnaps = (tIds ?? [])
        .map((id) => nextState.players.find((p) => p.id === id))
        .filter((p): p is PlayerState => Boolean(p))
        .map((p) => snapshotPlayer(p));
      individualVotesMeta.push({
        wolf: snapshotPlayer(wolfP),
        target: targetSnaps[0] ?? null,
        ...(targetSnaps.length > 0 ? { targets: targetSnaps } : {}),
      });
    }
  } else if (actions.wolfPack?.individualVotes) {
    for (const [wId, tId] of Object.entries(actions.wolfPack.individualVotes)) {
      const wolfP = nextState.players.find((p) => p.id === wId);
      if (!wolfP) continue;
      const targetP = tId ? nextState.players.find((p) => p.id === tId) : undefined;
      individualVotesMeta.push({
        wolf: snapshotPlayer(wolfP),
        target: targetP ? snapshotPlayer(targetP) : null,
      });
    }
  }

  let wolfVictims: PlayerId[] = [];
  const blockedPackTargets = new Set<PlayerId>();
  const interceptedPackTargets = new Map<PlayerId, PlayerId>();

  for (const tId of deduplicatedTargets) {
    if (tId === protectedPlayerId) {
      blockedPackTargets.add(tId);
      bodyguardBlockedAny = true;
      nextState.historyLogs.push(`Bảo vệ đã đỡ trúng vết cắn của Sói nhắm vào [${tId}]!`);
    } else if (
      nightRiderEffective &&
      nightRiderPlayer &&
      nightRiderPatrolTargetId &&
      tId === nightRiderPatrolTargetId &&
      tId !== nightRiderPlayer.id
    ) {
      interceptedPackTargets.set(tId, nightRiderPlayer.id);
      if (!wolfVictims.includes(nightRiderPlayer.id)) {
        wolfVictims.push(nightRiderPlayer.id);
      }
      events.push({
        type: 'NIGHT_RIDER_INTERCEPT',
        sourceRole: 'night_rider',
        targetPlayerId: tId,
        isPublic: false,
        details: 'Kỵ Sĩ Đêm băng qua nhà đỡ đòn cắn thay cho mục tiêu',
      });
      const origTarget = nextState.players.find((p) => p.id === tId);
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'NIGHT_RIDER_INTERCEPT',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(nightRiderPlayer),
        targets: origTarget ? [snapshotPlayer(origTarget)] : [],
        outcome: 'SUCCESS',
      });
      events.push({
        type: 'WOLF_ATTACK',
        sourceRole: 'werewolf',
        targetPlayerId: nightRiderPlayer.id,
        isPublic: false,
      });
    } else {
      wolfVictims.push(tId);
      events.push({
        type: 'WOLF_ATTACK',
        sourceRole: 'werewolf',
        targetPlayerId: tId,
        isPublic: false,
      });
    }
  }

  // 4b. SÓI NGUYỀN (Accursed Wolf) — kiểm tra Bảo vệ trước, trì hoãn hóa Sói đến sau bước Bình cứu Phù thủy
  const accursedWolfPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'wolf_accursed'
  );
  let cursedBlockedByBg = false;
  let cursedBlockedByWitch = false;
  let cursedSucceededId: PlayerId | null = null;
  let cursedTargetPreSnap: EventParticipantSnapshot | null = null;
  let pendingCurseTargetId: PlayerId | null = null;

  if (
    accursedWolfPlayer &&
    !isAbilitySilencedByMiracle(nextState, accursedWolfPlayer.id) &&
    !nextState.accursedWolfUsed &&
    actions.accursedWolf?.curseTargetId
  ) {
    const curseTargetId = swap(actions.accursedWolf.curseTargetId);
    const curseTarget = nextState.players.find((p) => p.id === curseTargetId && p.isAlive);
    if (curseTarget) {
      cursedTargetPreSnap = snapshotPlayer(curseTarget);
      if (curseTargetId === protectedPlayerId) {
        cursedBlockedByBg = true;
        bodyguardBlockedAny = true;
        nextState.accursedWolfUsed = true;
        nextState.historyLogs.push(
          `Bảo vệ đã che chở cho mục tiêu [${curseTargetId}], lời nguyền của Sói nguyền bị chặn (mất lượt nguyền)!`
        );
      } else {
        // Trì hoãn hóa Sói đến sau bước Phù thủy để Phù thủy thấy nạn nhân trong wolfVictims và có thể cứu
        pendingCurseTargetId = curseTarget.id;
      }
    }
  }

  // 4c. SÓI ĐẠI CA CẮN THÊM (Big Bad Wolf)
  const bigBadWolfPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'big_bad_wolf'
  );
  let bbTargetId: PlayerId | null = null;
  let bbBlockedByBg = false;
  let bbInterceptedByNightRider = false;

  if (
    bigBadWolfPlayer &&
    !isAbilitySilencedByMiracle(nextState, bigBadWolfPlayer.id) &&
    !hasAnyBitingWolfDied(nextState) &&
    actions.bigBadWolf?.targetId
  ) {
    const candId = swap(actions.bigBadWolf.targetId);
    const bbTarget = nextState.players.find((p) => p.id === candId && p.isAlive);
    if (bbTarget) {
      bbTargetId = bbTarget.id;
      interactionPairs.push([bigBadWolfPlayer.id, bbTargetId]);
      if (bbTargetId === protectedPlayerId) {
        bbBlockedByBg = true;
        bodyguardBlockedAny = true;
        nextState.historyLogs.push(
          `Bảo vệ đã đỡ trúng vết cắn của Sói đại ca nhắm vào [${bbTargetId}]!`
        );
      } else if (
        nightRiderEffective &&
        nightRiderPlayer &&
        nightRiderPatrolTargetId &&
        bbTargetId === nightRiderPatrolTargetId &&
        bbTargetId !== nightRiderPlayer.id
      ) {
        bbInterceptedByNightRider = true;
        if (!wolfVictims.includes(nightRiderPlayer.id)) {
          wolfVictims.push(nightRiderPlayer.id);
        }
        events.push({
          type: 'NIGHT_RIDER_INTERCEPT',
          sourceRole: 'night_rider',
          targetPlayerId: bbTargetId,
          isPublic: false,
          details: 'Kỵ Sĩ Đêm băng qua nhà đỡ đòn cắn Sói đại ca thay cho mục tiêu',
        });
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'NIGHT_RIDER_INTERCEPT',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(nightRiderPlayer),
          targets: [snapshotPlayer(bbTarget)],
          outcome: 'SUCCESS',
        });
        events.push({
          type: 'WOLF_ATTACK',
          sourceRole: 'big_bad_wolf',
          targetPlayerId: nightRiderPlayer.id,
          isPublic: false,
        });
      } else {
        if (!wolfVictims.includes(bbTargetId)) {
          wolfVictims.push(bbTargetId);
        }
        events.push({
          type: 'WOLF_ATTACK',
          sourceRole: 'big_bad_wolf',
          targetPlayerId: bbTargetId,
          isPublic: false,
        });
      }
    }
  }

  // 5. SÓI TRẮNG ÁM SÁT RIÊNG (White Wolf - Đêm chẵn)
  const whiteWolfPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'white_wolf'
  );
  let whiteWolfVictim: PlayerId | null = null;
  if (
    round % 2 === 0 &&
    whiteWolfPlayer &&
    !isAbilitySilencedByMiracle(nextState, whiteWolfPlayer.id) &&
    actions.whiteWolf?.targetId
  ) {
    const swappedWwTargetId = swap(actions.whiteWolf.targetId);
    const target = nextState.players.find((p) => p.id === swappedWwTargetId);
    if (target && target.isAlive) {
      whiteWolfVictim = target.id;
      interactionPairs.push([whiteWolfPlayer.id, target.id]);
      events.push({
        type: 'WHITE_WOLF_ATTACK',
        sourceRole: 'white_wolf',
        targetPlayerId: target.id,
        isPublic: false,
      });
    }
  }

  // 6. PHÙ THỦY CỨU & NÉM ĐỘC (Witch Potions) — check isAlive
  let poisonVictim: PlayerId | null = null;
  let poisonBlockedByBothRule = false;
  let poisonRequestedTargetId: PlayerId | null = null;
  const witchSavedIds = new Set<PlayerId>();
  let witchSelfHealBlockedTargetId: PlayerId | null = null;
  let witchSelfHealBlockedOnly = false;
  let witchDoubleOverdoseId: PlayerId | null = null;
  let witchBlindHealInfo: {
    triggered: boolean;
    blockedByBodyguard: boolean;
    refunded: boolean;
  } | null = null;

  const witchPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'witch' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  const witchSnap = witchPlayer ? snapshotPlayer(witchPlayer) : null;

  if (witchPlayer && !nextState.villagePowerStripped && actions.witch) {
    const disallowBoth = nextState.settings.allowWitchBothPotionsSameNight === false;
    let healUsedThisNight = false;

    if (actions.witch.heal && !nextState.witchHealUsed) {
      nextState.witchHealUsed = true;
      healUsedThisNight = true;

      const allBittenBeforeBg = new Set([
        ...deduplicatedTargets,
        ...(bbTargetId ? [bbTargetId] : []),
      ]);

      if (
        nextState.settings.witchDoubleProtectKills &&
        protectedPlayerId &&
        allBittenBeforeBg.has(protectedPlayerId)
      ) {
        const isDoubleProtected =
          nextState.settings.witchHealMode === 'AOE' ||
          actions.witch.healTargetId === protectedPlayerId;
        if (isDoubleProtected) {
          witchDoubleOverdoseId = protectedPlayerId;
          nextState.historyLogs.push(
            `Mục tiêu [${protectedPlayerId}] vừa được Bảo vệ che chắn vừa được Phù thủy cứu -> Thuốc quá liều tử vong!`
          );
        }
      }

      let eligibleHealTargets = [...wolfVictims];
      if (!nextState.settings.allowWitchSelfHeal) {
        if (eligibleHealTargets.includes(witchPlayer.id)) {
          witchSelfHealBlockedTargetId = witchPlayer.id;
        }
        eligibleHealTargets = eligibleHealTargets.filter((id) => id !== witchPlayer.id);
      }

      if (eligibleHealTargets.length > 0) {
        if (nextState.settings.witchHealMode === 'AOE') {
          wolfVictims = wolfVictims.filter((id) => !eligibleHealTargets.includes(id));
          for (const savedId of eligibleHealTargets) {
            witchSavedIds.add(savedId);
            events.push({
              type: 'WITCH_HEAL',
              sourceRole: 'witch',
              targetPlayerId: savedId,
              isPublic: false,
            });
          }
          nextState.historyLogs.push('Phù thủy dùng bình Cứu AoE giải cứu tất cả nạn nhân bị Sói cắn!');
        } else {
          const savedId =
            actions.witch.healTargetId &&
            eligibleHealTargets.includes(actions.witch.healTargetId)
              ? actions.witch.healTargetId
              : eligibleHealTargets[0];

          if (savedId) {
            wolfVictims = wolfVictims.filter((id) => id !== savedId);
            witchSavedIds.add(savedId);
            events.push({
              type: 'WITCH_HEAL',
              sourceRole: 'witch',
              targetPlayerId: savedId,
              isPublic: false,
            });
            nextState.historyLogs.push(`Phù thủy dùng bình Cứu giải cứu nạn nhân [${savedId}]!`);
          }
        }
      } else if (witchSelfHealBlockedTargetId === witchPlayer.id) {
        witchSelfHealBlockedOnly = true;
        nextState.historyLogs.push(
          'Phù thủy dùng bình Cứu cho bản thân nhưng luật phòng cấm tự cứu!'
        );
      } else if (!witchDoubleOverdoseId) {
        const blockedByBg = Boolean(
          protectedPlayerId && allBittenBeforeBg.has(protectedPlayerId)
        );
        if (!nextState.settings.witchKnowsVictim && !nextState.settings.witchWasteHealOnEmpty) {
          nextState.witchHealUsed = false;
          witchBlindHealInfo = {
            triggered: true,
            blockedByBodyguard: blockedByBg,
            refunded: true,
          };
        } else {
          nextState.historyLogs.push(
            'Phù thủy dùng bình Cứu nhưng không có ai bị Sói cắn trong đêm!'
          );
          witchBlindHealInfo = {
            triggered: true,
            blockedByBodyguard: blockedByBg,
            refunded: false,
          };
        }
      }
    }

    if (actions.witch.poisonTargetId && !nextState.witchPoisonUsed) {
      const effectivePoisonTargetId = swap(actions.witch.poisonTargetId);
      poisonRequestedTargetId = effectivePoisonTargetId;
      if (disallowBoth && healUsedThisNight) {
        poisonBlockedByBothRule = true;
        nextState.historyLogs.push(
          'Luật phòng cấm Phù thủy dùng 2 bình trong cùng 1 đêm -> Bình độc bị khóa lại!'
        );
      } else {
        const pTarget = nextState.players.find((p) => p.id === effectivePoisonTargetId);
        if (pTarget && pTarget.isAlive) {
          nextState.witchPoisonUsed = true;
          poisonVictim = pTarget.id;
          interactionPairs.push([witchPlayer.id, pTarget.id]);
          events.push({
            type: 'WITCH_POISON',
            sourceRole: 'witch',
            targetPlayerId: pTarget.id,
            isPublic: false,
          });
          nextState.historyLogs.push(`Phù thủy ném bình Độc vào mục tiêu [${poisonVictim}]!`);
        }
      }
    }
  }

  // 5b. Hoàn tất SÓI NGUYỀN sau bước Bình cứu Phù thủy
  if (pendingCurseTargetId) {
    const curseTarget = nextState.players.find((p) => p.id === pendingCurseTargetId && p.isAlive);
    if (curseTarget && isPestilencePlayer(curseTarget)) {
      nextState.accursedWolfUsed = true;
      events.push({
        type: 'SURVIVED',
        sourceRole: 'wolf_accursed',
        targetPlayerId: curseTarget.id,
        isPublic: false,
        details: 'Thần Chết miễn nhiễm lời nguyền của Sói nguyền',
      });
    } else if (curseTarget) {
      if (witchSavedIds.has(pendingCurseTargetId)) {
        cursedBlockedByWitch = true;
        nextState.accursedWolfUsed = true;
        nextState.historyLogs.push(
          `Phù thủy đã dùng bình cứu giải cứu mục tiêu [${pendingCurseTargetId}], lời nguyền của Sói nguyền bị chặn (mất lượt nguyền)!`
        );
      } else {
        cursedSucceededId = curseTarget.id;
        nextState.accursedWolfUsed = true;
        wolfVictims = wolfVictims.filter((id) => id !== pendingCurseTargetId);
        const cursedWasPiedPiper = curseTarget.roleId === 'pied_piper';
        const cursedWasCultLeader = curseTarget.roleId === 'cult_leader';
        const cursedWasArsonist = curseTarget.roleId === 'arsonist';
        const cursedWasPlaguebearer = curseTarget.roleId === 'plaguebearer';
        curseTarget.faction = 'WEREWOLF';
        curseTarget.roleId = 'werewolf';
        if (
          cursedWasPiedPiper &&
          !nextState.players.some((p) => p.isAlive && p.roleId === 'pied_piper')
        ) {
          for (const p of nextState.players) {
            p.isEnchanted = false;
          }
        }
        if (
          cursedWasCultLeader &&
          !nextState.players.some((p) => p.isAlive && p.roleId === 'cult_leader')
        ) {
          for (const p of nextState.players) {
            p.isCultMember = false;
          }
        }
        if (
          cursedWasArsonist &&
          !nextState.players.some((p) => p.isAlive && p.roleId === 'arsonist')
        ) {
          for (const p of nextState.players) {
            p.isDoused = false;
          }
        }
        if (
          cursedWasPlaguebearer &&
          !nextState.pestilenceAwakened &&
          !nextState.players.some((p) => p.isAlive && p.roleId === 'plaguebearer')
        ) {
          for (const p of nextState.players) {
            p.isInfected = false;
          }
          nextState.plagueLastNightInfectedIds = [];
        }
        events.push({
          type: 'AWAKENED',
          sourceRole: 'wolf_accursed',
          targetPlayerId: pendingCurseTargetId,
          isPublic: false,
          details: 'Đã bị Sói nguyền biến thành Ma sói!',
        });
        nextState.historyLogs.push(`Sói nguyền đã biến [${curseTarget.name}] thành Ma sói!`);
      }
    }
  }

  // =========================================================================
  // GHI NHẬN MATCH EVENTS CHO BẢO VỆ, BẦY SÓI, SÓI NGUYỀN, SÓI ĐẠI CA, SÓI TRẮNG, PHÙ THỦY
  // =========================================================================

  // 1) Bảo vệ (chỉ ghi riêng khi bảo vệ thành công mà không có Sói tấn công mục tiêu đó)
  if (protectedPlayerId && !bodyguardBlockedAny && bodyguardSnap) {
    const protTarget = nextState.players.find((p) => p.id === protectedPlayerId);
    if (protTarget) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'PROTECT',
        visibility: 'SECRET_NIGHT',
        actor: bodyguardSnap,
        targets: [snapshotPlayer(protTarget)],
        outcome: 'SUCCESS',
      });
    }
  }

  let miracleUsedTonight = false;
  const nightRiderSteerKillTriggers: Array<{
    nightRiderId: PlayerId;
    direction: 'LEFT' | 'RIGHT';
    parentEventId: string;
  }> = [];

  // Helper dùng chung giải quyết 1 vết cắn của phe Sói (wolf_pack hoặc big_bad_wolf)
  const emitAndQueueWolfBite = (
    targetId: PlayerId,
    options: {
      isBigBadWolfExtra: boolean;
      wasBlockedByBodyguard: boolean;
      wasCursedInstead: boolean;
      wasNightRiderIntercept?: boolean;
    }
  ) => {
    const victim = nextState.players.find((p) => p.id === targetId);
    if (!victim || !victim.isAlive) return;

    const actorSnap = options.isBigBadWolfExtra && bigBadWolfPlayer
      ? snapshotPlayer(bigBadWolfPlayer)
      : (wolfActorsSnaps[0] ?? null);
    const coActors = options.isBigBadWolfExtra ? undefined : wolfActorsSnaps;
    const baseWolfMeta = {
      isDoubleKill: targetCount === 2 && !options.isBigBadWolfExtra,
      isBigBadWolfExtra: options.isBigBadWolfExtra,
      ...(individualVotesMeta.length > 0 && !options.isBigBadWolfExtra
        ? { individualVotes: individualVotesMeta }
        : {}),
      ...(wolfVoteDetails.tieBreakRandom && !options.isBigBadWolfExtra
        ? { tieBreakRandom: true }
        : {}),
    };

    if (options.wasCursedInstead) {
      // Đã xử lý bằng event CURSE bên dưới
      return;
    }

    if (options.wasBlockedByBodyguard) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'BLOCKED_BY_BODYGUARD',
        involvedPlayerIds: bodyguardSnap ? [bodyguardSnap.playerId] : [],
        metadata: {
          wolfPack: baseWolfMeta,
          ...(bodyguardSnap ? { protector: bodyguardSnap } : {}),
        },
      });
      return;
    }

    if (witchSavedIds.has(victim.id)) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'SAVED_BY_WITCH',
        involvedPlayerIds: witchSnap ? [witchSnap.playerId] : [],
        metadata: {
          wolfPack: baseWolfMeta,
          ...(witchSnap ? { healer: witchSnap } : {}),
        },
      });
      return;
    }

    // Nếu nạn nhân đồng thời trúng độc Phù thủy trong cùng đêm
    if (poisonVictim === victim.id && (victim.roleId === 'cursed' || victim.roleId === 'tough_guy')) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'OVERRIDDEN_BY_POISON',
        metadata: { wolfPack: baseWolfMeta },
      });
      return;
    }

    // Thần Chết (Pestilence) miễn nhiễm mọi đòn giết ban đêm
    if (isPestilencePlayer(victim)) {
      events.push({
        type: 'SURVIVED',
        targetPlayerId: victim.id,
        isPublic: false,
        details: 'Thần Chết miễn nhiễm mọi đòn tấn công ban đêm',
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'IMMUNE',
        metadata: {
          wolfPack: baseWolfMeta,
          note: 'Thần Chết miễn nhiễm mọi đòn tấn công ban đêm',
        },
      });
      return;
    }

    // Già làng có 2 giáp trước đòn Sói
    if (victim.roleId === 'elder' && (victim.elderHp ?? 2) > 1) {
      victim.elderHp = 1;
      events.push({
        type: 'SURVIVED',
        targetPlayerId: victim.id,
        isPublic: false,
        details: 'Già làng chịu 1 vết cắn, còn 1 giáp',
      });
      nextState.historyLogs.push('Đêm qua làng có người bị tấn công nhưng đã kiên cường gượng dậy.');
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'IMMUNE',
        metadata: { wolfPack: baseWolfMeta },
      });
      return;
    }

    // Kỵ Sĩ Đêm (Night Rider) bị cắn trực tiếp khi còn Bứt Tốc -> tự thoát chết (không thông báo công khai)
    if (
      victim.roleId === 'night_rider' &&
      !options.wasNightRiderIntercept &&
      !nextState.villagePowerStripped &&
      !isAbilitySilencedByMiracle(nextState, victim.id) &&
      !victim.nightRiderBoostUsed
    ) {
      victim.nightRiderBoostUsed = true;
      events.push({
        type: 'NIGHT_RIDER_BOOST_BLOCK',
        sourceRole: 'night_rider',
        targetPlayerId: victim.id,
        isPublic: false,
        details: 'Kỵ Sĩ Đêm dùng Bứt Tốc thoát chết tại nhà',
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'NIGHT_RIDER_BOOST_BLOCK',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(victim),
        targets: [snapshotPlayer(victim)],
        outcome: 'SUCCESS',
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'IMMUNE',
        metadata: {
          wolfPack: baseWolfMeta,
          note: 'Kỵ Sĩ Đêm dùng Bứt Tốc thoát chết tại nhà',
        },
      });
      return;
    }

    // Kẻ bị nguyền hóa Sói
    if (victim.roleId === 'cursed') {
      const oldSnap = snapshotPlayer(victim);
      victim.faction = 'WEREWOLF';
      victim.roleId = 'werewolf';
      events.push({
        type: 'AWAKENED',
        targetPlayerId: victim.id,
        isPublic: false,
        details: 'Kẻ bị nguyền đã biến thành Ma sói!',
      });
      nextState.historyLogs.push('Một thế lực bóng đêm vừa trỗi dậy trong đêm...');
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'CURSED_TURN',
        visibility: 'SECRET_NIGHT',
        actor: oldSnap,
        targets: [oldSnap],
        outcome: 'SUCCESS',
        metadata: {
          wolfPack: baseWolfMeta,
          roleChange: {
            oldRoleId: 'cursed',
            newRoleId: 'werewolf',
            oldFaction: 'VILLAGER',
            newFaction: 'WEREWOLF',
          },
        },
      });
      return;
    }

    // Người cứng cỏi (Tough Guy) — guard không ghi vết thương trễ kép nếu đã nằm trong pendingDeaths!
    if (victim.roleId === 'tough_guy') {
      const alreadyDyingTonight = pendingDeaths.some((d) => d.playerId === victim.id);
      if (!alreadyDyingTonight && !victim.toughGuyBittenNight) {
        victim.toughGuyBittenNight = round;
        events.push({
          type: 'SURVIVED',
          targetPlayerId: victim.id,
          isPublic: false,
          details: 'Người cứng cỏi chịu vết cắn, sống thêm 1 ngày',
        });
        nextState.historyLogs.push('Người cứng cỏi đã bị tấn công nhưng vẫn kiên cường trụ lại.');
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'ATTACK',
          visibility: 'SECRET_NIGHT',
          actor: actorSnap,
          coActors,
          targets: [snapshotPlayer(victim)],
          outcome: 'IMMUNE',
          metadata: { wolfPack: baseWolfMeta },
        });
        return;
      }
      if (alreadyDyingTonight) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'ATTACK',
          visibility: 'SECRET_NIGHT',
          actor: actorSnap,
          coActors,
          targets: [snapshotPlayer(victim)],
          outcome: 'NO_EFFECT',
          metadata: {
            wolfPack: baseWolfMeta,
            note: 'nạn nhân đã kiệt sức tử vong từ vết cắn đêm trước',
          },
        });
        return;
      }
    }

    if (pendingDeaths.some((d) => d.playerId === victim.id)) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'NO_EFFECT',
        metadata: {
          wolfPack: baseWolfMeta,
          note: 'nạn nhân đã tử vong từ hiệu ứng trước đó trong đêm',
        },
      });
      return;
    }

    if (nextState.lunarState?.miracleActiveTonight && !miracleUsedTonight) {
      miracleUsedTonight = true;
      nextState.lunarState.miracleSavedPlayerId = victim.id;
      const keepAbilityRoles = new Set(['elder', 'hunter', 'pied_piper']);
      if (
        !keepAbilityRoles.has(victim.roleId) &&
        !nextState.lunarState.silencedAbilityPlayerIds.includes(victim.id)
      ) {
        nextState.lunarState.silencedAbilityPlayerIds.push(victim.id);
      }
      events.push({
        type: 'SURVIVED',
        targetPlayerId: victim.id,
        isPublic: false,
        details: 'Thoát chết nhờ Phép Màu',
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: actorSnap,
        coActors,
        targets: [snapshotPlayer(victim)],
        outcome: 'IMMUNE',
        metadata: {
          wolfPack: baseWolfMeta,
          note: 'Thoát chết nhờ sự kiện Phép Màu',
        },
      });
      return;
    }

    const atkEvt = appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'ATTACK',
      visibility: 'SECRET_NIGHT',
      actor: actorSnap,
      coActors,
      targets: [snapshotPlayer(victim)],
      outcome: 'SUCCESS',
      metadata: {
        wolfPack: baseWolfMeta,
        ...(witchSelfHealBlockedTargetId === victim.id
          ? { witch: { selfHealBlocked: true } }
          : {}),
      },
    });
    pendingDeaths.push({ playerId: victim.id, cause: 'WOLF_PACK', parentEventId: atkEvt.id });

    // Nếu Kỵ Sĩ Đêm bị Sói cắn trực tiếp tại nhà (đã hết Bứt Tốc, không phải do đỡ đòn thay) -> xếp hàng bẻ lái Trái/Phải
    if (
      victim.roleId === 'night_rider' &&
      !options.wasNightRiderIntercept &&
      !nextState.villagePowerStripped &&
      !isAbilitySilencedByMiracle(nextState, victim.id)
    ) {
      nightRiderSteerKillTriggers.push({
        nightRiderId: victim.id,
        direction: nightRiderSteerDirection,
        parentEventId: atkEvt.id,
      });
    }
  };

  // 2) Bầy Ma sói (wolf_pack)
  if (isFirstNightPeace && wolfActorsSnaps.length > 0) {
    nextState.historyLogs.push('Đêm 1 luật hòa bình: Ma sói chỉ nhận mặt, không có ai bị cắn chết!');
    appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'ATTACK',
      visibility: 'SECRET_NIGHT',
      actor: wolfActorsSnaps[0] ?? null,
      coActors: wolfActorsSnaps,
      targets: [],
      outcome: 'SKIPPED',
      metadata: { wolfPack: { firstNightPeaceRule: true } },
    });
  } else if (deduplicatedTargets.length === 0 && wolfActorsSnaps.length > 0 && actions.wolfPack) {
    appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'ATTACK',
      visibility: 'SECRET_NIGHT',
      actor: wolfActorsSnaps[0] ?? null,
      coActors: wolfActorsSnaps,
      targets: [],
      outcome: 'SKIPPED',
      metadata: {
        wolfPack: {
          skipWon: wolfVoteDetails.skipWon,
          friendlyFireBlocked: wolfVoteDetails.friendlyFireBlocked,
          tieBreakRandom: wolfVoteDetails.tieBreakRandom,
          ...(individualVotesMeta.length > 0 ? { individualVotes: individualVotesMeta } : {}),
        },
      },
    });
  } else {
    for (const tId of deduplicatedTargets) {
      const interceptedBy = interceptedPackTargets.get(tId);
      const effectiveTargetId = interceptedBy ?? tId;
      emitAndQueueWolfBite(effectiveTargetId, {
        isBigBadWolfExtra: false,
        wasBlockedByBodyguard: blockedPackTargets.has(tId),
        wasCursedInstead:
          !interceptedBy &&
          (cursedSucceededId === tId ||
            ((cursedBlockedByBg || cursedBlockedByWitch) && cursedTargetPreSnap?.playerId === tId)),
        wasNightRiderIntercept: Boolean(interceptedBy),
      });
    }
  }

  // 3) Sói nguyền (wolf_accursed)
  if (accursedWolfPlayer && cursedTargetPreSnap) {
    if (cursedBlockedByBg) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'CURSE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(accursedWolfPlayer),
        targets: [cursedTargetPreSnap],
        outcome: 'BLOCKED_BY_BODYGUARD',
        involvedPlayerIds: bodyguardSnap ? [bodyguardSnap.playerId] : [],
        metadata: bodyguardSnap
          ? { protector: bodyguardSnap, note: 'lost_curse_power' }
          : { note: 'lost_curse_power' },
      });
    } else if (cursedBlockedByWitch) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'CURSE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(accursedWolfPlayer),
        targets: [cursedTargetPreSnap],
        outcome: 'SAVED_BY_WITCH',
        involvedPlayerIds: witchSnap ? [witchSnap.playerId] : [],
        metadata: witchSnap
          ? { healer: witchSnap, note: 'lost_curse_power' }
          : { note: 'lost_curse_power' },
      });
    } else if (cursedSucceededId) {
      const curseEvt = appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'CURSE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(accursedWolfPlayer),
        targets: [cursedTargetPreSnap],
        outcome: 'SUCCESS',
      });
      if (
        cursedTargetPreSnap.roleId === 'pied_piper' &&
        !nextState.players.some((p) => p.isAlive && p.roleId === 'pied_piper')
      ) {
        nextState.historyLogs.push(
          'Người thổi sáo đã biến thành Ma sói! Toàn bộ bùa mê trên dân làng tan biến!'
        );
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'PIED_PIPER_CLEAR',
          visibility: 'SECRET_NIGHT',
          actor: cursedTargetPreSnap,
          targets: [],
          outcome: 'LOST_POWER',
          parentEventId: curseEvt.id,
          metadata: { note: 'transformed_to_werewolf' },
        });
      }
      if (
        cursedTargetPreSnap.roleId === 'cult_leader' &&
        !nextState.players.some((p) => p.isAlive && p.roleId === 'cult_leader')
      ) {
        nextState.historyLogs.push(
          'Trưởng giáo phái đã biến thành Ma sói! Toàn bộ giáo phái giải tán!'
        );
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'CULT_DISBAND',
          visibility: 'SECRET_NIGHT',
          actor: cursedTargetPreSnap,
          targets: [],
          outcome: 'LOST_POWER',
          parentEventId: curseEvt.id,
          metadata: { note: 'transformed_to_werewolf' },
        });
      }
    }
  }

  // 4) Sói đại ca (big_bad_wolf)
  if (bigBadWolfPlayer && bbTargetId && !deduplicatedTargets.includes(bbTargetId)) {
    const effectiveBbTargetId =
      bbInterceptedByNightRider && nightRiderPlayer ? nightRiderPlayer.id : bbTargetId;
    emitAndQueueWolfBite(effectiveBbTargetId, {
      isBigBadWolfExtra: true,
      wasBlockedByBodyguard: bbBlockedByBg,
      wasCursedInstead: false,
      wasNightRiderIntercept: bbInterceptedByNightRider,
    });
  }

  // 5) Sói trắng (white_wolf)
  if (round % 2 === 0 && whiteWolfPlayer) {
    if (whiteWolfVictim) {
      const target = nextState.players.find((p) => p.id === whiteWolfVictim);
      if (target) {
        if (isPestilencePlayer(target)) {
          events.push({
            type: 'SURVIVED',
            sourceRole: 'white_wolf',
            targetPlayerId: target.id,
            isPublic: false,
            details: 'Thần Chết miễn nhiễm đòn ám sát của Sói trắng',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'ATTACK',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(whiteWolfPlayer),
            targets: [snapshotPlayer(target)],
            outcome: 'IMMUNE',
            metadata: { note: 'Thần Chết miễn nhiễm mọi đòn tấn công ban đêm' },
          });
        } else if (pendingDeaths.some((d) => d.playerId === target.id)) {
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'ATTACK',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(whiteWolfPlayer),
            targets: [snapshotPlayer(target)],
            outcome: 'NO_EFFECT',
            metadata: { note: 'nạn nhân đã tử vong từ hiệu ứng trước đó trong đêm' },
          });
        } else {
          const wwEvt = appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'ATTACK',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(whiteWolfPlayer),
            targets: [snapshotPlayer(target)],
            outcome: 'SUCCESS',
          });
          pendingDeaths.push({
            playerId: target.id,
            cause: 'WHITE_WOLF',
            parentEventId: wwEvt.id,
          });
        }
      }
    } else if (actions.whiteWolf && actions.whiteWolf.targetId === null) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(whiteWolfPlayer),
        targets: [],
        outcome: 'SKIPPED',
      });
    }
  }

  // 6) Phù thủy (Overdose / Cứu trượt / Độc)
  if (witchSnap) {
    if (witchDoubleOverdoseId) {
      const target = nextState.players.find((p) => p.id === witchDoubleOverdoseId);
      if (target) {
        if (pendingDeaths.some((d) => d.playerId === target.id)) {
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'HEAL',
            visibility: 'SECRET_NIGHT',
            actor: witchSnap,
            targets: [snapshotPlayer(target)],
            outcome: 'NO_EFFECT',
            involvedPlayerIds: bodyguardSnap ? [bodyguardSnap.playerId] : [],
            metadata: {
              ...(bodyguardSnap ? { protector: bodyguardSnap } : {}),
              note: 'nạn nhân đã tử vong từ hiệu ứng trước đó trong đêm',
            },
          });
        } else {
          const odEvt = appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'HEAL',
            visibility: 'SECRET_NIGHT',
            actor: witchSnap,
            targets: [snapshotPlayer(target)],
            outcome: 'OVERDOSE_DOUBLE_PROTECT',
            involvedPlayerIds: bodyguardSnap ? [bodyguardSnap.playerId] : [],
            metadata: bodyguardSnap ? { protector: bodyguardSnap } : undefined,
          });
          pendingDeaths.push({
            playerId: target.id,
            cause: 'WOLF_PACK',
            parentEventId: odEvt.id,
          });
        }
      }
    } else if (witchSelfHealBlockedOnly) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'HEAL',
        visibility: 'SECRET_NIGHT',
        actor: witchSnap,
        targets: [witchSnap],
        outcome: 'NO_EFFECT',
        metadata: {
          witch: {
            mode: nextState.settings.witchHealMode,
            selfHealBlocked: true,
          },
        },
      });
    } else if (witchBlindHealInfo?.triggered) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'HEAL',
        visibility: 'SECRET_NIGHT',
        actor: witchSnap,
        targets: [],
        outcome: 'NO_EFFECT',
        ...(witchBlindHealInfo.blockedByBodyguard && bodyguardSnap
          ? { involvedPlayerIds: [bodyguardSnap.playerId] }
          : {}),
        metadata: {
          ...(witchBlindHealInfo.blockedByBodyguard && bodyguardSnap
            ? { protector: bodyguardSnap }
            : {}),
          witch: {
            mode: nextState.settings.witchHealMode,
            blockedByBodyguard: witchBlindHealInfo.blockedByBodyguard,
            refundedHeal: witchBlindHealInfo.refunded,
            wastedHeal: !witchBlindHealInfo.refunded,
          },
        },
      });
    }

    if (poisonBlockedByBothRule && poisonRequestedTargetId) {
      const target = nextState.players.find((p) => p.id === poisonRequestedTargetId);
      if (target) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'POISON',
          visibility: 'SECRET_NIGHT',
          actor: witchSnap,
          targets: [snapshotPlayer(target)],
          outcome: 'NO_EFFECT',
          metadata: { witch: { blockedByBothRule: true } },
        });
      }
    } else if (poisonVictim) {
      const target = nextState.players.find((p) => p.id === poisonVictim);
      if (target) {
        if (isPestilencePlayer(target)) {
          events.push({
            type: 'SURVIVED',
            sourceRole: 'witch',
            targetPlayerId: target.id,
            isPublic: false,
            details: 'Thần Chết miễn nhiễm bình độc Phù thủy',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'POISON',
            visibility: 'SECRET_NIGHT',
            actor: witchSnap,
            targets: [snapshotPlayer(target)],
            outcome: 'IMMUNE',
            metadata: { note: 'Thần Chết miễn nhiễm mọi đòn tấn công ban đêm' },
          });
        } else if (pendingDeaths.some((d) => d.playerId === target.id)) {
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'POISON',
            visibility: 'SECRET_NIGHT',
            actor: witchSnap,
            targets: [snapshotPlayer(target)],
            outcome: 'NO_EFFECT',
            metadata: { note: 'nạn nhân đã tử vong từ hiệu ứng trước đó trong đêm' },
          });
        } else {
          const overridden = witchSavedIds.has(target.id);
          const poisonEvt = appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'POISON',
            visibility: 'SECRET_NIGHT',
            actor: witchSnap,
            targets: [snapshotPlayer(target)],
            outcome: overridden ? 'OVERRIDDEN_BY_POISON' : 'SUCCESS',
          });
          pendingDeaths.push({
            playerId: target.id,
            cause: 'WITCH_POISON',
            parentEventId: poisonEvt.id,
          });
        }
      }
    }
  }

  // =========================================================================
  // 6b. KẺ PHÓNG HỎA (Arsonist) & KẺ BÁO THÙ (Vigilante)
  // =========================================================================
  let arsonistActivatedTonight = false;
  const arsonistPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'arsonist' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (arsonistPlayer && actions.arsonist) {
    const arAction = actions.arsonist;
    if ('isSkip' in arAction && arAction.isSkip) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'DOUSE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(arsonistPlayer),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else if ('mode' in arAction && arAction.mode === 'DOUSE') {
      const dousedSnaps: EventParticipantSnapshot[] = [];
      const seenDoused = new Set<PlayerId>();
      const maxDouse = getArsonistMaxDousePerNight(nextState.players.length);
      for (const rawTid of arAction.targetIds.slice(0, maxDouse)) {
        const tid = swap(rawTid);
        if (seenDoused.has(tid)) continue;
        const target = nextState.players.find((p) => p.id === tid && p.isAlive);
        if (target) {
          seenDoused.add(tid);
          if (target.id !== sustainedTargetId) {
            target.isDoused = true;
          }
          interactionPairs.push([arsonistPlayer.id, target.id]);
          dousedSnaps.push(snapshotPlayer(target));
          events.push({
            type: 'DOUSED',
            sourceRole: 'arsonist',
            targetPlayerId: target.id,
            isPublic: false,
            details: `Đã bị tẩm xăng bởi Kẻ phóng hỏa`,
          });
        }
      }
      if (dousedSnaps.length > 0) {
        arsonistActivatedTonight = true;
      }
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'DOUSE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(arsonistPlayer),
        targets: dousedSnaps,
        outcome: dousedSnaps.length > 0 ? 'SUCCESS' : 'NO_EFFECT',
      });
    } else if ('mode' in arAction && arAction.mode === 'IGNITE') {
      const burnedPlayers = nextState.players.filter((p) => p.isAlive && p.isDoused === true);
      for (const bp of burnedPlayers) {
        bp.isDoused = false;
      }
      if (burnedPlayers.length > 0) {
        arsonistActivatedTonight = true;
      }
      const igniteEvt = appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'IGNITE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(arsonistPlayer),
        targets: burnedPlayers.map((bp) => snapshotPlayer(bp)),
        outcome: burnedPlayers.length > 0 ? 'SUCCESS' : 'NO_EFFECT',
      });
      for (const bp of burnedPlayers) {
        if (isPestilencePlayer(bp)) {
          events.push({
            type: 'SURVIVED',
            sourceRole: 'arsonist',
            targetPlayerId: bp.id,
            isPublic: false,
            details: 'Thần Chết miễn nhiễm ngọn lửa của Kẻ phóng hỏa',
          });
          continue;
        }
        events.push({
          type: 'ARSONIST_IGNITE',
          sourceRole: 'arsonist',
          targetPlayerId: bp.id,
          isPublic: false,
          details: `Bị Kẻ phóng hỏa châm lửa thiêu cháy`,
        });
        if (!pendingDeaths.some((d) => d.playerId === bp.id)) {
          pendingDeaths.push({
            playerId: bp.id,
            cause: 'ARSONIST_BURN',
            parentEventId: igniteEvt.id,
          });
        }
      }
      if (burnedPlayers.length > 0) {
        nextState.historyLogs.push('Ngọn lửa dữ bùng lên trong đêm, thiêu rụi những kẻ đã dính xăng!');
      }
    }
  }

  let vigilanteShotTonight = false;
  const vigilantePlayer = nextState.players.find(
    (p) =>
      p.isAlive &&
      p.roleId === 'vigilante' &&
      !isAbilitySilencedByMiracle(nextState, p.id) &&
      !pendingDeaths.some((d) => d.playerId === p.id && d.cause === 'VIGILANTE_GUILT')
  );
  if (vigilantePlayer && !nextState.villagePowerStripped && actions.vigilante) {
    if (actions.vigilante.isSkip || !actions.vigilante.targetId) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ATTACK',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(vigilantePlayer),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else if ((vigilantePlayer.vigilanteBulletsLeft ?? 2) > 0) {
      const tid = swap(actions.vigilante.targetId);
      const target = nextState.players.find((p) => p.id === tid && p.isAlive);
      if (target) {
        vigilantePlayer.vigilanteBulletsLeft = (vigilantePlayer.vigilanteBulletsLeft ?? 2) - 1;
        vigilanteShotTonight = true;
        interactionPairs.push([vigilantePlayer.id, target.id]);
        if (target.faction === 'VILLAGER') {
          vigilantePlayer.vigilanteGuiltPending = true;
        }
        if (isPestilencePlayer(target)) {
          events.push({
            type: 'SURVIVED',
            sourceRole: 'vigilante',
            targetPlayerId: target.id,
            isPublic: false,
            details: 'Thần Chết miễn nhiễm phát súng của Kẻ báo thù',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'ATTACK',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(vigilantePlayer),
            targets: [snapshotPlayer(target)],
            outcome: 'IMMUNE',
            metadata: { note: 'Thần Chết miễn nhiễm mọi đòn tấn công ban đêm' },
          });
        } else {
          events.push({
            type: 'VIGILANTE_ATTACK',
            sourceRole: 'vigilante',
            targetPlayerId: target.id,
            isPublic: false,
            details: 'Bị Kẻ báo thù bắn hạ trong đêm',
          });
          if (pendingDeaths.some((d) => d.playerId === target.id)) {
            appendMatchEvent(nextState, {
              roundNumber: round,
              stage: 'NIGHT',
              actionType: 'ATTACK',
              visibility: 'SECRET_NIGHT',
              actor: snapshotPlayer(vigilantePlayer),
              targets: [snapshotPlayer(target)],
              outcome: 'NO_EFFECT',
              metadata: { note: 'nạn nhân đã tử vong từ hiệu ứng trước đó trong đêm' },
            });
          } else {
            const vigEvt = appendMatchEvent(nextState, {
              roundNumber: round,
              stage: 'NIGHT',
              actionType: 'ATTACK',
              visibility: 'SECRET_NIGHT',
              actor: snapshotPlayer(vigilantePlayer),
              targets: [snapshotPlayer(target)],
              outcome: 'SUCCESS',
            });
            pendingDeaths.push({
              playerId: target.id,
              cause: 'VIGILANTE_SHOT',
              parentEventId: vigEvt.id,
            });
          }
        }
      }
    }
  }

  // 6b2. KẺ GIEO DỊCH / THẦN CHẾT (Plaguebearer / Pestilence)
  let plaguebearerActivatedTonight = false;
  const plaguebearerPlayer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'plaguebearer' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (plaguebearerPlayer) {
    if (nextState.pestilenceAwakened === true) {
      if (actions.plaguebearer?.isSkip || !actions.plaguebearer?.targetId) {
        if (actions.plaguebearer?.isSkip) {
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'PESTILENCE_KILL',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(plaguebearerPlayer),
            targets: [],
            outcome: 'SKIPPED',
          });
        }
      } else {
        const tid = swap(actions.plaguebearer.targetId);
        const target = nextState.players.find(
          (p) => p.id === tid && p.isAlive && p.id !== plaguebearerPlayer.id
        );
        if (target) {
          plaguebearerActivatedTonight = true;
          events.push({
            type: 'PESTILENCE_KILL',
            sourceRole: 'plaguebearer',
            targetPlayerId: target.id,
            isPublic: false,
            details: 'Bị Thần Chết đoạt mạng trong đêm (xuyên khiên/cứu)',
          });
          if (pendingDeaths.some((d) => d.playerId === target.id)) {
            appendMatchEvent(nextState, {
              roundNumber: round,
              stage: 'NIGHT',
              actionType: 'PESTILENCE_KILL',
              visibility: 'SECRET_NIGHT',
              actor: snapshotPlayer(plaguebearerPlayer),
              targets: [snapshotPlayer(target)],
              outcome: 'NO_EFFECT',
              metadata: { note: 'nạn nhân đã tử vong từ hiệu ứng trước đó trong đêm' },
            });
          } else {
            const pestEvt = appendMatchEvent(nextState, {
              roundNumber: round,
              stage: 'NIGHT',
              actionType: 'PESTILENCE_KILL',
              visibility: 'SECRET_NIGHT',
              actor: snapshotPlayer(plaguebearerPlayer),
              targets: [snapshotPlayer(target)],
              outcome: 'SUCCESS',
            });
            pendingDeaths.push({
              playerId: target.id,
              cause: 'PESTILENCE_KILL',
              parentEventId: pestEvt.id,
            });
          }
        }
      }
    } else {
      plaguebearerPlayer.isInfected = true;
      startInfectedIds.add(plaguebearerPlayer.id);
      if (actions.plaguebearer?.isSkip) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'PLAGUE_INFECT',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(plaguebearerPlayer),
          targets: [],
          outcome: 'SKIPPED',
        });
      } else if (actions.plaguebearer?.targetId) {
        const directTargetId = swap(actions.plaguebearer.targetId);
        const directTarget = nextState.players.find(
          (p) => p.id === directTargetId && p.isAlive && p.id !== plaguebearerPlayer.id
        );
        if (directTarget) {
          plaguebearerActivatedTonight = true;
          if (directTarget.id !== sustainedTargetId) {
            directTarget.isInfected = true;
            directInfectedIds.add(directTarget.id);
          }
          events.push({
            type: 'PLAGUE_INFECT',
            sourceRole: 'plaguebearer',
            targetPlayerId: directTarget.id,
            isPublic: false,
            details: 'Bị Kẻ gieo dịch lây nhiễm bệnh',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'PLAGUE_INFECT',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(plaguebearerPlayer),
            targets: [snapshotPlayer(directTarget)],
            outcome: 'SUCCESS',
          });
        }
      }
    }
  }

  // =========================================================================
  // 7. CÁC VAI THU THẬP THÔNG TIN & CAN THIỆP
  // =========================================================================
  const mistyMoon = Boolean(nextState.lunarState?.mistyMoonActiveTonight);
  const mirrorMoon = Boolean(nextState.lunarState?.mirrorMoonActiveTonight);

  // 7a. Tiên tri (Seer) & Tiên tri tập sự (Apprentice Seer)
  const rawSeerTargetId = actions.seer?.targetId ?? actions.apprenticeSeer?.targetId;
  if (rawSeerTargetId && !nextState.villagePowerStripped) {
    const aliveSeer = nextState.players.find(
      (p) => p.isAlive && p.roleId === 'seer' && !isAbilitySilencedByMiracle(nextState, p.id)
    );
    const aliveApprentice = nextState.players.find(
      (p) =>
        p.isAlive &&
        p.roleId === 'apprentice_seer' &&
        !isAbilitySilencedByMiracle(nextState, p.id)
    );
    if (aliveSeer || aliveApprentice) {
      const effectiveSeerTargetId = swap(rawSeerTargetId);
      const target = state.players.find((p) => p.id === effectiveSeerTargetId);
      if (target) {
        const actingSeer = aliveSeer ?? aliveApprentice!;
        interactionPairs.push([actingSeer.id, target.id]);
        if (mirrorMoon && isWerewolfForInvestigation(target, round) && nextState.lunarState) {
          nextState.lunarState.mirrorMoonReflectedPending = true;
        }

        const targetSnap = getStartOfNightSnapshot(state, target.id);

        if (mistyMoon) {
          const neighbors = getAliveNeighbors(state.players, target.id);
          const group = neighbors ? neighbors.group : [target];
          const hasWerewolf = group.some((p) => isWerewolfForInvestigation(p, round));
          const visibleNeighbors = getAliveNeighbors(state.players, rawSeerTargetId);
          const visibleFallback = state.players.find((p) => p.id === rawSeerTargetId);
          const visibleGroup = visibleNeighbors
            ? visibleNeighbors.group
            : visibleFallback
              ? [visibleFallback]
              : group;
          const inspectedPlayerIds = visibleGroup.map((p) => p.id);
          const result: SeerResult = hasWerewolf ? 'WEREWOLF' : 'VILLAGER';

          infoResults.seerResult = {
            targetId: rawSeerTargetId,
            result,
            hasWerewolf,
            inspectedPlayerIds,
            mistyMoon: true,
          };
          if (!aliveSeer && aliveApprentice) {
            infoResults.apprenticeSeerResult = {
              targetId: rawSeerTargetId,
              result,
              hasWerewolf,
              inspectedPlayerIds,
              mistyMoon: true,
            };
          }

          if (targetSnap) {
            appendMatchEvent(nextState, {
              roundNumber: round,
              stage: 'NIGHT',
              actionType: 'INSPECT',
              visibility: 'SECRET_NIGHT',
              actor: snapshotPlayer(actingSeer),
              targets: [targetSnap],
              outcome: 'SUCCESS',
              metadata: {
                investigation: {
                  kind: 'GROUP_HAS_WOLF',
                  resultLabel: hasWerewolf ? 'Có Ma Sói' : 'Không có Ma Sói',
                  rawValue: hasWerewolf,
                  inspectedPlayers: group.map((p) => snapshotPlayer(p)),
                },
              },
            });
          }
        } else {
          const effectiveRoleId =
            target.roleId === 'drunk' && state.roundNumber >= 3 && target.drunkRealRoleId
              ? target.drunkRealRoleId
              : target.roleId;
          const isExact = nextState.settings.seerRevealMode === 'EXACT_ROLE';
          if (nextState.lunarState?.sleepwalkerActive) {
            if (isExact) {
              if (effectiveRoleId === 'shadow_wolf') {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Dân làng';
              } else if (effectiveRoleId === 'lycan') {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Ma sói';
              } else if (effectiveRoleId === 'madman') {
                nextState.lunarState.sleepwalkerRevealedRoleName =
                  ROLES_BY_ID[target.madmanState?.fakeRoleId ?? 'villager']?.nameVi ?? 'Dân làng';
              } else if (
                effectiveRoleId === 'plaguebearer' &&
                nextState.pestilenceAwakened === true
              ) {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Thần Chết';
              } else {
                nextState.lunarState.sleepwalkerRevealedRoleName =
                  ROLES_BY_ID[effectiveRoleId]?.nameVi ?? effectiveRoleId;
              }
            } else {
              if (effectiveRoleId === 'shadow_wolf') {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Dân làng';
              } else if (effectiveRoleId === 'lycan') {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Ma sói';
              } else if (effectiveRoleId === 'minion') {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Dân làng';
              } else if (effectiveRoleId === 'madman') {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Dân làng';
              } else if (
                effectiveRoleId === 'plaguebearer' &&
                nextState.pestilenceAwakened === true
              ) {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Thần Chết';
              } else if (
                effectiveRoleId === 'white_wolf' ||
                getApparentFaction(target, round) === 'WEREWOLF'
              ) {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Ma sói';
              } else {
                nextState.lunarState.sleepwalkerRevealedRoleName = 'Dân làng';
              }
            }
          }
          const def = ROLES_BY_ID[effectiveRoleId];
          let result: SeerResult | string = def?.seerResult ?? 'VILLAGER';
          if (isExact) {
            if (effectiveRoleId === 'shadow_wolf') {
              result = 'villager';
            } else if (effectiveRoleId === 'lycan') {
              result = 'werewolf';
            } else {
              result = effectiveRoleId;
            }
          } else {
            if (effectiveRoleId === 'lycan') result = 'WEREWOLF';
            if (effectiveRoleId === 'minion') result = 'VILLAGER';
            if (effectiveRoleId === 'shadow_wolf') result = 'VILLAGER';
            if (effectiveRoleId === 'plaguebearer' && nextState.pestilenceAwakened === true) {
              result = 'PESTILENCE';
            }
          }

          infoResults.seerResult = {
            targetId: rawSeerTargetId,
            result,
          };
          if (!aliveSeer && aliveApprentice) {
            infoResults.apprenticeSeerResult = {
              targetId: rawSeerTargetId,
              result,
            };
          }

          if (targetSnap) {
            const resultLabel = isExact
              ? (ROLES_BY_ID[String(result)]?.nameVi ?? String(result))
              : result === 'PESTILENCE'
                ? '☠️ Thần Chết (Phe Thứ 3)'
                : result === 'WEREWOLF'
                  ? 'Ma Sói'
                  : 'Dân làng';
            appendMatchEvent(nextState, {
              roundNumber: round,
              stage: 'NIGHT',
              actionType: 'INSPECT',
              visibility: 'SECRET_NIGHT',
              actor: snapshotPlayer(actingSeer),
              targets: [targetSnap],
              outcome: 'SUCCESS',
              metadata: {
                investigation: {
                  kind: isExact ? 'SEER_EXACT' : 'SEER_FACTION',
                  resultLabel,
                  rawValue: result,
                },
              },
            });
          }
        }
      }
    }
  }

  // 7b. Pháp sư sói (Sorcerer)
  const aliveSorcerer = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'sorcerer' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (aliveSorcerer && actions.sorcerer?.targetId) {
    const rawSorcTargetId = actions.sorcerer.targetId;
    const effectiveSorcTargetId = swap(rawSorcTargetId);
    const target = state.players.find((p) => p.id === effectiveSorcTargetId);
    if (target) {
      interactionPairs.push([aliveSorcerer.id, target.id]);
    }
    const targetSnap = getStartOfNightSnapshot(state, effectiveSorcTargetId);

    if (mistyMoon && target) {
      const neighbors = getAliveNeighbors(state.players, target.id);
      const group = neighbors ? neighbors.group : [target];
      const hasWerewolf = group.some((p) => isWerewolfForInvestigation(p, round));
      const visibleNeighbors = getAliveNeighbors(state.players, rawSorcTargetId);
      const visibleFallback = state.players.find((p) => p.id === rawSorcTargetId);
      const visibleGroup = visibleNeighbors
        ? visibleNeighbors.group
        : visibleFallback
          ? [visibleFallback]
          : group;
      const inspectedPlayerIds = visibleGroup.map((p) => p.id);

      infoResults.sorcererResult = {
        targetId: rawSorcTargetId,
        isSeer: false,
        hasWerewolf,
        inspectedPlayerIds,
        mistyMoon: true,
      };

      if (targetSnap) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'INSPECT',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(aliveSorcerer),
          targets: [targetSnap],
          outcome: 'SUCCESS',
          metadata: {
            investigation: {
              kind: 'GROUP_HAS_WOLF',
              resultLabel: hasWerewolf ? 'Có Ma Sói' : 'Không có Ma Sói',
              rawValue: hasWerewolf,
              inspectedPlayers: group.map((p) => snapshotPlayer(p)),
            },
          },
        });
      }
    } else {
      const effectiveRoleId =
        target && target.roleId === 'drunk' && state.roundNumber >= 3 && target.drunkRealRoleId
          ? target.drunkRealRoleId
          : target?.roleId;
      const isSeer = effectiveRoleId === 'seer';
      infoResults.sorcererResult = {
        targetId: rawSorcTargetId,
        isSeer,
      };

      if (targetSnap) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'INSPECT',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(aliveSorcerer),
          targets: [targetSnap],
          outcome: 'SUCCESS',
          metadata: {
            investigation: {
              kind: 'SORCERER',
              resultLabel: isSeer ? 'Đúng là Tiên tri' : 'Không phải Tiên tri',
              rawValue: isSeer,
            },
          },
        });
      }
    }
  }

  // 7c. Tiên tri hào quang (Aura Seer)
  if (actions.auraSeer?.targetId && !nextState.villagePowerStripped) {
    const aliveAuraSeer = nextState.players.find(
      (p) => p.isAlive && p.roleId === 'aura_seer' && !isAbilitySilencedByMiracle(nextState, p.id)
    );
    if (aliveAuraSeer) {
      const rawAuraTargetId = actions.auraSeer.targetId;
      const effectiveAuraTargetId = swap(rawAuraTargetId);
      const target = state.players.find((p) => p.id === effectiveAuraTargetId);
      if (target) {
        interactionPairs.push([aliveAuraSeer.id, target.id]);
        const result = getAuraSeerResult(target, state.roundNumber);
        infoResults.auraResult = {
          targetId: rawAuraTargetId,
          result,
        };
        const targetSnap = getStartOfNightSnapshot(state, target.id);
        if (targetSnap) {
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'INSPECT',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(aliveAuraSeer),
            targets: [targetSnap],
            outcome: 'SUCCESS',
            metadata: {
              investigation: {
                kind: 'AURA',
                resultLabel: result === 'SPECIAL' ? 'Đặc biệt' : 'Người thường',
                rawValue: result,
              },
            },
          });
        }
      }
    }
  }

  // 7d. Thám tử (P.I.)
  const alivePi = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'pi' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (alivePi && !nextState.villagePowerStripped && !nextState.piUsed && actions.pi) {
    if (actions.pi.isSkip || !actions.pi.targetId) {
      nextState.piUsed = false;
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'INSPECT',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(alivePi),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else {
      const rawPiTargetId = actions.pi.targetId;
      const rawTargetAlive = nextState.players.find((p) => p.id === rawPiTargetId && p.isAlive);
      const effectivePiTargetId = swap(rawPiTargetId);
      const target = nextState.players.find((p) => p.id === effectivePiTargetId && p.isAlive);
      if (rawTargetAlive && target) {
        nextState.piUsed = true;
        interactionPairs.push([alivePi.id, target.id]);
        const neighbors = getAliveNeighbors(nextState.players, target.id);
        const group = neighbors ? neighbors.group : [target];
        const visibleNeighbors = getAliveNeighbors(nextState.players, rawPiTargetId);
        const visibleGroup = visibleNeighbors ? visibleNeighbors.group : [rawTargetAlive];
        const hasWerewolf = group.some((p) => isWerewolfForInvestigation(p, round));
        infoResults.piResult = {
          targetId: rawPiTargetId,
          hasWerewolf,
          inspectedPlayerIds: visibleGroup.map((p) => p.id),
        };
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'INSPECT',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(alivePi),
          targets: [snapshotPlayer(target)],
          outcome: 'SUCCESS',
          metadata: {
            investigation: {
              kind: 'GROUP_HAS_WOLF',
              resultLabel: hasWerewolf ? 'Có Ma Sói' : 'Không có Ma Sói',
              rawValue: hasWerewolf,
              inspectedPlayers: group.map((p) => snapshotPlayer(p)),
              keptPower: false,
            },
          },
        });
      }
    }
  }

  // 7e. Con cáo (Fox)
  const aliveFox = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'fox' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (aliveFox && !nextState.villagePowerStripped && !nextState.foxLostPower && actions.fox) {
    if (actions.fox.isSkip) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'INSPECT',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(aliveFox),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else if (actions.fox.targetId) {
      const rawFoxTargetId = actions.fox.targetId;
      const rawTargetAlive = nextState.players.find((p) => p.id === rawFoxTargetId && p.isAlive);
      const effectiveFoxTargetId = swap(rawFoxTargetId);
      const target = nextState.players.find((p) => p.id === effectiveFoxTargetId && p.isAlive);
      if (rawTargetAlive && target) {
        interactionPairs.push([aliveFox.id, target.id]);
        const neighbors = getAliveNeighbors(nextState.players, target.id);
        const group = neighbors ? neighbors.group : [target];
        const visibleNeighbors = getAliveNeighbors(nextState.players, rawFoxTargetId);
        const visibleGroup = visibleNeighbors ? visibleNeighbors.group : [rawTargetAlive];
        const hasWerewolf = group.some((p) => isWerewolfForInvestigation(p, round));
        const hasShadowWolf = group.some((p) => {
          const effRole =
            p.roleId === 'drunk' && round >= 3 && p.drunkRealRoleId
              ? p.drunkRealRoleId
              : p.roleId;
          return p.isAlive && effRole === 'shadow_wolf';
        });
        const keptPower = hasWerewolf || mistyMoon || hasShadowWolf;
        if (!keptPower) {
          nextState.foxLostPower = true;
        }
        infoResults.foxResult = {
          targetId: rawFoxTargetId,
          hasWerewolf,
          inspectedPlayerIds: visibleGroup.map((p) => p.id),
          ...(keptPower ? { keptPower: true } : {}),
        };
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'INSPECT',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(aliveFox),
          targets: [snapshotPlayer(target)],
          outcome: keptPower ? 'SUCCESS' : 'LOST_POWER',
          metadata: {
            investigation: {
              kind: 'GROUP_HAS_WOLF',
              resultLabel: hasWerewolf ? 'Có Ma Sói' : 'Không có Ma Sói',
              rawValue: hasWerewolf,
              inspectedPlayers: group.map((p) => snapshotPlayer(p)),
              keptPower,
            },
          },
        });
      }
    }
  }

  // 7e2. Thầy đồng (Medium) — không bị Transporter tráo (chọn người đã chết)
  const aliveMedium = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'medium' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (aliveMedium && !nextState.villagePowerStripped && round >= 2 && actions.medium) {
    if (actions.medium.isSkip || !actions.medium.targetId) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'INSPECT',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(aliveMedium),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else {
      const deadTarget = nextState.players.find(
        (p) => p.id === actions.medium!.targetId && !p.isAlive
      );
      if (deadTarget) {
        const roleName = ROLES_BY_ID[deadTarget.roleId]?.nameVi ?? deadTarget.roleId;
        const factionName =
          deadTarget.faction === 'WEREWOLF'
            ? 'Phe Ma Sói'
            : deadTarget.faction === 'THIRD_PARTY'
              ? 'Phe Thứ Ba'
              : 'Phe Dân Làng';
        infoResults.mediumResult = {
          targetId: deadTarget.id,
          roleId: deadTarget.roleId,
          faction: deadTarget.faction,
        };
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'INSPECT',
          visibility: 'SECRET_NIGHT',
          actor: snapshotPlayer(aliveMedium),
          targets: [snapshotPlayer(deadTarget)],
          outcome: 'SUCCESS',
          metadata: {
            investigation: {
              kind: 'MEDIUM',
              resultLabel: `${roleName} (${factionName})`,
              rawValue: deadTarget.roleId,
            },
            inspectedRoleId: deadTarget.roleId,
            inspectedFaction: deadTarget.faction,
          },
        });
      }
    }
  }

  // 7f. Kẻ phá rối (Troublemaker)
  const aliveTroublemaker = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'troublemaker' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (
    actions.troublemaker?.activate &&
    !nextState.villagePowerStripped &&
    !nextState.troublemakerUsed &&
    aliveTroublemaker
  ) {
    nextState.troublemakerUsed = true;
    nextState.doubleVoteDay = true;
    nextState.historyLogs.push('Kẻ phá rối đã hành động: Hôm nay làng sẽ treo cổ 2 người!');
    appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'DOUBLE_VOTE_SABOTAGE',
      visibility: 'SECRET_NIGHT',
      actor: snapshotPlayer(aliveTroublemaker),
      targets: [],
      outcome: 'SUCCESS',
    });
  }

  // 7g. Người phù phép (Spellcaster)
  let chosenMuteTargetId: PlayerId | null = null;
  const aliveSpellcaster = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'spellcaster' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  let spellcasterAttempt: {
    actor: EventParticipantSnapshot;
    target: EventParticipantSnapshot;
    invalidReason?: string;
  } | null = null;

  if (aliveSpellcaster && !nextState.villagePowerStripped && actions.spellcaster) {
    if (actions.spellcaster.isSkip || !actions.spellcaster.targetId) {
      nextState.lastMutedPlayerId = null;
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'SILENCE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(aliveSpellcaster),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else {
      const rawMuteTargetId = actions.spellcaster.targetId;
      const rawMuteTarget = nextState.players.find((p) => p.id === rawMuteTargetId && p.isAlive);
      const effectiveMuteTargetId = swap(rawMuteTargetId);
      const target = nextState.players.find((p) => p.id === effectiveMuteTargetId);
      if (rawMuteTarget && target && target.isAlive) {
        if (rawMuteTargetId !== nextState.lastMutedPlayerId) {
          nextState.lastMutedPlayerId = rawMuteTargetId;
          interactionPairs.push([aliveSpellcaster.id, target.id]);
          if (target.id !== sustainedTargetId) {
            chosenMuteTargetId = target.id;
            spellcasterAttempt = {
              actor: snapshotPlayer(aliveSpellcaster),
              target: snapshotPlayer(target),
            };
          } else {
            spellcasterAttempt = {
              actor: snapshotPlayer(aliveSpellcaster),
              target: snapshotPlayer(target),
              invalidReason: 'mục tiêu miễn nhiễm debuff nhờ đan Trì Mệnh',
            };
          }
        } else {
          spellcasterAttempt = {
            actor: snapshotPlayer(aliveSpellcaster),
            target: snapshotPlayer(target),
            invalidReason: 'chọn trùng mục tiêu đêm trước',
          };
        }
      }
    }
  }

  // 7g2. Sói trù yểm (Voodoo Wolf)
  let chosenVoodooTargetId: PlayerId | null = null;
  const aliveVoodooWolf = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'voodoo_wolf' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  let voodooAttempt: {
    actor: EventParticipantSnapshot;
    target: EventParticipantSnapshot;
    invalidReason?: string;
  } | null = null;

  if (aliveVoodooWolf && actions.voodoo_wolf) {
    if (actions.voodoo_wolf.isSkip || !actions.voodoo_wolf.targetId) {
      nextState.lastVoodooTargetId = null;
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'VOODOO_SILENCE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(aliveVoodooWolf),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else if ((aliveVoodooWolf.voodooChargesLeft ?? 2) > 0) {
      const rawVoodooTargetId = actions.voodoo_wolf.targetId;
      const rawVoodooTarget = nextState.players.find((p) => p.id === rawVoodooTargetId && p.isAlive);
      const effectiveVoodooTargetId = swap(rawVoodooTargetId);
      const target = nextState.players.find((p) => p.id === effectiveVoodooTargetId);
      if (rawVoodooTarget && target && target.isAlive) {
        if (rawVoodooTargetId !== nextState.lastVoodooTargetId) {
          aliveVoodooWolf.voodooChargesLeft = Math.max(0, (aliveVoodooWolf.voodooChargesLeft ?? 2) - 1);
          nextState.lastVoodooTargetId = rawVoodooTargetId;
          interactionPairs.push([aliveVoodooWolf.id, target.id]);
          if (target.id !== sustainedTargetId) {
            chosenVoodooTargetId = target.id;
            voodooAttempt = {
              actor: snapshotPlayer(aliveVoodooWolf),
              target: snapshotPlayer(target),
            };
          } else {
            voodooAttempt = {
              actor: snapshotPlayer(aliveVoodooWolf),
              target: snapshotPlayer(target),
              invalidReason: 'mục tiêu miễn nhiễm debuff nhờ đan Trì Mệnh',
            };
          }
        } else {
          voodooAttempt = {
            actor: snapshotPlayer(aliveVoodooWolf),
            target: snapshotPlayer(target),
            invalidReason: 'chọn trùng mục tiêu đêm trước',
          };
        }
      }
    }
  }

  // 7h. Người thổi sáo (Pied Piper)
  const alivePiedPiper = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'pied_piper'
  );
  if (alivePiedPiper) {
    const requestedIds = Array.from(
      new Set((actions.piedPiper?.targetIds ?? []).map(swap))
    ).slice(0, 2);
    const newlyEnchanted: EventParticipantSnapshot[] = [];
    for (const tId of requestedIds) {
      const target = nextState.players.find(
        (p) => p.id === tId && p.isAlive && p.id !== alivePiedPiper.id
      );
      if (target && !target.isEnchanted) {
        if (target.id !== sustainedTargetId) {
          target.isEnchanted = true;
          newlyEnchanted.push(snapshotPlayer(target));
          events.push({
            type: 'AWAKENED',
            sourceRole: 'pied_piper',
            targetPlayerId: target.id,
            isPublic: false,
            details: 'Đã bị Người thổi sáo thôi miên',
          });
        }
        interactionPairs.push([alivePiedPiper.id, target.id]);
      }
    }
    if (newlyEnchanted.length > 0) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ENCHANT',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(alivePiedPiper),
        targets: newlyEnchanted,
        outcome: 'SUCCESS',
      });
    } else {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ENCHANT',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(alivePiedPiper),
        targets: [],
        outcome: requestedIds.length > 0 ? 'NO_EFFECT' : 'SKIPPED',
      });
    }
  }

  // 7i. Trưởng giáo phái (Cult Leader)
  const aliveCultLeader = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'cult_leader' && !isAbilitySilencedByMiracle(nextState, p.id)
  );
  if (aliveCultLeader && actions.cultLeader) {
    if (actions.cultLeader.isSkip || !actions.cultLeader.targetId) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'CONVERT_CULT',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(aliveCultLeader),
        targets: [],
        outcome: 'SKIPPED',
      });
    } else {
      const effectiveCultTargetId = swap(actions.cultLeader.targetId);
      const target = nextState.players.find(
        (p) =>
          p.id === effectiveCultTargetId &&
          p.isAlive &&
          p.id !== aliveCultLeader.id
      );
      if (target && !target.isCultMember) {
        interactionPairs.push([aliveCultLeader.id, target.id]);
        if (target.id !== sustainedTargetId) {
          target.isCultMember = true;
          events.push({
            type: 'AWAKENED',
            sourceRole: 'cult_leader',
            targetPlayerId: target.id,
            isPublic: false,
            details: 'Đã gia nhập giáo phái của Trưởng giáo phái',
          });
          appendMatchEvent(nextState, {
            roundNumber: round,
            stage: 'NIGHT',
            actionType: 'CONVERT_CULT',
            visibility: 'SECRET_NIGHT',
            actor: snapshotPlayer(aliveCultLeader),
            targets: [snapshotPlayer(target)],
            outcome: 'SUCCESS',
          });
        }
      }
    }
  }

  // 7j. Thằng điên (Madman) — cập nhật tài nguyên giả trên madmanState, KHÔNG tác động thật lên ván đấu
  if (actions.madmanFakeActions) {
    for (const [madmanId, entry] of Object.entries(actions.madmanFakeActions)) {
      const startMadman = state.players.find(
        (p) => p.isAlive && p.id === madmanId && p.roleId === 'madman' && p.madmanState
      );
      if (!startMadman || !startMadman.madmanState) continue;

      const madmanPlayer = nextState.players.find(
        (p) => p.id === madmanId && p.roleId === 'madman' && p.madmanState
      );
      const ms = madmanPlayer?.madmanState;
      const fakeRoleId = entry.fakeRoleId || startMadman.madmanState.fakeRoleId;
      const rawAction = entry.action ?? {};
      const isSkip = Boolean(rawAction.isSkip);
      const targetId = typeof rawAction.targetId === 'string' ? rawAction.targetId : null;
      const targetIds = Array.isArray(rawAction.targetIds) ? rawAction.targetIds : null;
      const target1 =
        typeof rawAction.target1 === 'string'
          ? rawAction.target1
          : typeof targetIds?.[0] === 'string'
            ? targetIds[0]
            : null;
      const target2 =
        typeof rawAction.target2 === 'string'
          ? rawAction.target2
          : typeof targetIds?.[1] === 'string'
            ? targetIds[1]
            : null;
      const poisonTargetId =
        typeof rawAction.poisonTargetId === 'string' ? rawAction.poisonTargetId : null;
      const healTargetId =
        typeof rawAction.healTargetId === 'string' ? rawAction.healTargetId : null;

      let fakeOutcome: 'NO_EFFECT' | 'SKIPPED' | 'LOST_POWER' = isSkip ? 'SKIPPED' : 'NO_EFFECT';
      let fakeActionType: MatchEvent['actionType'] = 'INSPECT';
      const targetSnapshots: EventParticipantSnapshot[] = [];

      const pushTarget = (id: PlayerId | null) => {
        if (!id) return;
        const found = nextState.players.find((pl) => pl.id === id);
        if (found) targetSnapshots.push(snapshotPlayer(found));
      };

      switch (fakeRoleId) {
        case 'bodyguard':
          fakeActionType = 'PROTECT';
          if (isSkip || !targetId) {
            if (ms) ms.lastProtectedPlayerId = null;
            fakeOutcome = 'SKIPPED';
          } else {
            if (ms) ms.lastProtectedPlayerId = targetId;
            pushTarget(targetId);
          }
          break;

        case 'spellcaster':
          fakeActionType = 'SILENCE';
          if (isSkip || !targetId) {
            if (ms) ms.lastMutedPlayerId = null;
            fakeOutcome = 'SKIPPED';
          } else {
            if (ms) ms.lastMutedPlayerId = targetId;
            pushTarget(targetId);
          }
          break;

        case 'witch': {
          const didHeal = Boolean(rawAction.heal);
          const didPoison = Boolean(poisonTargetId);
          if (didHeal) {
            if (ms) ms.witchHealUsed = true;
            pushTarget(healTargetId);
          }
          if (didPoison) {
            if (ms) ms.witchPoisonUsed = true;
            pushTarget(poisonTargetId);
          }
          fakeActionType = didPoison ? 'POISON' : 'HEAL';
          if (!didHeal && !didPoison) {
            fakeOutcome = 'SKIPPED';
          }
          break;
        }

        case 'troublemaker':
          fakeActionType = 'DOUBLE_VOTE_SABOTAGE';
          if (rawAction.activate) {
            if (ms) ms.troublemakerUsed = true;
          } else {
            fakeOutcome = 'SKIPPED';
          }
          break;

        case 'vigilante':
          fakeActionType = 'ATTACK';
          if (isSkip || !targetId) {
            fakeOutcome = 'SKIPPED';
          } else {
            if (ms) ms.vigilanteBulletsLeft = Math.max(0, (ms.vigilanteBulletsLeft ?? 2) - 1);
            pushTarget(targetId);
          }
          break;

        case 'transporter':
          fakeActionType = 'SWAP';
          if (isSkip || !target1 || !target2) {
            fakeOutcome = 'SKIPPED';
          } else {
            pushTarget(target1);
            pushTarget(target2);
          }
          break;

        case 'pi':
          fakeActionType = 'INSPECT';
          if (isSkip || !targetId || startMadman.madmanState.piUsed) {
            fakeOutcome = 'SKIPPED';
          } else {
            if (ms) ms.piUsed = true;
            pushTarget(targetId);
          }
          break;

        case 'fox':
          fakeActionType = 'INSPECT';
          if (isSkip || !targetId || startMadman.madmanState.foxLostPower) {
            fakeOutcome = 'SKIPPED';
          } else {
            pushTarget(targetId);
            if (entry.foxKeptPower === false) {
              if (ms) ms.foxLostPower = true;
              fakeOutcome = 'LOST_POWER';
            }
          }
          break;

        case 'seer':
        case 'aura_seer':
        case 'medium':
          fakeActionType = 'INSPECT';
          if (isSkip || !targetId) {
            fakeOutcome = 'SKIPPED';
          } else {
            pushTarget(targetId);
          }
          break;

        case 'night_rider': {
          fakeActionType = 'NIGHT_RIDER_PATROL';
          if (ms && (rawAction.steerDirection === 'LEFT' || rawAction.steerDirection === 'RIGHT')) {
            ms.nightRiderSteerDirection = rawAction.steerDirection;
          }
          const patrolId =
            typeof rawAction.patrolTargetId === 'string' && rawAction.patrolTargetId
              ? rawAction.patrolTargetId
              : null;
          if (!isSkip && patrolId) {
            if (ms) ms.nightRiderBoostUsed = true;
            pushTarget(patrolId);
          } else {
            fakeOutcome = 'SKIPPED';
          }
          break;
        }
      }

      if (ms) {
        if (entry.didInspect) {
          ms.inspectionCount = (ms.inspectionCount ?? 0) + 1;
        }
        if (entry.wasMisinfo) {
          ms.hasDeliveredMisinfo = true;
        }
        if (entry.reportedWolfTargetId) {
          const existing = ms.reportedWolfTargetIds ?? [];
          if (!existing.includes(entry.reportedWolfTargetId)) {
            ms.reportedWolfTargetIds = [...existing, entry.reportedWolfTargetId];
          }
        }
        if (entry.cacheKey && entry.cachedResult !== undefined) {
          ms.cachedInfoResults = {
            ...(ms.cachedInfoResults ?? {}),
            [entry.cacheKey]: entry.cachedResult,
          };
        }
      }

      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: fakeActionType,
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(madmanPlayer ?? startMadman),
        targets: targetSnapshots,
        outcome: fakeOutcome,
        metadata: {
          isMadmanFake: true,
          fakeRoleId,
          ...(entry.rolledResultSummary ? { rolledResultSummary: entry.rolledResultSummary } : {}),
        },
      });
    }
  }

  // Gom các vai có quyền chủ động trong đêm nhưng chọn không dùng thuốc/phép vào 1 dòng mờ cuối đêm
  const idleNotes: string[] = [];
  if (
    witchSnap &&
    !nextState.villagePowerStripped &&
    !actions.witch?.heal &&
    !actions.witch?.poisonTargetId &&
    (!nextState.witchHealUsed || !nextState.witchPoisonUsed)
  ) {
    idleNotes.push(`Phù thủy ${witchSnap.name} giữ nguyên thuốc`);
  }
  if (accursedWolfPlayer && !nextState.accursedWolfUsed && !cursedBlockedByBg) {
    idleNotes.push(`Sói nguyền ${accursedWolfPlayer.name} không nguyền`);
  }
  if (
    aliveTroublemaker &&
    !nextState.villagePowerStripped &&
    !nextState.troublemakerUsed &&
    !actions.troublemaker?.activate
  ) {
    idleNotes.push(`Kẻ phá rối ${aliveTroublemaker.name} chưa kích hoạt phép`);
  }
  if (
    alivePi &&
    !nextState.villagePowerStripped &&
    !nextState.piUsed &&
    !actions.pi
  ) {
    idleNotes.push(`Thám tử ${alivePi.name} chưa dùng lượt soi`);
  }

  // =========================================================================
  // 7z. LÂY LAN DỊCH BỆNH (1 bước <10 người, tối đa 2 bước >=10 người, tối đa 1 Sói/đêm, bỏ qua Madman & Medium)
  // =========================================================================
  const alivePbBeforeSpread = nextState.players.find(
    (p) => p.isAlive && p.roleId === 'plaguebearer'
  );
  if (!nextState.pestilenceAwakened && alivePbBeforeSpread) {
    if (witchPlayer) {
      for (const savedId of witchSavedIds) {
        interactionPairs.push([witchPlayer.id, savedId]);
      }
    }

    const sourceInfected = new Set<PlayerId>([...startInfectedIds, ...directInfectedIds]);
    const spreadInfectedIds = new Set<PlayerId>();
    const hop1NewIds = new Set<PlayerId>();
    const hop2NewIds = new Set<PlayerId>();
    let newlyInfectedWolfCount = 0;

    const trySpreadTo = (id: PlayerId, targetSet: Set<PlayerId>) => {
      if (id === sustainedTargetId) return;
      if (sourceInfected.has(id) || spreadInfectedIds.has(id)) return;
      const pl = nextState.players.find((p) => p.id === id && p.isAlive);
      if (!pl || pl.isInfected) return;
      const isWolf = isWolfSpeciesPlayer(pl, round);
      if (isWolf && newlyInfectedWolfCount >= 1) return;
      pl.isInfected = true;
      spreadInfectedIds.add(id);
      targetSet.add(id);
      if (isWolf) {
        newlyInfectedWolfCount += 1;
      }
    };

    // Bước 1 (mọi cỡ bàn)
    for (const [aId, bId] of interactionPairs) {
      const pA = nextState.players.find((p) => p.id === aId && p.isAlive);
      const pB = nextState.players.find((p) => p.id === bId && p.isAlive);
      if (!pA || !pB) continue;
      if (sourceInfected.has(aId)) trySpreadTo(bId, hop1NewIds);
      if (sourceInfected.has(bId)) trySpreadTo(aId, hop1NewIds);
    }

    // Bầy Sói: tối đa 1 Sói chưa nhiễm bị lây mỗi đêm (ưu tiên seatIndex nhỏ nhất)
    if (deduplicatedTargets.length > 0 && livingWakingWolves.length > 0) {
      const victimIsInfected = deduplicatedTargets.some((tid) => {
        const vp = nextState.players.find((p) => p.id === tid && p.isAlive);
        return Boolean(vp && (sourceInfected.has(tid) || vp.roleId === 'plaguebearer'));
      });
      if (victimIsInfected) {
        const uninfectedWolf = [...livingWakingWolves]
          .filter(
            (w) =>
              w.isAlive &&
              !w.isInfected &&
              !sourceInfected.has(w.id) &&
              !spreadInfectedIds.has(w.id)
          )
          .sort((a, b) => a.seatIndex - b.seatIndex)[0];
        if (uninfectedWolf) {
          trySpreadTo(uninfectedWolf.id, hop1NewIds);
        }
      }

      const anyWolfInfected = livingWakingWolves.some((w) => sourceInfected.has(w.id));
      if (anyWolfInfected) {
        for (const tid of deduplicatedTargets) {
          trySpreadTo(tid, hop1NewIds);
        }
      }
    }

    // Bước 2 (CHỈ khi bàn >= 10 người; cố định hop2Sources để không bao giờ tràn sang bước 3)
    if (nextState.players.length >= 10 && hop1NewIds.size > 0) {
      const hop2Sources = new Set<PlayerId>(hop1NewIds);
      for (const [aId, bId] of interactionPairs) {
        const pA = nextState.players.find((p) => p.id === aId && p.isAlive);
        const pB = nextState.players.find((p) => p.id === bId && p.isAlive);
        if (!pA || !pB) continue;
        if (hop2Sources.has(aId)) trySpreadTo(bId, hop2NewIds);
        if (hop2Sources.has(bId)) trySpreadTo(aId, hop2NewIds);
      }
    }

    nextState.plagueLastNightInfectedIds = Array.from(
      new Set<PlayerId>([...directInfectedIds, ...spreadInfectedIds])
    ).filter((id) => id !== alivePbBeforeSpread.id);

    if (spreadInfectedIds.size > 0) {
      const spreadTargets = nextState.players.filter((p) => spreadInfectedIds.has(p.id));
      for (const st of spreadTargets) {
        events.push({
          type: 'PLAGUE_INFECT',
          sourceRole: 'plaguebearer',
          targetPlayerId: st.id,
          isPublic: false,
          details: 'Bị lây nhiễm dịch bệnh qua tương tác ban đêm',
        });
      }
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'PLAGUE_INFECT',
        visibility: 'SECRET_NIGHT',
        actor: null,
        targets: spreadTargets.map((st) => snapshotPlayer(st)),
        outcome: 'SUCCESS',
      });
    }
  }

  // =========================================================================
  // 7z2. TẨY TRẦN & TRÌ MỆNH (Alchemist Cleanse & Sustain Fatal Deferral)
  // =========================================================================
  if (cleanseTargetInfo && alchemistPlayer) {
    const target = nextState.players.find(
      (p) => p.id === cleanseTargetInfo!.effectiveTargetId && p.isAlive
    );
    if (target) {
      let hadDebuff = false;
      if (target.isMuted || nextState.mutedPlayerId === target.id || chosenMuteTargetId === target.id) {
        hadDebuff = true;
        target.isMuted = false;
        if (nextState.mutedPlayerId === target.id) {
          nextState.mutedPlayerId = null;
        }
        if (chosenMuteTargetId === target.id) {
          chosenMuteTargetId = null;
        }
      }
      if (
        nextState.voodooSilencedPlayerId === target.id ||
        chosenVoodooTargetId === target.id
      ) {
        hadDebuff = true;
        if (nextState.voodooSilencedPlayerId === target.id) {
          nextState.voodooSilencedPlayerId = null;
        }
        if (chosenVoodooTargetId === target.id) {
          chosenVoodooTargetId = null;
          if (voodooAttempt) {
            voodooAttempt = {
              ...voodooAttempt,
              invalidReason: 'đã bị Tẩy Trần bởi Luyện đan sư',
            };
          }
        }
      }
      if (target.isDoused) {
        hadDebuff = true;
        target.isDoused = false;
      }
      if (
        target.isInfected &&
        target.roleId !== 'plaguebearer' &&
        !nextState.pestilenceAwakened
      ) {
        hadDebuff = true;
        target.isInfected = false;
      }
      if (target.isEnchanted) {
        hadDebuff = true;
        target.isEnchanted = false;
      }
      if (target.isCultMember) {
        hadDebuff = true;
        target.isCultMember = false;
      }
      if (target.infectedWithTetanus) {
        hadDebuff = true;
        target.infectedWithTetanus = false;
        target.tetanusInfectionRound = undefined;
      }
      if (target.toughGuyBittenNight !== null && target.toughGuyBittenNight !== undefined) {
        hadDebuff = true;
        target.toughGuyBittenNight = null;
      }
      if (target.delayedDeathDay !== null && target.delayedDeathDay !== undefined) {
        hadDebuff = true;
        target.delayedDeathDay = null;
        target.delayedDeathCause = null;
      }

      nextState.alchemistCleanseResult = {
        targetId: cleanseTargetInfo.rawTargetId,
        hadDebuff,
      };
      events.push({
        type: 'ALCHEMIST_CLEANSE',
        sourceRole: 'alchemist',
        targetPlayerId: target.id,
        isPublic: false,
        details: hadDebuff
          ? 'Tẩy Trần thành công (có hiệu ứng xấu)'
          : 'Tẩy Trần hoàn tất (không có hiệu ứng xấu)',
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'ALCHEMIST_CLEANSE',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(alchemistPlayer),
        targets: [snapshotPlayer(target)],
        outcome: 'SUCCESS',
        metadata: {
          note: hadDebuff ? 'có hiệu ứng xấu đã được gỡ bỏ' : 'không có hiệu ứng xấu',
        },
      });
    }
  }

  if (sustainedTargetId) {
    const hasUnblockableDeath = pendingDeaths.some(
      (d) =>
        d.playerId === sustainedTargetId &&
        (d.cause === 'ARSONIST_BURN' || d.cause === 'PESTILENCE_KILL')
    );
    const hasDeferrableDeath = pendingDeaths.some(
      (d) =>
        d.playerId === sustainedTargetId &&
        (d.cause === 'WOLF_PACK' ||
          d.cause === 'WITCH_POISON' ||
          d.cause === 'VIGILANTE_SHOT')
    );
    if (!hasUnblockableDeath && hasDeferrableDeath) {
      const target = nextState.players.find((p) => p.id === sustainedTargetId && p.isAlive);
      if (target) {
        for (let i = pendingDeaths.length - 1; i >= 0; i--) {
          const d = pendingDeaths[i];
          if (
            d.playerId === sustainedTargetId &&
            (d.cause === 'WOLF_PACK' ||
              d.cause === 'WITCH_POISON' ||
              d.cause === 'VIGILANTE_SHOT')
          ) {
            pendingDeaths.splice(i, 1);
          }
        }
        target.delayedDeathDay = round;
        target.delayedDeathCause = 'SUSTAINED_FATAL';
        events.push({
          type: 'SURVIVED',
          sourceRole: 'alchemist',
          targetPlayerId: target.id,
          isPublic: false,
          details: 'Đan Trì Mệnh trì hoãn tử vong đến trước giờ bỏ phiếu',
        });
      }
    }
  }

  // =========================================================================
  // 7z3. KỴ SĨ ĐÊM BẺ LÁI KÉO THEO (chỉ chạy sau Alchemist Sustain để tránh kích hoạt nếu đã được cứu/trì hoãn)
  // =========================================================================
  for (const trigger of nightRiderSteerKillTriggers) {
    const nrDying = pendingDeaths.some(
      (d) => d.playerId === trigger.nightRiderId && d.cause === 'WOLF_PACK'
    );
    if (!nrDying) continue;
    const nrPlayer = nextState.players.find((p) => p.id === trigger.nightRiderId);
    if (!nrPlayer) continue;
    const neighbors = getAliveNeighbors(state.players, trigger.nightRiderId);
    if (!neighbors) continue;
    const neighborTarget = trigger.direction === 'LEFT' ? neighbors.left : neighbors.right;
    if (!neighborTarget || neighborTarget.id === trigger.nightRiderId) continue;
    const targetState = nextState.players.find((p) => p.id === neighborTarget.id && p.isAlive);
    if (!targetState) continue;

    if (protectedPlayerId === targetState.id) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'NIGHT_RIDER_STEER_KILL',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(nrPlayer),
        targets: [snapshotPlayer(targetState)],
        outcome: 'BLOCKED_BY_BODYGUARD',
        parentEventId: trigger.parentEventId,
        involvedPlayerIds: bodyguardSnap ? [bodyguardSnap.playerId] : [],
        metadata: bodyguardSnap
          ? { protector: bodyguardSnap, note: trigger.direction }
          : { note: trigger.direction },
      });
      continue;
    }

    if (isPestilencePlayer(targetState)) {
      events.push({
        type: 'SURVIVED',
        sourceRole: 'night_rider',
        targetPlayerId: targetState.id,
        isPublic: false,
        details: 'Thần Chết miễn nhiễm đòn bẻ lái của Kỵ Sĩ Đêm',
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'NIGHT_RIDER_STEER_KILL',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(nrPlayer),
        targets: [snapshotPlayer(targetState)],
        outcome: 'IMMUNE',
        parentEventId: trigger.parentEventId,
        metadata: { note: trigger.direction },
      });
      continue;
    }

    if (sustainedTargetId === targetState.id) {
      events.push({
        type: 'SURVIVED',
        sourceRole: 'alchemist',
        targetPlayerId: targetState.id,
        isPublic: false,
        details: 'Đan Trì Mệnh chặn đòn bẻ lái của Kỵ Sĩ Đêm',
      });
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'NIGHT_RIDER_STEER_KILL',
        visibility: 'SECRET_NIGHT',
        actor: snapshotPlayer(nrPlayer),
        targets: [snapshotPlayer(targetState)],
        outcome: 'NO_EFFECT',
        parentEventId: trigger.parentEventId,
        metadata: { note: 'bị chặn bởi đan Trì Mệnh của Luyện đan sư' },
      });
      continue;
    }

    if (pendingDeaths.some((d) => d.playerId === targetState.id)) {
      continue;
    }

    events.push({
      type: 'NIGHT_RIDER_STEER_KILL',
      sourceRole: 'night_rider',
      targetPlayerId: targetState.id,
      isPublic: false,
      details: `Bị Kỵ Sĩ Đêm bẻ lái (${trigger.direction}) lao trúng`,
    });
    const steerEvt = appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'NIGHT_RIDER_STEER_KILL',
      visibility: 'SECRET_NIGHT',
      actor: snapshotPlayer(nrPlayer),
      targets: [snapshotPlayer(targetState)],
      outcome: 'SUCCESS',
      parentEventId: trigger.parentEventId,
      metadata: { note: trigger.direction },
    });
    pendingDeaths.push({
      playerId: targetState.id,
      cause: 'NIGHT_RIDER_CRUSH',
      parentEventId: steerEvt.id,
    });
  }

  // =========================================================================
  // 8. CHỐT SÁT THƯƠNG ĐÊM & CHUỖI TỬ VONG
  // =========================================================================
  const newDeaths = processDeathCascade(nextState, pendingDeaths);

  // Xóa hẹn giờ chết trễ nếu nạn nhân đã tử vong trong đêm (viên đan vẫn tính đã dùng)
  for (const p of nextState.players) {
    if (!p.isAlive && (p.delayedDeathDay !== null && p.delayedDeathDay !== undefined)) {
      p.delayedDeathDay = null;
      p.delayedDeathCause = null;
    }
  }
  void poisonedByAlchemistTargetId;

  // 8b. KIỂM TRA THỨC TỈNH THẦN CHẾT (Pestilence) sau khi đã xử lý xong tử vong đêm
  if (!nextState.pestilenceAwakened) {
    const alivePb = nextState.players.find((p) => p.isAlive && p.roleId === 'plaguebearer');
    if (alivePb) {
      const otherAlive = nextState.players.filter((p) => p.isAlive && p.id !== alivePb.id);
      if (otherAlive.length > 0 && otherAlive.every((p) => p.isInfected === true)) {
        nextState.pestilenceAwakened = true;
        nextState.plagueLastNightInfectedIds = [];
        const awakenMsg = 'Dịch bệnh đã bùng phát! Thần Chết đã giáng thế!';
        nextState.historyLogs.push(awakenMsg);
        events.push({
          type: 'PESTILENCE_AWAKEN',
          sourceRole: 'plaguebearer',
          targetPlayerId: alivePb.id,
          isPublic: false,
          details: awakenMsg,
        });
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'DAY_ANNOUNCEMENT',
          actionType: 'PESTILENCE_AWAKEN',
          visibility: 'PUBLIC',
          actor: null,
          targets: [],
          outcome: 'SUCCESS',
          metadata: { note: awakenMsg },
        });
      }
    } else {
      nextState.plagueLastNightInfectedIds = [];
    }
  }

  // Xử lý câm lặng của Spellcaster sau death cascade
  if (chosenMuteTargetId) {
    const targetPlayer = nextState.players.find((p) => p.id === chosenMuteTargetId);
    if (targetPlayer && targetPlayer.isAlive) {
      nextState.mutedPlayerId = chosenMuteTargetId;
      targetPlayer.isMuted = true;
      if (spellcasterAttempt) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'SILENCE',
          visibility: 'SECRET_NIGHT',
          actor: spellcasterAttempt.actor,
          targets: [spellcasterAttempt.target],
          outcome: 'SUCCESS',
        });
      }
    } else {
      nextState.mutedPlayerId = null;
      if (spellcasterAttempt) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'SILENCE',
          visibility: 'SECRET_NIGHT',
          actor: spellcasterAttempt.actor,
          targets: [spellcasterAttempt.target],
          outcome: 'NO_EFFECT',
          metadata: { note: 'nạn nhân tử vong trước bình minh' },
        });
      }
    }
  } else {
    nextState.mutedPlayerId = null;
    if (spellcasterAttempt?.invalidReason) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'SILENCE',
        visibility: 'SECRET_NIGHT',
        actor: spellcasterAttempt.actor,
        targets: [spellcasterAttempt.target],
        outcome: 'NO_EFFECT',
        metadata: { note: spellcasterAttempt.invalidReason },
      });
    }
  }

  // Xử lý trù yểm của Voodoo Wolf sau death cascade
  if (chosenVoodooTargetId) {
    const targetPlayer = nextState.players.find((p) => p.id === chosenVoodooTargetId);
    if (targetPlayer && targetPlayer.isAlive) {
      nextState.voodooSilencedPlayerId = chosenVoodooTargetId;
      targetPlayer.isMuted = true;
      if (voodooAttempt) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'VOODOO_SILENCE',
          visibility: 'SECRET_NIGHT',
          actor: voodooAttempt.actor,
          targets: [voodooAttempt.target],
          outcome: 'SUCCESS',
        });
      }
      nextState.historyLogs.push(
        `[${targetPlayer.name}] đã bị Sói trù yểm cấm nói và tước quyền bỏ phiếu trong hôm nay!`
      );
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'DAY_ANNOUNCEMENT',
        actionType: 'VOODOO_SILENCE',
        visibility: 'PUBLIC',
        actor: null,
        targets: [snapshotPlayer(targetPlayer)],
        outcome: 'SUCCESS',
      });
    } else {
      nextState.voodooSilencedPlayerId = null;
      if (voodooAttempt) {
        appendMatchEvent(nextState, {
          roundNumber: round,
          stage: 'NIGHT',
          actionType: 'VOODOO_SILENCE',
          visibility: 'SECRET_NIGHT',
          actor: voodooAttempt.actor,
          targets: [voodooAttempt.target],
          outcome: 'NO_EFFECT',
          metadata: { note: 'nạn nhân tử vong trước bình minh' },
        });
      }
    }
  } else {
    nextState.voodooSilencedPlayerId = null;
    if (voodooAttempt?.invalidReason) {
      appendMatchEvent(nextState, {
        roundNumber: round,
        stage: 'NIGHT',
        actionType: 'VOODOO_SILENCE',
        visibility: 'SECRET_NIGHT',
        actor: voodooAttempt.actor,
        targets: [voodooAttempt.target],
        outcome: 'NO_EFFECT',
        metadata: { note: voodooAttempt.invalidReason },
      });
    }
  }

  const mutedSet = new Set<PlayerId>();
  if (nextState.mutedPlayerId) {
    mutedSet.add(nextState.mutedPlayerId);
  }
  if (nextState.voodooSilencedPlayerId) {
    mutedSet.add(nextState.voodooSilencedPlayerId);
  }
  nextState.mutedPlayerIds = Array.from(mutedSet);

  for (const p of nextState.players) {
    p.isMuted = mutedSet.has(p.id);
  }

  if (idleNotes.length > 0) {
    appendMatchEvent(nextState, {
      roundNumber: round,
      stage: 'NIGHT',
      actionType: 'NIGHT_IDLE_SUMMARY',
      visibility: 'SECRET_NIGHT',
      actor: null,
      targets: [],
      outcome: 'SKIPPED',
      metadata: { idleNotes },
    });
  }

  const bloodMoonReveal = Boolean(nextState.lunarState?.bloodMoonRevealTonight);
  if (bloodMoonReveal && nextState.lunarState && newDeaths.length > 0) {
    nextState.lunarState.bloodMoonRevealedPlayerIds = [
      ...nextState.lunarState.bloodMoonRevealedPlayerIds,
      ...newDeaths.map((d) => d.playerId),
    ];
  }

  for (const death of newDeaths) {
    const showRole = nextState.settings.revealOnDeath || bloodMoonReveal;
    events.push({
      type: 'DEATH',
      targetPlayerId: death.playerId,
      sourceRole: death.cause,
      isPublic: showRole,
      details: showRole ? `Nạn nhân mang vai trò [${death.roleId}]` : undefined,
    });
  }

  nextState.resolvedEvents = [...(nextState.resolvedEvents ?? []), ...events];

  // Tổng kết bình minh (DAWN_SUMMARY) luôn ghi nhận ở cuối đêm (kể cả khi kết thúc game ngay cuối đêm)
  const dawnDeaths = newDeaths
    .map((d) => {
      const p = nextState.players.find((pl) => pl.id === d.playerId);
      if (!p) return null;
      return {
        victim: snapshotPlayer(p),
        cause: d.cause,
        ...(bloodMoonReveal ? { forceReveal: true } : {}),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  appendMatchEvent(nextState, {
    roundNumber: round,
    stage: 'DAY_ANNOUNCEMENT',
    actionType: 'DAWN_SUMMARY',
    visibility: 'PUBLIC',
    actor: null,
    targets: dawnDeaths.map((d) => d.victim),
    outcome: 'SUCCESS',
    metadata: { dawnDeaths },
  });

  if (nextState.lunarState) {
    let activatedSkillCount = 0;
    if (protectedPlayerId !== null) activatedSkillCount++;
    if (nightRiderPatrolTargetId !== null) activatedSkillCount++;
    if (!state.witchHealUsed && nextState.witchHealUsed) activatedSkillCount++;
    if (!state.witchPoisonUsed && nextState.witchPoisonUsed) activatedSkillCount++;
    if (infoResults.seerResult) activatedSkillCount++;
    if (infoResults.sorcererResult) activatedSkillCount++;
    if (infoResults.auraResult) activatedSkillCount++;
    if (infoResults.piResult) activatedSkillCount++;
    if (infoResults.foxResult) activatedSkillCount++;
    if (infoResults.mediumResult) activatedSkillCount++;
    if (activeTransporter) activatedSkillCount++;
    if (arsonistActivatedTonight) activatedSkillCount++;
    if (plaguebearerActivatedTonight) activatedSkillCount++;
    if (alchemistActivatedTonight) activatedSkillCount++;
    if (vigilanteShotTonight) activatedSkillCount++;
    if (!state.accursedWolfUsed && nextState.accursedWolfUsed) activatedSkillCount++;
    if (bigBadWolfPlayer && bbTargetId && !deduplicatedTargets.includes(bbTargetId)) {
      activatedSkillCount++;
    }
    if (round % 2 === 0 && whiteWolfPlayer && whiteWolfVictim) {
      activatedSkillCount++;
    }
    if (chosenMuteTargetId !== null) activatedSkillCount++;
    if (chosenVoodooTargetId !== null) activatedSkillCount++;
    if (!state.troublemakerUsed && nextState.troublemakerUsed) activatedSkillCount++;
    if (alivePiedPiper && (actions.piedPiper?.targetIds?.length ?? 0) > 0) {
      activatedSkillCount++;
    }
    if (
      actions.cultLeader?.targetId &&
      !actions.cultLeader?.isSkip &&
      aliveCultLeader &&
      events.some((e) => e.type === 'AWAKENED' && e.sourceRole === 'cult_leader')
    ) {
      activatedSkillCount++;
    }

    nextState.lunarState.lastNightActivatedSkillCount = activatedSkillCount;
    nextState.lunarState.bloodMoonRevealTonight = false;
    nextState.lunarState.silverShieldActiveTonight = false;
    nextState.lunarState.mistyMoonActiveTonight = false;
    nextState.lunarState.mirrorMoonActiveTonight = false;
    nextState.lunarState.miracleActiveTonight = false;
  }

  return {
    nextState,
    output: {
      newDeaths,
      infoResults,
      events,
    },
  };
}
