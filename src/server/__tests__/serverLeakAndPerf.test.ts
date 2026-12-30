import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';
import type { ServerResponse } from '../types';

function emitAck<T = unknown>(
  socket: MockClientSocket,
  event: string,
  payload: unknown
): Promise<ServerResponse<T>> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: ServerResponse<T>) => resolve(res));
  });
}

describe('Server leak & async scrypt concurrency regression gate', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  const sockets: MockClientSocket[] = [];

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
    for (const s of sockets) {
      s.disconnect();
    }
    sockets.length = 0;
    gateway.destroy();
    roomService.destroy();
    mockIo.close();
  });

  it('does not leak nightDisconnectGraceTimers, rooms, recentCreateRequests, or rateLimitBuckets across 40 room lifecycles', async () => {
    for (let i = 0; i < 40; i += 1) {
      const host = mockIo.createClientSocket();
      sockets.push(host);
      const createRes = await emitAck<{ roomCode: string; hostToken: string }>(
        host,
        'room:create',
        { isPlayer: false, clientRequestId: `leak-req-${i}` }
      );
      expect(createRes.ok).toBe(true);
      if (!createRes.ok) throw new Error('create failed');
      const { roomCode, hostToken } = createRes.data;

      const room = roomService.getRoom(roomCode);
      if (room) {
        timerManager.startNightDisconnectGraceTimer(room, () => {}, 60);
      }

      if (i % 2 === 0) {
        const closeRes = await emitAck(host, 'host:close_room', { roomCode, token: hostToken });
        expect(closeRes.ok).toBe(true);
      } else {
        roomService.deleteRoom(roomCode);
      }
      host.disconnect();
    }

    const activeRooms = roomService.listPublicRooms();
    expect(activeRooms).toHaveLength(0);

    const graceTimers = (timerManager as unknown as { nightDisconnectGraceTimers: Map<string, unknown> })
      .nightDisconnectGraceTimers;
    expect(graceTimers.size).toBe(0);

    gateway.destroy();
    roomService.destroy();

    const rateBuckets = (gateway as unknown as { rateLimitBuckets: Map<string, unknown> })
      .rateLimitBuckets;
    const recentCreate = (roomService as unknown as { recentCreateRequests: Map<string, unknown> })
      .recentCreateRequests;
    expect(rateBuckets.size).toBe(0);
    expect(recentCreate.size).toBe(0);
  });

  it('handles 10 concurrent password room:join requests via async scrypt without stalling event loop > 250ms', async () => {
    const host = mockIo.createClientSocket();
    sockets.push(host);
    const createRes = await emitAck<{ roomCode: string; hostToken: string }>(
      host,
      'room:create',
      { isPlayer: false, password: '2468' }
    );
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) throw new Error('create failed');
    const { roomCode } = createRes.data;

    let maxTimerLagMs = 0;
    let lastTick = performance.now();
    const lagProbe = setInterval(() => {
      const now = performance.now();
      maxTimerLagMs = Math.max(maxTimerLagMs, now - lastTick - 10);
      lastTick = now;
    }, 10);

    try {
      const joinPromises = Array.from({ length: 10 }, (_, idx) => {
        const player = mockIo.createClientSocket();
        sockets.push(player);
        return emitAck(player, 'room:join', {
          roomCode,
          username: `Player${idx + 1}`,
          password: '2468',
        });
      });
      const results = await Promise.all(joinPromises);
      for (const r of results) {
        expect(r.ok).toBe(true);
      }
    } finally {
      clearInterval(lagProbe);
    }

    expect(maxTimerLagMs).toBeLessThan(250);
  });
});
