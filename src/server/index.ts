import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Effect, Result } from 'effect';
import { Server as SocketIOServer } from 'socket.io';
import { MAX_FEEDBACK_BODY_BYTES } from '../feedback/feedbackSchema';
import {
  FeedbackRateLimiter,
  submitFeedbackToGithubEffect,
  type FeedbackServiceEnv,
} from './feedbackServiceEffect';
import { RoomService } from './roomService';
import { TimerManager } from './timerManager';
import { SocketGateway } from './socketGateway';

export interface ServerAppOptions {
  port?: number;
  host?: string;
  corsOrigin?: string;
  distDir?: string;
  minNightDelaySec?: number;
  maxNightDelaySec?: number;
  hostFailoverGraceMs?: number;
  nowFn?: () => number;
  feedbackEnv?: FeedbackServiceEnv;
  feedbackFetchFn?: typeof fetch;
}

export interface ServerAppInstance {
  httpServer: http.Server;
  io: SocketIOServer;
  roomService: RoomService;
  timerManager: TimerManager;
  socketGateway: SocketGateway;
  start: (port?: number) => Promise<number>;
  stop: () => Promise<void>;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.dat': 'application/octet-stream',
};

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders?: Record<string, string>
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function getCorsHeaders(corsOrigin: string, methods: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function extractClientIp(req: http.IncomingMessage): string {
  if (process.env.TRUST_PROXY === 'true') {
    const xff = req.headers['x-forwarded-for'];
    const forwarded =
      typeof xff === 'string'
        ? xff.split(',')[0]?.trim()
        : Array.isArray(xff)
          ? xff[0]?.split(',')[0]?.trim()
          : undefined;
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || 'unknown';
}

function readBoundedJsonBody(
  req: http.IncomingMessage,
  maxBytes: number
): Promise<
  | { readonly ok: true; readonly payload: unknown }
  | { readonly ok: false; readonly statusCode: 400 | 413; readonly message: string }
> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (
      result:
        | { readonly ok: true; readonly payload: unknown }
        | { readonly ok: false; readonly statusCode: 400 | 413; readonly message: string }
    ): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        req.destroy();
        finish({
          ok: false,
          statusCode: 413,
          message: 'Dung lượng góp ý vượt quá giới hạn tối đa cho phép.',
        });
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      try {
        const rawText = Buffer.concat(chunks).toString('utf8');
        const payload = JSON.parse(rawText) as unknown;
        finish({ ok: true, payload });
      } catch {
        finish({
          ok: false,
          statusCode: 400,
          message: 'Nội dung JSON không hợp lệ.',
        });
      }
    });

    req.on('error', () => {
      finish({
        ok: false,
        statusCode: 400,
        message: 'Không thể đọc dữ liệu yêu cầu gửi góp ý.',
      });
    });
  });
}

function sendFileResponse(
  res: http.ServerResponse,
  filePath: string,
  pathname: string,
  method: string,
  fileSize: number
): void {
  const ext = path.extname(filePath).toLowerCase();
  const isMedia = pathname.startsWith('/media/');
  const isHashedAsset = pathname.startsWith('/assets/');
  const isHtml = ext === '.html';

  const headers: Record<string, string | number> = {
    'Content-Type': isMedia ? 'application/octet-stream' : (MIME_TYPES[ext] ?? 'application/octet-stream'),
    'Content-Length': fileSize,
  };

  if (isMedia) {
    headers['X-Content-Type-Options'] = 'nosniff';
    headers['Cache-Control'] = 'public, max-age=604800, immutable';
  } else if (isHashedAsset) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  } else if (pathname.startsWith('/images/')) {
    headers['Cache-Control'] = 'public, max-age=86400';
  } else if (isHtml) {
    headers['Cache-Control'] = 'no-cache';
  }

  res.writeHead(200, headers);
  if (method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Internal Server Error');
  });
  stream.pipe(res);
}

