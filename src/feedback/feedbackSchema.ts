import { Schema } from 'effect';

export const FEEDBACK_CATEGORIES = ['bug', 'feature', 'audio', 'other'] as const;

export const ALLOWED_ATTACHMENT_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export const MAX_ATTACHMENTS = 3;
export const MAX_ATTACHMENT_BYTES = 600 * 1024;
export const MAX_FEEDBACK_BODY_BYTES = 2_500_000;
export const DEFAULT_GITHUB_FEEDBACK_REPO = 'tavenguyen/werewolf-moderator';
export const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const FeedbackCategorySchema = Schema.Literals(FEEDBACK_CATEGORIES);

export const AllowedAttachmentMimeSchema = Schema.Literals(ALLOWED_ATTACHMENT_MIMES);

export const FeedbackAttachmentSchema = Schema.Struct({
  mimeType: AllowedAttachmentMimeSchema,
  dataBase64: Schema.NonEmptyString,
  filename: Schema.optionalKey(Schema.String),
});

export const FeedbackDiagnosticsSchema = Schema.Struct({
  appVersion: Schema.optionalKey(Schema.String),
  deviceMode: Schema.optionalKey(Schema.Literals(['SINGLE_DEVICE', 'MULTI_DEVICE'])),
  hostMode: Schema.optionalKey(Schema.Literals(['CENTER_BOARD', 'PLAYER_HOST'])),
  phase: Schema.optionalKey(Schema.String),
  roundNumber: Schema.optionalKey(Schema.Finite),
  isPaused: Schema.optionalKey(Schema.Boolean),
  isConnected: Schema.optionalKey(Schema.Boolean),
  audioStatus: Schema.optionalKey(Schema.String),
  amplifierPercent: Schema.optionalKey(Schema.Finite),
  isMuted: Schema.optionalKey(Schema.Boolean),
  isVoiceMuted: Schema.optionalKey(Schema.Boolean),
  viewport: Schema.optionalKey(Schema.String),
  userAgentShort: Schema.optionalKey(Schema.String),
  online: Schema.optionalKey(Schema.Boolean),
  timestampIso: Schema.optionalKey(Schema.String),
  recentErrors: Schema.optionalKey(Schema.Array(Schema.String)),
});

export const FeedbackPayloadSchema = Schema.Struct({
  category: FeedbackCategorySchema,
  message: Schema.NonEmptyString,
  senderName: Schema.optionalKey(Schema.String),
  attachments: Schema.optionalKey(Schema.Array(FeedbackAttachmentSchema)),
  diagnostics: Schema.optionalKey(FeedbackDiagnosticsSchema),
  website: Schema.optionalKey(Schema.String),
});

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export type AllowedAttachmentMime = (typeof ALLOWED_ATTACHMENT_MIMES)[number];
export type FeedbackAttachment = typeof FeedbackAttachmentSchema.Type;
export type FeedbackDiagnostics = typeof FeedbackDiagnosticsSchema.Type;
export type FeedbackPayload = typeof FeedbackPayloadSchema.Type;

export interface FeedbackCategoryMeta {
  readonly labelVi: string;
  readonly prefix: string;
  readonly githubLabel: string;
}

export const FEEDBACK_CATEGORY_META: Readonly<Record<FeedbackCategory, FeedbackCategoryMeta>> = {
  bug: { labelVi: 'Báo lỗi', prefix: '[Bug]', githubLabel: 'bug' },
  feature: { labelVi: 'Đề xuất', prefix: '[Feature]', githubLabel: 'enhancement' },
  audio: { labelVi: 'Âm thanh', prefix: '[Audio]', githubLabel: 'audio' },
  other: { labelVi: 'Khác', prefix: '[Feedback]', githubLabel: 'feedback' },
};

const CONTROL_CHARS_EXCEPT_LF = /[\u0000-\u0009\u000B-\u001F\u007F]/g;
const ZERO_WIDTH_CHARS = /[\u200B-\u200D\uFEFF]/g;
const GITHUB_MENTION_PATTERN = /(^|[^A-Za-z0-9_])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))/g;

/**
 * Strips unsafe control/zero-width characters, trims whitespace, and caps length.
 */
export function sanitizePlainText(raw: string, maxLen: number): string {
  const safeMax = Math.max(0, Math.floor(maxLen));
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS_EXCEPT_LF, '')
    .replace(ZERO_WIDTH_CHARS, '')
    .trim();

  if (cleaned.length <= safeMax) {
    return cleaned;
  }
  return cleaned.slice(0, safeMax);
}

