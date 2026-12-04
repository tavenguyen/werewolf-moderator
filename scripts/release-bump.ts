import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Data, Effect, Result } from 'effect';
import {
  ISO_DATE_PATTERN,
  RELEASE_TAGS,
  RELEASE_TYPES,
  type ReleaseNote,
  type ReleaseTag,
  type ReleaseType,
} from '../src/changelog/releaseSchema';
import { APP_VERSION, RAW_RELEASE_NOTES } from '../src/changelog/releases';
import {
  bumpSemverEffect,
  validateCatalogIntegrityEffect,
  type SemverPolicyError,
} from '../src/changelog/semverPolicyEffect';

class CliUsageError extends Data.TaggedError('CliUsageError')<{
  readonly message: string;
}> {}

class ReleaseFileError extends Data.TaggedError('ReleaseFileError')<{
  readonly path: string;
  readonly message: string;
}> {}

interface BumpCliOptions {
  readonly bumpType: ReleaseType;
  readonly title: string;
  readonly tag: ReleaseTag;
  readonly summary: string;
  readonly date: string;
  readonly dryRun: boolean;
}

const USAGE_TEXT = [
  'Usage:',
  '  bun scripts/release-bump.ts <patch|minor|major> --title "Tiêu đề" [--tag <fix|update|audio|ux|balance|security>] [--summary "Mô tả thay đổi"] [--date YYYY-MM-DD] [--dry-run]',
].join('\n');

function getTodayLocalIsoDate(): string {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isValidCalendarDate(isoDate: string): boolean {
  if (!ISO_DATE_PATTERN.test(isoDate)) {
    return false;
  }
  const [y, m, d] = isoDate.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) {
    return false;
  }
  const utc = new Date(Date.UTC(y, m - 1, d));
  return utc.getUTCFullYear() === y && utc.getUTCMonth() === m - 1 && utc.getUTCDate() === d;
}

function parseReleaseType(value: string): ReleaseType | null {
  return (RELEASE_TYPES as ReadonlyArray<string>).includes(value) ? (value as ReleaseType) : null;
}

function parseReleaseTag(value: string): ReleaseTag | null {
  return (RELEASE_TAGS as ReadonlyArray<string>).includes(value) ? (value as ReleaseTag) : null;
}

