import { describe, expect, it } from 'bun:test';
import {
  classifyInfoScore,
  computeBranchingMetrics,
  computeShannonEntropyBits,
  getInfoScoreBand,
  getRecommendedHuntingWolves,
  getRoleMechanismTags,
  ROLE_MECHANISM_TAGS,
  validateAntiLinearConstraints,
} from '../balanceModel';
import { calculateInfoScore, ROLES, ROLES_BY_ID } from '../roles';

describe('Engine - Role Recalibration & calculateInfoScore', () => {
  const EXPECTED_RECALIBRATIONS: ReadonlyArray<{
    id: string;
    balanceWeight: number;
    infoScore: number;
  }> = [
    { id: 'dire_wolf', balanceWeight: -5, infoScore: 0 },
    { id: 'minion', balanceWeight: -4, infoScore: -1 },
    { id: 'white_wolf', balanceWeight: -7, infoScore: -1 },
    { id: 'wolf_accursed', balanceWeight: -9, infoScore: -2 },
    { id: 'witch', balanceWeight: 5, infoScore: 1 },
    { id: 'seer', balanceWeight: 7, infoScore: 3 },
    { id: 'fox', balanceWeight: 4, infoScore: 2 },
    { id: 'aura_seer', balanceWeight: 4, infoScore: 2 },
    { id: 'bear_tamer', balanceWeight: 4, infoScore: 2 },
    { id: 'apprentice_seer', balanceWeight: 3, infoScore: 1 },
    { id: 'elder', balanceWeight: 3, infoScore: 0 },
    { id: 'spellcaster', balanceWeight: 2, infoScore: 0 },
    { id: 'wild_child', balanceWeight: -3, infoScore: -1 },
    { id: 'hoodlum', balanceWeight: -2, infoScore: 0 },
  ];

  it('should match the exact recalibrated balanceWeight and infoScore for all 14 target roles', () => {
    for (const expected of EXPECTED_RECALIBRATIONS) {
      const role = ROLES_BY_ID[expected.id];
      expect(role).toBeDefined();
      expect(role.balanceWeight).toBe(expected.balanceWeight);
      expect(role.infoScore).toBe(expected.infoScore);
    }
  });

  it('should compute calculateInfoScore accurately and ignore unknown role IDs', () => {
    expect(calculateInfoScore([])).toBe(0);
    expect(calculateInfoScore(['werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager'])).toBe(4);
    expect(calculateInfoScore(['wolf_accursed', 'seer', 'bear_tamer', 'unknown_role'])).toBe(3);
  });
});

describe('Engine - Axis 2 InfoScore Band & Shannon Entropy', () => {
  it('should return recommended hunting wolves across all player counts', () => {
    expect(getRecommendedHuntingWolves(4)).toBe(1);
    expect(getRecommendedHuntingWolves(5)).toBe(1);
    expect(getRecommendedHuntingWolves(6)).toBe(2);
    expect(getRecommendedHuntingWolves(8)).toBe(2);
    expect(getRecommendedHuntingWolves(9)).toBe(3);
    expect(getRecommendedHuntingWolves(12)).toBe(3);
    expect(getRecommendedHuntingWolves(13)).toBe(4);
    expect(getRecommendedHuntingWolves(15)).toBe(4);
    expect(getRecommendedHuntingWolves(16)).toBe(5);
    expect(getRecommendedHuntingWolves(20)).toBe(5);
  });

  it('should compute Shannon entropy bits log2(C(n, w)) accurately', () => {
    expect(computeShannonEntropyBits(6, 2)).toBeCloseTo(Math.log2(15), 10);
    expect(computeShannonEntropyBits(10, 3)).toBeCloseTo(Math.log2(120), 10);
    expect(computeShannonEntropyBits(16, 5)).toBeCloseTo(Math.log2(4368), 10);
    expect(computeShannonEntropyBits(8, 0)).toBe(0);
    expect(computeShannonEntropyBits(8, 8)).toBe(0);
    expect(computeShannonEntropyBits(0, 2)).toBe(0);
  });

  it('should compute InfoScoreBand across N = 6..16', () => {
    const expectedBounds: Record<number, { min: number; max: number }> = {
      6: { min: 0, max: 3 },
      7: { min: 0, max: 3 },
      8: { min: 0, max: 3 },
      9: { min: 1, max: 4 },
      10: { min: 1, max: 4 },
      11: { min: 1, max: 4 },
      12: { min: 2, max: 5 },
      13: { min: 2, max: 5 },
      14: { min: 2, max: 5 },
      15: { min: 3, max: 6 },
      16: { min: 3, max: 6 },
    };

    for (let n = 6; n <= 16; n++) {
      const band = getInfoScoreBand(n);
      const w = getRecommendedHuntingWolves(n);
      const expectedEntropy = computeShannonEntropyBits(n, w);
      const expectedIdeal = Math.round(0.4 * expectedEntropy * 10) / 10;

      expect(band.min).toBe(expectedBounds[n].min);
      expect(band.max).toBe(expectedBounds[n].max);
      expect(band.entropyBits).toBeCloseTo(expectedEntropy, 10);
      expect(band.ideal).toBe(expectedIdeal);
    }
  });

  it('should classify InfoScore into LOW_INFO, BALANCED_INFO, and HIGH_INFO', () => {
    // N = 8 -> [0, 3]
    expect(classifyInfoScore(-1, 8)).toBe('LOW_INFO');
    expect(classifyInfoScore(0, 8)).toBe('BALANCED_INFO');
    expect(classifyInfoScore(3, 8)).toBe('BALANCED_INFO');
    expect(classifyInfoScore(4, 8)).toBe('HIGH_INFO');

    // N = 12 -> [2, 5]
    expect(classifyInfoScore(1, 12)).toBe('LOW_INFO');
    expect(classifyInfoScore(2, 12)).toBe('BALANCED_INFO');
    expect(classifyInfoScore(5, 12)).toBe('BALANCED_INFO');
    expect(classifyInfoScore(6, 12)).toBe('HIGH_INFO');

    // N = 15 -> [3, 6]
    expect(classifyInfoScore(2, 15)).toBe('LOW_INFO');
    expect(classifyInfoScore(4, 15)).toBe('BALANCED_INFO');
    expect(classifyInfoScore(7, 15)).toBe('HIGH_INFO');
  });
});

