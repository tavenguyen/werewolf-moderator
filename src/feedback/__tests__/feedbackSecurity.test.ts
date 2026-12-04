import { describe, expect, it } from 'bun:test';
import { Effect, Result } from 'effect';
import {
  FeedbackNotConfiguredError,
  FeedbackRateLimiter,
  FeedbackValidationError,
  GithubUpstreamError,
  submitFeedbackToGithubEffect,
} from '../../server/feedbackServiceEffect';

const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]).toString('base64');

describe('feedbackSecurity', () => {
  it('never leaks GITHUB_FEEDBACK_TOKEN or raw upstream body in GithubUpstreamError', async () => {
    const secretToken = 'github_pat_SUPER_SECRET_SHOULD_NEVER_LEAK_999';
    const leakyFetch = (async () => {
      return new Response(`Bad credentials for token ${secretToken}`, {
        status: 401,
        statusText: `Unauthorized ${secretToken}`,
      });
    }) as unknown as typeof fetch;

    const result = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: {
            category: 'bug',
            message: 'Kiểm tra bảo mật lỗi upstream',
          },
          clientIp: '192.168.1.10',
          env: { token: secretToken },
          fetchFn: leakyFetch,
          rateLimiter: new FeedbackRateLimiter(),
        })
      )
    );

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(GithubUpstreamError);
      expect(result.failure.message).not.toContain(secretToken);
      expect(result.failure.message).not.toContain('Bad credentials');
      expect(JSON.stringify(result.failure)).not.toContain(secretToken);
    }
  });

  it('ignores malicious client filename and generates safe server-side uploads/YYYY-MM/<uuid>.png path', async () => {
    const uploadUrls: string[] = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (init?.method === 'PUT' && urlStr.includes('/contents/')) {
        uploadUrls.push(urlStr);
        return new Response(JSON.stringify({ content: { path: 'ok' } }), { status: 201 });
      }
      return new Response(
        JSON.stringify({
          number: 99,
          html_url: 'https://github.com/tavenguyen/werewolf-moderator/issues/99',
        }),
        { status: 201 }
      );
    }) as unknown as typeof fetch;

    const fixedTime = Date.UTC(2026, 11, 4, 12, 0, 0); // 2026-12
    const res = await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: {
          category: 'bug',
          message: 'Kiểm tra đường dẫn tệp đính kèm',
          attachments: [
            {
              mimeType: 'image/png',
              dataBase64: VALID_PNG_BASE64,
              filename: '../../etc/passwd',
            },
          ],
        },
        clientIp: '192.168.1.11',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter: new FeedbackRateLimiter(),
        nowFn: () => fixedTime,
      })
    );

    expect(res.uploadedImagesCount).toBe(1);
    expect(uploadUrls.length).toBe(1);
    expect(uploadUrls[0]).not.toContain('passwd');
    expect(uploadUrls[0]).not.toContain('..');
    expect(uploadUrls[0]).toMatch(
      /\/contents\/uploads\/2026-12\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/
    );
  });

  it('rejects fake PNG (non-image bytes spoofed as image/png) via magic-bytes check', async () => {
    const fakePngBase64 = Buffer.from('<script>alert("xss")</script>', 'utf8').toString('base64');

    const result = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: {
            category: 'bug',
            message: 'Thử tải lên tệp giả mạo PNG',
            attachments: [
              {
                mimeType: 'image/png',
                dataBase64: fakePngBase64,
                filename: 'fake.png',
              },
            ],
          },
          clientIp: '192.168.1.12',
          env: { token: 'github_pat_test' },
          rateLimiter: new FeedbackRateLimiter(),
        })
      )
    );

    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(FeedbackValidationError);
    }
  });

  it('neutralizes @mentions and HTML tags in message and senderName', async () => {
    let sentPayload: { title?: string; body?: string } = {};
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      sentPayload = JSON.parse(String(init?.body ?? '{}')) as { title?: string; body?: string };
      return new Response(
        JSON.stringify({
          number: 101,
          html_url: 'https://github.com/tavenguyen/werewolf-moderator/issues/101',
        }),
        { status: 201 }
      );
    }) as unknown as typeof fetch;

    await Effect.runPromise(
      submitFeedbackToGithubEffect({
        rawPayload: {
          category: 'bug',
          message: 'Ping @octocat <script>alert(1)</script> lỗi màn hình',
          senderName: '@everyone <img src=x onerror=alert(1)>',
        },
        clientIp: '192.168.1.13',
        env: { token: 'github_pat_test' },
        fetchFn: mockFetch,
        rateLimiter: new FeedbackRateLimiter(),
      })
    );

    expect(sentPayload.title).toContain('@\u200boctocat');
    expect(sentPayload.title).not.toContain('<script>');
    expect(sentPayload.body).toContain('@\u200boctocat');
    expect(sentPayload.body).toContain('@\u200beveryone');
    expect(sentPayload.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(sentPayload.body).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(sentPayload.body).not.toContain('<script>');
    expect(sentPayload.body).not.toContain('<img ');
  });

  it('rejects invalid GITHUB_FEEDBACK_REPO values to prevent SSRF', async () => {
    let fetchCalled = false;
    const spyFetch = (async () => {
      fetchCalled = true;
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch;

    const result = await Effect.runPromise(
      Effect.result(
        submitFeedbackToGithubEffect({
          rawPayload: {
            category: 'other',
            message: 'Kiểm tra SSRF repo validation',
          },
          clientIp: '192.168.1.14',
          env: {
            token: 'github_pat_test',
            repo: 'https://evil.com/a/b',
          },
          fetchFn: spyFetch,
          rateLimiter: new FeedbackRateLimiter(),
        })
      )
    );

    expect(fetchCalled).toBe(false);
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(FeedbackNotConfiguredError);
    }
  });
});