function parseCliArgsEffect(
  rawArgs: ReadonlyArray<string>
): Effect.Effect<BumpCliOptions, CliUsageError> {
  return Effect.gen(function* () {
    const args = rawArgs.filter((arg, index) => !(arg === '--' && index === 0));
    if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
      return yield* Effect.fail(new CliUsageError({ message: USAGE_TEXT }));
    }

    let bumpTypeRaw: string | undefined;
    let title: string | undefined;
    let tagRaw: string | undefined;
    let summary: string | undefined;
    let dateRaw: string | undefined;
    let dryRun = false;

    const readFlagValue = (
      flagName: string,
      inlineValue: string | undefined,
      indexRef: { value: number }
    ): Effect.Effect<string, CliUsageError> => {
      if (inlineValue !== undefined) {
        return Effect.succeed(inlineValue);
      }
      const next = args[indexRef.value + 1];
      if (next === undefined || next.startsWith('--')) {
        return Effect.fail(
          new CliUsageError({
            message: `Flag ${flagName} requires a value.\n${USAGE_TEXT}`,
          })
        );
      }
      indexRef.value += 1;
      return Effect.succeed(next);
    };

    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === '--') {
        continue;
      }
      if (arg === '--dry-run') {
        dryRun = true;
        continue;
      }

      if (arg.startsWith('--')) {
        const eqIdx = arg.indexOf('=');
        const flagName = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
        const inlineValue = eqIdx === -1 ? undefined : arg.slice(eqIdx + 1);
        const indexRef = { value: i };

        if (flagName === '--title') {
          title = yield* readFlagValue(flagName, inlineValue, indexRef);
        } else if (flagName === '--tag') {
          tagRaw = yield* readFlagValue(flagName, inlineValue, indexRef);
        } else if (flagName === '--summary') {
          summary = yield* readFlagValue(flagName, inlineValue, indexRef);
        } else if (flagName === '--date') {
          dateRaw = yield* readFlagValue(flagName, inlineValue, indexRef);
        } else {
          return yield* Effect.fail(
            new CliUsageError({
              message: `Unknown option "${flagName}".\n${USAGE_TEXT}`,
            })
          );
        }
        i = indexRef.value;
        continue;
      }

      if (bumpTypeRaw === undefined) {
        bumpTypeRaw = arg;
      } else {
        return yield* Effect.fail(
          new CliUsageError({
            message: `Unexpected positional argument "${arg}".\n${USAGE_TEXT}`,
          })
        );
      }
    }

    if (bumpTypeRaw === undefined) {
      return yield* Effect.fail(
        new CliUsageError({
          message: `Missing bump type (<patch|minor|major>).\n${USAGE_TEXT}`,
        })
      );
    }

    const bumpType = parseReleaseType(bumpTypeRaw);
    if (!bumpType) {
      return yield* Effect.fail(
        new CliUsageError({
          message: `Invalid bump type "${bumpTypeRaw}". Expected one of: patch, minor, major.\n${USAGE_TEXT}`,
        })
      );
    }

    const normalizedTitle = title?.trim() ?? '';
    if (normalizedTitle.length === 0) {
      return yield* Effect.fail(
        new CliUsageError({
          message: `Missing or empty --title.\n${USAGE_TEXT}`,
        })
      );
    }

    const resolvedTag: ReleaseTag =
      tagRaw !== undefined
        ? (() => {
            const parsed = parseReleaseTag(tagRaw);
            return parsed ?? ('__INVALID__' as ReleaseTag);
          })()
        : bumpType === 'patch'
          ? 'fix'
          : 'update';

    if ((resolvedTag as string) === '__INVALID__') {
      return yield* Effect.fail(
        new CliUsageError({
          message: `Invalid --tag "${tagRaw}". Expected one of: ${RELEASE_TAGS.join(', ')}.`,
        })
      );
    }

    const normalizedSummary = (summary ?? normalizedTitle).trim();
    if (normalizedSummary.length === 0) {
      return yield* Effect.fail(
        new CliUsageError({
          message: '--summary cannot be blank when provided.',
        })
      );
    }

    const resolvedDate = dateRaw?.trim() ?? getTodayLocalIsoDate();
    if (!isValidCalendarDate(resolvedDate)) {
      return yield* Effect.fail(
        new CliUsageError({
          message: `Invalid --date "${resolvedDate}". Expected valid calendar date YYYY-MM-DD.`,
        })
      );
    }

    return {
      bumpType,
      title: normalizedTitle,
      tag: resolvedTag,
      summary: normalizedSummary,
      date: resolvedDate,
      dryRun,
    };
  });
}

function formatSingleQuotedTsString(value: string): string {
  const escaped = value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `'${escaped}'`;
}

function formatReleaseNoteBlock(release: ReleaseNote, eol: string): string {
  const lines: string[] = [
    '  {',
    `    version: ${formatSingleQuotedTsString(release.version)},`,
    `    releaseType: ${formatSingleQuotedTsString(release.releaseType)},`,
    `    date: ${formatSingleQuotedTsString(release.date)},`,
    `    title: ${formatSingleQuotedTsString(release.title)},`,
  ];

  if (release.breaking === true) {
    lines.push('    breaking: true,');
  }

  lines.push('    items: [');
  for (const item of release.items) {
    lines.push('      {');
    lines.push(`        id: ${formatSingleQuotedTsString(item.id)},`);
    lines.push(`        tag: ${formatSingleQuotedTsString(item.tag)},`);
    lines.push(`        summary: ${formatSingleQuotedTsString(item.summary)},`);
    lines.push('      },');
  }
  lines.push('    ],');
  lines.push('  },');

  return lines.join(eol);
}

