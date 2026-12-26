import { describe, expect, it } from 'bun:test';
import {
  applyLastEchoChoice,
  applySeanceAnswer,
  applySeancePickQuestion,
  castDayVote,
  createInitialDayState,
  createInitialLunarState,
  drawLunarEventIfNeeded,
  executeDayVote,
  executeEmergencyEliminate,
  generateNightTurnPlan,
  getEffectiveVoterWeight,
  getWitchVictimsPreview,
  LUNAR_EVENT_CATALOG,
  pickRetributionTarget,
  resetDayLunarFlagsOnNightStart,
  resolveLastEchoTimeout,
  resolveNight,
  resolveRetributionTimeout,
  resolveSeanceTimeout,
  SEANCE_QUESTIONS,
  shouldDrawLunarEvent,
  submitNightmarePoint,
  submitRetributionGuarantee,
  tallyDayVotes,
  tallyRunoffVotes,
} from '../index';
import type { GameState, LunarEventId } from '../types';
import { DEFAULT_ROOM_SETTINGS } from '../gameEngine';
import { ROLES_BY_ID } from '../roles';
import { createTestGame } from './testHelpers';

function makeLunarGame(
  roles: string[] = ['werewolf', 'werewolf', 'seer', 'bodyguard', 'witch', 'villager', 'villager', 'villager'],
  roundNumber = 2,
  overrides: Partial<GameState['settings']> = {}
): GameState {
  const game = createTestGame(roles, {
    lunarEventsEnabled: true,
    lunarEventCadence: 'EVERY_DAY',
    lunarAllowSpiritism: true,
    ...overrides,
  });
  game.roundNumber = roundNumber;
  game.phase = 'DAY_DISCUSS';
  game.dayState = createInitialDayState();
  return game;
}

