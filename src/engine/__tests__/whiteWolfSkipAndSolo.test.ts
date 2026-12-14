import { describe, expect, it } from 'bun:test';
import { executeNightPhase } from '../gameEngine';
import { applyAndValidateNightAction } from '../nightActionValidator';
import { generateNightTurnPlan } from '../turnPlan';
import type { NightActions } from '../types';
import { createTestGame } from './testHelpers';

describe('Engine - White Wolf Skip & Solo Turn', () => {
  it('Even night with living wolf teammates: White Wolf skip logs ATTACK SKIPPED and no teammate dies', () => {
    const state = createTestGame([
      'white_wolf',
      'werewolf',
      'werewolf',
      'villager',
      'villager',
      'villager',
    ]);
    state.roundNumber = 2;

    const acc: NightActions = {};
    applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: acc,
      playerId: 'p1',
      turnKey: 'white_wolf',
      action: { isSkip: true, targetId: 'p2' },
      mode: 'MULTI_DEVICE',
    });

    expect(acc.whiteWolf).toEqual({ targetId: null });

    const { nextState } = executeNightPhase(state, acc);

    expect(nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);

    const wwSkipEvt = nextState.eventLog.find(
      (e) =>
        e.actionType === 'ATTACK' &&
        e.outcome === 'SKIPPED' &&
        e.actor?.playerId === 'p1' &&
        e.actor?.roleId === 'white_wolf'
    );
    expect(wwSkipEvt).toBeDefined();
    expect(wwSkipEvt?.visibility).toBe('SECRET_NIGHT');
    expect(wwSkipEvt?.targets).toEqual([]);
  });

  it('Even night with all other wolf teammates dead & White Wolf alive: solo turn emits, validates skip, and logs SKIPPED', () => {
    const state = createTestGame([
      'white_wolf',
      'werewolf',
      'villager',
      'villager',
      'villager',
      'villager',
    ]);
    state.roundNumber = 2;
    state.players[1].isAlive = false;
    state.deaths.push({
      playerId: 'p2',
      roleId: 'werewolf',
      roundNumber: 1,
      phase: 'DAY_VOTE',
      cause: 'VILLAGE_VOTE',
      cascadeDepth: 0,
    });

    const plan = generateNightTurnPlan(state);
    const wwTurn = plan.find((t) => t.turnKey === 'white_wolf');
    expect(wwTurn).toBeDefined();
    expect(wwTurn?.canAct).toBe(true);
    expect(wwTurn?.isFake).toBe(false);
    expect(wwTurn?.activePlayerIds).toEqual(['p1']);

    const acc: NightActions = {};
    applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: acc,
      playerId: 'p1',
      turnKey: 'white_wolf',
      action: { isSkip: true },
      mode: 'SINGLE_DEVICE',
    });
    expect(acc.whiteWolf).toEqual({ targetId: null });

    const { nextState } = executeNightPhase(state, acc);
    const wwSkipEvt = nextState.eventLog.find(
      (e) =>
        e.actionType === 'ATTACK' &&
        e.outcome === 'SKIPPED' &&
        e.actor?.playerId === 'p1' &&
        e.actor?.roleId === 'white_wolf'
    );
    expect(wwSkipEvt).toBeDefined();
    expect(wwSkipEvt?.visibility).toBe('SECRET_NIGHT');
  });
});
