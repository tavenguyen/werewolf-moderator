import { describe, expect, it } from 'bun:test';
import {
  computeSingleDevicePostConfirmDelayMs,
  computeWhiteWolfNoTargetFloorMs,
  getNightTurnSkipPolicy,
} from '../nightTurnPolicy';

describe('Engine - Night Turn Skip Policy & Timing Helpers', () => {
  it('returns specialized skip labels for pi, fox, and white_wolf', () => {
    expect(getNightTurnSkipPolicy('pi')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay (giữ lại lượt soi)',
    });
    expect(getNightTurnSkipPolicy('night_pi')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay (giữ lại lượt soi)',
    });

    expect(getNightTurnSkipPolicy('fox')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay (giữ nguyên phép)',
    });
    expect(getNightTurnSkipPolicy('night_fox')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay (giữ nguyên phép)',
    });

    expect(getNightTurnSkipPolicy('white_wolf')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua (Không ra tay)',
    });
    expect(getNightTurnSkipPolicy('night_white_wolf')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua (Không ra tay)',
    });
  });

  it('returns standard optional skip policy for standard optional roles', () => {
    const optionalKeys = [
      'aura_seer',
      'night_aura_seer',
      'spellcaster',
      'night_spellcaster',
      'pied_piper',
      'night_pied_piper',
      'cult_leader',
      'night_cult_leader',
      'bodyguard',
      'night_bodyguard',
      'seer',
      'night_seer',
      'apprentice_seer',
      'night_apprentice_seer',
      'sorcerer',
      'night_sorcerer',
      'witch',
      'big_bad_wolf',
      'night_big_bad_wolf',
    ];

    for (const key of optionalKeys) {
      expect(getNightTurnSkipPolicy(key)).toEqual({
        canSkip: true,
        hasDedicatedSkipUi: false,
        skipButtonLabel: 'Bỏ qua đêm nay',
      });
    }
  });

  it('respects settings.allowWolfSkip for wolf_pack and werewolf', () => {
    expect(getNightTurnSkipPolicy('wolf_pack')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay',
    });
    expect(getNightTurnSkipPolicy('werewolf', { allowWolfSkip: true })).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay',
    });
    expect(getNightTurnSkipPolicy('wolf_pack', { allowWolfSkip: false })).toEqual({
      canSkip: false,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay',
    });
    expect(getNightTurnSkipPolicy('werewolf', { allowWolfSkip: false })).toEqual({
      canSkip: false,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay',
    });
  });

  it('marks wolf_accursed and troublemaker as having dedicated skip UI', () => {
    for (const key of [
      'wolf_accursed',
      'night_wolf_accursed',
      'troublemaker',
      'night_troublemaker',
    ]) {
      expect(getNightTurnSkipPolicy(key)).toEqual({
        canSkip: true,
        hasDedicatedSkipUi: true,
        skipButtonLabel: 'Bỏ qua đêm nay',
      });
    }
  });

  it('disallows skip for mandatory Night 1 / informational roles', () => {
    const mandatoryKeys = [
      'cupid',
      'night_cupid',
      'wild_child',
      'night_wild_child',
      'dire_wolf',
      'night_dire_wolf',
      'hoodlum',
      'night_hoodlum',
      'doppelganger',
      'night_doppelganger',
      'mason',
      'night_mason',
      'minion',
      'night_minion',
    ];

    for (const key of mandatoryKeys) {
      expect(getNightTurnSkipPolicy(key)).toEqual({
        canSkip: false,
        hasDedicatedSkipUi: false,
        skipButtonLabel: 'Bỏ qua đêm nay',
      });
    }
  });

  it('returns default fallback skip policy for unknown turn keys', () => {
    expect(getNightTurnSkipPolicy('unknown_role_turn')).toEqual({
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay',
    });
  });

  it('computeSingleDevicePostConfirmDelayMs clamps random values and returns integer in [6000, 8000]', () => {
    expect(computeSingleDevicePostConfirmDelayMs(() => 0)).toBe(6000);
    expect(computeSingleDevicePostConfirmDelayMs(() => -0.5)).toBe(6000);
    expect(computeSingleDevicePostConfirmDelayMs(() => 0.5)).toBe(7000);
    expect(computeSingleDevicePostConfirmDelayMs(() => 0.999999)).toBe(8000);
    expect(computeSingleDevicePostConfirmDelayMs(() => 1.5)).toBe(8000);
    expect(computeSingleDevicePostConfirmDelayMs(() => Number.NaN)).toBe(6000);

    for (let i = 0; i <= 10; i++) {
      const ms = computeSingleDevicePostConfirmDelayMs(() => i / 10);
      expect(Number.isInteger(ms)).toBe(true);
      expect(ms).toBeGreaterThanOrEqual(6000);
      expect(ms).toBeLessThanOrEqual(8000);
    }
  });

  it('computeWhiteWolfNoTargetFloorMs clamps random values and returns integer in [7000, 11000]', () => {
    expect(computeWhiteWolfNoTargetFloorMs(() => 0)).toBe(7000);
    expect(computeWhiteWolfNoTargetFloorMs(() => -1)).toBe(7000);
    expect(computeWhiteWolfNoTargetFloorMs(() => 0.5)).toBe(9000);
    expect(computeWhiteWolfNoTargetFloorMs(() => 0.999999)).toBe(11000);
    expect(computeWhiteWolfNoTargetFloorMs(() => 2)).toBe(11000);
    expect(computeWhiteWolfNoTargetFloorMs(() => Number.POSITIVE_INFINITY)).toBe(7000);

    for (let i = 0; i <= 10; i++) {
      const ms = computeWhiteWolfNoTargetFloorMs(() => i / 10);
      expect(Number.isInteger(ms)).toBe(true);
      expect(ms).toBeGreaterThanOrEqual(7000);
      expect(ms).toBeLessThanOrEqual(11000);
    }
  });
});
