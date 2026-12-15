import { describe, expect, it } from 'bun:test';
import {
  classifyInfoScore,
  computeBranchingMetrics,
  validateAntiLinearConstraints,
} from '../balanceModel';
import {
  generateDynamicBalancedDeck,
  getPresetsForPlayerCount,
  getSmartPreset,
  isNightHuntingWolf,
  isPresetMultiDeviceOnly,
  ROLE_PRESETS,
  SMART_PRESETS,
  validateRoleList,
  type PresetTheme,
} from '../presets';
import { calculateBalanceScore, calculateInfoScore, ROLES_BY_ID } from '../roles';

describe('Engine - Catalog 58 Presets (6–16 Players, with Optimal 3rd-Party Expansion)', () => {
  it('should define 58 presets: 4 core themes for 6–7, +1 THIRD_PARTY for 8–11, and +2 THIRD_PARTY for 12–16', () => {
    expect(ROLE_PRESETS.length).toBe(58);

    const coreThemes: PresetTheme[] = ['CLASSIC', 'DEDUCTION', 'CHAOS', 'WOLVES'];

    for (let count = 6; count <= 16; count++) {
      const presetsForCount = ROLE_PRESETS.filter((p) => p.playerCount === count);
      const expectedCount = count <= 7 ? 4 : count <= 11 ? 5 : 6;
      expect(presetsForCount.length).toBe(expectedCount);

      for (const theme of coreThemes) {
        const p = presetsForCount.find((item) => item.theme === theme);
        expect(p).toBeDefined();
        expect(p!.id).toBe(`${count}_${theme.toLowerCase()}`);
      }

      const thirdPartyPresets = presetsForCount.filter((item) => item.theme === 'THIRD_PARTY');
      if (count <= 7) {
        expect(thirdPartyPresets.length).toBe(0);
      } else if (count <= 11) {
        expect(thirdPartyPresets.length).toBe(1);
        expect(thirdPartyPresets[0].isMultiDeviceOnly).toBe(false);
      } else {
        expect(thirdPartyPresets.length).toBe(2);
        expect(thirdPartyPresets.some((p) => !p.isMultiDeviceOnly)).toBe(true);
      }

      for (const tp of thirdPartyPresets) {
        expect(
          tp.roles.some((rId) => ROLES_BY_ID[rId]?.faction === 'THIRD_PARTY')
        ).toBe(true);
      }
    }
  });

  it('should ensure all 44 presets satisfy 100% mathematical balance and role constraints', () => {
    for (const preset of ROLE_PRESETS) {
      // 1. Số lá bài phải khớp chính xác playerCount
      expect(preset.roles.length).toBe(preset.playerCount);

      // 2. Mọi vai trong preset phải tồn tại trong engine
      for (const roleId of preset.roles) {
        expect(ROLES_BY_ID[roleId]).toBeDefined();
        expect(ROLES_BY_ID[roleId]?.implementedInEngine).toBe(true);
      }

      // 3. Điểm cân bằng phải khớp với calculateBalanceScore và nằm trong [-2, +2] (CLASSIC trong [-1, +1])
      const calculatedScore = calculateBalanceScore(preset.roles);
      expect(preset.balanceScore).toBe(calculatedScore);
      expect(preset.balanceScore).toBeGreaterThanOrEqual(-2);
      expect(preset.balanceScore).toBeLessThanOrEqual(2);
      if (preset.theme === 'CLASSIC') {
        expect(preset.balanceScore).toBeGreaterThanOrEqual(-1);
        expect(preset.balanceScore).toBeLessThanOrEqual(1);
      }

      // 3b. Villager >= 1 cho mọi bàn (và >= 2 cho CLASSIC/DEDUCTION khi N >= 9)
      const villagerCount = preset.roles.filter((rId) => rId === 'villager').length;
      expect(villagerCount).toBeGreaterThanOrEqual(1);
      if (
        preset.playerCount >= 9 &&
        (preset.theme === 'CLASSIC' || preset.theme === 'DEDUCTION')
      ) {
        expect(villagerCount).toBeGreaterThanOrEqual(2);
      }

      // 4. Luôn có ít nhất 1 Sói săn đêm
      const hasHuntingWolf = preset.roles.some((rId) => isNightHuntingWolf(rId));
      expect(hasHuntingWolf).toBe(true);

      // 5. Cấm chọn đồng thời lone_wolf & white_wolf, và cấm cult_leader & pied_piper
      const hasLoneWolf = preset.roles.includes('lone_wolf');
      const hasWhiteWolf = preset.roles.includes('white_wolf');
      expect(hasLoneWolf && hasWhiteWolf).toBe(false);
      expect(
        preset.roles.includes('cult_leader') && preset.roles.includes('pied_piper')
      ).toBe(false);

      // 6. Ràng buộc Tiên tri: apprentice_seer hoặc sorcerer CHỈ ĐƯỢC CHỌN KHI CÓ seer
      const hasSeer = preset.roles.includes('seer');
      if (preset.roles.includes('apprentice_seer') || preset.roles.includes('sorcerer')) {
        expect(hasSeer).toBe(true);
      }

      // 7. Ràng buộc Mason: nếu có mason thì số lượng phải >= 2
      const masonCount = preset.roles.filter((rId) => rId === 'mason').length;
      if (masonCount > 0) {
        expect(masonCount).toBeGreaterThanOrEqual(2);
      }

      // 8. Thuộc tính isMultiDeviceOnly phải tự động suy ra chính xác từ thuộc tính vai
      const expectedMultiDevice = isPresetMultiDeviceOnly(preset.roles);
      expect(preset.isMultiDeviceOnly).toBe(expectedMultiDevice);

      // 9. Không vi phạm bất kỳ ràng buộc chống tuyến tính nào (0/44 violations)
      const violations = validateAntiLinearConstraints(
        preset.roles,
        preset.playerCount,
        preset.theme
      );
      expect(violations).toEqual([]);

      // 10. InfoScore, InfoStatus và BranchingScore khớp engine
      const expectedInfoScore = calculateInfoScore(preset.roles);
      expect(preset.infoScore).toBe(expectedInfoScore);
      expect(preset.infoStatus).toBe(classifyInfoScore(expectedInfoScore, preset.playerCount));

      const branchingMetrics = computeBranchingMetrics(preset.roles, preset.theme);
      expect(preset.branchingScore).toBe(branchingMetrics.branchingScore);

      if (preset.theme !== 'CLASSIC') {
        expect(preset.branchingScore).toBeGreaterThanOrEqual(1.5);
        expect(preset.branchingNotesVi?.trim().length ?? 0).toBeGreaterThan(0);
      }

      // Đảm bảo không có role nào bị undefine
      expect(preset.nameVi).toBeTruthy();
      expect(preset.theme).toBeTruthy();
    }
  });

  it('should include 30–40% (4/10) No-Seer presets in N = 7..11 DEDUCTION and WOLVES', () => {
    const midTableDeductionWolves = ROLE_PRESETS.filter(
      (p) =>
        p.playerCount >= 7 &&
        p.playerCount <= 11 &&
        (p.theme === 'DEDUCTION' || p.theme === 'WOLVES')
    );
    expect(midTableDeductionWolves.length).toBe(10);

    const noSeerCount = midTableDeductionWolves.filter(
      (p) => !p.roles.includes('seer')
    ).length;
    expect(noSeerCount).toBe(4);
    const ratio = noSeerCount / midTableDeductionWolves.length;
    expect(ratio).toBeGreaterThanOrEqual(0.3);
    expect(ratio).toBeLessThanOrEqual(0.4);
  });

  it('should filter presets correctly via getPresetsForPlayerCount', () => {
    // Lọc theo playerCount (8 người có 5 mẫu: 4 cốt lõi + 1 Phe thứ 3)
    const presets8 = getPresetsForPlayerCount(8);
    expect(presets8.length).toBe(5);

    // Lọc theo theme
    const deduction8 = getPresetsForPlayerCount(8, { theme: 'DEDUCTION' });
    expect(deduction8.length).toBe(1);
    expect(deduction8[0].id).toBe('8_deduction');

    // Lọc theo singleDevice: loại bỏ các preset có isMultiDeviceOnly === true
    const singleDevice8 = getPresetsForPlayerCount(8, { isSingleDevice: true });
    for (const p of singleDevice8) {
      expect(p.isMultiDeviceOnly).toBe(false);
      expect(isPresetMultiDeviceOnly(p.roles)).toBe(false);
    }

    // Với 8 người: 8_deduction chứa 'cursed' (multiDevice) nên bị lọc bỏ
    expect(singleDevice8.some((p) => p.id === '8_deduction')).toBe(false);
  });
});

