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
import type { RoomState } from '../types';

describe('Plaguebearer ("Kẻ gieo dịch" -> Pestilence) server projections & secrecy', () => {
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

  const setupRoom = async (): Promise<{
    room: RoomState;
    players: Array<{ id: string; name: string }>;
  }> => {
    const roles = ['werewolf', 'seer', 'witch', 'bodyguard', 'villager', 'villager'];
    const hostClient = createClient();
    const createRes: any = await new Promise((resolve) => {
      hostClient.emit('room:create', { isPlayer: false }, resolve);
    });
    const roomCode = createRes.data.roomCode;
    const hostToken = createRes.data.hostToken;
    const players: Array<{ client: MockClientSocket; token: string; id: string; name: string }> = [];

    for (let i = 1; i <= roles.length; i++) {
      const client = createClient();
      const name = `Player ${i}`;
      const joinRes: any = await new Promise((resolve) => {
        client.emit('room:join', { roomCode, username: name }, resolve);
      });
      players.push({
        client,
        token: joinRes.data.playerToken,
        id: joinRes.data.playerId,
        name,
      });
    }

    const startRes: any = await new Promise((resolve) => {
      hostClient.emit(
        'lobby:start',
        { roomCode, token: hostToken, customRoleIds: roles },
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

    const room = roomService.getRoom(roomCode)!;
    expect(room).toBeDefined();
    return {
      room,
      players: players.map((p) => ({ id: p.id, name: p.name })),
    };
  };

  function configurePlaguebearerScenario(room: RoomState, pestilenceAwakened: boolean) {
    const gs = room.gameState!;
    const pb = gs.players[0] as any;
    const infectedAlive = gs.players[1] as any;
    const uninfectedAlive1 = gs.players[2] as any;
    const uninfectedAlive2 = gs.players[3] as any;
    const infectedDead = gs.players[4] as any;
    const madman = gs.players[5] as any;

    pb.roleId = 'plaguebearer';
    pb.initialRoleId = 'plaguebearer';
    pb.faction = 'SOLO';
    pb.isInfected = true;

    infectedAlive.isInfected = true;
    uninfectedAlive1.isInfected = false;
    uninfectedAlive2.isInfected = false;

    infectedDead.isAlive = false;
    infectedDead.isInfected = true;

    madman.roleId = 'madman';
    madman.initialRoleId = 'madman';
    madman.faction = 'VILLAGER';
    madman.madmanState = { fakeRoleId: 'plaguebearer' };

    (gs as any).pestilenceAwakened = pestilenceAwakened;
    gs.phase = 'NIGHT';
    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
    room.nightActionAcks.clear();
    room.currentNightTurnIndex = 0;
    room.nightTurnPlan = [
      {
        turnKey: 'plaguebearer',
        titleVi: 'Kẻ gieo dịch',
        titleEn: 'Plaguebearer',
        activePlayerIds: [pb.id],
        canAct: true,
        durationSeconds: 30,
      } as any,
    ];

    return {
      pb,
      infectedAlive,
      uninfectedAlive1,
      uninfectedAlive2,
      infectedDead,
      madman,
    };
  }

  it('sends infectedPlayerIds and pestilenceAwakened only to the real plaguebearer', async () => {
    const { room } = await setupRoom();
    const { pb, infectedAlive, uninfectedAlive1, uninfectedAlive2, infectedDead, madman } =
      configurePlaguebearerScenario(room, false);

    const pbView = createPlayerPrivateView(room, pb.id)!;
    expect(pbView.roleId).toBe('plaguebearer');
    // Only alive, infected players excluding self
    expect(pbView.skills.infectedPlayerIds).toEqual([infectedAlive.id]);
    expect(pbView.skills.infectedPlayerIds).not.toContain(pb.id);
    expect(pbView.skills.infectedPlayerIds).not.toContain(infectedDead.id);
    expect(pbView.skills.pestilenceAwakened).toBe(false);

    // Other players (including infected & madman disguise) must NEVER receive them
    for (const other of [infectedAlive, uninfectedAlive1, uninfectedAlive2, infectedDead, madman]) {
      const view = createPlayerPrivateView(room, other.id)!;
      expect(view.skills.infectedPlayerIds).toBeUndefined();
      expect(view.skills.pestilenceAwakened).toBeUndefined();
      expect(JSON.stringify(view)).not.toContain('isInfected');
    }

    // PublicRoomView and HostBoardView must NEVER expose infection state or plaguebearer identity
    const publicView = createPublicRoomView(room);
    const hostView = createHostBoardView(room);
    const publicJson = JSON.stringify(publicView);
    const hostJson = JSON.stringify(hostView);
    for (const serialized of [publicJson, hostJson]) {
      expect(serialized).not.toContain('isInfected');
      expect(serialized).not.toContain('infectedPlayerIds');
      expect(serialized).not.toContain('pestilenceAwakened');
    }
  });

  it('computes validTargets excluding self and preferring uninfected while unawakened', async () => {
    const { room } = await setupRoom();
    const { pb, infectedAlive, uninfectedAlive1, uninfectedAlive2, infectedDead, madman } =
      configurePlaguebearerScenario(room, false);

    const pbView = createPlayerPrivateView(room, pb.id)!;
    expect(pbView.canActCurrentTurn).toBe(true);
    expect(pbView.validTargets).not.toContain(pb.id);
    expect(pbView.validTargets).not.toContain(infectedDead.id);
    // Prefers uninfected alive players when some exist
    expect(pbView.validTargets).not.toContain(infectedAlive.id);
    expect(pbView.validTargets).toContain(uninfectedAlive1.id);
    expect(pbView.validTargets).toContain(uninfectedAlive2.id);
    expect(pbView.validTargets).toContain(madman.id);

    // When every other alive player is already infected, fall back to all alive excluding self
    uninfectedAlive1.isInfected = true;
    uninfectedAlive2.isInfected = true;
    madman.isInfected = true;
    const fallbackView = createPlayerPrivateView(room, pb.id)!;
    expect(fallbackView.validTargets).not.toContain(pb.id);
    expect(fallbackView.validTargets).not.toContain(infectedDead.id);
    expect(fallbackView.validTargets.sort()).toEqual(
      [infectedAlive.id, uninfectedAlive1.id, uninfectedAlive2.id, madman.id].sort()
    );
  });

  it('computes all alive excluding self as validTargets when pestilenceAwakened is true', async () => {
    const { room } = await setupRoom();
    const { pb, infectedAlive, uninfectedAlive1, uninfectedAlive2, infectedDead, madman } =
      configurePlaguebearerScenario(room, true);

    const pbView = createPlayerPrivateView(room, pb.id)!;
    expect(pbView.canActCurrentTurn).toBe(true);
    expect(pbView.skills.pestilenceAwakened).toBe(true);
    expect(pbView.validTargets).not.toContain(pb.id);
    expect(pbView.validTargets).not.toContain(infectedDead.id);
    expect(pbView.validTargets.sort()).toEqual(
      [infectedAlive.id, uninfectedAlive1.id, uninfectedAlive2.id, madman.id].sort()
    );
  });
});
