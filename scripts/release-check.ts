import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Data, Effect, Result } from 'effect';
import { APP_VERSION, RAW_RELEASE_NOTES } from '../src/changelog/releases';
import {
  validateCatalogIntegrityEffect,
  type SemverPolicyError,
} from '../src/changelog/semverPolicyEffect';

class PackageJsonReadError extends Data.TaggedError('PackageJsonReadError')<{
  readonly path: string;
  readonly message: string;
}> {}

interface PackageJsonShape {
  readonly version?: unknown;
}

function readPackageVersionEffect(
  packageJsonPath: string
): Effect.Effect<string, PackageJsonReadError> {
  return Effect.try({
    try: () => {
      const raw = readFileSync(packageJsonPath, 'utf8');
      const parsed = JSON.parse(raw) as PackageJsonShape;
      if (typeof parsed.version !== 'string' || parsed.version.trim().length === 0) {
        throw new Error('Missing or invalid "version" string in package.json.');
      }
      return parsed.version;
    },
    catch: (error) =>
      new PackageJsonReadError({
        path: packageJsonPath,
        message: error instanceof Error ? error.message : 'Unable to read package.json',
      }),
  });
}

function runReleaseCheck(): Effect.Effect<
  {
    readonly latestVersion: string;
    readonly packageVersion: string;
    readonly chain: ReadonlyArray<string>;
    readonly releaseCount: number;
  },
  PackageJsonReadError | SemverPolicyError
> {
  return Effect.gen(function* () {
    const scriptDir = dirname(fileURLToPath(import.meta.url));
    const packageJsonPath = resolve(scriptDir, '../package.json');
    const packageVersion = yield* readPackageVersionEffect(packageJsonPath);

    return yield* validateCatalogIntegrityEffect({
      catalog: RAW_RELEASE_NOTES,
      appVersion: APP_VERSION,
      packageJsonVersion: packageVersion,
    });
  });
}

const result = Effect.runSync(Effect.result(runReleaseCheck()));

if (Result.isSuccess(result)) {
  const report = result.success;
  console.log(
    `✓ SemVer catalog valid: ${report.chain.join(' -> ')} (package.json: ${report.packageVersion}, ${report.releaseCount} releases)`
  );
  process.exit(0);
} else {
  const err = result.failure;
  console.error(`✗ SemVer check failed [${err._tag}]: ${err.message}`);
  process.exit(1);
}
