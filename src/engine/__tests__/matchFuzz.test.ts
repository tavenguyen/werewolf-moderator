import { describe, expect, it } from 'bun:test';
import { PRESETS } from '../presets';
import type { RoomSettings } from '../types';
import {
  getAllImplementedRoleIds,
  runFuzzBatch,
  runHeadlessMatch,
  runSingleFuzzGame,
} from './fuzz/fuzzRunner';
import { SeededRng } from './fuzz/prng';

describe('Engine - Fuzzing & Property-Based Testing (10.000 Headless Games)', () => {
  it('hồi quy trực tiếp các seed từng phát hiện bug hoặc edge-case (410, 3950)', () => {
    for (const seed of [410, 3950]) {
      const summary = runSingleFuzzGame(seed, { checkImmutability: true });
      expect(summary.winner).not.toBeNull();
    }
  });

  it('chạy 10.000 ván đấu ngẫu nhiên phủ đủ 45 vai trò, 19 công tắc luật và mọi bất biến toàn vẹn', () => {
    const singleSeed = process.env.FUZZ_SEED ? Number(process.env.FUZZ_SEED) : null;
    if (singleSeed !== null && Number.isFinite(singleSeed)) {
      const summary = runSingleFuzzGame(singleSeed, { checkImmutability: true });
      expect(summary.winner).not.toBeNull();
      return;
    }

    const totalGames = process.env.FUZZ_GAMES ? Number(process.env.FUZZ_GAMES) : 10_000;
    const stats = runFuzzBatch(totalGames, 1);

    expect(stats.gamesPlayed).toBe(totalGames);

    if (totalGames >= 500) {
      // Bảo đảm toàn bộ vai trò đã triển khai đều thực sự xuất hiện qua tập fuzzing
      const allRoleIds = getAllImplementedRoleIds();
      expect(allRoleIds.length).toBeGreaterThanOrEqual(45);
      for (const roleId of allRoleIds) {
        expect(stats.rolesAppeared.has(roleId)).toBe(true);
      }

      // Bảo đảm đủ các công tắc boolean & enum trọng yếu đều được thử cả 2 trạng thái
      const booleanSwitches = [
        'revealOnDeath',
        'allowWolfSkip',
        'allowWolfFriendlyFire',
        'witchKnowsVictim',
        'witchWasteHealOnEmpty',
        'allowWitchSelfHeal',
        'allowWitchBothPotionsSameNight',
        'witchDoubleProtectKills',
        'hasMayor',
        'allowBodyguardSelfProtect',
        'firstNightNoKill',
        'allowCupidSelfMatch',
        'revealVoterIdentities',
        'hunterShootsOnPoison',
        'allowHunterSkipShot',
      ];
      for (const key of booleanSwitches) {
        expect(stats.settingsTrueSeen.has(key)).toBe(true);
        expect(stats.settingsFalseSeen.has(key)).toBe(true);
      }
      expect(stats.settingsTrueSeen.has('witchHealMode:AOE')).toBe(true);
      expect(stats.settingsFalseSeen.has('witchHealMode:SINGLE')).toBe(true);
      expect(stats.settingsTrueSeen.has('tieVoteMode:RUNOFF')).toBe(true);
      expect(stats.settingsFalseSeen.has('tieVoteMode:ESCAPE')).toBe(true);
      expect(stats.settingsTrueSeen.has('seerRevealMode:EXACT_ROLE')).toBe(true);
      expect(stats.settingsFalseSeen.has('seerRevealMode:FACTION')).toBe(true);
      expect(stats.settingsTrueSeen.has('lynchThreshold:MAJORITY')).toBe(true);
      expect(stats.settingsFalseSeen.has('lynchThreshold:PLURALITY')).toBe(true);
    }
  }, 360_000);
});

describe('Engine - 58 Presets & No-Seer Headless Termination Fuzzing', () => {
  const SETTING_VARIANTS: ReadonlyArray<Partial<RoomSettings>> = [
    {},
    {},
    { revealOnDeath: true, tieVoteMode: 'RUNOFF' },
    { hasMayor: true, lynchThreshold: 'MAJORITY', tieVoteMode: 'RUNOFF' },
    { lunarEventsEnabled: true, lunarEventCadence: 'EVERY_DAY', lunarAllowSpiritism: true },
  ];

  it('tất cả 58 presets (bao gồm các preset No-Seer và THIRD_PARTY) kết thúc sạch trong giới hạn vòng đấu với 0 deadlock và 0 lỗi', () => {
    expect(PRESETS.length).toBe(58);

    for (let pIdx = 0; pIdx < PRESETS.length; pIdx++) {
      const preset = PRESETS[pIdx];
      const maxRounds = preset.playerCount * 3 + 8;
      const players = Array.from({ length: preset.playerCount }, (_, seatIdx) => ({
        id: `p${seatIdx + 1}`,
        name: `P${seatIdx + 1}`,
        seatIndex: seatIdx,
      }));

      for (let i = 0; i < SETTING_VARIANTS.length; i++) {
        const seed = 500_000 + pIdx * 100 + i;
        const rng = new SeededRng(seed);
        const roleIds = rng.shuffle(preset.roles);

        const summary = runHeadlessMatch(
          seed,
          {
            playerCount: preset.playerCount,
            players,
            roleIds,
            settings: SETTING_VARIANTS[i],
          },
          {
            allowEmergencyEliminate: false,
            checkImmutability: i === 0,
          }
        );

        expect(summary.winner).not.toBeNull();
        expect(summary.roundsPlayed).toBeGreaterThan(0);
        expect(summary.roundsPlayed).toBeLessThanOrEqual(maxRounds);
      }
    }
  }, 60_000);

  it('các preset No-Seer trọng tâm (7_deduction, 8_deduction, 9_wolves, 11_wolves) chạy ổn định 25 ván/preset với 0 deadlock', () => {
    const noSeerIds = ['7_deduction', '8_deduction', '9_wolves', '11_wolves'] as const;

    for (let idx = 0; idx < noSeerIds.length; idx++) {
      const preset = PRESETS.find((p) => p.id === noSeerIds[idx]);
      expect(preset).toBeDefined();
      expect(preset!.roles.includes('seer')).toBe(false);

      const maxRounds = preset!.playerCount * 3 + 8;
      const players = Array.from({ length: preset!.playerCount }, (_, seatIdx) => ({
        id: `p${seatIdx + 1}`,
        name: `P${seatIdx + 1}`,
        seatIndex: seatIdx,
      }));

      for (let run = 0; run < 25; run++) {
        const seed = 600_000 + idx * 1000 + run;
        const rng = new SeededRng(seed);
        const summary = runHeadlessMatch(
          seed,
          {
            playerCount: preset!.playerCount,
            players,
            roleIds: rng.shuffle(preset!.roles),
            settings: {},
          },
          {
            allowEmergencyEliminate: false,
            checkImmutability: run === 0,
          }
        );

        expect(summary.winner).not.toBeNull();
        expect(summary.roundsPlayed).toBeGreaterThan(0);
        expect(summary.roundsPlayed).toBeLessThanOrEqual(maxRounds);
      }
    }
  }, 60_000);
});
