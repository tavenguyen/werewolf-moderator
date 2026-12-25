import { MADMAN_FAKE_ROLE_POOL } from '../../engine/gameEngine';
import { getNightHuntingWolfRoleIds, ROLES_BY_ID, type Faction, type RolePack } from '../../engine/roles';
import { getSmartPreset, ROLE_PRESETS, type PresetTheme } from '../../engine/presets';
import {
  classifyInfoScore,
  getInfoScoreBand,
  type InfoScoreBand,
  type InfoScoreStatus,
} from '../../engine/balanceModel';
import type { PublicPlayerView } from '../../server/types';

export type { PresetTheme };

export type RoleSelectionMap = Record<string, number>;

export const DEFAULT_INITIAL_ROLES: RoleSelectionMap = {
  werewolf: 2,
  seer: 1,
  bodyguard: 1,
  villager: 2,
};

export type BalanceStatus = 'BALANCED' | 'LEAN_VILLAGE' | 'LEAN_WOLF';
export type InfoStatus = InfoScoreStatus;

export const NIGHT_HUNTING_WOLF_IDS: readonly string[] = getNightHuntingWolfRoleIds();

export const MUTUALLY_EXCLUSIVE_ROLES: [string, string][] = [
  ['lone_wolf', 'white_wolf'],
  ['cult_leader', 'pied_piper'],
];

export interface DeckMetrics {
  totalCards: number;
  wolvesCount: number;
  nightHuntingWolvesCount: number;
  villagersCount: number;
  thirdPartyCount: number;
  balanceScore: number;
  balanceStatus: BalanceStatus;
  balanceLabel: string;
  infoScore: number;
  infoStatus: InfoStatus;
  infoLabel: string;
  infoBand: InfoScoreBand;
  hasAtLeastOneWolf: boolean;
  hasNightHuntingWolf: boolean;
  isValidCardCount: boolean; // 6 <= totalCards <= 16
  realPlayersCount: number;
  playerCardDiff: number; // realPlayersCount - totalCards
  isReadyToStart: boolean;
  statusMessage: string;
  statusType: 'success' | 'warning' | 'error';
}

