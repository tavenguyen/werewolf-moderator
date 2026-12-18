import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { DEFAULT_NIGHT_INTRO_MS, GRACE_PERIOD_MS, TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createPlayerPrivateView, createPublicRoomView } from '../projections';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';
import type { TimerSnapshotPayload } from '../types';

function emitAck<T = any>(
  socket: MockClientSocket,
  event: string,
  payload: unknown
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, resolve);
  });
}

describe('Realtime Backend - Multi-Device Role Reveal, Night Intro Buffer & White Wolf Delay', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  let fakeNow = 5_000_000;
  const clientSockets: MockClientSocket[] = [];

  const setupGateway = (options: {
    minNightDelaySec?: number;
    maxNightDelaySec?: number;
    nightIntroDurationMs?: number;
  } = {}) => {
    mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager({
      minNightDelaySec: options.minNightDelaySec ?? 7,
      maxNightDelaySec: options.maxNightDelaySec ?? 14,
      nightIntroDurationMs: options.nightIntroDurationMs ?? DEFAULT_NIGHT_INTRO_MS,
      nowFn: () => fakeNow,
    });
    gateway = new SocketGateway(mockIo as any, roomService, timerManager);
    gateway.registerEvents();
  };

  beforeEach(() => {
    fakeNow = 5_000_000;
    setupGateway();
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

  async function setupStartedSetupRoom(
    roles: string[] = ['werewolf', 'mason', 'mason', 'seer', 'villager', 'villager']
  ) {
    const hostClient = createClient();
    const createRes = await emitAck<any>(hostClient, 'room:create', { isPlayer: false });
    expect(createRes.ok).toBe(true);
    const { roomCode, hostToken } = createRes.data;

    const players: Array<{
      client: MockClientSocket;
      id: string;
      token: string;
      name: string;
    }> = [];

    for (let i = 1; i <= roles.length; i++) {
      const client = createClient();
      const joinRes = await emitAck<any>(client, 'room:join', {
        roomCode,
        username: `Player ${i}`,
      });
      expect(joinRes.ok).toBe(true);
      players.push({
        client,
        id: joinRes.data.playerId,
        token: joinRes.data.playerToken,
        name: `Player ${i}`,
      });
    }

    const startRes = await emitAck<any>(hostClient, 'lobby:start', {
      roomCode,
      token: hostToken,
      customRoleIds: roles,
    });
    expect(startRes.ok).toBe(true);

    const room = roomService.getRoom(roomCode)!;
    return { roomCode, hostToken, hostClient, players, room };
  }

  it('lobby:start giữ pha FIRST_NIGHT_SETUP, đếm tiến độ reveal:confirm, hỗ trợ idempotent và tự vào NIGHT + Intro khi đủ người xác nhận', async () => {
    const { roomCode, players, room } = await setupStartedSetupRoom([
      'werewolf',
      'mason',
      'mason',
      'seer',
      'villager',
      'villager',
    ]);

    expect(room.gameState?.phase).toBe('FIRST_NIGHT_SETUP');
    expect(room.timers.phase).toBe('FIRST_NIGHT_SETUP');
    expect(room.timers.deadlineAt).toBeNull();
    expect(room.roleRevealAcks.size).toBe(0);

    const pubInitial = createPublicRoomView(room);
    expect(pubInitial.phase).toBe('FIRST_NIGHT_SETUP');
    expect(pubInitial.roleRevealProgress).toEqual({
      confirmedPlayerIds: [],
      confirmedCount: 0,
      totalCount: 6,
    });

    // Trong FIRST_NIGHT_SETUP: không lộ teammates / masonPartnerIds và chặn night:action
    const mason = room.gameState!.players.find((p) => p.roleId === 'mason')!;
    const masonView = createPlayerPrivateView(room, mason.id)!;
    expect(masonView.teammates).toEqual([]);
    expect(masonView.skills.masonPartnerIds).toBeUndefined();

    const earlyNightAction = await emitAck<any>(players[0].client, 'night:action', {
      roomCode,
      token: players[0].token,
      roleId: 'seer',
      action: { targetId: players[1].id },
    });
    expect(earlyNightAction.ok).toBe(false);
    expect(earlyNightAction.error.code).toBe('INVALID_PHASE');

    // Token sai bị từ chối INVALID_TOKEN
    const badTokenRes = await emitAck<any>(players[0].client, 'reveal:confirm', {
      roomCode,
      token: 'bad-token',
    });
    expect(badTokenRes.ok).toBe(false);
    expect(badTokenRes.error.code).toBe('INVALID_TOKEN');

    // Player 0 xác nhận lần 1 & lặp lại lần 2 (idempotent)
    const confirm0a = await emitAck<any>(players[0].client, 'reveal:confirm', {
      roomCode,
      token: players[0].token,
    });
    expect(confirm0a.ok).toBe(true);
    expect(confirm0a.data.confirmed).toBe(true);
    expect(confirm0a.data.allConfirmed).toBe(false);

    const confirm0b = await emitAck<any>(players[0].client, 'reveal:confirm', {
      roomCode,
      token: players[0].token,
    });
    expect(confirm0b.ok).toBe(true);
    expect(confirm0b.data.confirmed).toBe(true);
    expect(room.roleRevealAcks.size).toBe(1);

    // Các player 1..4 xác nhận -> vẫn ở FIRST_NIGHT_SETUP
    for (let i = 1; i <= 4; i++) {
      const res = await emitAck<any>(players[i].client, 'reveal:confirm', {
        roomCode,
        token: players[i].token,
      });
      expect(res.ok).toBe(true);
      expect(res.data.allConfirmed).toBe(false);
    }
    expect(room.gameState?.phase).toBe('FIRST_NIGHT_SETUP');
    expect(createPublicRoomView(room).roleRevealProgress?.confirmedCount).toBe(5);

    // Player cuối cùng (5) xác nhận -> tự chuyển sang NIGHT + Night Intro Buffer
    const confirmLast = await emitAck<any>(players[5].client, 'reveal:confirm', {
      roomCode,
      token: players[5].token,
    });
    expect(confirmLast.ok).toBe(true);
    expect(confirmLast.data.allConfirmed).toBe(true);

    expect(DEFAULT_NIGHT_INTRO_MS).toBe(7_000);
    expect(room.gameState?.phase).toBe('NIGHT');
    expect(room.timers.phase).toBe('NIGHT');
    expect(room.nightIntroUntil).toBe(fakeNow + 7_000);
    expect(room.timers.deadlineAt).toBe(fakeNow + 7_000);

    // Khi đã sang NIGHT -> reveal:confirm bị từ chối INVALID_PHASE
    const lateConfirm = await emitAck<any>(players[0].client, 'reveal:confirm', {
      roomCode,
      token: players[0].token,
    });
    expect(lateConfirm.ok).toBe(false);
    expect(lateConfirm.error.code).toBe('INVALID_PHASE');
  });

  it('emergencyEliminate trong FIRST_NIGHT_SETUP tự chuyển vào NIGHT nếu mọi người còn sống đã confirm', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedSetupRoom([
      'werewolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    const villagerState = room.gameState!.players.find((p) => p.roleId === 'villager')!;

    // Tất cả người chơi trừ villagerState xác nhận
    for (const p of players) {
      if (p.id === villagerState.id) continue;
      await emitAck<any>(p.client, 'reveal:confirm', {
        roomCode,
        token: p.token,
      });
    }
    expect(room.gameState?.phase).toBe('FIRST_NIGHT_SETUP');

    // Host loại khẩn cấp villagerState -> còn lại 5 người sống đều đã confirm -> tự vào NIGHT
    const elimRes = await emitAck<any>(hostClient, 'host:emergencyEliminate', {
      roomCode,
      token: hostToken,
      targetPlayerId: villagerState.id,
    });
    expect(elimRes.ok).toBe(true);
    expect(room.roleRevealAcks.has(villagerState.id)).toBe(false);
    expect(DEFAULT_NIGHT_INTRO_MS).toBe(7_000);
    expect(room.gameState?.phase).toBe('NIGHT');
    expect(room.nightIntroUntil).toBe(fakeNow + 7_000);
  });

  it('Night Intro Buffer ẩn Turn 1 ở PublicRoomView, TimerSnapshot và PlayerPrivateView; chặn night:action và hỗ trợ Pause/Resume', async () => {
    roomService.destroy();
    mockIo.close();
    setupGateway({ nightIntroDurationMs: 60 });

    const { roomCode, hostToken, hostClient, players, room } = await setupStartedSetupRoom([
      'seer',
      'werewolf',
      'werewolf',
      'witch',
      'villager',
      'villager',
    ]);

    const timerSnapshots: TimerSnapshotPayload[] = [];
    const origTo = mockIo.to.bind(mockIo);
    mockIo.to = ((target: string) => {
      const res = origTo(target);
      return {
        emit: (event: string, ...args: unknown[]) => {
          if (event === 'timer:snapshot') {
            timerSnapshots.push(args[0] as TimerSnapshotPayload);
          }
          res.emit(event, ...args);
        },
      };
    }) as typeof mockIo.to;

    // Non-host gọi host:startFirstNight bị từ chối NOT_HOST
    const nonHostStart = await emitAck<any>(players[0].client, 'host:startFirstNight', {
      roomCode,
      token: players[0].token,
    });
    expect(nonHostStart.ok).toBe(false);
    expect(nonHostStart.error.code).toBe('NOT_HOST');

    // Host bấm bắt đầu Đêm 1 khi chưa ai confirm -> bị từ chối CANNOT_START_YET
    const hostStartEarly = await emitAck<any>(hostClient, 'host:startFirstNight', {
      roomCode,
      token: hostToken,
    });
    expect(hostStartEarly.ok).toBe(false);
    expect(hostStartEarly.error.code).toBe('CANNOT_START_YET');

    // Cho tất cả người chơi xác nhận đã xem vai -> tự động bắt đầu Đêm 1 + Intro Buffer
    for (const p of players) {
      const res = await emitAck<any>(p.client, 'reveal:confirm', {
        roomCode,
        token: p.token,
      });
      expect(res.ok).toBe(true);
    }
    expect(DEFAULT_NIGHT_INTRO_MS).toBe(7_000);
    expect(room.gameState?.phase).toBe('NIGHT');
    expect(room.nightIntroUntil).toBe(fakeNow + 60);

    // Trong lúc Night Intro:
    // 1. PublicRoomView ẩn currentTurnInfo
    const pubDuringIntro = createPublicRoomView(room);
    expect(pubDuringIntro.currentTurnInfo).toBeUndefined();
    expect(pubDuringIntro.nightIntroUntil).toBe(fakeNow + 60);

    // 2. TimerSnapshot không rò turnKey / titleVi / titleEn của Turn 1
    const lastTimerSnap = timerSnapshots[timerSnapshots.length - 1];
    expect(lastTimerSnap?.turnKey).toBeUndefined();
    expect(lastTimerSnap?.titleVi).toBeUndefined();

    // 3. PlayerPrivateView của Seer (Turn 1) ép canActCurrentTurn = false, turnKey = null, validTargets = []
    const seerState = room.gameState!.players.find((p) => p.roleId === 'seer')!;
    const seerClientInfo = players.find((p) => p.id === seerState.id)!;
    const seerViewDuringIntro = createPlayerPrivateView(room, seerState.id)!;
    expect(seerViewDuringIntro.canActCurrentTurn).toBe(false);
    expect(seerViewDuringIntro.turnKey).toBeNull();
    expect(seerViewDuringIntro.validTargets).toEqual([]);

    // 4. Gửi night:action trong lúc Intro bị từ chối NOT_YOUR_TURN với thông báo đúng
    const blockedNightAction = await emitAck<any>(seerClientInfo.client, 'night:action', {
      roomCode,
      token: seerClientInfo.token,
      roleId: 'seer',
      action: { targetId: players.find((p) => p.id !== seerState.id)!.id },
    });
    expect(blockedNightAction.ok).toBe(false);
    expect(blockedNightAction.error.code).toBe('NOT_YOUR_TURN');
    expect(blockedNightAction.error.message).toBe(
      'Cả làng đang nhắm mắt đi ngủ, chưa đến lượt hành động.'
    );

    // 5. Pause trong lúc Intro -> lưu nightIntroRemainingMs, xóa nightIntroUntil, vẫn ẩn Turn 1
    fakeNow += 20;
    const pauseRes = await emitAck<any>(hostClient, 'host:pause', {
      roomCode,
      token: hostToken,
    });
    expect(pauseRes.ok).toBe(true);
    expect(room.timers.isPaused).toBe(true);
    expect(room.nightIntroUntil).toBeNull();
    expect(room.nightIntroRemainingMs).toBe(40);

    const pubWhilePaused = createPublicRoomView(room);
    expect(pubWhilePaused.nightIntroPausedRemainingMs).toBe(40);
    expect(pubWhilePaused.currentTurnInfo).toBeUndefined();
    expect(createPlayerPrivateView(room, seerState.id)?.canActCurrentTurn).toBe(false);

    // 6. Resume sau khi chờ -> khôi phục đúng 40ms còn lại và khi hết giờ sẽ mở Turn 1
    fakeNow += 5_000;
    const resumeRes = await emitAck<any>(hostClient, 'host:resume', {
      roomCode,
      token: hostToken,
    });
    expect(resumeRes.ok).toBe(true);
    expect(room.timers.isPaused).toBe(false);
    expect(room.nightIntroUntil).toBe(fakeNow + 40);
    expect(room.nightIntroRemainingMs).toBeNull();

    // Đợi timer 40ms hoàn thành intro
    await new Promise((r) => setTimeout(r, 90));
    mockIo.to = origTo;

    expect(room.nightIntroUntil).toBeNull();
    expect(room.nightIntroRemainingMs).toBeNull();
    const pubAfterIntro = createPublicRoomView(room);
    expect(pubAfterIntro.currentTurnInfo?.turnKey).toBe('wolf_pack');

    // Chuyển đến lượt Seer hoặc xác nhận Turn 1 đã mở bình thường
    const wolfState = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    expect(createPlayerPrivateView(room, wolfState.id)?.canActCurrentTurn).toBe(true);
  });

  it('White Wolf anti-timing-leak delay: kéo dài sàn delay khi Sói trắng là sói duy nhất sống sót và bù thời gian pause', async () => {
    roomService.destroy();
    mockIo.close();
    setupGateway({ minNightDelaySec: 7, maxNightDelaySec: 14, nightIntroDurationMs: 0 });

    const { roomCode, hostToken, hostClient, players, room } = await setupStartedSetupRoom([
      'white_wolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    for (const p of players) {
      await emitAck<any>(p.client, 'reveal:confirm', { roomCode, token: p.token });
    }

    const whiteWolfState = room.gameState!.players.find((p) => p.roleId === 'white_wolf')!;
    const regularWolfState = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const whiteWolfClient = players.find((p) => p.id === whiteWolfState.id)!;

    // Đêm 2: Sói thường đã chết -> Sói trắng không còn đồng đội Sói nào để cắn
    regularWolfState.isAlive = false;
    room.gameState!.roundNumber = 2;
    room.nightTurnPlan = [
      {
        roleId: 'white_wolf',
        turnKey: 'white_wolf',
        priority: 35,
        titleVi: 'Sói trắng',
        titleEn: 'White Wolf',
        activePlayerIds: [whiteWolfState.id],
        isFake: false,
        canAct: true,
        audioKey: 'night_white_wolf',
      },
    ];
    room.currentNightTurnIndex = 0;
    room.nightActionAcks.clear();

    // Bắt đầu lượt Sói trắng tại fakeNow
    (gateway as any).startCurrentNightTurnTimer(room);
    expect(room.currentNightTurnStartedAt).toBe(fakeNow);

    // Pause 50s giữa lượt -> khi Resume, currentNightTurnStartedAt phải được dịch tiến +50s
    fakeNow += 1_000; // Đã nghĩ 1s
    await emitAck<any>(hostClient, 'host:pause', { roomCode, token: hostToken });
    fakeNow += 50_000; // Pause 50s
    await emitAck<any>(hostClient, 'host:resume', { roomCode, token: hostToken });
    expect(room.currentNightTurnStartedAt).toBe(5_000_000 + 50_000);

    // Gửi action skip ở giây thứ 1 thực tế -> delay phải >= 6s (sàn 7..11s - 1s = 6..10s)
    const actionRes = await emitAck<any>(whiteWolfClient.client, 'night:action', {
      roomCode,
      token: whiteWolfClient.token,
      roleId: 'white_wolf',
      action: { targetId: null, isSkip: true },
    });
    expect(actionRes.ok).toBe(true);
    expect(room.timers.deadlineAt).not.toBeNull();
    const delayMs = room.timers.deadlineAt! - fakeNow;
    expect(delayMs).toBeGreaterThanOrEqual(6_000);
    expect(delayMs).toBeLessThanOrEqual(10_000);
    expect(room.timers.serverCutoffAt).toBe(room.timers.deadlineAt! + GRACE_PERIOD_MS);
  });

  it('White Wolf vẫn dùng delay mặc định 2s khi vẫn còn đồng đội Ma sói khác còn sống', async () => {
    roomService.destroy();
    mockIo.close();
    setupGateway({ minNightDelaySec: 7, maxNightDelaySec: 14, nightIntroDurationMs: 0 });

    const { roomCode, hostToken, hostClient, players, room } = await setupStartedSetupRoom([
      'white_wolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    for (const p of players) {
      await emitAck<any>(p.client, 'reveal:confirm', { roomCode, token: p.token });
    }

    const whiteWolfState = room.gameState!.players.find((p) => p.roleId === 'white_wolf')!;
    const regularWolfState = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const whiteWolfClient = players.find((p) => p.id === whiteWolfState.id)!;

    room.gameState!.roundNumber = 2;
    room.nightTurnPlan = [
      {
        roleId: 'white_wolf',
        turnKey: 'white_wolf',
        priority: 35,
        titleVi: 'Sói trắng',
        titleEn: 'White Wolf',
        activePlayerIds: [whiteWolfState.id],
        isFake: false,
        canAct: true,
        audioKey: 'night_white_wolf',
      },
    ];
    room.currentNightTurnIndex = 0;
    room.nightActionAcks.clear();
    (gateway as any).startCurrentNightTurnTimer(room);

    const actionRes = await emitAck<any>(whiteWolfClient.client, 'night:action', {
      roomCode,
      token: whiteWolfClient.token,
      roleId: 'white_wolf',
      action: { targetId: regularWolfState.id },
    });
    expect(actionRes.ok).toBe(true);
    expect(room.timers.deadlineAt! - fakeNow).toBe(2_000);
  });

  it('gửi serverNow trong PublicRoomView & TimerSnapshotPayload và xử lý đúng Pause/Resume trong Dusk Verdict Buffer', async () => {
    const { roomCode, hostToken, hostClient, room } = await setupStartedSetupRoom([
      'werewolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    const pub = createPublicRoomView(room);
    expect(typeof pub.serverNow).toBe('number');
    const snap = timerManager.createTimerSnapshot(room);
    expect(snap.serverNow).toBe(fakeNow);

    // Giả lập đang ở Dusk Verdict Buffer (DAY_DISCUSS + pendingDayVerdict.isPendingNextNight = true)
    room.gameState!.phase = 'DAY_DISCUSS';
    room.gameState!.roundNumber = 2;
    (gateway as any).enterDuskVerdictBuffer(room, {
      headline: 'Không ai bị treo cổ',
      detail: '',
      isPendingNextNight: true,
    });
    expect(room.pendingDayVerdict?.isPendingNextNight).toBe(true);

    // Pause -> Resume -> hết giờ phải chuyển sang NIGHT (không gọi nhầm finalizeDayVote)
    const pauseRes = await emitAck<any>(hostClient, 'host:pause', { roomCode, token: hostToken });
    expect(pauseRes.ok).toBe(true);
    const resumeRes = await emitAck<any>(hostClient, 'host:resume', { roomCode, token: hostToken });
    expect(resumeRes.ok).toBe(true);

    (gateway as any).handleTimerExpiry(room, room.gameGeneration);
    await new Promise((r) => setTimeout(r, 20));
    expect(room.gameState!.phase).toBe('NIGHT');
    expect(room.pendingDayVerdict).toBeNull();
  });
});
