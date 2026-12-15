import process from 'node:process';
import {
  classifyInfoScore,
  computeBranchingMetrics,
  validateAntiLinearConstraints,
} from '../src/engine/balanceModel';
import {
  generateDynamicBalancedDeck,
  isNightHuntingWolf,
  isPresetMultiDeviceOnly,
  PRESETS,
  type PresetTheme,
  type RolePreset,
} from '../src/engine/presets';
import { calculateBalanceScore, calculateInfoScore, ROLES_BY_ID } from '../src/engine/roles';
import { runHeadlessMatch } from '../src/engine/__tests__/fuzz/fuzzRunner';
import { SeededRng } from '../src/engine/__tests__/fuzz/prng';

type WinBucket = 'VILLAGER' | 'WEREWOLF' | 'THIRD_PARTY' | 'DRAW';

const ALL_THEMES: readonly PresetTheme[] = ['CLASSIC', 'DEDUCTION', 'CHAOS', 'WOLVES', 'THIRD_PARTY'];
const KEY_SIM_PRESET_IDS: readonly string[] = [
  '7_deduction',
  '8_deduction',
  '8_third_party',
  '9_wolves',
  '11_wolves',
  '12_chaos',
  '12_third_party',
  '14_third_party',
  '16_wolves',
  '16_third_party_duo',
];

interface CliArgs {
  simCount: number;
}

function parseCliArgs(argv: readonly string[]): CliArgs {
  let simCount = 40;
  for (const arg of argv) {
    if (arg.startsWith('--sim=')) {
      const raw = arg.slice('--sim='.length).trim();
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error(`Invalid --sim value "${raw}". Expected a non-negative integer.`);
      }
      simCount = parsed;
    } else if (arg === '--sim') {
      simCount = 40;
    }
  }
  return { simCount };
}

function validateDeckStructure(
  roles: readonly string[],
  playerCount: number,
  theme: PresetTheme,
  options?: {
    expectedBalanceScore?: number;
    expectedInfoScore?: number;
    expectedBranchingScore?: number;
    expectedMultiDeviceOnly?: boolean;
    requireNonClassicBranching?: boolean;
    strictStaticCatalogRules?: boolean;
    branchingNotesVi?: string;
    isSingleDevice?: boolean;
  }
): string[] {
  const violations: string[] = [];

  if (roles.length !== playerCount) {
    violations.push(`roles.length (${roles.length}) !== playerCount (${playerCount})`);
  }

  for (const roleId of roles) {
    const role = ROLES_BY_ID[roleId];
    if (!role || !role.implementedInEngine) {
      violations.push(`Unsupported role "${roleId}"`);
    }
  }

  const computedBal = calculateBalanceScore([...roles]);
  if (options?.expectedBalanceScore !== undefined && computedBal !== options.expectedBalanceScore) {
    violations.push(
      `balanceScore mismatch (stored=${options.expectedBalanceScore}, computed=${computedBal})`
    );
  }
  if (computedBal < -2 || computedBal > 2) {
    violations.push(`balanceScore ${computedBal} outside [-2, +2]`);
  }
  if (options?.strictStaticCatalogRules && theme === 'CLASSIC' && (computedBal < -1 || computedBal > 1)) {
    violations.push(`CLASSIC balanceScore ${computedBal} outside [-1, +1]`);
  }

  const computedInfo = calculateInfoScore([...roles]);
  if (options?.expectedInfoScore !== undefined && computedInfo !== options.expectedInfoScore) {
    violations.push(
      `infoScore mismatch (stored=${options.expectedInfoScore}, computed=${computedInfo})`
    );
  }

  const { branchingScore } = computeBranchingMetrics(roles, theme);
  if (
    options?.expectedBranchingScore !== undefined &&
    branchingScore !== options.expectedBranchingScore
  ) {
    violations.push(
      `branchingScore mismatch (stored=${options.expectedBranchingScore}, computed=${branchingScore})`
    );
  }
  if (options?.requireNonClassicBranching && theme !== 'CLASSIC') {
    if (branchingScore < 1.5) {
      violations.push(`branchingScore ${branchingScore} < 1.5 for ${theme}`);
    }
    if (!options.branchingNotesVi || options.branchingNotesVi.trim().length === 0) {
      violations.push(`Missing branchingNotesVi for ${theme}`);
    }
  }

  if (!roles.some((id) => isNightHuntingWolf(id))) {
    violations.push('Missing night-hunting wolf');
  }

  const villagerCount = roles.filter((id) => id === 'villager').length;
  if (villagerCount < 1) {
    violations.push('Missing villager');
  }
  if (
    options?.strictStaticCatalogRules &&
    playerCount >= 9 &&
    (theme === 'CLASSIC' || theme === 'DEDUCTION') &&
    villagerCount < 2
  ) {
    violations.push(`${theme} with N=${playerCount} requires >= 2 villagers (got ${villagerCount})`);
  }

  if (roles.includes('lone_wolf') && roles.includes('white_wolf')) {
    violations.push('Cannot combine lone_wolf and white_wolf');
  }
  if (roles.includes('cult_leader') && roles.includes('pied_piper')) {
    violations.push('Cannot combine cult_leader and pied_piper');
  }

  if (
    (roles.includes('apprentice_seer') || roles.includes('sorcerer')) &&
    !roles.includes('seer')
  ) {
    violations.push('apprentice_seer/sorcerer requires seer');
  }

  const masonCount = roles.filter((id) => id === 'mason').length;
  if (masonCount > 0 && masonCount < 2) {
    violations.push(`mason count must be >= 2 when present (got ${masonCount})`);
  }

  const actualMultiDevice = isPresetMultiDeviceOnly([...roles]);
  if (
    options?.expectedMultiDeviceOnly !== undefined &&
    actualMultiDevice !== options.expectedMultiDeviceOnly
  ) {
    violations.push(
      `isMultiDeviceOnly mismatch (stored=${options.expectedMultiDeviceOnly}, computed=${actualMultiDevice})`
    );
  }
  if (options?.isSingleDevice && actualMultiDevice) {
    violations.push('Single-device deck contains multiDeviceOnly role');
  }

  const antiLinearViolations = validateAntiLinearConstraints(roles, playerCount, theme);
  violations.push(...antiLinearViolations);

  return violations;
}

