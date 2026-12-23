import { ROLES_BY_ID } from './roles';
import type { PlayerId } from './types';

export type RandomIntFn = (maxExclusive: number) => number;

export interface AntiRepeatOptions {
  candidateCount?: number;
  pureRandomChancePct?: number;
  randomIntFn?: RandomIntFn;
}

/**
 * Sinh số nguyên ngẫu nhiên trong [0, maxExclusive) bằng CSPRNG (rejection sampling)
 * để loại bỏ hoàn toàn modulo bias. Chạy đồng nhất trên cả Browser và Node/Bun.
 */
export function secureRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 1) {
    return 0;
  }

  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const maxUint32Range = 0x1_0000_0000;
    const limit = Math.floor(maxUint32Range / maxExclusive) * maxExclusive;
    const buf = new Uint32Array(1);
    while (true) {
      cryptoObj.getRandomValues(buf);
      const val = buf[0]!;
      if (val < limit) {
        return val % maxExclusive;
      }
    }
  }

  return Math.floor(Math.random() * maxExclusive);
}

/**
 * Xáo trộn mảng theo thuật toán Fisher-Yates chuẩn (bất biến, không mutate mảng gốc).
 */
export function fisherYatesShuffle<T>(
  items: readonly T[],
  randomIntFn: RandomIntFn = secureRandomInt
): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomIntFn(i + 1);
    const temp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = temp;
  }
  return arr;
}

function scoreCandidatePermutation(
  playerIds: readonly PlayerId[],
  candidateRoles: readonly string[],
  roleCounts: ReadonlyMap<string, number>,
  roleHistoryByPlayerId: ReadonlyMap<PlayerId, readonly string[]>
): number {
  let penalty = 0;

  for (let i = 0; i < playerIds.length; i++) {
    const pid = playerIds[i]!;
    const role = candidateRoles[i]!;
    const history = roleHistoryByPlayerId.get(pid);
    if (!history || history.length === 0) continue;

    const isMultiCopy = (roleCounts.get(role) ?? 1) > 1;
    if (history[0] === role) {
      penalty += isMultiCopy ? 6 : 10;
    } else if (history[1] === role) {
      penalty += isMultiCopy ? 2 : 3;
    } else if (history[2] === role) {
      penalty += 1;
    }

    const prevFaction = ROLES_BY_ID[history[0]!]?.faction;
    const currFaction = ROLES_BY_ID[role]?.faction;
    if (prevFaction && currFaction && prevFaction === currFaction) {
      penalty += 1;
    }
  }

  return penalty;
}

/**
 * Chia vai ngẫu nhiên bằng CSPRNG Fisher-Yates kết hợp Soft Anti-Repeat:
 * - Sinh K hoán vị độc lập, chấm điểm phạt nếu trùng vai/phe 1–3 ván gần nhất.
 * - Với xác suất (100 - pureRandomChancePct)% (mặc định 90%) chọn trong nhóm ít lặp nhất.
 * - Với xác suất pureRandomChancePct% (mặc định 10%) chọn ngẫu nhiên thuần để chống suy luận loại trừ.
 */
export function assignRolesWithAntiRepeat(
  playerIds: readonly PlayerId[],
  roleIds: readonly string[],
  roleHistoryByPlayerId?: ReadonlyMap<PlayerId, readonly string[]>,
  options: AntiRepeatOptions = {}
): string[] {
  if (playerIds.length !== roleIds.length) {
    throw new Error('Số lượng người chơi không khớp với số lượng vai trò được chia');
  }
  if (roleIds.length <= 1) {
    return [...roleIds];
  }

  const randomIntFn = options.randomIntFn ?? secureRandomInt;
  const candidateCount = Math.max(1, options.candidateCount ?? 12);
  const pureRandomChancePct = Math.max(0, Math.min(100, options.pureRandomChancePct ?? 10));

  if (!roleHistoryByPlayerId || roleHistoryByPlayerId.size === 0) {
    return fisherYatesShuffle(roleIds, randomIntFn);
  }

  const roleCounts = new Map<string, number>();
  for (const r of roleIds) {
    roleCounts.set(r, (roleCounts.get(r) ?? 0) + 1);
  }

  const candidates: Array<{ roles: string[]; penalty: number }> = [];
  let minPenalty = Number.POSITIVE_INFINITY;

  for (let k = 0; k < candidateCount; k++) {
    const shuffled = fisherYatesShuffle(roleIds, randomIntFn);
    const penalty = scoreCandidatePermutation(
      playerIds,
      shuffled,
      roleCounts,
      roleHistoryByPlayerId
    );
    candidates.push({ roles: shuffled, penalty });
    if (penalty < minPenalty) {
      minPenalty = penalty;
    }
  }

  if (pureRandomChancePct > 0 && randomIntFn(100) < pureRandomChancePct) {
    return candidates[randomIntFn(candidates.length)]!.roles;
  }

  const bestCandidates = candidates.filter((c) => c.penalty === minPenalty);
  return bestCandidates[randomIntFn(bestCandidates.length)]!.roles;
}

/**
 * Lưu lịch sử vai vừa chia cho từng người chơi (giữ tối đa `historyLimit` ván gần nhất).
 */
export function recordAssignedRoles(
  roleHistoryByPlayerId: Map<PlayerId, string[]>,
  playerIds: readonly PlayerId[],
  assignedRoles: readonly string[],
  historyLimit = 3
): void {
  const limit = Math.max(1, historyLimit);
  for (let i = 0; i < playerIds.length; i++) {
    const pid = playerIds[i]!;
    const role = assignedRoles[i];
    if (!role) continue;
    const prev = roleHistoryByPlayerId.get(pid) ?? [];
    roleHistoryByPlayerId.set(pid, [role, ...prev].slice(0, limit));
  }
}
