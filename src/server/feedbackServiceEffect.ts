import { createHash, randomUUID } from 'node:crypto';
import { Data, Effect, Schema } from 'effect';
import { sanitizeDiagnosticText } from '../feedback/diagnosticsBuffer';
import {
  DEFAULT_GITHUB_FEEDBACK_REPO,
  deriveIssueTitle,
  FEEDBACK_CATEGORY_META,
  FeedbackPayloadSchema,
  GITHUB_REPO_PATTERN,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  neutralizeGithubMarkdown,
  sanitizePlainText,
  type AllowedAttachmentMime,
  type FeedbackDiagnostics,
  type FeedbackPayload,
} from '../feedback/feedbackSchema';

export class FeedbackValidationError extends Data.TaggedError('FeedbackValidationError')<{
  readonly message: string;
}> {}

export class FeedbackRateLimitedError extends Data.TaggedError('FeedbackRateLimitedError')<{
  readonly retryAfterSec: number;
  readonly message: string;
}> {}

export class FeedbackDuplicateError extends Data.TaggedError('FeedbackDuplicateError')<{
  readonly message: string;
}> {}

export class FeedbackNotConfiguredError extends Data.TaggedError('FeedbackNotConfiguredError')<{
  readonly message: string;
}> {}

export class GithubUpstreamError extends Data.TaggedError('GithubUpstreamError')<{
  readonly statusCode: number;
  readonly message: string;
}> {}

export type FeedbackServiceError =
  | FeedbackValidationError
  | FeedbackRateLimitedError
  | FeedbackDuplicateError
  | FeedbackNotConfiguredError
  | GithubUpstreamError;

export interface FeedbackSubmissionResult {
  readonly issueNumber: number;
  readonly issueUrl: string;
  readonly uploadedImagesCount: number;
  readonly accepted: true;
}

export interface FeedbackServiceEnv {
  readonly token?: string;
  readonly repo?: string;
  readonly assetBranch?: string;
}

export type ValidatedImageExt = 'png' | 'jpg' | 'webp';

const SAFE_BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/;
const STRICT_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

const MIME_TO_EXT: Readonly<Record<AllowedAttachmentMime, ValidatedImageExt>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/**
 * Inspects binary magic bytes to detect PNG, JPEG, or WEBP image payloads.
 */
export function detectImageExtFromBytes(buf: Uint8Array): ValidatedImageExt | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }

  // WEBP: "RIFF" at 0..3 and "WEBP" at 8..11
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }

  return null;
}

/**
 * In-memory sliding-window IP rate limiter and duplicate message guard.
 */
export class FeedbackRateLimiter {
  private readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly dedupWindowMs: number;
  private readonly ipTimestamps = new Map<string, number[]>();
  private readonly dedupHashes = new Map<string, number>();

  constructor(options?: {
    readonly maxPerWindow?: number;
    readonly windowMs?: number;
    readonly dedupWindowMs?: number;
  }) {
    this.maxPerWindow = options?.maxPerWindow ?? 3;
    this.windowMs = options?.windowMs ?? 15 * 60 * 1000;
    this.dedupWindowMs = options?.dedupWindowMs ?? 10 * 60 * 1000;
  }

  private prune(now: number): void {
    for (const [ip, timestamps] of this.ipTimestamps.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < this.windowMs);
      if (fresh.length === 0) {
        this.ipTimestamps.delete(ip);
      } else {
        this.ipTimestamps.set(ip, fresh);
      }
    }

