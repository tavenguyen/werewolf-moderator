import { Effect, Result, Schema } from 'effect';
import {
  InvalidReleaseCatalogError,
  ReleaseCatalogSchema,
  ReleaseStorageError,
  SeenReleaseStorageSchema,
  SemverTagSchema,
  type ReleaseEntry,
  type ReleaseFilterTag,
  type ReleaseNote,
  type SeenReleaseStorage,
} from './releaseSchema';
import { APP_VERSION, RAW_RELEASE_NOTES } from './releases';

export const SEEN_RELEASE_STORAGE_KEY = 'werewolf_seen_release_v1';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface ReleaseNotificationState {
  readonly latestVersion: string;
  readonly seenVersion: string | null;
  readonly hasUnread: boolean;
  readonly unreadReleaseCount: number;
}

interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: ReadonlyArray<string>;
}

const SEMVER_PARSE_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const SeenReleaseJsonSchema = Schema.fromJsonString(SeenReleaseStorageSchema);

let memorySeenVersion: string | null = null;

/** Resets the in-memory seen-version fallback (for unit test isolation). */
export function resetMemorySeenVersionForTests(): void {
  memorySeenVersion = null;
}

function parseSemver(input: string): ParsedSemver | null {
  const match = SEMVER_PARSE_PATTERN.exec(input.trim());
  if (!match) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }

  const prerelease = match[4] ? match[4].split('.') : [];
  return { major, minor, patch, prerelease };
}

function comparePrereleasePart(a: string, b: string): number {
  const aNum = /^\d+$/.test(a);
  const bNum = /^\d+$/.test(b);
  if (aNum && bNum) {
    const diff = Number(a) - Number(b);
    return diff === 0 ? 0 : diff > 0 ? 1 : -1;
  }
  if (aNum !== bNum) {
    // Semver 2.0.0: numeric identifiers always have lower precedence than non-numeric.
    return aNum ? -1 : 1;
  }
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Compares two semver strings (`vX.Y.Z[-pre]`).
 * Returns > 0 if `a > b`, < 0 if `a < b`, and 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return a === b ? 0 : a < b ? -1 : 1;
  if (!pa) return -1;
  if (!pb) return 1;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const partA = pa.prerelease[i];
    const partB = pb.prerelease[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    const cmp = comparePrereleasePart(partA, partB);
    if (cmp !== 0) return cmp;
  }

  return 0;
}

