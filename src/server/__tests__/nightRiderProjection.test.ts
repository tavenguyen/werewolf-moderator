import { describe, expect, it, beforeEach, afterEach } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createMockIoServer, type MockSocketIOServer, type MockClientSocket } from './mockSocket';
import {
  createHostBoardView,
  createPlayerPrivateView,
  createPublicRoomView,
} from '../projections';
import type { PlayerState } from '../../engine/types';

type NightRiderPlayerFields = PlayerState & {
  nightRiderBoostUsed?: boolean;
  nightRiderSteerDirection?: 'LEFT' | 'RIGHT' | null;
};

describe('Night Rider Projections & Payload Validation', () => {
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
    gateway = new SocketGateway(mockIo as any, roomService, timerManager);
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

  const setupGame = async () => {
    const hostClient = createClient();
    const createRes: any = await new Promise((resolve) => {
      hostClient.emit('room:create', { isPlayer: false }, resolve);
    });
    const roomCode = createRes.data.roomCode;
    const hostToken = createRes.data.hostToken;

    const players: Array<{ client: MockClientSocket; token: string; id: string }> = [];
    for (let i = 1; i <= 6; i++) {
      const client = createClient();
      const joinRes: any = await new Promise((resolve) => {
        client.emit('room:join', { roomCode, username: `Player ${i}` }, resolve);
      });
      players.push({
        client,
        token: joinRes.data.playerToken,
        id: joinRes.data.playerId,
      });
    }

    const startRes: any = await new Promise((resolve) => {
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

    for (const p of players) {
      const revealRes: any = await new Promise((resolve) => {
        p.client.emit('reveal:confirm', { roomCode, token: p.token }, resolve);
      });
      expect(revealRes.ok).toBe(true);
    }

    return { hostClient, roomCode, hostToken, players };
  };

  it('owner night_rider receives boost/steer state and alive left/right neighbors (skipping dead)', async () => {
    const { roomCode } = await setupGame();
    const room = roomService.getRoom(roomCode)!;
    const sorted = [...room.gameState!.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const [p1, p2, p3, p4, p5, p6] = sorted;

    const rider = p3 as NightRiderPlayerFields;
    rider.roleId = 'night_rider';
    rider.initialRoleId = 'night_rider';
    rider.faction = 'VILLAGER';
    rider.nightRiderBoostUsed = true;
    rider.nightRiderSteerDirection = 'RIGHT';

    // Kill immediate right neighbor p4 so right neighbor should skip to p5
    p4.isAlive = false;

    const view = createPlayerPrivateView(room, p3.id);
    expect(view).not.toBeNull();
    expect(view!.roleId).toBe('night_rider');
    expect(view!.nightRiderBoostUsed).toBe(true);
    expect(view!.nightRiderSteerDirection).toBe('RIGHT');
    expect(view!.aliveLeftNeighbor).toEqual({
      id: p2.id,
      seatIndex: p2.seatIndex,
      username: p2.name,
    });
    expect(view!.aliveRightNeighbor).toEqual({
      id: p5.id,
      seatIndex: p5.seatIndex,
      username: p5.name,
    });

    // Kill p1..p2 wrapping check for p6 (right wraps to p3)
    const riderWrap = p6 as NightRiderPlayerFields;
    riderWrap.roleId = 'night_rider';
    riderWrap.initialRoleId = 'night_rider';
    riderWrap.faction = 'VILLAGER';
    riderWrap.nightRiderBoostUsed = false;
    riderWrap.nightRiderSteerDirection = null;
    p1.isAlive = false;

    const wrapView = createPlayerPrivateView(room, p6.id)!;
    expect(wrapView.nightRiderBoostUsed).toBe(false);
    expect(wrapView.nightRiderSteerDirection).toBeNull();
    expect(wrapView.aliveLeftNeighbor?.id).toBe(p5.id);
    expect(wrapView.aliveRightNeighbor?.id).toBe(p2.id);
  });

  it('other players, PublicRoomView, and HostBoardView NEVER receive night_rider private fields', async () => {
    const { roomCode } = await setupGame();
    const room = roomService.getRoom(roomCode)!;
    const sorted = [...room.gameState!.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const rider = sorted[1] as NightRiderPlayerFields;
    rider.roleId = 'night_rider';
    rider.initialRoleId = 'night_rider';
    rider.faction = 'VILLAGER';
    rider.nightRiderBoostUsed = true;
    rider.nightRiderSteerDirection = 'LEFT';

    const publicView = createPublicRoomView(room) as unknown as Record<string, unknown>;
    expect(publicView.nightRiderBoostUsed).toBeUndefined();
    expect(publicView.nightRiderSteerDirection).toBeUndefined();
    expect(publicView.aliveLeftNeighbor).toBeUndefined();
    expect(publicView.aliveRightNeighbor).toBeUndefined();
    for (const pubPlayer of room.gameState!.players) {
      const pubEntry = (publicView.players as Array<Record<string, unknown>>).find(
        (p) => p.id === pubPlayer.id
      )!;
      expect(pubEntry.nightRiderBoostUsed).toBeUndefined();
      expect(pubEntry.nightRiderSteerDirection).toBeUndefined();
      expect(pubEntry.aliveLeftNeighbor).toBeUndefined();
      expect(pubEntry.aliveRightNeighbor).toBeUndefined();
    }

    const hostView = createHostBoardView(room) as unknown as Record<string, unknown>;
    expect(hostView.nightRiderBoostUsed).toBeUndefined();
    expect(hostView.aliveLeftNeighbor).toBeUndefined();
    expect(hostView.aliveRightNeighbor).toBeUndefined();

    for (const other of sorted) {
      if (other.id === rider.id) continue;
      const otherView = createPlayerPrivateView(room, other.id)! as unknown as Record<
        string,
        unknown
      >;
      expect('nightRiderBoostUsed' in otherView).toBe(false);
      expect('nightRiderSteerDirection' in otherView).toBe(false);
      expect('aliveLeftNeighbor' in otherView).toBe(false);
      expect('aliveRightNeighbor' in otherView).toBe(false);
    }
  });

  it('madman with fakeRoleId = night_rider receives valid neighbor hints without leaking madman status', async () => {
    const { roomCode } = await setupGame();
    const room = roomService.getRoom(roomCode)!;
    const sorted = [...room.gameState!.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const [p1, p2, p3] = sorted;

    p2.roleId = 'madman';
    p2.initialRoleId = 'madman';
    p2.faction = 'VILLAGER';
    p2.madmanState = {
      fakeRoleId: 'night_rider',
      noiseSeed: 42,
    } as NonNullable<PlayerState['madmanState']>;

    const madmanView = createPlayerPrivateView(room, p2.id)!;
    expect(madmanView.roleId).toBe('night_rider');
    expect(madmanView.initialRoleId).toBe('night_rider');
    expect(madmanView.faction).toBe('VILLAGER');
    expect(madmanView.nightRiderBoostUsed).toBe(false);
    expect(madmanView.nightRiderSteerDirection).toBeNull();
    expect(madmanView.aliveLeftNeighbor).toEqual({
      id: p1.id,
      seatIndex: p1.seatIndex,
      username: p1.name,
    });
    expect(madmanView.aliveRightNeighbor).toEqual({
      id: p3.id,
      seatIndex: p3.seatIndex,
      username: p3.name,
    });
    expect((madmanView as unknown as Record<string, unknown>).madmanState).toBeUndefined();
    expect(JSON.stringify(madmanView)).not.toContain('madman');
  });

  it('night_rider turn computes valid patrol targets excluding self', async () => {
    const { roomCode } = await setupGame();
    const room = roomService.getRoom(roomCode)!;
    const sorted = [...room.gameState!.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const rider = sorted[0] as NightRiderPlayerFields;
    rider.roleId = 'night_rider';
    rider.initialRoleId = 'night_rider';
    rider.faction = 'VILLAGER';

    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
    room.nightTurnPlan = [
      {
        roleId: 'night_rider',
        turnKey: 'night_rider',
        priority: 21,
        titleVi: 'Kỵ Sĩ Đêm',
        titleEn: 'Night Rider',
        activePlayerIds: [rider.id],
        isFake: false,
        canAct: true,
        audioKey: 'night_night_rider',
      },
    ];
    room.currentNightTurnIndex = 0;
    room.nightActionAcks.clear();

    const view = createPlayerPrivateView(room, rider.id)!;
    expect(view.canActCurrentTurn).toBe(true);
    expect(view.validTargets).not.toContain(rider.id);
    expect(view.validTargets.length).toBe(5);
  });

  it('socketGateway rejects invalid steerDirection and patrolTargetId for night_rider', async () => {
    const { roomCode, players } = await setupGame();
    const room = roomService.getRoom(roomCode)!;
    const riderPlayer = players[0];
    const riderState = room.gameState!.players.find((p) => p.id === riderPlayer.id)!;
    riderState.roleId = 'night_rider';
    riderState.initialRoleId = 'night_rider';
    riderState.faction = 'VILLAGER';

    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
    room.nightTurnPlan = [
      {
        roleId: 'night_rider',
        turnKey: 'night_rider',
        priority: 21,
        titleVi: 'Kỵ Sĩ Đêm',
        titleEn: 'Night Rider',
        activePlayerIds: [riderPlayer.id],
        isFake: false,
        canAct: true,
        audioKey: 'night_night_rider',
      },
    ];
    room.currentNightTurnIndex = 0;
    room.nightActionAcks.clear();

    const badSteerRes: any = await new Promise((resolve) => {
      riderPlayer.client.emit(
        'night:action',
        {
          roomCode,
          token: riderPlayer.token,
          roleId: 'night_rider',
          action: { steerDirection: 'UP' },
        },
        resolve
      );
    });
    expect(badSteerRes.ok).toBe(false);
    expect(badSteerRes.error.code).toBe('INVALID_PAYLOAD');

    const badTargetRes: any = await new Promise((resolve) => {
      riderPlayer.client.emit(
        'night:action',
        {
          roomCode,
          token: riderPlayer.token,
          roleId: 'night_rider',
          action: { steerDirection: 'LEFT', patrolTargetId: 12345 },
        },
        resolve
      );
    });
    expect(badTargetRes.ok).toBe(false);
    expect(badTargetRes.error.code).toBe('INVALID_PAYLOAD');
  });
});
