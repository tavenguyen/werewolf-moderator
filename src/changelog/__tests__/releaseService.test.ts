import { beforeEach, describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import {
  APP_VERSION,
  RAW_RELEASE_NOTES,
} from '../releases';
import {
  InvalidReleaseCatalogError,
  ReleaseStorageError,
  type ReleaseNote,
} from '../releaseSchema';
import {
  SEEN_RELEASE_STORAGE_KEY,
  compareSemver,
  filterReleasesByTag,
  getReleaseNotificationState,
  getValidatedReleaseCatalog,
  loadReleaseCatalogEffect,
  markReleaseSeenEffect,
  markReleaseSeenSafe,
  resetMemorySeenVersionForTests,
  type KeyValueStorage,
} from '../releaseService';

function createMemoryStorage(initial: Record<string, string> = {}): KeyValueStorage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('releaseService', () => {
  beforeEach(() => {
    resetMemorySeenVersionForTests();
  });

  it('validates RAW_RELEASE_NOTES and includes APP_VERSION as latest', () => {
    const catalog = getValidatedReleaseCatalog(RAW_RELEASE_NOTES);
    expect(catalog.length).toBe(RAW_RELEASE_NOTES.length);
    expect(catalog[0]?.version).toBe(APP_VERSION);
  });

  it('compares semver strings accurately including prereleases and multi-digit segments', () => {
    expect(compareSemver('v3.10.0', 'v3.2.0')).toBeGreaterThan(0);
    expect(compareSemver('v3.1.1', 'v3.1.0')).toBeGreaterThan(0);
    expect(compareSemver('v3.1.1', 'v3.1.1')).toBe(0);
    expect(compareSemver('v3.1.1', 'v3.1.1-rc.1')).toBeGreaterThan(0);
    expect(compareSemver('v3.1.1-rc.10', 'v3.1.1-rc.2')).toBeGreaterThan(0);
    expect(compareSemver('v3.1.1-alpha', 'v3.1.1-1')).toBeGreaterThan(0);
    expect(compareSemver('not-a-version', 'v1.0.0')).toBeLessThan(0);
  });

  it('sorts valid catalogs descending by semver and rejects invalid schemas or duplicates', () => {
    const unsorted: ReleaseNote[] = [
      {
        version: 'v1.0.0',
        date: '2026-01-01',
        title: 'Old',
        releaseType: 'major',
        items: [{ id: 'a1', tag: 'fix', summary: 'Old fix' }],
      },
      {
        version: 'v2.0.0',
        date: '2026-02-01',
        title: 'New',
        releaseType: 'major',
        items: [{ id: 'b1', tag: 'update', summary: 'New feature' }],
      },
    ];

    const sorted = Effect.runSync(loadReleaseCatalogEffect(unsorted));
    expect(sorted.map((r) => r.version)).toEqual(['v2.0.0', 'v1.0.0']);

    const dupVersionResult = Effect.runSync(
      Effect.result(
        loadReleaseCatalogEffect([
          ...unsorted,
          {
            version: 'v2.0.0',
            date: '2026-02-02',
            title: 'Duplicate',
            releaseType: 'patch',
            items: [{ id: 'c1', tag: 'ux', summary: 'Dup' }],
          },
        ])
      )
    );
    expect(Result.isFailure(dupVersionResult)).toBe(true);
    if (Result.isFailure(dupVersionResult)) {
      expect(dupVersionResult.failure).toBeInstanceOf(InvalidReleaseCatalogError);
    }

    const dupItemResult = Effect.runSync(
      Effect.result(
        loadReleaseCatalogEffect([
          {
            version: 'v1.2.0',
            date: '2026-02-02',
            title: 'Dup items',
            releaseType: 'minor',
            items: [
              { id: 'same-id', tag: 'ux', summary: 'One' },
              { id: 'same-id', tag: 'fix', summary: 'Two' },
            ],
          },
        ])
      )
    );
    expect(Result.isFailure(dupItemResult)).toBe(true);

    const invalidSemverResult = Effect.runSync(
      Effect.result(
        loadReleaseCatalogEffect([
          {
            version: '3.1.1',
            date: '2026-02-02',
            title: 'Missing v prefix',
            releaseType: 'patch',
            items: [{ id: 'x1', tag: 'ux', summary: 'One' }],
          },
        ])
      )
    );
    expect(Result.isFailure(invalidSemverResult)).toBe(true);
  });

  it('tracks unread notifications, handles markReleaseSeen, and recovers from corrupt/throwing storage', () => {
    const catalog = getValidatedReleaseCatalog();
    const storage = createMemoryStorage();

    // Never seen before
    const initial = getReleaseNotificationState(catalog, storage);
    expect(initial).toEqual({
      latestVersion: APP_VERSION,
      seenVersion: null,
      hasUnread: true,
      unreadReleaseCount: catalog.length,
    });

    // Seen older version v3.0.0 -> all newer releases unread
    const oldSave = markReleaseSeenSafe('v3.0.0', storage, () => 1700000000000);
    expect(oldSave).toEqual({ ok: true });
    const afterOld = getReleaseNotificationState(catalog, storage);
    expect(afterOld).toEqual({
      latestVersion: APP_VERSION,
      seenVersion: 'v3.0.0',
      hasUnread: true,
      unreadReleaseCount: catalog.length - 1,
    });

    // Mark latest seen -> no unread
    const latestSave = markReleaseSeenSafe(APP_VERSION, storage, () => 1700000001000);
    expect(latestSave).toEqual({ ok: true });
    expect(getReleaseNotificationState(catalog, storage)).toEqual({
      latestVersion: APP_VERSION,
      seenVersion: APP_VERSION,
      hasUnread: false,
      unreadReleaseCount: 0,
    });

    // Corrupt JSON in storage falls back gracefully without throwing
    resetMemorySeenVersionForTests();
    const corruptStorage = createMemoryStorage({
      [SEEN_RELEASE_STORAGE_KEY]: '{broken-json',
    });
    const corruptState = getReleaseNotificationState(catalog, corruptStorage);
    expect(corruptState.hasUnread).toBe(true);
    expect(corruptState.seenVersion).toBeNull();

    // Throwing storage falls back to in-memory tracking on read and returns ReleaseStorageError on write
    const throwingStorage: KeyValueStorage = {
      getItem: () => {
        throw new Error('Quota / security blocked');
      },
      setItem: () => {
        throw new Error('Write blocked');
      },
    };
    const writeErr = Effect.runSync(
      Effect.result(markReleaseSeenEffect(APP_VERSION, throwingStorage, () => 123))
    );
    expect(Result.isFailure(writeErr)).toBe(true);
    if (Result.isFailure(writeErr)) {
      expect(writeErr.failure).toBeInstanceOf(ReleaseStorageError);
      expect(writeErr.failure._tag).toBe('ReleaseStorageError');
    }
    // Even if storage write threw, memory fallback recorded APP_VERSION
    const fallbackState = getReleaseNotificationState(catalog, throwingStorage);
    expect(fallbackState.seenVersion).toBe(APP_VERSION);
    expect(fallbackState.hasUnread).toBe(false);

    // Explicit empty storage should still report null (not leak memorySeenVersion)
    const freshExplicit = createMemoryStorage();
    expect(getReleaseNotificationState(catalog, freshExplicit).seenVersion).toBeNull();

    // Omitted storage keeps memorySeenVersion even if default localStorage.getItem returns null
    const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    try {
      const omittedErr = markReleaseSeenSafe(APP_VERSION);
      expect(omittedErr.ok).toBe(false);
      const omittedState = getReleaseNotificationState(catalog);
      expect(omittedState.seenVersion).toBe(APP_VERSION);
      expect(omittedState.hasUnread).toBe(false);
    } finally {
      if (originalLocalStorage === undefined) {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      } else {
        (globalThis as { localStorage?: unknown }).localStorage = originalLocalStorage;
      }
    }
  });

  it('handles empty catalog and invalid version in markReleaseSeenSafe', () => {
    const emptyState = getReleaseNotificationState([], createMemoryStorage());
    expect(emptyState).toEqual({
      latestVersion: APP_VERSION,
      seenVersion: null,
      hasUnread: false,
      unreadReleaseCount: 0,
    });

    const invalidSave = markReleaseSeenSafe('invalid-ver', createMemoryStorage());
    expect(invalidSave.ok).toBe(false);
    if (!invalidSave.ok) {
      expect(invalidSave.error).toBeInstanceOf(InvalidReleaseCatalogError);
    }
  });

  it('filters releases by tag and omits releases with zero matching entries', () => {
    const catalog = getValidatedReleaseCatalog();

    expect(filterReleasesByTag(catalog, 'all')).toEqual(catalog);

    const securityOnly = filterReleasesByTag(catalog, 'security');
    expect(securityOnly.length).toBe(1);
    expect(securityOnly[0]?.version).toBe('v3.2.0');
    expect(securityOnly[0]?.items.every((item) => item.tag === 'security')).toBe(true);

    const balanceOnly = filterReleasesByTag(catalog, 'balance');
    expect(balanceOnly.length).toBeGreaterThanOrEqual(1);
    expect(balanceOnly.some((release) => release.version === 'v3.4.2')).toBe(true);
    expect(balanceOnly.every((release) => release.items.every((item) => item.tag === 'balance'))).toBe(true);

    const noAudioCatalog: ReleaseNote[] = [
      {
        version: 'v1.0.0',
        date: '2026-01-01',
        title: 'Fixture without audio items',
        releaseType: 'major',
        items: [{ id: 'fix-1', tag: 'fix', summary: 'Fix only' }],
      },
    ];
    expect(filterReleasesByTag(noAudioCatalog, 'audio')).toEqual([]);
  });
});
