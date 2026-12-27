export type RoleMechanismTag =
  | 'INFO_DIRECT'
  | 'INFO_RELATIONAL'
  | 'CAUSE_AMBIGUITY'
  | 'DECEPTION'
  | 'SKILL_DISRUPTION'
  | 'REACTIVE_REVEAL';

export type BalanceTheme = 'CLASSIC' | 'DEDUCTION' | 'CHAOS' | 'WOLVES' | 'THIRD_PARTY';

export interface InfoScoreBand {
  readonly min: number;
  readonly max: number;
  readonly ideal: number;
  readonly entropyBits: number;
}

export type InfoScoreStatus = 'LOW_INFO' | 'BALANCED_INFO' | 'HIGH_INFO';

export interface BranchingMetrics {
  readonly branchingScore: number;
  readonly nightAmbiguityCount: number;
  readonly crossCheckPairs: number;
  readonly deceptionCount: number;
  readonly reactiveCount: number;
  readonly penalties: number;
  readonly violations: string[];
}

export const ROLE_MECHANISM_TAGS: Readonly<Record<string, readonly RoleMechanismTag[]>> = {
  // BASIC (9)
  villager: [],
  werewolf: [],
  seer: ['INFO_DIRECT'],
  bodyguard: ['CAUSE_AMBIGUITY'],
  witch: ['CAUSE_AMBIGUITY'],
  hunter: ['CAUSE_AMBIGUITY'],
  cupid: ['DECEPTION'],
  tough_guy: ['CAUSE_AMBIGUITY', 'REACTIVE_REVEAL'],
  prince: ['REACTIVE_REVEAL'],

  // DEDUCTION (15)
  wolf_cub: ['CAUSE_AMBIGUITY'],
  dream_wolf: ['DECEPTION'],
  lycan: ['DECEPTION'],
  minion: ['DECEPTION'],
  sorcerer: ['DECEPTION'],
  cursed: ['CAUSE_AMBIGUITY', 'DECEPTION'],
  tanner: [],
  pi: ['INFO_RELATIONAL'],
  fox: ['INFO_RELATIONAL'],
  bear_tamer: ['INFO_RELATIONAL'],
  aura_seer: ['INFO_DIRECT'],
  apprentice_seer: ['INFO_DIRECT'],
  mason: ['INFO_RELATIONAL'],
  rusty_knight: ['CAUSE_AMBIGUITY', 'REACTIVE_REVEAL'],
  lone_wolf: [],

  // CHAOS (15)
  white_wolf: ['CAUSE_AMBIGUITY'],
  elder: ['CAUSE_AMBIGUITY', 'SKILL_DISRUPTION', 'REACTIVE_REVEAL'],
  village_idiot: ['REACTIVE_REVEAL'],
  wild_child: ['DECEPTION'],
  angel: [],
  pied_piper: [],
  spellcaster: ['SKILL_DISRUPTION'],
  troublemaker: ['SKILL_DISRUPTION'],
  wolf_accursed: ['CAUSE_AMBIGUITY', 'DECEPTION'],
  big_bad_wolf: ['CAUSE_AMBIGUITY'],
  dire_wolf: ['SKILL_DISRUPTION'],
  doppelganger: ['DECEPTION'],
  cult_leader: [],
  hoodlum: [],
  drunk: ['DECEPTION'],

  // WAVE 4 EXPANSION (6)
  arsonist: ['CAUSE_AMBIGUITY', 'DECEPTION'],
  shadow_wolf: ['DECEPTION'],
  medium: ['INFO_RELATIONAL'],
  vigilante: ['CAUSE_AMBIGUITY'],
  priest: ['SKILL_DISRUPTION', 'REACTIVE_REVEAL'],
  transporter: ['CAUSE_AMBIGUITY', 'DECEPTION', 'SKILL_DISRUPTION'],
  madman: ['DECEPTION', 'CAUSE_AMBIGUITY'],
  plaguebearer: ['CAUSE_AMBIGUITY', 'DECEPTION'],
  alchemist: ['INFO_RELATIONAL', 'SKILL_DISRUPTION'],
  night_rider: ['CAUSE_AMBIGUITY'],
  alpha_wolf: ['SKILL_DISRUPTION', 'DECEPTION'],
  voodoo_wolf: ['SKILL_DISRUPTION', 'DECEPTION'],
};

const EMPTY_TAGS: readonly RoleMechanismTag[] = [];

const ZERO_DEATH_AMBIGUITY_ROLES = new Set<string>([
  'bodyguard',
  'witch',
  'cursed',
  'wolf_accursed',
  'tough_guy',
  'elder',
  'transporter',
  'night_rider',
]);

const MULTI_DEATH_AMBIGUITY_ROLES = new Set<string>([
  'witch',
  'hunter',
  'wolf_cub',
  'big_bad_wolf',
  'white_wolf',
  'dire_wolf',
  'rusty_knight',
  'cupid',
  'arsonist',
  'vigilante',
  'night_rider',
]);

const SEER_COUNTERPLAY_ROLES = new Set<string>([
  'lycan',
  'sorcerer',
  'cursed',
  'wolf_accursed',
  'shadow_wolf',
]);

