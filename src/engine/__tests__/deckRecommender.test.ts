import { describe, expect, it } from 'bun:test';
import {
  getRoleMechanismTags,
  validateAntiLinearConstraints,
} from '../balanceModel';
import { recommendDecks } from '../deckRecommender';
import { isNightHuntingWolf, isPresetMultiDeviceOnly } from '../presets';
import {
  getMissingSynergyRoleIds,
  getRoleRelation,
  SOLO_CAPABLE_HUNTING_WOLVES,
} from '../roleSynergies';
import { calculateBalanceScore, ROLES, ROLES_BY_ID } from '../roles';

function countRoles(roles: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of roles) m.set(r, (m.get(r) ?? 0) + 1);
  return m;
}

function multisetDiff(a: readonly string[], b: readonly string[]): number {
  const ma = countRoles(a);
  const mb = countRoles(b);
  const keys = new Set([...ma.keys(), ...mb.keys()]);
  let sum = 0;
  for (const k of keys) sum += Math.abs((ma.get(k) ?? 0) - (mb.get(k) ?? 0));
  return Math.floor(sum / 2);
}

describe('Engine - Role Synergies & Constraint-Based Deck Recommender', () => {
  it('covers all 48 catalog roles in ROLE_SYNERGIES', () => {
    expect(ROLES.length).toBeGreaterThanOrEqual(48);
    expect(getMissingSynergyRoleIds()).toEqual([]);
  });

  it('passes full 48 roles × N=6..16 × MULTI_DEVICE & SINGLE_DEVICE matrix', () => {
    for (const role of ROLES) {
      for (let n = 6; n <= 16; n++) {
        // 1. MULTI_DEVICE: every single role must return at least 1 valid balanced deck
        const multiRes = recommendDecks({
          seedRoles: [role.id],
          playerCount: n,
          deviceMode: 'MULTI_DEVICE',
        });
        expect(multiRes.status).toBe('OK');
        if (multiRes.status !== 'OK') continue;

        expect(multiRes.decks.length).toBeGreaterThanOrEqual(1);
        for (const deck of multiRes.decks) {
          expect(deck.roles.length).toBe(n);
          expect(deck.roles.includes(role.id)).toBe(true);
          expect(deck.balanceScore).toBe(calculateBalanceScore([...deck.roles]));
          expect(deck.balanceScore).toBeGreaterThanOrEqual(-2);
          expect(deck.balanceScore).toBeLessThanOrEqual(2);

          const vilCount = deck.roles.filter((r) => r === 'villager').length;
          expect(vilCount).toBeGreaterThanOrEqual(n >= 10 ? 2 : 1);

          const huntingWolves = deck.roles.filter((r) => isNightHuntingWolf(r));
          expect(huntingWolves.length).toBeGreaterThanOrEqual(1);
          expect(huntingWolves.length).toBeLessThanOrEqual(Math.floor((n - 2) / 2));

          if (huntingWolves.length === 1) {
            expect(
              SOLO_CAPABLE_HUNTING_WOLVES.includes(
                huntingWolves[0] as (typeof SOLO_CAPABLE_HUNTING_WOLVES)[number]
              )
            ).toBe(true);
            for (const rId of deck.roles) {
              expect(getRoleRelation(rId).minPackWolves ?? 0).toBeLessThan(2);
            }
          }

          const violations = validateAntiLinearConstraints(deck.roles, n, deck.theme);
          expect(violations).toEqual([]);
          expect(deck.branchingScore).toBeGreaterThanOrEqual(0);
          expect(deck.explanationVi.trim().length).toBeGreaterThan(0);
        }

        // 2. SINGLE_DEVICE: multiDeviceOnly roles blocked cleanly; others succeed without multiDeviceOnly roles
        const singleRes = recommendDecks({
          seedRoles: [role.id],
          playerCount: n,
          deviceMode: 'SINGLE_DEVICE',
        });

        if (role.multiDeviceOnly) {
          expect(singleRes.status).toBe('UNSUPPORTED_IN_SINGLE_DEVICE');
          if (singleRes.status === 'UNSUPPORTED_IN_SINGLE_DEVICE') {
            expect(singleRes.blockedRoleIds).toContain(role.id);
            expect(singleRes.messageVi).toContain('Nhiều máy');
          }
        } else {
          expect(singleRes.status).toBe('OK');
          if (singleRes.status === 'OK') {
            expect(singleRes.decks.length).toBeGreaterThanOrEqual(1);
            for (const deck of singleRes.decks) {
              expect(deck.roles.length).toBe(n);
              expect(deck.roles.includes(role.id)).toBe(true);
              expect(isPresetMultiDeviceOnly([...deck.roles])).toBe(false);
              expect(deck.balanceScore).toBeGreaterThanOrEqual(-2);
              expect(deck.balanceScore).toBeLessThanOrEqual(2);
              expect(validateAntiLinearConstraints(deck.roles, n, deck.theme)).toEqual([]);
            }
          }
        }
      }
    }
  });

  it('enforces dependencies, counters, and synergy-driven explanations (priest, shadow_wolf, mason, sorcerer, apprentice_seer)', () => {
    const priestRes = recommendDecks({
      seedRoles: ['priest'],
      playerCount: 8,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(priestRes.status).toBe('OK');
    if (priestRes.status === 'OK') {
      expect(priestRes.decks[0].roles).toContain('priest');
      expect(priestRes.decks[0].explanationVi.length).toBeGreaterThan(0);
    }

    const apprenticeRes = recommendDecks({
      seedRoles: ['apprentice_seer'],
      playerCount: 9,
      deviceMode: 'MULTI_DEVICE',
    });
    expect(apprenticeRes.status).toBe('OK');
    if (apprenticeRes.status === 'OK') {
      for (const d of apprenticeRes.decks) {
        expect(d.roles).toContain('seer');
        expect(d.roles).toContain('apprentice_seer');
      }
    }

    const sorcererRes = recommendDecks({
      seedRoles: ['sorcerer'],
      playerCount: 9,
      deviceMode: 'MULTI_DEVICE',
    });
    expect(sorcererRes.status).toBe('OK');
    if (sorcererRes.status === 'OK') {
      for (const d of sorcererRes.decks) {
        expect(d.roles).toContain('seer');
        expect(d.roles).toContain('sorcerer');
      }
    }

    const masonRes = recommendDecks({
      seedRoles: ['mason'],
      playerCount: 10,
      deviceMode: 'MULTI_DEVICE',
    });
    expect(masonRes.status).toBe('OK');
    if (masonRes.status === 'OK') {
      for (const d of masonRes.decks) {
        expect(d.roles.filter((r) => r === 'mason').length).toBeGreaterThanOrEqual(2);
      }
    }

    const shadowRes = recommendDecks({
      seedRoles: ['shadow_wolf'],
      playerCount: 8,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(shadowRes.status).toBe('OK');
    if (shadowRes.status === 'OK') {
      const counters = new Set(['bear_tamer', 'aura_seer', 'medium', 'pi', 'priest']);
      for (const d of shadowRes.decks) {
        expect(d.roles.some((r) => counters.has(r))).toBe(true);
      }
    }
  });

  it('handles critical edge cases: instant wolf win cap, solo-wolf safety, infeasible pairs, soft reactive cap, and conflicts', () => {
    // 1. seer + witch on N=6 must NEVER spawn 3 wolves (instant wolf win)
    const seerWitch6 = recommendDecks({
      seedRoles: ['seer', 'witch'],
      playerCount: 6,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(seerWitch6.status).toBe('OK');
    if (seerWitch6.status === 'OK') {
      for (const d of seerWitch6.decks) {
        expect(d.roles.filter((r) => isNightHuntingWolf(r)).length).toBeLessThanOrEqual(2);
      }
    }

    // 2. mason + apprentice_seer on N=6 is mathematically infeasible -> suggest higher N that works
    const masonApp6 = recommendDecks({
      seedRoles: ['mason', 'apprentice_seer'],
      playerCount: 6,
      deviceMode: 'MULTI_DEVICE',
    });
    expect(masonApp6.status).toBe('INFEASIBLE_FOR_PLAYER_COUNT');
    if (masonApp6.status === 'INFEASIBLE_FOR_PLAYER_COUNT') {
      expect(masonApp6.suggestedMinPlayers).not.toBeNull();
      const retry = recommendDecks({
        seedRoles: ['mason', 'apprentice_seer'],
        playerCount: masonApp6.suggestedMinPlayers!,
        deviceMode: 'MULTI_DEVICE',
      });
      expect(retry.status).toBe('OK');
    }

    // 3. Heavy dual 3P (arsonist + white_wolf) blocked below N=14, succeeds at N=14
    const dualHeavy8 = recommendDecks({
      seedRoles: ['arsonist', 'white_wolf'],
      playerCount: 8,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(dualHeavy8.status).toBe('INFEASIBLE_FOR_PLAYER_COUNT');
    if (dualHeavy8.status === 'INFEASIBLE_FOR_PLAYER_COUNT') {
      expect(dualHeavy8.suggestedMinPlayers).toBe(14);
    }
    const dualHeavy14 = recommendDecks({
      seedRoles: ['arsonist', 'white_wolf'],
      playerCount: 14,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(dualHeavy14.status).toBe('OK');

    // 4. Two REACTIVE_REVEAL seeds on N=7 (priest + prince) still succeed via local cap relaxation without adding a 3rd reactive role
    const twoReactive7 = recommendDecks({
      seedRoles: ['priest', 'prince'],
      playerCount: 7,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(twoReactive7.status).toBe('OK');
    if (twoReactive7.status === 'OK') {
      for (const d of twoReactive7.decks) {
        const reactiveCount = d.roles.filter((r) =>
          getRoleMechanismTags(r).includes('REACTIVE_REVEAL')
        ).length;
        expect(reactiveCount).toBe(2);
      }
    }

    // 5. Hard conflicts
    expect(
      recommendDecks({
        seedRoles: ['cult_leader', 'pied_piper'],
        playerCount: 10,
        deviceMode: 'MULTI_DEVICE',
      }).status
    ).toBe('CONFLICTING_SEEDS');
    expect(
      recommendDecks({
        seedRoles: ['lone_wolf', 'white_wolf'],
        playerCount: 10,
        deviceMode: 'MULTI_DEVICE',
      }).status
    ).toBe('CONFLICTING_SEEDS');
  });

  it('returns diverse decks (>= 2 roles different on N>=8) and runs in < 5ms average per query', () => {
    const sampleQueries: Array<[string[], number, 'SINGLE_DEVICE' | 'MULTI_DEVICE']> = [
      [['priest'], 8, 'SINGLE_DEVICE'],
      [['shadow_wolf'], 10, 'MULTI_DEVICE'],
      [['arsonist'], 12, 'SINGLE_DEVICE'],
      [['medium', 'vigilante'], 11, 'SINGLE_DEVICE'],
      [['transporter'], 13, 'MULTI_DEVICE'],
      [['cult_leader'], 14, 'MULTI_DEVICE'],
      [['fox', 'bear_tamer'], 9, 'SINGLE_DEVICE'],
      [['wolf_accursed'], 12, 'MULTI_DEVICE'],
      [['priest', 'shadow_wolf'], 10, 'SINGLE_DEVICE'],
      [['doppelganger'], 15, 'MULTI_DEVICE'],
    ];

    for (const [seeds, n, mode] of sampleQueries) {
      const res = recommendDecks({ seedRoles: seeds, playerCount: n, deviceMode: mode });
      expect(res.status).toBe('OK');
      if (res.status === 'OK' && res.decks.length >= 2) {
        for (let i = 0; i < res.decks.length; i++) {
          for (let j = i + 1; j < res.decks.length; j++) {
            expect(multisetDiff(res.decks[i].roles, res.decks[j].roles)).toBeGreaterThanOrEqual(2);
          }
        }
      }
    }

    const start = performance.now();
    const runs = 50;
    for (let i = 0; i < runs; i++) {
      const [seeds, n, mode] = sampleQueries[i % sampleQueries.length];
      const res = recommendDecks({
        seedRoles: seeds,
        playerCount: n,
        deviceMode: mode,
        variationSeed: i + 1,
      });
      expect(res.status).toBe('OK');
    }
    const elapsedPerQuery = (performance.now() - start) / runs;
    expect(elapsedPerQuery).toBeLessThan(5);
  });

  it('supports arbitrary multi-seed counts (3 to N roles), pairwise conflicts at any index, defense triplet opt-in, and overflow counts', () => {
    // 1. 4-seed deck on N=10
    const fourSeeds = recommendDecks({
      seedRoles: ['priest', 'medium', 'shadow_wolf', 'vigilante'],
      playerCount: 10,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(fourSeeds.status).toBe('OK');
    if (fourSeeds.status === 'OK') {
      for (const d of fourSeeds.decks) {
        expect(d.roles.length).toBe(10);
        for (const s of ['priest', 'medium', 'shadow_wolf', 'vigilante']) {
          expect(d.roles).toContain(s);
        }
        expect(d.balanceScore).toBeGreaterThanOrEqual(-2);
        expect(d.balanceScore).toBeLessThanOrEqual(2);
        expect(validateAntiLinearConstraints(d.roles, 10, d.theme)).toEqual([]);
      }
    }

    // 2. 6-seed deck on N=8 (low freeSlots=2 -> diversity relaxes cleanly to diff >= 1)
    const sixSeeds = recommendDecks({
      seedRoles: ['shadow_wolf', 'dire_wolf', 'seer', 'witch', 'priest', 'hunter'],
      playerCount: 8,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(sixSeeds.status).toBe('OK');
    if (sixSeeds.status === 'OK') {
      expect(sixSeeds.decks.length).toBeGreaterThanOrEqual(1);
      expect(sixSeeds.decks[0].roles.length).toBe(8);
    }

    // 3. Pairwise conflict at non-[0,1] indices ([1, 2])
    const conflictThree = recommendDecks({
      seedRoles: ['seer', 'cult_leader', 'pied_piper'],
      playerCount: 10,
      deviceMode: 'MULTI_DEVICE',
    });
    expect(conflictThree.status).toBe('CONFLICTING_SEEDS');

    // 4. Explicit defense triplet seer + witch + bodyguard on N=9 succeeds
    const defenseTriplet = recommendDecks({
      seedRoles: ['seer', 'witch', 'bodyguard'],
      playerCount: 9,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(defenseTriplet.status).toBe('OK');
    if (defenseTriplet.status === 'OK') {
      expect(defenseTriplet.decks[0].roles).toContain('seer');
      expect(defenseTriplet.decks[0].roles).toContain('witch');
      expect(defenseTriplet.decks[0].roles).toContain('bodyguard');
    }

    // 5. Seeds exceeding playerCount (7 seeds for N=6) -> INFEASIBLE_FOR_PLAYER_COUNT with suggestedMinPlayers >= 7
    const tooManySeeds = recommendDecks({
      seedRoles: ['seer', 'witch', 'bodyguard', 'hunter', 'priest', 'werewolf', 'shadow_wolf'],
      playerCount: 6,
      deviceMode: 'SINGLE_DEVICE',
    });
    expect(tooManySeeds.status).toBe('INFEASIBLE_FOR_PLAYER_COUNT');
    if (tooManySeeds.status === 'INFEASIBLE_FOR_PLAYER_COUNT') {
      expect(tooManySeeds.suggestedMinPlayers).not.toBeNull();
      expect(tooManySeeds.suggestedMinPlayers!).toBeGreaterThanOrEqual(7);
    }
  });
});
