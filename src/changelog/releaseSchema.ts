import { Data, Schema } from 'effect';

export const RELEASE_TAGS = ['update', 'fix', 'audio', 'ux', 'balance', 'security'] as const;

export const ReleaseTagSchema = Schema.Literals(RELEASE_TAGS);

export const RELEASE_TYPES = ['patch', 'minor', 'major'] as const;

export const ReleaseTypeSchema = Schema.Literals(RELEASE_TYPES);

export const SEMVER_TAG_PATTERN =
  /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

export const SemverTagSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(SEMVER_TAG_PATTERN))
);

export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const IsoDateSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(ISO_DATE_PATTERN))
);

export const ReleaseEntrySchema = Schema.Struct({
  id: Schema.NonEmptyString,
  tag: ReleaseTagSchema,
  summary: Schema.NonEmptyString,
  detail: Schema.optionalKey(Schema.String),
});

export const ReleaseNoteSchema = Schema.Struct({
  version: SemverTagSchema,
  date: IsoDateSchema,
  title: Schema.NonEmptyString,
  releaseType: ReleaseTypeSchema,
  breaking: Schema.optionalKey(Schema.Boolean),
  items: Schema.NonEmptyArray(ReleaseEntrySchema),
});

export const ReleaseCatalogSchema = Schema.Array(ReleaseNoteSchema);

export const SeenReleaseStorageSchema = Schema.Struct({
  seenVersion: SemverTagSchema,
  seenAt: Schema.Finite,
});

export type ReleaseTag = (typeof RELEASE_TAGS)[number];
export type ReleaseFilterTag = 'all' | ReleaseTag;
export type ReleaseType = (typeof RELEASE_TYPES)[number];
export type ReleaseEntry = typeof ReleaseEntrySchema.Type;
export type ReleaseNote = typeof ReleaseNoteSchema.Type;
export type SeenReleaseStorage = typeof SeenReleaseStorageSchema.Type;

export class InvalidReleaseCatalogError extends Data.TaggedError('InvalidReleaseCatalogError')<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class ReleaseStorageError extends Data.TaggedError('ReleaseStorageError')<{
  readonly operation: 'read' | 'write';
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const RELEASE_TAG_META: Readonly<
  Record<
    ReleaseTag,
    {
      readonly labelVi: string;
      readonly shortLabel: string;
      readonly tone: 'lantern' | 'blood' | 'twilight' | 'forest';
    }
  >
> = {
  update: { labelVi: 'Cập nhật', shortLabel: 'UPDATE', tone: 'lantern' },
  fix: { labelVi: 'Sửa lỗi', shortLabel: 'FIX', tone: 'blood' },
  audio: { labelVi: 'Âm thanh', shortLabel: 'AUDIO', tone: 'twilight' },
  ux: { labelVi: 'Trải nghiệm', shortLabel: 'UX', tone: 'forest' },
  balance: { labelVi: 'Cân bằng', shortLabel: 'BALANCE', tone: 'lantern' },
  security: { labelVi: 'Bảo mật', shortLabel: 'PRIVACY', tone: 'blood' },
};

export const RELEASE_TYPE_META: Readonly<
  Record<
    ReleaseType,
    {
      readonly labelVi: string;
      readonly tone: 'neutral' | 'lantern' | 'blood';
    }
  >
> = {
  patch: { labelVi: 'Bản vá', tone: 'neutral' },
  minor: { labelVi: 'Cập nhật lớn', tone: 'lantern' },
  major: { labelVi: 'Phiên bản chính', tone: 'blood' },
};
