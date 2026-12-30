import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_INITIAL_ROLES,
  computeDeckMetrics,
  convertSelectionToRoleIds,
  formatDeckSummaryText,
  getPresetRoleSelection,
  removeVietnameseTones,
  type RoleSelectionMap,
} from '../lobbyValidation';
import { CORE_ROLE_IDS, ROLES, ROLES_BY_ID } from '../../../engine/roles';
import type { PublicPlayerView } from '../../../server/types';

function createMockPlayers(count: number): PublicPlayerView[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `p_${i + 1}`,
    name: `Player ${i + 1}`,
    seatIndex: i + 1,
    isAlive: true,
    isConnected: true,
    voteWeight: 1,
    isMayor: false,
  }));
}

describe('lobbyValidation - Deck & Balance Computation', () => {
  it('tính toán chính xác cấu hình khởi tạo mặc định 6 lá với balanceScore = 0', () => {
    const players = createMockPlayers(6);
    const metrics = computeDeckMetrics(DEFAULT_INITIAL_ROLES, players, true);

    expect(metrics.totalCards).toBe(6);
    expect(metrics.wolvesCount).toBe(2);
    expect(metrics.villagersCount).toBe(4); // 2 villagers + 1 seer + 1 bodyguard
    expect(metrics.thirdPartyCount).toBe(0);
    expect(metrics.balanceScore).toBe(0); // 2*(-6) + 7 + 3 + 2*(1) = 0
    expect(metrics.balanceStatus).toBe('BALANCED');
    expect(metrics.infoScore).toBe(3); // seer (+3) + 0
    expect(metrics.infoStatus).toBe('BALANCED_INFO');
    expect(metrics.infoLabel).toBe('Cân bằng (+3)');
    expect(metrics.infoBand.min).toBe(0);
    expect(metrics.infoBand.max).toBe(3);
    expect(metrics.hasAtLeastOneWolf).toBe(true);
    expect(metrics.isValidCardCount).toBe(true);
    expect(metrics.isReadyToStart).toBe(true);
    expect(metrics.statusType).toBe('success');
  });

  it('xác định chính xác các ngưỡng cân bằng [-2, +2], > +2, < -2', () => {
    const players = createMockPlayers(8);

    // Nghiêng Dân > +2: 1 Sói (-6) + 1 Tiên tri (+7) + 1 Bảo vệ (+3) + 5 Dân (+5) = +9
    const villageHeavy: RoleSelectionMap = {
      werewolf: 1,
      seer: 1,
      bodyguard: 1,
      villager: 5,
    };
    const m1 = computeDeckMetrics(villageHeavy, players, true);
    expect(m1.balanceScore).toBe(9);
    expect(m1.balanceStatus).toBe('LEAN_VILLAGE');

    // Kiểm tra 3 ngưỡng infoScore & toàn bộ các vai trò đều có infoScore hợp lệ
    expect(ROLES.length).toBeGreaterThanOrEqual(48);
    for (const role of ROLES) {
      expect(Number.isInteger(role.infoScore)).toBe(true);
      expect(role.infoScore).toBeGreaterThanOrEqual(-2);
      expect(role.infoScore).toBeLessThanOrEqual(4);
    }

    const lowInfoDeck: RoleSelectionMap = {
      wolf_accursed: 1, // -2
      cursed: 1, // -1
      werewolf: 1, // 0
      villager: 3, // 0
    };
    const mLow = computeDeckMetrics(lowInfoDeck, createMockPlayers(6), true);
    expect(mLow.infoScore).toBe(-3);
    expect(mLow.infoStatus).toBe('LOW_INFO');
    expect(mLow.infoLabel).toBe('Đấu tâm lý mù (-3)');

    const highInfoDeck: RoleSelectionMap = {
      werewolf: 2, // 0
      seer: 1, // +3
      fox: 1, // +2
      villager: 2, // 0
    };
    const mHigh = computeDeckMetrics(highInfoDeck, createMockPlayers(6), true);
    expect(mHigh.infoScore).toBe(5);
    expect(mHigh.infoStatus).toBe('HIGH_INFO');
    expect(mHigh.infoLabel).toBe('Giàu manh mối (+5)');

    // Nghiêng Sói < -2: 3 Sói (-18) + 1 Sói con (-8) + 1 Tiên tri (+7) + 3 Dân (+3) = -16
    const wolfHeavy: RoleSelectionMap = {
      werewolf: 3,
      wolf_cub: 1,
      seer: 1,
      villager: 3,
    };
    const m2 = computeDeckMetrics(wolfHeavy, players, true);
    expect(m2.balanceScore).toBe(-16);
    expect(m2.balanceStatus).toBe('LEAN_WOLF');

    // Cân bằng tại biên +2 và -2
    // balance = +2: 2 Sói (-12) + 1 Tiên tri (+7) + 1 Phù thủy (+5) + 2 Dân (+2) = +2
    const balancedPlus2: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      witch: 1,
      villager: 2,
    };
    const m3 = computeDeckMetrics(balancedPlus2, createMockPlayers(6), true);
    expect(m3.balanceScore).toBe(2);
    expect(m3.balanceStatus).toBe('BALANCED');

    // balance = -2: 2 Sói (-12) + 1 Tiên tri (+7) + 3 Dân (+3) = -2
    const balancedMinus2: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      villager: 3,
    };
    const m4 = computeDeckMetrics(balancedMinus2, createMockPlayers(6), true);
    expect(m4.balanceScore).toBe(-2);
    expect(m4.balanceStatus).toBe('BALANCED');
  });

  it('tính dynamic infoBand chính xác cho các mốc N = 6, 10, 14, 16', () => {
    // Deck với infoScore = +1 (witch +1, còn lại 0)
    const makeInfoPlus1Deck = (n: number): RoleSelectionMap => ({
      werewolf: 2,
      witch: 1,
      villager: n - 3,
    });
    // Deck với infoScore = +4 (seer +3, witch +1)
    const makeInfoPlus4Deck = (n: number): RoleSelectionMap => ({
      werewolf: 2,
      seer: 1,
      witch: 1,
      villager: n - 4,
    });

    const m6_1 = computeDeckMetrics(makeInfoPlus1Deck(6), createMockPlayers(6), true);
    expect(m6_1.infoBand.min).toBe(0);
    expect(m6_1.infoBand.max).toBe(3);
    expect(m6_1.infoStatus).toBe('BALANCED_INFO');

    const m6_4 = computeDeckMetrics(makeInfoPlus4Deck(6), createMockPlayers(6), true);
    expect(m6_4.infoStatus).toBe('HIGH_INFO');

    const m10_1 = computeDeckMetrics(makeInfoPlus1Deck(10), createMockPlayers(10), true);
    expect(m10_1.infoBand.min).toBe(1);
    expect(m10_1.infoBand.max).toBe(4);
    expect(m10_1.infoStatus).toBe('BALANCED_INFO');

    const m10_4 = computeDeckMetrics(makeInfoPlus4Deck(10), createMockPlayers(10), true);
    expect(m10_4.infoStatus).toBe('BALANCED_INFO');

    const m14_1 = computeDeckMetrics(makeInfoPlus1Deck(14), createMockPlayers(14), true);
    expect(m14_1.infoBand.min).toBe(2);
    expect(m14_1.infoBand.max).toBe(5);
    expect(m14_1.infoStatus).toBe('LOW_INFO');

    const m14_4 = computeDeckMetrics(makeInfoPlus4Deck(14), createMockPlayers(14), true);
    expect(m14_4.infoStatus).toBe('BALANCED_INFO');

    const m16_1 = computeDeckMetrics(makeInfoPlus1Deck(16), createMockPlayers(16), true);
    expect(m16_1.infoBand.min).toBe(3);
    expect(m16_1.infoBand.max).toBe(6);
    expect(m16_1.infoStatus).toBe('LOW_INFO');

    const m16_4 = computeDeckMetrics(makeInfoPlus4Deck(16), createMockPlayers(16), true);
    expect(m16_4.infoStatus).toBe('BALANCED_INFO');
  });

  it('cấm chọn đồng thời cult_leader và pied_piper với thông báo rõ ràng', () => {
    const conflictDeck: RoleSelectionMap = {
      werewolf: 2,
      cult_leader: 1,
      pied_piper: 1,
      seer: 1,
      hunter: 1,
      villager: 2,
    };
    const metrics = computeDeckMetrics(conflictDeck, createMockPlayers(8), true);
    expect(metrics.isReadyToStart).toBe(false);
    expect(metrics.statusType).toBe('error');
    expect(metrics.statusMessage).toBe(
      'Trưởng giáo phái và Người thổi sáo có cùng nhịp thắng tích lũy, không thể chọn chung một bàn.'
    );
  });

  it('từ chối bắt đầu khi không có lá Sói săn đêm nào (kể cả khi có Minion hoặc Sorcerer)', () => {
    // Chỉ có Minion (phe Sói nhưng không săn đêm)
    const onlyMinionRoles: RoleSelectionMap = {
      minion: 1,
      seer: 1,
      bodyguard: 1,
      witch: 1,
      villager: 3,
    };
    const metrics1 = computeDeckMetrics(onlyMinionRoles, createMockPlayers(7), true);

    expect(metrics1.wolvesCount).toBe(1);
    expect(metrics1.nightHuntingWolvesCount).toBe(0);
    expect(metrics1.hasNightHuntingWolf).toBe(false);
    expect(metrics1.isReadyToStart).toBe(false);
    expect(metrics1.statusType).toBe('error');
    expect(metrics1.statusMessage).toContain('Bắt buộc phải có ít nhất 1 Sói săn đêm');

    // Có Sói con (wolf_cub) hợp lệ
    const cubRoles: RoleSelectionMap = {
      wolf_cub: 1,
      seer: 1,
      bodyguard: 1,
      villager: 3,
    };
    const metrics2 = computeDeckMetrics(cubRoles, createMockPlayers(6), true);
    expect(metrics2.nightHuntingWolvesCount).toBe(1);
    expect(metrics2.hasNightHuntingWolf).toBe(true);
    expect(metrics2.isReadyToStart).toBe(true);
  });

  it('từ chối bắt đầu và cảnh báo khi số bài lệch với số người chơi thật', () => {
    // 6 lá bài nhưng chỉ có 5 người
    const m1 = computeDeckMetrics(DEFAULT_INITIAL_ROLES, createMockPlayers(5), true);
    expect(m1.isReadyToStart).toBe(false);
    expect(m1.statusType).toBe('warning');
    expect(m1.statusMessage).toContain('Cần tối thiểu 6 người chơi');

    // 6 lá bài nhưng có 8 người
    const m2 = computeDeckMetrics(DEFAULT_INITIAL_ROLES, createMockPlayers(8), true);
    expect(m2.isReadyToStart).toBe(false);
    expect(m2.playerCardDiff).toBe(2);
    expect(m2.statusMessage).toContain('Đang có 8 người chơi nhưng mới chọn 6 lá bài');

    // 8 lá bài nhưng chỉ có 6 người
    const eightCards: RoleSelectionMap = {
      ...DEFAULT_INITIAL_ROLES,
      villager: 4,
    };
    const m3 = computeDeckMetrics(eightCards, createMockPlayers(6), true);
    expect(m3.isReadyToStart).toBe(false);
    expect(m3.playerCardDiff).toBe(-2);
    expect(m3.statusMessage).toContain('Đang chọn 8 lá bài nhưng mới có 6 người chơi');
  });

  it('chuyển đổi chuẩn xác RoleSelectionMap thành danh sách roleIds phẳng', () => {
    const selected: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      villager: 3,
    };
    const roleIds = convertSelectionToRoleIds(selected);
    expect(roleIds.length).toBe(6);
    expect(roleIds.filter((id) => id === 'werewolf').length).toBe(2);
    expect(roleIds.filter((id) => id === 'seer').length).toBe(1);
    expect(roleIds.filter((id) => id === 'villager').length).toBe(3);
  });
});

