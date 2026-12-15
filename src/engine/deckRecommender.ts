import {
  classifyInfoScore,
  computeBranchingMetrics,
  getInfoScoreBand,
  getRoleMechanismTags,
  validateAntiLinearConstraints,
  type InfoScoreStatus,
} from './balanceModel';
import {
  isNightHuntingWolf,
  isPresetMultiDeviceOnly,
  NIGHT_HUNTING_WOLF_IDS,
  ROLE_PRESETS,
  type PresetTheme,
} from './presets';
import {
  areRolesConflicting,
  computeSynergyAnalysis,
  DEFECTOR_VILLAGER_ROLES,
  getRoleRelation,
  SOLO_CAPABLE_HUNTING_WOLVES,
} from './roleSynergies';
import {
  calculateBalanceScore,
  calculateInfoScore,
  ROLES,
  ROLES_BY_ID,
} from './roles';

export type RecommenderDeviceMode = 'SINGLE_DEVICE' | 'MULTI_DEVICE';

export interface RecommendDecksOptions {
  readonly seedRoles: readonly string[];
  readonly playerCount: number;
  readonly deviceMode: RecommenderDeviceMode;
  readonly maxResults?: number;
  readonly variationSeed?: number;
}

export interface RecommendedDeck {
  readonly id: string;
  readonly source: 'PRESET' | 'GENERATED';
  readonly badgeVi: string;
  readonly theme: PresetTheme;
  readonly playerCount: number;
  readonly roles: readonly string[];
  readonly balanceScore: number;
  readonly infoScore: number;
  readonly infoStatus: InfoScoreStatus;
  readonly branchingScore: number;
  readonly synergyScore: number;
  readonly totalScore: number;
  readonly explanationVi: string;
  readonly presetNameVi?: string;
}

export type RecommendDecksResult =
  | { readonly status: 'OK'; readonly decks: readonly RecommendedDeck[] }
  | {
      readonly status: 'UNSUPPORTED_IN_SINGLE_DEVICE';
      readonly blockedRoleIds: readonly string[];
      readonly messageVi: string;
    }
  | {
      readonly status: 'CONFLICTING_SEEDS';
      readonly messageVi: string;
    }
  | {
      readonly status: 'INFEASIBLE_FOR_PLAYER_COUNT';
      readonly suggestedMinPlayers: number | null;
      readonly messageVi: string;
    }
  | {
      readonly status: 'INVALID_INPUT';
      readonly messageVi: string;
    };

