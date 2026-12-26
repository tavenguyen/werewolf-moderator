import { describe, expect, it, afterEach, spyOn } from 'bun:test';
import { createServerApp } from '../index';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createMockIoServer } from './mockSocket';

describe('Server Recovery, RateLimit Cleanup & Diagnostics', () => {
  let gateway: SocketGateway | null = null;
  let roomService: RoomService | null = null;
  let timerManager: TimerManager | null = null;

  afterEach(() => {
    gateway?.destroy();
    timerManager?.destroy();
    roomService?.destroy();
    gateway = null;
    roomService = null;
    timerManager = null;
  });

  it('sweepRateLimitBuckets removes expired buckets, prunes stale timestamps, and keeps fresh ones', () => {
    const mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager();
    gateway = new SocketGateway(mockIo as any, roomService, timerManager);

    const now = 1_000_000;
    const buckets = (gateway as unknown as { rateLimitBuckets: Map<string, number[]> })
      .rateLimitBuckets;

    buckets.set('expired:1', [now - 120_000, now - 61_000]);
    buckets.set('expired:2', [now - 60_000]);
    buckets.set('mixed:1', [now - 90_000, now - 10_000]);
    buckets.set('fresh:1', [now - 5_000]);

    const deleted = gateway.sweepRateLimitBuckets(now);

    expect(deleted).toBe(2);
    expect(buckets.has('expired:1')).toBe(false);
    expect(buckets.has('expired:2')).toBe(false);
    expect(buckets.get('mixed:1')).toEqual([now - 10_000]);
    expect(buckets.get('fresh:1')).toEqual([now - 5_000]);
  });

  it('destroy() clears maintenance and presence throttle timers and is idempotent', () => {
    const mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager();
    gateway = new SocketGateway(mockIo as any, roomService, timerManager);

    const internal = gateway as unknown as {
      maintenanceTimer: NodeJS.Timeout | null;
      presenceThrottleTimer: NodeJS.Timeout | null;
    };

    expect(internal.maintenanceTimer).not.toBeNull();
    internal.presenceThrottleTimer = setTimeout(() => {}, 60_000);
    internal.presenceThrottleTimer.unref?.();

    gateway.destroy();
    expect(internal.maintenanceTimer).toBeNull();
    expect(internal.presenceThrottleTimer).toBeNull();

    // Calling destroy() a second time is safe / idempotent
    expect(() => gateway?.destroy()).not.toThrow();
    expect(internal.maintenanceTimer).toBeNull();
    expect(internal.presenceThrottleTimer).toBeNull();
  });

  it('logs concise, secret-free info on room disconnect and room:resume failure', async () => {
    const mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager();
    gateway = new SocketGateway(mockIo as any, roomService, timerManager);
    gateway.registerEvents();

    const infoSpy = spyOn(console, 'info').mockImplementation(() => {});
    try {
      const hostSocket = mockIo.createClientSocket();
      const createRes = await new Promise<{ ok: boolean; data?: { roomCode: string; hostToken: string } }>(
        (resolve) => {
          hostSocket.emit('room:create', { isPlayer: true, username: 'SecretHostName' }, resolve);
        }
      );
      expect(createRes.ok).toBe(true);
      const roomCode = createRes.data!.roomCode;
      const hostToken = createRes.data!.hostToken;

      const badToken = 'super-secret-player-token-12345';
      const resumeRes = await new Promise<{ ok: boolean; error?: { code: string } }>((resolve) => {
        hostSocket.emit('room:resume', { roomCode, token: badToken }, resolve);
      });
      expect(resumeRes.ok).toBe(false);
      expect(resumeRes.error?.code).toBe('INVALID_TOKEN');

      const resumeLogs = infoSpy.mock.calls
        .map((c) => c.join(' '))
        .filter((line) => line.includes('[ResumeFailed]'));
      expect(resumeLogs.length).toBe(1);
      expect(resumeLogs[0]).toContain(roomCode);
      expect(resumeLogs[0]).toContain('INVALID_TOKEN');
      expect(resumeLogs[0]).not.toContain(badToken);
      expect(resumeLogs[0]).not.toContain(hostToken);
      expect(resumeLogs[0]).not.toContain('SecretHostName');

      hostSocket.disconnect();
      const disconnectLogs = infoSpy.mock.calls
        .map((c) => c.join(' '))
        .filter((line) => line.includes('[Disconnect]'));
      expect(disconnectLogs.length).toBe(1);
      expect(disconnectLogs[0]).toContain(`room=${roomCode}`);
      expect(disconnectLogs[0]).toContain('phase=LOBBY');
      expect(disconnectLogs[0]).toContain('isHost=true');
      expect(disconnectLogs[0]).toContain('connectedPlayers=0');
      expect(disconnectLogs[0]).not.toContain(hostToken);
      expect(disconnectLogs[0]).not.toContain('SecretHostName');
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('configures 5-min connectionStateRecovery, keeps /health minimal, and cleans up on stop()', async () => {
    const app = createServerApp({ host: '127.0.0.1' });
    const destroySpy = spyOn(app.socketGateway, 'destroy');

    const ioOpts = (
      app.io as unknown as {
        opts?: { connectionStateRecovery?: { maxDisconnectionDuration?: number } };
      }
    ).opts;
    expect(ioOpts?.connectionStateRecovery?.maxDisconnectionDuration).toBe(5 * 60 * 1000);

    const port = await app.start(0);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.status).toBe('ok');
      expect(body.service).toBe('werewolf-moderator-backend');
      expect(typeof body.uptimeSec).toBe('number');
      expect(typeof body.onlineCount).toBe('number');
      expect(body).not.toHaveProperty('memoryRssMb');
      expect(body).not.toHaveProperty('activeRooms');
    } finally {
      await app.stop();
    }

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });
});
