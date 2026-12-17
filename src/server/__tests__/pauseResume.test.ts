import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createInitialGameState } from '../../engine/gameEngine';
import { createInitialDayState } from '../../engine/voting';
import { createHostBoardView, createPlayerPrivateView } from '../projections';
import { RoomService } from '../roomService';
import { SocketGateway } from '../socketGateway';
import { GRACE_PERIOD_MS, TimerManager } from '../timerManager';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';

function emitAck<T = any>(
  socket: MockClientSocket,
  event: string,
  payload: unknown
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, resolve);
  });
}

describe('Realtime Backend - Universal Pause & Resume across all active phases', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  let fakeNow = 1_000_000;
  const clientSockets: MockClientSocket[] = [];

  beforeEach(() => {
    fakeNow = 1_000_000;
    mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager({
      minNightDelaySec: 10,
      maxNightDelaySec: 10,
      nightIntroDurationMs: 0,
      nowFn: () => fakeNow,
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

  async function setupStartedRoom(playerCount = 6) {
    const hostClient = createClient();
    const createRes = await emitAck<any>(hostClient, 'room:create', { isPlayer: false });
    const { roomCode, hostToken } = createRes.data;

    const players: Array<{
      client: MockClientSocket;
      playerId: string;
      playerToken: string;
      name: string;
    }> = [];

    for (let i = 1; i <= playerCount; i++) {
      const client = createClient();
      const joinRes = await emitAck<any>(client, 'room:join', {
        roomCode,
        username: `Player ${i}`,
      });
      players.push({
        client,
        playerId: joinRes.data.playerId,
        playerToken: joinRes.data.playerToken,
        name: `Player ${i}`,
      });
    }

    const startRes = await emitAck<any>(hostClient, 'lobby:start', {
      roomCode,
      token: hostToken,
      customRoleIds: ['werewolf', 'seer', 'bodyguard', 'witch', 'villager', 'villager'],
    });
    expect(startRes.ok).toBe(true);

    const room = roomService.getRoom(roomCode)!;
    return { roomCode, hostToken, hostClient, players, room };
  }

  it('cho phép pause/resume ở pha untimed FIRST_NIGHT_SETUP', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedRoom();
    room.gameState!.phase = 'FIRST_NIGHT_SETUP';
    timerManager.clearRoomTimer(room);

    expect(createHostBoardView(room).canPause).toBe(true);

    const pauseRes = await emitAck<any>(hostClient, 'host:pause', {
      roomCode,
      token: hostToken,
    });
    expect(pauseRes.ok).toBe(true);
    expect(room.timers.isPaused).toBe(true);
    expect(room.timers.remainingBeforePause).toBeUndefined();
    expect(createHostBoardView(room).canPause).toBe(false);
    expect(createHostBoardView(room).canResume).toBe(true);

    const resumeRes = await emitAck<any>(hostClient, 'host:resume', {
      roomCode,
      token: hostToken,
    });
    expect(resumeRes.ok).toBe(true);
    expect(room.timers.isPaused).toBe(false);
    expect(room.timers.deadlineAt).toBeNull();
    expect(players.length).toBe(6);
  });

  it('pause/resume pha NIGHT: chặn night:action với GAME_PAUSED, ẩn canActCurrentTurn và giữ expectedTurnIndex an toàn', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedRoom();
    for (const p of players) {
      const revealRes = await emitAck<any>(p.client, 'reveal:confirm', {
        roomCode,
        token: p.playerToken,
      });
      expect(revealRes.ok).toBe(true);
    }
    expect(room.gameState?.phase).toBe('NIGHT');

    // Thiết lập turn đầu tiên là werewolf còn sống
    const wolf = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const wolfClientInfo = players.find((p) => p.playerId === wolf.id)!;
    const villager = room.gameState!.players.find((p) => p.roleId === 'villager')!;

    room.nightTurnPlan = [
      {
        roleId: 'werewolf',
        turnKey: 'wolf_pack',
        priority: 30,
        titleVi: 'Bầy sói',
        titleEn: 'Werewolves',
        activePlayerIds: [wolf.id],
        isFake: false,
        canAct: true,
        audioKey: 'wolf_pack',
      },
      {
        roleId: 'seer',
        turnKey: 'seer',
        priority: 40,
        titleVi: 'Tiên tri',
        titleEn: 'Seer',
        activePlayerIds: [
          room.gameState!.players.find((p) => p.roleId === 'seer')!.id,
        ],
        isFake: false,
        canAct: true,
        audioKey: 'seer',
      },
    ];
    room.currentNightTurnIndex = 0;

    let expiredCalls = 0;
    timerManager.startNightTurnTimer(
      room,
      () => {
        expiredCalls += 1;
      },
      10
    );

    expect(createPlayerPrivateView(room, wolf.id)?.canActCurrentTurn).toBe(true);

    fakeNow += 3_000;
    const pauseRes = await emitAck<any>(hostClient, 'host:pause', {
      roomCode,
      token: hostToken,
    });
    expect(pauseRes.ok).toBe(true);
    expect(room.timers.isPaused).toBe(true);
    expect(room.timers.remainingBeforePause).toBe(7_000);

    // Trong lúc pause: player private view ép canActCurrentTurn = false & night:action bị chặn GAME_PAUSED
    expect(createPlayerPrivateView(room, wolf.id)?.canActCurrentTurn).toBe(false);

    const blockedAction = await emitAck<any>(wolfClientInfo.client, 'night:action', {
      roomCode,
      token: wolfClientInfo.playerToken,
      roleId: 'wolf_pack',
      action: { targetId: villager.id },
    });
    expect(blockedAction.ok).toBe(false);
    expect(blockedAction.error.code).toBe('GAME_PAUSED');

    // Resume lại -> deadlineAt khôi phục phần còn lại và nhận action bình thường
    fakeNow += 5_000;
    const resumeRes = await emitAck<any>(hostClient, 'host:resume', {
      roomCode,
      token: hostToken,
    });
    expect(resumeRes.ok).toBe(true);
    expect(room.timers.isPaused).toBe(false);
    expect(room.timers.deadlineAt).toBe(fakeNow + 7_000);
    expect(room.timers.serverCutoffAt).toBe(fakeNow + 7_000 + GRACE_PERIOD_MS);
    expect(createPlayerPrivateView(room, wolf.id)?.canActCurrentTurn).toBe(true);

    const okAction = await emitAck<any>(wolfClientInfo.client, 'night:action', {
      roomCode,
      token: wolfClientInfo.playerToken,
      roleId: 'wolf_pack',
      action: { targetId: villager.id },
    });
    expect(okAction.ok).toBe(true);
    expect(expiredCalls).toBe(0);

    // Kiểm tra expectedTurnIndex safety: nếu đã chuyển sang turn 1 trước khi timer turn 0 hết hạn,
    // callback handleTimerExpiry của turn 0 không được phép nhảy cóc turn 1.
    room.currentNightTurnIndex = 1;
    (gateway as unknown as {
      handleTimerExpiry: (r: typeof room, g: number, t: number) => void;
    }).handleTimerExpiry(room, room.gameGeneration, 0);
    await new Promise((r) => setTimeout(r, 15));
    expect(room.currentNightTurnIndex).toBe(1);
  });

  it('pause/resume DAY_DISCUSS: bảo toàn voteLock, chặn day:vote/host:unlockVote/day:finalizePublicVote khi paused', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedRoom();
    room.gameState!.phase = 'DAY_DISCUSS';
    room.gameState!.dayState = createInitialDayState();

    timerManager.startDayDiscussTimer(
      room,
      () => {},
      () => {},
      180,
      60
    );

    fakeNow += 20_000;
    const pauseRes = await emitAck<any>(hostClient, 'host:pause', {
      roomCode,
      token: hostToken,
    });
    expect(pauseRes.ok).toBe(true);
    expect(room.timers.remainingBeforePause).toBe(160_000);
    expect(room.timers.remainingVoteLockMs).toBe(40_000);
    expect(room.gameState!.dayState?.voteLockRemainingSeconds).toBe(40);

    const voteWhilePaused = await emitAck<any>(players[0].client, 'day:vote', {
      roomCode,
      token: players[0].playerToken,
      targetPlayerId: players[1].playerId,
    });
    expect(voteWhilePaused.ok).toBe(false);
    expect(voteWhilePaused.error.code).toBe('GAME_PAUSED');

    const unlockWhilePaused = await emitAck<any>(hostClient, 'host:unlockVote', {
      roomCode,
      token: hostToken,
    });
    expect(unlockWhilePaused.ok).toBe(false);
    expect(unlockWhilePaused.error.code).toBe('GAME_PAUSED');

    const finalizeWhilePaused = await emitAck<any>(hostClient, 'day:finalizePublicVote', {
      roomCode,
      token: hostToken,
    });
    expect(finalizeWhilePaused.ok).toBe(false);
    expect(finalizeWhilePaused.error.code).toBe('GAME_PAUSED');

    // Reconnect (room:resume) trong lúc paused giữ nguyên isPaused === true trên room:publicSnapshot broadcast
    const publicSnapshots: any[] = [];
    const origTo = mockIo.to.bind(mockIo);
    mockIo.to = ((target: string) => {
      const res = origTo(target);
      return {
        emit: (event: string, ...args: unknown[]) => {
          if (event === 'room:publicSnapshot') {
            publicSnapshots.push(args[0]);
          }
          res.emit(event, ...args);
        },
      };
    }) as typeof mockIo.to;

    const reconnectRes = await emitAck<any>(players[0].client, 'room:resume', {
      roomCode,
      token: players[0].playerToken,
    });
    mockIo.to = origTo;
    expect(reconnectRes.ok).toBe(true);
    expect(reconnectRes.data.playerId).toBe(players[0].playerId);
    expect(publicSnapshots.length).toBeGreaterThan(0);
    expect(publicSnapshots[publicSnapshots.length - 1]?.isPaused).toBe(true);

    fakeNow += 15_000;
    const resumeRes = await emitAck<any>(hostClient, 'host:resume', {
      roomCode,
      token: hostToken,
    });
    expect(resumeRes.ok).toBe(true);
    expect(room.timers.isPaused).toBe(false);
    expect(room.timers.deadlineAt).toBe(fakeNow + 160_000);
    expect(room.timers.voteLockDeadlineAt).toBe(fakeNow + 40_000);
  });

  it('hỗ trợ pause/resume ở DAY_RUNOFF, HUNTER_SHOT, MAYOR_SUCCESSION và dọn trạng thái pause khi GAME_OVER + rematch', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedRoom();
    const gs = room.gameState!;

    // 1. DAY_RUNOFF
    gs.phase = 'DAY_RUNOFF';
    gs.dayState = {
      ...createInitialDayState(),
      voteLocked: false,
      voteLockRemainingSeconds: 0,
      runoffCandidates: [players[0].playerId, players[1].playerId],
      runoffBallots: {},
    };
    timerManager.startMayorElectionTimer(room, () => {}, 30);
    room.timers.phase = 'DAY_RUNOFF';
    fakeNow += 5_000;
    expect((await emitAck<any>(hostClient, 'host:pause', { roomCode, token: hostToken })).ok).toBe(
      true
    );
    expect(room.timers.remainingBeforePause).toBe(25_000);
    expect((await emitAck<any>(hostClient, 'host:resume', { roomCode, token: hostToken })).ok).toBe(
      true
    );
    expect(room.timers.deadlineAt).toBe(fakeNow + 25_000);

    // 2. HUNTER_SHOT
    gs.phase = 'HUNTER_SHOT';
    gs.pendingHunterShotPlayerId = players[0].playerId;
    timerManager.startHunterShotTimer(room, () => {}, 15);
    fakeNow += 4_000;
    expect((await emitAck<any>(hostClient, 'host:pause', { roomCode, token: hostToken })).ok).toBe(
      true
    );
    const shotBlocked = await emitAck<any>(players[0].client, 'hunter:shot', {
      roomCode,
      token: players[0].playerToken,
      targetPlayerId: players[1].playerId,
    });
    expect(shotBlocked.ok).toBe(false);
    expect(shotBlocked.error.code).toBe('GAME_PAUSED');
    expect((await emitAck<any>(hostClient, 'host:resume', { roomCode, token: hostToken })).ok).toBe(
      true
    );
    expect(room.timers.deadlineAt).toBe(fakeNow + 11_000);

    // 3. MAYOR_SUCCESSION
    gs.phase = 'MAYOR_SUCCESSION';
    gs.pendingMayorSuccessionPlayerId = players[1].playerId;
    timerManager.startMayorSuccessionTimer(room, () => {}, 10);
    fakeNow += 2_000;
    expect((await emitAck<any>(hostClient, 'host:pause', { roomCode, token: hostToken })).ok).toBe(
      true
    );
    const transferBlocked = await emitAck<any>(players[1].client, 'mayor:transfer', {
      roomCode,
      token: players[1].playerToken,
      successorPlayerId: players[2].playerId,
    });
    expect(transferBlocked.ok).toBe(false);
    expect(transferBlocked.error.code).toBe('GAME_PAUSED');
    expect((await emitAck<any>(hostClient, 'host:resume', { roomCode, token: hostToken })).ok).toBe(
      true
    );
    expect(room.timers.deadlineAt).toBe(fakeNow + 8_000);

    // 4. Pause cleanup khi GAME_OVER + host:rematch
    expect((await emitAck<any>(hostClient, 'host:pause', { roomCode, token: hostToken })).ok).toBe(
      true
    );
    expect(room.timers.isPaused).toBe(true);

    // Cho phép host:emergencyEliminate trong lúc paused -> chuyển GAME_OVER và xóa timer pause
    const freshGs = createInitialGameState(
      players.map((p, idx) => ({ id: p.playerId, name: p.name, seatIndex: idx })),
      ['werewolf', 'seer', 'bodyguard', 'witch', 'villager', 'villager'],
      room.settings,
      room.gameGeneration
    );
    const wolf = freshGs.players.find((p) => p.roleId === 'werewolf')!;
    room.gameState = freshGs;
    const elimRes = await emitAck<any>(hostClient, 'host:emergencyEliminate', {
      roomCode,
      token: hostToken,
      targetPlayerId: wolf.id,
    });
    expect(elimRes.ok).toBe(true);
    expect(room.gameState?.phase).toBe('GAME_OVER');
    expect(room.timers.isPaused).toBe(false);

    const rematchRes = await emitAck<any>(hostClient, 'host:rematch', {
      roomCode,
      token: hostToken,
    });
    expect(rematchRes.ok).toBe(true);
    expect(room.gameState).toBeNull();
    expect(room.timers.isPaused).toBe(false);
    expect(room.timers.pausedAt).toBeUndefined();
    expect(room.timers.remainingBeforePause).toBeUndefined();
  });
});