describe('Engine - Lunar Events (Wave 1A)', () => {
  it('shouldDrawLunarEvent respects enabled, roundNumber >= 2, and cadence', () => {
    const disabled = makeLunarGame(undefined, 2, { lunarEventsEnabled: false });
    expect(shouldDrawLunarEvent(disabled)).toBe(false);

    const day1 = makeLunarGame(undefined, 1, { lunarEventCadence: 'EVERY_DAY' });
    expect(shouldDrawLunarEvent(day1)).toBe(false);

    const altDay2 = makeLunarGame(undefined, 2, { lunarEventCadence: 'ALTERNATE_DAYS' });
    expect(shouldDrawLunarEvent(altDay2)).toBe(true);

    const altDay3 = makeLunarGame(undefined, 3, { lunarEventCadence: 'ALTERNATE_DAYS' });
    expect(shouldDrawLunarEvent(altDay3)).toBe(false);

    const everyDay3 = makeLunarGame(undefined, 3, { lunarEventCadence: 'EVERY_DAY' });
    expect(shouldDrawLunarEvent(everyDay3)).toBe(true);
  });

  it('transitions penaltyVotesNextDay -> todayPenaltyVotes on Day >= 2 even when no lunar event is drawn', () => {
    const game = makeLunarGame(undefined, 3, { lunarEventCadence: 'ALTERNATE_DAYS' });
    game.lunarState!.penaltyVotesNextDay = { p6: 2 };

    const next = drawLunarEventIfNeeded(game, 42, 'MULTI_DEVICE');
    expect(next.lunarState!.todayPenaltyVotes).toEqual({ p6: 2 });
    expect(next.lunarState!.penaltyVotesNextDay).toEqual({});
    expect(next.lunarState!.currentDayEvent).toBeNull();
  });

  it('dawns_guarantee excludes Drunk with non-Villager drunkRealRoleId and picks valid pair', () => {
    const game = makeLunarGame(
      ['werewolf', 'werewolf', 'drunk', 'villager', 'villager', 'villager'],
      2
    );
    // p3 is drunk with werewolf real role -> excluded from guaranteed Villager
    game.players[2].drunkRealRoleId = 'werewolf';
    // Exclude all other events so dawns_guarantee is guaranteed to be drawn
    game.lunarState!.usedEventIds = [
      'midnight_echo',
      'neighbors_fury',
      'flash_trial',
      'open_ballot',
      'blood_oath',
      'blood_moon',
      'silver_shield',
      'misty_moon',
      'mirror_moon',
      'last_echo',
      'seance',
      'miracle',
      'sleepwalker',
      'executioner',
      'total_mistrust',
      'euphoria',
      'heads_or_tails',
      'retribution',
      'nightmare',
    ];

    const drawn = drawLunarEventIfNeeded(game, 7, 'SINGLE_DEVICE');
    expect(drawn.lunarState!.currentDayEvent?.eventId).toBe('dawns_guarantee');
    const detail = drawn.lunarState!.currentDayEvent!.detailLineVi;
    // At least one of the two named players must be a true villager (p4, p5, or p6)
    const trueVillagerNames = [game.players[3].name, game.players[4].name, game.players[5].name];
    const mentionsTrueVillager = trueVillagerNames.some((name) => detail.includes(`[${name}]`));
    expect(mentionsTrueVillager).toBe(true);

    // If ALL villagers are drunk-with-werewolf-real-role, dawns_guarantee is NOT eligible
    const noTrueVillager = makeLunarGame(
      ['werewolf', 'werewolf', 'drunk', 'sorcerer', 'minion', 'tanner'],
      2
    );
    noTrueVillager.players[2].drunkRealRoleId = 'werewolf';
    noTrueVillager.lunarState!.usedEventIds = [
      'midnight_echo',
      'neighbors_fury',
      'flash_trial',
      'open_ballot',
      'blood_oath',
      'blood_moon',
      'silver_shield',
      'misty_moon',
      'mirror_moon',
      'last_echo',
      'seance',
      'miracle',
      'sleepwalker',
      'executioner',
      'total_mistrust',
      'euphoria',
      'heads_or_tails',
      'retribution',
      'nightmare',
    ];
    const notDrawn = drawLunarEventIfNeeded(noTrueVillager, 7, 'SINGLE_DEVICE');
    // Pool was empty -> reset usedEventIds -> drew one of the other eligible events (not dawns_guarantee)
    expect(notDrawn.lunarState!.currentDayEvent?.eventId).not.toBe('dawns_guarantee');
  });

  it('draws all 12 events when guards are satisfied and resets pool keeping last_echo excluded', () => {
    const allIds: LunarEventId[] = [
      'dawns_guarantee',
      'midnight_echo',
      'neighbors_fury',
      'flash_trial',
      'open_ballot',
      'blood_oath',
      'blood_moon',
      'silver_shield',
      'misty_moon',
      'mirror_moon',
      'last_echo',
      'seance',
      'miracle',
      'sleepwalker',
      'executioner',
      'total_mistrust',
      'euphoria',
      'heads_or_tails',
      'retribution',
      'nightmare',
    ];

    for (const targetId of allIds) {
      const game = makeLunarGame(
        ['werewolf', 'werewolf', 'seer', 'bodyguard', 'witch', 'villager', 'villager', 'villager'],
        2,
        { revealOnDeath: true, lunarAllowSpiritism: true }
      );
      game.deaths.push({
        playerId: 'p8',
        name: 'P8',
        roleId: 'villager',
        faction: 'VILLAGER',
        cause: 'WOLF_PACK',
        roundNumber: 2,
      });
      game.players[7].isAlive = false;
      // 7 living players (p1..p7) >= 7, seer alive, bodyguard alive, death in round 2
      game.lunarState!.usedEventIds = allIds.filter((id) => id !== targetId);

      const drawn = drawLunarEventIfNeeded(game, 42, 'MULTI_DEVICE');
      expect(drawn.lunarState!.currentDayEvent?.eventId).toBe(targetId);
    }

    // Pool exhaustion with lastEchoPermanentActive = true keeps last_echo excluded
    const exhausted = makeLunarGame(undefined, 2);
    exhausted.lunarState!.lastEchoPermanentActive = true;
    exhausted.lunarState!.usedEventIds = [...allIds];
    const afterReset = drawLunarEventIfNeeded(exhausted, 42, 'SINGLE_DEVICE');
    expect(afterReset.lunarState!.currentDayEvent?.eventId).not.toBe('last_echo');
    expect(afterReset.lunarState!.usedEventIds).toContain('last_echo');
  });

  it('Blood Moon + Wolf Cub double kill caps at 2 targets and clears both flags after night', () => {
    const game = makeLunarGame(
      ['werewolf', 'wolf_cub', 'seer', 'bodyguard', 'witch', 'villager', 'villager', 'villager'],
      2
    );
    game.wolfCubDoubleKillNextNight = true;
    game.lunarState!.wolfDoubleKillTonight = true;
    game.lunarState!.bloodMoonRevealTonight = true;

    const plan = generateNightTurnPlan(game);
    const wolfStep = plan.find((s) => s.turnKey === 'wolf_pack');
    expect(wolfStep?.maxTargets).toBe(2);

    const preview = getWitchVictimsPreview(game, {
      wolfPack: { targets: ['p6', 'p7', 'p8'] },
    });
    expect(preview).toEqual(['p6', 'p7']);

    const { nextState, output } = resolveNight(game, {
      wolfPack: { targets: ['p6', 'p7', 'p8'] },
    });
    expect(output.newDeaths.map((d) => d.playerId)).toEqual(['p6', 'p7']);
    expect(nextState.wolfCubDoubleKillNextNight).toBe(false);
    expect(nextState.lunarState!.wolfDoubleKillTonight).toBe(false);
    expect(nextState.lunarState!.bloodMoonRevealTonight).toBe(false);
    expect(nextState.lunarState!.bloodMoonRevealedPlayerIds).toEqual(['p6', 'p7']);

    const deathEvents = output.events.filter((e) => e.type === 'DEATH');
    expect(deathEvents.every((e) => e.isPublic === true)).toBe(true);

    const dawnEvt = nextState.eventLog.find((e) => e.actionType === 'DAWN_SUMMARY');
    expect(dawnEvt?.metadata?.dawnDeaths?.every((d) => d.forceReveal === true)).toBe(true);
  });

  it('Silver Shield allows Bodyguard to protect the same player two nights in a row', () => {
    const game = makeLunarGame(
      ['werewolf', 'seer', 'bodyguard', 'witch', 'villager', 'villager'],
      2
    );
    game.lastProtectedPlayerId = 'p6';
    game.lunarState!.silverShieldActiveTonight = true;

    const preview = getWitchVictimsPreview(game, {
      bodyguard: { targetId: 'p6' },
      wolfPack: { targets: ['p6'] },
    });
    expect(preview).toEqual([]);

    const { nextState, output } = resolveNight(game, {
      bodyguard: { targetId: 'p6' },
      wolfPack: { targets: ['p6'] },
    });
    expect(output.newDeaths).toHaveLength(0);
    expect(nextState.lunarState!.silverShieldActiveTonight).toBe(false);
  });

  it('Misty Moon turns Seer/Sorcerer into 3-seat cluster inspect and lets Fox keep power', () => {
    const game = makeLunarGame(
      ['werewolf', 'sorcerer', 'seer', 'fox', 'villager', 'villager', 'villager'],
      2
    );
    game.lunarState!.mistyMoonActiveTonight = true;

    // p1=werewolf, p2=sorcerer, p3=seer, p4=fox, p5=villager, p6=villager, p7=villager
    // Cluster around p6 is [p5, p6, p7] -> no werewolf!
    const { nextState, output } = resolveNight(game, {
      seer: { targetId: 'p6' },
      sorcerer: { targetId: 'p6' },
      fox: { targetId: 'p6' },
    });

    expect(output.infoResults.seerResult).toEqual({
      targetId: 'p6',
      result: 'VILLAGER',
      hasWerewolf: false,
      inspectedPlayerIds: ['p5', 'p6', 'p7'],
      mistyMoon: true,
    });
    expect(output.infoResults.sorcererResult).toEqual({
      targetId: 'p6',
      isSeer: false,
      hasWerewolf: false,
      inspectedPlayerIds: ['p5', 'p6', 'p7'],
      mistyMoon: true,
    });
    expect(nextState.foxLostPower).toBe(false);
    expect(output.infoResults.foxResult?.keptPower).toBe(true);
    expect(nextState.lunarState!.mistyMoonActiveTonight).toBe(false);
    // 3 skills activated (seer, sorcerer, fox)
    expect(nextState.lunarState!.lastNightActivatedSkillCount).toBe(3);
  });

  it('Mirror Moon sets pending reflection on wolf inspect and emits anonymous event next dawn', () => {
    const game = makeLunarGame(
      ['werewolf', 'seer', 'bodyguard', 'villager', 'villager', 'villager'],
      2
    );
    game.lunarState!.mirrorMoonActiveTonight = true;

    const { nextState } = resolveNight(game, {
      seer: { targetId: 'p1' },
      wolfPack: { targets: ['p6'] },
    });
    expect(nextState.lunarState!.mirrorMoonReflectedPending).toBe(true);
    expect(nextState.lunarState!.mirrorMoonActiveTonight).toBe(false);

    // Next day start (even if lunar event is NOT drawn) emits anonymous LUNAR_MIRROR_REFLECTION
    nextState.roundNumber = 3;
    nextState.settings.lunarEventsEnabled = false;
    const day3 = drawLunarEventIfNeeded(nextState, 42, 'SINGLE_DEVICE');
    expect(day3.lunarState!.mirrorMoonReflectedPending).toBe(false);

    const mirrorEvt = day3.eventLog.find((e) => e.actionType === 'LUNAR_MIRROR_REFLECTION');
    expect(mirrorEvt).toBeDefined();
    expect(mirrorEvt?.actor).toBeNull();
    expect(mirrorEvt?.targets).toEqual([]);
    expect(mirrorEvt?.metadata?.lunar?.summaryVi).toBe(
      'Ánh trăng đêm qua đã phản chiếu một cặp mắt đỏ!'
    );
  });

  it('tallyDayVotes handles 0 voter ballots + 1 penalty vote (always enforces MAJORITY)', () => {
    const pluralityGame = makeLunarGame(undefined, 2, { lynchThreshold: 'PLURALITY' });
    pluralityGame.lunarState!.todayPenaltyVotes = { p6: 1 };

    const resPlurality = tallyDayVotes(pluralityGame);
    expect(resPlurality.outcome.type).toBe('ESCAPE');

    const majorityGame = makeLunarGame(undefined, 2, { lynchThreshold: 'MAJORITY' });
    majorityGame.lunarState!.todayPenaltyVotes = { p6: 1 };

    const resMajority = tallyDayVotes(majorityGame);
    expect(resMajority.outcome.type).toBe('ESCAPE');
  });

  it('Neighbors Fury doubles vote weight (excluding revealed village_idiot) and Open Ballot reveals voters', () => {
    const game = makeLunarGame(
      ['werewolf', 'village_idiot', 'villager', 'villager', 'villager', 'villager'],
      2,
      { revealVoterIdentities: false, tieVoteMode: 'RUNOFF' }
    );
    game.players[1].voteWeight = 0; // revealed village_idiot
    game.lunarState!.neighborsFuryPlayerIds = ['p2', 'p3'];
    game.lunarState!.openBallotActiveToday = true;

    expect(getEffectiveVoterWeight(game, game.players[1])).toBe(0);
    expect(getEffectiveVoterWeight(game, game.players[2])).toBe(2);

    // p3 (weight 2) votes p1, p4 (weight 1) + p5 (weight 1) vote p6 -> tie 2-2 -> RUNOFF
    let voted = castDayVote(game, 'p3', 'p1');
    voted = castDayVote(voted, 'p4', 'p6');
    voted = castDayVote(voted, 'p5', 'p6');

    const tallied = tallyDayVotes(voted);
    expect(tallied.outcome.type).toBe('RUNOFF');
    const tallyEvt = tallied.nextState.eventLog.find((e) => e.actionType === 'VOTE_TALLY');
    const p1Tally = tallyEvt?.metadata?.vote?.tallies.find((t) => t.target.playerId === 'p1');
    expect(p1Tally?.voters?.map((v) => v.playerId)).toEqual(['p3']);

    // Runoff also respects Neighbors Fury (2 votes for p3 + 2 villagers = 4 > 6/2)
    let runoff = tallied.nextState;
    runoff.dayState!.runoffBallots = { p3: 'p1', p4: 'p1', p5: 'p1', p6: 'p6' };
    const runoffRes = tallyRunoffVotes(runoff);
    expect(runoffRes.outcome.type).toBe('EXECUTE');
    expect(runoffRes.outcome.targetPlayerId).toBe('p1');
  });

  it('Blood Oath triggers wolfDoubleKillTonight when no one dies from Day vote', () => {
    const game = makeLunarGame(undefined, 2);
    game.lunarState!.bloodOathPendingToday = true;

    const { nextState } = executeDayVote(game, null);
    expect(nextState.lunarState!.wolfDoubleKillTonight).toBe(true);
    expect(nextState.phase).toBe('NIGHT');
    expect(nextState.roundNumber).toBe(3);
    const oathEvt = nextState.eventLog.find((e) => e.actionType === 'LUNAR_BLOOD_OATH_TRIGGERED');
    expect(oathEvt).toBeDefined();
  });

  it('Last Echo queues multiple lynched players (Troublemaker double vote) and advances to NIGHT', () => {
    const game = makeLunarGame(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager', 'villager', 'villager'],
      2
    );
    game.doubleVoteDay = true;
    game.lunarState!.lastEchoPermanentActive = true;

    const { nextState } = executeDayVote(game, ['p5', 'p6']);
    expect(nextState.phase).toBe('LAST_ECHO_MARK');
    expect(nextState.lunarState!.lastEchoState?.pendingQueuePlayerIds).toEqual(['p5', 'p6']);
    expect(nextState.lunarState!.lastEchoState?.activeExecutorId).toBe('p5');

    const afterFirst = applyLastEchoChoice(nextState, 'p5', 'p1');
    expect(afterFirst.phase).toBe('LAST_ECHO_MARK');
    expect(afterFirst.lunarState!.penaltyVotesNextDay).toEqual({ p1: 1 });
    expect(afterFirst.lunarState!.lastEchoState?.activeExecutorId).toBe('p6');

    const afterSecondTimeout = resolveLastEchoTimeout(afterFirst);
    expect(afterSecondTimeout.phase).toBe('NIGHT');
    expect(afterSecondTimeout.roundNumber).toBe(3);
    expect(afterSecondTimeout.lunarState!.lastEchoState).toBeNull();
    expect(afterSecondTimeout.lunarState!.penaltyVotesNextDay).toEqual({ p1: 1 });
  });

  it('Seance flow: pick question -> answer -> DAY_DISCUSS, and idempotent timeout', () => {
    const game = makeLunarGame(undefined, 2);
    game.deaths.push({
      playerId: 'p8',
      name: 'P8',
      roleId: 'villager',
      faction: 'VILLAGER',
      cause: 'WOLF_PACK',
      roundNumber: 2,
    });
    game.players[7].isAlive = false;
    game.mayorId = 'p3';
    game.lunarState!.usedEventIds = [
      'dawns_guarantee',
      'midnight_echo',
      'neighbors_fury',
      'flash_trial',
      'open_ballot',
      'blood_oath',
      'blood_moon',
      'silver_shield',
      'misty_moon',
      'mirror_moon',
      'last_echo',
      'miracle',
      'sleepwalker',
      'executioner',
      'total_mistrust',
      'euphoria',
      'heads_or_tails',
      'retribution',
      'nightmare',
    ];

    const drawn = drawLunarEventIfNeeded(game, 42, 'MULTI_DEVICE');
    expect(drawn.phase).toBe('LUNAR_SEANCE');
    expect(drawn.lunarState!.seanceState?.mediumPlayerId).toBe('p3');
    expect(drawn.lunarState!.seanceState?.targetDeadPlayerId).toBe('p8');

    const picked = applySeancePickQuestion(drawn, 'p3', 'Q2_WOLVES_CAUSE');
    expect(picked.lunarState!.seanceState?.stage).toBe('WAIT_ANSWER');
    expect(picked.lunarState!.seanceState?.selectedQuestionText).toBe(
      SEANCE_QUESTIONS.Q2_WOLVES_CAUSE
    );

    const answered = applySeanceAnswer(picked, 'p8', 'YES');
    expect(answered.phase).toBe('DAY_DISCUSS');
    expect(answered.lunarState!.seanceState?.stage).toBe('RESOLVED');
    const seanceEvt = answered.eventLog.find((e) => e.actionType === 'LUNAR_SEANCE_RESULT');
    expect(seanceEvt?.metadata?.lunar?.answer).toBe('YES');

    // Timeout path is idempotent
    const timedOut = resolveSeanceTimeout(picked);
    expect(timedOut.phase).toBe('DAY_DISCUSS');
    expect(resolveSeanceTimeout(timedOut).phase).toBe('DAY_DISCUSS');
  });

  it('executeEmergencyEliminate handles mid-LUNAR_SEANCE and mid-LAST_ECHO_MARK cleanly', () => {
    // 1. Mid-LUNAR_SEANCE when medium is emergency eliminated
    const seanceGame = makeLunarGame(undefined, 2);
    seanceGame.phase = 'LUNAR_SEANCE';
    seanceGame.lunarState!.seanceState = {
      stage: 'PICK_QUESTION',
      mediumPlayerId: 'p3',
      targetDeadPlayerId: 'p8',
      selectedQuestionId: null,
      answer: null,
    };
    const afterSeanceElim = executeEmergencyEliminate(seanceGame, 'p3');
    expect(afterSeanceElim.nextState.lunarState!.seanceState).toBeNull();
    expect(afterSeanceElim.nextState.phase).toBe('DAY_DISCUSS');

    // 2. Mid-LAST_ECHO_MARK when activeExecutorId is emergency eliminated (or remaining queue)
    const echoGame = makeLunarGame(undefined, 2);
    echoGame.phase = 'LAST_ECHO_MARK';
    echoGame.lunarState!.lastEchoState = {
      pendingQueuePlayerIds: ['p6'],
      activeExecutorId: 'p6',
      hasPendingHunterAfter: false,
      hasPendingMayorAfter: false,
    };
    const afterEchoElim = executeEmergencyEliminate(echoGame, 'p6');
    expect(afterEchoElim.nextState.phase).toBe('NIGHT');
    expect(afterEchoElim.nextState.roundNumber).toBe(3);
    expect(afterEchoElim.nextState.lunarState!.lastEchoState).toBeNull();
  });

  it('resetDayLunarFlagsOnNightStart clears day-scoped lunar flags', () => {
    const game = makeLunarGame(undefined, 2);
    game.lunarState = {
      ...createInitialLunarState(),
      flashTrialActiveToday: true,
      openBallotActiveToday: true,
      bloodOathPendingToday: true,
      neighborsFuryPlayerIds: ['p2'],
      todayPenaltyVotes: { p1: 1 },
      lastEchoPermanentActive: true,
    };
    resetDayLunarFlagsOnNightStart(game);
    expect(game.lunarState.flashTrialActiveToday).toBe(false);
    expect(game.lunarState.openBallotActiveToday).toBe(false);
    expect(game.lunarState.bloodOathPendingToday).toBe(false);
    expect(game.lunarState.neighborsFuryPlayerIds).toEqual([]);
    expect(game.lunarState.todayPenaltyVotes).toEqual({});
    expect(game.lunarState.lastEchoPermanentActive).toBe(true);
  });

  it('Miracle saves first wolf victim and silences ability next night (except hunter/elder/pied_piper), and skips if protected', () => {
    const game = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'hunter', 'villager'], 2);
    game.lunarState = {
      ...createInitialLunarState(),
      miracleActiveTonight: true,
    };

    // Protected by bodyguard -> safe, NOT silenced by miracle
    const protectedRes = resolveNight(game, {
      wolfPack: { targets: ['p3'] },
      bodyguard: { targetId: 'p3' },
    });
    expect(protectedRes.nextState.players.find((p) => p.id === 'p3')?.isAlive).toBe(true);
    expect(protectedRes.nextState.lunarState!.miracleSavedPlayerId).toBeNull();
    expect(protectedRes.nextState.lunarState!.silencedAbilityPlayerIds).toEqual([]);

    // Unprotected seer -> miracle saves p3 and silences seer ability
    const miracleRes = resolveNight(game, {
      wolfPack: { targets: ['p3'] },
    });
    const seerAfter = miracleRes.nextState.players.find((p) => p.id === 'p3');
    expect(seerAfter?.isAlive).toBe(true);
    expect(miracleRes.nextState.lunarState!.miracleSavedPlayerId).toBe('p3');
    expect(miracleRes.nextState.lunarState!.silencedAbilityPlayerIds).toContain('p3');
    expect(miracleRes.nextState.lunarState!.miracleActiveTonight).toBe(false);

    // Next night: silenced seer gets no investigation result
    const nextNightRes = resolveNight(miracleRes.nextState, {
      seer: { targetId: 'p1' },
      wolfPack: { targets: ['p6'] },
    });
    expect(nextNightRes.output.infoResults.seerResult).toBeUndefined();

    // Hunter saved by miracle keeps ability
    const hunterGame = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'hunter', 'villager'], 2);
    hunterGame.lunarState = { ...createInitialLunarState(), miracleActiveTonight: true };
    const hunterRes = resolveNight(hunterGame, { wolfPack: { targets: ['p5'] } });
    expect(hunterRes.nextState.lunarState!.miracleSavedPlayerId).toBe('p5');
    expect(hunterRes.nextState.lunarState!.silencedAbilityPlayerIds).not.toContain('p5');
  });

  it('Sleepwalker announces inspected role name anonymously next dawn', () => {
    const game = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'], 2);
    game.lunarState = {
      ...createInitialLunarState(),
      sleepwalkerActive: true,
    };
    const nightRes = resolveNight(game, {
      seer: { targetId: 'p1' },
      wolfPack: { targets: ['p5'] },
    });
    expect(nightRes.nextState.lunarState!.sleepwalkerRevealedRoleName).toBe('Ma sói');

    const dawnState = drawLunarEventIfNeeded(nightRes.nextState, 11, 'MULTI_DEVICE');
    expect(dawnState.lunarState!.sleepwalkerRevealedRoleName).toBeNull();
    const sleepEvt = dawnState.eventLog.find((e) => e.actionType === 'LUNAR_SLEEPWALKER');
    expect(sleepEvt).toBeDefined();
    expect(sleepEvt!.visibility).toBe('PUBLIC');
    expect(sleepEvt!.metadata?.lunar?.revealedRoleName).toBe('Ma sói');
  });

  it('Executioner only draws in MULTI_DEVICE and emits PRIVATE reveal on day execution', () => {
    const singleGame = makeLunarGame(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'],
      2,
      { revealOnDeath: true }
    );
    singleGame.lunarState = {
      ...createInitialLunarState(),
      usedEventIds: [
        'dawns_guarantee', 'midnight_echo', 'neighbors_fury', 'flash_trial',
        'open_ballot', 'blood_oath', 'blood_moon', 'silver_shield',
        'misty_moon', 'mirror_moon', 'last_echo', 'seance', 'miracle', 'sleepwalker',
      ],
    };
    // SINGLE_DEVICE cannot draw executioner, so pool resets instead
    const singleDawn = drawLunarEventIfNeeded(singleGame, 5, 'SINGLE_DEVICE');
    expect(singleDawn.lunarState!.executionerPlayerId).toBeNull();

    // MULTI_DEVICE draws executioner
    const multiDawn = drawLunarEventIfNeeded(singleGame, 5, 'MULTI_DEVICE');
    expect(multiDawn.lunarState!.currentDayEvent?.eventId).toBe('executioner');
    const execId = multiDawn.lunarState!.executionerPlayerId!;
    expect(execId).toBeTruthy();

    const targetId = multiDawn.players.find((p) => p.id !== execId && p.isAlive)!.id;
    const voted = executeDayVote(multiDawn, [targetId]);
    const execReveal = voted.nextState.eventLog.find(
      (e) => e.actionType === 'LUNAR_EXECUTIONER_REVEAL'
    );
    expect(execReveal).toBeDefined();
    expect(execReveal!.visibility).toBe('PRIVATE');
    expect(execReveal!.actor?.playerId).toBe(execId);
    expect(execReveal!.targets[0]?.playerId).toBe(targetId);
  });

  it('Total Mistrust executes living player with fewest trust votes (and ties trigger RUNOFF/ESCAPE)', () => {
    const game = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'], 2);
    game.lunarState = {
      ...createInitialLunarState(),
      dayVoteVariant: 'TOTAL_MISTRUST',
    };
    game.dayState = {
      ballots: {
        p1: 'p2',
        p2: 'p1',
        p3: 'p4',
        p4: 'p3',
        p5: 'p6',
        p6: 'p3',
      },
      runoffBallots: {},
    };
    // Trust counts: p1=1, p2=1, p3=2, p4=1, p5=0, p6=1 -> p5 has fewest (0)
    const { outcome } = tallyDayVotes(game);
    expect(outcome.type).toBe('EXECUTE');
    if (outcome.type === 'EXECUTE') {
      expect(outcome.targetPlayerId).toBe('p5');
    }
  });

  it('Euphoria opens a second DAY_VOTE round when a werewolf is executed (max once per day)', () => {
    const game = makeLunarGame(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager', 'villager'],
      2
    );
    game.lunarState = {
      ...createInitialLunarState(),
      euphoriaActiveToday: true,
    };
    // Execute werewolf p1 -> opens second DAY_VOTE
    const firstVote = executeDayVote(game, ['p1']);
    expect(firstVote.nextState.phase).toBe('DAY_VOTE');
    expect(firstVote.nextState.roundNumber).toBe(2);
    expect(firstVote.nextState.lunarState!.euphoriaUsedToday).toBe(true);

    // Execute villager p5 on round 2 -> advances to NIGHT (no infinite loop)
    const secondVote = executeDayVote(firstVote.nextState, ['p5']);
    expect(secondVote.nextState.phase).toBe('NIGHT');
    expect(secondVote.nextState.roundNumber).toBe(3);
  });

  it('Heads or Tails spares victim on HEADS (triggering Blood Oath) and executes on TAILS', () => {
    const headsGame = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'], 2);
    headsGame.lunarState = {
      ...createInitialLunarState(),
      headsOrTailsActiveToday: true,
      bloodOathPendingToday: true,
      lastCoinFlipResult: 'HEADS',
    };
    const headsRes = executeDayVote(headsGame, ['p5']);
    expect(headsRes.survivedByReveal).toBe(true);
    expect(headsRes.nextState.players.find((p) => p.id === 'p5')?.isAlive).toBe(true);
    expect(headsRes.nextState.lunarState!.wolfDoubleKillTonight).toBe(true);

    const tailsGame = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'], 2);
    tailsGame.lunarState = {
      ...createInitialLunarState(),
      headsOrTailsActiveToday: true,
      lastCoinFlipResult: 'TAILS',
    };
    const tailsRes = executeDayVote(tailsGame, ['p5']);
    expect(tailsRes.nextState.players.find((p) => p.id === 'p5')?.isAlive).toBe(false);
  });

  it('Retribution: requires 2 living guarantors (excluding target) to spare; timeout executes target', () => {
    const base = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'], 2);
    base.deaths.push({
      playerId: 'p6',
      name: 'P6',
      roleId: 'villager',
      faction: 'VILLAGER',
      cause: 'WOLF_PACK',
      roundNumber: 2,
    });
    base.players[5].isAlive = false;
    base.lunarState = {
      ...createInitialLunarState(),
      dayVoteVariant: 'RETRIBUTION',
      bloodOathPendingToday: true,
      retributionState: {
        stage: 'PICK_TARGET',
        accuserId: 'p6',
        targetId: null,
        guarantorIds: [],
      },
    };

    const accused = pickRetributionTarget(base, 'p6', 'p4');
    expect(accused.lunarState!.retributionState!.stage).toBe('GUARANTEE');

    // Target cannot guarantee self
    const selfAttempt = submitRetributionGuarantee(accused, 'p4');
    expect(selfAttempt.lunarState!.retributionState!.guarantorIds).toEqual([]);

    // 1 guarantor is not enough -> timeout executes p4
    const oneGuarantee = submitRetributionGuarantee(accused, 'p3');
    expect(oneGuarantee.lunarState!.retributionState!.guarantorIds).toEqual(['p3']);
    const timedOut = resolveRetributionTimeout(oneGuarantee);
    expect(timedOut.players.find((p) => p.id === 'p4')?.isAlive).toBe(false);

    // 2 guarantors -> spares p4 and triggers bloodOath
    const twoGuarantees = submitRetributionGuarantee(oneGuarantee, 'p5');
    expect(twoGuarantees.players.find((p) => p.id === 'p4')?.isAlive).toBe(true);
    expect(twoGuarantees.lunarState!.wolfDoubleKillTonight).toBe(true);
    expect(twoGuarantees.phase).toBe('NIGHT');
  });

  it('Nightmare: sequential pointing from left of last victim, null on timeout skips turn, tallies at end', () => {
    const game = makeLunarGame(['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'], 2);
    game.deaths.push({
      playerId: 'p2',
      name: 'P2',
      roleId: 'werewolf',
      faction: 'WEREWOLF',
      cause: 'VILLAGE_VOTE',
      roundNumber: 1,
    });
    game.players[1].isAlive = false;
    game.lunarState = {
      ...createInitialLunarState(),
      dayVoteVariant: 'NIGHTMARE',
      nightmareState: {
        queuePlayerIds: ['p3', 'p4', 'p5', 'p6', 'p1'],
        activeVoterId: 'p3',
        votes: {},
      },
    };
    game.dayState = { ballots: {}, runoffBallots: {} };

    let cur = submitNightmarePoint(game, 'p3', 'p1');
    expect(cur.lunarState!.nightmareState!.activeVoterId).toBe('p4');
    // p4 times out (null)
    cur = submitNightmarePoint(cur, 'p4', null);
    expect(cur.lunarState!.nightmareState!.activeVoterId).toBe('p5');
    cur = submitNightmarePoint(cur, 'p5', 'p1');
    cur = submitNightmarePoint(cur, 'p6', 'p3');
    cur = submitNightmarePoint(cur, 'p1', 'p3');
    // Tie 2-2 (p1 vs p3) -> tieVoteMode='NONE' -> ESCAPE -> NIGHT
    expect(cur.phase).toBe('NIGHT');
  });

  it('LUNAR_EVENT_CATALOG exposes all 20 unique events with guides, badges, category counts, and multiDeviceOnly flags', () => {
    expect(LUNAR_EVENT_CATALOG.length).toBe(20);

    const ids = new Set(LUNAR_EVENT_CATALOG.map((ev) => ev.id));
    expect(ids.size).toBe(20);

    for (const ev of LUNAR_EVENT_CATALOG) {
      expect(ev.titleVi.trim().length).toBeGreaterThan(0);
      expect(ev.summaryVi.trim().length).toBeGreaterThan(0);
      expect(ev.ruleGuideVi.trim().length).toBeGreaterThan(0);
      expect(ev.conditionBadgeVi.trim().length).toBeGreaterThan(0);
      expect(ev.durationBadgeVi.trim().length).toBeGreaterThan(0);
      expect(ev.ruleGuideVi).not.toContain('—');
      expect(ev.ruleGuideVi).not.toContain('–');
    }

    const byCategory = {
      FULL_MOON: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'FULL_MOON').length,
      CRESCENT: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'CRESCENT').length,
      NEW_MOON: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'NEW_MOON').length,
      SPIRITISM: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'SPIRITISM').length,
    };
    expect(byCategory).toEqual({
      FULL_MOON: 8,
      CRESCENT: 8,
      NEW_MOON: 3,
      SPIRITISM: 1,
    });

    const multiDeviceIds = LUNAR_EVENT_CATALOG.filter((ev) => ev.multiDeviceOnly === true)
      .map((ev) => ev.id)
      .sort();
    expect(multiDeviceIds).toEqual(['executioner', 'open_ballot']);

    const nonMultiDevice = LUNAR_EVENT_CATALOG.filter(
      (ev) => ev.id !== 'open_ballot' && ev.id !== 'executioner'
    );
    expect(nonMultiDevice.length).toBe(18);
    expect(nonMultiDevice.every((ev) => !ev.multiDeviceOnly)).toBe(true);
  });

  it('resolveSeanceTimeout uses HOST_SKIP wording when reason is HOST_SKIP', () => {
    const game = makeLunarGame();
    game.phase = 'LUNAR_SEANCE';
    game.players[5].isAlive = false;
    game.lunarState!.seanceState = {
      mediumPlayerId: game.players[2].id,
      targetDeadPlayerId: game.players[5].id,
      selectedQuestionId: null,
      selectedQuestionText: null,
      answer: null,
      stage: 'PICK_QUESTION',
    };

    const skipped = resolveSeanceTimeout(game, { reason: 'HOST_SKIP' });
    expect(skipped.phase).toBe('DAY_DISCUSS');
    expect(skipped.historyLogs.at(-1)).toBe(
      'Quản trò đã bỏ qua lượt Cầu Hồn, linh hồn đã tan biến.'
    );

    const timedOut = resolveSeanceTimeout(game);
    expect(timedOut.historyLogs.at(-1)).toBe('Cầu Hồn hết thời gian, linh hồn đã tan biến.');
  });

  it('resolveRetributionTimeout uses the passed randomSeed instead of hardcoded 42', () => {
    const game = makeLunarGame();
    game.phase = 'DAY_VOTE';
    game.players[0].isAlive = false;
    game.lunarState!.retributionState = {
      accuserId: game.players[0].id,
      targetId: null,
      guarantorIds: [],
      stage: 'PICK_TARGET',
    };

    const chosenIds = new Set<string>();
    for (let seed = 1; seed <= 25; seed++) {
      const next = resolveRetributionTimeout(game, seed);
      const targetId = next.lunarState?.retributionState?.targetId;
      if (targetId) chosenIds.add(targetId);
    }
    expect(chosenIds.size).toBeGreaterThan(1);
  });

  it('defaults DEFAULT_ROOM_SETTINGS.lunarAllowSpiritism to false', () => {
    expect(DEFAULT_ROOM_SETTINGS.lunarAllowSpiritism).toBe(false);
  });

  it('never draws seance, retribution, or last_echo when lunarAllowSpiritism is false', () => {
    const allIds: LunarEventId[] = LUNAR_EVENT_CATALOG.map((e) => e.id);
    for (const blockedId of ['seance', 'retribution', 'last_echo'] as const) {
      const game = makeLunarGame(
        ['werewolf', 'werewolf', 'seer', 'bodyguard', 'witch', 'villager', 'villager', 'villager'],
        2,
        { lunarAllowSpiritism: false, revealOnDeath: true }
      );
      game.deaths.push({
        playerId: 'p8',
        name: 'P8',
        roleId: 'villager',
        faction: 'VILLAGER',
        cause: 'WOLF_PACK',
        roundNumber: 2,
      });
      game.players[7].isAlive = false;
      game.lunarState!.usedEventIds = allIds.filter((id) => id !== blockedId);

      const drawn = drawLunarEventIfNeeded(game, 42, 'MULTI_DEVICE');
      expect(drawn.lunarState!.currentDayEvent?.eventId).not.toBe(blockedId);
    }
  });

  it('never draws blood_moon, euphoria, or executioner when revealOnDeath is false', () => {
    const allIds: LunarEventId[] = LUNAR_EVENT_CATALOG.map((e) => e.id);
    for (const blockedId of ['blood_moon', 'euphoria', 'executioner'] as const) {
      const game = makeLunarGame(
        ['werewolf', 'werewolf', 'seer', 'bodyguard', 'witch', 'villager', 'villager', 'villager'],
        2,
        { revealOnDeath: false, lunarAllowSpiritism: true }
      );
      game.lunarState!.usedEventIds = allIds.filter((id) => id !== blockedId);

      const drawn = drawLunarEventIfNeeded(game, 42, 'MULTI_DEVICE');
      expect(drawn.lunarState!.currentDayEvent?.eventId).not.toBe(blockedId);
    }
  });

  it('sleepwalker hides shadow_wolf and madman, shows Ma sói for lycan, Thần Chết for awakened plaguebearer, and respects FACTION vs EXACT_ROLE', () => {
    const roles = [
      'seer',
      'shadow_wolf',
      'lycan',
      'minion',
      'madman',
      'plaguebearer',
      'white_wolf',
      'bodyguard',
    ];

    // FACTION mode
    const factionBase = makeLunarGame(roles, 2, { seerRevealMode: 'FACTION' });
    factionBase.lunarState = { ...createInitialLunarState(), sleepwalkerActive: true };
    const madmanPlayer = factionBase.players.find((p) => p.roleId === 'madman')!;
    madmanPlayer.madmanState = {
      fakeRoleId: 'witch',
      seersInspected: {},
      piUsed: false,
      witchHealUsed: false,
      witchPoisonUsed: false,
      bgLastProtectedId: null,
    };

    const factionExpectations: Array<{ idx: number; expected: string; awakened?: boolean }> = [
      { idx: 1, expected: 'Dân làng' }, // shadow_wolf
      { idx: 2, expected: 'Ma sói' }, // lycan
      { idx: 3, expected: 'Dân làng' }, // minion
      { idx: 4, expected: 'Dân làng' }, // madman (never "Thằng điên")
      { idx: 5, expected: 'Thần Chết', awakened: true }, // awakened plaguebearer
      { idx: 6, expected: 'Ma sói' }, // white_wolf
      { idx: 7, expected: 'Dân làng' }, // bodyguard
    ];

    for (const { idx, expected, awakened } of factionExpectations) {
      const g = structuredClone(factionBase);
      if (awakened) g.pestilenceAwakened = true;
      const res = resolveNight(g, { seer: { targetId: g.players[idx].id } });
      expect(res.nextState.lunarState!.sleepwalkerRevealedRoleName).toBe(expected);
      expect(res.nextState.lunarState!.sleepwalkerRevealedRoleName).not.toBe('Thằng điên');
    }

    // EXACT_ROLE mode
    const exactBase = makeLunarGame(roles, 2, { seerRevealMode: 'EXACT_ROLE' });
    exactBase.lunarState = { ...createInitialLunarState(), sleepwalkerActive: true };
    const exactMadman = exactBase.players.find((p) => p.roleId === 'madman')!;
    exactMadman.madmanState = {
      fakeRoleId: 'witch',
      seersInspected: {},
      piUsed: false,
      witchHealUsed: false,
      witchPoisonUsed: false,
      bgLastProtectedId: null,
    };

    const exactExpectations: Array<{ idx: number; expected: string; awakened?: boolean }> = [
      { idx: 1, expected: 'Dân làng' }, // shadow_wolf
      { idx: 2, expected: 'Ma sói' }, // lycan
      { idx: 4, expected: ROLES_BY_ID['witch']?.nameVi ?? 'Dân làng' }, // madman fakeRoleId
      { idx: 5, expected: 'Thần Chết', awakened: true }, // awakened plaguebearer
      { idx: 7, expected: ROLES_BY_ID['bodyguard']?.nameVi ?? 'bodyguard' }, // bodyguard exact
    ];

    for (const { idx, expected, awakened } of exactExpectations) {
      const g = structuredClone(exactBase);
      if (awakened) g.pestilenceAwakened = true;
      const res = resolveNight(g, { seer: { targetId: g.players[idx].id } });
      expect(res.nextState.lunarState!.sleepwalkerRevealedRoleName).toBe(expected);
      expect(res.nextState.lunarState!.sleepwalkerRevealedRoleName).not.toBe('Thằng điên');
    }
  });
});
