import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import type { ReleaseNote } from '../releaseSchema';
import { APP_VERSION, RAW_RELEASE_NOTES } from '../releases';
import {
  bumpSemverEffect,
  DuplicateReleaseItemIdError,
  inferMinimumReleaseType,
  InvalidSemverError,
  InvalidVersionProgressionError,
  NonMonotonicReleaseDateError,
  parseStrictSemverEffect,
  validateCatalogIntegrityEffect,
  VersionBumpMismatchError,
  VersionSyncError,
} from '../semverPolicyEffect';

function makeRelease(
  overrides: Partial<ReleaseNote> & Pick<ReleaseNote, 'version' | 'date' | 'releaseType' | 'items'>
): ReleaseNote {
  return {
    title: `Release ${overrides.version}`,
    ...overrides,
  };
}

describe('semverPolicyEffect', () => {
  it('bumps patch, minor, and major SemVer tags and rejects leading zeros', () => {
    expect(Effect.runSync(bumpSemverEffect('v3.1.1', 'patch'))).toBe('v3.1.2');
    expect(Effect.runSync(bumpSemverEffect('v3.1.2', 'minor'))).toBe('v3.2.0');
    expect(Effect.runSync(bumpSemverEffect('v3.2.0', 'major'))).toBe('v4.0.0');
    expect(Effect.runSync(parseStrictSemverEffect('v0.1.0'))).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
    });

    const leadingZero = Effect.runSync(Effect.result(bumpSemverEffect('v03.1.0', 'patch')));
    expect(Result.isFailure(leadingZero)).toBe(true);
    if (Result.isFailure(leadingZero)) {
      expect(leadingZero.failure).toBeInstanceOf(InvalidSemverError);
      expect(leadingZero.failure._tag).toBe('InvalidSemverError');
    }

    const leadingPatchZero = Effect.runSync(Effect.result(parseStrictSemverEffect('v3.1.01')));
    expect(Result.isFailure(leadingPatchZero)).toBe(true);
  });

  it('infers minimum releaseType from entries and breaking flag', () => {
    expect(
      inferMinimumReleaseType({
        items: [{ id: 'fix-1', tag: 'fix', summary: 'Bug fix' }],
      })
    ).toBe('patch');

    expect(
      inferMinimumReleaseType({
        items: [{ id: 'upd-1', tag: 'update', summary: 'Feature' }],
      })
    ).toBe('minor');

    expect(
      inferMinimumReleaseType({
        breaking: true,
        items: [{ id: 'fix-2', tag: 'fix', summary: 'Breaking fix' }],
      })
    ).toBe('major');
  });

  it('rejects skipped version numbers and wrong minor resets', () => {
    const skippedPatch: ReleaseNote[] = [
      makeRelease({
        version: 'v3.1.3',
        date: '2026-12-02',
        releaseType: 'patch',
        items: [{ id: 'i2', tag: 'fix', summary: 'Skipped 3.1.2' }],
      }),
      makeRelease({
        version: 'v3.1.1',
        date: '2026-12-01',
        releaseType: 'patch',
        items: [{ id: 'i1', tag: 'fix', summary: 'Base' }],
      }),
    ];

    const skippedPatchResult = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: skippedPatch,
          appVersion: 'v3.1.3',
          packageJsonVersion: '3.1.3',
        })
      )
    );
    expect(Result.isFailure(skippedPatchResult)).toBe(true);
    if (Result.isFailure(skippedPatchResult)) {
      expect(skippedPatchResult.failure).toBeInstanceOf(InvalidVersionProgressionError);
      if (skippedPatchResult.failure instanceof InvalidVersionProgressionError) {
        expect(skippedPatchResult.failure.expectedVersion).toBe('v3.1.2');
      }
    }

    const skippedMinor: ReleaseNote[] = [
      makeRelease({
        version: 'v3.3.0',
        date: '2026-12-02',
        releaseType: 'minor',
        items: [{ id: 'm2', tag: 'update', summary: 'Skipped 3.2.0' }],
      }),
      makeRelease({
        version: 'v3.1.1',
        date: '2026-12-01',
        releaseType: 'patch',
        items: [{ id: 'm1', tag: 'fix', summary: 'Base' }],
      }),
    ];

    const skippedMinorResult = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: skippedMinor,
          appVersion: 'v3.3.0',
          packageJsonVersion: '3.3.0',
        })
      )
    );
    expect(Result.isFailure(skippedMinorResult)).toBe(true);
    if (Result.isFailure(skippedMinorResult)) {
      expect(skippedMinorResult.failure).toBeInstanceOf(InvalidVersionProgressionError);
    }

    const nonZeroPatchOnMinor: ReleaseNote[] = [
      makeRelease({
        version: 'v3.2.1',
        date: '2026-12-02',
        releaseType: 'minor',
        items: [{ id: 'z2', tag: 'update', summary: 'Bad minor patch' }],
      }),
      makeRelease({
        version: 'v3.1.1',
        date: '2026-12-01',
        releaseType: 'patch',
        items: [{ id: 'z1', tag: 'fix', summary: 'Base' }],
      }),
    ];

    const badMinorResult = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: nonZeroPatchOnMinor,
          appVersion: 'v3.2.1',
          packageJsonVersion: '3.2.1',
        })
      )
    );
    expect(Result.isFailure(badMinorResult)).toBe(true);
    if (Result.isFailure(badMinorResult)) {
      expect(badMinorResult.failure).toBeInstanceOf(InvalidVersionProgressionError);
    }
  });

  it('rejects inverted release dates', () => {
    const invertedDates: ReleaseNote[] = [
      makeRelease({
        version: 'v3.1.2',
        date: '2026-11-30',
        releaseType: 'patch',
        items: [{ id: 'd2', tag: 'fix', summary: 'Earlier date than predecessor' }],
      }),
      makeRelease({
        version: 'v3.1.1',
        date: '2026-12-01',
        releaseType: 'patch',
        items: [{ id: 'd1', tag: 'fix', summary: 'Base' }],
      }),
    ];

    const result = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: invertedDates,
          appVersion: 'v3.1.2',
          packageJsonVersion: '3.1.2',
        })
      )
    );
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(NonMonotonicReleaseDateError);
    }
  });

  it('rejects duplicate item ids across different releases', () => {
    const dupAcrossReleases: ReleaseNote[] = [
      makeRelease({
        version: 'v3.1.2',
        date: '2026-12-02',
        releaseType: 'patch',
        items: [{ id: 'shared-item-id', tag: 'fix', summary: 'Second occurrence' }],
      }),
      makeRelease({
        version: 'v3.1.1',
        date: '2026-12-01',
        releaseType: 'patch',
        items: [{ id: 'shared-item-id', tag: 'fix', summary: 'First occurrence' }],
      }),
    ];

    const result = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: dupAcrossReleases,
          appVersion: 'v3.1.2',
          packageJsonVersion: '3.1.2',
        })
      )
    );
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(DuplicateReleaseItemIdError);
    }
  });

  it('rejects patch releases that contain update entries or breaking changes', () => {
    const patchWithUpdate: ReleaseNote[] = [
      makeRelease({
        version: 'v3.1.2',
        date: '2026-12-02',
        releaseType: 'patch',
        items: [{ id: 'u1', tag: 'update', summary: 'New feature under patch' }],
      }),
      makeRelease({
        version: 'v3.1.1',
        date: '2026-12-01',
        releaseType: 'patch',
        items: [{ id: 'b1', tag: 'fix', summary: 'Base' }],
      }),
    ];

    const updateResult = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: patchWithUpdate,
          appVersion: 'v3.1.2',
          packageJsonVersion: '3.1.2',
        })
      )
    );
    expect(Result.isFailure(updateResult)).toBe(true);
    if (Result.isFailure(updateResult)) {
      expect(updateResult.failure).toBeInstanceOf(VersionBumpMismatchError);
      if (updateResult.failure instanceof VersionBumpMismatchError) {
        expect(updateResult.failure.declaredType).toBe('patch');
        expect(updateResult.failure.requiredType).toBe('minor');
      }
    }

    const patchWithBreaking: ReleaseNote[] = [
      makeRelease({
        version: 'v3.1.2',
        date: '2026-12-02',
        releaseType: 'patch',
        breaking: true,
        items: [{ id: 'brk-1', tag: 'fix', summary: 'Breaking fix under patch' }],
      }),
      makeRelease({
        version: 'v3.1.1',
        date: '2026-12-01',
        releaseType: 'patch',
        items: [{ id: 'b2', tag: 'fix', summary: 'Base' }],
      }),
    ];

    const breakingResult = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: patchWithBreaking,
          appVersion: 'v3.1.2',
          packageJsonVersion: '3.1.2',
        })
      )
    );
    expect(Result.isFailure(breakingResult)).toBe(true);
    if (Result.isFailure(breakingResult)) {
      expect(breakingResult.failure).toBeInstanceOf(VersionBumpMismatchError);
      if (breakingResult.failure instanceof VersionBumpMismatchError) {
        expect(breakingResult.failure.requiredType).toBe('major');
      }
    }
  });

  it('rejects package.json / APP_VERSION / catalog mismatches and empty catalogs', () => {
    const validCatalog: ReleaseNote[] = [
      makeRelease({
        version: 'v3.2.0',
        date: '2026-12-04',
        releaseType: 'minor',
        items: [{ id: 'sync-1', tag: 'update', summary: 'Feature' }],
      }),
    ];

    const mismatchPkg = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: validCatalog,
          appVersion: 'v3.2.0',
          packageJsonVersion: '3.1.1',
        })
      )
    );
    expect(Result.isFailure(mismatchPkg)).toBe(true);
    if (Result.isFailure(mismatchPkg)) {
      expect(mismatchPkg.failure).toBeInstanceOf(VersionSyncError);
    }

    const mismatchApp = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: validCatalog,
          appVersion: 'v3.2.1',
          packageJsonVersion: '3.2.0',
        })
      )
    );
    expect(Result.isFailure(mismatchApp)).toBe(true);
    if (Result.isFailure(mismatchApp)) {
      expect(mismatchApp.failure).toBeInstanceOf(VersionSyncError);
    }

    const emptyCatalogResult = Effect.runSync(
      Effect.result(
        validateCatalogIntegrityEffect({
          catalog: [],
          appVersion: 'v3.2.0',
          packageJsonVersion: '3.2.0',
        })
      )
    );
    expect(Result.isFailure(emptyCatalogResult)).toBe(true);
    if (Result.isFailure(emptyCatalogResult)) {
      expect(emptyCatalogResult.failure).toBeInstanceOf(VersionSyncError);
    }
  });

  it('passes Live Integrity Gate against real package.json, APP_VERSION, and RAW_RELEASE_NOTES', () => {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const packageJsonPath = resolve(currentDir, '../../../package.json');
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
      readonly version: string;
    };

    const report = Effect.runSync(
      validateCatalogIntegrityEffect({
        catalog: RAW_RELEASE_NOTES,
        appVersion: APP_VERSION,
        packageJsonVersion: packageJson.version,
      })
    );

    expect(report.latestVersion).toBe(APP_VERSION);
    expect(report.packageVersion).toBe(packageJson.version);
    expect(report.releaseCount).toBe(RAW_RELEASE_NOTES.length);
    expect(report.chain[0]).toBe('v3.0.0');
    expect(report.chain[report.chain.length - 1]).toBe(APP_VERSION);
  });
});
