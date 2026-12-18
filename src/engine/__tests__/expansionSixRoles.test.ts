import { describe, expect, it } from 'bun:test';
import {
  createInitialGameState,
  evaluateBearGrowl,
  executeDayVote,
  executeNightPhase,
  executePriestHolyWater,
} from '../gameEngine';
import { buildPublicTimeline } from '../matchLog';
import { formatMatchEventText } from '../matchLogFormatter';
import {
  applyAndValidateNightAction,
  NightActionValidationError,
  resolveTransportedTarget,
} from '../nightActionValidator';
import { resolveNight } from '../nightResolution';
import { getNightTurnSkipPolicy } from '../nightTurnPolicy';
import { generateNightTurnPlan } from '../turnPlan';
import type { NightActions } from '../types';
import { checkWinCondition } from '../winConditions';
import { createTestGame } from './testHelpers';

describe('Engine - Wave 4 Expansion (6 New Roles & Cross-Interactions)', () => {
  // =========================================================================
  // 1. TURN PLAN & NIGHT TURN POLICY
  // =========================================================================
  describe('Turn Plan & Skip Policy for New Roles', () => {
    it('schedules transporter(19), medium(44 on R2+ with deaths), arsonist(52), vigilante(53) in correct order', () => {
      const game = createTestGame([
        'transporter',
        'shadow_wolf',
        'medium',
        'arsonist',
        'vigilante',
        'priest',
      ]);

      // Night 1: Medium does not wake because round === 1 and deaths === 0
      const plan1 = generateNightTurnPlan(game);
      expect(plan1.map((t) => t.turnKey)).toEqual([
        'transporter',
        'wolf_pack',
        'arsonist',
        'vigilante',
      ]);
      expect(plan1.find((t) => t.turnKey === 'transporter')?.priority).toBe(19);
      expect(plan1.find((t) => t.turnKey === 'wolf_pack')?.activePlayerIds).toEqual(['p2']);
      expect(plan1.find((t) => t.turnKey === 'arsonist')?.priority).toBe(52);
      expect(plan1.find((t) => t.turnKey === 'vigilante')?.priority).toBe(53);

      // Night 2 without deaths: Medium still absent
      game.roundNumber = 2;
      const plan2NoDeaths = generateNightTurnPlan(game);
      expect(plan2NoDeaths.find((t) => t.turnKey === 'medium')).toBeUndefined();

      // Night 2 with at least 1 death: Medium wakes at priority 44
      game.players[5].isAlive = false;
      game.deaths.push({
        playerId: 'p6',
        roleId: 'priest',
        roundNumber: 1,
        phase: 'NIGHT',
        cause: 'WOLF_PACK',
        cascadeDepth: 0,
      });
      const plan2WithDeath = generateNightTurnPlan(game);
      const mediumTurn = plan2WithDeath.find((t) => t.turnKey === 'medium');
      expect(mediumTurn).toBeDefined();
      expect(mediumTurn!.priority).toBe(44);
      expect(mediumTurn!.canAct).toBe(true);
      expect(mediumTurn!.activePlayerIds).toEqual(['p3']);
    });

    it('creates fake turns for stripped village roles & 0-bullet vigilante, while arsonist stays active', () => {
      const game = createTestGame([
        'transporter',
        'medium',
        'arsonist',
        'vigilante',
        'shadow_wolf',
        'villager',
      ]);
      game.roundNumber = 2;
      game.players[5].isAlive = false;
      game.deaths.push({
        playerId: 'p6',
        roleId: 'villager',
        roundNumber: 1,
        phase: 'NIGHT',
        cause: 'WOLF_PACK',
        cascadeDepth: 0,
      });

      // Vigilante out of bullets -> fake turn
      game.players[3].vigilanteBulletsLeft = 0;
      const planNoBullets = generateNightTurnPlan(game);
      const vigTurn = planNoBullets.find((t) => t.turnKey === 'vigilante');
      expect(vigTurn?.isFake).toBe(true);
      expect(vigTurn?.canAct).toBe(false);

      // Village stripped -> transporter, medium, vigilante fake; arsonist still canAct
      game.players[3].vigilanteBulletsLeft = 2;
      game.villagePowerStripped = true;
      const planStripped = generateNightTurnPlan(game);
      expect(planStripped.find((t) => t.turnKey === 'transporter')?.isFake).toBe(true);
      expect(planStripped.find((t) => t.turnKey === 'medium')?.isFake).toBe(true);
      expect(planStripped.find((t) => t.turnKey === 'vigilante')?.isFake).toBe(true);
      expect(planStripped.find((t) => t.turnKey === 'arsonist')?.canAct).toBe(true);
    });

    it('supports standard optional skip policy for all 4 active night roles', () => {
      for (const key of [
        'transporter',
        'night_transporter',
        'medium',
        'night_medium',
        'arsonist',
        'night_arsonist',
        'vigilante',
        'night_vigilante',
      ]) {
        expect(getNightTurnSkipPolicy(key)).toEqual({
          canSkip: true,
          hasDedicatedSkipUi: false,
          skipButtonLabel: 'Bỏ qua đêm nay',
        });
      }
    });
  });

  // =========================================================================
  // 2. TRANSPORTER (Kẻ đổi chỗ)
  // =========================================================================
  describe('Transporter (transporter)', () => {
    it('resolveTransportedTarget swaps target1 and target2 symmetrically and is a no-op on skip', () => {
      expect(resolveTransportedTarget('p2', { target1: 'p2', target2: 'p5' })).toBe('p5');
      expect(resolveTransportedTarget('p5', { target1: 'p2', target2: 'p5' })).toBe('p2');
      expect(resolveTransportedTarget('p3', { target1: 'p2', target2: 'p5' })).toBe('p3');
      expect(resolveTransportedTarget('p2', { isSkip: true })).toBe('p2');
    });

    it('validates distinct living targets (self allowed) and supports skip', () => {
      const game = createTestGame([
        'transporter',
        'werewolf',
        'seer',
        'villager',
        'villager',
        'villager',
      ]);
      const acc: NightActions = {};

      // Same target rejected
      expect(() =>
        applyAndValidateNightAction({
          gameState: game,
          settings: game.settings,
          accumulator: acc,
          playerId: 'p1',
          turnKey: 'transporter',
          action: { target1: 'p2', target2: 'p2' },
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      // Self + other living target allowed
      applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: acc,
        playerId: 'p1',
        turnKey: 'transporter',
        action: { target1: 'p1', target2: 'p4' },
        mode: 'MULTI_DEVICE',
      });
      expect(acc.transporter).toEqual({ target1: 'p1', target2: 'p4' });
    });

    it('redirects wolf kill, seer inspect (while hiding swap), bodyguard, witch poison, and arsonist douse', () => {
      const game = createTestGame([
        'transporter', // p1
        'werewolf',    // p2
        'seer',        // p3
        'bodyguard',   // p4
        'witch',       // p5
        'arsonist',    // p6
        'villager',    // p7
        'villager',    // p8
      ]);

      // Swap p7 (villager) and p2 (werewolf)
      const acc: NightActions = {};
      applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: acc,
        playerId: 'p1',
        turnKey: 'transporter',
        action: { target1: 'p7', target2: 'p2' },
        mode: 'MULTI_DEVICE',
      });

      // Seer inspects p7 -> secretly gets p2 (WEREWOLF) while targetId stays p7!
      const seerValRes = applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: acc,
        playerId: 'p3',
        turnKey: 'seer',
        action: { targetId: 'p7' },
        mode: 'MULTI_DEVICE',
      });
      expect(seerValRes.seerInvestigationResult).toEqual({
        targetId: 'p7',
        result: 'WEREWOLF',
      });

      // Wolves target p7 -> redirected to p2 (themselves!); Witch poisons p2 -> redirected to p7;
      // Arsonist douses p2 -> redirected to p7; Bodyguard protects p8 -> stays p8
      const { nextState, output } = resolveNight(game, {
        transporter: { target1: 'p7', target2: 'p2' },
        wolfPack: { targets: ['p7'] },
        seer: { targetId: 'p7' },
        witch: { poisonTargetId: 'p2' },
        arsonist: { mode: 'DOUSE', targetIds: ['p2'] },
        bodyguard: { targetId: 'p8' },
      });

      expect(output.infoResults.seerResult).toEqual({
        targetId: 'p7',
        result: 'WEREWOLF',
      });
      // p2 died from wolf bite redirected to p2; p7 died from poison redirected to p7 & got doused!
      expect(nextState.players.find((p) => p.id === 'p2')!.isAlive).toBe(false);
      expect(nextState.deaths.find((d) => d.playerId === 'p2')?.cause).toBe('WOLF_PACK');
      expect(nextState.players.find((p) => p.id === 'p7')!.isAlive).toBe(false);
      expect(nextState.players.find((p) => p.id === 'p7')!.isDoused).toBe(true);
      expect(nextState.deaths.find((d) => d.playerId === 'p7')?.cause).toBe('WITCH_POISON');
      expect(nextState.eventLog.some((e) => e.actionType === 'SWAP' && e.outcome === 'SUCCESS')).toBe(
        true
      );
    });

    it('redirects bodyguard shield onto swapped victim and saves them', () => {
      const game = createTestGame([
        'transporter', // p1
        'bodyguard',   // p2
        'werewolf',    // p3
        'villager',    // p4
        'villager',    // p5
        'villager',    // p6
      ]);

      // Swap p4 and p5; Bodyguard protects p4 (lands on p5); Wolves bite p4 (lands on p5) -> p5 saved!
      const { nextState } = resolveNight(game, {
        transporter: { target1: 'p4', target2: 'p5' },
        bodyguard: { targetId: 'p4' },
        wolfPack: { targets: ['p4'] },
      });

      expect(nextState.players.find((p) => p.id === 'p4')!.isAlive).toBe(true);
      expect(nextState.players.find((p) => p.id === 'p5')!.isAlive).toBe(true);
      expect(
        nextState.eventLog.some(
          (e) =>
            e.actionType === 'ATTACK' &&
            e.outcome === 'BLOCKED_BY_BODYGUARD' &&
            e.targets[0]?.playerId === 'p5'
        )
      ).toBe(true);
    });

    it('does NOT swap medium (dead player), arsonist.ignite, witch.heal, or Night 1 setup roles', () => {
      const game = createTestGame([
        'transporter', // p1
        'cupid',       // p2
        'doppelganger',// p3
        'medium',      // p4
        'arsonist',    // p5
        'witch',       // p6
        'werewolf',    // p7
        'villager',    // p8
      ]);
      // Mark p8 dead in R1 so medium can inspect p8 in R2
      const { nextState: r1State } = resolveNight(game, {
        transporter: { target1: 'p2', target2: 'p6' },
        cupid: { target1: 'p2', target2: 'p3' }, // should NOT swap p2/p6
        doppelganger: { targetId: 'p6' },       // should NOT swap p6->p2
        arsonist: { mode: 'DOUSE', targetIds: ['p8'] },
        wolfPack: { targets: ['p8'] },
      });

      expect(r1State.players.find((p) => p.id === 'p2')!.loverId).toBe('p3');
      expect(r1State.players.find((p) => p.id === 'p3')!.loverId).toBe('p2');
      expect(r1State.players.find((p) => p.id === 'p3')!.doppelgangerTargetId).toBe('p6');

      // Mark p7 doused and test Night 2: Medium inspects dead p8 while p4 & p7 are swapped, Arsonist ignites, Witch heals p7
      r1State.roundNumber = 2;
      r1State.phase = 'NIGHT';
      r1State.players.find((p) => p.id === 'p7')!.isDoused = true;
      const { nextState: r2State, output: r2Out } = resolveNight(r1State, {
        transporter: { target1: 'p4', target2: 'p7' },
        medium: { targetId: 'p8' }, // dead player p8 NOT swapped
        arsonist: { mode: 'IGNITE' }, // ignites doused p7
      });

      expect(r2Out.infoResults.mediumResult).toEqual({
        targetId: 'p8',
        roleId: 'villager',
        faction: 'VILLAGER',
      });
      expect(r2State.players.find((p) => p.id === 'p7')!.isAlive).toBe(false);
      expect(r2State.deaths.find((d) => d.playerId === 'p7')?.cause).toBe('ARSONIST_BURN');
    });
  });

  // =========================================================================
  // 3. SHADOW WOLF (Sói ẩn mình) — FULL INTERACTION MATRIX
  // =========================================================================
  describe('Shadow Wolf (shadow_wolf) Matrix', () => {
    it('fools Seer (FACTION & EXACT_ROLE), Apprentice Seer, P.I., and Fox (while Fox keeps power!)', () => {
      // Seating: p1(shadow_wolf), p2(seer), p3(apprentice_seer), p4(pi), p5(fox), p6(villager), p7(villager), p8(lycan)
      const game = createTestGame([
        'shadow_wolf',
        'seer',
        'apprentice_seer',
        'pi',
        'fox',
        'villager',
        'villager',
        'lycan',
      ]);

      // 1. Seer FACTION mode -> VILLAGER on shadow_wolf; WEREWOLF on lycan
      const accFaction: NightActions = {};
      const seerFactionShadow = applyAndValidateNightAction({
        gameState: game,
        settings: { ...game.settings, seerRevealMode: 'FACTION' },
        accumulator: accFaction,
        playerId: 'p2',
        turnKey: 'seer',
        action: { targetId: 'p1' },
        mode: 'MULTI_DEVICE',
      });
      expect(seerFactionShadow.seerInvestigationResult?.result).toBe('VILLAGER');

      // 2. Seer EXACT_ROLE mode -> 'villager' on shadow_wolf; 'werewolf' on lycan
      const seerExactShadow = applyAndValidateNightAction({
        gameState: game,
        settings: { ...game.settings, seerRevealMode: 'EXACT_ROLE' },
        accumulator: {},
        playerId: 'p2',
        turnKey: 'seer',
        action: { targetId: 'p1' },
        mode: 'MULTI_DEVICE',
      });
      expect(seerExactShadow.seerInvestigationResult?.result).toBe('villager');

      const seerExactLycan = applyAndValidateNightAction({
        gameState: game,
        settings: { ...game.settings, seerRevealMode: 'EXACT_ROLE' },
        accumulator: {},
        playerId: 'p2',
        turnKey: 'seer',
        action: { targetId: 'p8' },
        mode: 'MULTI_DEVICE',
      });
      expect(seerExactLycan.seerInvestigationResult?.result).toBe('werewolf');

      // 3. P.I. inspecting cluster [p1(shadow_wolf), p2(seer), p3(apprentice_seer)] -> hasWerewolf: false
      const piRes = applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: {},
        playerId: 'p4',
        turnKey: 'pi',
        action: { targetId: 'p2' },
        mode: 'MULTI_DEVICE',
      });
      expect(piRes.piInvestigationResult?.hasWerewolf).toBe(false);

      // 4. Fox inspecting cluster [p8(lycan), p1(shadow_wolf), p2(seer)] vs [p1(shadow_wolf), p2(seer), p3(apprentice_seer)]:
      // At p2: neighbors are p1(shadow_wolf) and p3(apprentice_seer) -> hasWerewolf: false, YET keptPower: true!
      const foxValRes = applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: {},
        playerId: 'p5',
        turnKey: 'fox',
        action: { targetId: 'p2' },
        mode: 'MULTI_DEVICE',
      });
      expect(foxValRes.foxInvestigationResult?.hasWerewolf).toBe(false);
      expect(foxValRes.foxInvestigationResult?.keptPower).toBe(true);

      // Resolve night with Fox inspecting p2 -> Fox reads safe AND does NOT lose power!
      const { nextState, output } = resolveNight(game, {
        fox: { targetId: 'p2' },
        pi: { targetId: 'p2' },
        seer: { targetId: 'p1' },
      });
      expect(output.infoResults.seerResult?.result).toBe('VILLAGER');
      expect(output.infoResults.piResult?.hasWerewolf).toBe(false);
      expect(output.infoResults.foxResult?.hasWerewolf).toBe(false);
      expect(output.infoResults.foxResult?.keptPower).toBe(true);
      expect(nextState.foxLostPower).toBe(false);

      // 5. Apprentice Seer after Seer dies -> also reads shadow_wolf as VILLAGER
      nextState.players[1].isAlive = false; // kill seer p2
      nextState.roundNumber = 2;
      const appRes = resolveNight(nextState, {
        apprenticeSeer: { targetId: 'p1' },
      });
      expect(appRes.output.infoResults.seerResult?.result).toBe('VILLAGER');
      expect(appRes.output.infoResults.apprenticeSeerResult?.result).toBe('VILLAGER');
    });

    it('is detected by Aura Seer (SPECIAL), Bear Tamer (growls), Medium (WEREWOLF), Priest (kills), and counts as Wolf in winConditions', () => {
      // Seating: p1(shadow_wolf), p2(bear_tamer), p3(villager), p4(aura_seer), p5(medium), p6(priest)
      const game = createTestGame([
        'shadow_wolf',
        'bear_tamer',
        'villager',
        'aura_seer',
        'medium',
        'priest',
      ]);

      // Bear Tamer sitting next to Shadow Wolf -> growls!
      expect(evaluateBearGrowl(game)).toBe(true);

      // Aura Seer inspects Shadow Wolf -> SPECIAL!
      const auraRes = resolveNight(game, {
        auraSeer: { targetId: 'p1' },
      });
      expect(auraRes.output.infoResults.auraResult).toEqual({
        targetId: 'p1',
        result: 'SPECIAL',
      });

      // Win condition: Shadow Wolf counts as active wolf (game not over while shadow_wolf lives)
      expect(checkWinCondition(game)).toBeNull();

      // Priest Holy Water on Shadow Wolf in DAY_DISCUSS -> kills Shadow Wolf & Villagers win!
      game.phase = 'DAY_DISCUSS';
      const holyRes = executePriestHolyWater(game, 'p6', 'p1');
      expect(holyRes.hitWolf).toBe(true);
      expect(holyRes.killedPlayerId).toBe('p1');
      expect(holyRes.nextState.players.find((p) => p.id === 'p1')!.isAlive).toBe(false);
      expect(holyRes.winOutcome?.winner).toBe('VILLAGER');

      // Medium inspects dead Shadow Wolf -> sees real roleId 'shadow_wolf' & faction 'WEREWOLF'
      const gameWithTwoWolves = createTestGame([
        'shadow_wolf',
        'werewolf',
        'medium',
        'priest',
        'villager',
        'villager',
      ]);
      gameWithTwoWolves.phase = 'DAY_DISCUSS';
      const afterPriest = executePriestHolyWater(gameWithTwoWolves, 'p4', 'p1').nextState;
      afterPriest.roundNumber = 2;
      afterPriest.phase = 'NIGHT';
      const medRes = resolveNight(afterPriest, {
        medium: { targetId: 'p1' },
      });
      expect(medRes.output.infoResults.mediumResult).toEqual({
        targetId: 'p1',
        roleId: 'shadow_wolf',
        faction: 'WEREWOLF',
      });
    });
  });

  // =========================================================================
  // 4. MEDIUM (Thầy đồng)
  // =========================================================================
  describe('Medium (medium)', () => {
    it('rejects living players and reveals real role/faction ignoring Lycan/Shadow Wolf disguise', () => {
      const game = createTestGame([
        'medium',
        'lycan',
        'shadow_wolf',
        'werewolf',
        'villager',
        'villager',
      ]);
      game.roundNumber = 2;

      // Living target rejected
      expect(() =>
        applyAndValidateNightAction({
          gameState: game,
          settings: game.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'medium',
          action: { targetId: 'p2' },
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      // Kill Lycan p2 -> Medium reads real roleId 'lycan' and faction 'VILLAGER'
      game.players[1].isAlive = false;
      const acc: NightActions = {};
      const valRes = applyAndValidateNightAction({
        gameState: game,
        settings: game.settings,
        accumulator: acc,
        playerId: 'p1',
        turnKey: 'medium',
        action: { targetId: 'p2' },
        mode: 'MULTI_DEVICE',
      });
      expect(valRes.mediumInvestigationResult).toEqual({
        targetId: 'p2',
        roleId: 'lycan',
        faction: 'VILLAGER',
      });

      const { nextState, output } = resolveNight(game, acc);
      expect(output.infoResults.mediumResult).toEqual({
        targetId: 'p2',
        roleId: 'lycan',
        faction: 'VILLAGER',
      });
      const inspectEvt = nextState.eventLog.find((e) => e.actionType === 'INSPECT');
      expect(inspectEvt?.metadata?.inspectedRoleId).toBe('lycan');
      expect(inspectEvt?.metadata?.inspectedFaction).toBe('VILLAGER');
      expect(formatMatchEventText(inspectEvt!, { mode: 'POST_GAME' })).toContain('Thầy đồng');
    });
  });

  // =========================================================================
  // 5. ARSONIST (Kẻ phóng hỏa)
  // =========================================================================
  describe('Arsonist (arsonist)', () => {
    it('enforces 1 douse target on 6-7 player tables and 1-2 douse targets on 8+ player tables, rejecting ignite with 0 doused', () => {
      const game6 = createTestGame([
        'arsonist',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);

      expect(() =>
        applyAndValidateNightAction({
          gameState: game6,
          settings: game6.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'arsonist',
          action: { mode: 'IGNITE' },
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      expect(() =>
        applyAndValidateNightAction({
          gameState: game6,
          settings: game6.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'arsonist',
          action: { mode: 'DOUSE', targetIds: ['p1'] },
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      // 6-player table rejects 2 douse targets
      expect(() =>
        applyAndValidateNightAction({
          gameState: game6,
          settings: game6.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'arsonist',
          action: { mode: 'DOUSE', targetIds: ['p2', 'p3'] },
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      const acc6: NightActions = {};
      applyAndValidateNightAction({
        gameState: game6,
        settings: game6.settings,
        accumulator: acc6,
        playerId: 'p1',
        turnKey: 'arsonist',
        action: { mode: 'DOUSE', targetIds: ['p2'] },
        mode: 'MULTI_DEVICE',
      });
      expect(acc6.arsonist).toEqual({ mode: 'DOUSE', targetIds: ['p2'] });

      // 7-player table also caps at 1 douse/night
      const game7 = createTestGame([
        'arsonist',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);
      expect(() =>
        applyAndValidateNightAction({
          gameState: game7,
          settings: game7.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'arsonist',
          action: { mode: 'DOUSE', targetIds: ['p2', 'p3'] },
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);

      // 8-player table allows 2 douse targets/night
      const game8 = createTestGame([
        'arsonist',
        'werewolf',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);
      const acc8: NightActions = {};
      applyAndValidateNightAction({
        gameState: game8,
        settings: game8.settings,
        accumulator: acc8,
        playerId: 'p1',
        turnKey: 'arsonist',
        action: { mode: 'DOUSE', targetIds: ['p2', 'p3'] },
        mode: 'MULTI_DEVICE',
      });
      expect(acc8.arsonist).toEqual({ mode: 'DOUSE', targetIds: ['p2', 'p3'] });
    });

    it('ignites piercing Bodyguard, Witch heal, and Elder armor without stripping powers, then wins sole survivor (8p table)', () => {
      const game = createTestGame(
        ['arsonist', 'elder', 'bodyguard', 'witch', 'werewolf', 'villager', 'villager', 'villager'],
        { witchHealMode: 'AOE' }
      );

      // Night 1: Arsonist douses elder(p2) & bodyguard(p3)
      const n1 = executeNightPhase(game, {
        arsonist: { mode: 'DOUSE', targetIds: ['p2', 'p3'] },
        wolfPack: { targets: ['p6'] },
      });
      expect(n1.nextState.players.find((p) => p.id === 'p2')!.isDoused).toBe(true);
      expect(n1.nextState.players.find((p) => p.id === 'p3')!.isDoused).toBe(true);
      expect(n1.winOutcome).toBeNull();

      // Night 2: Arsonist douses witch(p4) & werewolf(p5)
      n1.nextState.roundNumber = 2;
      n1.nextState.phase = 'NIGHT';
      const n2 = executeNightPhase(n1.nextState, {
        arsonist: { mode: 'DOUSE', targetIds: ['p4', 'p5'] },
        wolfPack: { targets: ['p7'] },
        bodyguard: { targetId: 'p3' },
      });
      expect(n2.winOutcome).toBeNull();

      // Night 3: Arsonist ignites ALL 4 (elder, bodyguard, witch, werewolf) even with BG on elder and Witch heal, while witch poisons p8
      n2.nextState.roundNumber = 3;
      n2.nextState.phase = 'NIGHT';
      const n3 = executeNightPhase(n2.nextState, {
        arsonist: { mode: 'IGNITE' },
        bodyguard: { targetId: 'p2' },
        witch: { heal: true, poisonTargetId: 'p8' },
        wolfPack: { targets: ['p2'] },
      });

      for (const id of ['p2', 'p3', 'p4', 'p5', 'p8']) {
        const p = n3.nextState.players.find((pl) => pl.id === id)!;
        expect(p.isAlive).toBe(false);
        expect(p.isDoused).toBe(false);
      }
      expect(n3.nextState.villagePowerStripped).toBe(false); // Elder burn does NOT strip!
      expect(n3.winOutcome?.winner).toBe('ARSONIST');
      expect(n3.winOutcome?.winningPlayerIds).toEqual(['p1']);
    });

    it('blocks Villagers/Wolves from winning while Arsonist lives and resolves 1v1 deadlock cleanly', () => {
      const game = createTestGame([
        'arsonist',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);
      // Kill all except arsonist(p1) and villager(p3) -> ARSONIST wins 1v1 against non-killer!
      for (const id of ['p2', 'p4', 'p5', 'p6']) {
        game.players.find((p) => p.id === id)!.isAlive = false;
      }
      expect(checkWinCondition(game)?.winner).toBe('ARSONIST');

      // With werewolf(p2) alive and villager(p3) dead -> NOT over (wolf can bite arsonist!)
      game.players.find((p) => p.id === 'p2')!.isAlive = true;
      expect(checkWinCondition(game)).toBeNull();

      // With werewolf(p2) dead and 2 villagers(p3, p4) alive -> Villagers do NOT win prematurely!
      game.players.find((p) => p.id === 'p2')!.isAlive = false;
      game.players.find((p) => p.id === 'p3')!.isAlive = true;
      game.players.find((p) => p.id === 'p4')!.isAlive = true;
      expect(checkWinCondition(game)).toBeNull();
    });

    it('clears isDoused on Arsonist death unless Doppelganger inherits Arsonist', () => {
      // Case A: No Doppelganger -> cleared
      const gameNoDg = createTestGame([
        'arsonist',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);
      gameNoDg.players[2].isDoused = true;
      const dayKill = executeDayVote(gameNoDg, 'p1');
      expect(dayKill.nextState.players.every((p) => !p.isDoused)).toBe(true);

      // Case B: Doppelganger copied Arsonist -> preserved!
      const gameWithDg = createTestGame([
        'arsonist',
        'doppelganger',
        'werewolf',
        'villager',
        'villager',
        'villager',
      ]);
      gameWithDg.players[1].doppelgangerTargetId = 'p1';
      gameWithDg.players[3].isDoused = true;
      const dayKillWithDg = executeDayVote(gameWithDg, 'p1');
      expect(dayKillWithDg.nextState.players[1].roleId).toBe('arsonist');
      expect(dayKillWithDg.nextState.players[3].isDoused).toBe(true);
    });
  });

  // =========================================================================
  // 6. VIGILANTE (Kẻ báo thù)
  // =========================================================================
  describe('Vigilante (vigilante)', () => {
    it('pierces Bodyguard to kill Wolf safely, and commits VIGILANTE_GUILT suicide next night after shooting Villager', () => {
      const game = createTestGame([
        'vigilante', // p1
        'bodyguard', // p2
        'werewolf',  // p3
        'werewolf',  // p4
        'villager',  // p5
        'villager',  // p6
      ]);

      // Night 1: Shoot werewolf p3 even though Bodyguard protects p3 -> p3 dies, 1 bullet left, no guilt
      const n1 = executeNightPhase(game, {
        vigilante: { targetId: 'p3' },
        bodyguard: { targetId: 'p3' },
        wolfPack: { targets: ['p6'] },
      });
      expect(n1.nextState.players.find((p) => p.id === 'p3')!.isAlive).toBe(false);
      expect(n1.nextState.deaths.find((d) => d.playerId === 'p3')?.cause).toBe('VIGILANTE_SHOT');
      expect(n1.nextState.players[0].vigilanteBulletsLeft).toBe(1);
      expect(n1.nextState.players[0].vigilanteGuiltPending).toBeFalsy();

      // Night 2: Shoot villager p5 -> p5 dies, 0 bullets left, vigilanteGuiltPending = true
      n1.nextState.roundNumber = 2;
      n1.nextState.phase = 'NIGHT';
      const n2 = executeNightPhase(n1.nextState, {
        vigilante: { targetId: 'p5' },
        wolfPack: { isSkip: true },
      });
      expect(n2.nextState.players.find((p) => p.id === 'p5')!.isAlive).toBe(false);
      expect(n2.nextState.players[0].vigilanteBulletsLeft).toBe(0);
      expect(n2.nextState.players[0].vigilanteGuiltPending).toBe(true);

      // Night 3: Vigilante dies from VIGILANTE_GUILT piercing Bodyguard
      n2.nextState.roundNumber = 3;
      n2.nextState.phase = 'NIGHT';
      const n3 = executeNightPhase(n2.nextState, {
        bodyguard: { targetId: 'p1' },
      });
      expect(n3.nextState.players[0].isAlive).toBe(false);
      expect(n3.nextState.deaths.find((d) => d.playerId === 'p1')?.cause).toBe('VIGILANTE_GUILT');
    });

    it('strips village powers when shooting Elder and rejects shots at 0 bullets', () => {
      const game = createTestGame([
        'vigilante',
        'elder',
        'seer',
        'werewolf',
        'villager',
        'villager',
      ]);

      const n1 = executeNightPhase(game, {
        vigilante: { targetId: 'p2' },
      });
      expect(n1.nextState.players[1].isAlive).toBe(false);
      expect(n1.nextState.villagePowerStripped).toBe(true);
      expect(n1.nextState.players[0].vigilanteGuiltPending).toBe(true);

      // Validator rejects shot when bullets === 0
      const noBulletGame = createTestGame([
        'vigilante',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);
      noBulletGame.players[0].vigilanteBulletsLeft = 0;
      expect(() =>
        applyAndValidateNightAction({
          gameState: noBulletGame,
          settings: noBulletGame.settings,
          accumulator: {},
          playerId: 'p1',
          turnKey: 'vigilante',
          action: { targetId: 'p2' },
          mode: 'MULTI_DEVICE',
        })
      ).toThrow(NightActionValidationError);
    });
  });

  // =========================================================================
  // 7. PRIEST (Mục sư)
  // =========================================================================
  describe('Priest (priest)', () => {
    it('kills werewolf / white_wolf / shadow_wolf in DAY_DISCUSS and wins immediately if last wolf', () => {
      for (const wolfRole of ['werewolf', 'white_wolf', 'shadow_wolf'] as const) {
        const game = createTestGame([
          'priest',
          wolfRole,
          'villager',
          'villager',
          'villager',
          'villager',
        ]);
        game.phase = 'DAY_DISCUSS';

        const res = executePriestHolyWater(game, 'p1', 'p2');
        expect(res.hitWolf).toBe(true);
        expect(res.killedPlayerId).toBe('p2');
        expect(res.nextState.priestUsed).toBe(true);
        expect(res.nextState.players[1].isAlive).toBe(false);
        expect(res.nextState.deaths[0]?.cause).toBe('PRIEST_HOLY_WATER');
        expect(res.winOutcome?.winner).toBe('VILLAGER');
        expect(res.nextState.phase).toBe('GAME_OVER');

        const pubTimeline = buildPublicTimeline(res.nextState);
        expect(pubTimeline.some((item) => item.actionType === 'HOLY_WATER')).toBe(true);
      }
    });

    it('backfires and kills Priest on villager, lycan, minion, sorcerer, and arsonist', () => {
      for (const nonWolfSpecies of [
        'villager',
        'lycan',
        'minion',
        'sorcerer',
        'arsonist',
      ] as const) {
        const game = createTestGame([
          'priest',
          nonWolfSpecies,
          'werewolf',
          'villager',
          'villager',
          'villager',
        ]);
        game.phase = 'DAY_DISCUSS';

        const res = executePriestHolyWater(game, 'p1', 'p2');
        expect(res.hitWolf).toBe(false);
        expect(res.killedPlayerId).toBe('p1');
        expect(res.nextState.players[0].isAlive).toBe(false);
        expect(res.nextState.players[1].isAlive).toBe(true);
        expect(res.nextState.deaths[0]?.cause).toBe('PRIEST_BACKFIRE');
        expect(res.nextState.phase).toBe('DAY_DISCUSS');
      }
    });

    it('rejects usage outside DAY_DISCUSS, after priestUsed, or when villagePowerStripped', () => {
      const game = createTestGame([
        'priest',
        'werewolf',
        'werewolf',
        'villager',
        'villager',
        'villager',
      ]);

      // Outside DAY_DISCUSS (e.g. NIGHT)
      game.phase = 'NIGHT';
      expect(() => executePriestHolyWater(game, 'p1', 'p2')).toThrow();

      // Stripped
      game.phase = 'DAY_DISCUSS';
      game.villagePowerStripped = true;
      expect(() => executePriestHolyWater(game, 'p1', 'p2')).toThrow();

      // Already used
      game.villagePowerStripped = false;
      const first = executePriestHolyWater(game, 'p1', 'p2');
      expect(first.nextState.phase).toBe('DAY_DISCUSS');
      expect(() => executePriestHolyWater(first.nextState, 'p1', 'p3')).toThrow();
    });
  });
});