function isPathInsideDir(targetPath: string, rootDir: string): boolean {
  const relative = path.relative(rootDir, targetPath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function resolveStaticDistDir(customDistDir?: string): string | null {
  const candidate = path.resolve(customDistDir ?? path.join(process.cwd(), 'dist'));
  const indexHtml = path.join(candidate, 'index.html');
  try {
    if (fs.statSync(indexHtml).isFile()) {
      return candidate;
    }
  } catch {
    // dist/index.html chưa tồn tại (ví dụ môi trường dev/test thuần backend)
  }
  return null;
}

function parsePort(rawPort: string | undefined, fallback: number): number {
  if (!rawPort) return fallback;
  const parsed = Number.parseInt(rawPort, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function createServerApp(options: ServerAppOptions = {}): ServerAppInstance {
  const corsOrigin = options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*';
  const staticDistDir = resolveStaticDistDir(options.distDir);
  const feedbackRateLimiter = new FeedbackRateLimiter();
  let socketGateway: SocketGateway | null = null;

  const httpServer = http.createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const rawPathPart = rawUrl.split('?')[0] ?? '/';
    let pathname = '/';
    try {
      const decodedRawPath = decodeURIComponent(rawPathPart);
      if (decodedRawPath.split(/[\\/]/).includes('..')) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      const parsedUrl = new URL(rawUrl, 'http://localhost');
      pathname = decodeURIComponent(parsedUrl.pathname);
    } catch {
      sendJson(res, 400, { error: 'Bad Request' });
      return;
    }

    if (pathname.startsWith('/socket.io')) {
      return;
    }

    if (pathname === '/health' || pathname === '/healthz') {
      const onlineCount = socketGateway?.getOnlineCount() ?? 0;
      sendJson(res, 200, {
        status: 'ok',
        service: 'werewolf-moderator-backend',
        uptimeSec: Math.floor(process.uptime()),
        onlineCount,
      });
      return;
    }

    const method = req.method ?? 'GET';

    if (pathname === '/api/presence') {
      const corsHeaders = getCorsHeaders(corsOrigin, 'GET, OPTIONS');
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          ...corsHeaders,
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      if (method !== 'GET') {
        sendJson(
          res,
          405,
          { ok: false, error: 'MethodNotAllowed', message: 'Method Not Allowed' },
          corsHeaders
        );
        return;
      }

      const onlineCount = socketGateway?.getOnlineCount() ?? 0;
      sendJson(res, 200, { ok: true, onlineCount }, corsHeaders);
      return;
    }

    if (pathname === '/api/rooms') {
      const corsHeaders = getCorsHeaders(corsOrigin, 'GET, OPTIONS');
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          ...corsHeaders,
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      if (method !== 'GET') {
        sendJson(
          res,
          405,
          { ok: false, error: 'MethodNotAllowed', message: 'Method Not Allowed' },
          corsHeaders
        );
        return;
      }

      const now = Date.now();
      const cacheKey = '__werewolfRoomsListCache';
      const g = globalThis as typeof globalThis & {
        [cacheKey]?: { at: number; rooms: ReturnType<RoomService['listPublicRooms']> };
      };
      let rooms = g[cacheKey]?.rooms;
      if (!rooms || now - (g[cacheKey]?.at ?? 0) >= 1500) {
        rooms = roomService.listPublicRooms();
        g[cacheKey] = { at: now, rooms };
      }
      sendJson(res, 200, { ok: true, rooms }, corsHeaders);
      return;
    }

    if (pathname === '/api/feedback') {
      const corsHeaders = getCorsHeaders(corsOrigin, 'POST, OPTIONS');
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          ...corsHeaders,
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      if (method !== 'POST') {
        sendJson(
          res,
          405,
          { ok: false, error: 'MethodNotAllowed', message: 'Method Not Allowed' },
          corsHeaders
        );
        return;
      }

      void (async () => {
        const bodyResult = await readBoundedJsonBody(req, MAX_FEEDBACK_BODY_BYTES);
        if (!bodyResult.ok) {
          sendJson(
            res,
            bodyResult.statusCode,
            {
              ok: false,
              error:
                bodyResult.statusCode === 413 ? 'PayloadTooLarge' : 'FeedbackValidationError',
              message: bodyResult.message,
            },
            corsHeaders
          );
          return;
        }

        const feedbackEnv: FeedbackServiceEnv = options.feedbackEnv ?? {
          token: process.env.GITHUB_FEEDBACK_TOKEN,
          repo: process.env.GITHUB_FEEDBACK_REPO,
          assetBranch: process.env.GITHUB_FEEDBACK_ASSET_BRANCH,
        };

        const submissionResult = await Effect.runPromise(
          Effect.result(
            submitFeedbackToGithubEffect({
              rawPayload: bodyResult.payload,
              clientIp: extractClientIp(req),
              env: feedbackEnv,
              fetchFn: options.feedbackFetchFn,
              rateLimiter: feedbackRateLimiter,
              nowFn: options.nowFn,
            })
          )
        );

        if (Result.isSuccess(submissionResult)) {
          sendJson(
            res,
            201,
            { ok: true, ...submissionResult.success },
            corsHeaders
          );
          return;
        }

        const err = submissionResult.failure;
        switch (err._tag) {
          case 'FeedbackValidationError':
            sendJson(res, 400, { ok: false, error: err._tag, message: err.message }, corsHeaders);
            return;
          case 'FeedbackDuplicateError':
            sendJson(res, 409, { ok: false, error: err._tag, message: err.message }, corsHeaders);
            return;
          case 'FeedbackRateLimitedError':
            sendJson(
              res,
              429,
              {
                ok: false,
                error: err._tag,
                retryAfterSec: err.retryAfterSec,
                message: err.message,
              },
              {
                ...corsHeaders,
                'Retry-After': String(err.retryAfterSec),
              }
            );
            return;
          case 'FeedbackNotConfiguredError':
            sendJson(res, 503, { ok: false, error: err._tag, message: err.message }, corsHeaders);
            return;
          case 'GithubUpstreamError':
            sendJson(res, 502, { ok: false, error: err._tag, message: err.message }, corsHeaders);
            return;
        }
      })();
      return;
    }

    if (!staticDistDir) {
      sendJson(res, 200, { status: 'ok', service: 'werewolf-moderator-backend' });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    const relativeRequestPath = pathname.replace(/^\/+/, '');
    const candidatePath = path.resolve(staticDistDir, relativeRequestPath || 'index.html');

    if (!isPathInsideDir(candidatePath, staticDistDir)) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }

    try {
      const stat = fs.statSync(candidatePath);
      if (stat.isFile()) {
        sendFileResponse(res, candidatePath, pathname, method, stat.size);
        return;
      }
    } catch {
      // File không tồn tại -> xử lý fallback bên dưới
    }

    // Không fallback index.html cho đường dẫn tài nguyên tĩnh bị thiếu
    if (pathname.startsWith('/assets/') || pathname.startsWith('/media/')) {
      sendJson(res, 404, { error: 'Not Found' });
      return;
    }

    const indexPath = path.join(staticDistDir, 'index.html');
    try {
      const indexStat = fs.statSync(indexPath);
      sendFileResponse(res, indexPath, '/index.html', method, indexStat.size);
    } catch {
      sendJson(res, 404, { error: 'Not Found' });
    }
  });

  const io = new SocketIOServer(httpServer, {
    maxHttpBufferSize: 64 * 1024,
    connectionStateRecovery: {
      maxDisconnectionDuration: 5 * 60 * 1000,
      skipMiddlewares: true,
    },
    pingInterval: 15000,
    pingTimeout: 30000,
    perMessageDeflate: false,
    cors:
      corsOrigin === '*'
        ? {
            origin: '*',
            methods: ['GET', 'POST'],
          }
        : {
            origin: corsOrigin.split(','),
            methods: ['GET', 'POST'],
            credentials: true,
          },
  });

  const roomService = new RoomService();
  const timerManager = new TimerManager({
    minNightDelaySec: options.minNightDelaySec,
    maxNightDelaySec: options.maxNightDelaySec,
    hostFailoverGraceMs: options.hostFailoverGraceMs,
    nowFn: options.nowFn,
  });

  socketGateway = new SocketGateway(io, roomService, timerManager);
  socketGateway.registerEvents();

  const start = async (customPort?: number): Promise<number> => {
    const port = customPort ?? options.port ?? parsePort(process.env.PORT, 3001);
    const host = options.host ?? process.env.HOST ?? '0.0.0.0';
    return new Promise<number>((resolve) => {
      httpServer.listen(port, host, () => {
        const address = httpServer.address();
        const actualPort = typeof address === 'object' && address !== null ? address.port : port;
        resolve(actualPort);
      });
    });
  };

  const stop = async (): Promise<void> => {
    timerManager.destroy();
    roomService.destroy();
    socketGateway?.destroy();
    io.disconnectSockets(true);
    return new Promise<void>((resolve, reject) => {
      io.close((err) => {
        if (err && (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
          reject(err);
        } else {
          resolve();
        }
      });
      httpServer.closeAllConnections?.();
    });
  };

  return {
    httpServer,
    io,
    roomService,
    timerManager,
    socketGateway,
    start,
    stop,
  };
}

// Nếu file được gọi trực tiếp bằng node/bun
const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isMain) {
  const app = createServerApp();
  void app.start().then((port) => {
    // eslint-disable-next-line no-console
    console.log(`[Werewolf Backend] Server đang chạy tại http://0.0.0.0:${port}`);
  });

  const shutdown = (signal: string): void => {
    // eslint-disable-next-line no-console
    console.log(`[Werewolf Backend] Nhận tín hiệu ${signal}, đang đóng server...`);
    app.io.emit('room:closed', {
      reason: 'SERVER_RESTART',
      message:
        'Máy chủ đang khởi động lại để cập nhật, vui lòng thử vào lại sau ít giây.',
    });
    void app.stop().finally(() => {
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
