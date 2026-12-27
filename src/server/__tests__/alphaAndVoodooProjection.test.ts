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
import type { GameState, PlayerId, PlayerState } from '../../engine/types';

type ExtendedGameState = GameState & {
  alphaWolfHowlUsed?: boolean;
  alphaWolfHowlActiveToday?: boolean;
  voodooSilencedPlayerId?: PlayerId | null;
  lastVoodooTargetId?: PlayerId | null;
  mutedPlayerIds?: PlayerId[];
};

type ExtendedPlayerState = PlayerState & {
  voodooChargesLeft?: number;
};

describe('Alpha Wolf & Voodoo Wolf - Projections, Secrecy & Gateway Guards', () => {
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
    gateway.destroy();
    roomService.destroy();
    mockIo.close();
  });

  const createClient = (): MockClientSocket => {
    const c = mockIo.createClientSocket();
    clientSockets.push(c);
    return c;
  };

  const setupRoomWithPlayers = async (playerCount = 6) => {
    const hostClient = createClient();
    const createRes = await new Promise<{ ok: boolean; data: { roomCode: string; hostToken: string } }>(
      (resolve) => {
        hostClient.emit('room:create', { isPlayer: false }, resolve);
      }
    );
    const { roomCode, hostToken } = createRes.data;

    const players: Array<{ client: MockClientSocket; token: string; id: string }> = [];
    for (let i = 1; i <= playerCount; i++) {
      const client = createClient();
      const joinRes = await new Promise<{
        ok: boolean;
        data: { playerToken: string; playerId: string };
      }>((resolve) => {
        client.emit('room:join', { roomCode, username: `Player ${i}` }, resolve);
      });
      players.push({
        client,
        token: joinRes.data.playerToken,
        id: joinRes.data.playerId,
      });
    }

    const baseRoles = [
      'werewolf',
      'werewolf',
      'werewolf',
      'seer',
      'villager',
      'villager',
      ...Array(Math.max(0, playerCount - 6)).fill('villager'),
    ];

    const startRes = await new Promise<{ ok: boolean }>((resolve) => {
      hostClient.emit(
        'lobby:start',
        { roomCode, token: hostToken, customRoleIds: baseRoles },
        resolve
      );
    });
    expect(startRes.ok).toBe(true);

    for (const p of players) {
      const revealRes = await new Promise<{ ok: boolean }>((resolve) => {
        p.client.emit('reveal:confirm', { roomCode, token: p.token }, resolve);
      });
      expect(revealRes.ok).toBe(true);
    }

    const room = roomService.getRoom(roomCode)!;
    return { hostClient, roomCode, hostToken, players, room };
  };

  it('giữ bí mật kỹ năng Alpha Wolf & Voodoo Wolf: chỉ chủ sở hữu thấy, không rò sang người chơi khác, madman hay PublicRoomView', async () => {
    const { room } = await setupRoomWithPlayers(6);
    const gs = room.gameState! as ExtendedGameState;
    const [alpha, voodoo, fellowWolf, madmanAsAlpha, madmanAsVoodoo, villager] =
      gs.players as ExtendedPlayerState[];

    alpha.roleId = 'alpha_wolf';
    alpha.initialRoleId = 'alpha_wolf';
    alpha.faction = 'WEREWOLF';

    voodoo.roleId = 'voodoo_wolf';
    voodoo.initialRoleId = 'voodoo_wolf';
    voodoo.faction = 'WEREWOLF';
    voodoo.voodooChargesLeft = 1;

    fellowWolf.roleId = 'werewolf';
    fellowWolf.initialRoleId = 'werewolf';
    fellowWolf.faction = 'WEREWOLF';

    madmanAsAlpha.roleId = 'madman';
    madmanAsAlpha.initialRoleId = 'madman';
    madmanAsAlpha.faction = 'VILLAGER';
    madmanAsAlpha.madmanState = { fakeRoleId: 'alpha_wolf' };

    madmanAsVoodoo.roleId = 'madman';
    madmanAsVoodoo.initialRoleId = 'madman';
    madmanAsVoodoo.faction = 'VILLAGER';
    madmanAsVoodoo.madmanState = { fakeRoleId: 'voodoo_wolf' };

    villager.roleId = 'villager';
    villager.initialRoleId = 'villager';
    villager.faction = 'VILLAGER';

    gs.phase = 'DAY_DISCUSS';
    gs.alphaWolfHowlUsed = false;
    gs.alphaWolfHowlActiveToday = false;
    gs.lastVoodooTargetId = villager.id;
    gs.voodooSilencedPlayerId = villager.id;
    gs.mutedPlayerIds = [villager.id];

    // 1. Khi chưa có Sói nào chết: Alpha Wolf bị khóa với đúng lý do
    const alphaLockedView = createPlayerPrivateView(room, alpha.id)!;
    expect(alphaLockedView.skills.alphaWolfHowlUsed).toBe(false);
    expect(alphaLockedView.skills.canUseAlphaWolfHowl).toBe(false);
    expect(alphaLockedView.skills.alphaWolfHowlLockedReason).toBe(
      'Cần có ít nhất 1 đồng đội Sói ngã xuống để mở khóa.'
    );
    expect(alphaLockedView.skills.voodooChargesLeft).toBeUndefined();
    expect(alphaLockedView.skills.lastVoodooTargetId).toBeUndefined();

    // 2. Khi có 1 Sói ngã xuống ở DAY_DISCUSS: Alpha Wolf được mở khóa
    fellowWolf.isAlive = false;
    const alphaUnlockedView = createPlayerPrivateView(room, alpha.id)!;
    expect(alphaUnlockedView.skills.canUseAlphaWolfHowl).toBe(true);
    expect(alphaUnlockedView.skills.alphaWolfHowlLockedReason).toBeNull();

    // Mở khóa ở DAY_VOTE cũng hợp lệ
    gs.phase = 'DAY_VOTE';
    expect(createPlayerPrivateView(room, alpha.id)!.skills.canUseAlphaWolfHowl).toBe(true);

    // Ở NIGHT hoặc sau khi đã dùng -> false
    gs.phase = 'NIGHT';
    expect(createPlayerPrivateView(room, alpha.id)!.skills.canUseAlphaWolfHowl).toBe(false);

    gs.phase = 'DAY_DISCUSS';
    gs.alphaWolfHowlUsed = true;
    gs.alphaWolfHowlActiveToday = true;
    const alphaUsedView = createPlayerPrivateView(room, alpha.id)!;
    expect(alphaUsedView.skills.alphaWolfHowlUsed).toBe(true);
    expect(alphaUsedView.skills.canUseAlphaWolfHowl).toBe(false);
    expect(alphaUsedView.skills.alphaWolfHowlLockedReason).toBeNull();

    // 3. Voodoo Wolf nhận đúng voodooChargesLeft & lastVoodooTargetId, không nhận trường của Alpha Wolf
    const voodooView = createPlayerPrivateView(room, voodoo.id)!;
    expect(voodooView.skills.voodooChargesLeft).toBe(1);
    expect(voodooView.skills.lastVoodooTargetId).toBe(villager.id);
    expect(voodooView.skills.canUseAlphaWolfHowl).toBeUndefined();
    expect(voodooView.skills.alphaWolfHowlUsed).toBeUndefined();
    expect(voodooView.skills.alphaWolfHowlLockedReason).toBeUndefined();

    // 4. Người chơi khác và Madman tuyệt đối không nhận trường private của Alpha Wolf / Voodoo Wolf
    for (const nonOwner of [fellowWolf, madmanAsAlpha, madmanAsVoodoo, villager]) {
      const view = createPlayerPrivateView(room, nonOwner.id)!;
      expect(view.skills.canUseAlphaWolfHowl).toBeUndefined();
      expect(view.skills.alphaWolfHowlUsed).toBeUndefined();
      expect(view.skills.alphaWolfHowlLockedReason).toBeUndefined();
      expect(view.skills.voodooChargesLeft).toBeUndefined();
      expect(view.skills.lastVoodooTargetId).toBeUndefined();
    }

    // 5. PublicRoomView & HostBoardView hiển thị trạng thái công khai, không rò các trường private
    const pubView = createPublicRoomView(room);
    const hostView = createHostBoardView(room);
    expect(pubView.alphaWolfHowlActiveToday).toBe(true);
    expect(pubView.voodooSilencedPlayerId).toBe(villager.id);
    expect(pubView.mutedPlayerIds).toEqual([villager.id]);
    expect((pubView as unknown as Record<string, unknown>).alphaWolfHowlUsed).toBeUndefined();
    expect((pubView as unknown as Record<string, unknown>).lastVoodooTargetId).toBeUndefined();
    expect((pubView as unknown as Record<string, unknown>).voodooChargesLeft).toBeUndefined();
    expect(hostView.publicRoom.alphaWolfHowlActiveToday).toBe(true);
    expect(hostView.publicRoom.voodooSilencedPlayerId).toBe(villager.id);
  });

  it('voodooChargesLeft mặc định 2 khi < 12 người chơi và 3 khi >= 12 người chơi', async () => {
    const small = await setupRoomWithPlayers(6);
    const smallVoodoo = small.room.gameState!.players[0] as ExtendedPlayerState;
    smallVoodoo.roleId = 'voodoo_wolf';
    smallVoodoo.initialRoleId = 'voodoo_wolf';
    smallVoodoo.faction = 'WEREWOLF';
    delete smallVoodoo.voodooChargesLeft;
    expect(createPlayerPrivateView(small.room, smallVoodoo.id)!.skills.voodooChargesLeft).toBe(2);

    const large = await setupRoomWithPlayers(12);
    const largeVoodoo = large.room.gameState!.players[0] as ExtendedPlayerState;
    largeVoodoo.roleId = 'voodoo_wolf';
    largeVoodoo.initialRoleId = 'voodoo_wolf';
    largeVoodoo.faction = 'WEREWOLF';
    delete largeVoodoo.voodooChargesLeft;
    expect(createPlayerPrivateView(large.room, largeVoodoo.id)!.skills.voodooChargesLeft).toBe(3);
  });

  it('voodoo_wolf validTargets bao gồm bản thân và đồng đội Sói, loại trừ lastVoodooTargetId và người đã chết', async () => {
    const { room } = await setupRoomWithPlayers(6);
    const gs = room.gameState! as ExtendedGameState;
    const [voodoo, fellowWolf, deadVillager, lastTarget, alive1, alive2] = gs.players;

    voodoo.roleId = 'voodoo_wolf';
    voodoo.initialRoleId = 'voodoo_wolf';
    voodoo.faction = 'WEREWOLF';

    fellowWolf.roleId = 'werewolf';
    fellowWolf.initialRoleId = 'werewolf';
    fellowWolf.faction = 'WEREWOLF';

    deadVillager.isAlive = false;
    gs.phase = 'NIGHT';
    gs.lastVoodooTargetId = lastTarget.id;

    for (const turnKey of ['voodoo_wolf', 'night_voodoo_wolf']) {
      room.nightTurnPlan = [
        {
          roleId: 'voodoo_wolf',
          turnKey,
          priority: 36,
          titleVi: 'Sói Trù Yểm',
          titleEn: 'Voodoo Wolf',
          activePlayerIds: [voodoo.id],
          isFake: false,
          canAct: true,
          audioKey: 'night_voodoo_wolf',
        },
      ];
      room.currentNightTurnIndex = 0;
      room.nightIntroUntil = null;
      room.nightIntroRemainingMs = null;

      const view = createPlayerPrivateView(room, voodoo.id)!;
      expect(view.canActCurrentTurn).toBe(true);
      // Bao gồm chính Sói Trù Yểm và đồng đội Sói
      expect(view.validTargets).toContain(voodoo.id);
      expect(view.validTargets).toContain(fellowWolf.id);
      expect(view.validTargets).toContain(alive1.id);
      expect(view.validTargets).toContain(alive2.id);
      // Loại trừ mục tiêu đêm trước và người đã chết
      expect(view.validTargets).not.toContain(lastTarget.id);
      expect(view.validTargets).not.toContain(deadVillager.id);
      expect(view.validTargets).toHaveLength(4);
    }
  });

  it('isVoteSilencedToday chỉ true đúng cho voodooSilencedPlayerId và false cho mọi người chơi khác', async () => {
    const { room } = await setupRoomWithPlayers(6);
    const gs = room.gameState! as ExtendedGameState;
    const silencedPlayer = gs.players[3];
    gs.voodooSilencedPlayerId = silencedPlayer.id;

    for (const p of gs.players) {
      const view = createPlayerPrivateView(room, p.id)!;
      if (p.id === silencedPlayer.id) {
        expect(view.skills.isVoteSilencedToday).toBe(true);
      } else {
        expect(view.skills.isVoteSilencedToday).toBe(false);
      }
    }

    // Khi không ai bị trù yểm -> tất cả đều false
    gs.voodooSilencedPlayerId = null;
    for (const p of gs.players) {
      expect(createPlayerPrivateView(room, p.id)!.skills.isVoteSilencedToday).toBe(false);
    }
  });

  it('socket event day:alphaWolfHowl từ chối khi sai pha, đang tạm dừng hoặc người gọi không phải Sói Đầu Đàn mà không lộ danh tính', async () => {
    const { roomCode, players, room } = await setupRoomWithPlayers(6);
    const gs = room.gameState! as ExtendedGameState;
    gs.players[0].roleId = 'alpha_wolf';
    gs.players[0].initialRoleId = 'alpha_wolf';
    gs.players[0].faction = 'WEREWOLF';

    const alphaClient = players.find((p) => p.id === gs.players[0].id)!;
    const villagerClient = players.find((p) => p.id === gs.players[4].id)!;

    // 1. Đang ở NIGHT -> INVALID_PHASE
    gs.phase = 'NIGHT';
    const nightRes = await new Promise<{ ok: boolean; error?: { code: string; message: string } }>(
      (resolve) => {
        alphaClient.client.emit(
          'day:alphaWolfHowl',
          { roomCode, playerToken: alphaClient.token, requestId: 'req-night' },
          resolve
        );
      }
    );
    expect(nightRes.ok).toBe(false);
    expect(nightRes.error?.code).toBe('INVALID_PHASE');

    // 2. Đang tạm dừng -> GAME_PAUSED
    gs.phase = 'DAY_DISCUSS';
    room.timers.isPaused = true;
    const pausedRes = await new Promise<{ ok: boolean; error?: { code: string; message: string } }>(
      (resolve) => {
        alphaClient.client.emit(
          'day:alphaWolfHowl',
          { roomCode, playerToken: alphaClient.token, requestId: 'req-paused' },
          resolve
        );
      }
    );
    expect(pausedRes.ok).toBe(false);
    expect(pausedRes.error?.code).toBe('GAME_PAUSED');
    room.timers.isPaused = false;

    // 3. Dân làng gọi -> NOT_AUTHORIZED với thông báo trung tính không lộ vai trò/tên ai
    const nonAlphaRes = await new Promise<{ ok: boolean; error?: { code: string; message: string } }>(
      (resolve) => {
        villagerClient.client.emit(
          'day:alphaWolfHowl',
          { roomCode, playerToken: villagerClient.token, requestId: 'req-villager' },
          resolve
        );
      }
    );
    expect(nonAlphaRes.ok).toBe(false);
    expect(nonAlphaRes.error?.code).toBe('NOT_AUTHORIZED');
    expect(nonAlphaRes.error?.message).not.toContain('Sói Đầu Đàn');
    expect(nonAlphaRes.error?.message).not.toContain('alpha_wolf');

    // 4. Khi có 1 đồng đội Sói chết: Sói Đầu Đàn kích hoạt thành công & idempotent theo requestId
    gs.players[1].isAlive = false;
    const okRes = await new Promise<{ ok: boolean; data?: { activated: boolean } }>((resolve) => {
      alphaClient.client.emit(
        'day:alphaWolfHowl',
        { roomCode, playerToken: alphaClient.token, requestId: 'req-howl-1' },
        resolve
      );
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.data).toEqual({ activated: true });
    expect(createPublicRoomView(room).alphaWolfHowlActiveToday).toBe(true);
    expect(createPlayerPrivateView(room, gs.players[0].id)!.skills.alphaWolfHowlUsed).toBe(true);
    expect(createPlayerPrivateView(room, gs.players[0].id)!.skills.canUseAlphaWolfHowl).toBe(false);

    // Retry trùng requestId -> idempotent
    const retryRes = await new Promise<{ ok: boolean; data?: { activated: boolean } }>((resolve) => {
      alphaClient.client.emit(
        'day:alphaWolfHowl',
        { roomCode, playerToken: alphaClient.token, requestId: 'req-howl-1' },
        resolve
      );
    });
    expect(retryRes.ok).toBe(true);
    expect(retryRes.data).toEqual({ activated: true });

    // Gọi lại với requestId mới sau khi đã dùng -> từ chối trung tính
    const secondCallRes = await new Promise<{ ok: boolean; error?: { code: string; message: string } }>(
      (resolve) => {
        alphaClient.client.emit(
          'day:alphaWolfHowl',
          { roomCode, playerToken: alphaClient.token, requestId: 'req-howl-2' },
          resolve
        );
      }
    );
    expect(secondCallRes.ok).toBe(false);
    expect(secondCallRes.error?.message).not.toContain('Sói Đầu Đàn');
    expect(secondCallRes.error?.message).not.toContain('alpha_wolf');
  });
});