function buildUpdatedPackageJsonEffect(
  rawPackageJson: string,
  filePath: string,
  expectedCurrentVersion: string,
  nextPkgVersion: string
): Effect.Effect<string, ReleaseFileError> {
  return Effect.try({
    try: () => {
      const versionFieldPattern = /("version"\s*:\s*)"([^"]*)"/;
      const match = versionFieldPattern.exec(rawPackageJson);
      if (!match || match[2] !== expectedCurrentVersion) {
        throw new Error(
          `Could not locate matching "version": "${expectedCurrentVersion}" field in package.json.`
        );
      }
      const updated = rawPackageJson.replace(versionFieldPattern, `$1"${nextPkgVersion}"`);
      const reparsed = JSON.parse(updated) as { readonly version?: unknown };
      if (reparsed.version !== nextPkgVersion) {
        throw new Error('Verification parse of updated package.json failed.');
      }
      return updated;
    },
    catch: (error) =>
      new ReleaseFileError({
        path: filePath,
        message: error instanceof Error ? error.message : 'Failed to update package.json content.',
      }),
  });
}

function buildUpdatedReleasesTsEffect(
  rawReleasesTs: string,
  filePath: string,
  currentAppVersion: string,
  newRelease: ReleaseNote
): Effect.Effect<string, ReleaseFileError> {
  return Effect.try({
    try: () => {
      const eol = rawReleasesTs.includes('\r\n') ? '\r\n' : '\n';
      const appVersionPattern = /(export const APP_VERSION\s*=\s*)'([^']*)'(\s*as const;)/;
      const appMatch = appVersionPattern.exec(rawReleasesTs);
      if (!appMatch || appMatch[2] !== currentAppVersion) {
        throw new Error(
          `Could not locate APP_VERSION = '${currentAppVersion}' as const; in releases.ts.`
        );
      }

      const arrayStartPattern =
        /(export const RAW_RELEASE_NOTES:\s*ReadonlyArray<ReleaseNote>\s*=\s*\[\r?\n)/;
      if (!arrayStartPattern.test(rawReleasesTs)) {
        throw new Error('Could not locate RAW_RELEASE_NOTES array declaration in releases.ts.');
      }

      const block = formatReleaseNoteBlock(newRelease, eol);
      const withUpdatedVersion = rawReleasesTs.replace(
        appVersionPattern,
        `$1'${newRelease.version}'$3`
      );
      return withUpdatedVersion.replace(arrayStartPattern, `$1${block}${eol}`);
    },
    catch: (error) =>
      new ReleaseFileError({
        path: filePath,
        message: error instanceof Error ? error.message : 'Failed to update releases.ts content.',
      }),
  });
}

function runReleaseBump(): Effect.Effect<
  {
    readonly previousVersion: string;
    readonly nextVersion: string;
    readonly previousPkgVersion: string;
    readonly nextPkgVersion: string;
    readonly newRelease: ReleaseNote;
    readonly dryRun: boolean;
  },
  CliUsageError | ReleaseFileError | SemverPolicyError
