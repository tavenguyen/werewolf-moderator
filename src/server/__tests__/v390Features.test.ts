import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createInitialGameState, executeNightPhase } from '../../engine/gameEngine';
import { createPlayerPrivateView, createPublicRoomView } from '../projections';
import { RoomService } from '../roomService';
import { SocketGateway } from '../socketGateway';
import { TimerManager } from '../timerManager';
import type { AudioCuePayload, HostTransferredPayload, RoomKickedPayload } from '../types';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';

describe('v3.9.0 Backend & Engine Features', () => {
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
      hostFailoverGraceMs: 40,
    });
    gateway = new SocketGateway(mockIo as any, roomService, timerManager);
    gateway.registerEvents();
  });

  afterEach(() => {
    for (const c of clientSockets) {
      c.disconnect();
    }
    clientSockets.length = 0;
    timerManager.destroy();
    roomService.destroy();
    mockIo.close();
  });

  const createClient = (): MockClientSocket => {
    const c = mockIo.createClientSocket();
    clientSockets.push(c);
    return c;
  };

  const emitAck = <T = any>(
    client: MockClientSocket,
    event: string,
    payload: unknown
  ): Promise<T> =>
    new Promise((resolve) => {
      client.emit(event, payload, resolve);
    });

  const setupStartedRoom = async (
    roles: string[],
    options?: { isPlayerHost?: boolean; settings?: Record<string, unknown> }
  ) => {
    const hostClient = createClient();
    const createRes = await emitAck(hostClient, 'room:create', {
      isPlayer: Boolean(options?.isPlayerHost),
      username: options?.isPlayerHost ? 'HostPlayer' : undefined,
      settings: options?.settings,
    });
    expect(createRes.ok).toBe(true);
    const roomCode: string = createRes.data.roomCode;
    const hostToken: string = createRes.data.hostToken;

    const players: Array<{ client: MockClientSocket; token: string; id: string; name: string }> = [];
    if (options?.isPlayerHost) {
      players.push({
        client: hostClient,
        token: createRes.data.hostToken,
        id: createRes.data.playerId,
        name: 'HostPlayer',
      });
    }

    for (let i = players.length + 1; i <= roles.length; i++) {
      const client = createClient();
      const joinRes = await emitAck(client, 'room:join', { roomCode, username: `P${i}` });
      expect(joinRes.ok).toBe(true);
      players.push({
        client,
        token: joinRes.data.playerToken,
        id: joinRes.data.playerId,
        name: `P${i}`,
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

  describe('2-step Wolf Pack Confirmation', () => {
    it('requires final confirm with 2+ living wolves, rejects early final confirm, resets on draft, locks on 2/2', async () => {
      const { roomCode, players, room } = await setupStartedRoom([
        'werewolf',
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);

      const wolfTurnIdx = room.nightTurnPlan.findIndex((t) => t.turnKey === 'wolf_pack');
      room.currentNightTurnIndex = wolfTurnIdx;

      const wolves = room.gameState!.players.filter((p) => p.roleId === 'werewolf');
      const wolf0 = players.find((p) => p.id === wolves[0].id)!;
      const wolf1 = players.find((p) => p.id === wolves[1].id)!;
      const villager = room.gameState!.players.find((p) => p.roleId === 'villager')!;

      // Reject final confirm before step 1 is complete
      const earlyConfirm = await emitAck(wolf0.client, 'night:wolfFinalConfirm', {
        roomCode,
        token: wolf0.token,
      });
      expect(earlyConfirm.ok).toBe(false);
      expect(earlyConfirm.error.code).toBe('WOLF_PACK_NOT_ALL_PICKED');

      // Step 1: both wolves pick
      await emitAck(wolf0.client, 'night:action', {
        roomCode,
        token: wolf0.token,
        roleId: 'wolf_pack',
        action: { targetId: villager.id },
      });
      await emitAck(wolf1.client, 'night:action', {
        roomCode,
        token: wolf1.token,
        roleId: 'wolf_pack',
        action: { targetId: villager.id },
      });

      const afterStep1 = createPlayerPrivateView(room, wolf0.id)!;
      expect(afterStep1.skills.wolfPackRequiresFinalConfirm).toBe(true);
      expect(afterStep1.skills.wolfPackAllPicked).toBe(true);
      expect(afterStep1.skills.wolfPackLocked).toBe(false);
      expect(afterStep1.skills.wolfPackFinalConfirmedIds).toEqual([]);

      // Wolf0 final confirms -> still not locked until Wolf1 confirms
      const fc0 = await emitAck(wolf0.client, 'night:wolfFinalConfirm', {
        roomCode,
        token: wolf0.token,
      });
      expect(fc0.ok).toBe(true);
      expect(room.nightPostActionPending).toBe(false);
      expect(createPlayerPrivateView(room, wolf0.id)!.skills.wolfPackFinalConfirmedIds).toEqual([
        wolf0.id,
      ]);

      // Idempotent duplicate final confirm
      const fc0Dup = await emitAck(wolf0.client, 'night:wolfFinalConfirm', {
        roomCode,
        token: wolf0.token,
      });
      expect(fc0Dup.ok).toBe(true);
      expect(room.nightPostActionPending).toBe(false);

      // Re-drafting clears step 2 confirmations
      await emitAck(wolf1.client, 'night:wolfDraft', {
        roomCode,
        token: wolf1.token,
        targetPlayerId: villager.id,
      });
      expect(room.wolfPackFinalConfirmIds?.size).toBe(0);

      // Re-pick wolf1 and confirm both -> locks
      await emitAck(wolf1.client, 'night:action', {
        roomCode,
        token: wolf1.token,
        roleId: 'wolf_pack',
        action: { targetId: villager.id },
      });
      await emitAck(wolf0.client, 'night:wolfFinalConfirm', {
        roomCode,
        token: wolf0.token,
      });
      await emitAck(wolf1.client, 'night:wolfFinalConfirm', {
        roomCode,
        token: wolf1.token,
      });
      expect(room.nightPostActionPending).toBe(true);
    });

    it('stays 1-step when only 1 living wolf remains', async () => {
      const { roomCode, players, room } = await setupStartedRoom([
        'werewolf',
        'villager',
        'villager',
        'villager',
        'villager',
        'villager',
      ]);

      const wolfTurnIdx = room.nightTurnPlan.findIndex((t) => t.turnKey === 'wolf_pack');
      room.currentNightTurnIndex = wolfTurnIdx;

      const wolf = room.gameState!.players.find((p) => p.roleId === 'werewolf')!;
      const wolfActor = players.find((p) => p.id === wolf.id)!;
      const villager = room.gameState!.players.find((p) => p.roleId === 'villager')!;

      expect(createPlayerPrivateView(room, wolf.id)!.skills.wolfPackRequiresFinalConfirm).toBe(
        false
      );

      await emitAck(wolfActor.client, 'night:action', {
        roomCode,
        token: wolfActor.token,
        roleId: 'wolf_pack',
        action: { targetId: villager.id },
      });
      expect(room.nightPostActionPending).toBe(true);
    });
  });

  describe('Immediate Kick Eviction', () => {
    it('emits room:kicked and stops kicked socket from receiving further room:publicSnapshot', async () => {
      const hostClient = createClient();
      const createRes = await emitAck(hostClient, 'room:create', { isPlayer: false });
      const { roomCode, hostToken } = createRes.data;

      const p1 = createClient();
      const j1 = await emitAck(p1, 'room:join', { roomCode, username: 'Alice' });
      const p2 = createClient();
      await emitAck(p2, 'room:join', { roomCode, username: 'Bob' });

      const kickedPayloads: RoomKickedPayload[] = [];
      let snapshotsAfterKick = 0;
      let wasKicked = false;

      p1.on('room:kicked', (payload: RoomKickedPayload) => {
        kickedPayloads.push(payload);
        wasKicked = true;
      });
      p1.on('room:publicSnapshot', () => {
        if (wasKicked) {
          snapshotsAfterKick += 1;
        }
      });

      const kickRes = await emitAck(hostClient, 'host:emergencyEliminate', {
        roomCode,
        token: hostToken,
        targetPlayerId: j1.data.playerId,
      });
      await new Promise((r) => setImmediate(r));
      expect(kickRes.ok).toBe(true);
      expect(kickedPayloads).toHaveLength(1);
      expect(kickedPayloads[0].reason).toBe('HOST_KICKED');

      // Trigger another broadcast; kicked socket must NOT receive it
      const p3 = createClient();
      await emitAck(p3, 'room:join', { roomCode, username: 'Charlie' });
      await new Promise((r) => setImmediate(r));
      expect(snapshotsAfterKick).toBe(0);
    });
  });

  describe('Host Auto-Failover', () => {
    it('transfers host on disconnect grace expiry and preserves old PLAYER_HOST token for reconnect as regular player', async () => {
      const { roomCode, hostToken, hostClient, players, room } = await setupStartedRoom(
        ['werewolf', 'werewolf', 'villager', 'villager', 'villager', 'villager'],
        { isPlayerHost: true }
      );

      const transferredEvents: HostTransferredPayload[] = [];
      players[1].client.on('room:hostTransferred', (payload: HostTransferredPayload) => {
        transferredEvents.push(payload);
      });

      hostClient.disconnect();
      await new Promise((r) => setTimeout(r, 90));

      expect(transferredEvents.length).toBeGreaterThanOrEqual(1);
      expect(transferredEvents[0].previousHostWasPlayer).toBe(true);
      expect(transferredEvents[0].newHostPlayerId).toBe(players[1].id);
      expect(room.host.playerId).toBe(players[1].id);
      expect(room.host.hostToken).toBe(players[1].token);

      // Old PLAYER_HOST reconnects with original hostToken as a regular player
      const reconnectedOldHost = createClient();
      const resumeRes = await emitAck(reconnectedOldHost, 'room:resume', {
        roomCode,
        token: hostToken,
      });
      expect(resumeRes.ok).toBe(true);
      expect(resumeRes.data.isHost).toBe(false);
      expect(resumeRes.data.playerId).toBe(players[0].id);

      // New host can still close room for everyone via host:close_room
      const closeRes = await emitAck(players[1].client, 'host:close_room', {
        roomCode,
        token: players[1].token,
      });
      expect(closeRes.ok).toBe(true);
      expect(roomService.getRoom(roomCode)).toBeUndefined();
    });
  });

  describe('Spellcaster Public Mute Announcement Toggle', () => {
    it('hides muted player from public view & historyLogs when spellcasterAnnounceMutedPublicly=false while keeping skills.isMuted true', () => {
      const playersInput = [
        { id: 'p1', name: 'One', seatIndex: 0 },
        { id: 'p2', name: 'Two', seatIndex: 1 },
        { id: 'p3', name: 'Three', seatIndex: 2 },
        { id: 'p4', name: 'Four', seatIndex: 3 },
        { id: 'p5', name: 'Five', seatIndex: 4 },
        { id: 'p6', name: 'Six', seatIndex: 5 },
      ];
      const roles = ['spellcaster', 'werewolf', 'werewolf', 'villager', 'villager', 'villager'];

      // Secret mode (false)
      const secretState = createInitialGameState(playersInput, roles, {
        spellcasterAnnounceMutedPublicly: false,
      });
      const secretNight = executeNightPhase(secretState, { spellcaster: { targetId: 'p4' } }, 42);
      expect(secretNight.nextState.mutedPlayerId).toBe('p4');
      expect(
        secretNight.nextState.historyLogs.some((l) => l.includes('phù phép câm lặng'))
      ).toBe(false);
      const secretMuteEvent = secretNight.nextState.eventLog.find(
        (e) => e.actionType === 'MUTE_ANNOUNCE'
      );
      expect(secretMuteEvent?.visibility).toBe('SECRET_NIGHT');

      // Check projection secrecy
      const res = roomService.createRoom({
        isPlayer: false,
        settings: { spellcasterAnnounceMutedPublicly: false },
      });
      const room = roomService.getRoom(res.roomCode)!;
      for (const p of playersInput) {
        room.players.set(p.id, {
          id: p.id,
          name: p.name,
          normalizedName: p.name.toLowerCase(),
          playerToken: `tok_${p.id}`,
          socketId: null,
          seatIndex: p.seatIndex,
          isAlive: true,
          isConnected: true,
        });
      }
      room.gameState = secretNight.nextState;
      expect(createPublicRoomView(room).mutedPlayerId).toBeNull();
      expect(createPlayerPrivateView(room, 'p4')!.skills.isMuted).toBe(true);

      // Public mode (true - default)
      const publicState = createInitialGameState(playersInput, roles, {
        spellcasterAnnounceMutedPublicly: true,
      });
      const publicNight = executeNightPhase(publicState, { spellcaster: { targetId: 'p4' } }, 42);
      expect(
        publicNight.nextState.historyLogs.some((l) => l.includes('phù phép câm lặng'))
      ).toBe(true);
      const publicMuteEvent = publicNight.nextState.eventLog.find(
        (e) => e.actionType === 'MUTE_ANNOUNCE'
      );
      expect(publicMuteEvent?.visibility).toBe('PUBLIC');
    });
  });

  describe('Lobby Lock, Rate Limit, Audio Cue & O(1) Disconnect', () => {
    it('locks lobby via host:setLobbyLocked and rejects new joins with ROOM_LOCKED', async () => {
      const hostClient = createClient();
      const createRes = await emitAck(hostClient, 'room:create', { isPlayer: false });
      const { roomCode, hostToken } = createRes.data;

      const lockRes = await emitAck(hostClient, 'host:setLobbyLocked', {
        roomCode,
        token: hostToken,
        locked: true,
      });
      expect(lockRes.ok).toBe(true);
      expect(lockRes.data.isLobbyLocked).toBe(true);
      expect(createPublicRoomView(roomService.getRoom(roomCode)!).isLobbyLocked).toBe(true);

      const guest = createClient();
      const joinRes = await emitAck(guest, 'room:join', { roomCode, username: 'LateGuest' });
      expect(joinRes.ok).toBe(false);
      expect(joinRes.error.code).toBe('ROOM_LOCKED');

      // Unlock and join succeeds
      await emitAck(hostClient, 'host:setLobbyLocked', {
        roomCode,
        token: hostToken,
        locked: false,
      });
      const joinOk = await emitAck(guest, 'room:join', { roomCode, username: 'LateGuest' });
      expect(joinOk.ok).toBe(true);
    });

    it('rate limits room:create after 5 requests per minute per socket/IP', async () => {
      const client = createClient();
      for (let i = 0; i < 5; i++) {
        const res = await emitAck(client, 'room:create', { isPlayer: false });
        expect(res.ok).toBe(true);
      }
      const blocked = await emitAck(client, 'room:create', { isPlayer: false });
      expect(blocked.ok).toBe(false);
      expect(blocked.error.code).toBe('RATE_LIMITED');
    });

    it('emits audio:cue with incrementing seq, valid variationIndex, and future playAtServerMs on night start', async () => {
      const hostClient = createClient();
      const createRes = await emitAck(hostClient, 'room:create', { isPlayer: false });
      const { roomCode, hostToken } = createRes.data;

      const cues: AudioCuePayload[] = [];
      hostClient.on('audio:cue', (cue: AudioCuePayload) => {
        cues.push(cue);
      });

      const players: Array<{ client: MockClientSocket; token: string }> = [];
      for (let i = 1; i <= 6; i++) {
        const c = createClient();
        const j = await emitAck(c, 'room:join', { roomCode, username: `AudioP${i}` });
        players.push({ client: c, token: j.data.playerToken });
      }
      await emitAck(hostClient, 'lobby:start', {
        roomCode,
        token: hostToken,
        customRoleIds: ['werewolf', 'werewolf', 'villager', 'villager', 'villager', 'villager'],
      });
      for (const p of players) {
        await emitAck(p.client, 'reveal:confirm', { roomCode, token: p.token });
      }
      await new Promise((r) => setImmediate(r));

      expect(cues.length).toBeGreaterThanOrEqual(1);
      expect(cues[0].audioKey).toBe('night_start');
      expect(cues[0].seq).toBe(1);
      expect(cues[0].mode).toBe('turn');
      expect(cues[0].variationIndex).toBeGreaterThanOrEqual(0);
      expect(cues[0].playAtServerMs).toBeGreaterThan(Date.now() - 1000);
    });

    it('handles O(1) disconnect via socketToRoom and clears mapping', () => {
      const res = roomService.createRoom({ isPlayer: false });
      const room = roomService.getRoom(res.roomCode)!;
      room.host.socketId = 'sock-o1-host';
      roomService.bindSocketToRoom('sock-o1-host', res.roomCode);

      const first = roomService.handleSocketDisconnect('sock-o1-host');
      expect(first).toEqual({ roomCode: res.roomCode, isHost: true });
      const second = roomService.handleSocketDisconnect('sock-o1-host');
      expect(second).toBeNull();
    });
  });
});