describe('lobbyValidation - removeVietnameseTones (Instant Search)', () => {
  it('loại bỏ chuẩn xác các dấu tiếng Việt cho tìm kiếm tức thì', () => {
    expect(removeVietnameseTones('Sói chiêm bao')).toBe('soi chiem bao');
    expect(removeVietnameseTones('Phù thủy')).toBe('phu thuy');
    expect(removeVietnameseTones('Kẻ chán đời')).toBe('ke chan doi');
    expect(removeVietnameseTones('Đạo tặc')).toBe('dao tac');
    expect(removeVietnameseTones('Thợ săn')).toBe('tho san');
    expect(removeVietnameseTones('Bảo vệ')).toBe('bao ve');
    expect(removeVietnameseTones('Thần tình yêu')).toBe('than tinh yeu');
  });

  it('xử lý chữ hoa, khoảng trắng thừa và ký tự đặc biệt', () => {
    expect(removeVietnameseTones('  MA SÓI  ')).toBe('ma soi');
    expect(removeVietnameseTones('ĐIÊU NGOA')).toBe('dieu ngoa');
    expect(removeVietnameseTones('')).toBe('');
    expect(removeVietnameseTones('   ')).toBe('');
  });
});

describe('lobbyValidation - getPresetRoleSelection (Auto-fill)', () => {
  it('tạo bộ bài chuẩn từ 6 đến 16 người chơi', () => {
    for (let count = 6; count <= 16; count++) {
      const selection = getPresetRoleSelection(count);
      const totalCards = Object.values(selection).reduce((sum, n) => sum + n, 0);
      expect(totalCards).toBe(count);

      // Luôn có ít nhất 1 Sói săn đêm
      const nightWolves =
        (selection.werewolf || 0) +
        (selection.wolf_cub || 0) +
        (selection.dream_wolf || 0) +
        (selection.white_wolf || 0) +
        (selection.dire_wolf || 0) +
        (selection.lone_wolf || 0) +
        (selection.big_bad_wolf || 0) +
        (selection.wolf_accursed || 0);
      expect(nightWolves).toBeGreaterThanOrEqual(1);
    }
  });

  it('xử lý cận dưới (< 6) và cận trên (> 16)', () => {
    // Nhỏ hơn 6 tự động rơi về 6
    const under = getPresetRoleSelection(4);
    const totalUnder = Object.values(under).reduce((sum, n) => sum + n, 0);
    expect(totalUnder).toBe(6);

    // Lớn hơn 16 tự động rơi về 16
    const over = getPresetRoleSelection(20);
    const totalOver = Object.values(over).reduce((sum, n) => sum + n, 0);
    expect(totalOver).toBe(16);
  });

  it('hỗ trợ các chủ đề phong cách chơi khác nhau (CLASSIC, DEDUCTION, CHAOS, WOLVES)', () => {
    const classic8 = getPresetRoleSelection(8, 'CLASSIC');
    const deduction8 = getPresetRoleSelection(8, 'DEDUCTION');
    const chaos8 = getPresetRoleSelection(8, 'CHAOS');
    const wolves8 = getPresetRoleSelection(8, 'WOLVES');

    expect(Object.values(classic8).reduce((a, b) => a + b, 0)).toBe(8);
    expect(Object.values(deduction8).reduce((a, b) => a + b, 0)).toBe(8);
    expect(Object.values(chaos8).reduce((a, b) => a + b, 0)).toBe(8);
    expect(Object.values(wolves8).reduce((a, b) => a + b, 0)).toBe(8);

    // DEDUCTION 8 có Fox hoặc PI
    expect((deduction8.fox || 0) + (deduction8.pi || 0)).toBeGreaterThan(0);

    // CHAOS 8 có Cult Leader
    expect(chaos8.cult_leader || 0).toBe(1);

    // WOLVES 8 có Big Bad Wolf
    expect(wolves8.big_bad_wolf || 0).toBe(1);
  });

  it('loại trừ hoàn toàn các vai multiDeviceOnly khi isSingleDevice === true', () => {
    // 10 CHAOS mặc định có pied_piper (multiDeviceOnly)
    const multiChaos10 = getPresetRoleSelection(10, 'CHAOS', false);
    expect(multiChaos10.pied_piper).toBe(1);

    // Khi bật isSingleDevice = true, 10 CHAOS bị loại và fallback sang preset an toàn (CLASSIC)
    const singleChaos10 = getPresetRoleSelection(10, 'CHAOS', true);
    expect(singleChaos10.pied_piper).toBeUndefined();
    expect(Object.values(singleChaos10).reduce((a, b) => a + b, 0)).toBe(10);

    // Kiểm tra tất cả các mốc 6-16 ở chế độ isSingleDevice = true
    const multiOnlyRoles = [
      'cursed',
      'wild_child',
      'wolf_accursed',
      'doppelganger',
      'pied_piper',
      'cult_leader',
      'drunk',
    ];

    for (let count = 6; count <= 16; count++) {
      const selection = getPresetRoleSelection(count, undefined, true);
      for (const forbidden of multiOnlyRoles) {
        expect(selection[forbidden]).toBeUndefined();
      }
    }
  });
});