    for (const [key, ts] of this.dedupHashes.entries()) {
      if (now - ts >= this.dedupWindowMs) {
        this.dedupHashes.delete(key);
      }
    }
  }

  private buildDedupKey(clientIp: string, category: string, normalizedMessage: string): string {
    const hash = createHash('sha256')
      .update(`${category}|${normalizedMessage}`)
      .digest('hex');
    return `${clientIp}|${hash}`;
  }

  checkRateLimit(
    clientIp: string,
    now: number
  ): { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSec: number } {
    this.prune(now);
    const bucket = this.ipTimestamps.get(clientIp);
    if (!bucket || bucket.length < this.maxPerWindow) {
      return { allowed: true };
    }

    const oldest = bucket[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  isDuplicate(clientIp: string, category: string, normalizedMessage: string, now: number): boolean {
    this.prune(now);
    const key = this.buildDedupKey(clientIp, category, normalizedMessage);
    return this.dedupHashes.has(key);
  }

  recordSuccess(clientIp: string, category: string, normalizedMessage: string, now: number): void {
    this.prune(now);
    const bucket = this.ipTimestamps.get(clientIp) ?? [];
    bucket.push(now);
    this.ipTimestamps.set(clientIp, bucket);

    const key = this.buildDedupKey(clientIp, category, normalizedMessage);
    this.dedupHashes.set(key, now);
  }
}

const defaultRateLimiter = new FeedbackRateLimiter();

interface ValidatedAttachment {
  readonly ext: ValidatedImageExt;
  readonly cleanBase64: string;
  readonly serverPath: string;
}

function validateAttachmentsEffect(
  attachments: FeedbackPayload['attachments'],
  nowMs: number
): Effect.Effect<ReadonlyArray<ValidatedAttachment>, FeedbackValidationError> {
  if (!attachments || attachments.length === 0) {
    return Effect.succeed([]);
  }

  if (attachments.length > MAX_ATTACHMENTS) {
    return Effect.fail(
      new FeedbackValidationError({
        message: `Chỉ hỗ trợ tối đa ${MAX_ATTACHMENTS} ảnh đính kèm mỗi lần gửi.`,
      })
    );
  }

  const nowDate = new Date(nowMs);
  const year = nowDate.getUTCFullYear();
  const month = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
  const monthFolder = `${year}-${month}`;

  const validated: ValidatedAttachment[] = [];

  for (let i = 0; i < attachments.length; i += 1) {
    const item = attachments[i]!;
    const cleanBase64 = item.dataBase64.replace(/\s+/g, '');

    if (
      cleanBase64.length === 0 ||
      cleanBase64.length % 4 !== 0 ||
      !STRICT_BASE64_PATTERN.test(cleanBase64)
    ) {
      return Effect.fail(
        new FeedbackValidationError({
          message: `Ảnh đính kèm #${i + 1} không đúng định dạng base64 hợp lệ.`,
        })
      );
    }

    const decoded = Buffer.from(cleanBase64, 'base64');
    if (decoded.byteLength === 0 || decoded.byteLength > MAX_ATTACHMENT_BYTES) {
      return Effect.fail(
        new FeedbackValidationError({
          message: `Ảnh đính kèm #${i + 1} vượt quá dung lượng tối đa ${Math.round(MAX_ATTACHMENT_BYTES / 1024)} KB.`,
        })
      );
    }

    const detectedExt = detectImageExtFromBytes(decoded);
    const expectedExt = MIME_TO_EXT[item.mimeType];
    if (!detectedExt || detectedExt !== expectedExt) {
      return Effect.fail(
        new FeedbackValidationError({
          message: `Ảnh đính kèm #${i + 1} không khớp định dạng ảnh PNG/JPEG/WEBP hợp lệ.`,
        })
      );
    }

    // Ignore client filename completely; always generate an isolated server-side path
    validated.push({
      ext: detectedExt,
      cleanBase64,
      serverPath: `uploads/${monthFolder}/${randomUUID()}.${detectedExt}`,
    });
  }

  return Effect.succeed(validated);
}

function buildDiagnosticsDetailsSection(diagnostics?: FeedbackDiagnostics): string {
  if (!diagnostics) {
    return '';
  }

  const envRows: string[] = [];
  if (diagnostics.appVersion) {
    envRows.push(`- **Phiên bản:** ${neutralizeGithubMarkdown(sanitizePlainText(diagnostics.appVersion, 32))}`);
  }
  if (diagnostics.deviceMode) {
    envRows.push(`- **Chế độ thiết bị:** ${diagnostics.deviceMode}`);
  }
  if (diagnostics.hostMode) {
    envRows.push(`- **Vai trò Host:** ${diagnostics.hostMode}`);
  }
  if (diagnostics.phase) {
    envRows.push(`- **Pha game:** ${neutralizeGithubMarkdown(sanitizePlainText(diagnostics.phase, 64))}`);
  }
  if (diagnostics.roundNumber !== undefined) {
    envRows.push(`- **Vòng:** ${diagnostics.roundNumber}`);
  }
  if (diagnostics.isPaused !== undefined) {
    envRows.push(`- **Đang tạm dừng:** ${diagnostics.isPaused ? 'Có' : 'Không'}`);
  }
  if (diagnostics.isConnected !== undefined) {
    envRows.push(`- **Socket kết nối:** ${diagnostics.isConnected ? 'Có' : 'Không'}`);
  }
  if (diagnostics.audioStatus) {
    envRows.push(`- **Âm thanh:** ${neutralizeGithubMarkdown(sanitizePlainText(diagnostics.audioStatus, 40))}`);
  }
  if (diagnostics.amplifierPercent !== undefined) {
    envRows.push(`- **Khuếch đại loa:** ${diagnostics.amplifierPercent}%`);
  }
  if (diagnostics.isMuted !== undefined) {
    envRows.push(`- **Tắt toàn bộ âm:** ${diagnostics.isMuted ? 'Có' : 'Không'}`);
  }
  if (diagnostics.isVoiceMuted !== undefined) {
    envRows.push(`- **Tắt giọng Quản trò:** ${diagnostics.isVoiceMuted ? 'Có' : 'Không'}`);
  }
  if (diagnostics.viewport) {
    envRows.push(`- **Màn hình:** ${neutralizeGithubMarkdown(sanitizePlainText(diagnostics.viewport, 40))}`);
  }
  if (diagnostics.userAgentShort) {
    envRows.push(`- **Trình duyệt:** ${neutralizeGithubMarkdown(sanitizePlainText(diagnostics.userAgentShort, 120))}`);
  }
  if (diagnostics.online !== undefined) {
    envRows.push(`- **Trạng thái mạng:** ${diagnostics.online ? 'Online' : 'Offline'}`);
  }
  if (diagnostics.timestampIso) {
    envRows.push(`- **Thời điểm:** ${neutralizeGithubMarkdown(sanitizePlainText(diagnostics.timestampIso, 40))}`);
  }

  let sections = '';
  if (envRows.length > 0) {
    sections += `\n\n<details>\n<summary>Thông tin môi trường & Âm thanh</summary>\n\n${envRows.join('\n')}\n</details>`;
  }

  const recentErrors = diagnostics.recentErrors ?? [];
  if (recentErrors.length > 0) {
    const safeErrors = recentErrors
      .slice(-15)
      .map((entry) => `- \`${neutralizeGithubMarkdown(sanitizeDiagnosticText(entry)).replace(/`/g, "'")}\``);
    sections += `\n\n<details>\n<summary>Nhật ký lỗi gần nhất (${safeErrors.length})</summary>\n\n${safeErrors.join('\n')}\n</details>`;
  }

  return sections;
}

