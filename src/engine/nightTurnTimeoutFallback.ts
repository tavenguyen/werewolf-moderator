import { getLivingBitingWolves, getRawWolfTargets } from './nightResolution';
import { isWolfSpeciesPlayer } from './roles';
import type { NightTurnPlanItem } from './turnPlan';
import type {
  GameState,
  NightActions,
  PlayerId,
  RoomSettings,
} from './types';

export interface NightTurnTimeoutFallbackContext {
  gameState: GameState;
  settings: RoomSettings;
  accumulator: NightActions;
  turn: NightTurnPlanItem | undefined;
  mode: 'MULTI_DEVICE' | 'SINGLE_DEVICE';
  randomSeed: number;
  wolfPackDraftTargets?: Record<PlayerId, PlayerId | null>;
}

function nextSeededIndex(seed: number, length: number): { index: number; nextSeed: number } {
  const nextSeed = (Math.imul(seed >>> 0, 1664525) + 1013904223) >>> 0;
  return {
    index: length > 0 ? nextSeed % length : 0,
    nextSeed,
  };
}

function pickDeterministicMany(
  candidates: readonly PlayerId[],
  count: number,
  seed: number
): PlayerId[] {
  const pool = [...candidates];
  const picked: PlayerId[] = [];
  let currentSeed = (seed >>> 0) || 42;
  const targetCount = Math.min(count, pool.length);

  for (let i = 0; i < targetCount; i++) {
    const step = nextSeededIndex(currentSeed, pool.length);
    currentSeed = step.nextSeed;
    const [chosen] = pool.splice(step.index, 1);
    if (chosen) {
      picked.push(chosen);
    }
  }
  return picked;
}