const ACCUMULATING_THIRD_PARTY_ROLES = new Set<string>([
  'cult_leader',
  'pied_piper',
  'white_wolf',
  'arsonist',
]);

const PACE_PRESSURE_ROLES = new Set<string>([
  'dire_wolf',
  'pi',
  'hunter',
  'troublemaker',
  'bear_tamer',
  'fox',
  'aura_seer',
  'medium',
  'priest',
  'vigilante',
]);

const SHADOW_WOLF_COUNTERS = new Set<string>([
  'bear_tamer',
  'aura_seer',
  'medium',
  'pi',
  'priest',
]);

export function getRoleMechanismTags(roleId: string): readonly RoleMechanismTag[] {
  return ROLE_MECHANISM_TAGS[roleId] ?? EMPTY_TAGS;
}

function hasMechanismTag(roleId: string, tag: RoleMechanismTag): boolean {
  return getRoleMechanismTags(roleId).includes(tag);
}

/**
 * Recommended number of night-hunting wolves for a given table size.
 */
export function getRecommendedHuntingWolves(playerCount: number): number {
  if (playerCount < 6) return 1;
  if (playerCount <= 8) return 2;
  if (playerCount <= 12) return 3;
  if (playerCount <= 15) return 4;
  return 5;
}

/**
 * Computes log2(C(n, w)) accurately using log-sum of (n - i) / (i + 1).
 */
export function computeShannonEntropyBits(n: number, w: number): number {
  if (n <= 0 || w <= 0 || w >= n) return 0;
  const k = Math.min(w, n - w);
  let bits = 0;
  for (let i = 0; i < k; i++) {
    bits += Math.log2((n - i) / (i + 1));
  }
  return bits;
}

/**
 * Returns the recommended InfoScore band and Shannon entropy target for a given player count.
 */
export function getInfoScoreBand(playerCount: number): InfoScoreBand {
  const entropyBits = computeShannonEntropyBits(
    playerCount,
    getRecommendedHuntingWolves(playerCount)
  );
  const ideal = Math.round(0.4 * entropyBits * 10) / 10;

  if (playerCount <= 8) {
    return { min: 0, max: 3, ideal, entropyBits };
  }
  if (playerCount <= 11) {
    return { min: 1, max: 4, ideal, entropyBits };
  }
  if (playerCount <= 14) {
    return { min: 2, max: 5, ideal, entropyBits };
  }
  return { min: 3, max: 6, ideal, entropyBits };
}

export function classifyInfoScore(infoScore: number, playerCount: number): InfoScoreStatus {
  const band = getInfoScoreBand(playerCount);
  if (infoScore < band.min) return 'LOW_INFO';
  if (infoScore > band.max) return 'HIGH_INFO';
  return 'BALANCED_INFO';
}

/**
 * Validates the 4 anti-linear structural constraints for a deck.
 */
export function validateAntiLinearConstraints(
  roles: readonly string[],
  playerCount: number,
  theme: BalanceTheme
): string[] {
  const violations: string[] = [];
  const roleSet = new Set(roles);

  // 1. In DEDUCTION, WOLVES, and THIRD_PARTY, any INFO_DIRECT role requires >= 1 DECEPTION or INFO_RELATIONAL role.
  if (theme === 'DEDUCTION' || theme === 'WOLVES' || theme === 'THIRD_PARTY') {
    const hasInfoDirect = roles.some((id) => hasMechanismTag(id, 'INFO_DIRECT'));
    const hasCounterOrRelational = roles.some(
      (id) => hasMechanismTag(id, 'DECEPTION') || hasMechanismTag(id, 'INFO_RELATIONAL')
    );
    if (hasInfoDirect && !hasCounterOrRelational) {
      violations.push(
        `Chủ đề ${theme} có vai soi trực tiếp (INFO_DIRECT) nhưng thiếu vai gây nhiễu (DECEPTION) hoặc soi liên hệ (INFO_RELATIONAL).`
      );
    }
  }

  // 2. Defense cap: limit Seer + Witch + Bodyguard stack on smaller tables / non-CLASSIC themes.
  const hasSeer = roleSet.has('seer');
  const hasWitch = roleSet.has('witch');
  const hasBodyguard = roleSet.has('bodyguard');
  if (playerCount <= 9 && hasSeer && hasWitch && hasBodyguard) {
    violations.push(
      'Bàn <= 9 người có Tiên tri không được dùng đồng thời cả Phù thủy và Bảo vệ.'
    );
  } else if (theme !== 'CLASSIC' && playerCount <= 11 && hasSeer && hasWitch && hasBodyguard) {
    violations.push(
      `Chủ đề ${theme} với <= 11 người không được dùng đồng thời bộ ba Tiên tri + Phù thủy + Bảo vệ.`
    );
  }

  // 3. REACTIVE_REVEAL cap by table size (and max 2 for WOLVES at all sizes).
  const reactiveCount = roles.filter((id) => hasMechanismTag(id, 'REACTIVE_REVEAL')).length;
  const baseMaxReactive = playerCount <= 9 ? 1 : playerCount <= 12 ? 2 : 3;
  const maxReactive = theme === 'WOLVES' ? Math.min(baseMaxReactive, 2) : baseMaxReactive;
  if (reactiveCount > maxReactive) {
    violations.push(
      `Số vai lộ diện phản ứng (REACTIVE_REVEAL) là ${reactiveCount}, vượt giới hạn tối đa ${maxReactive} cho ${playerCount} người (${theme}).`
    );
  }

  // 4. Third-party mutual exclusion & pace pressure.
  if (roleSet.has('cult_leader') && roleSet.has('pied_piper')) {
    violations.push('Không được kết hợp Trưởng giáo phái (cult_leader) và Người thổi sáo (pied_piper) cùng bàn.');
  }

  const hasAccumulatingThirdParty = roles.some((id) => ACCUMULATING_THIRD_PARTY_ROLES.has(id));
  if (hasAccumulatingThirdParty) {
    const hasPacePressure = roles.some((id) => PACE_PRESSURE_ROLES.has(id));
    if (!hasPacePressure) {
      violations.push(
        'Có phe thứ ba tích lũy/sinh tồn (cult_leader, pied_piper, white_wolf, arsonist) nhưng thiếu vai tạo áp lực nhịp độ hoặc đối chiếu chéo.'
      );
    }
  }

  // 5. Shadow Wolf requires at least 1 counter role that bypasses its Seer disguise.
  if (roleSet.has('shadow_wolf')) {
    const hasCounter = roles.some((id) => SHADOW_WOLF_COUNTERS.has(id));
    if (!hasCounter) {
      violations.push(
        'Bộ bài có Sói ẩn mình (shadow_wolf) nhưng thiếu ít nhất 1 vai khắc chế (bear_tamer, aura_seer, medium, pi, hoặc priest).'
      );
    }
  }

  return violations;
}

