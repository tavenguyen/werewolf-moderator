import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createInitialLunarState } from '../../engine/lunarEvents';
import { createInitialDayState } from '../../engine/voting';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';

describe('Realtime Backend - Untimed Special Phases & Host AFK Skip', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  const clientSockets: MockClientSocket[] = [];

  beforeEach(() => {
    mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager({
      minNightDelaySec: 0.05,
      maxNightDelaySec: 0.05,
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

  const emitAck = <T = any>(client: MockClientSocket, event: string, payload: unknown): Promise<T> =>
    new Promise((resolve) => {
      client.emit(event, payload, resolve);
    });

  const setupStartedRoom = async (
    roles: string[] = ['werewolf', 'werewolf', 'hunter', 'hunter', 'villager', 'villager']
  ) => {
    const hostClient = createClient();
    const createRes = await emitAck(hostClient, 'room:create', { isPlayer: false });
    const roomCode: string = createRes.data.roomCode;
    const hostToken: string = createRes.data.hostToken;

    const players: Array<{ client: MockClientSocket; token: string; id: string; name: string }> = [];
    for (let i = 1; i <= roles.length; i++) {
      const client = createClient();
      const joinRes = await emitAck(client, 'room:join', { roomCode, username: `Player ${i}` });
      players.push({
        client,
        token: joinRes.data.playerToken,
        id: joinRes.data.playerId,
        name: `Player ${i}`,
      });
    }

    const startRes = await emitAck(hostClient, 'lobby:start', {
      roomCode,
      token: hostToken,
      customRoleIds: roles,
    });
    expect(startRes.ok).toBe(true);

    for (const p of players) {
      const revealRes = await emitAck(p.client, 'reveal:confirm', {
        roomCode,
        token: p.token,
      });
      expect(revealRes.ok).toBe(true);
    }

    const room = roomService.getRoom(roomCode)!;
    return { hostClient, roomCode, hostToken, players, room };
  };

  it('enterUntimedPhase clears timers and sets deadlineAt = null for all 6 special phases', async () => {
    const { room } = await setupStartedRoom();
    const phases = [
      'HUNTER_SHOT',
      'MAYOR_SUCCESSION',
      'LUNAR_SEANCE',
      'LAST_ECHO_MARK',
      'DAY_VOTE',
    ] as const;

    for (const phase of phases) {
      timerManager.enterUntimedPhase(room, phase);
      expect(room.timers.phase).toBe(phase);
      expect(room.timers.deadlineAt).toBeNull();
      expect(room.timers.serverCutoffAt).toBeNull();
      expect(room.timers.timerId).toBeNull();
      expect(room.timers.isPaused).toBe(false);
    }
  });

  it('host:skipSpecialPhase rejects non-host and mismatched expectedPhase / expectedActorId (Hunter chain)', async () => {
    const { hostClient, roomCode, hostToken, players, room } = await setupStartedRoom([
      'werewolf',
      'hunter',
      'hunter',
      'villager',
      'villager',
      'villager',
    ]);

    const hunters = room.gameState!.players.filter((p) => p.roleId === 'hunter');
    const hunter1 = players.find((p) => p.id === hunters[0].id)!;
    const hunter2 = players.find((p) => p.id === hunters[1].id)!;
    room.gameState!.phase = 'HUNTER_SHOT';
    room.gameState!.pendingHunterShotPlayerId = hunter1.id;
    room.gameState!.previousPhaseBeforeHunter = 'DAY_DISCUSS';
    room.gameState!.players.find((p) => p.id === hunter1.id)!.isAlive = false;
    room.players.get(hunter1.id)!.isAlive = false;
    timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');

    // Non-host rejected
    const nonHost = players.find((p) => p.id !== hunter1.id && p.id !== hunter2.id)!;
    const nonHostRes = await emitAck(nonHost.client, 'host:skipSpecialPhase', {
      roomCode,
      token: nonHost.token,
      expectedPhase: 'HUNTER_SHOT',
      expectedActorId: hunter1.id,
    });
    expect(nonHostRes.ok).toBe(false);
    expect(nonHostRes.error.code).toBe('NOT_HOST');

    // Wrong phase rejected
    const wrongPhaseRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'MAYOR_SUCCESSION',
      expectedActorId: hunter1.id,
    });
    expect(wrongPhaseRes.ok).toBe(false);
    expect(wrongPhaseRes.error.code).toBe('INVALID_PHASE');

    // Missing expectedActorId when an actor exists must be rejected
    const missingActorRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'HUNTER_SHOT',
    });
    expect(missingActorRes.ok).toBe(false);
    expect(missingActorRes.error.code).toBe('NOT_YOUR_TURN');

    // Hunter 1 shoots Hunter 2 -> chain to Hunter 2
    const shotRes = await emitAck(hunter1.client, 'hunter:shot', {
      roomCode,
      token: hunter1.token,
      targetPlayerId: hunter2.id,
    });
    expect(shotRes.ok).toBe(true);
    expect(room.gameState!.phase).toBe('HUNTER_SHOT');
    expect(room.gameState!.pendingHunterShotPlayerId).toBe(hunter2.id);
    expect(room.timers.deadlineAt).toBeNull();

    // Late host skip carrying hunter1.id must NOT skip hunter2
    const staleSkipRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'HUNTER_SHOT',
      expectedActorId: hunter1.id,
    });
    expect(staleSkipRes.ok).toBe(false);
    expect(staleSkipRes.error.code).toBe('NOT_YOUR_TURN');
    expect(room.gameState!.pendingHunterShotPlayerId).toBe(hunter2.id);

    // Matching skip for hunter2 succeeds
    const validSkipRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'HUNTER_SHOT',
      expectedActorId: hunter2.id,
    });
    expect(validSkipRes.ok).toBe(true);
    expect(room.gameState!.phase).toBe('DAY_DISCUSS');
  });

  it('host:skipSpecialPhase handles MAYOR_SUCCESSION, LUNAR_SEANCE, LAST_ECHO_MARK, RETRIBUTION, and NIGHTMARE', async () => {
    const { hostClient, roomCode, hostToken, players, room } = await setupStartedRoom();
    const gs = room.gameState!;

    // 1. MAYOR_SUCCESSION
    gs.phase = 'MAYOR_SUCCESSION';
    gs.pendingMayorSuccessionPlayerId = players[4].id;
    gs.previousPhaseBeforeMayorSuccession = 'DAY_DISCUSS';
    gs.mayorPlayerId = players[4].id;
    gs.players[4].isAlive = false;
    timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');

    const mayorRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'MAYOR_SUCCESSION',
      expectedActorId: players[4].id,
    });
    expect(mayorRes.ok).toBe(true);
    expect(room.gameState!.phase).toBe('DAY_DISCUSS');

    // 2. LUNAR_SEANCE
    room.gameState!.lunarState = createInitialLunarState();
    room.gameState!.phase = 'LUNAR_SEANCE';
    room.gameState!.lunarState.seanceState = {
      mediumPlayerId: players[2].id,
      targetDeadPlayerId: players[4].id,
      selectedQuestionId: null,
      selectedQuestionText: null,
      answer: null,
      stage: 'PICK_QUESTION',
    };
    timerManager.enterUntimedPhase(room, 'LUNAR_SEANCE');

    const seanceRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'LUNAR_SEANCE',
      expectedActorId: players[2].id,
    });
    expect(seanceRes.ok).toBe(true);
    expect(room.gameState!.phase).toBe('DAY_DISCUSS');
    expect(room.gameState!.historyLogs.at(-1)).toBe(
      'Quản trò đã bỏ qua lượt Cầu Hồn, linh hồn đã tan biến.'
    );

    // 3. LAST_ECHO_MARK
    room.gameState!.phase = 'LAST_ECHO_MARK';
    room.gameState!.lunarState!.lastEchoState = {
      pendingQueuePlayerIds: [players[4].id],
      activeExecutorId: players[4].id,
    };
    timerManager.enterUntimedPhase(room, 'LAST_ECHO_MARK');

    const echoRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'LAST_ECHO_MARK',
      expectedActorId: players[4].id,
    });
    expect(echoRes.ok).toBe(true);
    expect(room.gameState!.phase).toBe('DAY_DISCUSS');
    expect(room.pendingDayVerdict?.isPendingNextNight).toBe(true);

    // 4. RETRIBUTION (PICK_TARGET -> GUARANTEE -> RESOLVED)
    room.gameState!.phase = 'DAY_VOTE';
    room.gameState!.dayState = createInitialDayState();
    room.gameState!.lunarState!.retributionState = {
      accuserId: players[4].id,
      targetId: null,
      guarantorIds: [],
      stage: 'PICK_TARGET',
    };
    timerManager.enterUntimedPhase(room, 'DAY_VOTE');

    const retPickRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'DAY_VOTE',
      expectedActorId: players[4].id,
    });
    expect(retPickRes.ok).toBe(true);
    const retAfterPick = room.gameState!.lunarState!.retributionState!;
    expect(retAfterPick.stage).toBe('GUARANTEE');
    expect(retAfterPick.targetId).toBeTruthy();
    expect(room.timers.deadlineAt).toBeNull();

    const retGuaranteeRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'DAY_VOTE',
      expectedActorId: retAfterPick.targetId,
    });
    expect(retGuaranteeRes.ok).toBe(true);
    expect(room.gameState!.phase).not.toBe('DAY_VOTE');

    // 5. NIGHTMARE
    room.gameState!.phase = 'DAY_VOTE';
    room.gameState!.dayState = createInitialDayState();
    room.gameState!.lunarState!.retributionState = null;
    room.gameState!.lunarState!.nightmareState = {
      queuePlayerIds: [players[0].id, players[1].id],
      activeVoterId: players[0].id,
      votes: {},
    };
    timerManager.enterUntimedPhase(room, 'DAY_VOTE');

    const nmRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'DAY_VOTE',
      expectedActorId: players[0].id,
    });
    expect(nmRes.ok).toBe(true);
    expect(room.gameState!.lunarState!.nightmareState!.activeVoterId).toBe(players[1].id);
    expect(room.timers.deadlineAt).toBeNull();
  });

  it('host:emergencyEliminate resolves RETRIBUTION target and NIGHTMARE activeVoter without soft-lock', async () => {
    const { hostClient, roomCode, hostToken, room } = await setupStartedRoom([
      'werewolf',
      'villager',
      'villager',
      'villager',
      'villager',
      'villager',
    ]);
    const gs = room.gameState!;
    gs.lunarState = createInitialLunarState();
    const villagers = gs.players.filter((pl) => pl.roleId === 'villager');

    // Case A: Emergency eliminate Retribution GUARANTEE target
    gs.phase = 'DAY_VOTE';
    gs.dayState = createInitialDayState();
    villagers[0].isAlive = false;
    room.players.get(villagers[0].id)!.isAlive = false;
    gs.lunarState.retributionState = {
      accuserId: villagers[0].id,
      targetId: villagers[1].id,
      guarantorIds: [],
      stage: 'GUARANTEE',
    };
    timerManager.enterUntimedPhase(room, 'DAY_VOTE');

    const elimRetRes = await emitAck(hostClient, 'host:emergencyEliminate', {
      roomCode,
      token: hostToken,
      targetPlayerId: villagers[1].id,
    });
    expect(elimRetRes.ok).toBe(true);
    expect(room.gameState!.phase).not.toBe('DAY_VOTE');

    // Case B: Emergency eliminate Nightmare activeVoterId
    room.gameState!.phase = 'DAY_VOTE';
    room.gameState!.dayState = createInitialDayState();
    room.gameState!.lunarState!.retributionState = null;
    room.gameState!.lunarState!.nightmareState = {
      queuePlayerIds: [villagers[2].id, villagers[3].id],
      activeVoterId: villagers[2].id,
      votes: {},
    };
    timerManager.enterUntimedPhase(room, 'DAY_VOTE');

    const elimNmRes = await emitAck(hostClient, 'host:emergencyEliminate', {
      roomCode,
      token: hostToken,
      targetPlayerId: villagers[2].id,
    });
    expect(elimNmRes.ok).toBe(true);
    expect(room.gameState!.lunarState!.nightmareState!.activeVoterId).toBe(villagers[3].id);
  });

  it('routePostLastEchoPhase clears room timer when transitioning to GAME_OVER', async () => {
    const { hostClient, roomCode, hostToken, room } = await setupStartedRoom([
      'werewolf',
      'villager',
      'villager',
      'villager',
      'villager',
      'villager',
    ]);
    const gs = room.gameState!;
    gs.lunarState = createInitialLunarState();
    gs.phase = 'DAY_VOTE';
    gs.dayState = createInitialDayState();
    const villagers = gs.players.filter((pl) => pl.roleId === 'villager');
    // Kill 3 villagers so only 1 wolf vs 2 villagers remain; executing 1 villager triggers WEREWOLF win
    for (const v of villagers.slice(0, 3)) {
      v.isAlive = false;
      room.players.get(v.id)!.isAlive = false;
    }
    gs.lunarState.retributionState = {
      accuserId: villagers[0].id,
      targetId: villagers[3].id,
      guarantorIds: [],
      stage: 'GUARANTEE',
    };
    // Plant an active timer to verify clearRoomTimer wipes it on GAME_OVER
    timerManager.startMayorElectionTimer(room, () => {}, 30);
    expect(room.timers.timerId).not.toBeNull();

    const skipRes = await emitAck(hostClient, 'host:skipSpecialPhase', {
      roomCode,
      token: hostToken,
      expectedPhase: 'DAY_VOTE',
      expectedActorId: villagers[3].id,
    });
    expect(skipRes.ok).toBe(true);
    expect(room.gameState!.phase).toBe('GAME_OVER');
    expect(room.timers.timerId).toBeNull();
    expect(room.timers.deadlineAt).toBeNull();
  });
});
