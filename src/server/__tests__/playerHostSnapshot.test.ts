import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { SocketGateway } from '../socketGateway';
import { TimerManager } from '../timerManager';
import type { PlayerPrivateView } from '../types';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';

describe('PLAYER_HOST room:playerSnapshot delivery', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  const clientSockets: MockClientSocket[] = [];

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
    for (const c of clientSockets) {
      c.disconnect();
    }
    clientSockets.length = 0;
    roomService.destroy();
    mockIo.close();
  });

  const createClient = (): MockClientSocket => {
    const c = mockIo.createClientSocket();
    const serverSock = mockIo.sockets.get(c.id);
    if (serverSock) {
      mockIo.addSocketToRoom(c.id, serverSock);
    }
    clientSockets.push(c);
    return c;
  };

  it('PLAYER_HOST always receives room:playerSnapshot with roleId at DAY_DISCUSS and after room:resume', async () => {
    const hostClient = createClient();
    const hostSnapshots: PlayerPrivateView[] = [];
    hostClient.on('room:playerSnapshot', (view: PlayerPrivateView) => {
      hostSnapshots.push(view);
    });

    const createRes = await new Promise<{
      ok: boolean;
      data: { roomCode: string; hostToken: string; playerId: string; playerToken: string };
    }>((resolve) => {
      hostClient.emit('room:create', { isPlayer: true, username: 'HostPlayer' }, resolve);
    });
    expect(createRes.ok).toBe(true);

    const { roomCode, hostToken, playerId: hostPlayerId, playerToken: hostPlayerToken } = createRes.data;
    expect(hostPlayerId).toBeTruthy();

    const otherPlayers: Array<{ client: MockClientSocket; token: string }> = [];
    for (let i = 2; i <= 6; i++) {
      const client = createClient();
      const joinRes = await new Promise<{ ok: boolean; data: { playerToken: string } }>((resolve) => {
        client.emit('room:join', { roomCode, username: `Player ${i}` }, resolve);
      });
      expect(joinRes.ok).toBe(true);
      otherPlayers.push({ client, token: joinRes.data.playerToken });
    }

    const startRes = await new Promise<{ ok: boolean }>((resolve) => {
      hostClient.emit(
        'lobby:start',
        {
          roomCode,
          token: hostToken,
          customRoleIds: ['werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager'],
        },
        resolve
      );
    });
    expect(startRes.ok).toBe(true);

    // Confirm role reveal for host player and all other players
    const hostRevealRes = await new Promise<{ ok: boolean }>((resolve) => {
      hostClient.emit('reveal:confirm', { roomCode, token: hostPlayerToken }, resolve);
    });
    expect(hostRevealRes.ok).toBe(true);

    for (const p of otherPlayers) {
      const revealRes = await new Promise<{ ok: boolean }>((resolve) => {
        p.client.emit('reveal:confirm', { roomCode, token: p.token }, resolve);
      });
      expect(revealRes.ok).toBe(true);
    }

    const room = roomService.getRoom(roomCode);
    expect(room).toBeDefined();
    expect(room?.gameState).toBeDefined();

    // Clear prior snapshots, advance to DAY_DISCUSS, and broadcast
    hostSnapshots.length = 0;
    room!.gameState!.phase = 'DAY_DISCUSS';
    room!.gameState!.dayState = {
      discussionSecondsRemaining: 120,
      voteLockRemainingSeconds: 0,
      voteLocked: false,
      isPaused: false,
      extensionsUsed: 0,
      ballots: {},
    };
    (gateway as unknown as { broadcastRoom: (r: typeof room) => void }).broadcastRoom(room);
    await new Promise((resolve) => setImmediate(resolve));

    expect(hostSnapshots.length).toBeGreaterThanOrEqual(1);
    const daySnapshot = hostSnapshots[hostSnapshots.length - 1];
    expect(daySnapshot.playerId).toBe(hostPlayerId);
    expect(typeof daySnapshot.roleId).toBe('string');
    expect(daySnapshot.roleId.length).toBeGreaterThan(0);

    // Simulate reconnect via room:resume on a fresh socket
    hostClient.disconnect();
    const reconnectedHostClient = createClient();
    const reconnectedSnapshots: PlayerPrivateView[] = [];
    reconnectedHostClient.on('room:playerSnapshot', (view: PlayerPrivateView) => {
      reconnectedSnapshots.push(view);
    });

    const resumeRes = await new Promise<{
      ok: boolean;
      data: { isHost: boolean; isPlayer: boolean; playerId?: string };
    }>((resolve) => {
      reconnectedHostClient.emit('room:resume', { roomCode, token: hostToken }, resolve);
    });
    expect(resumeRes.ok).toBe(true);
    expect(resumeRes.data.isHost).toBe(true);
    expect(resumeRes.data.isPlayer).toBe(true);
    expect(resumeRes.data.playerId).toBe(hostPlayerId);

    await new Promise((resolve) => setImmediate(resolve));
    expect(reconnectedSnapshots.length).toBeGreaterThanOrEqual(1);
    const resumedSnapshot = reconnectedSnapshots[reconnectedSnapshots.length - 1];
    expect(resumedSnapshot.playerId).toBe(hostPlayerId);
    expect(resumedSnapshot.roleId).toBe(daySnapshot.roleId);
  });
});
