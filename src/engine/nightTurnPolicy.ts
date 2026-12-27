import type { RoomSettings } from './types';

export const DEFAULT_WOLF_NIGHT_TURN_SEC = 120;
export const DEFAULT_ROLE_NIGHT_TURN_SEC = 30;
export const MIN_NIGHT_TURN_SEC = 15;
export const MAX_NIGHT_TURN_SEC = 300;

export function getNightTurnDurationSeconds(
  turnKey: string,
  settings?: Pick<RoomSettings, 'nightWolfTurnSeconds' | 'nightRoleTurnSeconds'>
): number {
  const isWolfPack =
    turnKey === 'wolf_pack' || turnKey === 'werewolf' || turnKey === 'night_wolf_pack';
  const raw = isWolfPack ? settings?.nightWolfTurnSeconds : settings?.nightRoleTurnSeconds;
  const fallback = isWolfPack ? DEFAULT_WOLF_NIGHT_TURN_SEC : DEFAULT_ROLE_NIGHT_TURN_SEC;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback;
  }
  return Math.max(MIN_NIGHT_TURN_SEC, Math.min(MAX_NIGHT_TURN_SEC, Math.round(raw)));
}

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
  'voodoo_wolf',
  'night_voodoo_wolf',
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
  'bodyguard',
  'night_bodyguard',
  'night_rider',
  'night_night_rider',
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

export const MIN_SILENCE_AFTER_VOICE_MS = 1200;
export const MULTI_DEVICE_VOICE_SAFETY_PAD_MS = 1500;
export const SINGLE_DEVICE_HURRY_POST_VOICE_MS = 18000;

/**
 * Độ dài tối đa (ms) của lời gọi vai (gồm cả biến thể dài nhất) để Server giữ sàn thời gian,
 * không cắt ngang giọng Quản trò trên máy Host ở chế độ Nhiều máy.
 */
export const NIGHT_TURN_NARRATION_MAX_MS: Readonly<Record<string, number>> = {
  night_wild_child: 11000,
  wild_child: 11000,
  night_fox: 9500,
  fox: 9500,
  night_bodyguard: 9000,
  bodyguard: 9000,
  seer: 8900,
  night_apprentice_seer: 8900,
  apprentice_seer: 8900,
  witch: 8700,
  night_dire_wolf: 8000,
  dire_wolf: 8000,
  minion: 8000,
  night_doppelganger: 7900,
  doppelganger: 7900,
  night_spellcaster: 7700,
  spellcaster: 7700,
  night_wolf_accursed: 7600,
  wolf_accursed: 7600,
  night_cult_leader: 7600,
  cult_leader: 7600,
  night_troublemaker: 7400,
  troublemaker: 7400,
  lovers: 7200,
  night_mason: 7100,
  mason: 7100,
  night_aura_seer: 7100,
  aura_seer: 7100,
  sorcerer: 7100,
  night_big_bad_wolf: 7000,
  big_bad_wolf: 7000,
  white_wolf: 6800,
  night_white_wolf: 6800,
  night_pi: 6800,
  pi: 6800,
  night_hoodlum: 6700,
  hoodlum: 6700,
  night_drunk: 6400,
  drunk: 6400,
  wolf_pack: 6300,
  night_werewolf: 6300,
  werewolf: 6300,
  night_wolf_pack: 6300,
  night_pied_piper: 6000,
  pied_piper: 6000,
  cupid: 5700,
  night_cupid: 5700,
  night_transporter: 1900,
  transporter: 1900,
  night_plaguebearer: 2000,
  plaguebearer: 2000,
  night_alchemist: 2000,
  alchemist: 2000,
  night_night_rider: 2000,
  night_rider: 2000,
  night_medium: 1800,
  medium: 1800,
  night_arsonist: 1750,
  arsonist: 1750,
  night_vigilante: 1750,
  vigilante: 1750,
  night_voodoo_wolf: 6500,
  voodoo_wolf: 6500,
};

/**
 * Trả về sàn tối thiểu (giây) cho lượt đêm ở chế độ Nhiều máy dựa trên độ dài câu gọi vai.
 * Giữ nguyên `baseMinSec` nếu cấu hình test đặt `< 7` để không làm chậm các bài test tự động.
 */
export function getMinNightTurnFloorSec(turnKey: string | undefined, baseMinSec: number): number {
  if (baseMinSec < 7 || !turnKey) {
    return baseMinSec;
  }
  const maxVoiceMs = NIGHT_TURN_NARRATION_MAX_MS[turnKey];
  if (!maxVoiceMs) {
    return baseMinSec;
  }
  const voiceFloorSec = Math.ceil((maxVoiceMs + MULTI_DEVICE_VOICE_SAFETY_PAD_MS) / 1000);
  return Math.max(baseMinSec, voiceFloorSec);
}