describe('Engine - Role Mechanism Tags & Axis 3 Branching Metrics', () => {
  it('should cover all 47 existing roles in ROLE_MECHANISM_TAGS', () => {
    expect(ROLES.length).toBe(47);
    expect(Object.keys(ROLE_MECHANISM_TAGS).length).toBe(47);

    for (const role of ROLES) {
      expect(ROLE_MECHANISM_TAGS[role.id]).toBeDefined();
      expect(getRoleMechanismTags(role.id)).toEqual(ROLE_MECHANISM_TAGS[role.id]);
    }

    expect(getRoleMechanismTags('non_existent_role')).toEqual([]);
  });

  it('should compute night ambiguity (0..2) using distinct role counts', () => {
    // Duplicate bodyguard counts as 1 distinct zero-death ambiguity role -> nightAmbiguityCount = 0
    const dupOnly = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'bodyguard', 'bodyguard', 'villager', 'villager'],
      'CLASSIC'
    );
    expect(dupOnly.nightAmbiguityCount).toBe(0);

    // 2 distinct zero-death roles (bodyguard + witch) -> +1; witch is only 1 multi-death role -> 0
    const zeroOnly = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'witch', 'lycan'],
      'CLASSIC'
    );
    expect(zeroOnly.nightAmbiguityCount).toBe(1);

    // Both zero-death (bodyguard + witch) and multi-death (witch + hunter) -> 2
    const bothAmbiguity = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'witch', 'hunter', 'lycan'],
      'DEDUCTION'
    );
    expect(bothAmbiguity.nightAmbiguityCount).toBe(2);
  });

  it('should count all 5 cross-check pairs accurately', () => {
    const allPairsDeck = [
      'werewolf',
      'minion', // mason + minion
      'lycan', // aura_seer + lycan
      'seer',
      'pi', // seer + pi, bear_tamer + pi, fox + pi
      'bear_tamer', // bear_tamer + (fox || pi)
      'aura_seer', // aura_seer + (lycan || fox || bear_tamer)
      'fox', // fox + pi
      'mason',
      'mason',
    ];
    const metrics = computeBranchingMetrics(allPairsDeck, 'DEDUCTION');
    expect(metrics.crossCheckPairs).toBe(5);
  });

  it('should cap distinct deceptionCount at 3 and apply reactiveCount weight -2', () => {
    const highDeceptionDeck = [
      'dream_wolf',
      'sorcerer',
      'minion',
      'lycan',
      'cursed',
      'drunk',
      'prince', // REACTIVE_REVEAL
      'tough_guy', // REACTIVE_REVEAL + CAUSE_AMBIGUITY
      'tough_guy', // duplicate still counts in reactiveCount
    ];
    const metrics = computeBranchingMetrics(highDeceptionDeck, 'CHAOS');
    expect(metrics.deceptionCount).toBe(3);
    expect(metrics.reactiveCount).toBe(3);
    expect(metrics.nightAmbiguityCount).toBe(1); // cursed + tough_guy (2 distinct zero-death)
    expect(metrics.penalties).toBe(0);
    // 2*1 + 2*0 + 1.5*3 - 2*3 - 0 = 2 + 4.5 - 6 = 0.5
    expect(metrics.branchingScore).toBe(0.5);
  });

  it('should apply -5 penalty for linear single-seer decks without counterplay or extra info roles', () => {
    const linearSeer = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'],
      'CLASSIC'
    );
    expect(linearSeer.penalties).toBe(5);
    expect(linearSeer.branchingScore).toBe(-5);

    // Adding lycan removes linear-seer penalty
    const withLycan = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'lycan', 'villager'],
      'CLASSIC'
    );
    expect(withLycan.penalties).toBe(0);
    expect(withLycan.branchingScore).toBe(1.5); // 1.5 * 1 deception

    // Adding pi removes linear-seer penalty and adds cross-check pair
    const withPi = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'seer', 'pi', 'villager', 'villager'],
      'DEDUCTION'
    );
    expect(withPi.penalties).toBe(0);
    expect(withPi.crossCheckPairs).toBe(1);
    expect(withPi.branchingScore).toBe(2);
  });

  it('should apply -4 penalty in WOLVES theme when reactiveCount >= 3', () => {
    const wolvesReactive = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'seer', 'lycan', 'prince', 'tough_guy', 'rusty_knight', 'villager'],
      'WOLVES'
    );
    expect(wolvesReactive.reactiveCount).toBe(3);
    expect(wolvesReactive.penalties).toBe(4);
    expect(wolvesReactive.violations.length).toBeGreaterThan(0);

    // Same deck in CHAOS does not get the WOLVES -4 penalty
    const chaosReactive = computeBranchingMetrics(
      ['werewolf', 'werewolf', 'seer', 'lycan', 'prince', 'tough_guy', 'rusty_knight', 'villager'],
      'CHAOS'
    );
    expect(chaosReactive.penalties).toBe(0);
  });
});

