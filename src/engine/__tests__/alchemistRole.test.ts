import { describe, expect, it } from 'bun:test';
import {
  createInitialGameState,
  DEFAULT_ROOM_SETTINGS,
  executeNightPhase,
  resolveDelayedDayDeaths,
} from '../gameEngine';
import { applyAndValidateNightAction, NightActionValidationError } from '../nightActionValidator';
import { resolveNight } from '../nightResolution';
import { ROLES, ROLES_BY_ID } from '../roles';
import { generateNightTurnPlan } from '../turnPlan';
import { formatMatchEventText } from '../matchLogFormatter';
import type { GameState, NightActions } from '../types';

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    name: `Player ${idx + 1}`,
    seatIndex: idx,
  }));
}

function makeBaseState(roles: string[], settingsOverride = {}): GameState {
  const state = createInitialGameState(makePlayers(roles.length), roles, settingsOverride);
  state.phase = 'NIGHT';
  return state;
}

describe('Engine - Alchemist (Luyện đan sư) Role #48', () => {
  it('registers role #48 with exact metadata and 1-1-1 initial flags', () => {
    expect(ROLES.length).toBeGreaterThanOrEqual(48);
    const alch = ROLES_BY_ID['alchemist'];
    expect(alch).toBeDefined();
    expect(alch.nameVi).toBe('Luyện đan sư');
    expect(alch.nameEn).toBe('Alchemist');
    expect(alch.pack).toBe('DEDUCTION');
    expect(alch.faction).toBe('VILLAGER');
    expect(alch.seerResult).toBe('VILLAGER');
    expect(alch.balanceWeight).toBe(4);
    expect(alch.infoScore).toBe(2);
    expect(alch.wakeFrequency).toBe('EVERY_NIGHT');
    expect(alch.wakePriority).toBe(51);
    expect(alch.audioKey).toBe('night_alchemist');
    expect(alch.implementedInEngine).toBe(true);
    expect(alch.playableInUI).toBe(true);
    expect(alch.multiDeviceOnly).toBe(false);
    expect(alch.shortDesc.length).toBeLessThanOrEqual(160);

    const state = makeBaseState(['alchemist', 'werewolf', 'werewolf', 'seer', 'villager', 'villager']);
    expect(state.alchemistCleanseUsed).toBe(false);
    expect(state.alchemistSustainUsed).toBe(false);
    expect(state.alchemistPoisonUsed).toBe(false);
    expect(state.alchemistCleanseResult).toBeNull();
  });

  it('includes alchemist turn at priority 51 and marks fake when dead or all 3 pills used', () => {
    const state = makeBaseState(['alchemist', 'werewolf', 'witch', 'seer', 'villager', 'villager']);
    const plan = generateNightTurnPlan(state);
    const turn = plan.find((t) => t.turnKey === 'alchemist');
    expect(turn).toBeDefined();
    expect(turn?.priority).toBe(51);
    expect(turn?.isFake).toBe(false);
    expect(turn?.canAct).toBe(true);
    expect(turn?.audioKey).toBe('night_alchemist');

    // All 3 pills used -> fake turn
    state.alchemistCleanseUsed = true;
    state.alchemistSustainUsed = true;
    state.alchemistPoisonUsed = true;
    const fakePlan = generateNightTurnPlan(state);
    const fakeTurn = fakePlan.find((t) => t.turnKey === 'alchemist');
    expect(fakeTurn?.isFake).toBe(true);
    expect(fakeTurn?.canAct).toBe(false);
  });

  it('CLEANSE removes all 7 real debuffs + delayed death, reports hadDebuff, cannot be used twice, and does not cure plaguebearer self', () => {
    const state = makeBaseState([
      'alchemist',
      'plaguebearer',
      'werewolf',
      'witch',
      'villager',
      'villager',
    ]);
    const target = state.players.find((p) => p.id === 'p5')!;
    target.isMuted = true;
    state.mutedPlayerId = target.id;
    target.isDoused = true;
    target.isInfected = true;
    target.isEnchanted = true;
    target.isCultMember = true;
    target.infectedWithTetanus = true;
    target.tetanusInfectionRound = 1;
    target.toughGuyBittenNight = 1;
    target.delayedDeathDay = 1;
    target.delayedDeathCause = 'ALCHEMIST_POISON';

    const { nextState } = executeNightPhase(state, {
      alchemist: { mode: 'CLEANSE', targetId: 'p5' },
    });

    const cleansed = nextState.players.find((p) => p.id === 'p5')!;
    expect(nextState.alchemistCleanseUsed).toBe(true);
    expect(nextState.alchemistCleanseResult).toEqual({ targetId: 'p5', hadDebuff: true });
    expect(cleansed.isMuted).toBe(false);
    expect(nextState.mutedPlayerId).toBeNull();
    expect(cleansed.isDoused).toBe(false);
    expect(cleansed.isInfected).toBe(false);
    expect(cleansed.isEnchanted).toBe(false);
    expect(cleansed.isCultMember).toBe(false);
    expect(cleansed.infectedWithTetanus).toBe(false);
    expect(cleansed.toughGuyBittenNight).toBeNull();
    expect(cleansed.delayedDeathDay).toBeNull();
    expect(cleansed.delayedDeathCause).toBeNull();

    // Cannot use CLEANSE twice
    const acc: NightActions = {};
    expect(() =>
      applyAndValidateNightAction({
        gameState: nextState,
        settings: nextState.settings,
        accumulator: acc,
        playerId: 'p1',
        turnKey: 'alchemist',
        action: { mode: 'CLEANSE', targetId: 'p6' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    // Cleanse on clean target -> hadDebuff: false
    const cleanState = makeBaseState(['alchemist', 'werewolf', 'werewolf', 'seer', 'villager', 'villager']);
    const cleanRes = executeNightPhase(cleanState, {
      alchemist: { mode: 'CLEANSE', targetId: 'p5' },
    });
    expect(cleanRes.nextState.alchemistCleanseResult).toEqual({ targetId: 'p5', hadDebuff: false });

    // Cleanse on plaguebearer self -> does NOT cure plaguebearer's own isInfected
    const pbState = makeBaseState(['alchemist', 'plaguebearer', 'werewolf', 'seer', 'villager', 'villager']);
    const pbRes = executeNightPhase(pbState, {
      alchemist: { mode: 'CLEANSE', targetId: 'p2' },
    });
    const pbAfter = pbRes.nextState.players.find((p) => p.id === 'p2')!;
    expect(pbAfter.isInfected).toBe(true);
    expect(pbRes.nextState.alchemistCleanseResult).toEqual({ targetId: 'p2', hadDebuff: false });
  });

  it('SUSTAIN blocks new debuffs tonight and defers wolf/witch/vigilante kills into SUSTAINED_FATAL', () => {
    const state = makeBaseState([
      'alchemist',
      'werewolf',
      'witch',
      'spellcaster',
      'arsonist',
      'villager',
      'pied_piper',
      'cult_leader',
    ]);
    const res = resolveNight(state, {
      alchemist: { mode: 'SUSTAIN', targetId: 'p6' },
      wolfPack: { targets: ['p6'] },
      witch: { poisonTargetId: 'p6' },
      spellcaster: { targetId: 'p6' },
      arsonist: { mode: 'DOUSE', targetIds: ['p6'] },
      piedPiper: { targetIds: ['p6'] },
      cultLeader: { targetId: 'p6' },
    });
    const p6 = res.nextState.players.find((p) => p.id === 'p6')!;
    expect(res.nextState.alchemistSustainUsed).toBe(true);
    expect(p6.isAlive).toBe(true);
    expect(p6.isMuted).toBe(false);
    expect(p6.isDoused).toBe(false);
    expect(Boolean(p6.isEnchanted)).toBe(false);
    expect(Boolean(p6.isCultMember)).toBe(false);
    expect(p6.delayedDeathDay).toBe(1);
    expect(p6.delayedDeathCause).toBe('SUSTAINED_FATAL');
  });

  it('SUSTAIN defers vigilante kill, but does NOT block arsonist burn or pestilence kill', () => {
    const vigState = makeBaseState([
      'alchemist',
      'vigilante',
      'werewolf',
      'seer',
      'villager',
      'villager',
    ]);
    const vigRes = resolveNight(vigState, {
      alchemist: { mode: 'SUSTAIN', targetId: 'p5' },
      vigilante: { targetId: 'p5' },
    });
    const vigTarget = vigRes.nextState.players.find((p) => p.id === 'p5')!;
    expect(vigTarget.isAlive).toBe(true);
    expect(vigTarget.delayedDeathDay).toBe(1);
    expect(vigTarget.delayedDeathCause).toBe('SUSTAINED_FATAL');

    const arsoState = makeBaseState([
      'alchemist',
      'arsonist',
      'werewolf',
      'seer',
      'villager',
      'villager',
    ]);
    arsoState.players.find((p) => p.id === 'p5')!.isDoused = true;
    const arsoRes = resolveNight(arsoState, {
      alchemist: { mode: 'SUSTAIN', targetId: 'p5' },
      arsonist: { mode: 'IGNITE' },
    });
    expect(arsoRes.nextState.players.find((p) => p.id === 'p5')!.isAlive).toBe(false);

    const pestState = makeBaseState([
      'alchemist',
      'plaguebearer',
      'werewolf',
      'seer',
      'villager',
      'villager',
    ]);
    pestState.pestilenceAwakened = true;
    const pestRes = resolveNight(pestState, {
      alchemist: { mode: 'SUSTAIN', targetId: 'p5' },
      plaguebearer: { targetId: 'p5' },
    });
    expect(pestRes.nextState.players.find((p) => p.id === 'p5')!.isAlive).toBe(false);
  });

  it('POISON schedules ALCHEMIST_POISON, is blocked by CLEANSE, is ignored by Pestilence, and cleared if victim dies at night', () => {
    const state = makeBaseState(['alchemist', 'werewolf', 'werewolf', 'seer', 'villager', 'villager']);
    const res = resolveNight(state, {
      alchemist: { mode: 'POISON', targetId: 'p2' },
    });
    const wolf = res.nextState.players.find((p) => p.id === 'p2')!;
    expect(res.nextState.alchemistPoisonUsed).toBe(true);
    expect(wolf.isAlive).toBe(true);
    expect(wolf.delayedDeathDay).toBe(1);
    expect(wolf.delayedDeathCause).toBe('ALCHEMIST_POISON');

    // Pestilence immune to poison
    const pestState = makeBaseState([
      'alchemist',
      'plaguebearer',
      'werewolf',
      'seer',
      'villager',
      'villager',
    ]);
    pestState.pestilenceAwakened = true;
    const pestRes = resolveNight(pestState, {
      alchemist: { mode: 'POISON', targetId: 'p2' },
    });
    const pb = pestRes.nextState.players.find((p) => p.id === 'p2')!;
    expect(pestRes.nextState.alchemistPoisonUsed).toBe(true);
    expect(pb.delayedDeathDay ?? null).toBeNull();

    // Victim dies at night -> delayedDeathDay cleared, pill still consumed
    const killState = makeBaseState(['alchemist', 'werewolf', 'werewolf', 'seer', 'villager', 'villager']);
    const killRes = resolveNight(killState, {
      alchemist: { mode: 'POISON', targetId: 'p5' },
      wolfPack: { targets: ['p5'] },
    });
    const victim = killRes.nextState.players.find((p) => p.id === 'p5')!;
    expect(killRes.nextState.alchemistPoisonUsed).toBe(true);
    expect(victim.isAlive).toBe(false);
    expect(victim.delayedDeathDay).toBeNull();
    expect(victim.delayedDeathCause).toBeNull();

    // CLEANSE clears an existing ALCHEMIST_POISON before vote
    const cleanseRes = resolveNight(
      {
        ...res.nextState,
        roundNumber: 2,
        alchemistCleanseUsed: false,
      },
      {
        alchemist: { mode: 'CLEANSE', targetId: 'p2' },
      }
    );
    expect(cleanseRes.nextState.players.find((p) => p.id === 'p2')!.delayedDeathDay).toBeNull();
    expect(cleanseRes.nextState.alchemistCleanseResult?.hadDebuff).toBe(true);
  });

  it('resolveDelayedDayDeaths kills victims before vote and triggers elder village power strip', () => {
    const state = makeBaseState(['alchemist', 'elder', 'werewolf', 'seer', 'villager', 'villager']);
    const nightRes = resolveNight(state, {
      alchemist: { mode: 'POISON', targetId: 'p2' },
    });
    expect(nightRes.nextState.players.find((p) => p.id === 'p2')!.isAlive).toBe(true);

    const dayRes = resolveDelayedDayDeaths(nightRes.nextState);
    expect(dayRes.deadPlayerIds).toContain('p2');
    expect(dayRes.state.players.find((p) => p.id === 'p2')!.isAlive).toBe(false);
    expect(dayRes.state.villagePowerStripped).toBe(true);
    expect(dayRes.logs.length).toBeGreaterThan(0);

    const delayedEvt = dayRes.state.eventLog.find((e) => e.actionType === 'DELAYED_DEATH');
    expect(delayedEvt).toBeDefined();
    expect(formatMatchEventText(delayedEvt!, { mode: 'PUBLIC' })).toContain('Độc Đan');
  });

  it('respects transporter swap and allowWitchSelfHeal=false', () => {
    const state = makeBaseState([
      'alchemist',
      'transporter',
      'werewolf',
      'seer',
      'villager',
      'villager',
    ]);
    const swapRes = resolveNight(state, {
      transporter: { target1: 'p5', target2: 'p6' },
      alchemist: { mode: 'POISON', targetId: 'p5' },
    });
    expect(swapRes.nextState.players.find((p) => p.id === 'p5')!.delayedDeathDay ?? null).toBeNull();
    expect(swapRes.nextState.players.find((p) => p.id === 'p6')!.delayedDeathDay).toBe(1);

    // allowWitchSelfHeal: false rejects self SUSTAIN and self POISON is always disallowed
    const noSelfState = makeBaseState(
      ['alchemist', 'werewolf', 'werewolf', 'seer', 'villager', 'villager'],
      { ...DEFAULT_ROOM_SETTINGS, allowWitchSelfHeal: false }
    );
    expect(() =>
      applyAndValidateNightAction({
        gameState: noSelfState,
        settings: noSelfState.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'alchemist',
        action: { mode: 'SUSTAIN', targetId: 'p1' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);

    expect(() =>
      applyAndValidateNightAction({
        gameState: noSelfState,
        settings: noSelfState.settings,
        accumulator: {},
        playerId: 'p1',
        turnKey: 'alchemist',
        action: { mode: 'POISON', targetId: 'p1' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);
  });
});