describe('Engine - Backwards Compatibility Presets API', () => {
  it('should return valid classic presets from getSmartPreset for [6, 16]', () => {
    for (let count = 6; count <= 16; count++) {
      const preset = getSmartPreset(count);
      expect(preset).not.toBeNull();
      expect(preset!.playerCount).toBe(count);
      expect(preset!.roles.length).toBe(count);
      expect(preset!.theme).toBe('CLASSIC');
      expect(preset!.balanceScore).toBeGreaterThanOrEqual(-2);
      expect(preset!.balanceScore).toBeLessThanOrEqual(2);
      // Toàn bộ CLASSIC presets đều chơi được trên single-device
      expect(preset!.isMultiDeviceOnly).toBe(false);
    }
  });

  it('should return null for counts outside [6, 16] in getSmartPreset', () => {
    expect(getSmartPreset(5)).toBeNull();
    expect(getSmartPreset(17)).toBeNull();
    expect(getSmartPreset(0)).toBeNull();
    expect(getSmartPreset(-1)).toBeNull();
  });

  it('should validate role lists correctly in validateRoleList', () => {
    const valid6 = SMART_PRESETS[6].roles;
    expect(validateRoleList(valid6).isValid).toBe(true);

    // Dưới 6 người
    expect(validateRoleList(['werewolf', 'seer']).isValid).toBe(false);

    // Vượt quá 16 người
    const tooMany = new Array(17).fill('villager');
    expect(validateRoleList(tooMany).isValid).toBe(false);

    // Chứa role không thuộc MVP
    expect(
      validateRoleList(['tough_guy', 'werewolf', 'seer', 'witch', 'villager', 'villager']).isValid
    ).toBe(false);
  });
});

