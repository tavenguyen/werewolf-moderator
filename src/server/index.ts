import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Server as SocketIOServer } from 'socket.io';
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
  nowFn?: () => number;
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
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.dat': 'application/octet-stream',
};

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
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
    headers['Cache-Control'] = 'no-store';
  } else if (isHashedAsset) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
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
      sendJson(res, 200, {
        status: 'ok',
        service: 'werewolf-moderator-backend',
        uptimeSec: Math.floor(process.uptime()),
      });
      return;
    }

    if (!staticDistDir) {
      sendJson(res, 200, { status: 'ok', service: 'werewolf-moderator-backend' });
      return;
    }

    const method = req.method ?? 'GET';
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
    cors: {
      origin: corsOrigin === '*' ? '*' : corsOrigin.split(','),
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  const roomService = new RoomService();
  const timerManager = new TimerManager({
    minNightDelaySec: options.minNightDelaySec,
    maxNightDelaySec: options.maxNightDelaySec,
    nowFn: options.nowFn,
  });

  const socketGateway = new SocketGateway(io, roomService, timerManager);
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
    roomService.destroy();
    return new Promise<void>((resolve, reject) => {
      io.close((err) => {
        if (err) reject(err);
        else resolve();
      });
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
    void app.stop().finally(() => {
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