export function computeDeckMetrics(
  selectedRoles: RoleSelectionMap,
  players: PublicPlayerView[],
  _isHostPlayer: boolean
): DeckMetrics {
  let totalCards = 0;
  let wolvesCount = 0;
  let nightHuntingWolvesCount = 0;
  let villagersCount = 0;
  let thirdPartyCount = 0;
  let balanceScore = 0;
  let infoScore = 0;

  for (const [roleId, count] of Object.entries(selectedRoles)) {
    if (!count || count <= 0) continue;
    const roleDef = ROLES_BY_ID[roleId];
    if (!roleDef) continue;

    totalCards += count;
    balanceScore += roleDef.balanceWeight * count;
    infoScore += roleDef.infoScore * count;

    if (roleDef.faction === 'WEREWOLF') {
      wolvesCount += count;
      if (NIGHT_HUNTING_WOLF_IDS.includes(roleId)) {
        nightHuntingWolvesCount += count;
      }
    } else if (roleDef.faction === 'VILLAGER') {
      villagersCount += count;
    } else {
      thirdPartyCount += count;
      if (NIGHT_HUNTING_WOLF_IDS.includes(roleId)) {
        nightHuntingWolvesCount += count;
      }
    }
  }

  let balanceStatus: BalanceStatus = 'BALANCED';
  let balanceLabel = 'Cân bằng';
  if (balanceScore > 2) {
    balanceStatus = 'LEAN_VILLAGE';
    balanceLabel = `Nghiêng phe Dân (+${balanceScore})`;
  } else if (balanceScore < -2) {
    balanceStatus = 'LEAN_WOLF';
    balanceLabel = `Nghiêng phe Sói (${balanceScore})`;
  } else {
    balanceStatus = 'BALANCED';
    balanceLabel = balanceScore === 0 ? 'Cân bằng tuyệt đối (0)' : `Cân bằng (${balanceScore > 0 ? `+${balanceScore}` : balanceScore})`;
  }

  const realPlayersCount = players.length;
  const targetPlayerCount = Math.max(6, Math.min(16, Math.max(totalCards, realPlayersCount)));
  const infoBand = getInfoScoreBand(targetPlayerCount);
  const infoStatus = classifyInfoScore(infoScore, targetPlayerCount);
  const formattedInfoScore = infoScore > 0 ? `+${infoScore}` : `${infoScore}`;
  let infoLabel = '';
  if (infoStatus === 'LOW_INFO') {
    infoLabel = `Đấu tâm lý mù (${formattedInfoScore})`;
  } else if (infoStatus === 'HIGH_INFO') {
    infoLabel = `Giàu manh mối (${formattedInfoScore})`;
  } else {
    infoLabel = `Cân bằng (${formattedInfoScore})`;
  }

  const hasNightHuntingWolf = nightHuntingWolvesCount >= 1;
  const isValidCardCount = totalCards >= 6 && totalCards <= 16;
  const playerCardDiff = realPlayersCount - totalCards;

  let isReadyToStart = false;
  let statusMessage = '';
  let statusType: 'success' | 'warning' | 'error' = 'warning';

  // Kiểm tra vai xung khắc (Mutually exclusive roles)
  const conflictingPair = MUTUALLY_EXCLUSIVE_ROLES.find(
    ([r1, r2]) => (selectedRoles[r1] ?? 0) > 0 && (selectedRoles[r2] ?? 0) > 0
  );
  const madmanCount = selectedRoles.madman ?? 0;
  const distinctEligibleMadmanRoles = MADMAN_FAKE_ROLE_POOL.filter(
    (roleId) => (selectedRoles[roleId] ?? 0) > 0
  ).length;
  const hasMadmanTooMany = madmanCount > 2;
  const hasMadmanTwoOnSmallTable = madmanCount >= 2 && totalCards < 10;
  const hasMadmanOnSmallTable = madmanCount >= 1 && totalCards < 8;
  const hasMadmanWithoutFakeRole = madmanCount > 0 && distinctEligibleMadmanRoles === 0;
  const hasMadmanNotEnoughDistinctFakeRoles =
    madmanCount >= 2 && distinctEligibleMadmanRoles < madmanCount;
  const hasSmallTableTripleThreat =
    totalCards < 10 &&
    (selectedRoles.arsonist ?? 0) > 0 &&
    (selectedRoles.plaguebearer ?? 0) > 0;
  const hasSmallTableDualPotion =
    totalCards < 9 &&
    (selectedRoles.witch ?? 0) > 0 &&
    (selectedRoles.alchemist ?? 0) > 0;

  if (!isValidCardCount) {
    statusType = 'error';
    if (totalCards < 6) {
      statusMessage = `Cần chọn tối thiểu 6 lá bài (hiện có ${totalCards} lá).`;
    } else {
      statusMessage = `Tổng số lá bài không được vượt quá 16 lá (hiện có ${totalCards} lá).`;
    }
  } else if (conflictingPair) {
    statusType = 'error';
    const isCultPiper =
      (conflictingPair[0] === 'cult_leader' && conflictingPair[1] === 'pied_piper') ||
      (conflictingPair[0] === 'pied_piper' && conflictingPair[1] === 'cult_leader');
    if (isCultPiper) {
      statusMessage =
        'Trưởng giáo phái và Người thổi sáo có cùng nhịp thắng tích lũy, không thể chọn chung một bàn.';
    } else {
      const r1Name = ROLES_BY_ID[conflictingPair[0]]?.nameVi ?? conflictingPair[0];
      const r2Name = ROLES_BY_ID[conflictingPair[1]]?.nameVi ?? conflictingPair[1];
      statusMessage = `Không thể chọn đồng thời ${r1Name} và ${r2Name} trong cùng một bộ bài.`;
    }
  } else if (!hasNightHuntingWolf) {
    statusType = 'error';
    statusMessage = 'Bắt buộc phải có ít nhất 1 Sói săn đêm (Ma sói, Sói con hoặc Sói chiêm bao).';
  } else if (hasMadmanTooMany) {
    statusType = 'error';
    statusMessage = 'Tối đa chỉ được chọn 2 Thằng điên trong cùng một ván.';
  } else if (hasMadmanTwoOnSmallTable) {
    statusType = 'error';
    statusMessage = 'Chỉ cho phép 2 Thằng điên ở bàn từ 10 người trở lên để đảm bảo cân bằng.';
  } else if (hasMadmanWithoutFakeRole) {
    statusType = 'error';
    statusMessage =
      'Bộ bài có Thằng điên nhưng chưa có vai Dân có thao tác đêm (VD: Tiên tri, Phù thủy, Bảo vệ...) để giả dạng.';
  } else if (hasMadmanNotEnoughDistinctFakeRoles) {
    statusType = 'error';
    statusMessage =
      'Để chọn 2 Thằng điên, bộ bài cần ít nhất 2 vai Dân có thao tác đêm khác nhau để tránh 3 người cùng thức một lượt.';
  } else if (realPlayersCount < 6) {
    statusType = 'warning';
    statusMessage = `Cần tối thiểu 6 người chơi để bắt đầu (hiện có ${realPlayersCount} người).`;
  } else if (playerCardDiff < 0) {
    statusType = 'warning';
    const missing = Math.abs(playerCardDiff);
    statusMessage = `Đang chọn ${totalCards} lá bài nhưng mới có ${realPlayersCount} người chơi (Cần thêm ${missing} người hoặc bớt bài).`;
  } else if (playerCardDiff > 0) {
    statusType = 'warning';
    statusMessage = `Đang có ${realPlayersCount} người chơi nhưng mới chọn ${totalCards} lá bài (Cần chọn thêm ${playerCardDiff} lá bài).`;
  } else if (hasSmallTableTripleThreat) {
    isReadyToStart = true;
    statusType = 'warning';
    statusMessage =
      '⚠ Bàn dưới 10 người ghép chung Kẻ phóng hỏa và Kẻ gieo dịch có thể quá hỗn loạn (vẫn có thể bắt đầu).';
  } else if (hasSmallTableDualPotion) {
    isReadyToStart = true;
    statusType = 'warning';
    statusMessage =
      '⚠ Bàn dưới 9 người chọn chung Phù thủy và Luyện đan sư có thể hơi nghiêng về phe Dân — khuyên thêm Sói đặc biệt hoặc sát thủ phe thứ ba (vẫn có thể bắt đầu).';
  } else if (hasMadmanOnSmallTable) {
    isReadyToStart = true;
    statusType = 'warning';
    statusMessage =
      'Bàn dưới 8 người có Thằng điên rất căng cho phe Dân — khuyên chơi từ 8+ người hoặc thêm 1 vai kiểm chứng.';
  } else {
    isReadyToStart = true;
    statusType = 'success';
    statusMessage = `✓ Khớp số lượng (${realPlayersCount} người chơi — ${totalCards} lá bài). Bàn chơi đã sẵn sàng khai màn!`;
  }

  return {
    totalCards,
    wolvesCount,
    nightHuntingWolvesCount,
    villagersCount,
    thirdPartyCount,
    balanceScore,
    balanceStatus,
    balanceLabel,
    infoScore,
    infoStatus,
    infoLabel,
    infoBand,
    hasAtLeastOneWolf: wolvesCount >= 1,
    hasNightHuntingWolf,
    isValidCardCount,
    realPlayersCount,
    playerCardDiff,
    isReadyToStart,
    statusMessage,
    statusType,
  };
}