describe('Engine - Dynamic Balanced Deck Generator (generateDynamicBalancedDeck)', () => {
  it('should throw an error if playerCount is outside [6, 16]', () => {
    expect(() => generateDynamicBalancedDeck({ playerCount: 5 })).toThrow();
    expect(() => generateDynamicBalancedDeck({ playerCount: 17 })).toThrow();
  });

  it('should generate valid, balanced decks across 165 runs (6–16 × 5 themes × single/multi device)', () => {
    const themes: PresetTheme[] = ['CLASSIC', 'DEDUCTION', 'CHAOS', 'WOLVES', 'THIRD_PARTY'];

    for (let i = 0; i < 165; i++) {
      // Phủ toàn bộ playerCount từ 6 đến 16, 4 theme, cả single/multi device
      const playerCount = 6 + (i % 11);
      const theme = themes[Math.floor(i / 11) % themes.length];
      const isSingleDevice = i % 2 === 0;

      // Đôi khi truyền preferredRoleIds
      let preferredRoleIds: string[] | undefined;
      if (i % 7 === 0) {
        preferredRoleIds = ['werewolf', 'seer'];
      } else if (i % 7 === 1) {
        preferredRoleIds = ['mason', 'mason'];
      } else if (i % 7 === 2) {
        preferredRoleIds = ['sorcerer']; // Phải tự động bổ sung seer
      } else if (i % 7 === 3 && !isSingleDevice) {
        preferredRoleIds = ['cult_leader', 'pied_piper']; // Không bao giờ đi cùng nhau
      }

      const generated = generateDynamicBalancedDeck({
        playerCount,
        theme,
        isSingleDevice,
        preferredRoleIds,
      });

      // 1. Số lá bài đúng playerCount
      expect(generated.roles.length).toBe(playerCount);
      expect(generated.playerCount).toBe(playerCount);

      // 2. Điểm cân bằng nằm trong khoảng an toàn [-2, +2]
      const score = calculateBalanceScore(generated.roles);
      expect(generated.balanceScore).toBe(score);
      expect(score).toBeGreaterThanOrEqual(-2);
      expect(score).toBeLessThanOrEqual(2);

      // 3. Luôn có ít nhất 1 Sói săn đêm và 1 Dân thường
      const hasHuntingWolf = generated.roles.some((rId) => isNightHuntingWolf(rId));
      expect(hasHuntingWolf).toBe(true);
      expect(generated.roles.includes('villager')).toBe(true);

      // 4. Không bao giờ chứa đồng thời lone_wolf+white_wolf hoặc cult_leader+pied_piper
      expect(
        generated.roles.includes('lone_wolf') && generated.roles.includes('white_wolf')
      ).toBe(false);
      expect(
        generated.roles.includes('cult_leader') && generated.roles.includes('pied_piper')
      ).toBe(false);

      // 5. Ràng buộc Tiên tri: apprentice_seer hoặc sorcerer CHỈ ĐƯỢC CHỌN KHI CÓ seer
      const hasSeer = generated.roles.includes('seer');
      if (generated.roles.includes('apprentice_seer') || generated.roles.includes('sorcerer')) {
        expect(hasSeer).toBe(true);
      }

      // 6. Ràng buộc Mason: nếu có mason thì số lượng phải >= 2
      const masonCount = generated.roles.filter((rId) => rId === 'mason').length;
      if (masonCount > 0) {
        expect(masonCount).toBeGreaterThanOrEqual(2);
      }

      // 7. Nếu isSingleDevice === true thì không được chứa bất kỳ vai multiDevice nào
      if (isSingleDevice) {
        expect(generated.isMultiDeviceOnly).toBe(false);
        for (const rId of generated.roles) {
          expect(Boolean(ROLES_BY_ID[rId]?.multiDeviceOnly)).toBe(false);
        }
      }

      // 8. Tự động suy ra isMultiDeviceOnly, infoScore, infoStatus, branchingScore & không vi phạm anti-linear
      expect(generated.isMultiDeviceOnly).toBe(isPresetMultiDeviceOnly(generated.roles));
      expect(generated.infoScore).toBe(calculateInfoScore(generated.roles));
      expect(generated.infoStatus).toBe(classifyInfoScore(generated.infoScore, playerCount));
      expect(generated.branchingScore).toBe(
        computeBranchingMetrics(generated.roles, generated.theme).branchingScore
      );
      expect(
        validateAntiLinearConstraints(generated.roles, playerCount, generated.theme)
      ).toEqual([]);
    }
  });

  it('should auto-include seer when preferredRoleIds contains sorcerer or apprentice_seer', () => {
    const deck1 = generateDynamicBalancedDeck({
      playerCount: 8,
      preferredRoleIds: ['sorcerer'],
    });
    expect(deck1.roles.includes('sorcerer')).toBe(true);
    expect(deck1.roles.includes('seer')).toBe(true);

    const deck2 = generateDynamicBalancedDeck({
      playerCount: 8,
      preferredRoleIds: ['apprentice_seer'],
    });
    expect(deck2.roles.includes('apprentice_seer')).toBe(true);
    expect(deck2.roles.includes('seer')).toBe(true);
  });

  it('should ensure mason count is at least 2 when preferredRoleIds contains a single mason', () => {
    const deck = generateDynamicBalancedDeck({
      playerCount: 8,
      preferredRoleIds: ['mason'],
    });
    const masonCount = deck.roles.filter((id) => id === 'mason').length;
    expect(masonCount).toBeGreaterThanOrEqual(2);
  });
});
