import { describe, expect, it } from 'bun:test';
import {
  getApparentFaction,
  getNightHuntingWolfRoleIds,
  IMPLEMENTED_ROLE_IDS,
  isThirdPartyKillerRole,
  isWolfSpeciesPlayer,
  isWolfSpeciesRole,
  ROLES,
  ROLES_BY_ID,
} from '../roles';

describe('Engine - Role Registry & Single-Source Helpers (51 Roles)', () => {
  it('registers all 51 roles in ROLES and IMPLEMENTED_ROLE_IDS with playableInUI=true', () => {
    expect(ROLES).toHaveLength(51);
    expect(IMPLEMENTED_ROLE_IDS).toHaveLength(51);

    const newRoleIds = [
      'arsonist',
      'shadow_wolf',
      'medium',
      'vigilante',
      'priest',
      'transporter',
      'plaguebearer',
      'alchemist',
      'alpha_wolf',
      'voodoo_wolf',
    ];
    for (const id of newRoleIds) {
      const def = ROLES_BY_ID[id];
      expect(def).toBeDefined();
      expect(def.implementedInEngine).toBe(true);
      expect(def.playableInUI).toBe(true);
      expect(def.multiDeviceOnly).toBe(false);
      expect(IMPLEMENTED_ROLE_IDS).toContain(id);
    }
  });

  it('derives the exact 12 night-hunting wolf role IDs via getNightHuntingWolfRoleIds()', () => {
    const wolfIds = getNightHuntingWolfRoleIds();
    expect(wolfIds).toHaveLength(12);
    expect(wolfIds).toEqual(
      expect.arrayContaining([
        'werewolf',
        'wolf_cub',
        'dream_wolf',
        'lone_wolf',
        'big_bad_wolf',
        'wolf_accursed',
        'dire_wolf',
        'sorcerer',
        'white_wolf',
        'shadow_wolf',
        'alpha_wolf',
        'voodoo_wolf',
      ])
    );
    expect(wolfIds).not.toContain('minion');
    expect(wolfIds).not.toContain('lycan');
  });

  it('identifies wolf species roles and resolves drunk on round >= 3 in isWolfSpeciesPlayer()', () => {
    expect(isWolfSpeciesRole('shadow_wolf')).toBe(true);
    expect(isWolfSpeciesRole('white_wolf')).toBe(true);
    expect(isWolfSpeciesRole('minion')).toBe(false);
    expect(isWolfSpeciesRole('sorcerer')).toBe(true);
    expect(isWolfSpeciesRole('lycan')).toBe(false);

    expect(isWolfSpeciesPlayer({ roleId: 'shadow_wolf' })).toBe(true);
    expect(isWolfSpeciesPlayer({ roleId: 'minion' })).toBe(false);

    // Drunk before round 3 is not wolf species; on round >= 3 resolves drunkRealRoleId
    expect(
      isWolfSpeciesPlayer({ roleId: 'drunk', drunkRealRoleId: 'shadow_wolf' }, 2)
    ).toBe(false);
    expect(
      isWolfSpeciesPlayer({ roleId: 'drunk', drunkRealRoleId: 'shadow_wolf' }, 3)
    ).toBe(true);
    expect(
      isWolfSpeciesPlayer({ roleId: 'drunk', drunkRealRoleId: 'minion' }, 3)
    ).toBe(false);
  });

  it('computes getApparentFaction() for Lycan, Shadow Wolf, and Drunk awakening on round >= 3', () => {
    expect(
      getApparentFaction({ roleId: 'lycan', faction: 'VILLAGER' })
    ).toBe('WEREWOLF');
    expect(
      getApparentFaction({ roleId: 'shadow_wolf', faction: 'WEREWOLF' })
    ).toBe('VILLAGER');
    expect(
      getApparentFaction({ roleId: 'werewolf', faction: 'WEREWOLF' })
    ).toBe('WEREWOLF');
    expect(
      getApparentFaction({ roleId: 'arsonist', faction: 'THIRD_PARTY' })
    ).toBe('THIRD_PARTY');

    // Drunk resolves real role's apparent faction on round >= 3
    expect(
      getApparentFaction({ roleId: 'drunk', faction: 'VILLAGER', drunkRealRoleId: 'werewolf' }, 2)
    ).toBe('VILLAGER');
    expect(
      getApparentFaction({ roleId: 'drunk', faction: 'VILLAGER', drunkRealRoleId: 'werewolf' }, 3)
    ).toBe('WEREWOLF');
    expect(
      getApparentFaction({ roleId: 'drunk', faction: 'VILLAGER', drunkRealRoleId: 'shadow_wolf' }, 3)
    ).toBe('VILLAGER');
    expect(
      getApparentFaction({ roleId: 'drunk', faction: 'VILLAGER', drunkRealRoleId: 'lycan' }, 3)
    ).toBe('WEREWOLF');
  });

  it('identifies third-party killers via isThirdPartyKillerRole()', () => {
    expect(isThirdPartyKillerRole('white_wolf')).toBe(true);
    expect(isThirdPartyKillerRole('arsonist')).toBe(true);
    expect(isThirdPartyKillerRole('tanner')).toBe(false);
    expect(isThirdPartyKillerRole('werewolf')).toBe(false);
    expect(isThirdPartyKillerRole('vigilante')).toBe(false);
  });

  it('provides concise, non-empty shortDesc for every role including pi and arsonist', () => {
    for (const role of ROLES) {
      const text = role.shortDesc.trim();
      expect(text.length, `${role.id} shortDesc too short or empty`).toBeGreaterThanOrEqual(20);
      expect(text.length, `${role.id} shortDesc exceeds 160 chars: ${text}`).toBeLessThanOrEqual(160);
    }

    const pi = ROLES_BY_ID['pi'];
    const arsonist = ROLES_BY_ID['arsonist'];
    expect(pi?.shortDesc).toMatch(/1 lần|duy nhất/i);
    expect(pi?.shortDesc).toMatch(/Ma Sói|phe Sói/i);
    expect(arsonist?.shortDesc).toMatch(/tẩm dầu|tưới xăng/i);
    expect(arsonist?.shortDesc).toMatch(/châm lửa|thiêu/i);
  });
});
