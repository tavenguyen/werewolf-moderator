import { describe, expect, it } from 'bun:test';
import { processDeathCascade } from '../deathCascade';
import {
  createInitialGameState,
  MADMAN_FAKE_ROLE_POOL,
  type PlayerSetupInput,
} from '../gameEngine';
import { formatPostGameRoleLabel } from '../matchLog';
import { formatMatchEventText } from '../matchLogFormatter';
import {
  applyAndValidateNightAction,
  NightActionValidationError,
} from '../nightActionValidator';
import { resolveNight } from '../nightResolution';
import { ROLES_BY_ID } from '../roles';
import { generateNightTurnPlan } from '../turnPlan';
import type { NightActions } from '../types';

function makePlayers(
  count: number,
  overrides: Record<number, Partial<PlayerSetupInput>> = {}
): PlayerSetupInput[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    name: `Người ${idx + 1}`,
    seatIndex: idx,
    ...overrides[idx],
  }));
}

describe('Engine - Madman ("Thằng điên") role', () => {
  it('registers role metadata and defines the exact 11-role villager-only fake pool', () => {
    const def = ROLES_BY_ID['madman'];
    expect(def).toBeDefined();
    expect(def.nameVi).toBe('Thằng điên');
    expect(def.nameEn).toBe('Madman');
    expect(def.pack).toBe('CHAOS');
    expect(def.faction).toBe('VILLAGER');
    expect(def.seerResult).toBe('VILLAGER');
    expect(def.balanceWeight).toBe(-3);
    expect(def.infoScore).toBe(-2);
    expect(def.wakeFrequency).toBe('CONDITIONAL');
    expect(def.wakePriority).toBeNull();
    expect(def.audioKey).toBeNull();
    expect(def.implementedInEngine).toBe(true);
    expect(def.playableInUI).toBe(true);
    expect(def.multiDeviceOnly).toBe(true);

    expect(MADMAN_FAKE_ROLE_POOL).toHaveLength(11);
    expect(MADMAN_FAKE_ROLE_POOL).toContain('witch');
    for (const fakeId of MADMAN_FAKE_ROLE_POOL) {
      const fakeDef = ROLES_BY_ID[fakeId];
      expect(fakeDef).toBeDefined();
      expect(fakeDef.faction).toBe('VILLAGER');
    }

    const forbidden = [
      'werewolf',
      'wolf_cub',
      'shadow_wolf',
      'white_wolf',
      'tanner',
      'pied_piper',
      'cult_leader',
      'arsonist',
      'cupid',
      'mason',
      'doppelganger',
      'hunter',
      'villager',
      'elder',
      'drunk',
      'madman',
    ];
    for (const badId of forbidden) {
      expect(MADMAN_FAKE_ROLE_POOL as readonly string[]).not.toContain(badId);
    }
  });

  it('initializes madmanState deterministically and preserves drunk untouched', () => {
    const players = makePlayers(6, {
      0: { madmanFakeRoleId: 'witch' },
      1: { drunkRealRoleId: 'seer' },
    });
    const state = createInitialGameState(players, [
      'madman',
      'drunk',
      'werewolf',
      'werewolf',
      'villager',
      'villager',
    ]);
    const madman = state.players[0];
    expect(madman.madmanState).toEqual({
      fakeRoleId: 'witch',
      witchHealUsed: false,
      witchPoisonUsed: false,
    });

    const drunk = state.players[1];
    expect(drunk.roleId).toBe('drunk');
    expect(drunk.drunkRealRoleId).toBe('seer');
    expect(drunk.madmanState).toBeUndefined();

    // Auto-picked fakeRoleId strictly stays inside roles present in the deck
    for (let gen = 1; gen <= 15; gen++) {
      const scopedState = createInitialGameState(
        makePlayers(6),
        ['madman', 'werewolf', 'werewolf', 'seer', 'witch', 'villager'],
        {},
        gen
      );
      const fakeId = scopedState.players[0].madmanState?.fakeRoleId;
      expect(['seer', 'witch']).toContain(fakeId!);
      expect(fakeId).not.toBe('aura_seer');
    }

    // Auto-picked fakeRoleId without override
    const autoState = createInitialGameState(makePlayers(6), [
      'madman',
      'werewolf',
      'werewolf',
      'villager',
      'villager',
      'villager',
    ]);
    expect(
      MADMAN_FAKE_ROLE_POOL as readonly string[]
    ).toContain(autoState.players[0].madmanState?.fakeRoleId);
  });

  it('generates standard fake turn items without ever emitting night_madman and respects depletion', () => {
    const state = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'seer' } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    const plan = generateNightTurnPlan(state);
    expect(plan.some((t) => t.audioKey === 'night_madman')).toBe(false);
    const seerTurn = plan.find((t) => t.turnKey === 'seer');
    expect(seerTurn).toBeDefined();
    expect(seerTurn?.activePlayerIds).toEqual(['p1']);
    expect(seerTurn?.isFake).toBe(false);
    expect(seerTurn?.canAct).toBe(true);
    expect(seerTurn?.audioKey).toBe('night_seer');

    // Merge with real Seer
    const coState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'seer' } }),
      ['madman', 'seer', 'werewolf', 'werewolf', 'villager', 'villager']
    );
    const coPlan = generateNightTurnPlan(coState);
    const coSeerTurn = coPlan.find((t) => t.turnKey === 'seer');
    expect(coSeerTurn?.activePlayerIds).toContain('p1');
    expect(coSeerTurn?.activePlayerIds).toContain('p2');

    // Resource depletion: fox lost power -> fake turn
    const foxState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'fox' } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    foxState.players[0].madmanState!.foxLostPower = true;
    const foxTurn = generateNightTurnPlan(foxState).find((t) => t.turnKey === 'fox');
    expect(foxTurn?.canAct).toBe(false);
    expect(foxTurn?.isFake).toBe(true);

    // Medium gated to round >= 2 with deaths
    const medState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'medium' } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    expect(generateNightTurnPlan(medState).find((t) => t.turnKey === 'medium')).toBeUndefined();
    medState.roundNumber = 2;
    medState.players[5].isAlive = false;
    medState.deaths.push({
      playerId: 'p6',
      roleId: 'villager',
      roundNumber: 1,
      phase: 'NIGHT',
      cause: 'WOLF_PACK',
      cascadeDepth: 0,
    });
    const medTurn = generateNightTurnPlan(medState).find((t) => t.turnKey === 'medium');
    expect(medTurn?.activePlayerIds).toEqual(['p1']);
    expect(medTurn?.canAct).toBe(true);
  });

  it('inverts 100% of seer info across FACTION, EXACT_ROLE, shadow_wolf, lycan, minion, and mistyMoon', () => {
    const state = createInitialGameState(
      makePlayers(7, { 0: { madmanFakeRoleId: 'seer' } }),
      ['madman', 'seer', 'shadow_wolf', 'lycan', 'minion', 'werewolf', 'villager'],
      { seerRevealMode: 'FACTION' }
    );
    const acc: NightActions = {};

    const checkSeerInvert = (targetId: string, expectedMadmanResult: string, expectedRealResult: string) => {
      const iterAcc: NightActions = {};
      const fakeRes = applyAndValidateNightAction({
        gameState: state,
        settings: state.settings,
        accumulator: iterAcc,
        playerId: 'p1',
        turnKey: 'seer',
        action: { targetId },
        mode: 'MULTI_DEVICE',
      });
      expect(fakeRes.seerInvestigationResult).toBeUndefined();
      expect(fakeRes.investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result).toBe(
        expectedMadmanResult
      );
      expect(iterAcc.seer).toBeUndefined();

      const realRes = applyAndValidateNightAction({
        gameState: state,
        settings: state.settings,
        accumulator: iterAcc,
        playerId: 'p2',
        turnKey: 'seer',
        action: { targetId },
        mode: 'MULTI_DEVICE',
      });
      expect(realRes.seerInvestigationResult?.result).toBe(expectedRealResult);
    };

    checkSeerInvert('p3', 'WEREWOLF', 'VILLAGER'); // shadow_wolf
    checkSeerInvert('p4', 'VILLAGER', 'WEREWOLF'); // lycan
    checkSeerInvert('p5', 'WEREWOLF', 'VILLAGER'); // minion
    checkSeerInvert('p6', 'VILLAGER', 'WEREWOLF'); // werewolf
    checkSeerInvert('p7', 'WEREWOLF', 'VILLAGER'); // villager

    // EXACT_ROLE mode
    state.settings.seerRevealMode = 'EXACT_ROLE';
    const exactAcc: NightActions = {};
    const shadowExact = applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: exactAcc,
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p3' },
      mode: 'MULTI_DEVICE',
    });
    expect(shadowExact.investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result).toBe(
      'werewolf'
    );
    const lycanExact = applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: exactAcc,
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p4' },
      mode: 'MULTI_DEVICE',
    });
    expect(lycanExact.investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result).toBe(
      'villager'
    );

    // mistyMoon mode
    state.settings.seerRevealMode = 'FACTION';
    state.lunarState!.mistyMoonActiveTonight = true;
    const mistyAcc: NightActions = {};
    const realMisty = applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: mistyAcc,
      playerId: 'p2',
      turnKey: 'seer',
      action: { targetId: 'p6' },
      mode: 'MULTI_DEVICE',
    });
    const fakeMisty = applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: mistyAcc,
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p6' },
      mode: 'MULTI_DEVICE',
    });
    expect(fakeMisty.investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.mistyMoon).toBe(
      true
    );
    expect(
      fakeMisty.investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.hasWerewolf
    ).toBe(!realMisty.seerInvestigationResult?.hasWerewolf);
  });

  it('inverts aura_seer, pi, fox (including keptPower), and medium', () => {
    // Aura Seer
    const auraState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'aura_seer' } }),
      ['madman', 'werewolf', 'seer', 'villager', 'villager', 'villager']
    );
    const auraAcc: NightActions = {};
    expect(
      applyAndValidateNightAction({
        gameState: auraState,
        settings: auraState.settings,
        accumulator: auraAcc,
        playerId: 'p1',
        turnKey: 'aura_seer',
        action: { targetId: 'p2' },
        mode: 'MULTI_DEVICE',
      }).investigationResultsByPlayer?.['p1']?.auraInvestigationResult?.result
    ).toBe('SPECIAL'); // real werewolf is NORMAL
    expect(
      applyAndValidateNightAction({
        gameState: auraState,
        settings: auraState.settings,
        accumulator: auraAcc,
        playerId: 'p1',
        turnKey: 'aura_seer',
        action: { targetId: 'p3' },
        mode: 'MULTI_DEVICE',
      }).investigationResultsByPlayer?.['p1']?.auraInvestigationResult?.result
    ).toBe('NORMAL'); // real seer is SPECIAL

    // PI
    const piState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'pi' } }),
      ['madman', 'werewolf', 'villager', 'villager', 'villager', 'villager']
    );
    const piAcc: NightActions = {};
    // Cluster around p5 (p4, p5, p6) has NO wolf -> inverted says true
    const piRes = applyAndValidateNightAction({
      gameState: piState,
      settings: piState.settings,
      accumulator: piAcc,
      playerId: 'p1',
      turnKey: 'pi',
      action: { targetId: 'p5' },
      mode: 'MULTI_DEVICE',
    });
    expect(piRes.investigationResultsByPlayer?.['p1']?.piInvestigationResult?.hasWerewolf).toBe(true);
    expect(piAcc.pi).toBeUndefined();
    const { nextState: afterPi } = resolveNight(piState, piAcc);
    expect(afterPi.piUsed).toBe(false);
    expect(afterPi.players[0].madmanState?.piUsed).toBe(true);

    // Fox loses fake power when fake result says NO wolf (i.e. real cluster HAS wolf)
    const foxState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'fox' } }),
      ['madman', 'werewolf', 'villager', 'villager', 'villager', 'villager']
    );
    const foxAcc: NightActions = {};
    const foxRes = applyAndValidateNightAction({
      gameState: foxState,
      settings: foxState.settings,
      accumulator: foxAcc,
      playerId: 'p1',
      turnKey: 'fox',
      action: { targetId: 'p2' },
      mode: 'MULTI_DEVICE',
    });
    expect(foxRes.investigationResultsByPlayer?.['p1']?.foxInvestigationResult?.hasWerewolf).toBe(false);
    expect(foxRes.investigationResultsByPlayer?.['p1']?.foxInvestigationResult?.keptPower).toBeUndefined();
    const { nextState: afterFox } = resolveNight(foxState, foxAcc);
    expect(afterFox.foxLostPower).toBe(false);
    expect(afterFox.players[0].madmanState?.foxLostPower).toBe(true);

    // Medium
    const medState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'medium' } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    medState.roundNumber = 2;
    medState.players[1].isAlive = false; // dead werewolf
    const medRes = applyAndValidateNightAction({
      gameState: medState,
      settings: medState.settings,
      accumulator: {},
      playerId: 'p1',
      turnKey: 'medium',
      action: { targetId: 'p2' },
      mode: 'MULTI_DEVICE',
    });
    expect(medRes.investigationResultsByPlayer?.['p1']?.mediumInvestigationResult).toEqual({
      targetId: 'p2',
      roleId: 'villager',
      faction: 'VILLAGER',
    });
  });

  it('tracks resources/cooldowns on madmanState for intervention roles with ZERO real effect', () => {
    // Fake Witch
    const witchState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'witch' } }),
      ['madman', 'witch', 'werewolf', 'villager', 'villager', 'villager']
    );
    const witchAcc: NightActions = {
      wolfPack: { targets: ['p4'] },
    };
    applyAndValidateNightAction({
      gameState: witchState,
      settings: witchState.settings,
      accumulator: witchAcc,
      playerId: 'p1',
      turnKey: 'witch',
      action: { heal: true, healTargetId: 'p4', poisonTargetId: 'p5' },
      mode: 'MULTI_DEVICE',
    });
    expect(witchAcc.witch).toBeUndefined();
    const { nextState: afterWitch } = resolveNight(witchState, witchAcc);
    expect(afterWitch.witchHealUsed).toBe(false);
    expect(afterWitch.witchPoisonUsed).toBe(false);
    expect(afterWitch.players[0].madmanState?.witchHealUsed).toBe(true);
    expect(afterWitch.players[0].madmanState?.witchPoisonUsed).toBe(true);
    expect(afterWitch.players[3].isAlive).toBe(false); // p4 NOT healed by fake witch!
    expect(afterWitch.players[4].isAlive).toBe(true); // p5 NOT poisoned by fake witch!

    expect(() =>
      applyAndValidateNightAction({
        gameState: afterWitch,
        settings: afterWitch.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'witch',
        action: { heal: true },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    // Fake Bodyguard
    const bgState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'bodyguard' } }),
      ['madman', 'bodyguard', 'werewolf', 'villager', 'villager', 'villager']
    );
    const bgAcc: NightActions = { wolfPack: { targets: ['p4'] } };
    applyAndValidateNightAction({
      gameState: bgState,
      settings: bgState.settings,
      accumulator: bgAcc,
      playerId: 'p1',
      turnKey: 'bodyguard',
      action: { targetId: 'p4' },
      mode: 'MULTI_DEVICE',
    });
    expect(bgAcc.bodyguard).toBeUndefined();
    const { nextState: afterBg } = resolveNight(bgState, bgAcc);
    expect(afterBg.lastProtectedPlayerId ?? null).toBeNull();
    expect(afterBg.players[0].madmanState?.lastProtectedPlayerId).toBe('p4');
    expect(afterBg.players[3].isAlive).toBe(false); // p4 NOT protected!

    expect(() =>
      applyAndValidateNightAction({
        gameState: afterBg,
        settings: afterBg.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'bodyguard',
        action: { targetId: 'p4' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    // Fake Spellcaster + Troublemaker + Vigilante + Transporter log formatting
    const fakeEvent = afterBg.eventLog.find((e) => e.metadata?.isMadmanFake);
    expect(fakeEvent).toBeDefined();
    expect(fakeEvent?.visibility).toBe('SECRET_NIGHT');
    const formatted = formatMatchEventText(fakeEvent!, { mode: 'POST_GAME' });
    expect(formatted).toContain('Thằng điên');
    expect(formatted).toContain('tưởng mình là Bảo vệ');
    expect(formatPostGameRoleLabel('madman', 'madman', null, 'bodyguard')).toContain(
      'tưởng mình là: Bảo vệ'
    );

    // Fake Vigilante decrements fake bullets only
    const vigState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'vigilante' } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    const vigAcc: NightActions = {};
    applyAndValidateNightAction({
      gameState: vigState,
      settings: vigState.settings,
      accumulator: vigAcc,
      playerId: 'p1',
      turnKey: 'vigilante',
      action: { targetId: 'p4' },
      mode: 'MULTI_DEVICE',
    });
    const { nextState: afterVig } = resolveNight(vigState, vigAcc);
    expect(afterVig.players[0].madmanState?.vigilanteBulletsLeft).toBe(1);
    expect(afterVig.players[3].isAlive).toBe(true);
  });

  it('copies madman role and fakeRoleId cleanly when doppelganger inherits dead madman', () => {
    const state = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'witch' } }),
      ['madman', 'doppelganger', 'werewolf', 'werewolf', 'villager', 'villager']
    );
    state.players[0].madmanState!.witchHealUsed = true;
    state.players[1].doppelgangerTargetId = 'p1';

    processDeathCascade(state, [{ playerId: 'p1', cause: 'WOLF_PACK' }]);

    const dg = state.players[1];
    expect(dg.roleId).toBe('madman');
    expect(dg.faction).toBe('VILLAGER');
    expect(dg.madmanState).toEqual({
      fakeRoleId: 'witch',
      witchHealUsed: false,
      witchPoisonUsed: false,
    });
  });
});