/**
 * Cộng thêm jitter ngẫu nhiên 0..3s vào sàn lượt thật ở chế độ Nhiều máy (khi baseMinSec >= 7)
 * để trùng dải phân phối với lượt giả, tránh lộ thời điểm người sống bấm xác nhận sớm.
 */
export function computeMultiDevicePostActionFloorSec(
  turnKey: string | undefined,
  baseMinSec: number,
  randomFn: () => number = Math.random
): number {
  const floorSec = getMinNightTurnFloorSec(turnKey, baseMinSec);
  if (baseMinSec < 7) {
    return floorSec;
  }
  const jitterSec = Math.floor(clampRandomUnit(randomFn) * 4);
  return floorSec + jitterSec;
}

export interface SingleDeviceNightTurnSchedule {
  readonly introLeadMs: number;
  readonly audioDurationMs: number;
  readonly totalFloorMs: number;
  readonly postConfirmDelayMs: number;
  readonly realHurryAtMs: number;
  readonly fakeHurryAtMs: number | null;
  readonly fakeTurnTotalMs: number;
}

/**
 * Sinh lịch trình nhịp đêm đồng nhất giữa lượt thật và lượt giả ở chế độ 1 máy
 * để tránh lộ thông tin sống/chết qua thời gian hoặc câu nhắc night_hurry_up.
 */
export function createSingleDeviceNightTurnSchedule(params: {
  readonly audioDurationMs: number;
  readonly isInvestigationTurn: boolean;
  readonly introLeadMs?: number;
  readonly randomFn?: () => number;
}): SingleDeviceNightTurnSchedule {
  const randomFn = params.randomFn ?? Math.random;
  const introLeadMs = Math.max(0, params.introLeadMs ?? 0);
  const audioDurationMs = Math.max(0, params.audioDurationMs);
  const floorPostNarrationMs = params.isInvestigationTurn
    ? 12000 + Math.floor(clampRandomUnit(randomFn) * 4001)
    : 9000 + Math.floor(clampRandomUnit(randomFn) * 4001);
  const totalFloorMs = introLeadMs + audioDurationMs + floorPostNarrationMs;
  const postConfirmDelayMs = computeSingleDevicePostConfirmDelayMs(randomFn);
  const realHurryAtMs = introLeadMs + audioDurationMs + SINGLE_DEVICE_HURRY_POST_VOICE_MS;
  const shouldFakeHurry = clampRandomUnit(randomFn) < 0.18;
  const fakeHurryAtMs = shouldFakeHurry ? realHurryAtMs : null;
  const fakeTurnTotalMs = shouldFakeHurry
    ? realHurryAtMs + 7000 + Math.floor(clampRandomUnit(randomFn) * 3001)
    : totalFloorMs;

  return {
    introLeadMs,
    audioDurationMs,
    totalFloorMs,
    postConfirmDelayMs,
    realHurryAtMs,
    fakeHurryAtMs,
    fakeTurnTotalMs,
  };
}

/**
 * Tính thời gian (ms) còn phải đợi trước khi chuyển sang lượt đêm kế tiếp ở chế độ 1 máy.
 * Luôn đảm bảo giọng Quản trò đang phát được đọc hết + khoảng lặng tối thiểu, và trừ elapsed khi Pause/Resume.
 */
export function computeSingleDeviceAdvanceDelayMs(params: {
  readonly schedule: SingleDeviceNightTurnSchedule;
  readonly isRealSubmittedTurn: boolean;
  readonly elapsedSinceTurnStartMs: number;
  readonly elapsedSinceActionMs: number;
  readonly activeVoiceRemainingMs: number;
}): number {
  const elapsedTurn = Math.max(0, params.elapsedSinceTurnStartMs);
  const elapsedAction = Math.max(0, params.elapsedSinceActionMs);
  const voiceGuardMs =
    params.activeVoiceRemainingMs > 0
      ? Math.max(0, params.activeVoiceRemainingMs) + MIN_SILENCE_AFTER_VOICE_MS
      : 0;

  if (params.isRealSubmittedTurn) {
    const remainingFloorMs = Math.max(0, params.schedule.totalFloorMs - elapsedTurn);
    const remainingPostConfirmMs = Math.max(0, params.schedule.postConfirmDelayMs - elapsedAction);
    return Math.max(remainingFloorMs, remainingPostConfirmMs, voiceGuardMs);
  }

  const remainingFakeMs = Math.max(0, params.schedule.fakeTurnTotalMs - elapsedTurn);
  return Math.max(remainingFakeMs, voiceGuardMs);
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
