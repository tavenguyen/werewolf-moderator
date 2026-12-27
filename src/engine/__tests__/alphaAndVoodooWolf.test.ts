import { describe, expect, it } from 'bun:test';
import { ROLE_MECHANISM_TAGS } from '../balanceModel';
import {
  createInitialGameState,
  executeAlphaWolfHowl,
  executeNightPhase,
  startDayPhase,
} from '../gameEngine';
import { buildPublicTimeline, consolidateRoundEventsForPostGame, groupMatchEventsForTimeline } from '../matchLog';
import { formatMatchEventText } from '../matchLogFormatter';
import { applyAndValidateNightAction, NightActionValidationError } from '../nightActionValidator';
import { resolveNight } from '../nightResolution';
import { getNightTurnSkipPolicy } from '../nightTurnPolicy';
import {
  getNightHuntingWolfRoleIds,
  isWolfSpeciesRole,
  ROLES_BY_ID,
} from '../roles';
import { searchRoles } from '../roleSearch';
import { getMissingSynergyRoleIds, ROLE_SYNERGIES } from '../roleSynergies';
import { generateNightTurnPlan } from '../turnPlan';
import type { NightActions } from '../types';
import {
  canHostTallyEarly,
  castDayVote,
  castRunoffVote,
  getEffectiveVoterWeight,
  tallyDayVotes,
  tallyRunoffVotes,
} from '../voting';

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    name: `Người ${idx + 1}`,
    seatIndex: idx,
  }));
}