const REPEATABLE_ROLES = new Set(['villager', 'werewolf', 'mason']);

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeedKey(
  seedRoles: readonly string[],
  playerCount: number,
  deviceMode: RecommenderDeviceMode,
  variationSeed: number
): number {
  const raw = `${seedRoles.join(',')}|${playerCount}|${deviceMode}|${variationSeed}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function countRolesMap(roles: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of roles) {
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  return counts;
}

function containsAllSeeds(deckRoles: readonly string[], seedRoles: readonly string[]): boolean {
  const deckCounts = countRolesMap(deckRoles);
  const seedCounts = countRolesMap(seedRoles);
  for (const [roleId, needed] of seedCounts.entries()) {
    if ((deckCounts.get(roleId) ?? 0) < needed) {
      return false;
    }
  }
  return true;
}

function multisetDiffCount(a: readonly string[], b: readonly string[]): number {
  const mapA = countRolesMap(a);
  const mapB = countRolesMap(b);
  const keys = new Set([...mapA.keys(), ...mapB.keys()]);
  let diffSum = 0;
  for (const k of keys) {
    diffSum += Math.abs((mapA.get(k) ?? 0) - (mapB.get(k) ?? 0));
  }
  // Each single-role swap changes 2 counts (one -1, one +1), so divide by 2
  return Math.floor(diffSum / 2);
}

function canonicalDeckKey(roles: readonly string[]): string {
  return [...roles].sort().join('|');
}

function isHeavyThirdParty(roleId: string): boolean {
  const def = ROLES_BY_ID[roleId];
  return Boolean(def && def.faction === 'THIRD_PARTY' && def.balanceWeight <= -7);
}

function isReactiveRole(roleId: string): boolean {
  return getRoleMechanismTags(roleId).includes('REACTIVE_REVEAL');
}

function determineTargetTheme(seedRoles: readonly string[], playerCount: number): PresetTheme {
  if (seedRoles.some((id) => ROLES_BY_ID[id]?.faction === 'THIRD_PARTY')) {
    return playerCount >= 8 ? 'THIRD_PARTY' : 'CHAOS';
  }
  if (seedRoles.some((id) => ROLES_BY_ID[id]?.faction === 'WEREWOLF')) {
    return 'WOLVES';
  }
  if (seedRoles.some((id) => ROLES_BY_ID[id]?.pack === 'DEDUCTION')) {
    return 'DEDUCTION';
  }
  if (seedRoles.some((id) => ROLES_BY_ID[id]?.pack === 'CHAOS')) {
    return 'CHAOS';
  }
  return 'DEDUCTION';
}

function getMinVillagers(playerCount: number): number {
  return playerCount >= 10 ? 2 : 1;
}

function getMaxBitingWolves(playerCount: number): number {
  return Math.max(1, Math.floor((playerCount - 2) / 2));
}

function requiresWolfPackPartner(roles: readonly string[]): boolean {
  return roles.some((id) => (getRoleRelation(id).minPackWolves ?? 0) >= 2);
}

function isValidRecommendedDeck(
  roles: readonly string[],
  seedRoles: readonly string[],
  playerCount: number,
  theme: PresetTheme,
  isSingleDevice: boolean,
  maxAllowedReactive: number,
  allowSeedDefenseTriplet: boolean
): { valid: boolean; branchingScore: number; balanceScore: number } {
  if (roles.length !== playerCount) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }
  if (!containsAllSeeds(roles, seedRoles)) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }
  if (isSingleDevice && isPresetMultiDeviceOnly([...roles])) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }

  // Unique role constraint
  const counts = countRolesMap(roles);
  for (const [id, c] of counts.entries()) {
    if (!ROLES_BY_ID[id]?.implementedInEngine) {
      return { valid: false, branchingScore: -999, balanceScore: 999 };
    }
    if (!REPEATABLE_ROLES.has(id) && c > 1) {
      return { valid: false, branchingScore: -999, balanceScore: 999 };
    }
  }

  // Pairwise conflicts
  const uniqueIds = Array.from(counts.keys());
  for (let i = 0; i < uniqueIds.length; i++) {
    for (let j = i + 1; j < uniqueIds.length; j++) {
      if (areRolesConflicting(uniqueIds[i], uniqueIds[j])) {
        return { valid: false, branchingScore: -999, balanceScore: 999 };
      }
    }
  }

  // Apprentice/sorcerer -> seer; mason >= 2
  if ((counts.has('apprentice_seer') || counts.has('sorcerer')) && !counts.has('seer')) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }
  if ((counts.get('mason') ?? 0) === 1) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }

  // Villager count
  const villagerCount = counts.get('villager') ?? 0;
  if (villagerCount < getMinVillagers(playerCount)) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }

  // Hunting wolf bounds & pack integrity
  const huntingWolves = roles.filter((id) => isNightHuntingWolf(id));
  const bitingWolfCount = huntingWolves.length;
  const maxWolves = getMaxBitingWolves(playerCount);
  if (bitingWolfCount < 1 || bitingWolfCount > maxWolves) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }

  if (bitingWolfCount === 1) {
    const soloWolf = huntingWolves[0];
    if (requiresWolfPackPartner(roles)) {
      return { valid: false, branchingScore: -999, balanceScore: 999 };
    }
    if (!SOLO_CAPABLE_HUNTING_WOLVES.includes(soloWolf as (typeof SOLO_CAPABLE_HUNTING_WOLVES)[number])) {
      return { valid: false, branchingScore: -999, balanceScore: 999 };
    }
  } else if (counts.has('dream_wolf') && huntingWolves.every((id) => id === 'dream_wolf')) {
    return { valid: false, branchingScore: -999, balanceScore: 999 };
  }

  // Loyal villager floor when a heavy 3P role is present
  const hasHeavy3P = roles.some((id) => isHeavyThirdParty(id));
  if (hasHeavy3P && playerCount >= 8) {
    const loyalVillagers = roles.filter(
      (id) => ROLES_BY_ID[id]?.faction === 'VILLAGER' && !DEFECTOR_VILLAGER_ROLES.has(id)
    ).length;
    if (loyalVillagers < Math.ceil(playerCount * 0.5)) {
      return { valid: false, branchingScore: -999, balanceScore: 999 };
    }
  }

  // Balance score [-2, +2]
  const balanceScore = calculateBalanceScore([...roles]);
  if (balanceScore < -2 || balanceScore > 2) {
    return { valid: false, branchingScore: -999, balanceScore: balanceScore };
  }

  // Anti-linear constraints (allowing soft local relaxation ONLY if seedRoles forced extra reactive roles or defense triplet)
  const rawViolations = validateAntiLinearConstraints(roles, playerCount, theme);
  const effectiveViolations = rawViolations.filter((v) => {
    if (v.includes('REACTIVE_REVEAL')) {
      const reactiveCount = roles.filter(isReactiveRole).length;
      return reactiveCount > maxAllowedReactive;
    }
    if (
      allowSeedDefenseTriplet &&
      (v.includes('Tiên tri + Phù thủy + Bảo vệ') || v.includes('cả Phù thủy và Bảo vệ'))
    ) {
      return false;
    }
    return true;
  });
  if (effectiveViolations.length > 0) {
    return { valid: false, branchingScore: -999, balanceScore };
  }

  const metrics = computeBranchingMetrics(roles, theme);
  if (metrics.penalties > 0) {
    return { valid: false, branchingScore: metrics.branchingScore, balanceScore };
  }

  const minBranching = 0;
  if (metrics.branchingScore < minBranching) {
    return { valid: false, branchingScore: metrics.branchingScore, balanceScore };
  }

  return { valid: true, branchingScore: metrics.branchingScore, balanceScore };
}

function buildLockedPrefix(
  seedRoles: readonly string[],
  playerCount: number,
  isSingleDevice: boolean
): string[] | null {
  const locked: string[] = [...seedRoles];

  // Expand direct requires & minCount (e.g. apprentice_seer/sorcerer -> seer, mason -> 2 masons)
  for (const seedId of seedRoles) {
    const rel = getRoleRelation(seedId);
    if (rel.requires) {
      for (const reqId of rel.requires) {
        if (!locked.includes(reqId)) {
          if (isSingleDevice && ROLES_BY_ID[reqId]?.multiDeviceOnly) return null;
          locked.push(reqId);
        }
      }
    }
    if (rel.minCount && rel.minCount > 1) {
      const currentCount = locked.filter((id) => id === seedId).length;
      for (let k = currentCount; k < rel.minCount; k++) {
        locked.push(seedId);
      }
    }
  }

  if (locked.length > playerCount) {
    return null;
  }
  return locked;
}

function pickWeighted<T>(
  items: readonly T[],
  getWeight: (item: T) => number,
  rng: () => number
): T | null {
  if (items.length === 0) return null;
  let totalWeight = 0;
  const weights = new Array<number>(items.length);
  for (let i = 0; i < items.length; i++) {
    const w = Math.max(0.01, getWeight(items[i]));
    weights[i] = w;
    totalWeight += w;
  }
  let roll = rng() * totalWeight;
  for (let i = 0; i < items.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return items[i];
  }
  return items[items.length - 1];
}

function canAppendRoleToDraft(
  draft: readonly string[],
  candidate: string,
  playerCount: number,
  theme: PresetTheme,
  isSingleDevice: boolean,
  maxAllowedReactive: number,
  allowSeedDefenseTriplet = false
): boolean {
  const def = ROLES_BY_ID[candidate];
  if (!def || !def.implementedInEngine) return false;
  if (isSingleDevice && def.multiDeviceOnly) return false;
  if (draft.some((id) => areRolesConflicting(id, candidate))) return false;
  if (!REPEATABLE_ROLES.has(candidate) && draft.includes(candidate)) return false;

  if ((candidate === 'apprentice_seer' || candidate === 'sorcerer') && !draft.includes('seer')) {
    return false;
  }
  if (candidate === 'mason' && !draft.includes('mason')) {
    return false;
  }

  // Defense cap: seer + witch + bodyguard (unless user explicitly seeded all 3)
  if (
    !allowSeedDefenseTriplet &&
    (candidate === 'seer' || candidate === 'witch' || candidate === 'bodyguard')
  ) {
    const restricted = playerCount <= 9 || (theme !== 'CLASSIC' && playerCount <= 11);
    if (restricted) {
      const hasSeer = candidate === 'seer' || draft.includes('seer');
      const hasWitch = candidate === 'witch' || draft.includes('witch');
      const hasBodyguard = candidate === 'bodyguard' || draft.includes('bodyguard');
      if (hasSeer && hasWitch && hasBodyguard) return false;
    }
  }

  // Reactive reveal cap
  if (isReactiveRole(candidate)) {
    const currentReactive = draft.filter(isReactiveRole).length;
    if (currentReactive + 1 > maxAllowedReactive) return false;
  }

  // Night hunting wolf cap
  if (isNightHuntingWolf(candidate)) {
    const currentWolves = draft.filter((id) => isNightHuntingWolf(id)).length;
    if (currentWolves + 1 > getMaxBitingWolves(playerCount)) return false;
  }

  return true;
}

const REPAIR_ROLE_POOL: readonly string[] = [
  'villager',
  'werewolf',
  'dire_wolf',
  'dream_wolf',
  'shadow_wolf',
  'seer',
  'witch',
  'bodyguard',
  'hunter',
  'fox',
  'bear_tamer',
  'pi',
  'aura_seer',
  'priest',
  'vigilante',
  'lycan',
  'tanner',
];

function repairDeckBalance(
  roles: string[],
  lockedCount: number,
  playerCount: number,
  theme: PresetTheme,
  isSingleDevice: boolean,
  maxAllowedReactive: number,
  allowSeedDefenseTriplet: boolean
): void {
  const minVil = getMinVillagers(playerCount);
  const maxWolves = getMaxBitingWolves(playerCount);
  const minWolves = requiresWolfPackPartner(roles) ? 2 : 1;

  for (let step = 0; step < 2; step++) {
    const currentBal = calculateBalanceScore(roles);
    if (currentBal >= -2 && currentBal <= 2) {
      return;
    }

    const needPositive = currentBal < -2;
    let bestIdx = -1;
    let bestCandidate: string | null = null;
    let bestDistance = Math.abs(currentBal);

    const directionalCandidates = REPAIR_ROLE_POOL.filter((cand) => {
      if (isSingleDevice && ROLES_BY_ID[cand]?.multiDeviceOnly) return false;
      const w = ROLES_BY_ID[cand]?.balanceWeight ?? 0;
      return needPositive ? w >= 0 : w <= 0;
    });

    for (let idx = lockedCount; idx < roles.length; idx++) {
      const oldRole = roles[idx];
      const oldW = ROLES_BY_ID[oldRole]?.balanceWeight ?? 0;
      if (needPositive && oldW >= 3) continue;
      if (!needPositive && oldW <= -4) continue;

      if (oldRole === 'villager') {
        const vilCount = roles.filter((r) => r === 'villager').length;
        if (vilCount <= minVil) continue;
      }
      if (oldRole === 'mason') continue;
      if (oldRole === 'seer' && (roles.includes('apprentice_seer') || roles.includes('sorcerer'))) {
        continue;
      }

      const withoutIdx = roles.filter((_, i) => i !== idx);
      const remainingWolves = withoutIdx.filter((r) => isNightHuntingWolf(r)).length;

      for (const cand of directionalCandidates) {
        if (cand === oldRole) continue;
        const candW = ROLES_BY_ID[cand]?.balanceWeight ?? 0;
        const nextBal = currentBal - oldW + candW;
        const nextDist = Math.abs(nextBal);
        if (nextDist >= bestDistance && !(nextBal >= -2 && nextBal <= 2)) continue;

        if (!canAppendRoleToDraft(withoutIdx, cand, playerCount, theme, isSingleDevice, maxAllowedReactive, allowSeedDefenseTriplet)) {
          continue;
        }
        const nextWolves = remainingWolves + (isNightHuntingWolf(cand) ? 1 : 0);
        if (nextWolves < minWolves || nextWolves > maxWolves) continue;

        const nextDeck = [...withoutIdx, cand];
        if (nextDeck.includes('dream_wolf') && nextDeck.filter((r) => isNightHuntingWolf(r) && r !== 'dream_wolf').length === 0) {
          continue;
        }
        if (requiresWolfPackPartner(nextDeck) && nextWolves < 2) continue;

        const nextViolations = validateAntiLinearConstraints(nextDeck, playerCount, theme).filter((v) => {
          if (v.includes('REACTIVE_REVEAL')) {
            return nextDeck.filter(isReactiveRole).length > maxAllowedReactive;
          }
          if (
            allowSeedDefenseTriplet &&
            (v.includes('Tiên tri + Phù thủy + Bảo vệ') || v.includes('cả Phù thủy và Bảo vệ'))
          ) {
            return false;
          }
          return true;
        });
        if (nextViolations.length > 0) continue;

        bestDistance = nextDist;
        bestIdx = idx;
        bestCandidate = cand;
        if (nextBal >= -1 && nextBal <= 1) {
          roles[bestIdx] = bestCandidate;
          return;
        }
      }
    }

    if (bestIdx !== -1 && bestCandidate) {
      roles[bestIdx] = bestCandidate;
    } else {
      break;
    }
  }
}

function buildScore(
  seedRoles: readonly string[],
  deckRoles: readonly string[],
  playerCount: number,
  theme: PresetTheme
): {
  balanceScore: number;
  infoScore: number;
  infoStatus: InfoScoreStatus;
  branchingScore: number;
  synergyScore: number;
  totalScore: number;
  explanationVi: string;
} {
  const balanceScore = calculateBalanceScore([...deckRoles]);
  const infoScore = calculateInfoScore([...deckRoles]);
  const infoStatus = classifyInfoScore(infoScore, playerCount);
  const infoBand = getInfoScoreBand(playerCount);
  const { branchingScore } = computeBranchingMetrics(deckRoles, theme);
  const { synergyScore, explanationVi } = computeSynergyAnalysis(seedRoles, deckRoles);

  const infoBonus = infoScore >= infoBand.min && infoScore <= infoBand.max ? 0.5 : 0;
  const villagerBonus =
    playerCount === 9 && deckRoles.filter((id) => id === 'villager').length >= 2 ? 0.75 : 0;

  const totalScore =
    Math.round(
      (synergyScore + branchingScore - Math.abs(balanceScore) * 1.5 + infoBonus + villagerBonus) *
        100
    ) / 100;

  return {
    balanceScore,
    infoScore,
    infoStatus,
    branchingScore,
    synergyScore,
    totalScore,
    explanationVi,
  };
}

function runRecommendInternal(
  options: RecommendDecksOptions,
  allowInfeasibleProbe: boolean
): RecommendDecksResult {
  const {
    seedRoles: rawSeeds,
    playerCount,
    deviceMode,
    maxResults = 3,
    variationSeed = 1,
  } = options;

  if (!Number.isInteger(playerCount) || playerCount < 6 || playerCount > 16) {
    return {
      status: 'INVALID_INPUT',
      messageVi: `Số lượng người chơi phải từ 6 đến 16 (hiện tại: ${playerCount}).`,
    };
  }

  if (rawSeeds.length === 0) {
    return {
      status: 'INVALID_INPUT',
      messageVi: 'Vui lòng chọn ít nhất 1 vai trò hạt giống để gợi ý bộ bài.',
    };
  }

  if (rawSeeds.length > 16) {
    return {
      status: 'INVALID_INPUT',
      messageVi: 'Tối đa 16 vai trò trong một bộ bài.',
    };
  }

  if (rawSeeds.length > playerCount) {
    const suggested = allowInfeasibleProbe
      ? findSuggestedMinPlayers(rawSeeds, Math.max(playerCount, rawSeeds.length - 1), deviceMode)
      : null;
    return {
      status: 'INFEASIBLE_FOR_PLAYER_COUNT',
      suggestedMinPlayers: suggested ?? Math.min(16, rawSeeds.length),
      messageVi: `Bạn đang chọn ${rawSeeds.length} vai trò, vượt quá bàn ${playerCount} người.`,
    };
  }

  const seedCounts = new Map<string, number>();
  for (const id of rawSeeds) {
    const def = ROLES_BY_ID[id];
    if (!def || !def.implementedInEngine) {
      return {
        status: 'INVALID_INPUT',
        messageVi: `Vai trò "${id}" không hợp lệ hoặc chưa được hỗ trợ.`,
      };
    }
    const nextCount = (seedCounts.get(id) ?? 0) + 1;
    seedCounts.set(id, nextCount);
    if (nextCount > 1 && !REPEATABLE_ROLES.has(id)) {
      return {
        status: 'INVALID_INPUT',
        messageVi: `Vai ${def.nameVi} chỉ có tối đa 1 lá trong một bộ bài.`,
      };
    }
  }

  const isSingleDevice = deviceMode === 'SINGLE_DEVICE';

  // Guard 1: Single-device compatibility (including required dependency roles)
  if (isSingleDevice) {
    const blockedIds = new Set<string>();
    for (const id of rawSeeds) {
      if (ROLES_BY_ID[id]?.multiDeviceOnly) blockedIds.add(id);
      const reqs = getRoleRelation(id).requires ?? [];
      for (const reqId of reqs) {
        if (ROLES_BY_ID[reqId]?.multiDeviceOnly) blockedIds.add(reqId);
      }
    }
    if (blockedIds.size > 0) {
      const blockedList = Array.from(blockedIds);
      const names = blockedList.map((id) => ROLES_BY_ID[id]?.nameVi ?? id).join(', ');
      return {
        status: 'UNSUPPORTED_IN_SINGLE_DEVICE',
        blockedRoleIds: blockedList,
        messageVi: `Vai ${names} cần chế độ Nhiều máy để giữ bí mật khi chơi.`,
      };
    }
  }

  // Guard 2: Direct pairwise conflicts across all seeds
  for (let i = 0; i < rawSeeds.length; i++) {
    for (let j = i + 1; j < rawSeeds.length; j++) {
      if (areRolesConflicting(rawSeeds[i], rawSeeds[j])) {
        const n1 = ROLES_BY_ID[rawSeeds[i]]?.nameVi ?? rawSeeds[i];
        const n2 = ROLES_BY_ID[rawSeeds[j]]?.nameVi ?? rawSeeds[j];
        return {
          status: 'CONFLICTING_SEEDS',
          messageVi: `${n1} và ${n2} xung khắc cơ chế, không thể đi chung một bàn.`,
        };
      }
    }
  }

  // Guard 3: Non-additive dual heavy 3P (w <= -7) blocked below N=14
  const heavy3PSeedCount = rawSeeds.filter((id) => isHeavyThirdParty(id)).length;
  if (heavy3PSeedCount >= 2 && playerCount < 14) {
    return {
      status: 'INFEASIBLE_FOR_PLAYER_COUNT',
      suggestedMinPlayers: 14,
      messageVi:
        'Kết hợp 2 vai Phe Thứ 3 hạng nặng cần bàn tối thiểu 14 người để giữ cân bằng cho bầy Sói.',
    };
  }

  const targetTheme = determineTargetTheme(rawSeeds, playerCount);
  const defaultMaxReactive =
    (playerCount <= 9 ? 1 : playerCount <= 12 ? 2 : 3);
  const effectiveMaxReactive =
    targetTheme === 'WOLVES'
      ? Math.min(defaultMaxReactive, 2)
      : defaultMaxReactive;

  // Build locked prefix (seeds + requires + minCount)
  const lockedPrefix = buildLockedPrefix(rawSeeds, playerCount, isSingleDevice);
  if (!lockedPrefix) {
    const suggested = allowInfeasibleProbe
      ? findSuggestedMinPlayers(rawSeeds, playerCount, deviceMode)
      : null;
    return {
      status: 'INFEASIBLE_FOR_PLAYER_COUNT',
      suggestedMinPlayers: suggested,
      messageVi: suggested
        ? `Cặp vai này cần thêm chỗ cho vai phụ thuộc — nên chơi từ ${suggested} người trở lên.`
        : `Không đủ chỗ trong bàn ${playerCount} người cho các vai phụ thuộc bắt buộc.`,
    };
  }

  const seedReactiveCount = lockedPrefix.filter(isReactiveRole).length;
  const maxAllowedReactive = Math.max(effectiveMaxReactive, seedReactiveCount);
  const allowSeedDefenseTriplet =
    lockedPrefix.includes('seer') &&
    lockedPrefix.includes('witch') &&
    lockedPrefix.includes('bodyguard');

  // Step 1: Scan verified catalog presets
  const matchingPresets = ROLE_PRESETS.filter((preset) => {
    if (preset.playerCount !== playerCount) return false;
    if (isSingleDevice && preset.isMultiDeviceOnly) return false;
    if (!containsAllSeeds(preset.roles, rawSeeds)) return false;
    const vilCount = preset.roles.filter((r) => r === 'villager').length;
    if (vilCount < getMinVillagers(playerCount)) return false;
    const check = isValidRecommendedDeck(
      preset.roles,
      rawSeeds,
      playerCount,
      preset.theme,
      isSingleDevice,
      maxAllowedReactive,
      allowSeedDefenseTriplet
    );
    return check.valid;
  });

  const candidateMap = new Map<string, RecommendedDeck>();

  if (matchingPresets.length > 0) {
    const scoredPresets = matchingPresets.map((preset) => {
      const scored = buildScore(rawSeeds, preset.roles, playerCount, preset.theme);
      return {
        preset,
        scored,
      };
    });
    scoredPresets.sort((a, b) => b.scored.totalScore - a.scored.totalScore);
    const bestPreset = scoredPresets[0];
    const key = canonicalDeckKey(bestPreset.preset.roles);
    candidateMap.set(key, {
      id: `rec_preset_${bestPreset.preset.id}`,
      source: 'PRESET',
      badgeVi: 'Chuẩn cân bằng',
      theme: bestPreset.preset.theme,
      playerCount,
      roles: [...bestPreset.preset.roles],
      balanceScore: bestPreset.scored.balanceScore,
      infoScore: bestPreset.scored.infoScore,
      infoStatus: bestPreset.scored.infoStatus,
      branchingScore: bestPreset.scored.branchingScore,
      synergyScore: bestPreset.scored.synergyScore,
      totalScore: bestPreset.scored.totalScore,
      explanationVi: bestPreset.scored.explanationVi,
      presetNameVi: bestPreset.preset.nameVi,
    });
  }

  // Build weighted synergy map from seeds
  const seedSynergyBoost = new Map<string, number>();
  for (const seedId of rawSeeds) {
    for (const link of getRoleRelation(seedId).synergies) {
      seedSynergyBoost.set(
        link.targetRoleId,
        Math.max(seedSynergyBoost.get(link.targetRoleId) ?? 0, link.weight)
      );
    }
  }

  const availablePool = ROLES.filter((r) => {
    if (!r.implementedInEngine) return false;
    if (isSingleDevice && r.multiDeviceOnly) return false;
    return true;
  }).map((r) => r.id);

  const availableWolves = NIGHT_HUNTING_WOLF_IDS.filter(
    (id) => !(isSingleDevice && ROLES_BY_ID[id]?.multiDeviceOnly)
  );

  const rng = createRng(hashSeedKey(rawSeeds, playerCount, deviceMode, variationSeed));

  // Step 2: Fast weighted iterations (or direct evaluation if all slots are already locked)
  const freeSlots = Math.max(0, playerCount - lockedPrefix.length);
  const maxIterations = freeSlots === 0 ? 1 : 30;
  for (let iter = 0; iter < maxIterations; iter++) {
    if (candidateMap.size >= 5 && iter >= 10) break;
    const roles = [...lockedPrefix];

    // Satisfy requiresAnyOf for any locked role (e.g., shadow_wolf counter, 3P pace pressure)
    for (const rId of [...roles]) {
      const reqAny = getRoleRelation(rId).requiresAnyOf;
      if (!reqAny || reqAny.length === 0) continue;
      if (roles.some((id) => reqAny.includes(id))) continue;
      if (roles.length >= playerCount) break;

      const eligibleReq = reqAny.filter((cand) =>
        canAppendRoleToDraft(
          roles,
          cand,
          playerCount,
          targetTheme,
          isSingleDevice,
          maxAllowedReactive,
          allowSeedDefenseTriplet
        )
      );
      const picked = pickWeighted(
        eligibleReq,
        (cand) => 1 + (seedSynergyBoost.get(cand) ?? 0) * 2,
        rng
      );
      if (picked) roles.push(picked);
    }

    // Ensure minimum villagers
    const minVil = getMinVillagers(playerCount);
    while (
      roles.filter((id) => id === 'villager').length < minVil &&
      roles.length < playerCount
    ) {
      roles.push('villager');
    }

    // Determine target hunting wolves respecting winConditions & solo wolf capability
    const maxWolves = getMaxBitingWolves(playerCount);
    const hasHeavy3P = roles.some((id) => isHeavyThirdParty(id));
    const mustHave2Wolves = requiresWolfPackPartner(roles);
    const canUse1Wolf = playerCount <= 7 && hasHeavy3P && !mustHave2Wolves;

    let targetWolves: number;
    if (playerCount <= 7) {
      targetWolves = canUse1Wolf ? (rng() < 0.8 ? 1 : 2) : Math.min(2, maxWolves);
    } else if (playerCount <= 9) {
      targetWolves = hasHeavy3P ? 2 : rng() < 0.75 ? 2 : Math.min(3, maxWolves);
    } else if (playerCount <= 11) {
      targetWolves = rng() < 0.55 ? 2 : Math.min(3, maxWolves);
    } else if (playerCount <= 14) {
      targetWolves = Math.min(3, maxWolves);
    } else {
      targetWolves = rng() < 0.6 ? Math.min(3, maxWolves) : Math.min(4, maxWolves);
    }
    if (mustHave2Wolves && targetWolves < 2) {
      targetWolves = Math.min(2, maxWolves);
    }

    let currentWolves = roles.filter((id) => isNightHuntingWolf(id)).length;
    while (currentWolves < targetWolves && roles.length < playerCount) {
      const wolfCandidates = availableWolves.filter((wId) => {
        if (
          targetWolves === 1 &&
          !SOLO_CAPABLE_HUNTING_WOLVES.includes(
            wId as (typeof SOLO_CAPABLE_HUNTING_WOLVES)[number]
          )
        ) {
          return false;
        }
        if (targetWolves === 1 && (getRoleRelation(wId).minPackWolves ?? 0) >= 2) {
          return false;
        }
        return canAppendRoleToDraft(
          roles,
          wId,
          playerCount,
          targetTheme,
          isSingleDevice,
          maxAllowedReactive,
          allowSeedDefenseTriplet
        );
      });
      const pickedWolf = pickWeighted(
        wolfCandidates,
        (wId) => (wId === 'werewolf' ? 3 : 1.5) + (seedSynergyBoost.get(wId) ?? 0) * 2,
        rng
      );
      if (!pickedWolf) break;
      roles.push(pickedWolf);
      currentWolves++;
    }

    // Ensure at least 1 hunting wolf
    if (roles.filter((id) => isNightHuntingWolf(id)).length === 0 && roles.length < playerCount) {
      roles.push('werewolf');
    }

    // If dream_wolf is the only hunting wolf, add an active Night-1 wolf if room
    if (
      roles.includes('dream_wolf') &&
      roles.filter((id) => isNightHuntingWolf(id) && id !== 'dream_wolf').length === 0 &&
      roles.length < playerCount
    ) {
      roles.push('werewolf');
    }

    // Fill remaining slots with synergy-weighted roles
    let safety = 0;
    while (roles.length < playerCount && safety < 40) {
      safety++;
      const currentBal = calculateBalanceScore(roles);
      const remaining = playerCount - roles.length;

      const eligibleFillers = availablePool.filter((cand) => {
        if (
          cand === 'mason' &&
          remaining >= 2 &&
          !roles.includes('mason') &&
          canAppendRoleToDraft(
            roles,
            'villager',
            playerCount,
            targetTheme,
            isSingleDevice,
            maxAllowedReactive,
            allowSeedDefenseTriplet
          )
        ) {
          return true;
        }
        if (
          (cand === 'apprentice_seer' || cand === 'sorcerer') &&
          !roles.includes('seer') &&
          remaining >= 2 &&
          canAppendRoleToDraft(
            roles,
            'seer',
            playerCount,
            targetTheme,
            isSingleDevice,
            maxAllowedReactive,
            allowSeedDefenseTriplet
          )
        ) {
          return true;
        }
        return canAppendRoleToDraft(
          roles,
          cand,
          playerCount,
          targetTheme,
          isSingleDevice,
          maxAllowedReactive,
          allowSeedDefenseTriplet
        );
      });

      if (eligibleFillers.length === 0) {
        roles.push('villager');
        continue;
      }

      const picked = pickWeighted(
        eligibleFillers,
        (cand) => {
          let w = 1;
          const syn = seedSynergyBoost.get(cand) ?? 0;
          if (syn > 0) w += syn * 2.5;

          const def = ROLES_BY_ID[cand];
          const weight = def?.balanceWeight ?? 0;
          // Pull towards balance
          if (currentBal < -1 && weight > 0) w += 3 + weight * 0.4;
          else if (currentBal > 1 && weight < 0) w += 3 + Math.abs(weight) * 0.4;
          else if (cand === 'villager' && remaining === 1 && Math.abs(currentBal) <= 1) w += 2;

          // Encourage counterplay / relational info to satisfy anti-linear constraints
          const tags = getRoleMechanismTags(cand);
          if (tags.includes('INFO_RELATIONAL') || tags.includes('DECEPTION')) {
            w += 1.5;
          }
          return w;
        },
        rng
      );

      if (!picked) {
        roles.push('villager');
        continue;
      }

      if (picked === 'mason' && !roles.includes('mason') && roles.length <= playerCount - 2) {
        roles.push('mason', 'mason');
      } else if (
        (picked === 'apprentice_seer' || picked === 'sorcerer') &&
        !roles.includes('seer') &&
        roles.length <= playerCount - 2
      ) {
        roles.push('seer', picked);
      } else {
        roles.push(picked);
      }
    }

    if (roles.length !== playerCount) continue;

    // Balance repair on non-locked slots
    repairDeckBalance(
      roles,
      lockedPrefix.length,
      playerCount,
      targetTheme,
      isSingleDevice,
      maxAllowedReactive,
      allowSeedDefenseTriplet
    );

    const check = isValidRecommendedDeck(
      roles,
      rawSeeds,
      playerCount,
      targetTheme,
      isSingleDevice,
      maxAllowedReactive,
      allowSeedDefenseTriplet
    );
    if (!check.valid) continue;

    const key = canonicalDeckKey(roles);
    if (candidateMap.has(key)) continue;

    const scored = buildScore(rawSeeds, roles, playerCount, targetTheme);
    candidateMap.set(key, {
      id: `rec_gen_${playerCount}_${candidateMap.size + 1}`,
      source: 'GENERATED',
      badgeVi: '',
      theme: targetTheme,
      playerCount,
      roles: [...roles],
      balanceScore: scored.balanceScore,
      infoScore: scored.infoScore,
      infoStatus: scored.infoStatus,
      branchingScore: scored.branchingScore,
      synergyScore: scored.synergyScore,
      totalScore: scored.totalScore,
      explanationVi: scored.explanationVi,
    });
  }

  // Deterministic fallback if stochastic loop yielded 0 candidates
  if (candidateMap.size === 0) {
    const fallbackDecks = findDeterministicFallbackDecks(
      lockedPrefix,
      rawSeeds,
      playerCount,
      targetTheme,
      isSingleDevice,
      maxAllowedReactive,
      allowSeedDefenseTriplet,
      availablePool
    );
    for (const deck of fallbackDecks) {
      const key = canonicalDeckKey(deck);
      if (!candidateMap.has(key)) {
        const scored = buildScore(rawSeeds, deck, playerCount, targetTheme);
        candidateMap.set(key, {
          id: `rec_fb_${playerCount}_${candidateMap.size + 1}`,
          source: 'GENERATED',
          badgeVi: '',
          theme: targetTheme,
          playerCount,
          roles: deck,
          balanceScore: scored.balanceScore,
          infoScore: scored.infoScore,
          infoStatus: scored.infoStatus,
          branchingScore: scored.branchingScore,
          synergyScore: scored.synergyScore,
          totalScore: scored.totalScore,
          explanationVi: scored.explanationVi,
        });
      }
    }
  }

  if (candidateMap.size === 0) {
    const suggested = allowInfeasibleProbe
      ? findSuggestedMinPlayers(rawSeeds, playerCount, deviceMode)
      : null;
    return {
      status: 'INFEASIBLE_FOR_PLAYER_COUNT',
      suggestedMinPlayers: suggested,
      messageVi: suggested
        ? `Không thể xếp bộ bài cân bằng cho tổ hợp này ở ${playerCount} người — nên thử từ ${suggested} người trở lên.`
        : `Không tìm được bộ bài cân bằng cho tổ hợp này ở bàn ${playerCount} người.`,
    };
  }

  // Step 3: Select top diverse decks (preset #1 preserved first if present)
  const allCandidates = Array.from(candidateMap.values());
  const presetTop = allCandidates.find((d) => d.source === 'PRESET');
  const generatedPool = allCandidates
    .filter((d) => d.source === 'GENERATED')
    .sort((a, b) => b.totalScore - a.totalScore);

  const selected: RecommendedDeck[] = [];
  if (presetTop) {
    selected.push(presetTop);
  }

  const pickWithMinDiff = (minDiff: number) => {
    for (const cand of generatedPool) {
      if (selected.length >= maxResults) break;
      if (selected.some((existing) => canonicalDeckKey(existing.roles) === canonicalDeckKey(cand.roles))) {
        continue;
      }
      if (selected.every((existing) => multisetDiffCount(existing.roles, cand.roles) >= minDiff)) {
        selected.push(cand);
      }
    }
  };

  pickWithMinDiff(freeSlots >= 4 ? 2 : 1);
  if (selected.length < Math.min(2, maxResults) && (playerCount <= 7 || freeSlots < 4)) {
    pickWithMinDiff(1);
  }

  const finalDecks = selected.map((deck, idx) => ({
    ...deck,
    badgeVi:
      deck.source === 'PRESET'
        ? 'Chuẩn cân bằng'
        : freeSlots === 0
          ? 'Đã khớp đủ ghế'
          : `Gợi ý #${idx + 1}`,
  }));

  return {
    status: 'OK',
    decks: finalDecks,
  };
}

