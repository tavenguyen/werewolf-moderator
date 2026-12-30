import { ROLES_BY_ID } from './roles';
import type { PlayerId } from './types';

export type RandomIntFn = (maxExclusive: number) => number;

export interface AntiRepeatOptions {
  candidateCount?: number;
  pureRandomChancePct?: number;
  randomIntFn?: RandomIntFn;
  preventThreePeat?: boolean;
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

const THREE_PEAT_PENALTY = 1000;

function countConsecutiveSameRole(
  history: readonly string[] | undefined,
  role: string
): number {
  if (!history || history.length === 0) return 0;
  let streak = 0;
  for (let i = 0; i < history.length; i++) {
    if (history[i] === role) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

function wouldCauseThreePeat(
  history: readonly string[] | undefined,
  role: string
): boolean {
  return countConsecutiveSameRole(history, role) >= 2;
}

function scoreCandidatePermutation(
  playerIds: readonly PlayerId[],
  candidateRoles: readonly string[],
  roleCounts: ReadonlyMap<string, number>,
  roleHistoryByPlayerId: ReadonlyMap<PlayerId, readonly string[]>,
  preventThreePeat: boolean
): number {
  let penalty = 0;

  for (let i = 0; i < playerIds.length; i++) {
    const pid = playerIds[i]!;
    const role = candidateRoles[i]!;
    const history = roleHistoryByPlayerId.get(pid);
    if (!history || history.length === 0) continue;

    const streak = countConsecutiveSameRole(history, role);
    const isMultiCopy = (roleCounts.get(role) ?? 1) > 1;
    if (preventThreePeat && streak >= 2) {
      penalty += THREE_PEAT_PENALTY;
    } else if (history[0] === role) {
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
 * Sửa cục bộ (greedy 2-opt swap) để triệt tiêu mọi chuỗi lặp 3 ván liên tiếp
 * trên tất cả các vai (kể cả vai nhiều lá như Dân làng / Ma sói) khi bộ bài còn lựa chọn khác.
 */
function repairThreePeats(
  playerIds: readonly PlayerId[],
  roles: string[],
  roleHistoryByPlayerId: ReadonlyMap<PlayerId, readonly string[]>,
  randomIntFn: RandomIntFn
): string[] {
  const result = [...roles];
  const indices = Array.from({ length: playerIds.length }, (_, idx) => idx);

  for (const i of indices) {
    const pidI = playerIds[i]!;
    const roleI = result[i]!;
    const histI = roleHistoryByPlayerId.get(pidI);
    if (!wouldCauseThreePeat(histI, roleI)) continue;

    const otherIndices = fisherYatesShuffle(
      indices.filter((j) => j !== i),
      randomIntFn
    );

    let bestSwapIdx = -1;
    let bestSwapScore = Number.POSITIVE_INFINITY;

    for (const j of otherIndices) {
      const roleJ = result[j]!;
      if (roleJ === roleI) continue;
      if (wouldCauseThreePeat(histI, roleJ)) continue;

      const pidJ = playerIds[j]!;
      const histJ = roleHistoryByPlayerId.get(pidJ);
      if (wouldCauseThreePeat(histJ, roleI)) continue;

      // Ưu tiên đổi với người cũng không bị lặp ván gần nhất
      const swapScore =
        (histI?.[0] === roleJ ? 2 : 0) + (histJ?.[0] === roleI ? 2 : 0);
      if (swapScore < bestSwapScore) {
        bestSwapScore = swapScore;
        bestSwapIdx = j;
        if (swapScore === 0) break;
      }
    }

    if (bestSwapIdx !== -1) {
      const tmp = result[i]!;
      result[i] = result[bestSwapIdx]!;
      result[bestSwapIdx] = tmp;
    }
  }

  return result;
}

/**
 * Tạo hàm sinh số nguyên CSPRNG theo lô (batch buffer) để tránh gọi
 * `crypto.getRandomValues` hàng nghìn lần trong mỗi lần chia vai anti-repeat.
 */
function createBatchedSecureRandomInt(batchSize = 1024): RandomIntFn {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    return (maxExclusive: number) => {
      if (!Number.isInteger(maxExclusive) || maxExclusive <= 1) return 0;
      return Math.floor(Math.random() * maxExclusive);
    };
  }

  const size = Math.max(16, batchSize);
  const pool = new Uint32Array(size);
  let cursor = size;

  const nextUint32 = (): number => {
    if (cursor >= pool.length) {
      cryptoObj.getRandomValues(pool);
      cursor = 0;
    }
    return pool[cursor++]!;
  };

  return (maxExclusive: number): number => {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 1) {
      return 0;
    }
    const maxUint32Range = 0x1_0000_0000;
    const limit = Math.floor(maxUint32Range / maxExclusive) * maxExclusive;
    while (true) {
      const val = nextUint32();
      if (val < limit) {
        return val % maxExclusive;
      }
    }
  };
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

  const randomIntFn = options.randomIntFn ?? createBatchedSecureRandomInt();
  const preventThreePeat = options.preventThreePeat ?? true;
  const defaultCandidateCount = Math.min(200, Math.max(48, playerIds.length * 10));
  const candidateCount = Math.max(1, options.candidateCount ?? defaultCandidateCount);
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
      roleHistoryByPlayerId,
      preventThreePeat
    );
    candidates.push({ roles: shuffled, penalty });
    if (penalty < minPenalty) {
      minPenalty = penalty;
    }
  }

  let chosen: string[];
  if (pureRandomChancePct > 0 && randomIntFn(100) < pureRandomChancePct) {
    chosen = candidates[randomIntFn(candidates.length)]!.roles;
  } else {
    const bestCandidates = candidates.filter((c) => c.penalty === minPenalty);
    chosen = bestCandidates[randomIntFn(bestCandidates.length)]!.roles;
  }

  return preventThreePeat
    ? repairThreePeats(playerIds, chosen, roleHistoryByPlayerId, randomIntFn)
    : chosen;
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