> {
  return Effect.gen(function* () {
    const cli = yield* parseCliArgsEffect(process.argv.slice(2));

    const scriptDir = dirname(fileURLToPath(import.meta.url));
    const packageJsonPath = resolve(scriptDir, '../package.json');
    const releasesTsPath = resolve(scriptDir, '../src/changelog/releases.ts');

    const rawPackageJson = yield* Effect.try({
      try: () => readFileSync(packageJsonPath, 'utf8'),
      catch: (error) =>
        new ReleaseFileError({
          path: packageJsonPath,
          message: error instanceof Error ? error.message : 'Cannot read package.json.',
        }),
    });

    const parsedPkg = yield* Effect.try({
      try: () => JSON.parse(rawPackageJson) as { readonly version?: unknown },
      catch: (error) =>
        new ReleaseFileError({
          path: packageJsonPath,
          message: error instanceof Error ? error.message : 'Invalid JSON in package.json.',
        }),
    });

    if (typeof parsedPkg.version !== 'string' || parsedPkg.version.trim().length === 0) {
      return yield* Effect.fail(
        new ReleaseFileError({
          path: packageJsonPath,
          message: 'Missing valid "version" string in package.json.',
        })
      );
    }
    const currentPkgVersion = parsedPkg.version;

    // 1. Pre-check existing catalog integrity before bumping
    yield* validateCatalogIntegrityEffect({
      catalog: RAW_RELEASE_NOTES,
      appVersion: APP_VERSION,
      packageJsonVersion: currentPkgVersion,
    });

    // 2. Compute next SemVer tag & package.json version
    const nextVersion = yield* bumpSemverEffect(APP_VERSION, cli.bumpType);
    const nextPkgVersion = nextVersion.slice(1);
    const itemIdPrefix = nextVersion.replaceAll('.', '');

    const newRelease: ReleaseNote = {
      version: nextVersion,
      releaseType: cli.bumpType,
      date: cli.date,
      title: cli.title,
      ...(cli.bumpType === 'major' ? { breaking: true } : {}),
      items: [
        {
          id: `${itemIdPrefix}-change-1`,
          tag: cli.tag,
          summary: cli.summary,
        },
      ],
    };

    // 3. Validate candidate catalog in-memory before touching disk
    yield* validateCatalogIntegrityEffect({
      catalog: [newRelease, ...RAW_RELEASE_NOTES],
      appVersion: nextVersion,
      packageJsonVersion: nextPkgVersion,
    });

    const rawReleasesTs = yield* Effect.try({
      try: () => readFileSync(releasesTsPath, 'utf8'),
      catch: (error) =>
        new ReleaseFileError({
          path: releasesTsPath,
          message: error instanceof Error ? error.message : 'Cannot read src/changelog/releases.ts.',
        }),
    });

    const updatedPackageJson = yield* buildUpdatedPackageJsonEffect(
      rawPackageJson,
      packageJsonPath,
      currentPkgVersion,
      nextPkgVersion
    );
    const updatedReleasesTs = yield* buildUpdatedReleasesTsEffect(
      rawReleasesTs,
      releasesTsPath,
      APP_VERSION,
      newRelease
    );

    if (!cli.dryRun) {
      yield* Effect.try({
        try: () => {
          writeFileSync(packageJsonPath, updatedPackageJson, 'utf8');
          try {
            writeFileSync(releasesTsPath, updatedReleasesTs, 'utf8');
          } catch (writeReleasesError) {
            // Best-effort rollback of package.json to keep the two files consistent
            writeFileSync(packageJsonPath, rawPackageJson, 'utf8');
            throw writeReleasesError;
          }
        },
        catch: (error) =>
          new ReleaseFileError({
            path: releasesTsPath,
            message:
              error instanceof Error
                ? `Failed writing release files: ${error.message}`
                : 'Failed writing release files.',
          }),
      });
    }

    return {
      previousVersion: APP_VERSION,
      nextVersion,
      previousPkgVersion: currentPkgVersion,
      nextPkgVersion,
      newRelease,
      dryRun: cli.dryRun,
    };
  });
}

const result = Effect.runSync(Effect.result(runReleaseBump()));

if (Result.isSuccess(result)) {
  const out = result.success;
  const tagCommand = `git tag -a ${out.nextVersion} -m "Release ${out.nextVersion}"`;
  if (out.dryRun) {
    console.log(`[DRY RUN] No files were modified.`);
    console.log(`Version bump : ${out.previousVersion} -> ${out.nextVersion}`);
    console.log(`package.json : "${out.previousPkgVersion}" -> "${out.nextPkgVersion}"`);
    console.log(`Generated entry:\n${formatReleaseNoteBlock(out.newRelease, '\n')}`);
    console.log(`Suggested post-merge tag command:\n  ${tagCommand}`);
  } else {
    console.log(
      `✓ Bumped release ${out.previousVersion} -> ${out.nextVersion} (package.json: ${out.nextPkgVersion})`
    );
    console.log(`  Updated package.json and src/changelog/releases.ts`);
    console.log(`Next steps:`);
    console.log(`  1. bun run release:check`);
    console.log(`  2. ${tagCommand}`);
  }
  process.exit(0);
} else {
  const err = result.failure;
  console.error(`✗ Release bump failed [${err._tag}]: ${err.message}`);
  process.exit(1);
}
