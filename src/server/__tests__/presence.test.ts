import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { createServerApp, type ServerAppInstance } from '../index';
import { RoomService } from '../roomService';
import { SocketGateway } from '../socketGateway';
import { TimerManager } from '../timerManager';
import type { PresenceUpdatePayload, ServerResponse } from '../types';
import {
  createMockIoServer,
  type MockClientSocket,
  type MockSocketIOServer,
} from './mockSocket';

function flushImmediate(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 3000,
  label: string | (() => string) = 'condition'
): Promise<void> {
  if (predicate()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        clearInterval(timer);
        const msg = typeof label === 'function' ? label() : label;
        reject(new Error(`Timed out waiting for ${msg}`));
      }
    }, 15);
  });
}

describe('Presence Tracking - Unit (MockSocketIOServer + SocketGateway)', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  const clientSockets: MockClientSocket[] = [];

  beforeEach(() => {
    mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager();
    gateway = new SocketGateway(mockIo as never, roomService, timerManager);
    gateway.registerEvents();
  });

  afterEach(() => {
    for (const c of clientSockets) {
      c.disconnect();
    }
    clientSockets.length = 0;
    roomService.destroy();
    mockIo.close();
  });

  const createClient = (): MockClientSocket => {
    const c = mockIo.createClientSocket();
    clientSockets.push(c);
    return c;
  };

  it('khởi tạo getOnlineCount() bằng 0', () => {
    expect(gateway.getOnlineCount()).toBe(0);
  });

  it('cập nhật số lượng online từ 1 lên 2 và phát presence:update khi 2 client kết nối', async () => {
    const updates1: number[] = [];
    const updates2: number[] = [];

    const c1 = createClient();
    c1.on('presence:update', (payload: PresenceUpdatePayload) => {
      updates1.push(payload.onlineCount);
    });
    expect(gateway.getOnlineCount()).toBe(1);
    await flushImmediate();

    const c2 = createClient();
    c2.on('presence:update', (payload: PresenceUpdatePayload) => {
      updates2.push(payload.onlineCount);
    });
    expect(gateway.getOnlineCount()).toBe(2);
    await flushImmediate();

    await waitForCondition(() => updates1.includes(2), 2500, 'presence throttled update to 2');
    expect(updates1).toEqual([1, 2]);
    expect(updates2).toEqual([2]);
  });

  it('giảm số lượng online về 1 và phát presence:update cho client còn lại khi 1 client ngắt kết nối', async () => {
    const c1 = createClient();
    const c2 = createClient();
    const updates1: number[] = [];
    c1.on('presence:update', (payload: PresenceUpdatePayload) => {
      updates1.push(payload.onlineCount);
    });
    await waitForCondition(() => updates1.includes(2), 2500, 'presence throttled update to 2');

    updates1.length = 0;
    c2.disconnect();
    expect(gateway.getOnlineCount()).toBe(1);
    await waitForCondition(() => updates1.includes(1), 2500, 'presence throttled update to 1');
    expect(updates1).toEqual([1]);
  });

  it('ngắt kết nối trùng lặp không làm giảm onlineCount xuống dưới 0', async () => {
    const c1 = createClient();
    const serverSock = mockIo.sockets.get(c1.id);
    expect(serverSock).toBeDefined();
    expect(gateway.getOnlineCount()).toBe(1);

    c1.disconnect();
    expect(gateway.getOnlineCount()).toBe(0);

    // Kích hoạt disconnect trùng lặp từ client và server socket
    c1.disconnect();
    serverSock?.trigger('disconnect');
    await flushImmediate();

    expect(gateway.getOnlineCount()).toBe(0);
  });

  it('presence:get trả về { ok: true, data: { onlineCount } }', async () => {
    const c1 = createClient();
    createClient();
    await flushImmediate();

    const res = await new Promise<ServerResponse<PresenceUpdatePayload>>((resolve) => {
      c1.emit('presence:get', resolve);
    });

    expect(res).toEqual({ ok: true, data: { onlineCount: 2 } });
  });
});

describe('Presence Tracking - Integration (createServerApp + socket.io-client)', () => {
  let app: ServerAppInstance | null = null;
  let port = 0;
  const clients: ClientSocket[] = [];

  beforeEach(async () => {
    app = createServerApp();
    port = await app.start(0);
  });

  afterEach(async () => {
    for (const client of clients) {
      client.removeAllListeners();
      client.close();
    }
    clients.length = 0;
    if (app) {
      await app.stop();
      app = null;
    }
  });

  function connectClient(): { socket: ClientSocket; updates: number[]; errors: string[] } {
    const socket = ioClient(`http://127.0.0.1:${port}`, {
      autoConnect: false,
      reconnection: false,
      forceNew: true,
      transports: ['websocket'],
    });
    const updates: number[] = [];
    const errors: string[] = [];
    socket.on('presence:update', (payload: PresenceUpdatePayload) => {
      updates.push(payload.onlineCount);
    });
    socket.on('connect_error', (err: Error) => {
      errors.push(err.message);
    });
    clients.push(socket);
    socket.connect();
    return { socket, updates, errors };
  }

  it('theo dõi presence realtime qua Socket.io và HTTP endpoints (/api/presence, /health)', async () => {
    const c1 = connectClient();
    const c2 = connectClient();

    await waitForCondition(
      () => c1.updates.at(-1) === 2 && c2.updates.at(-1) === 2,
      3000,
      () =>
        `both clients to receive onlineCount 2 (c1=${JSON.stringify(c1.updates)}, c2=${JSON.stringify(c2.updates)}, err1=${JSON.stringify(c1.errors)}, err2=${JSON.stringify(c2.errors)}, online=${app?.socketGateway.getOnlineCount()})`
    );

    const presenceRes = await fetch(`http://127.0.0.1:${port}/api/presence`);
    expect(presenceRes.status).toBe(200);
    expect(await presenceRes.json()).toEqual({ ok: true, onlineCount: 2 });

    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      status: string;
      service: string;
      uptimeSec: number;
      onlineCount: number;
    };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.service).toBe('werewolf-moderator-backend');
    expect(healthJson.onlineCount).toBe(2);

    const postRes = await fetch(`http://127.0.0.1:${port}/api/presence`, {
      method: 'POST',
    });
    expect(postRes.status).toBe(405);
    expect(await postRes.json()).toEqual({
      ok: false,
      error: 'MethodNotAllowed',
      message: 'Method Not Allowed',
    });

    const optionsRes = await fetch(`http://127.0.0.1:${port}/api/presence`, {
      method: 'OPTIONS',
    });
    expect(optionsRes.status).toBe(204);
    expect(optionsRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(optionsRes.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
    expect(optionsRes.headers.get('access-control-allow-headers')).toBe('Content-Type');

    c2.socket.disconnect();

    await waitForCondition(
      () => c1.updates.at(-1) === 1,
      3000,
      'remaining client to receive onlineCount 1'
    );

    const afterDisconnectRes = await fetch(`http://127.0.0.1:${port}/api/presence`);
    expect(afterDisconnectRes.status).toBe(200);
    expect(await afterDisconnectRes.json()).toEqual({ ok: true, onlineCount: 1 });
  });
});