describe('Engine - Alpha Werewolf (alpha_wolf) & Voodoo Wolf (voodoo_wolf)', () => {
  // =========================================================================
  // 1. REGISTRY, METADATA, SYNERGIES & SEARCH
  // =========================================================================
  describe('Registry & Metadata', () => {
    it('registers alpha_wolf and voodoo_wolf with exact metadata, <=160 char shortDesc, and wolf flags', () => {
      const alpha = ROLES_BY_ID['alpha_wolf'];
      const voodoo = ROLES_BY_ID['voodoo_wolf'];

      expect(alpha).toBeDefined();
      expect(alpha.pack).toBe('CHAOS');
      expect(alpha.faction).toBe('WEREWOLF');
      expect(alpha.seerResult).toBe('WEREWOLF');
      expect(alpha.balanceWeight).toBe(-8);
      expect(alpha.infoScore).toBe(0);
      expect(alpha.wakeFrequency).toBe('EVERY_NIGHT');
      expect(alpha.wakePriority).toBe(30);
      expect(alpha.audioKey).toBe('night_werewolf');
      expect(alpha.isNightHuntingWolf).toBe(true);
      expect(alpha.isWolfSpecies).toBe(true);
      expect(alpha.implementedInEngine).toBe(true);
      expect(alpha.playableInUI).toBe(true);
      expect(alpha.shortDesc.length).toBeLessThanOrEqual(160);
      expect(alpha.edgeCases.length).toBeGreaterThanOrEqual(4);

      expect(voodoo).toBeDefined();
      expect(voodoo.pack).toBe('CHAOS');
      expect(voodoo.faction).toBe('WEREWOLF');
      expect(voodoo.seerResult).toBe('WEREWOLF');
      expect(voodoo.balanceWeight).toBe(-9);
      expect(voodoo.infoScore).toBe(0);
      expect(voodoo.wakeFrequency).toBe('EVERY_NIGHT');
      expect(voodoo.wakePriority).toBe(36);
      expect(voodoo.audioKey).toBe('night_voodoo_wolf');
      expect(voodoo.isNightHuntingWolf).toBe(true);
      expect(voodoo.isWolfSpecies).toBe(true);
      expect(voodoo.implementedInEngine).toBe(true);
      expect(voodoo.playableInUI).toBe(true);
      expect(voodoo.shortDesc.length).toBeLessThanOrEqual(160);
      expect(voodoo.edgeCases.length).toBeGreaterThanOrEqual(4);

      const huntingIds = getNightHuntingWolfRoleIds();
      expect(huntingIds).toContain('alpha_wolf');
      expect(huntingIds).toContain('voodoo_wolf');
      expect(isWolfSpeciesRole('alpha_wolf')).toBe(true);
      expect(isWolfSpeciesRole('voodoo_wolf')).toBe(true);

      expect(ROLE_MECHANISM_TAGS['alpha_wolf']).toEqual(['SKILL_DISRUPTION', 'DECEPTION']);
      expect(ROLE_MECHANISM_TAGS['voodoo_wolf']).toEqual(['SKILL_DISRUPTION', 'DECEPTION']);
      expect(ROLE_SYNERGIES['alpha_wolf']).toBeDefined();
      expect(ROLE_SYNERGIES['voodoo_wolf']).toBeDefined();
      expect(getMissingSynergyRoleIds()).toEqual([]);

      expect(searchRoles(undefined, 'sói đầu đàn').map((r) => r.role.id)).toContain('alpha_wolf');
      expect(searchRoles(undefined, 'nhân đôi phiếu').map((r) => r.role.id)).toContain('alpha_wolf');
      expect(searchRoles(undefined, 'sói trù yểm').map((r) => r.role.id)).toContain('voodoo_wolf');
      expect(searchRoles(undefined, 'voodoo').map((r) => r.role.id)).toContain('voodoo_wolf');
    });
  });

  // =========================================================================
  // 2. ALPHA WEREWOLF (Sói Đầu Đàn — Phương án A)
  // =========================================================================
  describe('Alpha Werewolf (alpha_wolf) — Day Howl & Voting', () => {
    it('blocks howl if no wolf has died yet, in invalid phases, if actor invalid, or if already used', () => {
      let state = createInitialGameState(makePlayers(7), [
        'alpha_wolf', // p1
        'werewolf',   // p2
        'minion',     // p3
        'villager',   // p4
        'villager',   // p5
        'villager',   // p6
        'villager',   // p7
      ]);
      state = startDayPhase(state);
      expect(state.phase).toBe('DAY_DISCUSS');

      // No wolf dead yet -> reject
      expect(() => executeAlphaWolfHowl(state, 'p1')).toThrow();

      // Only Minion dead (not wolf species!) -> still reject
      state.players[2].isAlive = false;
      expect(() => executeAlphaWolfHowl(state, 'p1')).toThrow();

      // Kill werewolf (p2) -> now unlocked
      state.players[1].isAlive = false;

      // Non-alpha actor -> reject
      expect(() => executeAlphaWolfHowl(state, 'p4')).toThrow();

      // Invalid phase (DAY_MAYOR_ELECTION, HUNTER_SHOT, NIGHT) -> reject
      expect(() =>
        executeAlphaWolfHowl({ ...state, phase: 'DAY_MAYOR_ELECTION' }, 'p1')
      ).toThrow();
      expect(() =>
        executeAlphaWolfHowl({ ...state, phase: 'HUNTER_SHOT' }, 'p1')
      ).toThrow();
      expect(() => executeAlphaWolfHowl({ ...state, phase: 'NIGHT' }, 'p1')).toThrow();

      // Valid in DAY_DISCUSS
      const { nextState: howled } = executeAlphaWolfHowl(state, 'p1');
      expect(howled.alphaWolfHowlUsed).toBe(true);
      expect(howled.alphaWolfHowlActiveToday).toBe(true);
      expect(howled.historyLogs.some((l) => l.includes('Sói Đầu Đàn đã cất tiếng hú'))).toBe(true);
      const howlEvt = howled.eventLog.find((e) => e.actionType === 'ALPHA_WOLF_HOWL');
      expect(howlEvt).toBeDefined();
      expect(howlEvt?.visibility).toBe('PUBLIC');
      expect(howlEvt?.actor).toBeNull();
      expect(formatMatchEventText(howlEvt!, { mode: 'PUBLIC' })).toContain('Sói Đầu Đàn');

      // Cannot use a second time
      expect(() => executeAlphaWolfHowl(howled, 'p1')).toThrow();
    });

    it('doubles wolf-species votes (capped at 3 for Wolf Mayor), applies to DAY_VOTE & DAY_RUNOFF, hides voter identities, and resets next night', () => {
      let state = createInitialGameState(
        makePlayers(8),
        [
          'alpha_wolf', // p1 (wolf, Mayor -> weight 2 -> capped at 3)
          'werewolf',   // p2 (wolf -> weight 1 -> doubled to 2)
          'wolf_cub',   // p3 (dead wolf -> unlocks howl)
          'minion',     // p4 (not wolf species -> stays 1)
          'villager',   // p5
          'villager',   // p6
          'villager',   // p7
          'villager',   // p8
        ],
        {
          revealVoterIdentities: true,
          tieVoteMode: 'RUNOFF',
        }
      );
      state.players[2].isAlive = false; // p3 wolf_cub died
      state.mayorId = 'p1';
      state.players[0].voteWeight = 2;
      state = startDayPhase(state);
      state.phase = 'DAY_VOTE';

      const { nextState: howled } = executeAlphaWolfHowl(state, 'p1');

      // Check effective weights
      expect(getEffectiveVoterWeight(howled, howled.players[0])).toBe(3); // Mayor wolf capped at 3
      expect(getEffectiveVoterWeight(howled, howled.players[1])).toBe(2); // Regular wolf doubled to 2
      expect(getEffectiveVoterWeight(howled, howled.players[3])).toBe(1); // Minion NOT doubled
      expect(getEffectiveVoterWeight(howled, howled.players[4])).toBe(1); // Villager stays 1

      // Tie between p5 (alpha_wolf 3 + minion 1 = 4) and p6 (villagers p5+p6+p7+p8 = 4)
      let voted = castDayVote(howled, 'p1', 'p5'); // 3
      voted = castDayVote(voted, 'p4', 'p5'); // +1 = 4
      voted = castDayVote(voted, 'p2', null); // abstain
      voted = castDayVote(voted, 'p5', 'p6'); // 1
      voted = castDayVote(voted, 'p6', 'p6'); // 2
      voted = castDayVote(voted, 'p7', 'p6'); // 3
      voted = castDayVote(voted, 'p8', 'p6'); // 4

      const dayTally = tallyDayVotes(voted);
      expect(dayTally.outcome.type).toBe('RUNOFF');
      expect(dayTally.nextState.phase).toBe('DAY_RUNOFF');
      // Voter identities MUST be hidden even though revealVoterIdentities=true!
      const dayTallyEvt = dayTally.nextState.eventLog.find((e) => e.actionType === 'VOTE_TALLY');
      expect(dayTallyEvt?.metadata?.vote?.tallies.every((t) => !t.voters)).toBe(true);

      // Runoff: alpha_wolf (3) + werewolf (2) = 5 votes on p5 (> 7/2 = 3.5) vs villagers (4 votes on p6)
      let runoff = castRunoffVote(dayTally.nextState, 'p1', 'p5'); // 3
      runoff = castRunoffVote(runoff, 'p2', 'p5'); // +2 = 5
      runoff = castRunoffVote(runoff, 'p5', 'p6'); // 1
      runoff = castRunoffVote(runoff, 'p6', 'p6'); // 2
      runoff = castRunoffVote(runoff, 'p7', 'p6'); // 3
      runoff = castRunoffVote(runoff, 'p8', 'p6'); // 4

      const runoffTally = tallyRunoffVotes(runoff);
      expect(runoffTally.outcome.type).toBe('EXECUTE');
      expect(runoffTally.outcome.targetPlayerId).toBe('p5');

      // Next night: alphaWolfHowlActiveToday resets to false & wolves still hunt normally
      const nightRes = resolveNight(runoffTally.nextState, {
        wolfPack: { targets: ['p8'] },
      });
      expect(nightRes.nextState.alphaWolfHowlActiveToday).toBe(false);
      expect(nightRes.nextState.alphaWolfHowlUsed).toBe(true);
      expect(nightRes.nextState.players[7].isAlive).toBe(false);
    });

    it('supports drunk awakening into alpha_wolf at round >= 3', () => {
      let state = createInitialGameState(
        makePlayers(6).map((p, idx) =>
          idx === 0 ? { ...p, drunkRealRoleId: 'alpha_wolf' } : p
        ),
        ['drunk', 'werewolf', 'villager', 'villager', 'villager', 'villager']
      );
      state.players[1].isAlive = false; // werewolf dead
      state = startDayPhase(state);

      // Round 1: still drunk -> cannot howl
      expect(() => executeAlphaWolfHowl(state, 'p1')).toThrow();

      // Round 3: drunk effective role is alpha_wolf -> can howl
      state.roundNumber = 3;
      const { nextState } = executeAlphaWolfHowl(state, 'p1');
      expect(nextState.alphaWolfHowlActiveToday).toBe(true);
    });
  });

  // =========================================================================
  // 3. VOODOO WOLF (Sói Trù Yểm)
  // =========================================================================
  describe('Voodoo Wolf (voodoo_wolf) — Charges, Turn Plan, Validation & Resolution', () => {
    it('initializes 2 charges for 6-11 players and 3 charges for 12-16 players', () => {
      const state8 = createInitialGameState(makePlayers(8), [
        'voodoo_wolf',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);
      expect(state8.players[0].voodooChargesLeft).toBe(2);

      const state12 = createInitialGameState(makePlayers(12), [
        'voodoo_wolf',
        'werewolf',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);
      expect(state12.players[0].voodooChargesLeft).toBe(3);
    });

    it('registers turn at priority 36, optional skip policy, and fakes turn when charges=0 or dead', () => {
      const state = createInitialGameState(makePlayers(6), [
        'voodoo_wolf',
        'werewolf',
        'seer',
        'villager',
        'villager',
        'villager',
      ]);
      const plan1 = generateNightTurnPlan(state);
      const voodooTurn = plan1.find((t) => t.turnKey === 'voodoo_wolf');
      expect(voodooTurn).toBeDefined();
      expect(voodooTurn?.priority).toBe(36);
      expect(voodooTurn?.canAct).toBe(true);
      expect(voodooTurn?.isFake).toBe(false);
      expect(voodooTurn?.activePlayerIds).toEqual(['p1']);
      expect(getNightTurnSkipPolicy('voodoo_wolf').canSkip).toBe(true);
      expect(getNightTurnSkipPolicy('night_voodoo_wolf').canSkip).toBe(true);

      // Out of charges -> fake turn
      state.players[0].voodooChargesLeft = 0;
      const planEmpty = generateNightTurnPlan(state);
      const voodooTurnEmpty = planEmpty.find((t) => t.turnKey === 'voodoo_wolf');
      expect(voodooTurnEmpty?.canAct).toBe(false);
      expect(voodooTurnEmpty?.isFake).toBe(true);
      expect(voodooTurnEmpty?.activePlayerIds).toEqual([]);
    });

    it('validates voodoo_wolf actions: allows skip, self, fellow wolf; rejects dead, consecutive target, or 0 charges', () => {
      const state = createInitialGameState(makePlayers(6), [
        'voodoo_wolf', // p1
        'werewolf',    // p2
        'villager',    // p3
        'villager',    // p4
        'villager',    // p5
        'villager',    // p6
      ]);
      state.players[5].isAlive = false; // p6 dead
      state.lastVoodooTargetId = 'p3';

      // Skip allowed
      const accSkip: NightActions = {};
      applyAndValidateNightAction({
        gameState: state,
        settings: state.settings,
        accumulator: accSkip,
        playerId: 'p1',
        turnKey: 'voodoo_wolf',
        action: { isSkip: true },
        mode: 'SINGLE_DEVICE',
      });
      expect(accSkip.voodoo_wolf?.isSkip).toBe(true);

      // Self targeting allowed
      const accSelf: NightActions = {};
      applyAndValidateNightAction({
        gameState: state,
        settings: state.settings,
        accumulator: accSelf,
        playerId: 'p1',
        turnKey: 'voodoo_wolf',
        action: { targetId: 'p1' },
        mode: 'SINGLE_DEVICE',
      });
      expect(accSelf.voodoo_wolf?.targetId).toBe('p1');

      // Fellow wolf targeting allowed
      const accAlly: NightActions = {};
      applyAndValidateNightAction({
        gameState: state,
        settings: state.settings,
        accumulator: accAlly,
        playerId: 'p1',
        turnKey: 'voodoo_wolf',
        action: { targetId: 'p2' },
        mode: 'SINGLE_DEVICE',
      });
      expect(accAlly.voodoo_wolf?.targetId).toBe('p2');

      // Consecutive same target rejected
      expect(() =>
        applyAndValidateNightAction({
          gameState: state,
          settings: state.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'voodoo_wolf',
          action: { targetId: 'p3' },
          mode: 'SINGLE_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      // Dead target rejected
      expect(() =>
        applyAndValidateNightAction({
          gameState: state,
          settings: state.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'voodoo_wolf',
          action: { targetId: 'p6' },
          mode: 'SINGLE_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      // 0 charges rejected
      state.players[0].voodooChargesLeft = 0;
      expect(() =>
        applyAndValidateNightAction({
          gameState: state,
          settings: state.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'voodoo_wolf',
          action: { targetId: 'p4' },
          mode: 'SINGLE_DEVICE',
        })
      ).toThrow(NightActionValidationError);
    });

    it('silences target, removes voting weight, does not stall canHostTallyEarly, and runs alongside Spellcaster without overwriting', () => {
      const state = createInitialGameState(makePlayers(7), [
        'voodoo_wolf', // p1
        'werewolf',    // p2
        'spellcaster', // p3
        'villager',    // p4
        'villager',    // p5
        'villager',    // p6
        'villager',    // p7
      ]);

      const { nextState: day1 } = executeNightPhase(state, {
        wolfPack: { targets: ['p7'] },
        spellcaster: { targetId: 'p4' },
        voodoo_wolf: { targetId: 'p5' },
      });

      expect(day1.players[0].voodooChargesLeft).toBe(1);
      expect(day1.lastVoodooTargetId).toBe('p5');
      expect(day1.mutedPlayerId).toBe('p4');
      expect(day1.voodooSilencedPlayerId).toBe('p5');
      expect(day1.mutedPlayerIds).toEqual(['p4', 'p5']);
      expect(day1.players[3].isMuted).toBe(true); // p4
      expect(day1.players[4].isMuted).toBe(true); // p5

      // Public timeline has VOODOO_SILENCE announcement
      const publicTimeline = buildPublicTimeline(day1);
      expect(publicTimeline.some((i) => i.actionType === 'VOODOO_SILENCE')).toBe(true);

      // Post-game consolidation deduplicates dawn VOODOO_SILENCE
      const grouped = groupMatchEventsForTimeline(day1.eventLog);
      const consolidated = consolidateRoundEventsForPostGame(grouped.roundGroups[0]);
      expect(consolidated.filter((e) => e.actionType === 'VOODOO_SILENCE')).toHaveLength(1);

      // p4 (Spellcaster muted) can still vote (weight 1); p5 (Voodoo silenced) has weight 0!
      expect(getEffectiveVoterWeight(day1, day1.players[3])).toBe(1);
      expect(getEffectiveVoterWeight(day1, day1.players[4])).toBe(0);

      // Casting vote as p5 is ignored
      let voted = castDayVote(day1, 'p5', 'p1');
      expect(voted.dayState?.ballots['p5']).toBeUndefined();

      // canHostTallyEarly returns true even without p5's ballot
      voted = castDayVote(voted, 'p1', 'p6');
      voted = castDayVote(voted, 'p2', 'p6');
      voted = castDayVote(voted, 'p3', 'p6');
      voted = castDayVote(voted, 'p4', 'p6');
      voted = castDayVote(voted, 'p6', 'p1');
      expect(canHostTallyEarly(voted)).toBe(true);
    });

    it('handles Transporter swap, Alchemist Sustain block, Alchemist Cleanse removal, and Voodoo Wolf dying same night', () => {
      // 1. Transporter swaps p4 & p5 -> voodoo targeting p4 hits p5
      const sSwap = createInitialGameState(makePlayers(7), [
        'voodoo_wolf', // p1
        'werewolf',    // p2
        'transporter', // p3
        'villager',    // p4
        'villager',    // p5
        'villager',    // p6
        'villager',    // p7
      ]);
      const resSwap = resolveNight(sSwap, {
        transporter: { target1: 'p4', target2: 'p5' },
        wolfPack: { targets: ['p7'] },
        voodoo_wolf: { targetId: 'p4' },
      });
      expect(resSwap.nextState.voodooSilencedPlayerId).toBe('p5');
      expect(resSwap.nextState.lastVoodooTargetId).toBe('p4'); // raw target tracked

      // 2. Alchemist Sustain blocks voodoo silence
      const sSustain = createInitialGameState(makePlayers(7), [
        'voodoo_wolf', // p1
        'werewolf',    // p2
        'alchemist',   // p3
        'villager',    // p4
        'villager',    // p5
        'villager',    // p6
        'villager',    // p7
      ]);
      const resSustain = resolveNight(sSustain, {
        wolfPack: { targets: ['p7'] },
        alchemist: { mode: 'SUSTAIN', targetId: 'p4' },
        voodoo_wolf: { targetId: 'p4' },
      });
      expect(resSustain.nextState.voodooSilencedPlayerId).toBeNull();
      expect(resSustain.nextState.players[0].voodooChargesLeft).toBe(1);

      // 3. Alchemist Cleanse removes voodoo silence and sets hadDebuff=true
      const sCleanse = createInitialGameState(makePlayers(7), [
        'voodoo_wolf', // p1
        'werewolf',    // p2
        'alchemist',   // p3
        'villager',    // p4
        'villager',    // p5
        'villager',    // p6
        'villager',    // p7
      ]);
      const resCleanse = resolveNight(sCleanse, {
        wolfPack: { targets: ['p7'] },
        alchemist: { mode: 'CLEANSE', targetId: 'p4' },
        voodoo_wolf: { targetId: 'p4' },
      });
      expect(resCleanse.nextState.voodooSilencedPlayerId).toBeNull();
      expect(resCleanse.nextState.alchemistCleanseResult).toEqual({
        targetId: 'p4',
        hadDebuff: true,
      });

      // 4. Voodoo Wolf dies later same night (Witch poison) -> curse still takes effect on p4!
      const sDie = createInitialGameState(makePlayers(7), [
        'voodoo_wolf', // p1
        'werewolf',    // p2
        'witch',       // p3
        'villager',    // p4
        'villager',    // p5
        'villager',    // p6
        'villager',    // p7
      ]);
      const resDie = resolveNight(sDie, {
        wolfPack: { targets: ['p7'] },
        voodoo_wolf: { targetId: 'p4' },
        witch: { poisonTargetId: 'p1' },
      });
      expect(resDie.nextState.players[0].isAlive).toBe(false); // voodoo_wolf died
      expect(resDie.nextState.voodooSilencedPlayerId).toBe('p4'); // curse still active!
      expect(resDie.nextState.players[3].isMuted).toBe(true);
    });
  });
});
