import { getAuraSeerResult, isWerewolfForInvestigation } from './nightResolution';
import { ROLES_BY_ID } from './roles';
import { getAliveNeighbors } from './seating';
import type { GameState, NightActions, PlayerId, RoomSettings } from './types';

export interface NightActionPayloadInput {
  targetId?: PlayerId | null;
  targetIds?: PlayerId[];
  target1?: PlayerId;
  target2?: PlayerId;
  heal?: boolean;
  healTargetId?: PlayerId | null;
  poisonTargetId?: PlayerId | null;
  curseTargetId?: PlayerId | null;
  isSkip?: boolean;
  activate?: boolean;
}

export interface NightInvestigationResults {
  seerInvestigationResult?: {
    targetId: PlayerId;
    result: string;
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
}

export interface ApplyNightActionContext {
  gameState: GameState;
  settings: RoomSettings;
  accumulator: NightActions;
  playerId: PlayerId;
  turnKey: string;
  action: NightActionPayloadInput;
  mode: 'MULTI_DEVICE' | 'SINGLE_DEVICE';
  rawWolfPackVictim?: PlayerId | null;
  wolfPackVictimCandidates?: PlayerId[];
}

export class NightActionValidationError extends Error {
  public readonly code = 'INVALID_TARGET' as const;