function resolveStorage(storage?: KeyValueStorage): KeyValueStorage | undefined {
  if (storage) return storage;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function validateUniqueReleases(
  releases: ReadonlyArray<ReleaseNote>
): Effect.Effect<ReadonlyArray<ReleaseNote>, InvalidReleaseCatalogError> {
  const seenVersions = new Set<string>();
  for (const release of releases) {
    if (seenVersions.has(release.version)) {
      return Effect.fail(
        new InvalidReleaseCatalogError({
          message: `Duplicate release version: ${release.version}`,
        })
      );
    }
    seenVersions.add(release.version);

    const seenItemIds = new Set<string>();
    for (const item of release.items) {
      if (seenItemIds.has(item.id)) {
        return Effect.fail(
          new InvalidReleaseCatalogError({
            message: `Duplicate release item id "${item.id}" in version ${release.version}`,
          })
        );
      }
      seenItemIds.add(item.id);
    }
  }

  const sorted = [...releases].sort((a, b) => compareSemver(b.version, a.version));
  return Effect.succeed(sorted);
}

/**
 * Validates and sorts a release catalog descending by semver.
 */
export function loadReleaseCatalogEffect(
  raw: unknown
): Effect.Effect<ReadonlyArray<ReleaseNote>, InvalidReleaseCatalogError> {
  return Schema.decodeUnknownEffect(ReleaseCatalogSchema)(raw).pipe(
    Effect.mapError(
      (cause) =>
        new InvalidReleaseCatalogError({
          message: 'Release catalog failed schema validation',
          cause,
        })
    ),
    Effect.flatMap(validateUniqueReleases)
  );
}

function readSeenVersionFromStorageEffect(
  storage: KeyValueStorage
): Effect.Effect<string | null, ReleaseStorageError> {
  return Effect.try({
    try: () => storage.getItem(SEEN_RELEASE_STORAGE_KEY),
    catch: (cause) =>
      new ReleaseStorageError({
        operation: 'read',
        message: 'Failed to read seen release state from storage',
        cause,
      }),
  }).pipe(
    Effect.flatMap((raw) => {
      if (raw === null) {
        return Effect.succeed(null);
      }
      return Schema.decodeUnknownEffect(SeenReleaseJsonSchema)(raw).pipe(
        Effect.map((decoded) => decoded.seenVersion),
        Effect.mapError(
          (cause) =>
            new ReleaseStorageError({
              operation: 'read',
              message: 'Corrupt seen release payload in storage',
              cause,
            })
        )
      );
    })
  );
}

/**
 * Resolves unread release notification state without failing.
 * Falls back to in-memory tracking if storage is missing, throws, or contains corrupt data.
 */
export function getReleaseNotificationStateEffect(
  catalog: ReadonlyArray<ReleaseNote>,
  storage?: KeyValueStorage
): Effect.Effect<ReleaseNotificationState> {
  return Effect.gen(function* () {
    const resolvedStorage = resolveStorage(storage);
    let seenVersion: string | null = memorySeenVersion;

    if (resolvedStorage) {
      const readResult = yield* Effect.result(readSeenVersionFromStorageEffect(resolvedStorage));
      if (Result.isSuccess(readResult)) {
        if (readResult.success !== null || storage !== undefined) {
          seenVersion = readResult.success;
        }
      }
    }

    if (catalog.length === 0) {
      return {
        latestVersion: APP_VERSION,
        seenVersion,
        hasUnread: false,
        unreadReleaseCount: 0,
      };
    }

    let latestVersion = catalog[0]!.version;
    for (let i = 1; i < catalog.length; i++) {
      const candidate = catalog[i]!.version;
      if (compareSemver(candidate, latestVersion) > 0) {
        latestVersion = candidate;
      }
    }

    if (seenVersion === null) {
      return {
        latestVersion,
        seenVersion: null,
        hasUnread: true,
        unreadReleaseCount: catalog.length,
      };
    }

    const unreadReleaseCount = catalog.filter(
      (release) => compareSemver(release.version, seenVersion) > 0
    ).length;

    return {
      latestVersion,
      seenVersion,
      hasUnread: unreadReleaseCount > 0,
      unreadReleaseCount,
    };
  });
}

/**
 * Marks a validated semver release as seen in memory and persistent storage (when available).
 */
export function markReleaseSeenEffect(
  version: string,
  storage?: KeyValueStorage,
  nowFn: () => number = () => Date.now()
): Effect.Effect<void, ReleaseStorageError | InvalidReleaseCatalogError> {
  return Effect.gen(function* () {
    const validVersion = yield* Schema.decodeUnknownEffect(SemverTagSchema)(version).pipe(
      Effect.mapError(
        (cause) =>
          new InvalidReleaseCatalogError({
            message: `Invalid semver tag: "${version}"`,
            cause,
          })
      )
    );

    const timestamp = nowFn();
    const seenAt = Number.isFinite(timestamp) ? timestamp : Date.now();
    const payload: SeenReleaseStorage = {
      seenVersion: validVersion,
      seenAt,
    };

    memorySeenVersion = validVersion;

    const resolvedStorage = resolveStorage(storage);
    if (!resolvedStorage) {
      return;
    }

    yield* Effect.try({
      try: () => {
        resolvedStorage.setItem(SEEN_RELEASE_STORAGE_KEY, JSON.stringify(payload));
      },
      catch: (cause) =>
        new ReleaseStorageError({
          operation: 'write',
          message: 'Failed to persist seen release version to storage',
          cause,
        }),
    });
  });
}

/**
 * Filters releases and their entries by tag while preserving non-empty release invariants.
 */
export function filterReleasesByTagEffect(
  releases: ReadonlyArray<ReleaseNote>,
  filter: ReleaseFilterTag
): Effect.Effect<ReadonlyArray<ReleaseNote>> {
  if (filter === 'all') {
    return Effect.succeed(releases);
  }

  const filtered: ReleaseNote[] = [];
  for (const release of releases) {
    const matching = release.items.filter((item) => item.tag === filter);
    if (matching.length > 0) {
      const [first, ...rest] = matching as [ReleaseEntry, ...ReleaseEntry[]];
      filtered.push({
        ...release,
        items: [first, ...rest],
      });
    }
  }
  return Effect.succeed(filtered);
}

export function getValidatedReleaseCatalog(
  raw: unknown = RAW_RELEASE_NOTES
): ReadonlyArray<ReleaseNote> {
  return Effect.runSync(loadReleaseCatalogEffect(raw));
}

export function getReleaseNotificationState(
  catalog: ReadonlyArray<ReleaseNote>,
  storage?: KeyValueStorage
): ReleaseNotificationState {
  return Effect.runSync(getReleaseNotificationStateEffect(catalog, storage));
}

export function markReleaseSeenSafe(
  version: string,
  storage?: KeyValueStorage,
  nowFn?: () => number
):
  | { readonly ok: true }
  | { readonly ok: false; readonly error: ReleaseStorageError | InvalidReleaseCatalogError } {
  const result = Effect.runSync(Effect.result(markReleaseSeenEffect(version, storage, nowFn)));
  if (Result.isSuccess(result)) {
    return { ok: true };
  }
  return { ok: false, error: result.failure };
}

export function filterReleasesByTag(
  releases: ReadonlyArray<ReleaseNote>,
  filter: ReleaseFilterTag
): ReadonlyArray<ReleaseNote> {
  return Effect.runSync(filterReleasesByTagEffect(releases, filter));
}
