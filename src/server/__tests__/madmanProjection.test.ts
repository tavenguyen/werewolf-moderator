import { describe, expect, it, beforeEach, afterEach } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createMockIoServer, type MockSocketIOServer, type MockClientSocket } from './mockSocket';
import {
  createHostBoardView,
  createPlayerPrivateView,
  createPostGameView,
  createPublicRoomView,
} from '../projections';
import type { RoomState } from '../types';

describe('Madman ("Thằng điên") server projections, secrecy, and multi-actor night turns', () => {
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

  const setupRoom = async (
    roles: string[] = ['werewolf', 'seer', 'witch', 'bodyguard', 'villager', 'villager'],
    isHostPlayer = false
  ): Promise<{
    room: RoomState;
    roomCode: string;
    hostToken: string;
    players: Array<{ client: MockClientSocket; token: string; id: string }>;
  }> => {
    const hostClient = createClient();
    const createRes: any = await new Promise((resolve) => {
      hostClient.emit(
        'room:create',
        isHostPlayer ? { isPlayer: true, username: 'Player 1' } : { isPlayer: false },
        resolve
      );
    });
    const roomCode = createRes.data.roomCode;
    const hostToken = createRes.data.hostToken;
    const players: Array<{ client: MockClientSocket; token: string; id: string }> = [];

    if (isHostPlayer) {
      players.push({
        client: hostClient,
        token: createRes.data.playerToken,
        id: createRes.data.playerId,
      });
    }

    const startIdx = isHostPlayer ? 2 : 1;
    for (let i = startIdx; i <= roles.length; i++) {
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
    return { room, roomCode, hostToken, players };
  };

  function makeMadman(
    room: RoomState,
    playerId: string,
    madmanState: Record<string, unknown>
  ): void {
    const pState = room.gameState!.players.find((p) => p.id === playerId)! as any;
    pState.roleId = 'madman';
    pState.initialRoleId = 'madman';
    pState.faction = 'VILLAGER';
    pState.madmanState = madmanState;
  }

  it('disguises PlayerPrivateView completely for madman (no madman roleId, initialRoleId, or madmanState)', async () => {
    const { room, players } = await setupRoom();
    const madmanId = players[4].id;
    makeMadman(room, madmanId, { fakeRoleId: 'seer' });

    const view = createPlayerPrivateView(room, madmanId)!;
    expect(view.roleId).toBe('seer');
    expect(view.initialRoleId).toBe('seer');
    expect(view.faction).toBe('VILLAGER');
    expect((view as any).madmanState).toBeUndefined();
    expect((view as any).madmanFakeRoleId).toBeUndefined();

    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('madman');
  });

  it('isolates investigation results per player and never falls back to real seerInvestigationResult for madman', async () => {
    const { room, players } = await setupRoom();
    const seerPlayer = room.gameState!.players.find((p) => p.roleId === 'seer')!;
    const madmanId = players.find((p) => p.id !== seerPlayer.id)!.id;
    const targetA = room.gameState!.players.find(
      (p) => p.id !== seerPlayer.id && p.id !== madmanId
    )!;
    const targetB = room.gameState!.players.find(
      (p) => p.id !== seerPlayer.id && p.id !== madmanId && p.id !== targetA.id
    )!;

    makeMadman(room, madmanId, { fakeRoleId: 'seer' });

    room.gameState!.phase = 'NIGHT';
    room.nightIntroUntil = null;
    room.seerInvestigationResult = {
      targetId: targetA.id,
      result: 'WEREWOLF',
    };

    // Without investigationResultsByPlayer entry, madman MUST see null (never real seer result)
    const madmanBefore = createPlayerPrivateView(room, madmanId)!;
    expect(madmanBefore.investigationResult).toBeNull();

    // Real seer still gets their fallback result
    const seerFallback = createPlayerPrivateView(room, seerPlayer.id)!;
    expect(seerFallback.investigationResult).toEqual({
      targetId: targetA.id,
      result: 'WEREWOLF',
    });

    // With per-player entries, both see independent results
    room.investigationResultsByPlayer = {
      [seerPlayer.id]: { targetId: targetA.id, result: 'WEREWOLF' },
      [madmanId]: { targetId: targetB.id, result: 'VILLAGER' },
    };

    const seerView = createPlayerPrivateView(room, seerPlayer.id)!;
    const madmanView = createPlayerPrivateView(room, madmanId)!;
    expect(seerView.investigationResult).toEqual({ targetId: targetA.id, result: 'WEREWOLF' });
    expect(madmanView.investigationResult).toEqual({ targetId: targetB.id, result: 'VILLAGER' });
  });

  it('gives madman fake witch isolated potion state and a decoy victim that never leaks real wolf target', async () => {
    const { room, players } = await setupRoom();
    const realWolf = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
    const realWitch = room.gameState!.players.find((p) => p.roleId === 'witch')!;
    const madmanId = players.find((p) => p.id !== realWolf.id && p.id !== realWitch.id)!.id;

    makeMadman(room, madmanId, {
      fakeRoleId: 'witch',
      witchHealUsed: true,
      witchPoisonUsed: false,
    });

    room.gameState!.phase = 'NIGHT';
    room.gameState!.roundNumber = 2;
    room.gameState!.witchHealUsed = false;
    room.gameState!.witchPoisonUsed = true;
    room.settings.witchKnowsVictim = true;
    room.settings.allowWitchBothPotionsSameNight = false;
    room.currentNightSeed = 42;
    room.nightIntroUntil = null;
    room.nightActionsAccumulator = {
      wolfPack: { targets: [realWitch.id] },
      witch: { heal: false, poisonTargetId: null },
    };
    room.nightTurnPlan = [
      {
        turnKey: 'witch',
        roleId: 'witch',
        titleVi: 'Phù thủy',
        titleEn: 'Witch',
        activePlayerIds: [realWitch.id, madmanId],
        canAct: true,
      },
    ];
    room.currentNightTurnIndex = 0;

    const madmanView = createPlayerPrivateView(room, madmanId)!;
    expect(madmanView.skills.witchHealUsed).toBe(true);
    expect(madmanView.skills.witchPoisonUsed).toBe(false);
    expect(madmanView.skills.wolfPackVictimId).toBeUndefined();
    expect(madmanView.skills.witchVictimIds?.length).toBe(1);
    expect(madmanView.skills.witchVictimId).toBe(madmanView.skills.witchVictimIds![0]);
    expect(madmanView.skills.witchVictimId).not.toBe(madmanId);

    // Real witch still sees their own real potion state
    const realWitchView = createPlayerPrivateView(room, realWitch.id)!;
    expect(realWitchView.skills.witchHealUsed).toBe(false);
    expect(realWitchView.skills.witchPoisonUsed).toBe(true);

    // Deterministic decoy victim across repeated projections
    const madmanViewRepeat = createPlayerPrivateView(room, madmanId)!;
    expect(madmanViewRepeat.skills.witchVictimId).toBe(madmanView.skills.witchVictimId);

    // Respects madmanFakeActions + allowWitchBothPotionsSameNight = false
    (room.nightActionsAccumulator as any).madmanFakeActions = {
      [madmanId]: { poisonTargetId: realWolf.id },
    };
    const madmanAfterAction = createPlayerPrivateView(room, madmanId)!;
    expect(madmanAfterAction.skills.witchPoisonUsed).toBe(true);
    expect(madmanAfterAction.skills.witchHealUsed).toBe(true);

    // Never leaks real wolf victim even when seed changes: verify decoy ignores wolfPack
    const wolfTargetA = madmanView.skills.witchVictimId;
    room.nightActionsAccumulator.wolfPack = {
      targets: [players.find((p) => p.id !== madmanId && p.id !== wolfTargetA)!.id],
    };
    const madmanAfterWolfChange = createPlayerPrivateView(room, madmanId)!;
    expect(madmanAfterWolfChange.skills.witchVictimId).toBe(wolfTargetA);
  });

  it('isolates bodyguard, fox, pi, troublemaker, and vigilante state in PlayerPrivateView for madman', async () => {
    const { room, players } = await setupRoom();
    const madmanId = players[5].id;
    const otherA = players[0].id;
    const otherB = players[1].id;

    room.gameState!.phase = 'NIGHT';
    room.nightIntroUntil = null;
    room.gameState!.lastProtectedPlayerId = otherA;
    room.gameState!.foxLostPower = true;
    room.gameState!.piUsed = true;
    room.gameState!.troublemakerUsed = true;

    makeMadman(room, madmanId, {
      fakeRoleId: 'bodyguard',
      lastProtectedPlayerId: otherB,
      foxLostPower: false,
      piUsed: false,
      troublemakerUsed: false,
      vigilanteBulletsLeft: 1,
    });
    room.nightTurnPlan = [
      {
        turnKey: 'bodyguard',
        roleId: 'bodyguard',
        titleVi: 'Bảo vệ',
        titleEn: 'Bodyguard',
        activePlayerIds: [madmanId],
        canAct: true,
      },
    ];
    room.currentNightTurnIndex = 0;

    const bgView = createPlayerPrivateView(room, madmanId)!;
    expect(bgView.skills.lastProtectedPlayerId).toBe(otherB);
    expect(bgView.skills.foxLostPower).toBe(false);
    expect(bgView.skills.piUsed).toBe(false);
    expect(bgView.skills.troublemakerUsed).toBe(false);
    expect(bgView.validTargets).toContain(otherA);
    expect(bgView.validTargets).not.toContain(otherB);

    // Fake vigilante bullets
    makeMadman(room, madmanId, {
      fakeRoleId: 'vigilante',
      vigilanteBulletsLeft: 1,
    });
    const vigView = createPlayerPrivateView(room, madmanId)!;
    expect(vigView.skills.vigilanteBulletsLeft).toBe(1);
  });

  it('reveals initialRoleId: "madman" and madmanFakeRoleId in PostGameView, while hiding them in live HostBoardView', async () => {
    const { room, players } = await setupRoom(
      ['werewolf', 'seer', 'witch', 'bodyguard', 'villager', 'villager'],
      true
    );
    const madmanId = players[0].id; // PLAYER_HOST is also the madman
    makeMadman(room, madmanId, { fakeRoleId: 'seer' });

    const livePublic = createPublicRoomView(room);
    const liveHost = createHostBoardView(room);
    expect(JSON.stringify(livePublic)).not.toContain('madman');
    expect(JSON.stringify(liveHost)).not.toContain('madman');

    // End game -> PostGameView reveals truth
    room.gameState!.phase = 'GAME_OVER';
    const postGame = createPostGameView(room)!;
    const entry = postGame.allRoles.find((r) => r.id === madmanId)!;
    expect(entry.initialRoleId).toBe('madman');
    expect(entry.madmanFakeRoleId).toBe('seer');
  });

  it('does not leak waiting counts (e.g. 1/2) on non-wolf multi-actor night turns and waits for all actors', async () => {
    const { room, players } = await setupRoom();
    const realSeer = room.gameState!.players.find((p) => p.roleId === 'seer')!;
    const madmanId = players.find((p) => p.id !== realSeer.id)!.id;
    makeMadman(room, madmanId, { fakeRoleId: 'seer' });

    room.gameState!.phase = 'NIGHT';
    room.nightIntroUntil = null;
    room.nightTurnPlan = [
      {
        turnKey: 'seer',
        roleId: 'seer',
        titleVi: 'Tiên tri',
        titleEn: 'Seer',
        activePlayerIds: [realSeer.id, madmanId],
        canAct: true,
      },
    ];
    room.currentNightTurnIndex = 0;
    room.nightActionAcks.clear();

    // Only one actor submits
    room.nightActionAcks.add(realSeer.id);
    const doneAfterOne = (gateway as any).areAllActiveNightActorsDone(room);
    expect(doneAfterOne).toBe(false);

    const publicView = createPublicRoomView(room);
    expect(publicView.currentTurnInfo?.turnKey).toBe('seer');
    expect(JSON.stringify(publicView)).not.toContain('1/2');

    // Both actors submit
    room.nightActionAcks.add(madmanId);
    const doneAfterTwo = (gateway as any).areAllActiveNightActorsDone(room);
    expect(doneAfterTwo).toBe(true);
  });
});