describe('lobbyValidation - Progressive Disclosure Role Tiers', () => {
  it('phân loại đúng 8 vai trò cơ bản (tier = core) và còn lại là nâng cao (tier = advanced)', () => {
    expect(CORE_ROLE_IDS.length).toBe(8);

    for (const roleId of CORE_ROLE_IDS) {
      const def = ROLES_BY_ID[roleId];
      expect(def).toBeDefined();
      expect(def.tier).toBe('core');
    }

    const coreRolesInList = ROLES.filter((r) => r.tier === 'core');
    expect(coreRolesInList.length).toBe(8);

    const advancedRolesInList = ROLES.filter((r) => r.tier === 'advanced');
    expect(advancedRolesInList.length).toBe(ROLES.length - 8);
  });
});

describe('lobbyValidation - formatDeckSummaryText', () => {
  it('định dạng tóm tắt 1 dòng chính xác (số đứng trước danh từ)', () => {
    const players = createMockPlayers(6);
    const metrics = computeDeckMetrics(DEFAULT_INITIAL_ROLES, players, true);
    const summary = formatDeckSummaryText(metrics);
    expect(summary).toBe('6 lá · 2 Sói · 4 Dân · Cân bằng (0)');
  });

  it('định dạng chuẩn khi có vai thuộc Phe thứ 3', () => {
    const players = createMockPlayers(6);
    const deckWithAngel: RoleSelectionMap = {
      werewolf: 1,
      wolf_cub: 1,
      seer: 1,
      witch: 1,
      tough_guy: 1,
      angel: 1,
    };
    const metrics = computeDeckMetrics(deckWithAngel, players, true);
    const summary = formatDeckSummaryText(metrics);
    expect(summary).toBe('6 lá · 2 Sói · 3 Dân · 1 Phe 3 · Cân bằng (-1)');
  });
});

