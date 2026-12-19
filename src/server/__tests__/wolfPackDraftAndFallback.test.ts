import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createInitialGameState } from '../../engine/gameEngine';
import { getRawWolfTargets } from '../../engine/nightResolution';
import { applyNightTurnTimeoutFallback } from '../../engine/nightTurnTimeoutFallback';
import type { NightActions } from '../../engine/types';
import { RoomService } from '../roomService';
import { SocketGateway } from '../socketGateway';
import { TimerManager } from '../timerManager';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';

describe('Wolf Pack Draft, Friendly Fire & Timeout Fallback', () => {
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

  const setupNightRoom = async (
    roles: string[],
    options?: { allowWolfFriendlyFire?: boolean }
  ) => {
    const hostClient = createClient();
    const createRes = await emitAck(hostClient, 'room:create', { isPlayer: false });
    const roomCode: string = createRes.data.roomCode;
    const hostToken: string = createRes.data.hostToken;

    if (options?.allowWolfFriendlyFire !== undefined) {
      roomService.updateSettings(roomCode, hostToken, {
        allowWolfFriendlyFire: options.allowWolfFriendlyFire,
      });
    }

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
    const wolfTurnIdx = room.nightTurnPlan.findIndex((t) => t.turnKey === 'wolf_pack');
    room.currentNightTurnIndex = wolfTurnIdx;
    return { roomCode, hostToken, hostClient, players, room };
  };

  it('nightTurnTimeoutFallback: 1 Sói chốt dân + 1 Sói draft đồng đội quên chốt -> ưu tiên phiếu đã chốt (chốt dân)', () => {
    const gameState = createInitialGameState(
      [
        { id: 'w1', name: 'Wolf 1', seatIndex: 0 },
        { id: 'w2', name: 'Wolf 2', seatIndex: 1 },
        { id: 'v1', name: 'Villager 1', seatIndex: 2 },
        { id: 'v2', name: 'Villager 2', seatIndex: 3 },
        { id: 'v3', name: 'Villager 3', seatIndex: 4 },
        { id: 'v4', name: 'Villager 4', seatIndex: 5 },
      ],
      ['werewolf', 'wolf_accursed', 'villager', 'villager', 'villager', 'villager'],
      { allowWolfFriendlyFire: true }
    );
    const accumulator: NightActions = {
      wolfPack: {
        individualVotes: { w1: 'v1' },
      },
    };

    applyNightTurnTimeoutFallback({
      gameState,
      settings: gameState.settings,
      accumulator,
      turn: {
        roleId: 'werewolf',
        turnKey: 'wolf_pack',
        priority: 30,
        titleVi: 'Bầy Ma Sói',
        titleEn: 'Werewolves',
        activePlayerIds: ['w1', 'w2'],
        isFake: false,
        canAct: true,
        audioKey: 'night_wolf_pack',
      },
      mode: 'MULTI_DEVICE',
      randomSeed: 777,
      wolfPackDraftTargets: { w1: 'v1', w2: 'w1' },
    });

    // Vì w1 đã chốt v1 (đủ 1 mục tiêu), không promote draft w2->w1
    expect(accumulator.wolfPack?.individualVotes?.w2).toBeUndefined();
    expect(getRawWolfTargets(gameState, accumulator, 777)).toEqual(['v1']);
  });

  it('nightTurnTimeoutFallback: đêm cắn đôi promote draft bỏ qua đồng đội Sói khi còn dân làng sống', () => {
    const gameState = createInitialGameState(
      [
        { id: 'w1', name: 'Wolf 1', seatIndex: 0 },
        { id: 'w2', name: 'Wolf 2', seatIndex: 1 },
        { id: 'v1', name: 'Villager 1', seatIndex: 2 },
        { id: 'v2', name: 'Villager 2', seatIndex: 3 },
        { id: 'v3', name: 'Villager 3', seatIndex: 4 },
        { id: 'v4', name: 'Villager 4', seatIndex: 5 },
      ],
      ['werewolf', 'wolf_accursed', 'villager', 'villager', 'villager', 'villager'],
      { allowWolfFriendlyFire: true }
    );
    gameState.wolfCubDoubleKillNextNight = true;

    const accumulator: NightActions = {
      wolfPack: {
        multiVotes: { w1: ['v1'] },
      },
    };

    applyNightTurnTimeoutFallback({
      gameState,
      settings: gameState.settings,
      accumulator,
      turn: {
        roleId: 'werewolf',
        turnKey: 'wolf_pack',
        priority: 30,
        titleVi: 'Bầy Ma Sói',
        titleEn: 'Werewolves',
        activePlayerIds: ['w1', 'w2'],
        isFake: false,
        canAct: true,
        audioKey: 'night_wolf_pack',
      },
      mode: 'MULTI_DEVICE',
      randomSeed: 555,
      wolfPackDraftTargets: { w1: 'v1', w2: 'w1' },
    });

    const targets = getRawWolfTargets(gameState, accumulator, 555);
    expect(targets).toHaveLength(2);
    expect(targets).toContain('v1');
    expect(targets).not.toContain('w1');
    expect(targets).not.toContain('w2');
  });

  it('night:wolfDraft từ chối nhắm đồng đội Sói khi !allowWolfFriendlyFire và từ chối người chơi đã chết', async () => {
    const { roomCode, players, room } = await setupNightRoom(
      ['werewolf', 'wolf_accursed', 'seer', 'villager', 'villager', 'villager'],
      { allowWolfFriendlyFire: false }
    );

    const w1State = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const w2State = room.gameState!.players.find((p) => p.roleId === 'wolf_accursed')!;
    const vState = room.gameState!.players.find((p) => p.roleId === 'villager')!;
    const w1 = players.find((p) => p.id === w1State.id)!;
    const w2 = players.find((p) => p.id === w2State.id)!;
    vState.isAlive = false;

    const friendlyRes = await emitAck(w1.client, 'night:wolfDraft', {
      roomCode,
      token: w1.token,
      targetPlayerId: w2.id,
    });
    expect(friendlyRes.ok).toBe(false);
    expect(friendlyRes.error?.code).toBe('INVALID_TARGET');

    const deadRes = await emitAck(w1.client, 'night:wolfDraft', {
      roomCode,
      token: w1.token,
      targetPlayerId: vState.id,
    });
    expect(deadRes.ok).toBe(false);
    expect(deadRes.error?.code).toBe('INVALID_TARGET');
  });

  it('đêm cắn đôi (wolf_cub): night:action với targetIds giữ lại targetIds[0] trong wolfPackDraftTargets', async () => {
    const { roomCode, players, room } = await setupNightRoom([
      'werewolf',
      'wolf_accursed',
      'seer',
      'villager',
      'villager',
      'villager',
    ]);
    room.gameState!.wolfCubDoubleKillNextNight = true;

    const w1State = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const villagers = room.gameState!.players.filter((p) => p.roleId === 'villager');
    const w1 = players.find((p) => p.id === w1State.id)!;
    const v1 = villagers[0];
    const v2 = villagers[1];

    const actRes = await emitAck(w1.client, 'night:action', {
      roomCode,
      token: w1.token,
      roleId: 'werewolf',
      action: { targetIds: [v1.id, v2.id] },
    });
    expect(actRes.ok).toBe(true);
    expect(room.wolfPackDraftTargets?.[w1.id]).toBe(v1.id);
  });
});
