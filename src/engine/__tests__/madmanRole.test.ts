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
    expect(madman.madmanState).toMatchObject({
      fakeRoleId: 'witch',
      witchHealUsed: false,
      witchPoisonUsed: false,
    });
    expect(typeof madman.madmanState?.noiseSeed).toBe('number');
    expect(madman.madmanState!.noiseSeed!).toBeGreaterThan(0);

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

  it('applies deterministic weighted realistic noise for seer across FACTION, EXACT_ROLE, shadow_wolf, Pestilence, and mistyMoon', () => {
    const baseRoles = [
      'madman',
      'seer',
      'shadow_wolf',
      'lycan',
      'minion',
      'werewolf',
      'villager',
      'plaguebearer',
    ];

    // Repeat inspection with same seed is deterministic and does not mutate real accumulator
    const repeatState = createInitialGameState(
      makePlayers(8, { 0: { madmanFakeRoleId: 'seer', madmanNoiseSeed: 12345 } }),
      baseRoles,
      { seerRevealMode: 'FACTION' }
    );
    const repeatAcc1: NightActions = {};
    const repeatAcc2: NightActions = {};
    const r1 = applyAndValidateNightAction({
      gameState: repeatState,
      settings: repeatState.settings,
      accumulator: repeatAcc1,
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p6' },
      mode: 'MULTI_DEVICE',
    });
    const r2 = applyAndValidateNightAction({
      gameState: repeatState,
      settings: repeatState.settings,
      accumulator: repeatAcc2,
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p6' },
      mode: 'MULTI_DEVICE',
    });
    expect(r1.seerInvestigationResult).toBeUndefined();
    expect(repeatAcc1.seer).toBeUndefined();
    expect(r1.investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result).toBe(
      r2.investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result
    );
    expect(repeatAcc1.madmanFakeActions?.['p1']?.rolledResultSummary).toContain('seer_faction:');

    // Statistical distribution across 200 seeds
    let wolfAsVillager = 0;
    let villagerAsVillager = 0;
    let shadowAsVillager = 0;
    let pestilenceLeaks = 0;
    const sampleSize = 200;

    for (let seed = 1; seed <= sampleSize; seed++) {
      const s = createInitialGameState(
        makePlayers(8, { 0: { madmanFakeRoleId: 'seer', madmanNoiseSeed: seed } }),
        baseRoles,
        { seerRevealMode: 'FACTION' }
      );
      s.pestilenceAwakened = true;

      const wolfRes = applyAndValidateNightAction({
        gameState: s,
        settings: s.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'seer',
        action: { targetId: 'p6' },
        mode: 'MULTI_DEVICE',
      }).investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result;
      if (wolfRes === 'VILLAGER') wolfAsVillager++;

      const vilRes = applyAndValidateNightAction({
        gameState: s,
        settings: s.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'seer',
        action: { targetId: 'p7' },
        mode: 'MULTI_DEVICE',
      }).investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result;
      if (vilRes === 'VILLAGER') villagerAsVillager++;

      const shadowRes = applyAndValidateNightAction({
        gameState: s,
        settings: s.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'seer',
        action: { targetId: 'p3' },
        mode: 'MULTI_DEVICE',
      }).investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result;
      if (shadowRes === 'VILLAGER') shadowAsVillager++;

      const pestRes = applyAndValidateNightAction({
        gameState: s,
        settings: s.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'seer',
        action: { targetId: 'p8' },
        mode: 'MULTI_DEVICE',
      }).investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result;
      if (pestRes === 'PESTILENCE') pestilenceLeaks++;
    }

    // Real wolf -> ~80% VILLAGER (varied, not 100%)
    expect(wolfAsVillager).toBeGreaterThan(130);
    expect(wolfAsVillager).toBeLessThan(185);
    // Villager -> ~65% VILLAGER / ~35% WEREWOLF
    expect(villagerAsVillager).toBeGreaterThan(100);
    expect(villagerAsVillager).toBeLessThan(160);
    // shadow_wolf -> mostly VILLAGER (~85%)
    expect(shadowAsVillager).toBeGreaterThan(145);
    // Pestilence NEVER leaks
    expect(pestilenceLeaks).toBe(0);

    // EXACT_ROLE mode returns roles present in the deck (never madman)
    const allowedExactRoles = new Set(baseRoles.filter((r) => r !== 'madman'));
    allowedExactRoles.add('villager');
    allowedExactRoles.add('werewolf');
    for (let seed = 1; seed <= 40; seed++) {
      const exactState = createInitialGameState(
        makePlayers(8, { 0: { madmanFakeRoleId: 'seer', madmanNoiseSeed: seed } }),
        baseRoles,
        { seerRevealMode: 'EXACT_ROLE' }
      );
      const exactAcc: NightActions = {};
      const exactRes = applyAndValidateNightAction({
        gameState: exactState,
        settings: exactState.settings,
        accumulator: exactAcc,
        playerId: 'p1',
        turnKey: 'seer',
        action: { targetId: 'p6' },
        mode: 'MULTI_DEVICE',
      }).investigationResultsByPlayer?.['p1']?.seerInvestigationResult?.result;
      expect(exactRes).toBeDefined();
      expect(allowedExactRoles.has(exactRes!)).toBe(true);
      expect(exactRes).not.toBe('madman');
      expect(exactAcc.madmanFakeActions?.['p1']?.rolledResultSummary).toContain('seer_exact:');
    }

    // mistyMoon mode sets mistyMoon=true and is deterministic per cluster
    const mistyState = createInitialGameState(
      makePlayers(8, { 0: { madmanFakeRoleId: 'seer', madmanNoiseSeed: 777 } }),
      baseRoles,
      { seerRevealMode: 'FACTION' }
    );
    mistyState.lunarState!.mistyMoonActiveTonight = true;
    const mistyAcc: NightActions = {};
    const fakeMisty = applyAndValidateNightAction({
      gameState: mistyState,
      settings: mistyState.settings,
      accumulator: mistyAcc,
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p6' },
      mode: 'MULTI_DEVICE',
    }).investigationResultsByPlayer?.['p1']?.seerInvestigationResult;
    const fakeMistyRepeat = applyAndValidateNightAction({
      gameState: mistyState,
      settings: mistyState.settings,
      accumulator: {},
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p6' },
      mode: 'MULTI_DEVICE',
    }).investigationResultsByPlayer?.['p1']?.seerInvestigationResult;
    expect(fakeMisty?.mistyMoon).toBe(true);
    expect(fakeMisty?.hasWerewolf).toBe(fakeMistyRepeat?.hasWerewolf);
    expect(mistyAcc.madmanFakeActions?.['p1']?.rolledResultSummary).toContain('seer_misty:');
  });

  it('applies weighted noise to aura_seer, pi, fox (syncing foxKeptPower), and medium', () => {
    // Aura Seer: deterministic per seed and returns NORMAL or SPECIAL
    const auraState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'aura_seer', madmanNoiseSeed: 42 } }),
      ['madman', 'werewolf', 'seer', 'villager', 'villager', 'villager']
    );
    const auraAcc: NightActions = {};
    const auraRes = applyAndValidateNightAction({
      gameState: auraState,
      settings: auraState.settings,
      accumulator: auraAcc,
      playerId: 'p1',
      turnKey: 'aura_seer',
      action: { targetId: 'p3' },
      mode: 'MULTI_DEVICE',
    }).investigationResultsByPlayer?.['p1']?.auraInvestigationResult?.result;
    expect(['NORMAL', 'SPECIAL']).toContain(auraRes!);
    expect(auraAcc.madmanFakeActions?.['p1']?.rolledResultSummary).toBe(`aura:${auraRes}`);

    // PI: marks fake piUsed without affecting real piUsed
    const piState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'pi', madmanNoiseSeed: 99 } }),
      ['madman', 'werewolf', 'villager', 'villager', 'villager', 'villager']
    );
    const piAcc: NightActions = {};
    const piRes = applyAndValidateNightAction({
      gameState: piState,
      settings: piState.settings,
      accumulator: piAcc,
      playerId: 'p1',
      turnKey: 'pi',
      action: { targetId: 'p5' },
      mode: 'MULTI_DEVICE',
    });
    expect(typeof piRes.investigationResultsByPlayer?.['p1']?.piInvestigationResult?.hasWerewolf).toBe('boolean');
    expect(piAcc.pi).toBeUndefined();
    expect(piAcc.madmanFakeActions?.['p1']?.rolledResultSummary).toContain('pi:');
    const { nextState: afterPi } = resolveNight(piState, piAcc);
    expect(afterPi.piUsed).toBe(false);
    expect(afterPi.players[0].madmanState?.piUsed).toBe(true);

    // Fox: foxKeptPower saved on accumulator matches madmanState.foxLostPower in resolveNight
    for (let seed = 1; seed <= 20; seed++) {
      const foxState = createInitialGameState(
        makePlayers(6, { 0: { madmanFakeRoleId: 'fox', madmanNoiseSeed: seed } }),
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
      }).investigationResultsByPlayer?.['p1']?.foxInvestigationResult;
      const savedKeptPower = foxAcc.madmanFakeActions?.['p1']?.foxKeptPower;
      expect(typeof savedKeptPower).toBe('boolean');
      expect(Boolean(foxRes?.keptPower)).toBe(savedKeptPower!);
      const { nextState: afterFox } = resolveNight(foxState, foxAcc);
      expect(afterFox.foxLostPower).toBe(false);
      expect(Boolean(afterFox.players[0].madmanState?.foxLostPower)).toBe(!savedKeptPower);
    }

    // Medium: returns valid faction and roleId present in the game (or fallback)
    const medState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'medium', madmanNoiseSeed: 55 } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    medState.roundNumber = 2;
    medState.players[1].isAlive = false; // dead werewolf
    const medAcc: NightActions = {};
    const medRes = applyAndValidateNightAction({
      gameState: medState,
      settings: medState.settings,
      accumulator: medAcc,
      playerId: 'p1',
      turnKey: 'medium',
      action: { targetId: 'p2' },
      mode: 'MULTI_DEVICE',
    }).investigationResultsByPlayer?.['p1']?.mediumInvestigationResult;
    expect(medRes?.targetId).toBe('p2');
    expect(['VILLAGER', 'WEREWOLF']).toContain(medRes!.faction);
    expect(['villager', 'werewolf']).toContain(medRes!.roleId);
    expect(medAcc.madmanFakeActions?.['p1']?.rolledResultSummary).toContain('medium:');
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
    expect(dg.madmanState).toMatchObject({
      fakeRoleId: 'witch',
      witchHealUsed: false,
      witchPoisonUsed: false,
    });
    expect(typeof dg.madmanState?.noiseSeed).toBe('number');
    expect(dg.madmanState!.noiseSeed!).toBeGreaterThan(0);
  });

  it('assigns distinct fakeRoleIds and noiseSeeds when 2 madman players are in a 10-player deck', () => {
    const state = createInitialGameState(
      makePlayers(10),
      [
        'madman',
        'madman',
        'werewolf',
        'werewolf',
        'seer',
        'witch',
        'bodyguard',
        'villager',
        'villager',
        'villager',
      ],
      {},
      1
    );
    const m1 = state.players[0].madmanState!;
    const m2 = state.players[1].madmanState!;
    expect(m1.fakeRoleId).not.toBe(m2.fakeRoleId);
    expect(typeof m1.noiseSeed).toBe('number');
    expect(typeof m2.noiseSeed).toBe('number');
    expect(m1.noiseSeed).not.toBe(m2.noiseSeed);
  });

  it('enforces allowWitchSelfHeal=false for fake witch and allowBodyguardSelfProtect=false for fake and real bodyguard', () => {
    const witchState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'witch' } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager'],
      { allowWitchSelfHeal: false }
    );
    expect(() =>
      applyAndValidateNightAction({
        gameState: witchState,
        settings: witchState.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'witch',
        action: { heal: true, healTargetId: 'p1' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    const bgState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'bodyguard' } }),
      ['madman', 'bodyguard', 'werewolf', 'villager', 'villager', 'villager'],
      { allowBodyguardSelfProtect: false }
    );
    expect(() =>
      applyAndValidateNightAction({
        gameState: bgState,
        settings: bgState.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'bodyguard',
        action: { targetId: 'p1' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);
    expect(() =>
      applyAndValidateNightAction({
        gameState: bgState,
        settings: bgState.settings,
        accumulator: {},
        playerId: 'p2',
        turnKey: 'bodyguard',
        action: { targetId: 'p2' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);
  });

  it('handles transporter targetIds fallback and logs final MatchEvent with rolledResultSummary when madman dies same night', () => {
    // Transporter targetIds fallback
    const trState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'transporter' } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    const trAcc: NightActions = {};
    applyAndValidateNightAction({
      gameState: trState,
      settings: trState.settings,
      accumulator: trAcc,
      playerId: 'p1',
      turnKey: 'transporter',
      action: { targetIds: ['p4', 'p5'] },
      mode: 'MULTI_DEVICE',
    });
    const { nextState: afterTr } = resolveNight(trState, trAcc);
    const swapEvent = afterTr.eventLog.find((e) => e.metadata?.isMadmanFake);
    expect(swapEvent?.actionType).toBe('SWAP');
    expect(swapEvent?.outcome).toBe('NO_EFFECT');
    expect(swapEvent?.targets.map((t) => t.playerId)).toEqual(['p4', 'p5']);

    // Madman killed same night still logs final MatchEvent with rolledResultSummary
    const seerState = createInitialGameState(
      makePlayers(6, { 0: { madmanFakeRoleId: 'seer', madmanNoiseSeed: 123 } }),
      ['madman', 'werewolf', 'werewolf', 'villager', 'villager', 'villager']
    );
    const seerAcc: NightActions = {
      wolfPack: { targets: ['p1'] },
    };
    applyAndValidateNightAction({
      gameState: seerState,
      settings: seerState.settings,
      accumulator: seerAcc,
      playerId: 'p1',
      turnKey: 'seer',
      action: { targetId: 'p2' },
      mode: 'MULTI_DEVICE',
    });
    const { nextState: afterSeer } = resolveNight(seerState, seerAcc);
    expect(afterSeer.players[0].isAlive).toBe(false);
    const finalFakeEvent = afterSeer.eventLog.find((e) => e.metadata?.isMadmanFake);
    expect(finalFakeEvent).toBeDefined();
    expect(finalFakeEvent?.actionType).toBe('INSPECT');
    expect(finalFakeEvent?.metadata?.rolledResultSummary).toContain('seer_faction:');
  });
});
