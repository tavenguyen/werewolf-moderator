import { afterEach, describe, expect, it } from 'bun:test';
import { createInitialGameState } from '../../engine/gameEngine';
import { createPublicRoomView } from '../projections';
import { RoomService } from '../roomService';
import { SocketGateway } from '../socketGateway';
import { DEFAULT_DUSK_VERDICT_MS, TimerManager } from '../timerManager';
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

describe('Realtime Backend - Multi-Device Resilience, Grace Timers & Secrecy', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  const clientSockets: MockClientSocket[] = [];
  let fakeNow = 9_000_000;

  const setupGateway = (options: {
    minNightDelaySec?: number;
    maxNightDelaySec?: number;
    nightIntroDurationMs?: number;
  } = {}) => {
    fakeNow = 9_000_000;
    mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager({
      minNightDelaySec: options.minNightDelaySec ?? 7,
      maxNightDelaySec: options.maxNightDelaySec ?? 14,
      nightIntroDurationMs: options.nightIntroDurationMs ?? 0,
      nowFn: () => fakeNow,
    });
    const gateway = new SocketGateway(mockIo as any, roomService, timerManager);
    gateway.registerEvents();
    return gateway;
  };

  afterEach(() => {
    for (const s of clientSockets) {
      s.disconnect();
    }
    clientSockets.length = 0;
    roomService?.destroy();
    mockIo?.close();
  });

  async function createStarted6PlayerRoom(options: {
    minNightDelaySec?: number;
    maxNightDelaySec?: number;
    nightIntroDurationMs?: number;
    customRoles?: string[];
  } = {}) {
    setupGateway(options);
    const hostSocket = mockIo.createClientSocket();
    clientSockets.push(hostSocket);

    const createRes = await emitAck<any>(hostSocket, 'room:create', { isPlayer: false });
    expect(createRes.ok).toBe(true);
    const { roomCode, hostToken } = createRes.data;

    const players: Array<{ id: string; token: string; socket: MockClientSocket }> = [];
    for (let i = 0; i < 6; i++) {
      const s = mockIo.createClientSocket();
      clientSockets.push(s);
      const joinRes = await emitAck<any>(s, 'room:join', {
        roomCode,
        username: `Player ${i + 1}`,
      });
      expect(joinRes.ok).toBe(true);
      players.push({ id: joinRes.data.playerId, token: joinRes.data.playerToken, socket: s });
    }

    const roles = options.customRoles ?? ['seer', 'bodyguard', 'werewolf', 'werewolf', 'villager', 'villager'];
    const startRes = await emitAck<any>(hostSocket, 'lobby:start', {
      roomCode,
      token: hostToken,
      customRoleIds: roles,
    });
    expect(startRes.ok).toBe(true);

    return { roomCode, hostToken, hostSocket, players };
  }

  it('excludes leftRoom players from FIRST_NIGHT_SETUP completion and day early tally', async () => {
    const { roomCode, hostToken, hostSocket, players } = await createStarted6PlayerRoom({
      minNightDelaySec: 0,
      maxNightDelaySec: 0,
      nightIntroDurationMs: 0,
    });
    const room = roomService.getRoom(roomCode)!;

    // 5 players confirm role reveal, 1 leaves the room
    for (let i = 0; i < 5; i++) {
      const res = await emitAck<any>(players[i].socket, 'reveal:confirm', {
        roomCode,
        token: players[i].token,
      });
      expect(res.ok).toBe(true);
    }
    expect(room.gameState?.phase).toBe('FIRST_NIGHT_SETUP');

    const leaveRes = await emitAck<any>(players[5].socket, 'room:leave', {
      roomCode,
      token: players[5].token,
    });
    expect(leaveRes.ok).toBe(true);
    expect(room.gameState?.phase).toBe('NIGHT');

    // Move to DAY_DISCUSS and verify leftRoom player doesn't block early tally
    timerManager.clearRoomTimer(room);
    room.gameState!.phase = 'DAY_DISCUSS';
    room.gameState!.dayState = {
      discussionSecondsRemaining: 180,
      voteLockRemainingSeconds: 0,
      voteLocked: false,
      extensionsUsed: 0,
      isPaused: false,
      mayorBallots: {},
      ballots: {},
      runoffBallots: {},
      runoffCandidates: [],
    };

    for (let i = 0; i < 4; i++) {
      const voteRes = await emitAck<any>(players[i].socket, 'day:vote', {
        roomCode,
        token: players[i].token,
        targetPlayerId: players[0].id,
      });
      expect(voteRes.error).toBeUndefined();
      expect(voteRes.ok).toBe(true);
    }

    const pubMid = createPublicRoomView(room);
    expect(pubMid.voteProgress).toEqual({ submitted: 4, total: 5 });

    // 5th active voter auto-finalizes without needing host:finalizePublicVote
    const lastVoteRes = await emitAck<any>(players[4].socket, 'day:vote', {
      roomCode,
      token: players[4].token,
      targetPlayerId: players[0].id,
    });
    expect(lastVoteRes.ok).toBe(true);
    expect(room.lastVoteTally?.tallies[players[0].id]).toBe(5);
    expect(room.pendingDayVerdict?.isPendingNextNight || room.gameState?.phase === 'GAME_OVER').toBe(true);
  });

  it('starts 30s reconnect grace timer when night actor disconnects, and host:skipNightTurn advances stuck turn', async () => {
    const { roomCode, hostToken, hostSocket, players } = await createStarted6PlayerRoom({
      minNightDelaySec: 0,
      maxNightDelaySec: 0,
      nightIntroDurationMs: 0,
      customRoles: ['bodyguard', 'seer', 'werewolf', 'werewolf', 'villager', 'villager'],
    });
    const room = roomService.getRoom(roomCode)!;

    for (const p of players) {
      await emitAck(p.socket, 'reveal:confirm', { roomCode, token: p.token });
    }
    expect(room.gameState?.phase).toBe('NIGHT');

    const firstTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    const actorId = firstTurn.activePlayerIds[0];
    const actor = players.find((p) => p.id === actorId)!;

    // Actor disconnects -> grace timer starts
    actor.socket.disconnect();
    expect(timerManager.hasNightDisconnectGraceTimer(roomCode)).toBe(true);

    // Reconnect clears grace timer
    const rejoinSocket = mockIo.createClientSocket();
    clientSockets.push(rejoinSocket);
    const resumeRes = await emitAck<any>(rejoinSocket, 'room:resume', {
      roomCode,
      token: actor.token,
    });
    expect(resumeRes.ok).toBe(true);
    expect(timerManager.hasNightDisconnectGraceTimer(roomCode)).toBe(false);

    // Host can skip stuck night turn
    const turnBefore = room.currentNightTurnIndex;
    const skipRes = await emitAck<any>(hostSocket, 'host:skipNightTurn', {
      roomCode,
      token: hostToken,
    });
    expect(skipRes.ok).toBe(true);
    expect(skipRes.data.skipped).toBe(true);

    await new Promise((r) => setTimeout(r, 3200));
    expect(room.currentNightTurnIndex).toBeGreaterThan(turnBefore);
  });

  it('enforces minimum real-turn floor (>= 7s total / >= 4s post-action) when minNightDelaySec >= 7', async () => {
    const { roomCode, hostToken, hostSocket, players } = await createStarted6PlayerRoom({
      minNightDelaySec: 7,
      maxNightDelaySec: 14,
      nightIntroDurationMs: 0,
      customRoles: ['bodyguard', 'seer', 'werewolf', 'werewolf', 'villager', 'villager'],
    });
    const room = roomService.getRoom(roomCode)!;
    for (const p of players) {
      await emitAck(p.socket, 'reveal:confirm', { roomCode, token: p.token });
    }

    const firstTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    const actor = players.find((p) => p.id === firstTurn.activePlayerIds[0])!;

    // Actor acts immediately (0ms elapsed)
    const actionRes = await emitAck<any>(actor.socket, 'night:action', {
      roomCode,
      token: actor.token,
      roleId: firstTurn.turnKey,
      action: { targetId: players[4].id },
    });
    expect(actionRes.ok).toBe(true);
    expect(room.timers.deadlineAt).not.toBeNull();
    // Should be at least 7s from fakeNow (9_000_000 + 7000)
    expect(room.timers.deadlineAt!).toBeGreaterThanOrEqual(fakeNow + 7000);
  });

  it('starts 15s server timers for lunar retribution and nightmare steps', async () => {
    const gateway = setupGateway({ minNightDelaySec: 0, maxNightDelaySec: 0, nightIntroDurationMs: 0 });
    const hostSocket = mockIo.createClientSocket();
    clientSockets.push(hostSocket);
    const createRes = await emitAck<any>(hostSocket, 'room:create', { isPlayer: false });
    const { roomCode, hostToken } = createRes.data;

    const players: Array<{ id: string; token: string; socket: MockClientSocket }> = [];
    for (let i = 0; i < 6; i++) {
      const s = mockIo.createClientSocket();
      clientSockets.push(s);
      const joinRes = await emitAck<any>(s, 'room:join', { roomCode, username: `P${i + 1}` });
      players.push({ id: joinRes.data.playerId, token: joinRes.data.playerToken, socket: s });
    }

    const room = roomService.getRoom(roomCode)!;
    room.gameState = createInitialGameState(
      players.map((p, idx) => ({ id: p.id, name: `P${idx + 1}`, seatIndex: idx })),
      ['seer', 'bodyguard', 'werewolf', 'werewolf', 'villager', 'villager'],
      room.settings
    );
    room.gameState.phase = 'DAY_VOTE';
    room.gameState.lunarState = {
      enabled: true,
      lastEchoPermanentActive: false,
      neighborsFuryPlayerIds: [],
      flashTrialActiveToday: false,
      openBallotActiveToday: false,
      todayPenaltyVotes: {},
      usedEventIds: ['retribution'],
      currentDayEvent: null,
      seanceState: null,
      lastEchoState: null,
      dayVoteVariant: 'RETRIBUTION',
      retributionState: {
        stage: 'PICK_TARGET',
        accuserId: players[0].id,
        accusedId: null,
        guarantorIds: [],
        requiredGuarantees: 2,
      },
      nightmareState: null,
    };

    const pickRes = await emitAck<any>(players[0].socket, 'lunar:retributionPickTarget', {
      roomCode,
      token: players[0].token,
      targetPlayerId: players[1].id,
    });
    expect(pickRes.ok).toBe(true);
    expect(room.gameState.lunarState?.retributionState?.stage).toBe('GUARANTEE');
    expect(room.timers.deadlineAt).toBe(fakeNow + 15_000);

    // Also test nightmare point timer
    room.gameState.lunarState.retributionState = null;
    room.gameState.lunarState.dayVoteVariant = 'NIGHTMARE';
    room.gameState.lunarState.nightmareState = {
      activeVoterId: players[0].id,
      queuePlayerIds: [players[0].id, players[1].id],
      votes: {},
    };
    const nmRes = await emitAck<any>(players[0].socket, 'lunar:nightmarePoint', {
      roomCode,
      token: players[0].token,
      targetPlayerId: players[2].id,
    });
    expect(nmRes.error).toBeUndefined();
    expect(nmRes.ok).toBe(true);
    expect(room.timers.deadlineAt).toBe(fakeNow + 15_000);
    expect(gateway).toBeDefined();
  });

  it('broadcasts wolf pack drafts only to living wolves and allows changing draft before lock-in', async () => {
    const { roomCode, hostToken, hostSocket, players } = await createStarted6PlayerRoom({
      minNightDelaySec: 0,
      maxNightDelaySec: 0,
      nightIntroDurationMs: 0,
      customRoles: ['werewolf', 'werewolf', 'seer', 'villager', 'villager', 'villager'],
    });
    const room = roomService.getRoom(roomCode)!;
    for (const p of players) {
      await emitAck(p.socket, 'reveal:confirm', { roomCode, token: p.token });
    }

    // Advance past seer/wolf_pack depending on turn order until wolf_pack turn
    while (room.nightTurnPlan[room.currentNightTurnIndex]?.turnKey !== 'wolf_pack') {
      const t = room.nightTurnPlan[room.currentNightTurnIndex];
      const actor = players.find((p) => p.id === t.activePlayerIds[0])!;
      await emitAck(actor.socket, 'night:action', {
        roomCode,
        token: actor.token,
        roleId: t.turnKey,
        action: { targetId: players[3].id },
      });
      await new Promise((r) => setTimeout(r, 2200));
    }

    const wolves = room.gameState!.players.filter((p) => p.roleId === 'werewolf');
    const wolf0 = players.find((p) => p.id === wolves[0].id)!;
    const wolf1 = players.find((p) => p.id === wolves[1].id)!;
    const villager = room.gameState!.players.find((p) => p.roleId === 'villager')!;
    const seer = room.gameState!.players.find((p) => p.roleId === 'seer')!;

    const draftRes = await emitAck<any>(wolf0.socket, 'night:wolfDraft', {
      roomCode,
      token: wolf0.token,
      targetPlayerId: villager.id,
    });
    expect(draftRes.ok).toBe(true);

    const { createPlayerPrivateView } = await import('../projections');
    const wolf1View = createPlayerPrivateView(room, wolf1.id)!;
    const villagerView = createPlayerPrivateView(room, villager.id)!;
    expect(wolf1View.skills.wolfPackDrafts?.[wolf0.id]).toBe(villager.id);
    expect(villagerView.skills.wolfPackDrafts).toBeUndefined();
    expect(JSON.stringify(createPublicRoomView(room))).not.toContain('wolfPackDrafts');

    // Wolf0 confirms, sees wolfPackLocked = false, then undoes via night:wolfDraft before Wolf1 confirms
    await emitAck(wolf0.socket, 'night:action', {
      roomCode,
      token: wolf0.token,
      roleId: 'wolf_pack',
      action: { targetId: villager.id },
    });
    expect(room.nightActionAcks.has(wolf0.id)).toBe(true);
    const wolf0WaitingView = createPlayerPrivateView(room, wolf0.id)!;
    expect(wolf0WaitingView.canActCurrentTurn).toBe(false);
    expect(wolf0WaitingView.skills.wolfPackLocked).toBe(false);

    const redraftRes = await emitAck<any>(wolf0.socket, 'night:wolfDraft', {
      roomCode,
      token: wolf0.token,
      targetPlayerId: seer.id,
    });
    expect(redraftRes.ok).toBe(true);
    expect(room.nightActionAcks.has(wolf0.id)).toBe(false);
    const wolf0ReopenedView = createPlayerPrivateView(room, wolf0.id)!;
    expect(wolf0ReopenedView.canActCurrentTurn).toBe(true);
    expect(createPlayerPrivateView(room, wolf1.id)!.skills.wolfPackDrafts?.[wolf0.id]).toBe(seer.id);

    // Both wolves pick (step 1) -> requires final confirm (step 2), wolfPackLocked stays false
    await emitAck(wolf0.socket, 'night:action', {
      roomCode,
      token: wolf0.token,
      roleId: 'wolf_pack',
      action: { targetId: seer.id },
    });
    await emitAck(wolf1.socket, 'night:action', {
      roomCode,
      token: wolf1.token,
      roleId: 'wolf_pack',
      action: { targetId: villager.id },
    });
    const step1DoneView = createPlayerPrivateView(room, wolf0.id)!;
    expect(step1DoneView.skills.wolfPackRequiresFinalConfirm).toBe(true);
    expect(step1DoneView.skills.wolfPackAllPicked).toBe(true);
    expect(step1DoneView.skills.wolfPackLocked).toBe(false);

    // Step 2: Both wolves final confirm -> wolfPackLocked becomes true and further drafts reject ALREADY_ACTED
    await emitAck(wolf0.socket, 'night:wolfFinalConfirm', {
      roomCode,
      token: wolf0.token,
    });
    expect(createPlayerPrivateView(room, wolf0.id)!.skills.wolfPackLocked).toBe(false);
    await emitAck(wolf1.socket, 'night:wolfFinalConfirm', {
      roomCode,
      token: wolf1.token,
    });
    expect(createPlayerPrivateView(room, wolf0.id)!.skills.wolfPackLocked).toBe(true);
    const lockedDraftRes = await emitAck<any>(wolf0.socket, 'night:wolfDraft', {
      roomCode,
      token: wolf0.token,
      targetPlayerId: villager.id,
    });
    expect(lockedDraftRes.ok).toBe(false);
    expect(lockedDraftRes.error.code).toBe('ALREADY_ACTED');
  });

  it('holds Dusk Verdict buffer for 5s after day tally and lets Host proceed early', async () => {
    const { roomCode, hostToken, hostSocket, players } = await createStarted6PlayerRoom({
      minNightDelaySec: 0,
      maxNightDelaySec: 0,
      nightIntroDurationMs: 0,
    });
    const room = roomService.getRoom(roomCode)!;
    room.gameState!.phase = 'DAY_DISCUSS';
    room.gameState!.roundNumber = 1;
    room.gameState!.dayState = {
      discussionSecondsRemaining: 180,
      voteLockRemainingSeconds: 0,
      voteLocked: false,
      extensionsUsed: 0,
      isPaused: false,
      mayorBallots: {},
      ballots: {},
      runoffBallots: {},
      runoffCandidates: [],
    };

    // Last player voting auto-finalizes into Dusk Verdict
    for (const p of players) {
      const voteRes = await emitAck<any>(p.socket, 'day:vote', {
        roomCode,
        token: p.token,
        targetPlayerId: null,
      });
      expect(voteRes.ok).toBe(true);
    }

    expect(room.gameState?.phase).toBe('DAY_DISCUSS');
    expect(room.gameState?.roundNumber).toBe(1);
    expect(room.pendingDayVerdict?.isPendingNextNight).toBe(true);
    expect(room.timers.deadlineAt).toBe(fakeNow + DEFAULT_DUSK_VERDICT_MS);

    // Extend time, unlock vote, and voting are blocked during Dusk Verdict
    const extendDuringVerdict = await emitAck<any>(hostSocket, 'host:extendTime', {
      roomCode,
      token: hostToken,
    });
    expect(extendDuringVerdict.ok).toBe(false);
    expect(extendDuringVerdict.error.code).toBe('INVALID_PHASE');
    const unlockDuringVerdict = await emitAck<any>(hostSocket, 'host:unlockVote', {
      roomCode,
      token: hostToken,
    });
    expect(unlockDuringVerdict.ok).toBe(false);
    expect(unlockDuringVerdict.error.code).toBe('INVALID_PHASE');

    // Voting is blocked during Dusk Verdict
    const lateVote = await emitAck<any>(players[0].socket, 'day:vote', {
      roomCode,
      token: players[0].token,
      targetPlayerId: players[1].id,
    });
    expect(lateVote.ok).toBe(false);

    // Host advances early
    const proceedRes = await emitAck<any>(hostSocket, 'host:proceedToNextNight', {
      roomCode,
      token: hostToken,
    });
    expect(proceedRes.ok).toBe(true);
    expect(room.gameState?.phase).toBe('NIGHT');
    expect(room.gameState?.roundNumber).toBe(2);
    expect(room.pendingDayVerdict).toBeNull();
  });

  it('populates PublicRoomView.isHostPlayer and hostPlayerId before and after host leave/failover', async () => {
    setupGateway();
    const hostSocket = mockIo.createClientSocket();
    clientSockets.push(hostSocket);

    const createRes = await emitAck<any>(hostSocket, 'room:create', {
      isPlayer: true,
      username: 'HostP1',
    });
    expect(createRes.ok).toBe(true);
    const { roomCode, hostToken, playerId: hostPlayerId } = createRes.data;

    const p2Socket = mockIo.createClientSocket();
    clientSockets.push(p2Socket);
    const joinRes = await emitAck<any>(p2Socket, 'room:join', {
      roomCode,
      username: 'Player2',
    });
    expect(joinRes.ok).toBe(true);
    const p2Id = joinRes.data.playerId;

    const room = roomService.getRoom(roomCode)!;
    const beforeView = createPublicRoomView(room);
    expect(beforeView.isHostPlayer).toBe(true);
    expect(beforeView.hostPlayerId).toBe(hostPlayerId);

    // Host rời phòng -> chuyển quyền sang Player2 và xóa timer failover
    const leaveRes = await emitAck<any>(hostSocket, 'room:leave', {
      roomCode,
      token: hostToken,
    });
    expect(leaveRes.ok).toBe(true);
    expect(leaveRes.data.transferred).toBe(true);

    const afterView = createPublicRoomView(room);
    expect(afterView.isHostPlayer).toBe(true);
    expect(afterView.hostPlayerId).toBe(p2Id);
    expect(room.hostTransferPending).toBe(false);
  });

  it('clears hostTransferPending on host reconnect so next player resume does not steal host', async () => {
    const { roomCode, hostToken, players } = await createStarted6PlayerRoom();
    const room = roomService.getRoom(roomCode)!;

    // Giả lập trạng thái đang chờ chuyển quyền host
    room.hostTransferPending = true;
    const newHostSocket = mockIo.createClientSocket();
    clientSockets.push(newHostSocket);

    const hostResume = await emitAck<any>(newHostSocket, 'room:resume', {
      roomCode,
      token: hostToken,
    });
    expect(hostResume.ok).toBe(true);
    expect(room.hostTransferPending).toBe(false);

    // Tiếp đó một người chơi resume -> không được cướp quyền host
    const pResumeSocket = mockIo.createClientSocket();
    clientSockets.push(pResumeSocket);
    const playerResume = await emitAck<any>(pResumeSocket, 'room:resume', {
      roomCode,
      token: players[0].token,
    });
    expect(playerResume.ok).toBe(true);
    expect(playerResume.data.isHost).toBe(false);
    expect(room.host.hostToken).toBe(hostToken);
  });

  it('allows 16 players from the same IP to resume without hitting RATE_LIMITED', async () => {
    setupGateway();
    const hostSocket = mockIo.createClientSocket();
    clientSockets.push(hostSocket);
    const createRes = await emitAck<any>(hostSocket, 'room:create', { isPlayer: false });
    expect(createRes.ok).toBe(true);
    const { roomCode } = createRes.data;

    const tokens: string[] = [];
    for (let i = 1; i <= 16; i++) {
      const s = mockIo.createClientSocket();
      clientSockets.push(s);
      const j = await emitAck<any>(s, 'room:join', {
        roomCode,
        username: `WifiP${i}`,
      });
      expect(j.ok).toBe(true);
      tokens.push(j.data.playerToken);
    }

    // Toàn bộ 16 người cùng IP gọi room:resume liên tiếp
    for (let i = 0; i < tokens.length; i++) {
      const s = mockIo.createClientSocket();
      clientSockets.push(s);
      const res = await emitAck<any>(s, 'room:resume', {
        roomCode,
        token: tokens[i],
      });
      expect(res.ok).toBe(true);
    }
  });
});