  constructor(message: string) {
    super(message);
    this.name = 'NightActionValidationError';
  }
}

function inspectClusterForMistyMoon(
  gameState: GameState,
  targetId: PlayerId
): { hasWerewolf: boolean; inspectedPlayerIds: PlayerId[] } {
  const neighbors = getAliveNeighbors(gameState.players, targetId);
  const target = gameState.players.find((p) => p.id === targetId && p.isAlive);
  const group = neighbors ? neighbors.group : target ? [target] : [];
  const inspectedPlayerIds = group.map((p) => p.id);
  const hasWerewolf = group.some((p) => isWerewolfForInvestigation(p, gameState.roundNumber));
  return { hasWerewolf, inspectedPlayerIds };
}

function assertAliveTarget(
  gameState: GameState,
  targetId: PlayerId,
  message: string,
  excludePlayerId?: PlayerId
) {
  const target = gameState.players.find((p) => p.id === targetId);
  if (!target || !target.isAlive || (excludePlayerId && target.id === excludePlayerId)) {
    throw new NightActionValidationError(message);
  }
  return target;
}

/**
 * Validate và áp dụng hành động đêm dùng chung cho cả SocketGateway (MULTI_DEVICE)
 * và LocalEngineAdapter (SINGLE_DEVICE), đảm bảo không lệch luật giữa 2 chế độ.
 */
export function applyAndValidateNightAction(
  ctx: ApplyNightActionContext
): NightInvestigationResults {
  const { gameState, settings, accumulator: acc, playerId, turnKey, action, mode } = ctx;
  const results: NightInvestigationResults = {};

  switch (turnKey) {
    case 'cupid':
      if (action.target1 && action.target2) {
        if (action.target1 === action.target2) {
          throw new NightActionValidationError('Cupid phải chọn hai người khác nhau.');
        }
        assertAliveTarget(gameState, action.target1, 'Mục tiêu ghép đôi không hợp lệ.');
        assertAliveTarget(gameState, action.target2, 'Mục tiêu ghép đôi không hợp lệ.');
        acc.cupid = { target1: action.target1, target2: action.target2 };
      }
      break;

    case 'bodyguard':
      if (action.targetId) {
        const target = assertAliveTarget(gameState, action.targetId, 'Mục tiêu Bảo Vệ không hợp lệ.');
        if (
          !gameState.lunarState?.silverShieldActiveTonight &&
          target.id === gameState.lastProtectedPlayerId
        ) {
          throw new NightActionValidationError(
            'Không thể bảo vệ cùng một người hai đêm liên tiếp.'
          );
        }
        acc.bodyguard = { targetId: action.targetId };
      }
      break;

    case 'wolf_pack': {
      if (action.isSkip && !settings.allowWolfSkip) {
        throw new NightActionValidationError('Không được phép bỏ qua lượt cắn.');
      }
      const isDoubleKill = Boolean(
        gameState.wolfCubDoubleKillNextNight || gameState.lunarState?.wolfDoubleKillTonight
      );
      const maxTargets = isDoubleKill ? 2 : 1;
      const targetsToValidate = action.isSkip
        ? []
        : isDoubleKill && action.targetIds
          ? Array.from(new Set(action.targetIds)).slice(0, maxTargets)
          : (() => {
              const singleTarget = action.targetId ?? action.targetIds?.[0] ?? null;
              return singleTarget ? [singleTarget] : [];
            })();

      for (const targetId of targetsToValidate) {
        const target = assertAliveTarget(gameState, targetId, 'Mục tiêu bầy Sói không hợp lệ.');
        if (
          !settings.allowWolfFriendlyFire &&
          (target.faction === 'WEREWOLF' || target.roleId === 'white_wolf')
        ) {
          throw new NightActionValidationError('Không thể cắn đồng đội Ma Sói.');
        }
      }

      if (mode === 'SINGLE_DEVICE') {
        if (!acc.wolfPack) {
          acc.wolfPack = { targets: [] };
        }
        if (action.isSkip) {
          acc.wolfPack.isSkip = true;
          acc.wolfPack.targets = [];
        } else {
          acc.wolfPack.isSkip = false;
          acc.wolfPack.targets = targetsToValidate;
        }
      } else {
        if (!acc.wolfPack) {
          acc.wolfPack = { individualVotes: {} };
        }
        if (isDoubleKill && action.targetIds) {
          if (!acc.wolfPack.multiVotes) {
            acc.wolfPack.multiVotes = {};
          }
          acc.wolfPack.multiVotes[playerId] = action.isSkip ? [] : targetsToValidate;
        } else {
          if (!acc.wolfPack.individualVotes) {
            acc.wolfPack.individualVotes = {};
          }
          const singleTarget = action.targetId ?? action.targetIds?.[0] ?? null;
          acc.wolfPack.individualVotes[playerId] = action.isSkip ? null : singleTarget;
        }
      }
      break;
    }

    case 'white_wolf':
    case 'night_white_wolf':
      if (!action.isSkip && action.targetId) {
        const target = assertAliveTarget(
          gameState,
          action.targetId,
          'Mục tiêu Sói Trắng không hợp lệ.',
          playerId
        );
        if (target.faction !== 'WEREWOLF' && target.roleId !== 'werewolf') {
          throw new NightActionValidationError('Mục tiêu Sói Trắng không hợp lệ.');
        }
        acc.whiteWolf = { targetId: action.targetId };
      } else {
        acc.whiteWolf = { targetId: null };
      }
      break;

    case 'seer':
    case 'apprentice_seer':
      if (action.targetId) {
        const target = assertAliveTarget(
          gameState,
          action.targetId,
          'Mục tiêu Tiên Tri không hợp lệ.',
          playerId
        );
        acc.seer = { targetId: action.targetId };
        if (gameState.lunarState?.mistyMoonActiveTonight) {
          const cluster = inspectClusterForMistyMoon(gameState, action.targetId);
          results.seerInvestigationResult = {
            targetId: action.targetId,
            result: cluster.hasWerewolf ? 'WEREWOLF' : 'VILLAGER',
            hasWerewolf: cluster.hasWerewolf,
            inspectedPlayerIds: cluster.inspectedPlayerIds,
            mistyMoon: true,
          };
        } else {
          const effectiveRoleId =
            target.roleId === 'drunk' && gameState.roundNumber >= 3 && target.drunkRealRoleId
              ? target.drunkRealRoleId
              : target.roleId;
          const def = ROLES_BY_ID[effectiveRoleId];
          let result: string = def?.seerResult ?? 'VILLAGER';
          if (settings.seerRevealMode === 'EXACT_ROLE') {
            result = effectiveRoleId;
          } else {
            if (effectiveRoleId === 'lycan') result = 'WEREWOLF';
            if (effectiveRoleId === 'minion') result = 'VILLAGER';
          }
          results.seerInvestigationResult = {
            targetId: action.targetId,
            result,
          };
        }
      }
      break;

    case 'sorcerer':
      if (action.targetId) {
        const target = assertAliveTarget(
          gameState,
          action.targetId,
          'Mục tiêu Pháp Sư không hợp lệ.',
          playerId
        );
        acc.sorcerer = { targetId: action.targetId };
        if (gameState.lunarState?.mistyMoonActiveTonight) {
          const cluster = inspectClusterForMistyMoon(gameState, action.targetId);
          results.sorcererInvestigationResult = {
            targetId: action.targetId,
            isSeer: false,
            hasWerewolf: cluster.hasWerewolf,
            inspectedPlayerIds: cluster.inspectedPlayerIds,
            mistyMoon: true,
          };
        } else {
          const effectiveRoleId =
            target.roleId === 'drunk' && gameState.roundNumber >= 3 && target.drunkRealRoleId
              ? target.drunkRealRoleId
              : target.roleId;
          results.sorcererInvestigationResult = {
            targetId: action.targetId,
            isSeer: effectiveRoleId === 'seer',
          };
        }
      }
      break;

    case 'witch': {
      if (action.heal && gameState.witchHealUsed) {
        throw new NightActionValidationError('Bình cứu đã hết.');
      }
      if (action.poisonTargetId && gameState.witchPoisonUsed) {
        throw new NightActionValidationError('Bình độc đã hết.');
      }
      if (action.heal && action.poisonTargetId && !settings.allowWitchBothPotionsSameNight) {
        throw new NightActionValidationError('Không được dùng cả hai bình trong cùng một đêm.');
      }
      if (action.poisonTargetId) {
        assertAliveTarget(gameState, action.poisonTargetId, 'Mục tiêu Bình Độc không hợp lệ.');
      }
      acc.witch = {
        heal: action.heal,
        healTargetId: action.healTargetId ?? null,
        poisonTargetId: action.poisonTargetId ?? null,
      };
      break;
    }

    case 'wild_child':
    case 'night_wild_child':
      if (action.targetId) {
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Đứa Trẻ Hoang không hợp lệ.');
        acc.wildChild = { targetId: action.targetId };
      }
      break;

    case 'dire_wolf':
    case 'night_dire_wolf':
      if (action.targetId) {
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Sói Hung Dữ không hợp lệ.');
        acc.direWolf = { targetId: action.targetId };
      }
      break;

    case 'hoodlum':
    case 'night_hoodlum':
      if (action.target1 && action.target2) {
        if (action.target1 === action.target2) {
          throw new NightActionValidationError('Côn đồ phải chọn hai người khác nhau.');
        }
        assertAliveTarget(gameState, action.target1, 'Mục tiêu Côn đồ không hợp lệ.');
        assertAliveTarget(gameState, action.target2, 'Mục tiêu Côn đồ không hợp lệ.');
        acc.hoodlum = { target1: action.target1, target2: action.target2 };
      }
      break;

    case 'mason':
    case 'night_mason':
    case 'minion':
    case 'night_minion':
      break;

    case 'wolf_accursed':
    case 'night_wolf_accursed':
      if (action.curseTargetId) {
        const target = assertAliveTarget(
          gameState,
          action.curseTargetId,
          'Mục tiêu Sói Nguyền không hợp lệ.',
          playerId
        );
        if (ctx.rawWolfPackVictim !== undefined && ctx.rawWolfPackVictim !== null && target.id !== ctx.rawWolfPackVictim) {
          throw new NightActionValidationError('Mục tiêu Sói Nguyền không hợp lệ.');
        }
      }
      acc.accursedWolf = { curseTargetId: action.curseTargetId ?? null };
      break;

    case 'big_bad_wolf':
    case 'night_big_bad_wolf':
      if (action.targetId) {
        const packVictims = new Set(ctx.wolfPackVictimCandidates ?? []);
        const target = assertAliveTarget(
          gameState,
          action.targetId,
          'Mục tiêu Sói Đói không hợp lệ.',
          playerId
        );
        if (
          packVictims.has(target.id) ||
          (!settings.allowWolfFriendlyFire &&
            (target.faction === 'WEREWOLF' || target.roleId === 'white_wolf'))
        ) {
          throw new NightActionValidationError('Mục tiêu Sói Đói không hợp lệ.');
        }
      }
      acc.bigBadWolf = { targetId: action.targetId ?? null };
      break;

    case 'aura_seer':
    case 'night_aura_seer':
      if (action.isSkip || !action.targetId) {
        break;
      }
      {
        const target = assertAliveTarget(
          gameState,
          action.targetId,
          'Mục tiêu Tiên Tri Hào Quang không hợp lệ.',
          playerId
        );
        acc.auraSeer = { targetId: action.targetId };
        results.auraInvestigationResult = {
          targetId: action.targetId,
          result: getAuraSeerResult(target, gameState.roundNumber),
        };
      }
      break;

    case 'pi':
    case 'night_pi':
      if (action.isSkip || !action.targetId) {
        acc.pi = { targetId: null, isSkip: true };
        break;
      }
      {
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Thám Tử không hợp lệ.');
        acc.pi = { targetId: action.targetId };
        const neighbors = getAliveNeighbors(gameState.players, action.targetId);
        const group = neighbors ? neighbors.group : [];
        const inspectedPlayerIds = group.map((p) => p.id);
        const hasWerewolf = group.some((p) =>
          isWerewolfForInvestigation(p, gameState.roundNumber)
        );
        results.piInvestigationResult = {
          targetId: action.targetId,
          hasWerewolf,
          inspectedPlayerIds,
        };
      }
      break;

    case 'fox':
    case 'night_fox':
      if (gameState.foxLostPower) {
        acc.fox = { targetId: '', isSkip: true };
        break;
      }
      acc.fox = { targetId: action.targetId ?? '', isSkip: action.isSkip };
      if (action.targetId && !action.isSkip) {
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Con Cáo không hợp lệ.');
        const cluster = inspectClusterForMistyMoon(gameState, action.targetId);
        const mistyMoon = Boolean(gameState.lunarState?.mistyMoonActiveTonight);
        results.foxInvestigationResult = {
          targetId: action.targetId,
          hasWerewolf: cluster.hasWerewolf,
          inspectedPlayerIds: cluster.inspectedPlayerIds,
          ...(cluster.hasWerewolf || mistyMoon ? { keptPower: true } : {}),
        };
      }
      break;

    case 'spellcaster':
    case 'night_spellcaster':
      if (action.isSkip || !action.targetId) {
        acc.spellcaster = { targetId: null, isSkip: true };
        break;
      }
      assertAliveTarget(gameState, action.targetId, 'Mục tiêu Kẻ Phù Phép không hợp lệ.');
      acc.spellcaster = { targetId: action.targetId };
      break;

    case 'troublemaker':
    case 'night_troublemaker':
      acc.troublemaker = { activate: Boolean(action.activate) };
      break;

    case 'doppelganger':
    case 'night_doppelganger':
      if (action.targetId) {
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Nhân Bản không hợp lệ.', playerId);
        acc.doppelganger = { targetId: action.targetId };
      }
      break;

    case 'pied_piper':
    case 'night_pied_piper':
      if (
        action.isSkip ||
        (!action.targetIds?.length && !action.target1 && !action.target2)
      ) {
        acc.piedPiper = { targetIds: [] };
        break;
      }
      {
        const targetIds = action.targetIds?.length
          ? action.targetIds
          : [action.target1, action.target2].filter((id): id is PlayerId => Boolean(id));
        for (const tid of targetIds) {
          assertAliveTarget(gameState, tid, 'Mục tiêu Thổi Sáo không hợp lệ.', playerId);
        }
        acc.piedPiper = { targetIds };
      }
      break;

    case 'cult_leader':
    case 'night_cult_leader':
      if (action.isSkip || !action.targetId) {
        acc.cultLeader = { targetId: null, isSkip: true };
        break;
      }
      assertAliveTarget(gameState, action.targetId, 'Mục tiêu Giáo Chủ không hợp lệ.', playerId);
      acc.cultLeader = { targetId: action.targetId };
      break;
  }

  return results;
}