export function convertSelectionToRoleIds(selectedRoles: RoleSelectionMap): string[] {
  const roleIds: string[] = [];
  for (const [roleId, count] of Object.entries(selectedRoles)) {
    for (let i = 0; i < count; i++) {
      roleIds.push(roleId);
    }
  }
  return roleIds;
}

export function getPackLabel(pack: RolePack): string {
  switch (pack) {
    case 'BASIC':
      return 'Cơ bản';
    case 'DEDUCTION':
      return 'Suy luận';
    case 'CHAOS':
      return 'Mở rộng';
    default:
      return pack;
  }
}

export function getFactionLabel(faction: Faction): string {
  switch (faction) {
    case 'WEREWOLF':
      return 'Phe Ma Sói';
    case 'VILLAGER':
      return 'Phe Dân Làng';
    case 'THIRD_PARTY':
      return 'Phe Thứ Ba';
    default:
      return faction;
  }
}

export function formatDeckSummaryText(metrics: DeckMetrics): string {
  const parts = [
    `${metrics.totalCards} lá`,
    `${metrics.wolvesCount} Sói`,
    `${metrics.villagersCount} Dân`,
  ];
  if (metrics.thirdPartyCount > 0) {
    parts.push(`${metrics.thirdPartyCount} Phe 3`);
  }
  let balText = '';
  if (metrics.balanceScore === 0) {
    balText = 'Cân bằng (0)';
  } else if (metrics.balanceStatus === 'BALANCED') {
    balText = `Cân bằng (${metrics.balanceScore > 0 ? `+${metrics.balanceScore}` : metrics.balanceScore})`;
  } else if (metrics.balanceStatus === 'LEAN_VILLAGE') {
    balText = `Nghiêng Dân (+${metrics.balanceScore})`;
  } else {
    balText = `Nghiêng Sói (${metrics.balanceScore})`;
  }
  parts.push(balText);
  return parts.join(' · ');
}

export function removeVietnameseTones(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function getPresetRoleSelection(
  playerCount: number,
  theme?: PresetTheme,
  isSingleDevice?: boolean
): RoleSelectionMap {
  const count = Math.max(6, Math.min(16, playerCount));

  // Lọc các preset theo số lượng người chơi
  let candidates = ROLE_PRESETS.filter((p) => p.playerCount === count);

  // Nếu ở chế độ 1 máy, loại trừ các preset yêu cầu nhiều máy
  if (isSingleDevice) {
    candidates = candidates.filter((p) => !p.isMultiDeviceOnly);
  }

  // Ưu tiên chọn theme được chỉ định
  let preset = theme ? candidates.find((p) => p.theme === theme) : undefined;

  // Nếu không chỉ định hoặc không tìm thấy, mặc định chọn CLASSIC
  if (!preset) {
    preset = candidates.find((p) => p.theme === 'CLASSIC');
  }

  // Nếu vẫn không có, lấy ứng viên đầu tiên còn lại
  if (!preset && candidates.length > 0) {
    preset = candidates[0];
  }

  const roles = preset?.roles ?? getSmartPreset(count)?.roles;
  if (!roles) return { ...DEFAULT_INITIAL_ROLES };

  const map: RoleSelectionMap = {};
  for (const rId of roles) {
    map[rId] = (map[rId] ?? 0) + 1;
  }
  return map;
}
