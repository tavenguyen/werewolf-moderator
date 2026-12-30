import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';
import type { ServerResponse } from '../types';

const TARGET_EVENTS = [
  'room:create',
  'room:join',
  'room:resume',
  'lobby:updateSettings',
  'night:action',
  'day:vote',
  'room:reaction',
  'room:list',
  'host:setReactionsEnabled',
] as const;

const REQUIRES_ROOM_CODE_EVENTS = [
  'room:join',
  'room:resume',
  'lobby:updateSettings',
  'night:action',
  'day:vote',
  'room:reaction',
  'host:setReactionsEnabled',
] as const;

function drainImmediate(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function emitWithAck(
  socket: MockClientSocket,
  event: string,
  payload: unknown
): Promise<ServerResponse | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(undefined);
      }
    }, 50);

    socket.emit(event, payload, (res: ServerResponse) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(res);
      }
    });
  });
}

function makeProtoPollutionPayload(): unknown {
  return JSON.parse('{"__proto__":{"polluted":true},"roomCode":"ABCD"}');
}

describe('Socket payload fuzz & resilience gates', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  const clients: MockClientSocket[] = [];

  beforeEach(() => {
    mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager({
      minNightDelaySec: 5,
      maxNightDelaySec: 5,
      nightIntroDurationMs: 0,
    });
    gateway = new SocketGateway(mockIo as never, roomService, timerManager);
    gateway.registerEvents();
  });

  afterEach(() => {
    for (const c of clients) {
      c.disconnect();
    }
    clients.length = 0;
    gateway.destroy();
    roomService.destroy();
    mockIo.close();
  });

  const createClient = (): MockClientSocket => {
    const c = mockIo.createClientSocket();
    clients.push(c);
    return c;
  };

  it('không crash, không prototype pollution và không throw khi nhận payload độc hại (có và không có ack)', async () => {
    const client = createClient();
    const createRes = await emitWithAck(client, 'room:create', { isPlayer: false });
    expect(createRes?.ok).toBe(true);
    const roomCode = (createRes?.data as { roomCode?: string } | undefined)?.roomCode ?? 'ABCD';
    const hostToken = (createRes?.data as { hostToken?: string } | undefined)?.hostToken ?? 'invalid';

    const oversizedToken = 't'.repeat(200_000);
    const oversizedBlob = 'x'.repeat(200_000);

    const adversarialPayloads: unknown[] = [
      null,
      undefined,
      [],
      [1, 'a', null],
      0,
      -1,
      42,
      Number.NaN,
      true,
      false,
      '',
      'not-an-object',
      makeProtoPollutionPayload(),
      { roomCode: null, playerToken: null, hostToken: null },
      { roomCode, hostToken, settings: null },
      { roomCode, hostToken, settings: { injectedBlob: oversizedBlob } },
      { roomCode, hostToken: oversizedToken, settings: {} },
      { roomCode, playerToken: oversizedToken, action: null },
      { roomCode, playerToken: oversizedToken, targetId: Number.NaN },
      { roomCode, playerToken: oversizedToken, emoji: oversizedBlob },
      { roomCode, hostToken: oversizedToken, enabled: 'yes' },
      { roomCode: oversizedBlob, password: oversizedToken },
    ];

    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown) => {
      uncaught.push(err);
    };
    process.on('uncaughtException', onUncaught);

    try {
      for (const event of TARGET_EVENTS) {
        for (const payload of adversarialPayloads) {
          // Thiếu ack callback
          expect(() => client.emit(event, payload)).not.toThrow();
        }
      }
      await drainImmediate();

      // Có ack callback: mọi event yêu cầu roomCode phải trả ok: false cho payload sai kiểu
      const malformedOnly: unknown[] = [
        null,
        undefined,
        [],
        42,
        Number.NaN,
        makeProtoPollutionPayload(),
        { roomCode, hostToken: oversizedToken, settings: null },
        { roomCode, playerToken: oversizedToken, action: null },
      ];

      for (const event of REQUIRES_ROOM_CODE_EVENTS) {
        for (const payload of malformedOnly) {
          const res = await emitWithAck(client, event, payload);
          expect(res).toBeDefined();
          expect(res?.ok).toBe(false);
        }
      }

      // Kiểm tra riêng các payload đặc thù cho room:create & room:list có ack
      for (const payload of [null, undefined, [], 42, Number.NaN, makeProtoPollutionPayload()]) {
        const listRes = await emitWithAck(client, 'room:list', payload);
        if (listRes !== undefined) {
          expect(typeof listRes.ok).toBe('boolean');
        }
        const createBadRes = await emitWithAck(client, 'room:create', payload);
        if (createBadRes !== undefined) {
          expect(typeof createBadRes.ok).toBe('boolean');
        }
      }

      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
});