/**
 * Computes Axis 3 branching / anti-linear metrics for a role deck under a theme.
 */
export function computeBranchingMetrics(
  roles: readonly string[],
  theme: BalanceTheme
): BranchingMetrics {
  const roleSet = new Set(roles);

  let zeroDeathDistinct = 0;
  let multiDeathDistinct = 0;
  for (const id of roleSet) {
    if (ZERO_DEATH_AMBIGUITY_ROLES.has(id)) zeroDeathDistinct++;
    if (MULTI_DEATH_AMBIGUITY_ROLES.has(id)) multiDeathDistinct++;
  }
  const nightAmbiguityCount =
    (zeroDeathDistinct >= 2 ? 1 : 0) + (multiDeathDistinct >= 2 ? 1 : 0);

  let crossCheckPairs = 0;
  if (roleSet.has('seer') && roleSet.has('pi')) crossCheckPairs++;
  if (roleSet.has('bear_tamer') && (roleSet.has('fox') || roleSet.has('pi'))) crossCheckPairs++;
  if (
    roleSet.has('aura_seer') &&
    (roleSet.has('lycan') || roleSet.has('fox') || roleSet.has('bear_tamer'))
  ) {
    crossCheckPairs++;
  }
  if (
    roleSet.has('mason') &&
    (roleSet.has('minion') ||
      roleSet.has('sorcerer') ||
      roleSet.has('wolf_accursed') ||
      roleSet.has('cursed'))
  ) {
    crossCheckPairs++;
  }
  if (roleSet.has('fox') && roleSet.has('pi')) crossCheckPairs++;
  if (roleSet.has('seer') && roleSet.has('medium')) crossCheckPairs++;
  if (
    roleSet.has('shadow_wolf') &&
    (roleSet.has('bear_tamer') || roleSet.has('aura_seer') || roleSet.has('medium'))
  ) {
    crossCheckPairs++;
  }

  let distinctDeception = 0;
  let hasOtherInfoRole = false;
  let hasSeerCounterplay = false;
  for (const id of roleSet) {
    if (hasMechanismTag(id, 'DECEPTION')) {
      distinctDeception++;
    }
    if (
      id !== 'seer' &&
      (hasMechanismTag(id, 'INFO_DIRECT') || hasMechanismTag(id, 'INFO_RELATIONAL'))
    ) {
      hasOtherInfoRole = true;
    }
    if (SEER_COUNTERPLAY_ROLES.has(id)) {
      hasSeerCounterplay = true;
    }
  }
  const deceptionCount = Math.min(3, distinctDeception);

  const reactiveCount = roles.filter((id) => hasMechanismTag(id, 'REACTIVE_REVEAL')).length;

  let penalties = 0;
  if (roleSet.has('seer') && !hasOtherInfoRole && !hasSeerCounterplay) {
    penalties += 5;
  }
  if (theme === 'WOLVES' && reactiveCount >= 3) {
    penalties += 4;
  }

  const branchingScore =
    2 * nightAmbiguityCount +
    2 * crossCheckPairs +
    1.5 * deceptionCount -
    2 * reactiveCount -
    penalties;

  const violations = validateAntiLinearConstraints(roles, roles.length, theme);

  return {
    branchingScore,
    nightAmbiguityCount,
    crossCheckPairs,
    deceptionCount,
    reactiveCount,
    penalties,
    violations,
  };
}
