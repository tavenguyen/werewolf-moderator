import {
  getAuraSeerResult,
  isWerewolfForInvestigation,
  resolveTransportedTarget,
} from './nightResolution';
import {
  getApparentFaction,
  getArsonistMaxDousePerNight,
  ROLES_BY_ID,
  type Faction,
} from './roles';
import { getAliveNeighbors } from './seating';
import type { GameState, NightActions, PlayerId, RoomSettings } from './types';

export { resolveTransportedTarget };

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
  mode?: 'DOUSE' | 'IGNITE' | 'CLEANSE' | 'SUSTAIN' | 'POISON';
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
  mediumInvestigationResult?: {
    targetId: PlayerId;
    roleId: string;
    faction: Faction;
  };
  investigationResultsByPlayer?: Record<PlayerId, NightInvestigationResults>;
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
): { hasWerewolf: boolean; hasShadowWolf: boolean; inspectedPlayerIds: PlayerId[] } {
  const neighbors = getAliveNeighbors(gameState.players, targetId);
  const target = gameState.players.find((p) => p.id === targetId && p.isAlive);
  const group = neighbors ? neighbors.group : target ? [target] : [];
  const inspectedPlayerIds = group.map((p) => p.id);
  const hasWerewolf = group.some((p) => isWerewolfForInvestigation(p, gameState.roundNumber));
  const hasShadowWolf = group.some((p) => {
    const effRoleId =
      p.roleId === 'drunk' && gameState.roundNumber >= 3 && p.drunkRealRoleId
        ? p.drunkRealRoleId
        : p.roleId;
    return p.isAlive && effRoleId === 'shadow_wolf';
  });
  return { hasWerewolf, hasShadowWolf, inspectedPlayerIds };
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

function applyAndValidateMadmanFakeAction(
  ctx: ApplyNightActionContext,
  fakeRoleId: string,
  madmanState: NonNullable<import('./types').PlayerState['madmanState']>
): NightInvestigationResults {
  const { gameState, settings, accumulator: acc, playerId, action } = ctx;
  const fakeResults: NightInvestigationResults = {};

  if (!acc.madmanFakeActions) {
    acc.madmanFakeActions = {};
  }
  acc.madmanFakeActions[playerId] = {
    fakeRoleId,
    action: { ...action } as Record<string, unknown>,
  };

  switch (fakeRoleId) {
    case 'bodyguard':
      if (action.isSkip) {
        break;
      }
      if (!action.targetId) {
        throw new NightActionValidationError('Mục tiêu Bảo Vệ không hợp lệ.');
      }
      {
        const target = assertAliveTarget(gameState, action.targetId, 'Mục tiêu Bảo Vệ không hợp lệ.');
        if (
          !gameState.lunarState?.silverShieldActiveTonight &&
          target.id === madmanState.lastProtectedPlayerId
        ) {
          throw new NightActionValidationError(
            'Không thể bảo vệ cùng một người hai đêm liên tiếp.'
          );
        }
      }
      break;

    case 'witch':
      if (action.heal && madmanState.witchHealUsed) {
        throw new NightActionValidationError('Bình cứu đã hết.');
      }
      if (action.poisonTargetId && madmanState.witchPoisonUsed) {
        throw new NightActionValidationError('Bình độc đã hết.');
      }
      if (action.heal && action.poisonTargetId && !settings.allowWitchBothPotionsSameNight) {
        throw new NightActionValidationError('Không được dùng cả hai bình trong cùng một đêm.');
      }
      if (action.poisonTargetId) {
        assertAliveTarget(
          gameState,
          action.poisonTargetId,
          'Mục tiêu Bình Độc không hợp lệ (không thể tự đầu độc chính mình).',
          playerId
        );
      }
      break;

    case 'spellcaster':
      if (action.isSkip || !action.targetId) {
        break;
      }
      assertAliveTarget(gameState, action.targetId, 'Mục tiêu Kẻ Phù Phép không hợp lệ.');
      if (madmanState.lastMutedPlayerId && action.targetId === madmanState.lastMutedPlayerId) {
        throw new NightActionValidationError('Không thể cấm nói cùng một người hai đêm liên tiếp.');
      }
      break;

    case 'troublemaker':
      break;

    case 'vigilante':
      if (action.isSkip || !action.targetId) {
        break;
      }
      if ((madmanState.vigilanteBulletsLeft ?? 2) <= 0) {
        throw new NightActionValidationError('Kẻ báo thù đã hết đạn.');
      }
      assertAliveTarget(gameState, action.targetId, 'Mục tiêu Kẻ báo thù không hợp lệ.', playerId);
      break;

    case 'transporter':
      if (
        action.isSkip ||
        (!action.target1 && !action.target2 && !action.targetIds?.length)
      ) {
        break;
      }
      {
        const t1 = action.target1 ?? action.targetIds?.[0];
        const t2 = action.target2 ?? action.targetIds?.[1];
        if (!t1 || !t2 || t1 === t2) {
          throw new NightActionValidationError(
            'Kẻ đổi chỗ phải chọn hai người chơi còn sống khác nhau.'
          );
        }
        assertAliveTarget(gameState, t1, 'Mục tiêu Kẻ đổi chỗ không hợp lệ.');
        assertAliveTarget(gameState, t2, 'Mục tiêu Kẻ đổi chỗ không hợp lệ.');
      }
      break;

    case 'seer':
      if (action.targetId) {
        const target = assertAliveTarget(
          gameState,
          action.targetId,
          'Mục tiêu Tiên Tri không hợp lệ.',
          playerId
        );
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveTarget =
          gameState.players.find((p) => p.id === effectiveTargetId) ?? target;
        if (gameState.lunarState?.mistyMoonActiveTonight) {
          const cluster = inspectClusterForMistyMoon(gameState, effectiveTarget.id);
          const visibleCluster = inspectClusterForMistyMoon(gameState, action.targetId);
          const invertedHasWerewolf = !cluster.hasWerewolf;
          fakeResults.seerInvestigationResult = {
            targetId: action.targetId,
            result: invertedHasWerewolf ? 'WEREWOLF' : 'VILLAGER',
            hasWerewolf: invertedHasWerewolf,
            inspectedPlayerIds: visibleCluster.inspectedPlayerIds,
            mistyMoon: true,
          };
        } else {
          const effectiveRoleId =
            effectiveTarget.roleId === 'drunk' &&
            gameState.roundNumber >= 3 &&
            effectiveTarget.drunkRealRoleId
              ? effectiveTarget.drunkRealRoleId
              : effectiveTarget.roleId;
          let invertedResult: string;
          if (settings.seerRevealMode === 'EXACT_ROLE') {
            const realDisplayRole =
              effectiveRoleId === 'shadow_wolf'
                ? 'villager'
                : effectiveRoleId === 'lycan'
                  ? 'werewolf'
                  : effectiveRoleId;
            const isRealDisplayWolf =
              realDisplayRole === 'white_wolf' ||
              ROLES_BY_ID[realDisplayRole]?.faction === 'WEREWOLF';
            invertedResult = isRealDisplayWolf ? 'villager' : 'werewolf';
          } else {
            const realFactionResult =
              effectiveRoleId === 'minion'
                ? 'VILLAGER'
                : effectiveRoleId === 'white_wolf'
                  ? 'WEREWOLF'
                  : effectiveRoleId === 'plaguebearer' && gameState.pestilenceAwakened === true
                    ? 'PESTILENCE'
                    : getApparentFaction(effectiveTarget, gameState.roundNumber) === 'WEREWOLF'
                      ? 'WEREWOLF'
                      : 'VILLAGER';
            invertedResult = realFactionResult === 'WEREWOLF' ? 'VILLAGER' : realFactionResult === 'PESTILENCE' ? 'VILLAGER' : 'WEREWOLF';
          }
          fakeResults.seerInvestigationResult = {
            targetId: action.targetId,
            result: invertedResult,
          };
        }
      }
      break;

    case 'aura_seer':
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
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveTarget =
          gameState.players.find((p) => p.id === effectiveTargetId) ?? target;
        const realAura = getAuraSeerResult(effectiveTarget, gameState.roundNumber);
        fakeResults.auraInvestigationResult = {
          targetId: action.targetId,
          result: realAura === 'NORMAL' ? 'SPECIAL' : 'NORMAL',
        };
      }
      break;

    case 'pi':
      if (madmanState.piUsed || action.isSkip || !action.targetId) {
        break;
      }
      {
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Thám Tử không hợp lệ.');
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveCluster = inspectClusterForMistyMoon(gameState, effectiveTargetId);
        const visibleCluster = inspectClusterForMistyMoon(gameState, action.targetId);
        fakeResults.piInvestigationResult = {
          targetId: action.targetId,
          hasWerewolf: !effectiveCluster.hasWerewolf,
          inspectedPlayerIds: visibleCluster.inspectedPlayerIds,
        };
      }
      break;

    case 'fox':
      if (madmanState.foxLostPower || action.isSkip || !action.targetId) {
        break;
      }
      {
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Con Cáo không hợp lệ.');
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveCluster = inspectClusterForMistyMoon(gameState, effectiveTargetId);
        const visibleCluster = inspectClusterForMistyMoon(gameState, action.targetId);
        const invertedHasWerewolf = !effectiveCluster.hasWerewolf;
        const keptPower = invertedHasWerewolf;
        fakeResults.foxInvestigationResult = {
          targetId: action.targetId,
          hasWerewolf: invertedHasWerewolf,
          inspectedPlayerIds: visibleCluster.inspectedPlayerIds,
          ...(keptPower ? { keptPower: true } : {}),
        };
      }
      break;

    case 'medium':
      if (action.isSkip || !action.targetId) {
        break;
      }
      {
        const target = gameState.players.find((p) => p.id === action.targetId);
        if (!target || target.isAlive) {
          throw new NightActionValidationError('Thầy đồng chỉ có thể chiêu hồn người chơi đã chết.');
        }
        const invertedFaction: Faction =
          target.faction === 'WEREWOLF' ? 'VILLAGER' : 'WEREWOLF';
        const invertedRoleId = invertedFaction === 'WEREWOLF' ? 'werewolf' : 'villager';
        fakeResults.mediumInvestigationResult = {
          targetId: target.id,
          roleId: invertedRoleId,
          faction: invertedFaction,
        };
      }
      break;
  }

  return {
    investigationResultsByPlayer: {
      [playerId]: fakeResults,
    },
  };
}

