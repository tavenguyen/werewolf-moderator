import { describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import {
  FeedbackDuplicateError,
  FeedbackNotConfiguredError,
  FeedbackRateLimiter,
  FeedbackRateLimitedError,
  FeedbackValidationError,
  submitFeedbackToGithubEffect,
} from '../../server/feedbackServiceEffect';

const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]).toString('base64');

describe('feedbackServiceEffect', () => {
  it('validates message length and attachment count limits', async () => {
    const shortMsgResult = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: { category: 'bug', message: 'abc' },
          clientIp: '10.0.0.1',
          env: { token: 'github_pat_test' },
          rateLimiter: new FeedbackRateLimiter(),
        })
      )
    );
    expect(Result.isFailure(shortMsgResult)).toBe(true);
    if (Result.isFailure(shortMsgResult)) {
      expect(shortMsgResult.failure).toBeInstanceOf(FeedbackValidationError);
    }

    const tooManyAttachmentsResult = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: {
            category: 'bug',
            message: 'Quá nhiều ảnh đính kèm',
            attachments: [
              { mimeType: 'image/png', dataBase64: VALID_PNG_BASE64 },
              { mimeType: 'image/png', dataBase64: VALID_PNG_BASE64 },
              { mimeType: 'image/png', dataBase64: VALID_PNG_BASE64 },
              { mimeType: 'image/png', dataBase64: VALID_PNG_BASE64 },
            ],
          },
          clientIp: '10.0.0.1',
          env: { token: 'github_pat_test' },
          rateLimiter: new FeedbackRateLimiter(),
        })
      )
    );
    expect(Result.isFailure(tooManyAttachmentsResult)).toBe(true);
    if (Result.isFailure(tooManyAttachmentsResult)) {
      expect(tooManyAttachmentsResult.failure).toBeInstanceOf(FeedbackValidationError);
    }
  });

  it('silently drops honeypot submissions with zero fetch calls', async () => {
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch;

    const result = await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: {
          category: 'other',
          message: 'Buy spam link now',
          website: 'https://spam-bot.example.com',
        },
        clientIp: '10.0.0.2',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter: new FeedbackRateLimiter(),
      })
    );

    expect(fetchCalls).toBe(0);
    expect(result).toEqual({
      issueNumber: 0,
      issueUrl: '',
      uploadedImagesCount: 0,
      accepted: true,
    });
  });

  it('returns FeedbackNotConfiguredError when token is missing', async () => {
    const result = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: {
            category: 'bug',
            message: 'Nút tạm dừng bị kẹt khi hết giờ',
          },
          clientIp: '10.0.0.3',
          env: { token: '' },
          rateLimiter: new FeedbackRateLimiter(),
        })
      )
    );

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(FeedbackNotConfiguredError);
    }
  });

  it('enforces per-IP rate limiting (4th request fails) and duplicate guard', async () => {
    const rateLimiter = new FeedbackRateLimiter();
    let nowMs = 1_700_000_000_000;
    let issueSeq = 100;

    const mockFetch = (async () => {
      issueSeq += 1;
      return new Response(
        JSON.stringify({
          number: issueSeq,
          html_url: `https://github.com/tavenguyen/werewolf-moderator/issues/${issueSeq}`,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    // Duplicate message test on same IP
    await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: { category: 'bug', message: 'Lỗi giống hệt nhau' },
        clientIp: '10.0.0.4',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter,
        nowFn: () => nowMs,
      })
    );

    const dupResult = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: { category: 'bug', message: '  Lỗi   giống   hệt   nhau  ' },
          clientIp: '10.0.0.4',
          env: { token: 'github_pat_test' },
          fetchFn: mockFetch,
          rateLimiter,
          nowFn: () => nowMs + 1000,
        })
      )
    );
    expect(Result.isFailure(dupResult)).toBe(true);
    if (Result.isFailure(dupResult)) {
      expect(dupResult.failure).toBeInstanceOf(FeedbackDuplicateError);
    }

    // 2 more distinct requests from same IP succeed (total = 3 in window)
    await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: { category: 'feature', message: 'Góp ý thứ hai khác biệt' },
        clientIp: '10.0.0.4',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter,
        nowFn: () => nowMs + 2000,
      })
    );
    await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: { category: 'audio', message: 'Góp ý thứ ba khác biệt' },
        clientIp: '10.0.0.4',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter,
        nowFn: () => nowMs + 3000,
      })
    );

    // 4th distinct request in 15-min window -> FeedbackRateLimitedError
    const rateLimitResult = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: { category: 'other', message: 'Góp ý thứ tư vượt ngưỡng' },
          clientIp: '10.0.0.4',
          env: { token: 'github_pat_test' },
          fetchFn: mockFetch,
          rateLimiter,
          nowFn: () => nowMs + 4000,
        })
      )
    );
    expect(Result.isFailure(rateLimitResult)).toBe(true);
    if (Result.isFailure(rateLimitResult)) {
      expect(rateLimitResult.failure).toBeInstanceOf(FeedbackRateLimitedError);
      if (rateLimitResult.failure instanceof FeedbackRateLimitedError) {
        expect(rateLimitResult.failure.retryAfterSec).toBeGreaterThan(0);
      }
    }

    // Advance past 15-min window -> succeeds again
    nowMs += 15 * 60 * 1000 + 1000;
    const afterWindow = await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: { category: 'other', message: 'Góp ý sau khi hết cooldown' },
        clientIp: '10.0.0.4',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter,
        nowFn: () => nowMs,
      })
    );
    expect(afterWindow.accepted).toBe(true);
  });

  it('creates issue with derived labels, senderName and default "Ẩn danh"', async () => {
    const capturedBodies: Array<{ title: string; body: string; labels: string[] }> = [];

    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(
        JSON.parse(String(init?.body ?? '{}')) as {
          title: string;
          body: string;
          labels: string[];
        }
      );
      return new Response(
        JSON.stringify({
          number: 42,
          html_url: 'https://github.com/tavenguyen/werewolf-moderator/issues/42',
        }),
        { status: 201 }
      );
    }) as unknown as typeof fetch;

    const rateLimiter = new FeedbackRateLimiter();

    const resNamed = await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: {
          category: 'audio',
          message: 'Loa hơi rè ở mức 250%',
          senderName: 'Quản trò A',
          diagnostics: {
            appVersion: 'v3.2.0',
            deviceMode: 'SINGLE_DEVICE',
            hostMode: 'CENTER_BOARD',
            recentErrors: ['[audio] Gain clipped once'],
          },
        },
        clientIp: '10.0.0.5',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter,
      })
    );

    expect(resNamed).toEqual({
      issueNumber: 42,
      issueUrl: 'https://github.com/tavenguyen/werewolf-moderator/issues/42',
      uploadedImagesCount: 0,
      accepted: true,
    });
    expect(capturedBodies[0]?.labels).toEqual([
      'feedback',
      'audio',
      'has-error-log',
      'single-device',
    ]);
    expect(capturedBodies[0]?.body).toContain('**Người gửi:** Quản trò A');

    await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: {
          category: 'other',
          message: 'Góp ý ẩn danh không tên',
        },
        clientIp: '10.0.0.6',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter,
      })
    );
    expect(capturedBodies[1]?.body).toContain('**Người gửi:** Ẩn danh');
  });

  it('uploads valid image attachment and gracefully degrades if upload returns 403', async () => {
    let issueBodyWithImage = '';
    const okFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (init?.method === 'PUT' && urlStr.includes('/contents/')) {
        return new Response(JSON.stringify({ content: { path: 'ok' } }), { status: 201 });
      }
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { body: string };
      issueBodyWithImage = parsed.body;
      return new Response(
        JSON.stringify({
          number: 77,
          html_url: 'https://github.com/tavenguyen/werewolf-moderator/issues/77',
        }),
        { status: 201 }
      );
    }) as unknown as typeof fetch;

    const uploadOkRes = await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: {
          category: 'bug',
          message: 'Ảnh minh họa lỗi hiển thị',
          attachments: [{ mimeType: 'image/png', dataBase64: VALID_PNG_BASE64 }],
        },
        clientIp: '10.0.0.7',
        env: { token: 'github_pat_test', assetBranch: 'feedback-assets' },
        fetchFn: okFetch,
        rateLimiter: new FeedbackRateLimiter(),
      })
    );

    expect(uploadOkRes.uploadedImagesCount).toBe(1);
    expect(issueBodyWithImage).toContain(
      '![attachment-1](https://raw.githubusercontent.com/tavenguyen/werewolf-moderator/feedback-assets/uploads/'
    );

    // 403 on Contents PUT -> skips image gracefully and still opens Issue
    let degradedIssueBody = '';
    const forbiddenUploadFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (init?.method === 'PUT' && urlStr.includes('/contents/')) {
        return new Response(JSON.stringify({ message: 'Resource not accessible by PAT' }), {
          status: 403,
        });
      }
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { body: string };
      degradedIssueBody = parsed.body;
      return new Response(
        JSON.stringify({
          number: 78,
          html_url: 'https://github.com/tavenguyen/werewolf-moderator/issues/78',
        }),
        { status: 201 }
      );
    }) as unknown as typeof fetch;

    const degradedRes = await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: {
          category: 'bug',
          message: 'Ảnh bị 403 nhưng vẫn tạo issue',
          attachments: [{ mimeType: 'image/png', dataBase64: VALID_PNG_BASE64 }],
        },
        clientIp: '10.0.0.8',
        env: { token: 'github_pat_test' },
        fetchFn: forbiddenUploadFetch,
        rateLimiter: new FeedbackRateLimiter(),
      })
    );

    expect(degradedRes.issueNumber).toBe(78);
    expect(degradedRes.uploadedImagesCount).toBe(0);
    expect(degradedIssueBody).not.toContain('![attachment-1]');
  });
});
