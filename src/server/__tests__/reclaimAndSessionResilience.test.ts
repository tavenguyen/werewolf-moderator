import { afterEach, describe, expect, it } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createPublicRoomView } from '../projections';
import { createMockIoServer, type MockClientSocket } from './mockSocket';
import type { Server } from 'socket.io';
import type { ServerResponse } from '../types';

function emitAck<T = unknown>(
  client: MockClientSocket,
  event: string,
  payload: unknown
): Promise<ServerResponse<T>> {
  return new Promise((resolve) => {
    client.emit(event, payload, (res: ServerResponse<T>) => {
      resolve(res);
    });
  });
}

describe('Server - Session Resilience, Validation, Reclaim Ticket & AFK (J1, J8, J9)', () => {
  const services: RoomService[] = [];

  afterEach(() => {
    while (services.length > 0) {
      services.pop()?.destroy();
    }
  });

  function setupGateway() {
    const io = createMockIoServer();
    const roomService = new RoomService();
    services.push(roomService);
    const timerManager = new TimerManager({ minNightDelaySec: 1, maxNightDelaySec: 1 });
    const gateway = new SocketGateway(io as unknown as Server, roomService, timerManager);
    gateway.registerEvents();
    const connectClient = (_id?: string) => io.createClientSocket();
    return { io, connectClient, roomService, gateway };
  }

  it('room:create validate payload và hỗ trợ clientRequestId idempotent (J8)', async () => {
    const { connectClient } = setupGateway();
    const hostClient = connectClient('host-1');

    const invalidRes = await emitAck(hostClient, 'room:create', { isPlayer: 'yes' });
    expect(invalidRes.ok).toBe(false);
    if (!invalidRes.ok) {
      expect(invalidRes.error.code).toBe('INVALID_PAYLOAD');
    }

    const reqId = 'req-create-1';
    const res1 = await emitAck<{ roomCode: string; hostToken: string }>(hostClient, 'room:create', {
      isPlayer: false,
      clientRequestId: reqId,
    });
    const res2 = await emitAck<{ roomCode: string; hostToken: string }>(hostClient, 'room:create', {
      isPlayer: false,
      clientRequestId: reqId,
    });
    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    if (res1.ok && res2.ok) {
      expect(res1.data.roomCode).toBe(res2.data.roomCode);
      expect(res1.data.hostToken).toBe(res2.data.hostToken);
    }
  });

  it('room:join trim roomCode, chuẩn hóa NFC kiểm tra trùng tên, clientRequestId idempotent và rời phòng cũ (J1, J8)', async () => {
    const { io, connectClient } = setupGateway();
    const host1 = connectClient('host-1');
    const host2 = connectClient('host-2');
    const player = connectClient('player-1');

    const room1Res = await emitAck<{ roomCode: string; hostToken: string }>(host1, 'room:create', {
      isPlayer: false,
    });
    const room2Res = await emitAck<{ roomCode: string; hostToken: string }>(host2, 'room:create', {
      isPlayer: false,
    });
    expect(room1Res.ok && room2Res.ok).toBe(true);
    if (!room1Res.ok || !room2Res.ok) return;

    const code1 = room1Res.data.roomCode;
    const code2 = room2Res.data.roomCode;

    // Join room 1 với khoảng trắng và tên NFD
    const join1 = await emitAck<{ playerId: string; playerToken: string; seatIndex: number }>(
      player,
      'room:join',
      {
        roomCode: `  ${code1}  `,
        username: 'Hoa\u0300ng\u200B',
        clientRequestId: 'join-req-1',
      }
    );
    expect(join1.ok).toBe(true);

    // Retry cùng clientRequestId -> trả về cùng playerId & token
    const join1Retry = await emitAck<{ playerId: string; playerToken: string; seatIndex: number }>(
      player,
      'room:join',
      {
        roomCode: code1,
        username: 'Hoàng',
        clientRequestId: 'join-req-1',
      }
    );
    expect(join1Retry.ok).toBe(true);
    if (join1.ok && join1Retry.ok) {
      expect(join1Retry.data.playerId).toBe(join1.data.playerId);
      expect(join1Retry.data.playerToken).toBe(join1.data.playerToken);
    }

    // Người chơi khác dùng tên NFC giống 'Hoàng' -> bị từ chối NAME_TAKEN
    const player2 = connectClient('player-2');
    const dupRes = await emitAck(player2, 'room:join', {
      roomCode: code1,
      username: 'Hoàng',
    });
    expect(dupRes.ok).toBe(false);
    if (!dupRes.ok) {
      expect(dupRes.error.code).toBe('NAME_TAKEN');
    }

    // player-1 join room 2 -> phải rời room 1 khỏi Socket.IO rooms (J1)
    const join2 = await emitAck(player, 'room:join', {
      roomCode: code2,
      username: 'Hoàng',
    });
    expect(join2.ok).toBe(true);
    const playerServerSocket = io.sockets.get(player.id);
    expect(playerServerSocket?.rooms.has(code1)).toBe(false);
    expect(playerServerSocket?.rooms.has(code2)).toBe(true);
  });

  it('disconnectedAt cập nhật khi disconnect/reconnect và Reclaim Ticket hoạt động đúng vòng đời (J9)', async () => {
    const { connectClient, roomService } = setupGateway();
    const host = connectClient('host-1');
    const player1 = connectClient('p1-old');

    const createRes = await emitAck<{ roomCode: string; hostToken: string }>(host, 'room:create', {
      isPlayer: false,
    });
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) return;
    const { roomCode, hostToken } = createRes.data;

    const joinRes = await emitAck<{ playerId: string; playerToken: string; seatIndex: number }>(
      player1,
      'room:join',
      { roomCode, username: 'An' }
    );
    expect(joinRes.ok).toBe(true);
    if (!joinRes.ok) return;
    const { playerId, playerToken: oldToken } = joinRes.data;

    // Host không thể cấp ticket khi player vẫn online
    const onlineTicketRes = await emitAck(host, 'host:issueReclaimTicket', {
      roomCode,
      token: hostToken,
      targetPlayerId: playerId,
    });
    expect(onlineTicketRes.ok).toBe(false);

    // Ngắt kết nối player1 -> disconnectedAt được ghi nhận và xuất ra PublicPlayerView
    player1.disconnect();
    await new Promise((r) => setTimeout(r, 20));

    const room = roomService.getRoom(roomCode)!;
    const pRecord = room.players.get(playerId)!;
    expect(pRecord.isConnected).toBe(false);
    expect(typeof pRecord.disconnectedAt).toBe('number');
    const pubView = createPublicRoomView(room);
    expect(pubView.players[0].disconnectedAt).toBe(pRecord.disconnectedAt);

    // Non-host không thể cấp ticket
    const intruder = connectClient('intruder');
    const nonHostRes = await emitAck(intruder, 'host:issueReclaimTicket', {
      roomCode,
      token: oldToken,
      targetPlayerId: playerId,
    });
    expect(nonHostRes.ok).toBe(false);
    if (!nonHostRes.ok) {
      expect(nonHostRes.error.code).toBe('NOT_HOST');
    }

    // Host cấp ticket cho An
    const ticketRes = await emitAck<{ ticket: string; expiresAt: number }>(
      host,
      'host:issueReclaimTicket',
      { roomCode, token: hostToken, targetPlayerId: playerId }
    );
    expect(ticketRes.ok).toBe(true);
    if (!ticketRes.ok) return;
    const ticket = ticketRes.data.ticket;

    // Dùng ticket trên thiết bị mới -> vào lại đúng ghế và thu hồi token cũ
    const playerNew = connectClient('p1-new');
    const reclaimRes = await emitAck<{
      playerId: string;
      playerToken: string;
      seatIndex: number;
      name: string;
    }>(playerNew, 'room:reclaim', { roomCode, ticket });
    expect(reclaimRes.ok).toBe(true);
    if (!reclaimRes.ok) return;
    expect(reclaimRes.data.playerId).toBe(playerId);
    expect(reclaimRes.data.playerToken).not.toBe(oldToken);
    expect(pRecord.disconnectedAt).toBeNull();

    // Dùng lại ticket lần 2 -> thất bại (1-time use)
    const reuseRes = await emitAck(connectClient('p1-reuse'), 'room:reclaim', { roomCode, ticket });
    expect(reuseRes.ok).toBe(false);

    // Token cũ không thể resume nữa
    const oldResumeRes = await emitAck(connectClient('p1-old-retry'), 'room:resume', {
      roomCode,
      token: oldToken,
    });
    expect(oldResumeRes.ok).toBe(false);
    if (!oldResumeRes.ok) {
      expect(oldResumeRes.error.code).toBe('INVALID_TOKEN');
    }

    // Cấp ticket mới rồi cho player reconnect bằng token hiện tại -> ticket tự hủy
    playerNew.disconnect();
    await new Promise((r) => setTimeout(r, 20));
    const ticket2Res = await emitAck<{ ticket: string; expiresAt: number }>(
      host,
      'host:issueReclaimTicket',
      { roomCode, token: hostToken, targetPlayerId: playerId }
    );
    expect(ticket2Res.ok).toBe(true);
    if (!ticket2Res.ok) return;

    const resumeCurrentRes = await emitAck(connectClient('p1-current'), 'room:resume', {
      roomCode,
      token: reclaimRes.data.playerToken,
    });
    expect(resumeCurrentRes.ok).toBe(true);

    const canceledTicketRes = await emitAck(connectClient('p1-canceled'), 'room:reclaim', {
      roomCode,
      ticket: ticket2Res.data.ticket,
    });
    expect(canceledTicketRes.ok).toBe(false);
  });

  it('emergencyEliminate hủy reclaimTicket đang chờ (J9)', async () => {
    const { connectClient, roomService } = setupGateway();
    const host = connectClient('host-1');
    const player = connectClient('p1');

    const createRes = await emitAck<{ roomCode: string; hostToken: string }>(host, 'room:create', {
      isPlayer: false,
    });
    if (!createRes.ok) throw new Error('create failed');
    const { roomCode, hostToken } = createRes.data;

    const joinRes = await emitAck<{ playerId: string }>(player, 'room:join', {
      roomCode,
      username: 'Bình',
    });
    if (!joinRes.ok) throw new Error('join failed');

    player.disconnect();
    await new Promise((r) => setTimeout(r, 20));

    const ticketRes = await emitAck<{ ticket: string }>(host, 'host:issueReclaimTicket', {
      roomCode,
      token: hostToken,
      targetPlayerId: joinRes.data.playerId,
    });
    if (!ticketRes.ok) throw new Error('issue failed');

    roomService.emergencyEliminate(roomCode, hostToken, joinRes.data.playerId);

    const reclaimAfterKick = await emitAck(connectClient('p1-kick'), 'room:reclaim', {
      roomCode,
      ticket: ticketRes.data.ticket,
    });
    expect(reclaimAfterKick.ok).toBe(false);
  });

  it('abortToLobby (resetRoomToLobbyState) xóa sạch reclaimTickets và room:leave trim roomCode', async () => {
    const { connectClient, roomService } = setupGateway();
    const host = connectClient('host-1');
    const createRes = await emitAck<{ roomCode: string; hostToken: string }>(host, 'room:create', {
      isPlayer: false,
    });
    if (!createRes.ok) throw new Error('create failed');
    const { roomCode, hostToken } = createRes.data;

    const players: Array<{ id: string; token: string; client: ReturnType<typeof connectClient> }> = [];
    for (let i = 1; i <= 6; i++) {
      const c = connectClient(`p-${i}`);
      const j = await emitAck<{ playerId: string; playerToken: string }>(c, 'room:join', {
        roomCode,
        username: `P${i}`,
      });
      if (!j.ok) throw new Error('join failed');
      players.push({ id: j.data.playerId, token: j.data.playerToken, client: c });
    }

    roomService.startGame(roomCode, hostToken, [
      'seer',
      'werewolf',
      'werewolf',
      'villager',
      'villager',
      'villager',
    ]);

    players[0].client.disconnect();
    await new Promise((r) => setTimeout(r, 20));
    const ticketRes = await emitAck<{ ticket: string }>(host, 'host:issueReclaimTicket', {
      roomCode,
      token: hostToken,
      targetPlayerId: players[0].id,
    });
    if (!ticketRes.ok) throw new Error('issue failed');

    roomService.abortToLobby(roomCode, hostToken);

    const reclaimAfterAbort = await emitAck(connectClient('p-abort'), 'room:reclaim', {
      roomCode,
      ticket: ticketRes.data.ticket,
    });
    expect(reclaimAfterAbort.ok).toBe(false);

    // room:leave với roomCode có khoảng trắng vẫn hoạt động
    const leaveRes = await emitAck<{ left: boolean }>(players[1].client, 'room:leave', {
      roomCode: `  ${roomCode}  `,
      token: players[1].token,
    });
    expect(leaveRes.ok).toBe(true);
    if (leaveRes.ok) {
      expect(leaveRes.data.left).toBe(true);
    }
  });
});