describe('lobbyValidation - madman constraints', () => {
  it('cho phép 1 Thằng điên khi có ít nhất 1 vai Dân hợp lệ trên bàn 6 người nhưng kèm cảnh báo nhẹ', () => {
    const deck: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      madman: 1,
      villager: 2,
    };
    const metrics = computeDeckMetrics(deck, createMockPlayers(6), true);
    expect(metrics.isReadyToStart).toBe(true);
    expect(metrics.statusType).toBe('warning');
    expect(metrics.statusMessage).toBe(
      'Bàn dưới 8 người có Thằng điên rất căng cho phe Dân — khuyên chơi từ 8+ người hoặc thêm 1 vai kiểm chứng.'
    );
  });

  it('cho phép 1 Thằng điên trên bàn 8+ người với trạng thái sẵn sàng (success)', () => {
    const deck: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      madman: 1,
      villager: 4,
    };
    const metrics = computeDeckMetrics(deck, createMockPlayers(8), true);
    expect(metrics.isReadyToStart).toBe(true);
    expect(metrics.statusType).toBe('success');
  });

  it('chặn 1 Thằng điên khi không có vai Dân thao tác đêm nào để giả dạng', () => {
    const deck: RoleSelectionMap = {
      werewolf: 2,
      madman: 1,
      villager: 3,
    };
    const metrics = computeDeckMetrics(deck, createMockPlayers(6), true);
    expect(metrics.isReadyToStart).toBe(false);
    expect(metrics.statusType).toBe('error');
    expect(metrics.statusMessage).toBe(
      'Bộ bài có Thằng điên nhưng chưa có vai Dân có thao tác đêm (VD: Tiên tri, Phù thủy, Bảo vệ...) để giả dạng.'
    );
  });

  it('chặn 2 Thằng điên trên bàn dưới 10 người', () => {
    const deck: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      witch: 1,
      madman: 2,
      villager: 3,
    };
    const metrics = computeDeckMetrics(deck, createMockPlayers(9), true);
    expect(metrics.isReadyToStart).toBe(false);
    expect(metrics.statusType).toBe('error');
    expect(metrics.statusMessage).toBe(
      'Chỉ cho phép 2 Thằng điên ở bàn từ 10 người trở lên để đảm bảo cân bằng.'
    );
  });

  it('chặn 2 Thằng điên trên bàn 10 người khi chỉ có 1 vai Dân hợp lệ khác nhau', () => {
    const deck: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      madman: 2,
      villager: 5,
    };
    const metrics = computeDeckMetrics(deck, createMockPlayers(10), true);
    expect(metrics.isReadyToStart).toBe(false);
    expect(metrics.statusType).toBe('error');
    expect(metrics.statusMessage).toBe(
      'Để chọn 2 Thằng điên, bộ bài cần ít nhất 2 vai Dân có thao tác đêm khác nhau để tránh 3 người cùng thức một lượt.'
    );
  });

  it('cho phép 2 Thằng điên trên bàn 10 người khi có từ 2 vai Dân hợp lệ khác nhau', () => {
    const deck: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      witch: 1,
      madman: 2,
      villager: 4,
    };
    const metrics = computeDeckMetrics(deck, createMockPlayers(10), true);
    expect(metrics.isReadyToStart).toBe(true);
    expect(metrics.statusType).toBe('success');
  });

  it('chặn chọn quá 2 Thằng điên (madman: 3)', () => {
    const deck: RoleSelectionMap = {
      werewolf: 2,
      seer: 1,
      witch: 1,
      bodyguard: 1,
      madman: 3,
      villager: 2,
    };
    const metrics = computeDeckMetrics(deck, createMockPlayers(10), true);
    expect(metrics.isReadyToStart).toBe(false);
    expect(metrics.statusType).toBe('error');
    expect(metrics.statusMessage).toBe('Tối đa chỉ được chọn 2 Thằng điên trong cùng một ván.');
  });
});
