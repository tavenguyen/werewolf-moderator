import { describe, expect, it } from 'bun:test';
import { createInitialGameState, DEFAULT_ROOM_SETTINGS } from '../gameEngine';
import {
  applyAndValidateNightAction,
  NightActionValidationError,
} from '../nightActionValidator';
import type { NightActions, RoomSettings } from '../types';

function makeTestGame(roleIds: string[], settingsOverrides?: Partial<RoomSettings>) {
  const settings: RoomSettings = { ...DEFAULT_ROOM_SETTINGS, ...settingsOverrides };
  const players = roleIds.map((_, idx) => ({
    id: `p${idx + 1}`,
    name: `Player ${idx + 1}`,
    seatIndex: idx,
  }));
  const gameState = createInitialGameState(players, roleIds, settings, 1);
  gameState.phase = 'NIGHT';
  gameState.roundNumber = 2;
  return { gameState, settings };
}

describe('Engine - Role Target & Self-Targeting Locks', () => {
  it('Phù thủy không thể tự đầu độc chính mình nhưng vẫn dùng được Bình Cứu theo allowWitchSelfHeal', () => {
    const { gameState, settings } = makeTestGame(
      ['werewolf', 'witch', 'seer', 'villager', 'villager', 'villager'],
      { allowWitchSelfHeal: true }
    );
    const witch = gameState.players.find((p) => p.roleId === 'witch')!;
    const villager = gameState.players.find((p) => p.roleId === 'villager')!;
    const acc: NightActions = {};

    expect(() =>
      applyAndValidateNightAction({
        gameState,
        settings,
        accumulator: acc,
        playerId: witch.id,
        turnKey: 'witch',
        action: { poisonTargetId: witch.id },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    // Bình Cứu vẫn được phép cứu chính mình khi allowWitchSelfHeal = true, và đầu độc người khác hợp lệ
    expect(() =>
      applyAndValidateNightAction({
        gameState,
        settings,
        accumulator: acc,
        playerId: witch.id,
        turnKey: 'witch',
        action: { heal: true, healTargetId: witch.id, poisonTargetId: villager.id },
        mode: 'MULTI_DEVICE',
      })
    ).not.toThrow();
    expect(acc.witch?.poisonTargetId).toBe(villager.id);
  });

  it('Bầy Sói khi bật allowWolfFriendlyFire không được tự cắn chính mình nhưng được cắn Sói đồng đội khác', () => {
    const { gameState, settings } = makeTestGame(
      ['werewolf', 'werewolf', 'seer', 'villager', 'villager', 'villager'],
      { allowWolfFriendlyFire: true }
    );
    const wolves = gameState.players.filter((p) => p.roleId === 'werewolf');
    const wolf1 = wolves[0];
    const wolf2 = wolves[1];
    const acc: NightActions = {};

    expect(() =>
      applyAndValidateNightAction({
        gameState,
        settings,
        accumulator: acc,
        playerId: wolf1.id,
        turnKey: 'wolf_pack',
        action: { targetId: wolf1.id },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    expect(() =>
      applyAndValidateNightAction({
        gameState,
        settings,
        accumulator: acc,
        playerId: wolf1.id,
        turnKey: 'wolf_pack',
        action: { targetId: wolf2.id },
        mode: 'MULTI_DEVICE',
      })
    ).not.toThrow();
    expect(acc.wolfPack?.individualVotes?.[wolf1.id]).toBe(wolf2.id);
  });

  it('Kẻ Phù Phép được tự câm lặng chính mình nhưng bị chặn câm lặng cùng 1 người 2 đêm liên tiếp', () => {
    const { gameState, settings } = makeTestGame([
      'werewolf',
      'spellcaster',
      'seer',
      'villager',
      'villager',
      'villager',
    ]);
    const spellcaster = gameState.players.find((p) => p.roleId === 'spellcaster')!;
    const villager = gameState.players.find((p) => p.roleId === 'villager')!;
    const acc: NightActions = {};

    // Cho phép tự câm lặng chính mình
    expect(() =>
      applyAndValidateNightAction({
        gameState,
        settings,
        accumulator: acc,
        playerId: spellcaster.id,
        turnKey: 'spellcaster',
        action: { targetId: spellcaster.id },
        mode: 'MULTI_DEVICE',
      })
    ).not.toThrow();
    expect(acc.spellcaster?.targetId).toBe(spellcaster.id);

    // Chặn câm lặng cùng 1 người 2 đêm liên tiếp
    gameState.lastMutedPlayerId = villager.id;
    expect(() =>
      applyAndValidateNightAction({
        gameState,
        settings,
        accumulator: acc,
        playerId: spellcaster.id,
        turnKey: 'spellcaster',
        action: { targetId: villager.id },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);
  });
});