describe('Engine - Anti-Linear Hard Constraints (validateAntiLinearConstraints)', () => {
  it('Constraint 1: DEDUCTION and WOLVES with INFO_DIRECT require >= 1 DECEPTION or INFO_RELATIONAL', () => {
    const badDeduction = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'],
      6,
      'DEDUCTION'
    );
    expect(badDeduction.length).toBe(1);

    const badWolves = validateAntiLinearConstraints(
      ['werewolf', 'big_bad_wolf', 'aura_seer', 'hunter', 'villager', 'villager'],
      6,
      'WOLVES'
    );
    expect(badWolves.length).toBe(1);

    // Passing with DECEPTION (lycan)
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'seer', 'lycan', 'villager', 'villager'],
        6,
        'DEDUCTION'
      )
    ).toEqual([]);

    // Passing with INFO_RELATIONAL (bear_tamer)
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'big_bad_wolf', 'aura_seer', 'bear_tamer', 'villager', 'villager'],
        6,
        'WOLVES'
      )
    ).toEqual([]);

    // CLASSIC is exempt from Constraint 1
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'],
        6,
        'CLASSIC'
      )
    ).toEqual([]);
  });

  it('Constraint 2: Defense cap forbids seer+witch+bodyguard at <=9 (all themes) and <=11 (non-CLASSIC)', () => {
    // 8 players CLASSIC with all 3 -> forbidden
    const classic8 = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'seer', 'witch', 'bodyguard', 'tanner', 'villager', 'villager'],
      8,
      'CLASSIC'
    );
    expect(classic8.length).toBe(1);

    // 9 players CLASSIC with all 3 -> forbidden
    const classic9 = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'seer', 'witch', 'bodyguard', 'lycan', 'villager', 'villager', 'villager'],
      9,
      'CLASSIC'
    );
    expect(classic9.length).toBe(1);

    // 10 players CLASSIC with all 3 -> allowed
    const classic10 = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'wolf_cub', 'seer', 'witch', 'bodyguard', 'hunter', 'villager', 'villager', 'villager'],
      10,
      'CLASSIC'
    );
    expect(classic10).toEqual([]);

    // 11 players DEDUCTION with all 3 -> forbidden
    const deduction11 = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'wolf_cub', 'seer', 'witch', 'bodyguard', 'lycan', 'villager', 'villager', 'villager', 'villager'],
      11,
      'DEDUCTION'
    );
    expect(deduction11.length).toBe(1);

    // 12 players DEDUCTION with all 3 -> allowed
    const deduction12 = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'wolf_cub', 'seer', 'witch', 'bodyguard', 'lycan', 'villager', 'villager', 'villager', 'villager', 'villager'],
      12,
      'DEDUCTION'
    );
    expect(deduction12).toEqual([]);
  });

  it('Constraint 3: REACTIVE_REVEAL caps by playerCount and WOLVES theme', () => {
    // <= 9: max 1
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'seer', 'prince', 'tough_guy', 'villager', 'villager', 'villager', 'villager'],
        9,
        'CLASSIC'
      ).length
    ).toBe(1);

    // 10..12: max 2
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'seer', 'prince', 'tough_guy', 'villager', 'villager', 'villager', 'villager', 'villager'],
        10,
        'CLASSIC'
      )
    ).toEqual([]);
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'seer', 'prince', 'tough_guy', 'rusty_knight', 'villager', 'villager', 'villager', 'villager'],
        10,
        'CLASSIC'
      ).length
    ).toBe(1);

    // >= 13: max 3 for non-WOLVES, max 2 for WOLVES
    const threeReactive13 = [
      'werewolf',
      'werewolf',
      'werewolf',
      'seer',
      'lycan',
      'prince',
      'tough_guy',
      'rusty_knight',
      'villager',
      'villager',
      'villager',
      'villager',
      'villager',
    ];
    expect(validateAntiLinearConstraints(threeReactive13, 13, 'CHAOS')).toEqual([]);
    expect(validateAntiLinearConstraints(threeReactive13, 13, 'WOLVES').length).toBe(1);
  });

  it('Constraint 4: Third-party mutual exclusion and pace pressure', () => {
    // cult_leader + pied_piper forbidden together even with pace pressure
    const bothAccumulators = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'cult_leader', 'pied_piper', 'hunter', 'villager', 'villager', 'villager'],
      8,
      'CHAOS'
    );
    expect(bothAccumulators.length).toBe(1);

    // Accumulating/survival 3rd-party without pace pressure -> forbidden
    const cultWithoutPressure = validateAntiLinearConstraints(
      ['werewolf', 'werewolf', 'cult_leader', 'seer', 'witch', 'villager', 'villager', 'villager'],
      8,
      'CHAOS'
    );
    expect(cultWithoutPressure.length).toBe(1);

    const whiteWolfWithoutPressure = validateAntiLinearConstraints(
      ['werewolf', 'white_wolf', 'seer', 'bodyguard', 'villager', 'villager', 'villager', 'villager'],
      8,
      'CHAOS'
    );
    expect(whiteWolfWithoutPressure.length).toBe(1);

    // Passing with pace pressure (hunter / dire_wolf / fox / etc.)
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'pied_piper', 'seer', 'hunter', 'villager', 'villager', 'villager'],
        8,
        'CHAOS'
      )
    ).toEqual([]);
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'white_wolf', 'dire_wolf', 'seer', 'bodyguard', 'villager', 'villager', 'villager'],
        8,
        'CHAOS'
      )
    ).toEqual([]);

    // Arsonist without pace pressure -> forbidden; with vigilante/medium/priest -> allowed
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'arsonist', 'seer', 'bodyguard', 'villager', 'villager', 'villager'],
        8,
        'CHAOS'
      ).length
    ).toBe(1);
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'werewolf', 'arsonist', 'seer', 'vigilante', 'villager', 'villager', 'villager'],
        8,
        'CHAOS'
      )
    ).toEqual([]);
  });

  it('Constraint 5: Shadow Wolf requires at least 1 counter role (bear_tamer, aura_seer, medium, pi, priest)', () => {
    expect(
      validateAntiLinearConstraints(
        ['werewolf', 'shadow_wolf', 'seer', 'bodyguard', 'villager', 'villager'],
        6,
        'DEDUCTION'
      ).length
    ).toBe(1);

    for (const counter of ['bear_tamer', 'aura_seer', 'medium', 'pi', 'priest']) {
      expect(
        validateAntiLinearConstraints(
          ['werewolf', 'shadow_wolf', 'seer', counter, 'villager', 'villager'],
          6,
          'DEDUCTION'
        )
      ).toEqual([]);
    }
  });
});

describe('Engine - Wave 4 Branching Metrics Extensions', () => {
  it('should count seer+medium and shadow_wolf+counter cross-check pairs and night ambiguity roles', () => {
    const metrics = computeBranchingMetrics(
      ['shadow_wolf', 'werewolf', 'seer', 'medium', 'transporter', 'arsonist', 'vigilante', 'villager'],
      'CHAOS'
    );
    // crossCheckPairs: seer+medium (1) + shadow_wolf+medium (1) = 2
    expect(metrics.crossCheckPairs).toBe(2);
    // nightAmbiguityCount: transporter in zero-death? (only 1 zero-death) + arsonist+vigilante in multi-death (2) -> 1
    expect(metrics.nightAmbiguityCount).toBe(1);

    const bothAmbiguity = computeBranchingMetrics(
      ['werewolf', 'transporter', 'bodyguard', 'arsonist', 'vigilante', 'villager'],
      'CHAOS'
    );
    expect(bothAmbiguity.nightAmbiguityCount).toBe(2);
  });
});