/**
 * Validate và áp dụng hành động đêm dùng chung cho cả SocketGateway (MULTI_DEVICE)
 * và LocalEngineAdapter (SINGLE_DEVICE), đảm bảo không lệch luật giữa 2 chế độ.
 */
export function applyAndValidateNightAction(
  ctx: ApplyNightActionContext
): NightInvestigationResults {
  const { gameState, settings, accumulator: acc, playerId, turnKey, action, mode } = ctx;
  const actor = gameState.players.find((p) => p.id === playerId);
  if (actor && actor.roleId === 'madman' && actor.madmanState) {
    return applyAndValidateMadmanFakeAction(ctx, actor.madmanState.fakeRoleId, actor.madmanState);
  }
  const results: NightInvestigationResults = {};

  switch (turnKey) {
    case 'cupid':
      if (!action.target1 || !action.target2) {
        throw new NightActionValidationError('Cupid phải chọn hai người khác nhau.');
      }
      if (action.target1 === action.target2) {
        throw new NightActionValidationError('Cupid phải chọn hai người khác nhau.');
      }
      assertAliveTarget(gameState, action.target1, 'Mục tiêu ghép đôi không hợp lệ.');
      assertAliveTarget(gameState, action.target2, 'Mục tiêu ghép đôi không hợp lệ.');
      acc.cupid = { target1: action.target1, target2: action.target2 };
      break;

    case 'bodyguard':
      if (action.isSkip) {
        break;
      }
      if (!action.targetId) {
        throw new NightActionValidationError('Mục tiêu Bảo Vệ không hợp lệ.');
      }
      {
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
      const validWolfTargetCount = gameState.players.filter(
        (p) =>
          p.isAlive &&
          (settings.allowWolfFriendlyFire
            ? p.id !== playerId
            : p.faction !== 'WEREWOLF' && p.roleId !== 'white_wolf')
      ).length;
      const targetsToValidate = action.isSkip
        ? []
        : isDoubleKill && action.targetIds
          ? Array.from(new Set(action.targetIds)).slice(0, maxTargets)
          : (() => {
              const singleTarget = action.targetId ?? action.targetIds?.[0] ?? null;
              return singleTarget ? [singleTarget] : [];
            })();

      const effectiveIsSkip = Boolean(action.isSkip) || targetsToValidate.length === 0;
      if (effectiveIsSkip && !settings.allowWolfSkip) {
        throw new NightActionValidationError('Không được phép bỏ qua lượt cắn.');
      }
      if (
        isDoubleKill &&
        !effectiveIsSkip &&
        !settings.allowWolfSkip &&
        validWolfTargetCount >= 2 &&
        targetsToValidate.length < 2
      ) {
        throw new NightActionValidationError('Đêm cắn hai người: Bầy Sói phải chọn đủ 2 nạn nhân khác nhau.');
      }

      for (const targetId of targetsToValidate) {
        const target = assertAliveTarget(gameState, targetId, 'Mục tiêu bầy Sói không hợp lệ.');
        if (target.id === playerId) {
          throw new NightActionValidationError('Không thể tự cắn chính mình.');
        }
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
        if (effectiveIsSkip) {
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
          acc.wolfPack.multiVotes[playerId] = effectiveIsSkip ? [] : targetsToValidate;
        } else {
          if (!acc.wolfPack.individualVotes) {
            acc.wolfPack.individualVotes = {};
          }
          const singleTarget = action.targetId ?? action.targetIds?.[0] ?? null;
          acc.wolfPack.individualVotes[playerId] = effectiveIsSkip ? null : singleTarget;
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
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveTarget =
          gameState.players.find((p) => p.id === effectiveTargetId) ?? target;
        if (gameState.lunarState?.mistyMoonActiveTonight) {
          const cluster = inspectClusterForMistyMoon(gameState, effectiveTarget.id);
          const visibleCluster = inspectClusterForMistyMoon(gameState, action.targetId);
          results.seerInvestigationResult = {
            targetId: action.targetId,
            result: cluster.hasWerewolf ? 'WEREWOLF' : 'VILLAGER',
            hasWerewolf: cluster.hasWerewolf,
            inspectedPlayerIds: visibleCluster.inspectedPlayerIds,
            mistyMoon: true,
          };
        } else {
          const effectiveRoleId =
            effectiveTarget.roleId === 'drunk' &&
            gameState.roundNumber >= 3 &&
            effectiveTarget.drunkRealRoleId
              ? effectiveTarget.drunkRealRoleId
              : effectiveTarget.roleId;
          let result: string;
          if (settings.seerRevealMode === 'EXACT_ROLE') {
            if (effectiveRoleId === 'shadow_wolf') {
              result = 'villager';
            } else if (effectiveRoleId === 'lycan') {
              result = 'werewolf';
            } else {
              result = effectiveRoleId;
            }
          } else {
            if (effectiveRoleId === 'minion') {
              result = 'VILLAGER';
            } else if (effectiveRoleId === 'white_wolf') {
              result = 'WEREWOLF';
            } else if (
              effectiveRoleId === 'plaguebearer' &&
              gameState.pestilenceAwakened === true
            ) {
              result = 'PESTILENCE';
            } else {
              result =
                getApparentFaction(effectiveTarget, gameState.roundNumber) === 'WEREWOLF'
                  ? 'WEREWOLF'
                  : 'VILLAGER';
            }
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
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveTarget =
          gameState.players.find((p) => p.id === effectiveTargetId) ?? target;
        if (gameState.lunarState?.mistyMoonActiveTonight) {
          const cluster = inspectClusterForMistyMoon(gameState, effectiveTarget.id);
          const visibleCluster = inspectClusterForMistyMoon(gameState, action.targetId);
          results.sorcererInvestigationResult = {
            targetId: action.targetId,
            isSeer: false,
            hasWerewolf: cluster.hasWerewolf,
            inspectedPlayerIds: visibleCluster.inspectedPlayerIds,
            mistyMoon: true,
          };
        } else {
          const effectiveRoleId =
            effectiveTarget.roleId === 'drunk' &&
            gameState.roundNumber >= 3 &&
            effectiveTarget.drunkRealRoleId
              ? effectiveTarget.drunkRealRoleId
              : effectiveTarget.roleId;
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
        assertAliveTarget(
          gameState,
          action.poisonTargetId,
          'Mục tiêu Bình Độc không hợp lệ (không thể tự đầu độc chính mình).',
          playerId
        );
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
      if (!action.targetId) {
        throw new NightActionValidationError('Đứa con hoang phải chọn 1 thần tượng còn sống.');
      }
      assertAliveTarget(gameState, action.targetId, 'Mục tiêu Đứa Trẻ Hoang không hợp lệ.', playerId);
      acc.wildChild = { targetId: action.targetId };
      break;

    case 'dire_wolf':
    case 'night_dire_wolf':
      if (!action.targetId) {
        throw new NightActionValidationError('Sói tuyết phải chọn 1 bạn đồng hành còn sống.');
      }
      assertAliveTarget(gameState, action.targetId, 'Mục tiêu Sói Hung Dữ không hợp lệ.', playerId);
      acc.direWolf = { targetId: action.targetId };
      break;

    case 'hoodlum':
    case 'night_hoodlum':
      if (!action.target1 || !action.target2) {
        throw new NightActionValidationError('Côn đồ phải chọn hai người khác nhau.');
      }
      if (action.target1 === action.target2) {
        throw new NightActionValidationError('Côn đồ phải chọn hai người khác nhau.');
      }
      assertAliveTarget(gameState, action.target1, 'Mục tiêu Côn đồ không hợp lệ.', playerId);
      assertAliveTarget(gameState, action.target2, 'Mục tiêu Côn đồ không hợp lệ.', playerId);
      acc.hoodlum = { target1: action.target1, target2: action.target2 };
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
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveTarget =
          gameState.players.find((p) => p.id === effectiveTargetId) ?? target;
        results.auraInvestigationResult = {
          targetId: action.targetId,
          result: getAuraSeerResult(effectiveTarget, gameState.roundNumber),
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
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveCluster = inspectClusterForMistyMoon(gameState, effectiveTargetId);
        const visibleCluster = inspectClusterForMistyMoon(gameState, action.targetId);
        results.piInvestigationResult = {
          targetId: action.targetId,
          hasWerewolf: effectiveCluster.hasWerewolf,
          inspectedPlayerIds: visibleCluster.inspectedPlayerIds,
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
        const effectiveTargetId = resolveTransportedTarget(action.targetId, acc.transporter);
        const effectiveCluster = inspectClusterForMistyMoon(gameState, effectiveTargetId);
        const visibleCluster = inspectClusterForMistyMoon(gameState, action.targetId);
        const mistyMoon = Boolean(gameState.lunarState?.mistyMoonActiveTonight);
        const keptPower =
          effectiveCluster.hasWerewolf || mistyMoon || effectiveCluster.hasShadowWolf;
        results.foxInvestigationResult = {
          targetId: action.targetId,
          hasWerewolf: effectiveCluster.hasWerewolf,
          inspectedPlayerIds: visibleCluster.inspectedPlayerIds,
          ...(keptPower ? { keptPower: true } : {}),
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
      if (gameState.lastMutedPlayerId && action.targetId === gameState.lastMutedPlayerId) {
        throw new NightActionValidationError('Không thể cấm nói cùng một người hai đêm liên tiếp.');
      }
      acc.spellcaster = { targetId: action.targetId };
      break;

    case 'troublemaker':
    case 'night_troublemaker':
      acc.troublemaker = { activate: Boolean(action.activate) };
      break;

    case 'doppelganger':
    case 'night_doppelganger':
      if (!action.targetId) {
        throw new NightActionValidationError('Nhân bản phải chọn 1 người chơi khác còn sống để sao chép.');
      }
      assertAliveTarget(gameState, action.targetId, 'Mục tiêu Nhân Bản không hợp lệ.', playerId);
      acc.doppelganger = { targetId: action.targetId };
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

    case 'transporter':
    case 'night_transporter':
      if (
        action.isSkip ||
        (!action.target1 && !action.target2 && !action.targetIds?.length)
      ) {
        acc.transporter = { isSkip: true };
        break;
      }
      {
        const t1 = action.target1 ?? action.targetIds?.[0];
        const t2 = action.target2 ?? action.targetIds?.[1];
        if (!t1 || !t2 || t1 === t2) {
          throw new NightActionValidationError(
            'Kẻ đổi chỗ phải chọn hai người chơi còn sống khác nhau.'
          );
        }
        assertAliveTarget(gameState, t1, 'Mục tiêu Kẻ đổi chỗ không hợp lệ.');
        assertAliveTarget(gameState, t2, 'Mục tiêu Kẻ đổi chỗ không hợp lệ.');
        acc.transporter = { target1: t1, target2: t2 };
      }
      break;

    case 'medium':
    case 'night_medium':
      if (action.isSkip || !action.targetId) {
        acc.medium = { targetId: null, isSkip: true };
        break;
      }
      {
        const target = gameState.players.find((p) => p.id === action.targetId);
        if (!target || target.isAlive) {
          throw new NightActionValidationError('Thầy đồng chỉ có thể chiêu hồn người chơi đã chết.');
        }
        acc.medium = { targetId: target.id };
        results.mediumInvestigationResult = {
          targetId: target.id,
          roleId: target.roleId,
          faction: target.faction,
        };
      }
      break;

    case 'arsonist':
    case 'night_arsonist':
      if (action.isSkip) {
        acc.arsonist = { isSkip: true };
        break;
      }
      if (action.mode === 'IGNITE') {
        const hasDousedAlive = gameState.players.some((p) => p.isAlive && p.isDoused === true);
        if (!hasDousedAlive) {
          throw new NightActionValidationError('Chưa có người chơi còn sống nào bị tưới xăng.');
        }
        acc.arsonist = { mode: 'IGNITE' };
        break;
      }
      {
        const maxDouse = getArsonistMaxDousePerNight(gameState.players.length);
        const rawIds = action.targetIds?.length
          ? action.targetIds
          : [action.target1, action.target2, action.targetId].filter((id): id is PlayerId =>
              Boolean(id)
            );
        const targetIds = Array.from(new Set(rawIds));
        if (targetIds.length < 1 || targetIds.length > maxDouse) {
          throw new NightActionValidationError(
            maxDouse === 1
              ? 'Bàn 6–7 người: Kẻ phóng hỏa chỉ được chọn 1 mục tiêu còn sống để tẩm xăng.'
              : 'Kẻ phóng hỏa phải chọn 1 đến 2 mục tiêu còn sống để tẩm xăng.'
          );
        }
        for (const tid of targetIds) {
          assertAliveTarget(gameState, tid, 'Mục tiêu tẩm xăng không hợp lệ.', playerId);
        }
        acc.arsonist = { mode: 'DOUSE', targetIds };
      }
      break;

    case 'vigilante':
    case 'night_vigilante':
      if (action.isSkip || !action.targetId) {
        acc.vigilante = { targetId: null, isSkip: true };
        break;
      }
      {
        const actor = gameState.players.find((p) => p.id === playerId);
        if (actor && (actor.vigilanteBulletsLeft ?? 2) <= 0) {
          throw new NightActionValidationError('Kẻ báo thù đã hết đạn.');
        }
        assertAliveTarget(gameState, action.targetId, 'Mục tiêu Kẻ báo thù không hợp lệ.', playerId);
        acc.vigilante = { targetId: action.targetId };
      }
      break;

    case 'alchemist':
    case 'night_alchemist':
      if (action.isSkip) {
        break;
      }
      {
        const mode = action.mode;
        if (mode !== 'CLEANSE' && mode !== 'SUSTAIN' && mode !== 'POISON') {
          throw new NightActionValidationError(
            'Chế độ đan dược của Luyện đan sư không hợp lệ.'
          );
        }
        if (mode === 'CLEANSE' && gameState.alchemistCleanseUsed) {
          throw new NightActionValidationError('Viên Tẩy Trần đã được sử dụng.');
        }
        if (mode === 'SUSTAIN' && gameState.alchemistSustainUsed) {
          throw new NightActionValidationError('Viên Trì Mệnh đã được sử dụng.');
        }
        if (mode === 'POISON' && gameState.alchemistPoisonUsed) {
          throw new NightActionValidationError('Viên Độc Đan đã được sử dụng.');
        }
        if (!action.targetId) {
          throw new NightActionValidationError('Mục tiêu Luyện đan sư không hợp lệ.');
        }
        if (mode === 'POISON') {
          assertAliveTarget(
            gameState,
            action.targetId,
            'Mục tiêu Độc Đan không hợp lệ (không thể tự đầu độc chính mình).',
            playerId
          );
        } else if (mode === 'SUSTAIN') {
          if (settings.allowWitchSelfHeal === false && action.targetId === playerId) {
            throw new NightActionValidationError(
              'Luật phòng cấm tự cứu: Luyện đan sư không thể tự dùng Trì Mệnh cho bản thân.'
            );
          }
          assertAliveTarget(gameState, action.targetId, 'Mục tiêu Trì Mệnh không hợp lệ.');
        } else {
          assertAliveTarget(gameState, action.targetId, 'Mục tiêu Tẩy Trần không hợp lệ.');
        }
        acc.alchemist = { mode, targetId: action.targetId };
      }
      break;

    case 'plaguebearer':
    case 'night_plaguebearer':
      if (action.isSkip || !action.targetId) {
        acc.plaguebearer = { targetId: '', isSkip: true };
        break;
      }
      assertAliveTarget(
        gameState,
        action.targetId,
        'Mục tiêu Kẻ gieo dịch không hợp lệ.',
        playerId
      );
      acc.plaguebearer = { targetId: action.targetId };
      break;
  }

  return results;
}
