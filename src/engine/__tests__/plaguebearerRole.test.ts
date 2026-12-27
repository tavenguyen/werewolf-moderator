import { describe, expect, it } from 'bun:test';
import { processDeathCascade } from '../deathCascade';
import { createInitialGameState, getLivingPlayersForPlague, type PlayerSetupInput } from '../gameEngine';
import { formatMatchEventText } from '../matchLogFormatter';
import { applyAndValidateNightAction } from '../nightActionValidator';
import { resolveNight } from '../nightResolution';
import { isThirdPartyKillerRole, ROLES, ROLES_BY_ID } from '../roles';
import { generateNightTurnPlan } from '../turnPlan';
import type { NightActions } from '../types';
import { checkWinCondition } from '../winConditions';

function makePlayers(count: number): PlayerSetupInput[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    name: `Người ${idx + 1}`,
    seatIndex: idx,
  }));
}

describe('Engine - Plaguebearer / Pestilence (47th Role)', () => {
  it('registers plaguebearer metadata (#47, THIRD_PARTY, isThirdPartyKiller, weights)', () => {
    expect(ROLES.length).toBe(51);
    const def = ROLES_BY_ID['plaguebearer'];
    expect(def).toBeDefined();
    expect(def.nameVi).toBe('Kẻ gieo dịch');
    expect(def.nameEn).toBe('Plaguebearer');
    expect(def.pack).toBe('CHAOS');
    expect(def.faction).toBe('THIRD_PARTY');
    expect(def.seerResult).toBe('VILLAGER');
    expect(def.balanceWeight).toBe(-9);
    expect(def.infoScore).toBe(-1);
    expect(def.wakeFrequency).toBe('EVERY_NIGHT');
    expect(def.wakePriority).toBe(54);
    expect(def.audioKey).toBe('night_plaguebearer');
    expect(def.implementedInEngine).toBe(true);
    expect(def.playableInUI).toBe(true);
    expect(def.multiDeviceOnly).toBe(false);
    expect(def.isThirdPartyKiller).toBe(true);
    expect(isThirdPartyKillerRole('plaguebearer')).toBe(true);
  });

  it('keeps turnPlan titleVi public-safe even after Pestilence awakens', () => {
    const state = createInitialGameState(makePlayers(6), [
      'plaguebearer',
      'werewolf',
      'seer',
      'bodyguard',
      'witch',
      'villager',
    ]);
    const beforePlan = generateNightTurnPlan(state).find((t) => t.turnKey === 'plaguebearer');
    expect(beforePlan?.titleVi).toBe('Kẻ gieo dịch');
    expect(beforePlan?.audioKey).toBe('night_plaguebearer');

    state.pestilenceAwakened = true;
    const afterPlan = generateNightTurnPlan(state).find((t) => t.turnKey === 'plaguebearer');
    expect(afterPlan?.titleVi).toBe('Kẻ gieo dịch');
    expect(afterPlan?.titleEn).toBe('Plaguebearer');
  });

  it('initializes plaguebearer as infected and provides getLivingPlayersForPlague', () => {
    const state = createInitialGameState(makePlayers(6), [
      'plaguebearer',
      'werewolf',
      'seer',
      'bodyguard',
      'witch',
      'villager',
    ]);
    expect(state.pestilenceAwakened).toBe(false);
    expect(state.players[0].isInfected).toBe(true);
    expect(state.players.slice(1).every((p) => p.isInfected === false)).toBe(true);
    expect(getLivingPlayersForPlague(state).map((p) => p.id)).toEqual([
      'p2',
      'p3',
      'p4',
      'p5',
      'p6',
    ]);
  });

  it('handles direct infection, 1-hop spread, 1 wolf/night cap, transporter swap, and ignores madman fake actions', () => {
    const players = makePlayers(7);
    players[5].madmanFakeRoleId = 'seer';
    const state = createInitialGameState(players, [
      'plaguebearer', // p1
      'werewolf', // p2 (seat 1)
      'werewolf', // p3 (seat 2)
      'seer', // p4
      'transporter', // p5
      'madman', // p6 (fake seer)
      'villager', // p7
    ]);

    const { nextState } = resolveNight(state, {
      transporter: { target1: 'p4', target2: 'p7' },
      plaguebearer: { targetId: 'p4' }, // swapped to p7!
      wolfPack: { targets: ['p4'] }, // swapped to p7 (who is newly infected by pb!)
      seer: { targetId: 'p7' }, // swapped to p4 (not infected)
      madmanFakeActions: {
        p6: { fakeRoleId: 'seer', action: { targetId: 'p1' } }, // MUST NOT spread!
      },
    });

    // p1 (pb) stays infected
    expect(nextState.players.find((p) => p.id === 'p1')?.isInfected).toBe(true);
    // p7 was directly infected (via transporter swap from p4)
    expect(nextState.players.find((p) => p.id === 'p7')?.isInfected).toBe(true);
    // p4 was NOT infected directly because transporter swapped p4 <-> p7
    expect(nextState.players.find((p) => p.id === 'p4')?.isInfected).toBe(false);
    // Madman p6 MUST NOT be infected from fake inspecting p1
    expect(nextState.players.find((p) => p.id === 'p6')?.isInfected).toBe(false);
    // Wolf pack cap: at most 1 living uninfected wolf (lowest seatIndex -> p2)
    expect(nextState.players.find((p) => p.id === 'p2')?.isInfected).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p3')?.isInfected).toBe(false);
  });

  it('awakens at end of night after deaths resolve and emits public announcement without leaking identity', () => {
    const state = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'werewolf', // p2
      'seer', // p3
      'bodyguard', // p4
      'witch', // p5
      'villager', // p6
    ]);
    // Mark everyone except p6 (who dies tonight) and p5 (infected directly tonight)
    state.players[1].isInfected = true;
    state.players[2].isInfected = true;
    state.players[3].isInfected = true;

    const { nextState, output } = resolveNight(state, {
      plaguebearer: { targetId: 'p5' },
      wolfPack: { targets: ['p6'] },
    });

    expect(nextState.players.find((p) => p.id === 'p6')?.isAlive).toBe(false);
    expect(nextState.pestilenceAwakened).toBe(true);
    expect(output.events.some((e) => e.type === 'PESTILENCE_AWAKEN')).toBe(true);

    const awakenEvent = nextState.eventLog.find((e) => e.actionType === 'PESTILENCE_AWAKEN');
    expect(awakenEvent).toBeDefined();
    expect(awakenEvent?.visibility).toBe('PUBLIC');
    expect(awakenEvent?.actor).toBeNull();
    const publicText = formatMatchEventText(awakenEvent!, { mode: 'PUBLIC' });
    expect(publicText).toContain('Dịch bệnh đã bùng phát! Thần Chết đã giáng thế!');
    expect(publicText).not.toContain('Người 1');
  });

  it('clears isInfected on pre-awaken death, EXCEPT when doppelganger inherits plaguebearer', () => {
    // Case A: no doppelganger -> clear isInfected
    const stateA = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'werewolf', // p2
      'seer', // p3
      'bodyguard', // p4
      'witch', // p5
      'villager', // p6
    ]);
    stateA.players[1].isInfected = true;
    stateA.players[2].isInfected = true;
    processDeathCascade(stateA, [{ playerId: 'p1', cause: 'VILLAGE_VOTE' }]);
    expect(stateA.players.every((p) => p.isInfected === false)).toBe(true);

    // Case B: living doppelganger copied p1 -> inherits plaguebearer & keeps isInfected marks
    const stateB = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'doppelganger', // p2
      'werewolf', // p3
      'seer', // p4
      'bodyguard', // p5
      'villager', // p6
    ]);
    stateB.players[1].doppelgangerTargetId = 'p1';
    stateB.players[2].isInfected = true;
    stateB.players[3].isInfected = true;
    processDeathCascade(stateB, [{ playerId: 'p1', cause: 'VILLAGE_VOTE' }]);
    expect(stateB.players[1].roleId).toBe('plaguebearer');
    expect(stateB.players[1].faction).toBe('THIRD_PARTY');
    expect(stateB.players[2].isInfected).toBe(true);
    expect(stateB.players[3].isInfected).toBe(true);
  });

  it('grants Pestilence night immortality against wolf, white_wolf, witch poison, vigilante, and arsonist', () => {
    const state = createInitialGameState(makePlayers(7), [
      'plaguebearer', // p1
      'werewolf', // p2
      'white_wolf', // p3
      'witch', // p4
      'vigilante', // p5
      'arsonist', // p6
      'villager', // p7
    ]);
    state.roundNumber = 2; // even night for white_wolf
    state.pestilenceAwakened = true;
    state.players[0].isDoused = true;

    const { nextState } = resolveNight(state, {
      wolfPack: { targets: ['p1'] },
      whiteWolf: { targetId: 'p1' },
      witch: { poisonTargetId: 'p1' },
      vigilante: { targetId: 'p1' },
      arsonist: { mode: 'IGNITE' },
    });

    expect(nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);
    expect(nextState.deaths.some((d) => d.playerId === 'p1')).toBe(false);
  });

  it('lets Pestilence kill through bodyguard, witch heal, silverShield, and elder armor without stripping village powers', () => {
    const state = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'werewolf', // p2
      'bodyguard', // p3
      'witch', // p4
      'elder', // p5
      'villager', // p6
    ]);
    state.pestilenceAwakened = true;
    if (state.lunarState) {
      state.lunarState.silverShieldActiveTonight = true;
    }

    const { nextState } = resolveNight(state, {
      plaguebearer: { targetId: 'p5' },
      bodyguard: { targetId: 'p5' },
      wolfPack: { targets: ['p5'] },
      witch: { heal: true, healTargetId: 'p5' },
    });

    const elder = nextState.players.find((p) => p.id === 'p5');
    expect(elder?.isAlive).toBe(false);
    expect(nextState.deaths.some((d) => d.playerId === 'p5' && d.cause === 'PESTILENCE_KILL')).toBe(
      true
    );
    expect(nextState.villagePowerStripped).toBe(false);
  });

  it('returns VILLAGER to seer before awaken and PESTILENCE (not WEREWOLF) after awaken; madman inverts PESTILENCE to VILLAGER', () => {
    const players = makePlayers(6);
    players[3].madmanFakeRoleId = 'seer';
    players[3].madmanNoiseSeed = 2;
    const state = createInitialGameState(players, [
      'plaguebearer', // p1
      'werewolf', // p2
      'seer', // p3
      'madman', // p4
      'bodyguard', // p5
      'villager', // p6
    ]);

    // Before awakening
    const preVal = applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: {},
      playerId: 'p3',
      turnKey: 'seer',
      action: { targetId: 'p1' },
      mode: 'MULTI_DEVICE',
    });
    expect(preVal.seerInvestigationResult?.result).toBe('VILLAGER');

    const preRes = resolveNight(state, { seer: { targetId: 'p1' } });
    expect(preRes.output.infoResults.seerResult?.result).toBe('VILLAGER');

    // After awakening
    state.pestilenceAwakened = true;
    const postVal = applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: {},
      playerId: 'p3',
      turnKey: 'seer',
      action: { targetId: 'p1' },
      mode: 'MULTI_DEVICE',
    });
    expect(postVal.seerInvestigationResult?.result).toBe('PESTILENCE');

    const postRes = resolveNight(state, { seer: { targetId: 'p1' } });
    expect(postRes.output.infoResults.seerResult?.result).toBe('PESTILENCE');

    // EXACT_ROLE mode returns 'plaguebearer'
    const exactVal = applyAndValidateNightAction({
      gameState: state,
      settings: { ...state.settings, seerRevealMode: 'EXACT_ROLE' },
      accumulator: {},
      playerId: 'p3',
      turnKey: 'seer',
      action: { targetId: 'p1' },
      mode: 'MULTI_DEVICE',
    });
    expect(exactVal.seerInvestigationResult?.result).toBe('plaguebearer');

    // Madman fake seer never reports PESTILENCE (pinned seed yields VILLAGER)
    const madmanVal = applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: {},
      playerId: 'p4',
      turnKey: 'seer',
      action: { targetId: 'p1' },
      mode: 'MULTI_DEVICE',
    });
    const madmanResult =
      madmanVal.investigationResultsByPlayer?.p4?.seerInvestigationResult?.result;
    expect(madmanResult).not.toBe('PESTILENCE');
    expect(madmanResult).toBe('VILLAGER');
  });

  it('triggers solo PLAGUEBEARER win condition and blocks early villager/wolf win', () => {
    const state = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'werewolf', // p2
      'seer', // p3
      'bodyguard', // p4
      'witch', // p5
      'villager', // p6
    ]);

    // All wolves dead, but plaguebearer is still alive -> blocks villager win
    state.players[1].isAlive = false;
    expect(checkWinCondition(state)).toBeNull();

    // Only plaguebearer alive -> PLAGUEBEARER solo win
    state.players[2].isAlive = false;
    state.players[3].isAlive = false;
    state.players[4].isAlive = false;
    state.players[5].isAlive = false;
    const solo = checkWinCondition(state);
    expect(solo?.winner).toBe('PLAGUEBEARER');
    expect(solo?.winningPlayerIds).toEqual(['p1']);

    // 1v1 against non-killer villager with equal voteWeight -> PLAGUEBEARER win
    state.players[5].isAlive = true;
    state.players[5].voteWeight = 1;
    const oneVOne = checkWinCondition(state);
    expect(oneVOne?.winner).toBe('PLAGUEBEARER');
    expect(oneVOne?.winningPlayerIds).toEqual(['p1']);
  });

  it('validates plaguebearer skip and rejects dead or self targets', () => {
    const state = createInitialGameState(makePlayers(6), [
      'plaguebearer',
      'werewolf',
      'seer',
      'bodyguard',
      'witch',
      'villager',
    ]);
    const acc: NightActions = {};
    applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: acc,
      playerId: 'p1',
      turnKey: 'plaguebearer',
      action: { isSkip: true },
      mode: 'MULTI_DEVICE',
    });
    expect(acc.plaguebearer?.isSkip).toBe(true);

    expect(() =>
      applyAndValidateNightAction({
        gameState: state,
        settings: state.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'plaguebearer',
        action: { targetId: 'p1' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow();
  });

  it('stops at 1 hop on <10 player tables (e.g., 8p: A -> B -> C only infects A and B)', () => {
    const state = createInitialGameState(makePlayers(8), [
      'plaguebearer', // p1
      'villager', // p2 (A, infected)
      'bodyguard', // p3 (B)
      'seer', // p4 (C)
      'werewolf', // p5
      'villager', // p6
      'villager', // p7
      'villager', // p8
    ]);
    state.players[1].isInfected = true;

    const { nextState } = resolveNight(state, {
      plaguebearer: { targetId: 'p1', isSkip: true },
      bodyguard: { targetId: 'p2' }, // [p3, p2] -> hop 1: p3
      seer: { targetId: 'p3' }, // [p4, p3] -> would be hop 2: p4
    });

    expect(nextState.players.find((p) => p.id === 'p2')?.isInfected).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p3')?.isInfected).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p4')?.isInfected).toBe(false);
    expect(nextState.plagueLastNightInfectedIds).toEqual(['p3']);
  });

  it('spreads strictly 2 hops on >=10 player tables (e.g., 10p: A -> B -> C -> D infects A, B, C only)', () => {
    const state = createInitialGameState(makePlayers(10), [
      'plaguebearer', // p1
      'villager', // p2 (A, infected)
      'bodyguard', // p3 (B)
      'seer', // p4 (C)
      'aura_seer', // p5 (D)
      'werewolf', // p6
      'villager', // p7
      'villager', // p8
      'villager', // p9
      'villager', // p10
    ]);
    state.players[1].isInfected = true;

    const { nextState } = resolveNight(state, {
      plaguebearer: { targetId: 'p1', isSkip: true },
      bodyguard: { targetId: 'p2' }, // [p3, p2] -> hop 1: p3
      seer: { targetId: 'p3' }, // [p4, p3] -> hop 2: p4
      auraSeer: { targetId: 'p4' }, // [p5, p4] -> hop 3: MUST NOT infect p5
    });

    expect(nextState.players.find((p) => p.id === 'p2')?.isInfected).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p3')?.isInfected).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p4')?.isInfected).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p5')?.isInfected).toBe(false);
    expect(nextState.plagueLastNightInfectedIds?.slice().sort()).toEqual(['p3', 'p4']);
  });

  it('blocks hop 2 on >=10 player tables when bridge B is sustained by Alchemist or dead', () => {
    // Subcase A: B (p3) protected by Alchemist Sustain
    const stateSustained = createInitialGameState(makePlayers(10), [
      'plaguebearer', // p1
      'villager', // p2 (A, infected)
      'bodyguard', // p3 (B, sustained)
      'seer', // p4 (C)
      'alchemist', // p5
      'werewolf', // p6
      'villager', // p7
      'villager', // p8
      'villager', // p9
      'villager', // p10
    ]);
    stateSustained.players[1].isInfected = true;

    const resSustained = resolveNight(stateSustained, {
      plaguebearer: { targetId: 'p1', isSkip: true },
      alchemist: { mode: 'SUSTAIN', targetId: 'p3' },
      bodyguard: { targetId: 'p2' }, // [p3, p2] blocked by sustain
      seer: { targetId: 'p3' }, // [p4, p3] must NOT get hop 2
    });
    expect(resSustained.nextState.players.find((p) => p.id === 'p3')?.isInfected).toBe(false);
    expect(resSustained.nextState.players.find((p) => p.id === 'p4')?.isInfected).toBe(false);
    expect(resSustained.nextState.plagueLastNightInfectedIds).toEqual([]);

    // Subcase B: B (p3) is already dead
    const stateDeadBridge = createInitialGameState(makePlayers(10), [
      'plaguebearer', // p1
      'villager', // p2 (A, infected)
      'bodyguard', // p3 (B, dead)
      'seer', // p4 (C)
      'werewolf', // p5
      'villager', // p6
      'villager', // p7
      'villager', // p8
      'villager', // p9
      'villager', // p10
    ]);
    stateDeadBridge.players[1].isInfected = true;
    stateDeadBridge.players[2].isAlive = false;

    const resDeadBridge = resolveNight(stateDeadBridge, {
      plaguebearer: { targetId: 'p1', isSkip: true },
      bodyguard: { targetId: 'p2' },
      seer: { targetId: 'p3' },
    });
    expect(resDeadBridge.nextState.players.find((p) => p.id === 'p3')?.isInfected).toBe(false);
    expect(resDeadBridge.nextState.players.find((p) => p.id === 'p4')?.isInfected).toBe(false);
    expect(resDeadBridge.nextState.plagueLastNightInfectedIds).toEqual([]);
  });

  it('enforces 1-wolf-per-night cap across hop 1 and hop 2 on >=10 player tables', () => {
    const state = createInitialGameState(makePlayers(10), [
      'plaguebearer', // p1
      'villager', // p2 (A, infected)
      'werewolf', // p3 (B, wolf #1, lower seatIndex)
      'white_wolf', // p4 (C, wolf #2)
      'villager', // p5
      'villager', // p6
      'villager', // p7
      'villager', // p8
      'villager', // p9
      'villager', // p10
    ]);
    state.roundNumber = 2; // even night for white_wolf
    state.players[1].isInfected = true;

    const { nextState } = resolveNight(state, {
      plaguebearer: { targetId: 'p1', isSkip: true },
      wolfPack: { targets: ['p2'] }, // p2 infected -> hop 1 infects p3 (werewolf)
      whiteWolf: { targetId: 'p3' }, // [p4, p3] -> hop 2 touches p4 (white_wolf), MUST be capped!
    });

    expect(nextState.players.find((p) => p.id === 'p3')?.isInfected).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p4')?.isInfected).toBe(false);
  });

  it('tracks plagueLastNightInfectedIds, resets when none occur, and clears on pre-awaken death or Pestilence awaken', () => {
    // 1. Direct + spread recorded (excluding self)
    const state = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'villager', // p2
      'bodyguard', // p3
      'werewolf', // p4
      'seer', // p5
      'villager', // p6
    ]);

    const night1 = resolveNight(state, {
      plaguebearer: { targetId: 'p2' },
      bodyguard: { targetId: 'p2' },
    });
    expect(night1.nextState.plagueLastNightInfectedIds?.slice().sort()).toEqual(['p2', 'p3']);

    // 2. Resets to [] when no new infections occur
    const night2 = resolveNight(night1.nextState, {
      plaguebearer: { targetId: 'p1', isSkip: true },
    });
    expect(night2.nextState.plagueLastNightInfectedIds).toEqual([]);

    // 3. Clears to [] on pre-awaken PB death (no doppelganger inheritance)
    const stateDeath = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'villager', // p2
      'bodyguard', // p3
      'werewolf', // p4
      'seer', // p5
      'villager', // p6
    ]);
    stateDeath.plagueLastNightInfectedIds = ['p2'];
    const deathRes = resolveNight(stateDeath, {
      plaguebearer: { targetId: 'p2' },
      wolfPack: { targets: ['p1'] },
    });
    expect(deathRes.nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(false);
    expect(deathRes.nextState.plagueLastNightInfectedIds).toEqual([]);

    // 4. Clears to [] when Pestilence awakens
    const stateAwaken = createInitialGameState(makePlayers(6), [
      'plaguebearer', // p1
      'werewolf', // p2
      'seer', // p3
      'bodyguard', // p4
      'witch', // p5
      'villager', // p6
    ]);
    stateAwaken.players[1].isInfected = true;
    stateAwaken.players[2].isInfected = true;
    stateAwaken.players[3].isInfected = true;
    stateAwaken.players[4].isInfected = true;
    stateAwaken.plagueLastNightInfectedIds = ['p4'];
    const awakenRes = resolveNight(stateAwaken, {
      plaguebearer: { targetId: 'p6' },
    });
    expect(awakenRes.nextState.pestilenceAwakened).toBe(true);
    expect(awakenRes.nextState.plagueLastNightInfectedIds).toEqual([]);
  });
});