function padRight(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

function padLeft(value: string, width: number): string {
  return value.length >= width ? value : ' '.repeat(width - value.length) + value;
}

function formatSigned(num: number): string {
  return num > 0 ? `+${num}` : String(num);
}

function mapWinnerToBucket(winner: string | null): WinBucket | null {
  if (winner === 'VILLAGER') return 'VILLAGER';
  if (winner === 'WEREWOLF') return 'WEREWOLF';
  if (winner === 'DRAW') return 'DRAW';
  if (
    winner === 'TANNER' ||
    winner === 'COUPLE' ||
    winner === 'WHITE_WOLF' ||
    winner === 'ANGEL' ||
    winner === 'PIED_PIPER' ||
    winner === 'CULT_LEADER' ||
    winner === 'HOODLUM' ||
    winner === 'LONE_WOLF' ||
    winner === 'ARSONIST'
  ) {
    return 'THIRD_PARTY';
  }
  return null;
}

function runPart1StaticAudit(): number {
  console.log('=== PART 1: STATIC 3-AXIS AUDIT OF ALL 58 PRESETS ===');

  let totalViolations = 0;

  if (PRESETS.length !== 58) {
    console.error(`Expected 58 presets, found ${PRESETS.length}`);
    totalViolations += 1;
  }

  const header = [
    padRight('id', 14),
    padLeft('N', 2),
    padRight('theme', 9),
    padLeft('bal', 4),
    padRight('info', 16),
    padLeft('branch', 6),
    padRight('noSeer', 6),
    padLeft('viol', 4),
    'branchingNotesVi',
  ].join(' | ');
  console.log(header);
  console.log('-'.repeat(header.length + 24));

  for (const preset of PRESETS) {
    const violations = validateDeckStructure(preset.roles, preset.playerCount, preset.theme, {
      expectedBalanceScore: preset.balanceScore,
      expectedInfoScore: preset.infoScore,
      expectedBranchingScore: preset.branchingScore,
      expectedMultiDeviceOnly: preset.isMultiDeviceOnly,
      requireNonClassicBranching: true,
      strictStaticCatalogRules: true,
      branchingNotesVi: preset.branchingNotesVi,
    });

    const computedStatus = classifyInfoScore(preset.infoScore, preset.playerCount);
    if (preset.infoStatus !== computedStatus) {
      violations.push(
        `infoStatus mismatch (stored=${preset.infoStatus}, computed=${computedStatus})`
      );
    }

    totalViolations += violations.length;
    const noSeer = !preset.roles.includes('seer');
    const infoLabel = `${preset.infoScore} (${preset.infoStatus})`;
    const notes = preset.branchingNotesVi ?? '-';

    console.log(
      [
        padRight(preset.id, 14),
        padLeft(String(preset.playerCount), 2),
        padRight(preset.theme, 9),
        padLeft(formatSigned(preset.balanceScore), 4),
        padRight(infoLabel, 16),
        padLeft(preset.branchingScore.toFixed(2), 6),
        padRight(noSeer ? 'YES' : 'no', 6),
        padLeft(String(violations.length), 4),
        notes,
      ].join(' | ')
    );

    if (violations.length > 0) {
      for (const v of violations) {
        console.error(`  [VIOLATION] ${preset.id}: ${v}`);
      }
    }
  }

  const midDeductionWolves = PRESETS.filter(
    (p) =>
      p.playerCount >= 7 &&
      p.playerCount <= 11 &&
      (p.theme === 'DEDUCTION' || p.theme === 'WOLVES')
  );
  const noSeerMid = midDeductionWolves.filter((p) => !p.roles.includes('seer'));
  const ratio = midDeductionWolves.length > 0 ? noSeerMid.length / midDeductionWolves.length : 0;
  const ratioPct = (ratio * 100).toFixed(1);
  const ratioOk = ratio >= 0.3 && ratio <= 0.4;

  console.log('');
  console.log(
    `No-Seer ratio for N in [7..11] (DEDUCTION/WOLVES): ${noSeerMid.length}/${midDeductionWolves.length} (${ratioPct}%) -> [${noSeerMid.map((p) => p.id).join(', ')}] ${ratioOk ? '[OK: 30-40%]' : '[FAIL: must be 30-40%]'}`
  );
  if (!ratioOk) {
    totalViolations += 1;
  }

  return totalViolations;
}

function runPart2DynamicGeneratorAudit(): number {
  console.log('\n=== PART 2: DYNAMIC GENERATOR AUDIT (200 RUNS) ===');

  const totalRuns = 200;
  let passCount = 0;
  let branchingSum = 0;
  let totalViolations = 0;
  const byTheme = new Map<PresetTheme, { total: number; passed: number; branchingSum: number }>();

  for (const theme of ALL_THEMES) {
    byTheme.set(theme, { total: 0, passed: 0, branchingSum: 0 });
  }

  for (let i = 0; i < totalRuns; i++) {
    const playerCount = 6 + (i % 11);
    const theme = ALL_THEMES[Math.floor(i / 11) % ALL_THEMES.length];
    const isSingleDevice = Math.floor(i / 44) % 2 === 1;
    const themeStats = byTheme.get(theme)!;
    themeStats.total += 1;

    try {
      const deck = generateDynamicBalancedDeck({
        playerCount,
        theme,
        isSingleDevice,
      });
      const violations = validateDeckStructure(deck.roles, playerCount, deck.theme, {
        expectedBalanceScore: deck.balanceScore,
        expectedInfoScore: deck.infoScore,
        expectedBranchingScore: deck.branchingScore,
        expectedMultiDeviceOnly: deck.isMultiDeviceOnly,
        isSingleDevice,
      });

      branchingSum += deck.branchingScore;
      themeStats.branchingSum += deck.branchingScore;

      if (violations.length === 0) {
        passCount += 1;
        themeStats.passed += 1;
      } else {
        totalViolations += violations.length;
        console.error(
          `  [GEN VIOLATION] run=${i} N=${playerCount} theme=${theme} single=${isSingleDevice}: ${violations.join('; ')}`
        );
      }
    } catch (error) {
      totalViolations += 1;
      const msg = error instanceof Error ? error.message : String(error);
      console.error(
        `  [GEN ERROR] run=${i} N=${playerCount} theme=${theme} single=${isSingleDevice}: ${msg}`
      );
    }
  }

  const passRatePct = ((passCount / totalRuns) * 100).toFixed(1);
  const avgBranching = (branchingSum / totalRuns).toFixed(2);
  console.log(
    `Pass rate: ${passCount}/${totalRuns} (${passRatePct}%) | Avg branchingScore: ${avgBranching}`
  );
  for (const theme of ALL_THEMES) {
    const s = byTheme.get(theme)!;
    const avg = s.total > 0 ? (s.branchingSum / s.total).toFixed(2) : '0.00';
    console.log(`  - ${padRight(theme, 9)}: ${s.passed}/${s.total} passed | avg branchingScore=${avg}`);
  }

  return totalViolations;
}

function runPart3HeadlessSimulations(simCount: number): number {
  console.log(`\n=== PART 3: HEADLESS MATCH SIMULATION (${simCount} MATCHES PER KEY PRESET) ===`);
  if (simCount === 0) {
    console.log('Skipped (--sim=0).');
    return 0;
  }

  const keyPresets: RolePreset[] = [];
  for (const id of KEY_SIM_PRESET_IDS) {
    const found = PRESETS.find((p) => p.id === id);
    if (!found) {
      console.error(`Missing key preset "${id}" in PRESETS`);
      return 1;
    }
    keyPresets.push(found);
  }

  const header = [
    padRight('presetId', 13),
    padLeft('N', 2),
    padRight('theme', 9),
    padRight('noSeer', 6),
    padLeft('games', 5),
    padLeft('VILLAGER', 12),
    padLeft('WEREWOLF', 12),
    padLeft('3RD_PARTY', 12),
    padLeft('DRAW', 10),
    padLeft('avgRnd', 6),
    padLeft('deadlocks', 9),
  ].join(' | ');
  console.log(header);
  console.log('-'.repeat(header.length));

  let totalDeadlocks = 0;

  for (let pIdx = 0; pIdx < keyPresets.length; pIdx++) {
    const preset = keyPresets[pIdx];
    const counts: Record<WinBucket, number> = {
      VILLAGER: 0,
      WEREWOLF: 0,
      THIRD_PARTY: 0,
      DRAW: 0,
    };
    let roundsSum = 0;
    let deadlocks = 0;

    for (let i = 0; i < simCount; i++) {
      const seed = 700_000 + pIdx * 10_000 + i;
      const rng = new SeededRng(seed);
      const shuffledRoles = rng.shuffle(preset.roles);
      const players = Array.from({ length: preset.playerCount }, (_, seatIdx) => ({
        id: `p${seatIdx + 1}`,
        name: `P${seatIdx + 1}`,
        seatIndex: seatIdx,
      }));

      try {
        const summary = runHeadlessMatch(
          seed,
          {
            playerCount: preset.playerCount,
            players,
            roleIds: shuffledRoles,
            settings: {},
          },
          {
            allowEmergencyEliminate: false,
            checkImmutability: i % 10 === 0,
          }
        );

        roundsSum += summary.roundsPlayed;
        const bucket = mapWinnerToBucket(summary.winner);
        if (!bucket) {
          deadlocks += 1;
          console.error(`  [DEADLOCK] preset=${preset.id} seed=${seed}: winner=${summary.winner}`);
        } else {
          counts[bucket] += 1;
        }
      } catch (error) {
        deadlocks += 1;
        const msg = error instanceof Error ? error.message : String(error);
        console.error(`  [EXCEPTION] preset=${preset.id} seed=${seed}: ${msg}`);
      }
    }

    totalDeadlocks += deadlocks;
    const fmtBucket = (b: WinBucket): string => {
      const pct = ((counts[b] / simCount) * 100).toFixed(1);
      return `${counts[b]} (${pct}%)`;
    };
    const avgRounds = (roundsSum / simCount).toFixed(1);
    const noSeer = !preset.roles.includes('seer');

    console.log(
      [
        padRight(preset.id, 13),
        padLeft(String(preset.playerCount), 2),
        padRight(preset.theme, 9),
        padRight(noSeer ? 'YES' : 'no', 6),
        padLeft(String(simCount), 5),
        padLeft(fmtBucket('VILLAGER'), 12),
        padLeft(fmtBucket('WEREWOLF'), 12),
        padLeft(fmtBucket('THIRD_PARTY'), 12),
        padLeft(fmtBucket('DRAW'), 10),
        padLeft(avgRounds, 6),
        padLeft(String(deadlocks), 9),
      ].join(' | ')
    );
  }

  return totalDeadlocks;
}

function main(): void {
  const { simCount } = parseCliArgs(process.argv.slice(2));
  const staticViolations = runPart1StaticAudit();
  const generatorViolations = runPart2DynamicGeneratorAudit();
  const simDeadlocks = runPart3HeadlessSimulations(simCount);

  const totalViolations = staticViolations + generatorViolations;
  console.log('\n=== SUMMARY ===');
  console.log(
    `Static violations: ${staticViolations} | Generator violations: ${generatorViolations} | Simulation deadlocks/errors: ${simDeadlocks}`
  );

  if (totalViolations === 0 && simDeadlocks === 0) {
    console.log('✓ Audit passed with 0 violations and 0 deadlocks.');
    process.exit(0);
  } else {
    console.error('✗ Audit failed.');
    process.exit(1);
  }
}

main();
