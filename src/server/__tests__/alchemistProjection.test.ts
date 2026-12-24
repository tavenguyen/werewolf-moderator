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

describe('Alchemist ("Luyện đan sư") server projections & secrecy', () => {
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

  const setupRoom = async (): Promise<{ room: RoomState }> => {
    const roles = ['werewolf', 'seer', 'witch', 'bodyguard', 'villager', 'villager'];
    const hostClient = createClient();
    const createRes: any = await new Promise((resolve) => {
      hostClient.emit('room:create', { isPlayer: false }, resolve);
    });
    const roomCode = createRes.data.roomCode;
    const hostToken = createRes.data.hostToken;
    const players: Array<{ client: MockClientSocket; token: string; id: string }> = [];

    for (let i = 1; i <= roles.length; i++) {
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
    return { room };
  };

  function configureAlchemistScenario(room: RoomState, turnKey: string = 'alchemist') {
    const gs = room.gameState!;
    const alchemist = gs.players[0] as any;
    const poisonedVictim = gs.players[1] as any;
    const sustainedVictim = gs.players[2] as any;
    const futureVictim = gs.players[3] as any;
    const deadPlayer = gs.players[4] as any;
    const madman = gs.players[5] as any;

    alchemist.roleId = 'alchemist';
    alchemist.initialRoleId = 'alchemist';
    alchemist.faction = 'VILLAGER';

    gs.roundNumber = 2;
    (gs as any).alchemistCleanseUsed = true;
    (gs as any).alchemistSustainUsed = false;
    (gs as any).alchemistPoisonUsed = true;
    (gs as any).alchemistCleanseResult = {
      targetId: poisonedVictim.id,
      hadDebuff: true,
    };

    poisonedVictim.isAlive = true;
    poisonedVictim.delayedDeathDay = 2;
    poisonedVictim.delayedDeathCause = 'ALCHEMIST_POISON';

    sustainedVictim.isAlive = true;
    sustainedVictim.delayedDeathDay = 2;
    sustainedVictim.delayedDeathCause = 'SUSTAINED_FATAL';

    futureVictim.isAlive = true;
    futureVictim.delayedDeathDay = 3;
    futureVictim.delayedDeathCause = 'ALCHEMIST_POISON';

    deadPlayer.isAlive = false;
    deadPlayer.delayedDeathDay = 2;
    deadPlayer.delayedDeathCause = 'ALCHEMIST_POISON';

    madman.roleId = 'madman';
    madman.initialRoleId = 'madman';
    madman.faction = 'VILLAGER';
    madman.madmanState = { fakeRoleId: 'alchemist' };

    gs.phase = 'NIGHT';
    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
    room.nightActionAcks.clear();
    room.currentNightTurnIndex = 0;
    room.nightTurnPlan = [
      {
        turnKey,
        titleVi: 'Luyện đan sư',
        titleEn: 'Alchemist',
        activePlayerIds: [alchemist.id],
        canAct: true,
        durationSeconds: 30,
      } as any,
    ];

    return {
      alchemist,
      poisonedVictim,
      sustainedVictim,
      futureVictim,
      deadPlayer,
      madman,
    };
  }

  it('sends alchemist*Used and alchemistCleanseResult only to the real alchemist', async () => {
    const { room } = await setupRoom();
    const { alchemist, poisonedVictim, sustainedVictim, futureVictim, deadPlayer, madman } =
      configureAlchemistScenario(room);

    const alchemistView = createPlayerPrivateView(room, alchemist.id)!;
    expect(alchemistView.roleId).toBe('alchemist');
    expect(alchemistView.skills.alchemistCleanseUsed).toBe(true);
    expect(alchemistView.skills.alchemistSustainUsed).toBe(false);
    expect(alchemistView.skills.alchemistPoisonUsed).toBe(true);
    expect(alchemistView.skills.alchemistCleanseResult).toEqual({
      targetId: poisonedVictim.id,
      hadDebuff: true,
    });

    for (const other of [poisonedVictim, sustainedVictim, futureVictim, deadPlayer, madman]) {
      const view = createPlayerPrivateView(room, other.id)!;
      expect(view.skills.alchemistCleanseUsed).toBeUndefined();
      expect(view.skills.alchemistSustainUsed).toBeUndefined();
      expect(view.skills.alchemistPoisonUsed).toBeUndefined();
      expect(view.skills.alchemistCleanseResult).toBeUndefined();
    }
  });

  it('computes validTargets as all living players for both alchemist and night_alchemist turns', async () => {
    for (const turnKey of ['alchemist', 'night_alchemist']) {
      const { room } = await setupRoom();
      const { alchemist, poisonedVictim, sustainedVictim, futureVictim, deadPlayer, madman } =
        configureAlchemistScenario(room, turnKey);

      const view = createPlayerPrivateView(room, alchemist.id)!;
      expect(view.canActCurrentTurn).toBe(true);
      expect(view.validTargets.sort()).toEqual(
        [alchemist.id, poisonedVictim.id, sustainedVictim.id, futureVictim.id, madman.id].sort()
      );
      expect(view.validTargets).not.toContain(deadPlayer.id);
    }
  });

  it('sends delayedDeathWarning only to living victims whose delayedDeathDay matches current roundNumber', async () => {
    const { room } = await setupRoom();
    const { alchemist, poisonedVictim, sustainedVictim, futureVictim, deadPlayer, madman } =
      configureAlchemistScenario(room);

    expect(createPlayerPrivateView(room, poisonedVictim.id)!.skills.delayedDeathWarning).toBe(
      'ALCHEMIST_POISON'
    );
    expect(createPlayerPrivateView(room, sustainedVictim.id)!.skills.delayedDeathWarning).toBe(
      'SUSTAINED_FATAL'
    );

    // Other living players, future-day victims, and dead players must not see a warning
    for (const other of [alchemist, futureVictim, deadPlayer, madman]) {
      expect(createPlayerPrivateView(room, other.id)!.skills.delayedDeathWarning).toBeUndefined();
    }
  });

  it('never leaks delayedDeathWarning or alchemistCleanseResult in PublicRoomView or HostBoardView', async () => {
    const { room } = await setupRoom();
    configureAlchemistScenario(room);

    const publicJson = JSON.stringify(createPublicRoomView(room));
    const hostJson = JSON.stringify(createHostBoardView(room));

    for (const serialized of [publicJson, hostJson]) {
      expect(serialized).not.toContain('delayedDeathWarning');
      expect(serialized).not.toContain('delayedDeathDay');
      expect(serialized).not.toContain('delayedDeathCause');
      expect(serialized).not.toContain('alchemistCleanseResult');
      expect(serialized).not.toContain('alchemistCleanseUsed');
      expect(serialized).not.toContain('alchemistSustainUsed');
      expect(serialized).not.toContain('alchemistPoisonUsed');
      expect(serialized).not.toContain('ALCHEMIST_POISON');
      expect(serialized).not.toContain('SUSTAINED_FATAL');
    }
  });
});