function findDeterministicFallbackDecks(
  lockedPrefix: readonly string[],
  rawSeeds: readonly string[],
  playerCount: number,
  theme: PresetTheme,
  isSingleDevice: boolean,
  maxAllowedReactive: number,
  allowSeedDefenseTriplet: boolean,
  availablePool: readonly string[]
): string[][] {
  const results: string[][] = [];
  const prioritizedPool = [
    'seer',
    'fox',
    'bear_tamer',
    'witch',
    'vigilante',
    'priest',
    'aura_seer',
    'pi',
    'medium',
    'bodyguard',
    'hunter',
    'villager',
    'werewolf',
    'lycan',
    'dire_wolf',
    'shadow_wolf',
    ...availablePool,
  ].filter((id, idx, arr) => arr.indexOf(id) === idx);

  const wolfSequences: readonly (readonly string[])[] = [
    ['werewolf', 'werewolf', 'werewolf', 'werewolf'],
    ['dire_wolf', 'dream_wolf', 'werewolf', 'werewolf'],
    ['dire_wolf', 'werewolf', 'werewolf', 'werewolf'],
  ];
  const wolfOptions = [1, 2, 3].filter((w) => w <= getMaxBitingWolves(playerCount));
  for (const wolfSeq of wolfSequences) {
    for (const wolfTarget of wolfOptions) {
      const draft = [...lockedPrefix];
      while (draft.filter((r) => r === 'villager').length < getMinVillagers(playerCount) && draft.length < playerCount) {
        draft.push('villager');
      }
      let wolfSeqIdx = 0;
      while (draft.filter((r) => isNightHuntingWolf(r)).length < wolfTarget && draft.length < playerCount) {
        const nextWolf = wolfSeq[wolfSeqIdx % wolfSeq.length];
        wolfSeqIdx++;
        if (
          nextWolf !== 'werewolf' &&
          !canAppendRoleToDraft(
            draft,
            nextWolf,
            playerCount,
            theme,
            isSingleDevice,
            maxAllowedReactive,
            allowSeedDefenseTriplet
          )
        ) {
          draft.push('werewolf');
        } else {
          draft.push(nextWolf);
        }
      }
      while (draft.length < playerCount) {
        const bal = calculateBalanceScore(draft);
        const cand = prioritizedPool.find((id) => {
          if (
            !canAppendRoleToDraft(
              draft,
              id,
              playerCount,
              theme,
              isSingleDevice,
              maxAllowedReactive,
              allowSeedDefenseTriplet
            )
          ) {
            return false;
          }
          const w = ROLES_BY_ID[id]?.balanceWeight ?? 0;
          if (bal < -2) return w > 0;
          if (bal > 2) return w < 0;
          return true;
        });
        draft.push(cand ?? 'villager');
      }

      repairDeckBalance(
        draft,
        lockedPrefix.length,
        playerCount,
        theme,
        isSingleDevice,
        maxAllowedReactive,
        allowSeedDefenseTriplet
      );

      if (
        isValidRecommendedDeck(
          draft,
          rawSeeds,
          playerCount,
          theme,
          isSingleDevice,
          maxAllowedReactive,
          allowSeedDefenseTriplet
        ).valid
      ) {
        results.push(draft);
        if (results.length >= 2) return results;
      }
    }
  }

  return results;
}

function findSuggestedMinPlayers(
  seedRoles: readonly string[],
  fromPlayerCount: number,
  deviceMode: RecommenderDeviceMode
): number | null {
  for (let n = fromPlayerCount + 1; n <= 16; n++) {
    const probe = runRecommendInternal(
      {
        seedRoles,
        playerCount: n,
        deviceMode,
        maxResults: 1,
        variationSeed: 1,
      },
      false
    );
    if (probe.status === 'OK') {
      return n;
    }
  }
  return null;
}

/**
 * Pure TypeScript Constraint-Based Deck Recommender (< 5ms per call).
 */
export function recommendDecks(options: RecommendDecksOptions): RecommendDecksResult {
  return runRecommendInternal(options, true);
}
