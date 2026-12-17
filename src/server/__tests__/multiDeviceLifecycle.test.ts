import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createPostGameView, createPublicRoomView } from '../projections';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';
import type { PostGameView } from '../types';

function emitAck<T = any>(
  socket: MockClientSocket,
  event: string,
  payload: unknown
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, resolve);
  });
}

describe('Realtime Backend - Multi-Device Lifecycle (Leave, Abort, End Summary & Close Room)', () => {
  let mockIo: MockSocketIOServer;
  let roomService: RoomService;
  let timerManager: TimerManager;
  let gateway: SocketGateway;
  const clientSockets: MockClientSocket[] = [];

  beforeEach(() => {
    mockIo = createMockIoServer();
    roomService = new RoomService();
    timerManager = new TimerManager({
      minNightDelaySec: 7,
      maxNightDelaySec: 14,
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

  async function setupStartedGame(roles = ['werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager']) {
    const hostClient = createClient();
    const createRes = await emitAck<any>(hostClient, 'room:create', { isPlayer: false });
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

    for (const p of players) {
      const revealRes = await emitAck<any>(p.client, 'reveal:confirm', {
        roomCode,
        token: p.token,
      });
      expect(revealRes.ok).toBe(true);
    }

    const room = roomService.getRoom(roomCode)!;
    return { roomCode, hostToken, hostClient, players, room };
  }

  it('room:leave trong ván đang chạy đánh dấu leftRoom = true mà không xóa ghế; reconnectPlayer khôi phục leftRoom = false', async () => {
    const { roomCode, players, room } = await setupStartedGame();
    const leaver = players[2];

    const leaveRes = await emitAck<any>(leaver.client, 'room:leave', {
      roomCode,
      token: leaver.token,
    });
    expect(leaveRes.ok).toBe(true);
    expect(leaveRes.data.left).toBe(true);

    // Không bị xóa khỏi room.players hay gameState.players
    expect(room.players.size).toBe(6);
    expect(room.gameState?.players.length).toBe(6);
    const rp = room.players.get(leaver.id)!;
    expect(rp.isConnected).toBe(false);
    expect(rp.socketId).toBeNull();
    expect(rp.leftRoom).toBe(true);

    const pubView = createPublicRoomView(room);
    const pubLeaver = pubView.players.find((p) => p.id === leaver.id)!;
    expect(pubLeaver.leftRoom).toBe(true);
    expect(pubLeaver.isConnected).toBe(false);

    // Reconnect lại bằng token cũ -> xóa cờ leftRoom
    const newClient = createClient();
    const resumeRes = await emitAck<any>(newClient, 'room:resume', {
      roomCode,
      token: leaver.token,
    });
    expect(resumeRes.ok).toBe(true);
    expect(rp.leftRoom).toBe(false);
    expect(rp.isConnected).toBe(true);
    expect(createPublicRoomView(room).players.find((p) => p.id === leaver.id)?.leftRoom).toBe(false);
  });

  it('host:abort_to_lobby: dọn sạch ván, loại người đã leftRoom, dồn seatIndex 0..n-1, giữ idempotent & chặn stale timer', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedGame();
    const prevGeneration = room.gameGeneration;

    // Player 1 rời phòng giữa ván (leftRoom = true && !isConnected)
    await emitAck<any>(players[1].client, 'room:leave', {
      roomCode,
      token: players[1].token,
    });
    // Player 3 chỉ mất kết nối (không leave) -> vẫn được giữ lại ở Lobby
    players[3].client.disconnect();
    await new Promise((r) => setTimeout(r, 15));

    // Giả lập có investigation result và timer đang chạy
    room.seerInvestigationResult = { targetId: players[0].id, result: 'WEREWOLF' };
    room.players.get(players[0].id)!.isAlive = false;
    timerManager.startDayDiscussTimer(room, () => {}, () => {}, 180, 60);

    // Non-host bị từ chối NOT_HOST
    const nonHostRes = await emitAck<any>(players[0].client, 'host:abort_to_lobby', {
      roomCode,
      token: players[0].token,
    });
    expect(nonHostRes.ok).toBe(false);
    expect(nonHostRes.error.code).toBe('NOT_HOST');

    // Host abort về lobby
    const abortRes = await emitAck<any>(hostClient, 'host:abort_to_lobby', {
      roomCode,
      token: hostToken,
    });
    expect(abortRes.ok).toBe(true);
    expect(abortRes.data.alreadyInLobby).toBe(false);

    expect(room.gameState).toBeNull();
    expect(room.timers.phase).toBe('LOBBY');
    expect(room.timers.deadlineAt).toBeNull();
    expect(room.timers.timerId).toBeNull();
    expect(room.gameGeneration).toBe(prevGeneration + 1);
    expect(room.seerInvestigationResult).toBeUndefined();
    expect(room.roleRevealAcks.size).toBe(0);
    expect(room.nightIntroUntil).toBeNull();
    expect(room.forcedEndReason).toBeNull();

    // Player 1 đã leftRoom bị loại; còn 5 người với seatIndex 0..4 và isAlive = true
    expect(room.players.has(players[1].id)).toBe(false);
    expect(room.players.has(players[3].id)).toBe(true);
    expect(room.players.size).toBe(5);
    const seats = Array.from(room.players.values())
      .sort((a, b) => a.seatIndex - b.seatIndex)
      .map((p) => p.seatIndex);
    expect(seats).toEqual([0, 1, 2, 3, 4]);
    for (const p of room.players.values()) {
      expect(p.isAlive).toBe(true);
      expect(p.leftRoom).toBe(false);
    }

    // Gọi lại lần 2 -> idempotent alreadyInLobby: true
    const abortAgain = await emitAck<any>(hostClient, 'host:abort_to_lobby', {
      roomCode,
      token: hostToken,
    });
    expect(abortAgain.ok).toBe(true);
    expect(abortAgain.data.alreadyInLobby).toBe(true);
  });

  it('host:end_to_summary: kết thúc ván sớm sang GAME_OVER, ghi nhận WIN DRAW, phát game:postGame & giữ idempotent', async () => {
    const hostClient = createClient();
    const createRes = await emitAck<any>(hostClient, 'room:create', { isPlayer: false });
    const { roomCode, hostToken } = createRes.data;

    // Khi đang ở LOBBY -> từ chối GAME_NOT_STARTED
    const endInLobby = await emitAck<any>(hostClient, 'host:end_to_summary', {
      roomCode,
      token: hostToken,
    });
    expect(endInLobby.ok).toBe(false);
    expect(endInLobby.error.code).toBe('GAME_NOT_STARTED');

    const players: Array<{ client: MockClientSocket; id: string; token: string }> = [];
    for (let i = 1; i <= 6; i++) {
      const c = createClient();
      const j = await emitAck<any>(c, 'room:join', { roomCode, username: `P${i}` });
      players.push({ client: c, id: j.data.playerId, token: j.data.playerToken });
    }

    await emitAck<any>(hostClient, 'lobby:start', {
      roomCode,
      token: hostToken,
      customRoleIds: ['werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager'],
    });
    const room = roomService.getRoom(roomCode)!;

    // Non-host bị từ chối NOT_HOST
    const nonHostEnd = await emitAck<any>(players[0].client, 'host:end_to_summary', {
      roomCode,
      token: players[0].token,
    });
    expect(nonHostEnd.ok).toBe(false);
    expect(nonHostEnd.error.code).toBe('NOT_HOST');

    let emittedPostGame: PostGameView | null = null;
    const origTo = mockIo.to.bind(mockIo);
    mockIo.to = ((target: string) => {
      const res = origTo(target);
      return {
        emit: (event: string, ...args: unknown[]) => {
          if (target === roomCode && event === 'game:postGame') {
            emittedPostGame = args[0] as PostGameView;
          }
          res.emit(event, ...args);
        },
      };
    }) as typeof mockIo.to;

    const endRes = await emitAck<any>(hostClient, 'host:end_to_summary', {
      roomCode,
      token: hostToken,
    });
    mockIo.to = origTo;

    expect(endRes.ok).toBe(true);
    expect(endRes.data.alreadyEnded).toBe(false);
    expect(room.gameState?.phase).toBe('GAME_OVER');
    expect(room.timers.phase).toBe('GAME_OVER');
    expect(room.forcedEndReason).toBe('HOST_ENDED');

    const winEvents = room.gameState!.eventLog.filter((e) => e.actionType === 'WIN');
    expect(winEvents.length).toBe(1);
    expect(winEvents[0].metadata?.win?.winner).toBe('DRAW');

    const postGame = createPostGameView(room);
    expect(postGame).not.toBeNull();
    expect(postGame!.winOutcome).toEqual({
      winner: 'DRAW',
      reason: 'Quản trò đã kết thúc ván chơi sớm.',
      winningPlayerIds: [],
    });
    expect(emittedPostGame).not.toBeNull();
    expect(emittedPostGame!.winOutcome?.winner).toBe('DRAW');

    // Idempotent khi gọi lại lần 2
    const endAgain = await emitAck<any>(hostClient, 'host:end_to_summary', {
      roomCode,
      token: hostToken,
    });
    expect(endAgain.ok).toBe(true);
    expect(endAgain.data.alreadyEnded).toBe(true);
    expect(room.gameState!.eventLog.filter((e) => e.actionType === 'WIN').length).toBe(1);

    // Sau đó có thể rematch bình thường
    const rematchRes = await emitAck<any>(hostClient, 'host:rematch', {
      roomCode,
      token: hostToken,
    });
    expect(rematchRes.ok).toBe(true);
    expect(room.gameState).toBeNull();
    expect(room.forcedEndReason).toBeNull();
  });

  it('host:close_room và Host room:leave ở GAME_OVER phát room:closed, dọn timers và xóa phòng hoàn toàn', async () => {
    const { roomCode, hostToken, hostClient, players, room } = await setupStartedGame();

    // Non-host không được đóng phòng
    const nonHostClose = await emitAck<any>(players[0].client, 'host:close_room', {
      roomCode,
      token: players[0].token,
    });
    expect(nonHostClose.ok).toBe(false);
    expect(nonHostClose.error.code).toBe('NOT_HOST');

    // Host đóng phòng trực tiếp khi đang có timer
    timerManager.startDayDiscussTimer(room, () => {}, () => {}, 180, 60);

    const closedPayloads: Array<{ reason: string; message: string }> = [];
    const origTo = mockIo.to.bind(mockIo);
    mockIo.to = ((target: string) => {
      const res = origTo(target);
      return {
        emit: (event: string, ...args: unknown[]) => {
          if (target === roomCode && event === 'room:closed') {
            closedPayloads.push(args[0] as { reason: string; message: string });
          }
          res.emit(event, ...args);
        },
      };
    }) as typeof mockIo.to;

    const closeRes = await emitAck<any>(hostClient, 'host:close_room', {
      roomCode,
      token: hostToken,
    });
    mockIo.to = origTo;

    expect(closeRes.ok).toBe(true);
    expect(closeRes.data.closed).toBe(true);
    expect(closedPayloads).toEqual([
      { reason: 'HOST_CLOSED', message: 'Quản trò đã đóng phòng.' },
    ]);
    expect(roomService.getRoom(roomCode)).toBeUndefined();

    // Kiểm tra nhánh Host gọi room:leave ở pha GAME_OVER -> đóng phòng với HOST_LEFT
    const secondGame = await setupStartedGame();
    await emitAck<any>(secondGame.hostClient, 'host:end_to_summary', {
      roomCode: secondGame.roomCode,
      token: secondGame.hostToken,
    });

    const gameOverClosedPayloads: Array<{ reason: string; message: string }> = [];
    mockIo.to = ((target: string) => {
      const res = origTo(target);
      return {
        emit: (event: string, ...args: unknown[]) => {
          if (target === secondGame.roomCode && event === 'room:closed') {
            gameOverClosedPayloads.push(args[0] as { reason: string; message: string });
          }
          res.emit(event, ...args);
        },
      };
    }) as typeof mockIo.to;

    const hostLeaveGameOver = await emitAck<any>(secondGame.hostClient, 'room:leave', {
      roomCode: secondGame.roomCode,
      token: secondGame.hostToken,
    });
    mockIo.to = origTo;

    expect(hostLeaveGameOver.ok).toBe(true);
    expect(hostLeaveGameOver.data).toEqual({ left: true, closed: true });
    expect(gameOverClosedPayloads[0]?.reason).toBe('HOST_LEFT');
    expect(roomService.getRoom(secondGame.roomCode)).toBeUndefined();
  });
});