function buildGithubLabels(
  category: FeedbackPayload['category'],
  diagnostics?: FeedbackDiagnostics
): string[] {
  const labels = new Set<string>(['feedback', FEEDBACK_CATEGORY_META[category].githubLabel]);

  if (diagnostics?.recentErrors && diagnostics.recentErrors.length > 0) {
    labels.add('has-error-log');
  }
  if (diagnostics?.deviceMode === 'SINGLE_DEVICE') {
    labels.add('single-device');
  } else if (diagnostics?.deviceMode === 'MULTI_DEVICE') {
    labels.add('multi-device');
  }

  return [...labels];
}

async function uploadAttachmentBestEffort(input: {
  readonly fetchFn: typeof fetch;
  readonly repo: string;
  readonly branch: string;
  readonly token: string;
  readonly attachment: ValidatedAttachment;
}): Promise<string | null> {
  const endpoint = `https://api.github.com/repos/${input.repo}/contents/${input.attachment.serverPath}`;
  try {
    const res = await input.fetchFn(endpoint, {
      method: 'PUT',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.token}`,
        'User-Agent': 'werewolf-moderator-feedback',
      },
      body: JSON.stringify({
        message: 'chore(feedback): upload screenshot',
        content: input.attachment.cleanBase64,
        branch: input.branch,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      return null;
    }

    return `https://raw.githubusercontent.com/${input.repo}/${encodeURIComponent(input.branch)}/${input.attachment.serverPath}`;
  } catch {
    return null;
  }
}

/**
 * Validates, rate-limits, sanitizes, optionally uploads images, and opens a GitHub Issue via Effect-TS.
 */
export function submitFeedbackToGithubEffect(input: {
  readonly rawPayload: unknown;
  readonly clientIp: string;
  readonly env: FeedbackServiceEnv;
  readonly fetchFn?: typeof fetch;
  readonly rateLimiter?: FeedbackRateLimiter;
  readonly nowFn?: () => number;
}): Effect.Effect<FeedbackSubmissionResult, FeedbackServiceError> {
  return Effect.gen(function* () {
    const nowFn = input.nowFn ?? Date.now;
    const now = nowFn();
    const rateLimiter = input.rateLimiter ?? defaultRateLimiter;
    const fetchFn = input.fetchFn ?? fetch;

    const payload = yield* Schema.decodeUnknownEffect(FeedbackPayloadSchema)(input.rawPayload).pipe(
      Effect.mapError(
        () =>
          new FeedbackValidationError({
            message: 'Dữ liệu góp ý không hợp lệ. Vui lòng kiểm tra lại các trường đã nhập.',
          })
      )
    );

    // Honeypot trap: silently accept without calling GitHub API
    if (payload.website && payload.website.trim().length > 0) {
      return {
        issueNumber: 0,
        issueUrl: '',
        uploadedImagesCount: 0,
        accepted: true as const,
      };
    }

    const cleanMessage = sanitizePlainText(payload.message, 2000);
    if (cleanMessage.length < 5) {
      return yield* Effect.fail(
        new FeedbackValidationError({
          message: 'Nội dung góp ý cần tối thiểu 5 ký tự.',
        })
      );
    }

    const validatedAttachments = yield* validateAttachmentsEffect(payload.attachments, now);

    const token = input.env.token?.trim() ?? '';
    if (token.length === 0) {
      return yield* Effect.fail(
        new FeedbackNotConfiguredError({
          message:
            'Máy chủ chưa cấu hình token gửi góp ý GitHub. Vui lòng dùng nút mở trang GitHub để gửi trực tiếp.',
        })
      );
    }

    const repo = (input.env.repo?.trim() || DEFAULT_GITHUB_FEEDBACK_REPO).trim();
    if (!GITHUB_REPO_PATTERN.test(repo)) {
      return yield* Effect.fail(
        new FeedbackNotConfiguredError({
          message: 'Cấu hình kho lưu trữ GitHub không hợp lệ.',
        })
      );
    }

    const rawBranch = input.env.assetBranch?.trim() || 'feedback-assets';
    if (!SAFE_BRANCH_PATTERN.test(rawBranch) || rawBranch.includes('..')) {
      return yield* Effect.fail(
        new FeedbackNotConfiguredError({
          message: 'Cấu hình nhánh lưu ảnh góp ý không hợp lệ.',
        })
      );
    }

    const clientIp = input.clientIp.trim() || 'unknown';
    const rateCheck = rateLimiter.checkRateLimit(clientIp, now);
    if (!rateCheck.allowed) {
      return yield* Effect.fail(
        new FeedbackRateLimitedError({
          retryAfterSec: rateCheck.retryAfterSec,
          message: `Bạn đã gửi góp ý quá nhanh. Vui lòng thử lại sau ${rateCheck.retryAfterSec} giây.`,
        })
      );
    }

    const normalizedForDedup = cleanMessage.replace(/\s+/g, ' ').toLowerCase();
    if (rateLimiter.isDuplicate(clientIp, payload.category, normalizedForDedup, now)) {
      return yield* Effect.fail(
        new FeedbackDuplicateError({
          message: 'Nội dung góp ý này vừa được gửi trước đó. Cảm ơn bạn đã đóng góp!',
        })
      );
    }

    // Best-effort image uploads (never fail issue creation if branch/permissions reject image upload)
    const uploadedImageUrls: string[] = [];
    for (const attachment of validatedAttachments) {
      const uploadedUrl = yield* Effect.promise(() =>
        uploadAttachmentBestEffort({
          fetchFn,
          repo,
          branch: rawBranch,
          token,
          attachment,
        })
      );
      if (uploadedUrl) {
        uploadedImageUrls.push(uploadedUrl);
      }
    }

    const title = deriveIssueTitle(payload.category, cleanMessage);
    const cleanSender = neutralizeGithubMarkdown(sanitizePlainText(payload.senderName ?? '', 40));
    const senderDisplay = cleanSender.length > 0 ? cleanSender : 'Ẩn danh';
    const safeMessageBody = neutralizeGithubMarkdown(cleanMessage);
    const labels = buildGithubLabels(payload.category, payload.diagnostics);

    const imagesSection =
      uploadedImageUrls.length > 0
        ? `\n\n### Ảnh chụp đính kèm\n${uploadedImageUrls
            .map((url, idx) => `![attachment-${idx + 1}](${url})`)
            .join('\n\n')}`
        : '';

    const diagnosticsSection = buildDiagnosticsDetailsSection(payload.diagnostics);
    const issueBody = [
      `**Người gửi:** ${senderDisplay}`,
      `**Phân loại:** ${FEEDBACK_CATEGORY_META[payload.category].labelVi}`,
      '',
      '### Nội dung góp ý',
      safeMessageBody,
    ].join('\n') +
      imagesSection +
      diagnosticsSection;

    const createdIssue = yield* Effect.tryPromise({
      try: async () => {
        const res = await fetchFn(`https://api.github.com/repos/${repo}/issues`, {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'werewolf-moderator-feedback',
          },
          body: JSON.stringify({
            title,
            body: issueBody,
            labels,
          }),
          signal: AbortSignal.timeout(10_000),
        });

        if (!res.ok) {
          throw { statusCode: res.status };
        }

        const data = (await res.json()) as {
          readonly number?: unknown;
          readonly html_url?: unknown;
        };
        if (typeof data.number !== 'number' || typeof data.html_url !== 'string') {
          throw { statusCode: 502 };
        }

        return {
          issueNumber: data.number,
          issueUrl: data.html_url,
        };
      },
      catch: (err) => {
        const statusCode =
          typeof err === 'object' &&
          err !== null &&
          'statusCode' in err &&
          typeof (err as { readonly statusCode?: unknown }).statusCode === 'number'
            ? (err as { readonly statusCode: number }).statusCode
            : 502;

        return new GithubUpstreamError({
          statusCode,
          message:
            'Không thể gửi góp ý lên GitHub lúc này. Bạn có thể dùng nút mở GitHub trực tiếp để gửi thủ công.',
        });
      },
    });

    rateLimiter.recordSuccess(clientIp, payload.category, normalizedForDedup, now);

    return {
      issueNumber: createdIssue.issueNumber,
      issueUrl: createdIssue.issueUrl,
      uploadedImagesCount: uploadedImageUrls.length,
      accepted: true as const,
    };
  });
}
