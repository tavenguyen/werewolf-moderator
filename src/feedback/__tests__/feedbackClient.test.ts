import { beforeEach, describe, expect, it } from 'bun:test';
import { Result, Schema } from 'effect';
import {
  clearDiagnosticErrorsForTests,
  collectSafeDiagnostics,
  getRecentDiagnosticErrors,
  MAX_DIAGNOSTIC_ERRORS,
  recordDiagnosticError,
  sanitizeDiagnosticText,
} from '../diagnosticsBuffer';
import {
  buildGithubPrefilledIssueUrl,
  DEFAULT_GITHUB_FEEDBACK_REPO,
  deriveIssueTitle,
  FeedbackPayloadSchema,
  neutralizeGithubMarkdown,
} from '../feedbackSchema';

describe('feedbackClient helpers', () => {
  beforeEach(() => {
    clearDiagnosticErrorsForTests();
  });

  it('derives mention-safe, length-capped issue titles with category prefixes', () => {
    const title = deriveIssueTitle('bug', '\n   @admin  lỗi   âm   thanh   đêm   1\nChi tiết dài hơn');
    expect(title).toBe('[Bug] @\u200badmin lỗi âm thanh đêm 1');

    const longMessage = 'A'.repeat(100);
    const cappedTitle = deriveIssueTitle('feature', longMessage);
    expect(cappedTitle.startsWith('[Feature] ')).toBe(true);
    const bodyPortion = cappedTitle.slice('[Feature] '.length);
    expect(bodyPortion.length).toBeLessThanOrEqual(72);
    expect(bodyPortion.endsWith('…')).toBe(true);
  });

  it('neutralizes HTML tags and GitHub @mentions in markdown', () => {
    const input = 'Hello @octocat and @team-lead, <script>alert(1)</script> email test@example.com';
    const out = neutralizeGithubMarkdown(input);

    expect(out).toContain('@\u200boctocat');
    expect(out).toContain('@\u200bteam-lead');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).not.toContain('<script>');
    // Standard email addresses after alphanumeric prefix should stay intact
    expect(out).toContain('test@example.com');
  });

  it('builds safe GitHub prefilled issue URLs and falls back on invalid repo', () => {
    const validUrl = buildGithubPrefilledIssueUrl(
      {
        category: 'audio',
        message: 'Loa hơi nhỏ ở @host-phone <br>',
        senderName: '@moderator',
        diagnostics: {
          appVersion: 'v3.2.0',
          deviceMode: 'SINGLE_DEVICE',
          hostMode: 'CENTER_BOARD',
          phase: 'NIGHT',
        },
      },
      'custom-org/werewolf-app'
    );

    expect(validUrl.startsWith('https://github.com/custom-org/werewolf-app/issues/new?')).toBe(
      true
    );
    const parsedValid = new URL(validUrl);
    expect(parsedValid.searchParams.get('labels')).toBe('audio');
    expect(parsedValid.searchParams.get('title')).toContain('[Audio]');
    expect(parsedValid.searchParams.get('body')).toContain('@\u200bhost-phone');
    expect(parsedValid.searchParams.get('body')).toContain('&lt;br&gt;');
    expect(parsedValid.searchParams.get('body')).toContain('@\u200bmoderator');

    const fallbackUrl = buildGithubPrefilledIssueUrl(
      {
        category: 'other',
        message: 'Test fallback',
      },
      'https://evil.example.com/phish/repo'
    );

    expect(
      fallbackUrl.startsWith(`https://github.com/${DEFAULT_GITHUB_FEEDBACK_REPO}/issues/new?`)
    ).toBe(true);
  });

  it('redacts GitHub tokens, Bearer headers, and player/host token secrets from diagnostics', () => {
    const raw = [
      'pat=github_pat_11ABCDEF_secret999',
      'classic=ghp_SuperSecretToken12345',
      'oauth=gho_AnotherSecret987',
      'header=Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      'playerToken=plr_secret_abc',
      'hostToken: "hst_secret_xyz"',
      'secret=top_secret_val',
    ].join(' | ');

    const sanitized = sanitizeDiagnosticText(raw);

    expect(sanitized).toContain('[REDACTED]');
    expect(sanitized).not.toContain('github_pat_');
    expect(sanitized).not.toContain('ghp_SuperSecretToken12345');
    expect(sanitized).not.toContain('gho_AnotherSecret987');
    expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(sanitized).not.toContain('plr_secret_abc');
    expect(sanitized).not.toContain('hst_secret_xyz');
    expect(sanitized).not.toContain('top_secret_val');
  });

  it('keeps at most 15 most-recent entries in the diagnostic ring buffer', () => {
    for (let i = 1; i <= 20; i += 1) {
      recordDiagnosticError('audio', `Error #${i} with ghp_secret${i}`);
    }

    const errors = getRecentDiagnosticErrors();
    expect(errors.length).toBe(MAX_DIAGNOSTIC_ERRORS);
    expect(errors[0]).toContain('Error #6');
    expect(errors[errors.length - 1]).toContain('Error #20');
    expect(errors.every((entry) => !entry.includes('ghp_secret'))).toBe(true);
  });

  it('collects safe device/game diagnostics without leaking tokens or roles', () => {
    recordDiagnosticError('socket', 'Reconnect failed playerToken=supersecret123');

    const diagnostics = collectSafeDiagnostics({
      appVersion: 'v3.2.0',
      deviceMode: 'MULTI_DEVICE',
      hostMode: 'PLAYER_HOST',
      phase: 'DAY_DISCUSS',
      roundNumber: 2,
      isPaused: false,
      isConnected: true,
      audioStatus: 'unlocked',
      amplifierPercent: 180,
      isMuted: false,
      isVoiceMuted: false,
    });

    expect(diagnostics.appVersion).toBe('v3.2.0');
    expect(diagnostics.deviceMode).toBe('MULTI_DEVICE');
    expect(diagnostics.hostMode).toBe('PLAYER_HOST');
    expect(diagnostics.phase).toBe('DAY_DISCUSS');
    expect(diagnostics.roundNumber).toBe(2);
    expect(diagnostics.amplifierPercent).toBe(180);
    expect(diagnostics.recentErrors?.length).toBe(1);
    expect(diagnostics.recentErrors?.[0]).not.toContain('supersecret123');

    const serialized = JSON.stringify(diagnostics);
    expect(serialized).not.toContain('roleId');
    expect(serialized).not.toContain('privateView');
    expect(serialized).not.toContain('supersecret123');
  });

  it('validates FeedbackPayloadSchema with Effect Schema and rejects invalid category/mime', () => {
    const valid = Schema.decodeUnknownResult(FeedbackPayloadSchema)({
      category: 'bug',
      message: 'Nút tạm dừng chưa phản hồi',
      attachments: [
        {
          mimeType: 'image/webp',
          dataBase64: 'UklGRg==',
          filename: 'shot.webp',
        },
      ],
    });
    expect(Result.isSuccess(valid)).toBe(true);

    const invalidMime = Schema.decodeUnknownResult(FeedbackPayloadSchema)({
      category: 'bug',
      message: 'SVG upload test',
      attachments: [
        {
          mimeType: 'image/svg+xml',
          dataBase64: 'PHN2Zz4=',
        },
      ],
    });
    expect(Result.isFailure(invalidMime)).toBe(true);
  });
});