function resolveWolfPackTimeoutFallback(ctx: NightTurnTimeoutFallbackContext): boolean {
  const { gameState, settings, accumulator, turn, mode, randomSeed, wolfPackDraftTargets } = ctx;
  if (!turn) return false;

  // Đêm 1 bình yên thì Bầy Sói không gây sát thương dù có chọn hay không
  if (settings.firstNightNoKill && gameState.roundNumber === 1) {
    if (settings.allowWolfSkip && !accumulator.wolfPack) {
      accumulator.wolfPack =
        mode === 'SINGLE_DEVICE' ? { isSkip: true, targets: [] } : { isSkip: true };
      return true;
    }
    return false;
  }

  const validCandidates = gameState.players
    .filter(
      (p) =>
        p.isAlive &&
        (settings.allowWolfFriendlyFire ||
          (p.faction !== 'WEREWOLF' && p.roleId !== 'white_wolf'))
    )
    .map((p) => p.id);

  if (validCandidates.length === 0) {
    return false;
  }

  const isDoubleKill = Boolean(
    gameState.wolfCubDoubleKillNextNight || gameState.lunarState?.wolfDoubleKillTonight
  );
  const targetCount = isDoubleKill ? 2 : 1;
  const requiredTargets = Math.min(targetCount, validCandidates.length);
  const validSet = new Set(validCandidates);

  if (mode === 'SINGLE_DEVICE') {
    let resolved = (
      accumulator.wolfPack?.isSkip ? [] : (accumulator.wolfPack?.targets ?? [])
    ).filter((id) => validSet.has(id));
    resolved = Array.from(new Set(resolved)).slice(0, requiredTargets);

    if (resolved.length === 0 && wolfPackDraftTargets) {
      for (const wolfId of turn.activePlayerIds) {
        const draftId = wolfPackDraftTargets[wolfId];
        if (draftId && validSet.has(draftId) && !resolved.includes(draftId)) {
          resolved.push(draftId);
          if (resolved.length >= requiredTargets) break;
        }
      }
    }

    if (settings.allowWolfSkip) {
      if (resolved.length > 0) {
        accumulator.wolfPack = { isSkip: false, targets: resolved };
        return true;
      }
      if (!accumulator.wolfPack) {
        accumulator.wolfPack = { isSkip: true, targets: [] };
        return true;
      }
      return false;
    }

    if (resolved.length < requiredTargets) {
      const remaining = validCandidates.filter((id) => !resolved.includes(id));
      const picked = pickDeterministicMany(
        remaining,
        requiredTargets - resolved.length,
        randomSeed + gameState.roundNumber * 97 + 30
      );
      const finalTargets = [...resolved, ...picked].slice(0, requiredTargets);
      accumulator.wolfPack = { isSkip: false, targets: finalTargets };
      gameState.historyLogs.push(
        'Hết giờ lượt Bầy Sói: hệ thống tự chọn ngẫu nhiên mục tiêu theo quy tắc bắt buộc cắn.'
      );
      return true;
    }

    return false;
  }

  // MULTI_DEVICE: Ưu tiên phiếu đã chốt -> bản nháp wolfPackDraftTargets -> random deterministic
  if (!accumulator.wolfPack) {
    accumulator.wolfPack = { individualVotes: {} };
  }
  const wolfAcc = accumulator.wolfPack;
  if (!wolfAcc.individualVotes) {
    wolfAcc.individualVotes = {};
  }

  // 1. Tính phiếu đã chốt trước khi xét bản nháp
  const confirmedResolved = getRawWolfTargets(
    gameState,
    { wolfPack: wolfAcc },
    randomSeed
  ).filter((id) => validSet.has(id));

  // 2. Khi promote draft hoặc random fallback: loại trừ phe/loài Sói miễn là vẫn còn ứng viên không phải Sói sống sót
  const nonWolfCandidates = gameState.players
    .filter(
      (p) =>
        p.isAlive &&
        p.faction !== 'WEREWOLF' &&
        !isWolfSpeciesPlayer(p, gameState.roundNumber)
    )
    .map((p) => p.id);
  const fallbackCandidatePool =
    nonWolfCandidates.length > 0 ? nonWolfCandidates : validCandidates;
  const fallbackSet = new Set(fallbackCandidatePool);

  let appliedDraft = false;
  if (confirmedResolved.length < requiredTargets && wolfPackDraftTargets) {
    for (const wolfId of turn.activePlayerIds) {
      const wolfPlayer = gameState.players.find((p) => p.id === wolfId && p.isAlive);
      if (!wolfPlayer) continue;

      const hasMultiVote = Boolean(wolfAcc.multiVotes && wolfAcc.multiVotes[wolfId]?.length);
      const hasSingleVote = Boolean(wolfAcc.individualVotes[wolfId]);
      if (hasMultiVote || hasSingleVote) continue;

      const draftId = wolfPackDraftTargets[wolfId];
      if (draftId && fallbackSet.has(draftId)) {
        wolfAcc.individualVotes[wolfId] = draftId;
        appliedDraft = true;
      }
    }
  }

  const currentResolved = appliedDraft
    ? getRawWolfTargets(gameState, { wolfPack: wolfAcc }, randomSeed).filter((id) =>
        validSet.has(id)
      )
    : confirmedResolved;

  if (settings.allowWolfSkip) {
    if (currentResolved.length > 0) {
      wolfAcc.isSkip = false;
      return appliedDraft;
    }
    return false;
  }

  if (currentResolved.length < requiredTargets) {
    const remainingPool = fallbackCandidatePool.filter((id) => !currentResolved.includes(id));
    const remaining =
      remainingPool.length > 0
        ? remainingPool
        : validCandidates.filter((id) => !currentResolved.includes(id));
    const picked = pickDeterministicMany(
      remaining,
      requiredTargets - currentResolved.length,
      randomSeed + gameState.roundNumber * 97 + 30
    );
    const finalTargets = [...currentResolved, ...picked].slice(0, requiredTargets);
    const fallbackWolfId =
      turn.activePlayerIds.find((id) => gameState.players.some((p) => p.id === id && p.isAlive)) ??
      getLivingBitingWolves(gameState)[0]?.id;

    if (!fallbackWolfId) {
      return appliedDraft;
    }

    wolfAcc.isSkip = false;
    if (isDoubleKill) {
      if (!wolfAcc.multiVotes) {
        wolfAcc.multiVotes = {};
      }
      wolfAcc.multiVotes[fallbackWolfId] = finalTargets;
    } else {
      wolfAcc.individualVotes[fallbackWolfId] = finalTargets[0];
    }

    gameState.historyLogs.push(
      'Hết giờ lượt Bầy Sói: hệ thống tự chọn ngẫu nhiên mục tiêu theo quy tắc bắt buộc cắn.'
    );
    return true;
  }

  return appliedDraft;
}

