import type { RoomSettings } from './types';

export interface NightTurnSkipPolicy {
  readonly canSkip: boolean;
  readonly hasDedicatedSkipUi: boolean;
  readonly skipButtonLabel: string;
}

const DEFAULT_SKIP_LABEL = 'Bỏ qua đêm nay';

const OPTIONAL_SKIP_TURN_KEYS = new Set([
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
  'transporter',
  'night_transporter',
  'medium',
  'night_medium',
  'arsonist',
  'night_arsonist',
  'vigilante',
  'night_vigilante',
]);

const DEDICATED_SKIP_UI_TURN_KEYS = new Set([
  'wolf_accursed',
  'night_wolf_accursed',
  'troublemaker',
  'night_troublemaker',
]);

const MANDATORY_NO_SKIP_TURN_KEYS = new Set([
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
]);

/**
 * Xác định chính sách bỏ qua lượt đêm (skip policy) cho từng turnKey.
 */
export function getNightTurnSkipPolicy(
  turnKey: string,
  settings?: Pick<RoomSettings, 'allowWolfSkip'>
): NightTurnSkipPolicy {
  if (turnKey === 'pi' || turnKey === 'night_pi') {
    return {
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay (giữ lại lượt soi)',
    };
  }

  if (turnKey === 'fox' || turnKey === 'night_fox') {
    return {
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua đêm nay (giữ nguyên phép)',
    };
  }

  if (turnKey === 'white_wolf' || turnKey === 'night_white_wolf') {
    return {
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: 'Bỏ qua (Không ra tay)',
    };
  }

  if (turnKey === 'wolf_pack' || turnKey === 'werewolf') {
    return {
      canSkip: settings?.allowWolfSkip !== false,
      hasDedicatedSkipUi: false,
      skipButtonLabel: DEFAULT_SKIP_LABEL,
    };
  }

  if (DEDICATED_SKIP_UI_TURN_KEYS.has(turnKey)) {
    return {
      canSkip: true,
      hasDedicatedSkipUi: true,
      skipButtonLabel: DEFAULT_SKIP_LABEL,
    };
  }

  if (MANDATORY_NO_SKIP_TURN_KEYS.has(turnKey)) {
    return {
      canSkip: false,
      hasDedicatedSkipUi: false,
      skipButtonLabel: DEFAULT_SKIP_LABEL,
    };
  }

  if (OPTIONAL_SKIP_TURN_KEYS.has(turnKey)) {
    return {
      canSkip: true,
      hasDedicatedSkipUi: false,
      skipButtonLabel: DEFAULT_SKIP_LABEL,
    };
  }

  return {
    canSkip: true,
    hasDedicatedSkipUi: false,
    skipButtonLabel: DEFAULT_SKIP_LABEL,
  };
}

function clampRandomUnit(randomFn: () => number): number {
  const value = randomFn();
  if (!Number.isFinite(value)) return 0;
  return Math.min(0.999999, Math.max(0, value));
}

/**
 * Tính thời gian trễ sau khi xác nhận ở chế độ Single Device (6000..8000 ms).
 */
export function computeSingleDevicePostConfirmDelayMs(
  randomFn: () => number = Math.random
): number {
  const r = clampRandomUnit(randomFn);
  return 6000 + Math.floor(r * 2001);
}

/**
 * Tính thời gian sàn khi Sói Trắng không có mục tiêu hợp lệ (7000..11000 ms).
 */
export function computeWhiteWolfNoTargetFloorMs(
  randomFn: () => number = Math.random
): number {
  const r = clampRandomUnit(randomFn);
  return 7000 + Math.floor(r * 4001);
}