/**
 * Neutralizes HTML tags and GitHub @mentions before embedding user text in GitHub Markdown.
 */
export function neutralizeGithubMarkdown(raw: string): string {
  return raw
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(GITHUB_MENTION_PATTERN, '$1@\u200b$2');
}

/**
 * Derives a concise, mention-safe GitHub issue title from the first non-empty message line.
 */
export function deriveIssueTitle(category: FeedbackCategory, message: string): string {
  const meta = FEEDBACK_CATEGORY_META[category];
  const sanitized = sanitizePlainText(message, 4000);
  const firstNonEmptyLine =
    sanitized
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .find((line) => line.length > 0) ?? 'Góp ý từ Ma Sói Host';

  const neutralized = neutralizeGithubMarkdown(firstNonEmptyLine);
  const capped =
    neutralized.length > 72 ? `${neutralized.slice(0, 71).trimEnd()}…` : neutralized;

  return `${meta.prefix} ${capped}`;
}

function formatDiagnosticsForIssueUrl(diagnostics?: FeedbackDiagnostics): string {
  if (!diagnostics) {
    return '';
  }

  const lines: string[] = [];
  if (diagnostics.appVersion) lines.push(`- App: ${sanitizePlainText(diagnostics.appVersion, 32)}`);
  if (diagnostics.deviceMode) lines.push(`- Device Mode: ${diagnostics.deviceMode}`);
  if (diagnostics.hostMode) lines.push(`- Host Mode: ${diagnostics.hostMode}`);
  if (diagnostics.phase) lines.push(`- Phase: ${sanitizePlainText(diagnostics.phase, 64)}`);
  if (diagnostics.roundNumber !== undefined) lines.push(`- Round: ${diagnostics.roundNumber}`);
  if (diagnostics.isPaused !== undefined) lines.push(`- Paused: ${String(diagnostics.isPaused)}`);
  if (diagnostics.audioStatus) {
    lines.push(`- Audio: ${sanitizePlainText(diagnostics.audioStatus, 40)}`);
  }
  if (diagnostics.amplifierPercent !== undefined) {
    lines.push(`- Amplifier: ${diagnostics.amplifierPercent}%`);
  }
  if (diagnostics.viewport) lines.push(`- Viewport: ${sanitizePlainText(diagnostics.viewport, 40)}`);
  if (diagnostics.online !== undefined) lines.push(`- Online: ${String(diagnostics.online)}`);

  if (lines.length === 0) {
    return '';
  }

  return `\n\n### Thông tin môi trường\n${lines.join('\n')}`;
}

/**
 * Builds a pre-filled GitHub New Issue fallback URL with sanitized title, body, and label.
 */
export function buildGithubPrefilledIssueUrl(
  input: {
    readonly category: FeedbackCategory;
    readonly message: string;
    readonly senderName?: string;
    readonly diagnostics?: FeedbackDiagnostics;
  },
  repo?: string
): string {
  const trimmedRepo = repo?.trim() ?? '';
  const safeRepo = GITHUB_REPO_PATTERN.test(trimmedRepo)
    ? trimmedRepo
    : DEFAULT_GITHUB_FEEDBACK_REPO;

  const meta = FEEDBACK_CATEGORY_META[input.category];
  const title = deriveIssueTitle(input.category, input.message);

  const safeMessage = neutralizeGithubMarkdown(sanitizePlainText(input.message, 3500));
  const safeSender = input.senderName
    ? neutralizeGithubMarkdown(sanitizePlainText(input.senderName, 80))
    : '';

  const senderSection = safeSender ? `\n\n**Người gửi:** ${safeSender}` : '';
  const diagnosticsSection = neutralizeGithubMarkdown(
    formatDiagnosticsForIssueUrl(input.diagnostics)
  );
  const fullBody = `### Mô tả (${meta.labelVi})\n${safeMessage}${senderSection}${diagnosticsSection}`;
  const cappedBody = fullBody.length > 5500 ? `${fullBody.slice(0, 5490)}\n…` : fullBody;

  const params = new URLSearchParams({
    title,
    body: cappedBody,
    labels: meta.githubLabel,
  });

  return `https://github.com/${safeRepo}/issues/new?${params.toString()}`;
}
