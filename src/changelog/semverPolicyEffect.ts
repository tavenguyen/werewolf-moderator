import { Data, Effect } from 'effect';
import {
  InvalidReleaseCatalogError,
  type ReleaseNote,
  type ReleaseType,
} from './releaseSchema';
import { loadReleaseCatalogEffect } from './releaseService';

export class InvalidSemverError extends Data.TaggedError('InvalidSemverError')<{
  readonly tag: string;
  readonly message: string;
}> {}

export class InvalidVersionProgressionError extends Data.TaggedError(
  'InvalidVersionProgressionError'
)<{
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly expectedVersion: string;
  readonly declaredType: ReleaseType;
  readonly message: string;
}> {}

export class VersionBumpMismatchError extends Data.TaggedError('VersionBumpMismatchError')<{
  readonly version: string;
  readonly declaredType: ReleaseType;
  readonly requiredType: ReleaseType;
  readonly message: string;
}> {}

export class VersionSyncError extends Data.TaggedError('VersionSyncError')<{
  readonly appVersion: string;
  readonly packageVersion: string;
  readonly latestCatalogVersion: string;
  readonly message: string;
}> {}

export class NonMonotonicReleaseDateError extends Data.TaggedError('NonMonotonicReleaseDateError')<{
  readonly olderVersion: string;
  readonly olderDate: string;
  readonly newerVersion: string;
  readonly newerDate: string;
  readonly message: string;
}> {}

export class DuplicateReleaseItemIdError extends Data.TaggedError('DuplicateReleaseItemIdError')<{
  readonly itemId: string;
  readonly firstVersion: string;
  readonly duplicateVersion: string;
  readonly message: string;
}> {}

export type SemverPolicyError =
  | InvalidReleaseCatalogError
  | InvalidSemverError
  | InvalidVersionProgressionError
  | VersionBumpMismatchError
  | VersionSyncError
  | NonMonotonicReleaseDateError
  | DuplicateReleaseItemIdError;

export interface ParsedStrictSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

const STRICT_STABLE_SEMVER_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const RELEASE_TYPE_RANK: Readonly<Record<ReleaseType, number>> = {
  patch: 0,
  minor: 1,
  major: 2,
};

/**
 * Parses a strict stable SemVer tag (`vX.Y.Z` without leading zeros or prerelease suffixes).
 */
export function parseStrictSemverEffect(
  tag: string
): Effect.Effect<ParsedStrictSemver, InvalidSemverError> {
  const match = STRICT_STABLE_SEMVER_PATTERN.exec(tag);
  if (!match) {
    return Effect.fail(
      new InvalidSemverError({
        tag,
        message: `Invalid strict SemVer tag "${tag}". Expected format vMAJOR.MINOR.PATCH without leading zeros.`,
      })
    );
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return Effect.fail(
      new InvalidSemverError({
        tag,
        message: `SemVer numbers out of safe integer range: "${tag}".`,
      })
    );
  }

  return Effect.succeed({ major, minor, patch });
}

/**
 * Computes the next SemVer tag for a given bump type (`patch`, `minor`, or `major`).
 */
export function bumpSemverEffect(
  currentTag: string,
  bumpType: ReleaseType
): Effect.Effect<string, InvalidSemverError> {
  return parseStrictSemverEffect(currentTag).pipe(
    Effect.map(({ major, minor, patch }) => {
      switch (bumpType) {
        case 'major':
          return `v${major + 1}.0.0`;
        case 'minor':
          return `v${major}.${minor + 1}.0`;
        case 'patch':
          return `v${major}.${minor}.${patch + 1}`;
      }
    })
  );
}

/**
 * Infers the minimum required releaseType from a release's entries and breaking flag.
 */
export function inferMinimumReleaseType(
  release: Pick<ReleaseNote, 'items' | 'breaking'>
): ReleaseType {
  if (release.breaking === true) {
    return 'major';
  }
  if (release.items.some((item) => item.tag === 'update')) {
    return 'minor';
  }
  return 'patch';
}

/**
 * Validates that a release's declared `releaseType` is at least as high as its content requires.
 */