/**
 * Áp dụng hành động fallback khi lượt đêm kết thúc do hết giờ / mất kết nối / Host bỏ qua:
 * - Vai tùy chọn (gồm Kẻ phóng hỏa): giữ tự bỏ qua (không chọn ngẫu nhiên gây hại).
 * - Bầy Sói khi tắt allowWolfSkip: ưu tiên phiếu đã chốt -> bản nháp -> random deterministic.
 * - 5 vai Setup Đêm 1 bắt buộc (Cupid, Wild Child, Dire Wolf, Hoodlum, Doppelganger):
 *   tự chọn ngẫu nhiên deterministic nếu chưa chọn để chống lách luật Đêm 1.
 */
export function applyNightTurnTimeoutFallback(ctx: NightTurnTimeoutFallbackContext): boolean {
  const { gameState, settings, accumulator, turn, randomSeed } = ctx;
  if (!turn || !turn.canAct || turn.activePlayerIds.length === 0) {
    return false;
  }

  const actorId = turn.activePlayerIds[0];
  const alivePlayers = gameState.players.filter((p) => p.isAlive);
  const seedBase = (randomSeed >>> 0) + gameState.roundNumber * 131 + turn.priority * 17;

  switch (turn.turnKey) {
    case 'arsonist':
    case 'night_arsonist':
      if (!accumulator.arsonist) {
        accumulator.arsonist = { isSkip: true };
        return true;
      }
      return false;

    case 'wolf_pack':
    case 'werewolf':
    case 'night_wolf_pack':
      return resolveWolfPackTimeoutFallback(ctx);

    case 'cupid': {
      if (gameState.roundNumber !== 1 || accumulator.cupid || gameState.villagePowerStripped) {
        return false;
      }
      const candidates = alivePlayers
        .filter((p) => settings.allowCupidSelfMatch !== false || p.id !== actorId)
        .map((p) => p.id);
      if (candidates.length < 2) return false;
      const [target1, target2] = pickDeterministicMany(candidates, 2, seedBase);
      if (!target1 || !target2) return false;
      accumulator.cupid = { target1, target2 };
      gameState.historyLogs.push('Hết giờ lượt Cupid: hệ thống tự ghép đôi ngẫu nhiên.');
      return true;
    }

    case 'wild_child':
    case 'night_wild_child': {
      if (gameState.roundNumber !== 1 || accumulator.wildChild || gameState.villagePowerStripped) {
        return false;
      }
      const candidates = alivePlayers.filter((p) => p.id !== actorId).map((p) => p.id);
      if (candidates.length < 1) return false;
      const [targetId] = pickDeterministicMany(candidates, 1, seedBase);
      if (!targetId) return false;
      accumulator.wildChild = { targetId };
      gameState.historyLogs.push('Hết giờ lượt Đứa con hoang: hệ thống tự chọn thần tượng ngẫu nhiên.');
      return true;
    }

    case 'dire_wolf':
    case 'night_dire_wolf': {
      if (gameState.roundNumber !== 1 || accumulator.direWolf) {
        return false;
      }
      const candidates = alivePlayers.filter((p) => p.id !== actorId).map((p) => p.id);
      if (candidates.length < 1) return false;
      const [targetId] = pickDeterministicMany(candidates, 1, seedBase);
      if (!targetId) return false;
      accumulator.direWolf = { targetId };
      gameState.historyLogs.push('Hết giờ lượt Sói tuyết: hệ thống tự chọn bạn đồng hành ngẫu nhiên.');
      return true;
    }

    case 'hoodlum':
    case 'night_hoodlum': {
      if (gameState.roundNumber !== 1 || accumulator.hoodlum) {
        return false;
      }
      const candidates = alivePlayers.filter((p) => p.id !== actorId).map((p) => p.id);
      if (candidates.length < 2) return false;
      const [target1, target2] = pickDeterministicMany(candidates, 2, seedBase);
      if (!target1 || !target2) return false;
      accumulator.hoodlum = { target1, target2 };
      gameState.historyLogs.push('Hết giờ lượt Du côn: hệ thống tự chọn 2 mục tiêu ngẫu nhiên.');
      return true;
    }

    case 'doppelganger':
    case 'night_doppelganger': {
      if (gameState.roundNumber !== 1 || accumulator.doppelganger) {
        return false;
      }
      const candidates = alivePlayers.filter((p) => p.id !== actorId).map((p) => p.id);
      if (candidates.length < 1) return false;
      const [targetId] = pickDeterministicMany(candidates, 1, seedBase);
      if (!targetId) return false;
      accumulator.doppelganger = { targetId };
      gameState.historyLogs.push('Hết giờ lượt Nhân bản: hệ thống tự chọn bản sao ngẫu nhiên.');
      return true;
    }

    default:
      return false;
  }
}
