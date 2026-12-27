import { describe, expect, it } from 'bun:test';
import { createInitialGameState, executeDayVote, type PlayerSetupInput } from '../gameEngine';
import { buildPublicTimeline } from '../matchLog';
import { applyAndValidateNightAction, NightActionValidationError } from '../nightActionValidator';
import { getWitchVictimsPreview, resolveNight } from '../nightResolution';
import { getNightTurnSkipPolicy } from '../nightTurnPolicy';
import { ROLES_BY_ID } from '../roles';
import { searchRoles } from '../roleSearch';
import { getRoleRelation } from '../roleSynergies';
import { generateNightTurnPlan } from '../turnPlan';
import type { GameState, NightActions } from '../types';

function makePlayers(count: number): PlayerSetupInput[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Người ${i + 1}`,
    seatIndex: i,
  }));
}

function makeBaseState(rawRoles: string[], roundNumber = 2): GameState {
  const roles = rawRoles.length < 6 ? [...rawRoles, 'villager'] : rawRoles;
  const state = createInitialGameState(makePlayers(roles.length), roles, {
    revealOnDeath: false,
    firstNightNoKill: false,
  });
  state.roundNumber = roundNumber;
  state.phase = 'NIGHT';
  return state;
}

describe('Engine - Kỵ Sĩ Đêm (night_rider)', () => {
  it('registry, search aliases, synergies, turnPlan, and skip policy match approved v5 spec', () => {
    const def = ROLES_BY_ID['night_rider'];
    expect(def).toBeDefined();
    expect(def.nameVi).toBe('Kỵ Sĩ Đêm');
    expect(def.nameEn).toBe('Night Rider');
    expect(def.pack).toBe('DEDUCTION');
    expect(def.faction).toBe('VILLAGER');
    expect(def.seerResult).toBe('VILLAGER');
    expect(def.balanceWeight).toBe(3);
    expect(def.infoScore).toBe(0);
    expect(def.wakeFrequency).toBe('EVERY_NIGHT');
    expect(def.wakePriority).toBe(21);
    expect(def.audioKey).toBe('night_night_rider');
    expect(def.implementedInEngine).toBe(true);
    expect(def.playableInUI).toBe(true);

    // Search aliases
    expect(searchRoles(undefined, 'kỵ sĩ đêm').some((r) => r.role.id === 'night_rider')).toBe(true);
    expect(searchRoles(undefined, 'bứt tốc').some((r) => r.role.id === 'night_rider')).toBe(true);
    expect(searchRoles(undefined, 'băng qua nhà').some((r) => r.role.id === 'night_rider')).toBe(true);

    // Synergies
    const synTargets = getRoleRelation('night_rider').synergies.map((s) => s.targetRoleId);
    expect(synTargets).toEqual(
      expect.arrayContaining(['bodyguard', 'witch', 'bear_tamer', 'fox', 'lycan'])
    );

    // Turn plan & mandatory no-skip policy
    const state = makeBaseState(['night_rider', 'bodyguard', 'villager', 'villager', 'werewolf']);
    const plan = generateNightTurnPlan(state);
    const nrTurn = plan.find((t) => t.turnKey === 'night_rider');
    expect(nrTurn).toBeDefined();
    expect(nrTurn?.priority).toBe(21);
    expect(nrTurn?.isFake).toBe(false);
    expect(nrTurn?.canAct).toBe(true);
    expect(getNightTurnSkipPolicy('night_rider').canSkip).toBe(false);
    expect(getNightTurnSkipPolicy('night_night_rider').canSkip).toBe(false);
  });

  it('direct bite 1 consumes boost (survives, no public log, locks patrol next night)', () => {
    const state = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'werewolf']);
    const { nextState, output } = resolveNight(state, {
      night_rider: { steerDirection: 'RIGHT' },
      wolfPack: { targets: ['p2'] },
    });

    const nr = nextState.players.find((p) => p.id === 'p2')!;
    expect(nr.isAlive).toBe(true);
    expect(nr.nightRiderBoostUsed).toBe(true);
    expect(nr.nightRiderSteerDirection).toBe('RIGHT');
    expect(output.newDeaths).toHaveLength(0);

    // Secret boost event recorded, NO public announcement of night_rider or boost
    const boostEvt = output.events.find((e) => e.type === 'NIGHT_RIDER_BOOST_BLOCK');
    expect(boostEvt).toBeDefined();
    expect(boostEvt?.isPublic).toBe(false);
    const publicLog = buildPublicTimeline(nextState);
    expect(publicLog.some((item) => item.text.includes('Kỵ Sĩ Đêm'))).toBe(false);
    expect(publicLog.some((item) => item.text.includes('Bứt Tốc'))).toBe(false);

    // Next night validator locks patrol once boost is used
    const acc: NightActions = {};
    expect(() =>
      applyAndValidateNightAction({
        gameState: nextState,
        settings: nextState.settings,
        accumulator: acc,
        playerId: 'p2',
        turnKey: 'night_rider',
        action: { steerDirection: 'LEFT', patrolTargetId: 'p1' },
        mode: 'MULTI_DEVICE',
      })
    ).toThrow(NightActionValidationError);
  });

  it('direct bite 2 kills + triggers LEFT/RIGHT steer kill (NIGHT_RIDER_CRUSH, no public role reveal)', () => {
    // Seating: p1(LEFT of p2), p2(night_rider), p3(RIGHT of p2), p4(villager), p5(werewolf)
    const state = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'werewolf']);
    state.players[1].nightRiderBoostUsed = true;

    const { nextState, output } = resolveNight(state, {
      night_rider: { steerDirection: 'LEFT' },
      wolfPack: { targets: ['p2'] },
    });

    expect(nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(false);
    expect(nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);

    const crushDeath = output.newDeaths.find((d) => d.playerId === 'p1');
    expect(crushDeath?.cause).toBe('NIGHT_RIDER_CRUSH');

    const steerEvt = output.events.find((e) => e.type === 'NIGHT_RIDER_STEER_KILL');
    expect(steerEvt).toBeDefined();
    expect(steerEvt?.isPublic).toBe(false);
    expect(steerEvt?.targetPlayerId).toBe('p1');

    // Public log does not reveal role
    const publicLog = buildPublicTimeline(nextState);
    expect(publicLog.some((item) => item.text.includes('Kỵ Sĩ Đêm'))).toBe(false);
  });

  it('patrol (Băng qua nhà) on missed target still consumes boost; next direct bite kills immediately + triggers steer kill', () => {
    const state = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'werewolf']);

    // Night 2: patrol p4, wolves bite p3 (miss!)
    const n2 = resolveNight(state, {
      night_rider: { steerDirection: 'RIGHT', patrolTargetId: 'p4' },
      wolfPack: { targets: ['p3'] },
    });

    expect(n2.nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(false);
    expect(n2.nextState.players.find((p) => p.id === 'p4')?.isAlive).toBe(true);
    const nrAfterN2 = n2.nextState.players.find((p) => p.id === 'p2')!;
    expect(nrAfterN2.isAlive).toBe(true);
    expect(nrAfterN2.nightRiderBoostUsed).toBe(true);

    // Night 3: direct bite on p2 kills immediately + triggers RIGHT steer kill (p4 is next alive right neighbor since p3 is dead)
    n2.nextState.roundNumber = 3;
    const n3 = resolveNight(n2.nextState, {
      night_rider: { steerDirection: 'RIGHT' },
      wolfPack: { targets: ['p2'] },
    });

    expect(n3.nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(n3.nextState.players.find((p) => p.id === 'p4')?.isAlive).toBe(false);
    expect(n3.output.newDeaths.find((d) => d.playerId === 'p4')?.cause).toBe('NIGHT_RIDER_CRUSH');
  });

  it('patrol (Băng qua nhà) on wolf target redirects bite to Night Rider (target survives, NO steer kill when Night Rider dies)', () => {
    const state = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'werewolf']);
    const { nextState, output } = resolveNight(state, {
      night_rider: { steerDirection: 'LEFT', patrolTargetId: 'p4' },
      wolfPack: { targets: ['p4'] },
    });

    expect(nextState.players.find((p) => p.id === 'p4')?.isAlive).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true); // NO steer kill!
    expect(nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);
    expect(output.events.some((e) => e.type === 'NIGHT_RIDER_INTERCEPT')).toBe(true);
    expect(output.events.some((e) => e.type === 'NIGHT_RIDER_STEER_KILL')).toBe(false);
    expect(output.newDeaths).toHaveLength(1);
    expect(output.newDeaths[0].playerId).toBe('p2');
    expect(output.newDeaths[0].cause).toBe('WOLF_PACK');
  });

  it('Witch CAN see and heal Night Rider when Night Rider intercepts a wolf bite (boost remains used)', () => {
    const state = makeBaseState(['villager', 'night_rider', 'witch', 'villager', 'werewolf']);
    const actions: NightActions = {
      night_rider: { steerDirection: 'LEFT', patrolTargetId: 'p4' },
      wolfPack: { targets: ['p4'] },
      witch: { heal: true, healTargetId: 'p2' },
    };

    // Witch preview shows p2 (Night Rider), not p4
    const preview = getWitchVictimsPreview(state, actions);
    expect(preview).toEqual(['p2']);

    const { nextState, output } = resolveNight(state, actions);
    expect(nextState.players.find((p) => p.id === 'p4')?.isAlive).toBe(true);
    const nr = nextState.players.find((p) => p.id === 'p2')!;
    expect(nr.isAlive).toBe(true);
    expect(nr.nightRiderBoostUsed).toBe(true); // Boost remains used!
    expect(nextState.witchHealUsed).toBe(true);
    expect(output.newDeaths).toHaveLength(0);
  });

  it('Bodyguard shields target before Night Rider intercept triggers', () => {
    const state = makeBaseState(['bodyguard', 'night_rider', 'villager', 'villager', 'werewolf']);
    const { nextState, output } = resolveNight(state, {
      bodyguard: { targetId: 'p4' },
      night_rider: { steerDirection: 'RIGHT', patrolTargetId: 'p4' },
      wolfPack: { targets: ['p4'] },
    });

    expect(nextState.players.find((p) => p.id === 'p4')?.isAlive).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(true);
    // Boost was still consumed by starting the patrol tonight
    expect(nextState.players.find((p) => p.id === 'p2')?.nightRiderBoostUsed).toBe(true);
    expect(output.events.some((e) => e.type === 'NIGHT_RIDER_INTERCEPT')).toBe(false);
    expect(output.newDeaths).toHaveLength(0);
  });

  it('neighbor protected by Bodyguard, Alchemist Sustain, or Pestilence survives NIGHT_RIDER_CRUSH', () => {
    // 1. Bodyguard protects left neighbor p1
    const s1 = makeBaseState(['villager', 'night_rider', 'bodyguard', 'villager', 'werewolf']);
    s1.players[1].nightRiderBoostUsed = true;
    const r1 = resolveNight(s1, {
      bodyguard: { targetId: 'p1' },
      night_rider: { steerDirection: 'LEFT' },
      wolfPack: { targets: ['p2'] },
    });
    expect(r1.nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(r1.nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);

    // 2. Alchemist Sustain protects left neighbor p1
    const s2 = makeBaseState(['villager', 'night_rider', 'alchemist', 'villager', 'werewolf']);
    s2.players[1].nightRiderBoostUsed = true;
    const r2 = resolveNight(s2, {
      alchemist: { mode: 'SUSTAIN', targetId: 'p1' },
      night_rider: { steerDirection: 'LEFT' },
      wolfPack: { targets: ['p2'] },
    });
    expect(r2.nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(r2.nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);

    // 3. Pestilence survives NIGHT_RIDER_CRUSH
    const s3 = makeBaseState(['plaguebearer', 'night_rider', 'villager', 'villager', 'werewolf']);
    s3.pestilenceAwakened = true;
    s3.players[1].nightRiderBoostUsed = true;
    const r3 = resolveNight(s3, {
      night_rider: { steerDirection: 'LEFT' },
      wolfPack: { targets: ['p2'] },
    });
    expect(r3.nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(r3.nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);
  });

  it('non-wolf deaths (lynch, witch poison, white wolf) do NOT trigger steer kill', () => {
    // 1. Lynch
    const sLynch = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'werewolf']);
    sLynch.phase = 'DAY_VOTE';
    sLynch.players[1].nightRiderBoostUsed = true;
    sLynch.players[1].nightRiderSteerDirection = 'LEFT';
    const rLynch = executeDayVote(sLynch, 'p2');
    expect(rLynch.nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(rLynch.nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);
    expect(rLynch.nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);

    // 2. Witch poison
    const sPoison = makeBaseState(['villager', 'night_rider', 'witch', 'villager', 'werewolf']);
    sPoison.players[1].nightRiderBoostUsed = true;
    const rPoison = resolveNight(sPoison, {
      night_rider: { steerDirection: 'LEFT' },
      witch: { poisonTargetId: 'p2' },
    });
    expect(rPoison.nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(rPoison.nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);
    expect(rPoison.nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);

    // 3. White wolf solo assassination (even night)
    const sWw = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'white_wolf'], 2);
    sWw.players[1].nightRiderBoostUsed = true;
    const rWw = resolveNight(sWw, {
      night_rider: { steerDirection: 'LEFT' },
      whiteWolf: { targetId: 'p2' },
    });
    expect(rWw.nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(rWw.nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);
    expect(rWw.nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);
  });

  it('Elder curse strips Night Rider powers (boost, patrol, steer kill, fake turn)', () => {
    const state = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'werewolf']);
    state.villagePowerStripped = true;

    const turn = generateNightTurnPlan(state).find((t) => t.turnKey === 'night_rider');
    expect(turn?.isFake).toBe(true);
    expect(turn?.canAct).toBe(false);

    // Patrol ignored and boost does not save from direct bite, nor trigger steer kill
    const { nextState, output } = resolveNight(state, {
      night_rider: { steerDirection: 'LEFT', patrolTargetId: 'p4' },
      wolfPack: { targets: ['p2'] },
    });
    expect(nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(false);
    expect(nextState.players.find((p) => p.id === 'p1')?.isAlive).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);
    expect(output.events.some((e) => e.type === 'NIGHT_RIDER_BOOST_BLOCK')).toBe(false);
    expect(output.events.some((e) => e.type === 'NIGHT_RIDER_STEER_KILL')).toBe(false);
  });

  it('Plaguebearer spreads through Night Rider patrol interaction', () => {
    const state = makeBaseState(['villager', 'night_rider', 'plaguebearer', 'villager', 'werewolf']);
    state.players[2].isInfected = true;
    state.players[3].isInfected = true;

    const { nextState } = resolveNight(state, {
      night_rider: { steerDirection: 'LEFT', patrolTargetId: 'p4' },
      plaguebearer: { targetId: 'p1' },
      wolfPack: { isSkip: true },
    });

    // Night Rider patrolled infected p4 -> Night Rider becomes infected!
    expect(nextState.players.find((p) => p.id === 'p2')?.isInfected).toBe(true);
  });

  it('Madman fake night_rider action validates cleanly and does not affect real game', () => {
    const state = makeBaseState(['villager', 'madman', 'villager', 'villager', 'werewolf']);
    state.players[1].madmanState = { fakeRoleId: 'night_rider', noiseSeed: 7 };

    const acc: NightActions = {};
    applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: acc,
      playerId: 'p2',
      turnKey: 'night_rider',
      action: { steerDirection: 'RIGHT', patrolTargetId: 'p4' },
      mode: 'MULTI_DEVICE',
    });

    const { nextState, output } = resolveNight(state, {
      ...acc,
      wolfPack: { targets: ['p4'] },
    });

    // p4 still dies because madman's patrol is fake
    expect(nextState.players.find((p) => p.id === 'p4')?.isAlive).toBe(false);
    expect(nextState.players.find((p) => p.id === 'p2')?.isAlive).toBe(true);
    expect(nextState.players.find((p) => p.id === 'p2')?.madmanState?.nightRiderBoostUsed).toBe(true);
    expect(output.events.some((e) => e.type === 'NIGHT_RIDER_INTERCEPT')).toBe(false);
  });

  it('timeout/skip fallback keeps previous steer direction or LEFT with no patrol', () => {
    const state = makeBaseState(['villager', 'night_rider', 'villager', 'villager', 'werewolf']);
    state.players[1].nightRiderSteerDirection = 'RIGHT';

    const acc: NightActions = {};
    applyAndValidateNightAction({
      gameState: state,
      settings: state.settings,
      accumulator: acc,
      playerId: 'p2',
      turnKey: 'night_rider',
      action: { isSkip: true },
      mode: 'MULTI_DEVICE',
    });

    expect(acc.night_rider).toEqual({
      steerDirection: 'RIGHT',
      patrolTargetId: null,
      isSkip: true,
    });
  });
});