export function validateReleaseTypeMatchesContentEffect(
  release: ReleaseNote
): Effect.Effect<void, VersionBumpMismatchError> {
  const requiredType = inferMinimumReleaseType(release);
  if (RELEASE_TYPE_RANK[release.releaseType] < RELEASE_TYPE_RANK[requiredType]) {
    return Effect.fail(
      new VersionBumpMismatchError({
        version: release.version,
        declaredType: release.releaseType,
        requiredType,
        message: `Release ${release.version} declares "${release.releaseType}" but its content requires at least "${requiredType}".`,
      })
    );
  }
  return Effect.void;
}

/**
 * Validates version progression and monotonic ISO date from an older release to the next newer release.
 */
export function validateVersionTransitionEffect(
  older: ReleaseNote,
  newer: ReleaseNote
): Effect.Effect<
  void,
  InvalidSemverError | InvalidVersionProgressionError | NonMonotonicReleaseDateError
> {
  return Effect.gen(function* () {
    const expectedVersion = yield* bumpSemverEffect(older.version, newer.releaseType);
    if (newer.version !== expectedVersion) {
      return yield* Effect.fail(
        new InvalidVersionProgressionError({
          fromVersion: older.version,
          toVersion: newer.version,
          expectedVersion,
          declaredType: newer.releaseType,
          message: `Invalid SemVer transition ${older.version} -> ${newer.version} for declared type "${newer.releaseType}" (expected ${expectedVersion}).`,
        })
      );
    }

    if (newer.date < older.date) {
      return yield* Effect.fail(
        new NonMonotonicReleaseDateError({
          olderVersion: older.version,
          olderDate: older.date,
          newerVersion: newer.version,
          newerDate: newer.date,
          message: `Release ${newer.version} (${newer.date}) has an earlier date than ${older.version} (${older.date}).`,
        })
      );
    }
  });
}

/**
 * Validates full catalog integrity: schema, sync with APP_VERSION & package.json,
 * global item ID uniqueness, content-to-releaseType alignment, and contiguous SemVer chain.
 */
export function validateCatalogIntegrityEffect(input: {
  readonly catalog: unknown;
  readonly appVersion: string;
  readonly packageJsonVersion: string;
}): Effect.Effect<
  {
    readonly latestVersion: string;
    readonly packageVersion: string;
    readonly chain: ReadonlyArray<string>;
    readonly releaseCount: number;
  },
  SemverPolicyError
> {
  return Effect.gen(function* () {
    const sortedDesc = yield* loadReleaseCatalogEffect(input.catalog);
    if (sortedDesc.length === 0) {
      return yield* Effect.fail(
        new VersionSyncError({
          appVersion: input.appVersion,
          packageVersion: input.packageJsonVersion,
          latestCatalogVersion: '',
          message: 'Release catalog cannot be empty.',
        })
      );
    }

    const latestCatalogVersion = sortedDesc[0]!.version;
    const expectedPackageVersion = input.appVersion.replace(/^v/, '');
    if (
      latestCatalogVersion !== input.appVersion ||
      input.packageJsonVersion !== expectedPackageVersion
    ) {
      return yield* Effect.fail(
        new VersionSyncError({
          appVersion: input.appVersion,
          packageVersion: input.packageJsonVersion,
          latestCatalogVersion,
          message: `Version mismatch: catalog=${latestCatalogVersion}, APP_VERSION=${input.appVersion}, package.json=${input.packageJsonVersion}.`,
        })
      );
    }

    // Oldest -> newest chronological chain
    const ascending = [...sortedDesc].reverse();

    const seenItemIds = new Map<string, string>();
    for (const release of ascending) {
      for (const item of release.items) {
        const firstVersion = seenItemIds.get(item.id);
        if (firstVersion !== undefined) {
          return yield* Effect.fail(
            new DuplicateReleaseItemIdError({
              itemId: item.id,
              firstVersion,
              duplicateVersion: release.version,
              message: `Duplicate release item id "${item.id}" in ${firstVersion} and ${release.version}.`,
            })
          );
        }
        seenItemIds.set(item.id, release.version);
      }

      yield* validateReleaseTypeMatchesContentEffect(release);
    }

    yield* parseStrictSemverEffect(ascending[0]!.version);
    for (let i = 1; i < ascending.length; i++) {
      yield* validateVersionTransitionEffect(ascending[i - 1]!, ascending[i]!);
    }

    return {
      latestVersion: latestCatalogVersion,
      packageVersion: input.packageJsonVersion,
      chain: ascending.map((r) => r.version),
      releaseCount: ascending.length,
    };
  });
}
