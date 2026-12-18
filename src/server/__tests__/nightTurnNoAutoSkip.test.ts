import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';

describe('Realtime Backend - Fixed Per-Role Night Turn Timers & Safeguards', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  const clientSockets: MockClientSocket[] = [];

  beforeEach(() => {
    mockIo = createMockIoServer();
    roomService = new RoomService();
    // Dùng fake delay ngắn (0.05s) để chứng minh lượt thật KHÔNG dùng timer này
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

  const setupStartedNightRoom = async (
    roles: string[] = ['dire_wolf', 'werewolf', 'seer', 'witch', 'villager', 'villager']
  ) => {
    const hostClient = createClient();
    const createRes = await emitAck(hostClient, 'room:create', { isPlayer: false });
    const roomCode: string = createRes.data.roomCode;
    const hostToken: string = createRes.data.hostToken;

    const players: Array<{ client: MockClientSocket; token: string; id: string; name: string }> = [];
    for (let i = 1; i <= 6; i++) {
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
    return { roomCode, hostToken, hostClient, players, room };
  };

  it('lượt thật đặt thời hạn cố định theo vai (30s vai thường, 120s Bầy Sói) và tự chuyển khi hết giờ', async () => {
    const { roomCode, hostToken, hostClient, room } = await setupStartedNightRoom([
      'dire_wolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    const firstTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    expect(firstTurn).toBeDefined();
    expect(firstTurn!.turnKey).toBe('dire_wolf');
    expect(firstTurn!.canAct).toBe(true);
    expect(room.nightPostActionPending).toBe(false);
    expect(room.timers.deadlineAt).not.toBeNull();
    expect(room.timers.serverCutoffAt).not.toBeNull();
    expect(room.timers.timerId).not.toBeNull();

    const remainingFirstSec = Math.round((room.timers.deadlineAt! - Date.now()) / 1000);
    expect(remainingFirstSec).toBeGreaterThanOrEqual(28);
    expect(remainingFirstSec).toBeLessThanOrEqual(31);

    // Không tự động skip trước hạn (chờ 150ms vẫn ở lượt 0)
    await new Promise((r) => setTimeout(r, 150));
    expect(room.currentNightTurnIndex).toBe(0);

    // Hết giờ lượt 0 -> tự chuyển sang lượt tiếp theo không treo phòng
    (gateway as unknown as {
      handleTimerExpiry: (r: typeof room, g: number, t: number) => void;
    }).handleTimerExpiry(room, room.gameGeneration, 0);
    await new Promise((r) => setTimeout(r, 20));
    expect(room.currentNightTurnIndex).toBe(1);

    const wolfTurnIdx = room.nightTurnPlan.findIndex((t) => t.turnKey === 'wolf_pack');
    expect(wolfTurnIdx).toBeGreaterThanOrEqual(0);
    room.currentNightTurnIndex = wolfTurnIdx;
    room.nightActionAcks.clear();
    (gateway as unknown as { startCurrentNightTurnTimer: (r: typeof room) => void }).startCurrentNightTurnTimer(
      room
    );
    const remainingWolfSec = Math.round((room.timers.deadlineAt! - Date.now()) / 1000);
    expect(remainingWolfSec).toBeGreaterThanOrEqual(118);
    expect(remainingWolfSec).toBeLessThanOrEqual(121);
    expect(roomCode).toBeDefined();
    expect(hostToken).toBeDefined();
    expect(hostClient).toBeDefined();
  });

  it('lượt giả (vai đã chết) vẫn dùng fake delay timer để tự chuyển lượt', async () => {
    const { room } = await setupStartedNightRoom([
      'dire_wolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    const wolf = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const direWolf = room.gameState!.players.find((p) => p.roleId === 'dire_wolf')!;
    const seer = room.gameState!.players.find((p) => p.roleId === 'seer')!;

    // Giả lập lượt giả của Sói tuyết đã chết trước lượt Seer còn sống
    room.nightTurnPlan = [
      {
        roleId: 'dire_wolf',
        turnKey: 'dire_wolf',
        priority: 13,
        titleVi: 'Sói tuyết',
        titleEn: 'Dire Wolf',
        activePlayerIds: [],
        isFake: true,
        canAct: false,
        audioKey: 'night_dire_wolf',
      },
      {
        roleId: 'seer',
        turnKey: 'seer',
        priority: 40,
        titleVi: 'Tiên tri',
        titleEn: 'Seer',
        activePlayerIds: [seer.id],
        isFake: false,
        canAct: true,
        audioKey: 'night_seer',
      },
      {
        roleId: 'werewolf',
        turnKey: 'wolf_pack',
        priority: 30,
        titleVi: 'Bầy sói',
        titleEn: 'Werewolves',
        activePlayerIds: [wolf.id, direWolf.id],
        isFake: false,
        canAct: true,
        audioKey: 'night_werewolf',
      },
    ];
    room.currentNightTurnIndex = 0;
    (gateway as any).startCurrentNightTurnTimer(room);

    expect(room.timers.deadlineAt).not.toBeNull();
    expect(room.timers.timerId).not.toBeNull();

    // Đợi fake delay + grace period (50ms + 1000ms) -> tự sang lượt Seer với timer cố định 30s
    await new Promise((r) => setTimeout(r, 1150));
    expect(room.currentNightTurnIndex).toBe(1);
    expect(room.nightTurnPlan[room.currentNightTurnIndex]?.turnKey).toBe('seer');
    expect(room.nightPostActionPending).toBe(false);
    expect(room.timers.deadlineAt).not.toBeNull();
    expect(room.timers.timerId).not.toBeNull();
  });

  it('sau khi đủ người chơi của lượt gửi night:action, vẫn chặn double-submit ALREADY_ACTED và lên lịch chuyển lượt', async () => {
    const { roomCode, players, room } = await setupStartedNightRoom([
      'dire_wolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    const direWolfState = room.gameState!.players.find((p) => p.roleId === 'dire_wolf')!;
    const direWolfClient = players.find((p) => p.id === direWolfState.id)!;
    const allyState = room.gameState!.players.find((p) => p.id !== direWolfState.id)!;

    // Lượt 0 là dire_wolf
    expect(room.nightTurnPlan[room.currentNightTurnIndex]?.turnKey).toBe('dire_wolf');

    const res1 = await emitAck(direWolfClient.client, 'night:action', {
      roomCode,
      token: direWolfClient.token,
      roleId: 'dire_wolf',
      action: { targetId: allyState.id },
    });
    expect(res1.ok).toBe(true);
    expect(room.timers.timerId).not.toBeNull();

    // Double-submit ngay lập tức vẫn bị chặn ALREADY_ACTED
    const res2 = await emitAck(direWolfClient.client, 'night:action', {
      roomCode,
      token: direWolfClient.token,
      roleId: 'dire_wolf',
      action: { targetId: allyState.id },
    });
    expect(res2.ok).toBe(false);
    expect(res2.error.code).toBe('ALREADY_ACTED');
  });

  it('allowWolfSkip=false vẫn chặn Bầy Sói skip, trong khi Phù Thủy được phép không dùng bình', async () => {
    const { roomCode, players, room } = await setupStartedNightRoom([
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
      'villager',
    ]);

    const wolfTurnIdx = room.nightTurnPlan.findIndex((t) => t.turnKey === 'wolf_pack');
    const witchTurnIdx = room.nightTurnPlan.findIndex((t) => t.turnKey === 'witch');
    expect(wolfTurnIdx).toBeGreaterThanOrEqual(0);
    expect(witchTurnIdx).toBeGreaterThanOrEqual(0);

    const wolfState = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const wolfClient = players.find((p) => p.id === wolfState.id)!;
    const witchState = room.gameState!.players.find((p) => p.roleId === 'witch')!;
    const witchClient = players.find((p) => p.id === witchState.id)!;

    // Ép sang lượt wolf_pack với allowWolfSkip = false
    room.currentNightTurnIndex = wolfTurnIdx;
    room.nightActionAcks.clear();
    (gateway as any).startCurrentNightTurnTimer(room);

    const wolfSkipRes = await emitAck(wolfClient.client, 'night:action', {
      roomCode,
      token: wolfClient.token,
      roleId: 'wolf_pack',
      action: { targetId: null, isSkip: true },
    });
    expect(wolfSkipRes.ok).toBe(false);
    expect(room.nightActionAcks.has(wolfClient.id)).toBe(false);

    // Sang lượt witch -> được phép giữ cả 2 bình
    room.currentNightTurnIndex = witchTurnIdx;
    room.nightActionAcks.clear();
    (gateway as any).startCurrentNightTurnTimer(room);

    const witchSkipRes = await emitAck(witchClient.client, 'night:action', {
      roomCode,
      token: witchClient.token,
      roleId: 'witch',
      action: { heal: false, healTargetId: null, poisonTargetId: null },
    });
    expect(witchSkipRes.ok).toBe(true);
    expect(room.timers.timerId).not.toBeNull();
  });

  it('emergencyEliminate loại người chơi cuối cùng chưa ack trong lượt đêm không làm treo ván', async () => {
    const { roomCode, hostToken, hostClient, room } = await setupStartedNightRoom([
      'dire_wolf',
      'werewolf',
      'seer',
      'witch',
      'villager',
      'villager',
    ]);

    const direWolfState = room.gameState!.players.find((p) => p.roleId === 'dire_wolf')!;
    expect(room.nightTurnPlan[room.currentNightTurnIndex]?.turnKey).toBe('dire_wolf');
    expect(room.nightPostActionPending).toBe(false);

    const elimRes = await emitAck(hostClient, 'host:emergencyEliminate', {
      roomCode,
      token: hostToken,
      targetPlayerId: direWolfState.id,
    });
    expect(elimRes.ok).toBe(true);
    // Đã lên lịch chuyển lượt thay vì treo vô hạn chờ người đã chết
    expect(room.nightPostActionPending).toBe(true);
    expect(room.timers.timerId).not.toBeNull();
  });

  it('chặn payload rỗng cho vai bắt buộc và tự fallback (ưu tiên draft -> random) khi hết giờ / host skip', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedNightRoom([
      'dire_wolf',
      'werewolf',
      'seer',
      'arsonist',
      'villager',
      'villager',
    ]);

    const direWolfState = room.gameState!.players.find((p) => p.roleId === 'dire_wolf')!;
    const direWolfClient = players.find((p) => p.id === direWolfState.id)!;
    const wolfState = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const wolfClient = players.find((p) => p.id === wolfState.id)!;
    const villagerState = room.gameState!.players.find((p) => p.roleId === 'villager')!;

    // 1. Payload rỗng {} cho dire_wolf bị từ chối
    const emptyDireRes = await emitAck(direWolfClient.client, 'night:action', {
      roomCode,
      token: direWolfClient.token,
      roleId: 'dire_wolf',
      action: {},
    });
    expect(emptyDireRes.ok).toBe(false);

    // 2. Hết giờ ở lượt dire_wolf -> tự chọn bạn đồng hành hợp lệ
    (gateway as any).handleNightTurnTimeout(room, room.gameGeneration, room.currentNightTurnIndex);
    await new Promise((r) => setTimeout(r, 30));
    expect(room.nightActionsAccumulator.direWolf?.targetId).toBeDefined();
    expect(room.nightActionsAccumulator.direWolf?.targetId).not.toBe(direWolfState.id);

    // 3. Chuyển tới lượt wolf_pack: Sói gửi draft rồi host:skipNightTurn -> giữ bản nháp làm mục tiêu cắn
    const wolfTurnIdx = room.nightTurnPlan.findIndex((t) => t.turnKey === 'wolf_pack');
    room.currentNightTurnIndex = wolfTurnIdx;
    room.nightActionAcks.clear();

    const emptyWolfRes = await emitAck(wolfClient.client, 'night:action', {
      roomCode,
      token: wolfClient.token,
      roleId: 'wolf_pack',
      action: {},
    });
    expect(emptyWolfRes.ok).toBe(false);

    const draftRes = await emitAck(wolfClient.client, 'night:wolfDraft', {
      roomCode,
      token: wolfClient.token,
      targetPlayerId: villagerState.id,
    });
    expect(draftRes.ok).toBe(true);

    const skipRes = await emitAck(hostClient, 'host:skipNightTurn', {
      roomCode,
      token: hostToken,
    });
    expect(skipRes.ok).toBe(true);

    await new Promise((r) => setTimeout(r, 3150));
    expect(room.nightActionsAccumulator.wolfPack?.targets).toEqual([villagerState.id]);
  });
});
