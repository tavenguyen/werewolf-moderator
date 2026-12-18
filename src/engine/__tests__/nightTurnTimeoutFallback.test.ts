import { describe, expect, it } from 'bun:test';
import {
  applyAndValidateNightAction,
  NightActionValidationError,
} from '../nightActionValidator';
import { getRawWolfTargets } from '../nightResolution';
import { applyNightTurnTimeoutFallback } from '../nightTurnTimeoutFallback';
import { getArsonistMaxDousePerNight } from '../roles';
import { generateNightTurnPlan } from '../turnPlan';
import type { NightActions } from '../types';
import { createTestGame } from './testHelpers';

describe('Engine - Mandatory Night Turn Fallback & Anti-Bypass Validation', () => {
  it('computes getArsonistMaxDousePerNight as 1 for 6-7 players and 2 for 8+ players', () => {
    expect(getArsonistMaxDousePerNight(6)).toBe(1);
    expect(getArsonistMaxDousePerNight(7)).toBe(1);
    expect(getArsonistMaxDousePerNight(8)).toBe(2);
    expect(getArsonistMaxDousePerNight(16)).toBe(2);
  });

  it('rejects empty-payload bypass for wolf_pack (allowWolfSkip=false), double-kill underfill, and 5 mandatory Night 1 roles', () => {
    const game = createTestGame(
      ['werewolf', 'cupid', 'wild_child', 'dire_wolf', 'hoodlum', 'doppelganger', 'villager', 'villager'],
      { allowWolfSkip: false }
    );

    // Wolf empty payload {} rejected when allowWolfSkip=false
    expect(() =>
      applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'wolf_pack',
        action: {},
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    // Double-kill night with >= 2 valid targets rejects 1-target underfill when allowWolfSkip=false
    game.wolfCubDoubleKillNextNight = true;
    expect(() =>
      applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'wolf_pack',
        action: { targetIds: ['p7'] },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    // 5 mandatory Night 1 roles reject empty payload {}
    for (const [playerId, turnKey] of [
      ['p2', 'cupid'],
      ['p3', 'wild_child'],
      ['p4', 'dire_wolf'],
      ['p5', 'hoodlum'],
      ['p6', 'doppelganger'],
    ] as const) {
      expect(() =>
        applyAndValidateNightAction({
          gameState: game,
          settings: game.settings,
          accumulator: {},
          playerId,
          turnKey,
          action: {},
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);
    }
  });

  it('wolf_pack fallback follows priority: confirmed vote > wolfPackDraftTargets > deterministic random', () => {
    const game = createTestGame(
      ['werewolf', 'werewolf', 'villager', 'villager', 'villager', 'villager'],
      { allowWolfSkip: false }
    );
    const plan = generateNightTurnPlan(game);
    const wolfTurn = plan.find((t) => t.turnKey === 'wolf_pack')!;

    // 1. Confirmed vote preserved over draft
    const accConfirmed: NightActions = {
      wolfPack: { individualVotes: { p1: 'p3' } },
    };
    applyNightTurnTimeoutFallback({
      gameState: game,
      settings: game.settings,
      accumulator: accConfirmed,
      turn: wolfTurn,
      mode: 'MULTI_DEVICE',
      randomSeed: 777,
      wolfPackDraftTargets: { p1: 'p4', p2: 'p3' },
    });
    expect(getRawWolfTargets(game, accConfirmed, 777)).toEqual(['p3']);

    // 2. Draft used when no confirmed vote exists
    const accDraft: NightActions = {};
    applyNightTurnTimeoutFallback({
      gameState: game,
      settings: game.settings,
      accumulator: accDraft,
      turn: wolfTurn,
      mode: 'MULTI_DEVICE',
      randomSeed: 777,
      wolfPackDraftTargets: { p1: 'p5' },
    });
    expect(getRawWolfTargets(game, accDraft, 777)).toEqual(['p5']);

    // 3. Neither confirmed nor drafted -> deterministic random living non-wolf target
    const accRandomA: NightActions = {};
    const accRandomB: NightActions = {};
    applyNightTurnTimeoutFallback({
      gameState: game,
      settings: game.settings,
      accumulator: accRandomA,
      turn: wolfTurn,
      mode: 'MULTI_DEVICE',
      randomSeed: 12345,
      wolfPackDraftTargets: {},
    });
    applyNightTurnTimeoutFallback({
      gameState: game,
      settings: game.settings,
      accumulator: accRandomB,
      turn: wolfTurn,
      mode: 'MULTI_DEVICE',
      randomSeed: 12345,
      wolfPackDraftTargets: {},
    });
    const pickedA = getRawWolfTargets(game, accRandomA, 12345);
    const pickedB = getRawWolfTargets(game, accRandomB, 12345);
    expect(pickedA).toHaveLength(1);
    expect(pickedA).toEqual(pickedB);
    expect(['p3', 'p4', 'p5', 'p6']).toContain(pickedA[0]);
  });

  it('wolf_pack double-kill fallback pads missing second victim to Math.min(2, validTargets.length) when allowWolfSkip=false', () => {
    const game = createTestGame(
      ['werewolf', 'villager', 'villager', 'villager', 'villager', 'villager'],
      { allowWolfSkip: false }
    );
    game.wolfCubDoubleKillNextNight = true;
    const plan = generateNightTurnPlan(game);
    const wolfTurn = plan.find((t) => t.turnKey === 'wolf_pack')!;

    // Drafted only 1 target -> pads 2nd victim deterministically
    const acc: NightActions = {};
    applyNightTurnTimeoutFallback({
      gameState: game,
      settings: game.settings,
      accumulator: acc,
      turn: wolfTurn,
      mode: 'MULTI_DEVICE',
      randomSeed: 99,
      wolfPackDraftTargets: { p1: 'p2' },
    });
    const victims = getRawWolfTargets(game, acc, 99);
    expect(victims).toHaveLength(2);
    expect(victims).toContain('p2');
    expect(new Set(victims).size).toBe(2);
    expect(victims.every((id) => ['p2', 'p3', 'p4', 'p5', 'p6'].includes(id))).toBe(true);
  });

  it('wolf_pack skips cleanly on allowWolfSkip=true when unconfirmed & undrafted, and never kills on firstNightNoKill', () => {
    const gameAllowSkip = createTestGame(
      ['werewolf', 'villager', 'villager', 'villager', 'villager', 'villager'],
      { allowWolfSkip: true }
    );
    const wolfTurn = generateNightTurnPlan(gameAllowSkip).find((t) => t.turnKey === 'wolf_pack')!;
    const accSkip: NightActions = {};
    applyNightTurnTimeoutFallback({
      gameState: gameAllowSkip,
      settings: gameAllowSkip.settings,
      accumulator: accSkip,
      turn: wolfTurn,
      mode: 'MULTI_DEVICE',
      randomSeed: 42,
      wolfPackDraftTargets: {},
    });
    expect(getRawWolfTargets(gameAllowSkip, accSkip, 42)).toEqual([]);

    const gamePeace = createTestGame(
      ['werewolf', 'villager', 'villager', 'villager', 'villager', 'villager'],
      { allowWolfSkip: false, firstNightNoKill: true }
    );
    const accPeace: NightActions = {};
    applyNightTurnTimeoutFallback({
      gameState: gamePeace,
      settings: gamePeace.settings,
      accumulator: accPeace,
      turn: wolfTurn,
      mode: 'MULTI_DEVICE',
      randomSeed: 42,
      wolfPackDraftTargets: {},
    });
    expect(getRawWolfTargets(gamePeace, accPeace, 42)).toEqual([]);
  });

  it('auto-picks deterministic targets for 5 mandatory Night 1 roles and logs explicit skip for arsonist', () => {
    const game = createTestGame([
      'cupid',
      'wild_child',
      'dire_wolf',
      'hoodlum',
      'doppelganger',
      'arsonist',
      'werewolf',
      'villager',
    ]);
    const plan = generateNightTurnPlan(game);
    const acc: NightActions = {};

    for (const turn of plan) {
      applyNightTurnTimeoutFallback({
        gameState: game,
        settings: game.settings,
        accumulator: acc,
        turn,
        mode: 'MULTI_DEVICE',
        randomSeed: 555,
      });
    }

    expect(acc.cupid).toBeDefined();
    expect(acc.cupid!.target1).not.toBe(acc.cupid!.target2);

    expect(acc.wildChild?.targetId).toBeDefined();
    expect(acc.wildChild!.targetId).not.toBe('p2');

    expect(acc.direWolf?.targetId).toBeDefined();
    expect(acc.direWolf!.targetId).not.toBe('p3');

    expect(acc.hoodlum).toBeDefined();
    expect(acc.hoodlum!.target1).not.toBe(acc.hoodlum!.target2);
    expect([acc.hoodlum!.target1, acc.hoodlum!.target2]).not.toContain('p4');

    expect(acc.doppelganger?.targetId).toBeDefined();
    expect(acc.doppelganger!.targetId).not.toBe('p5');

    // Arsonist must safely skip instead of randomly dousing/igniting
    expect(acc.arsonist).toEqual({ isSkip: true });
  });
});
