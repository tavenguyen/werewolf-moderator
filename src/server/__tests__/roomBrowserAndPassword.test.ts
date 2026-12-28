import { describe, expect, it, beforeEach, afterEach } from 'bun:test';
import {
  MAX_PUBLIC_ROOMS,
  MAX_ROOM_PLAYERS,
  ROOM_EMPTY_GRACE_MS,
  RoomAccessError,
  RoomService,
  normalizeRoomPin,
} from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createServerApp } from '../index';
import {
  createHostBoardView,
  createPlayerPrivateView,
  createPublicRoomView,
} from '../projections';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';
import type { ServerResponse } from '../types';

function emitWithAck<T = unknown>(
  client: MockClientSocket,
  event: string,
  payload?: unknown
): Promise<ServerResponse<T>> {
  return new Promise((resolve) => {
    if (payload === undefined) {
      client.emit(event, resolve);
    } else {
      client.emit(event, payload, resolve);
    }
  });
}

describe('Room Browser & 4-digit PIN Password Security', () => {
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
    gateway.destroy();
    timerManager.destroy();
    roomService.destroy();
    mockIo.close();
  });

  const createClient = (): MockClientSocket => {
    const c = mockIo.createClientSocket();
    clientSockets.push(c);
    return c;
  };

  it('normalizeRoomPin strips non-digits and trims whitespace', () => {
    expect(normalizeRoomPin(' 12-34 ')).toBe('1234');
    expect(normalizeRoomPin('abcd')).toBe('');
    expect(normalizeRoomPin(undefined)).toBe('');
    expect(normalizeRoomPin('  ')).toBe('');
  });

  it('createRoom hashes valid 4-digit PIN with scrypt and rejects non-4-digit PIN', () => {
    for (const badPin of ['123', '12345', 'abcd', '12a4', '12 34']) {
      expect(() => roomService.createRoom({ isPlayer: false, password: badPin })).toThrow(
        'Mật khẩu phòng phải gồm đúng 4 chữ số.'
      );
    }

    const noPw = roomService.createRoom({ isPlayer: false, password: '   ' });
    const noPwRoom = roomService.getRoom(noPw.roomCode)!;
    expect(noPwRoom.roomPasswordHash).toBeNull();
    expect(noPwRoom.roomPasswordSalt).toBeNull();
    expect(noPwRoom.hostRoomPassword).toBeNull();
    expect(noPwRoom.invitePassToken).toBeNull();

    const created = roomService.createRoom({
      isPlayer: true,
      username: 'Host',
      password: ' 4829 ',
    });
    const room = roomService.getRoom(created.roomCode)!;
    expect(room.roomPasswordSalt).toMatch(/^[0-9a-f]{32}$/);
    expect(room.roomPasswordHash).toMatch(/^[0-9a-f]{64}$/);
    expect(room.roomPasswordHash).not.toBe('4829');
    expect(room.hostRoomPassword).toBe('4829');
    expect(typeof room.invitePassToken).toBe('string');
    expect(room.invitePassToken!.length).toBeGreaterThanOrEqual(16);
  });

  it('joinRoom enforces PASSWORD_REQUIRED, INVALID_PASSWORD, and inviteToken bypass', () => {
    const created = roomService.createRoom({
      isPlayer: true,
      username: 'Host',
      password: '1234',
    });
    const room = roomService.getRoom(created.roomCode)!;
    const inviteToken = room.invitePassToken!;

    // Missing or empty password -> PASSWORD_REQUIRED
    for (const missingPw of [undefined, '', '   ', 'abc']) {
      let caught: unknown;
      try {
        roomService.joinRoom(created.roomCode, 'Alice', undefined, { password: missingPw });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(RoomAccessError);
      expect((caught as RoomAccessError).code).toBe('PASSWORD_REQUIRED');
    }

    // Wrong or malformed password -> INVALID_PASSWORD
    for (const badPw of ['9999', '123', '1234a']) {
      let caught: unknown;
      try {
        roomService.joinRoom(created.roomCode, 'Alice', undefined, { password: badPw });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(RoomAccessError);
      expect((caught as RoomAccessError).code).toBe('INVALID_PASSWORD');
    }

    // Wrong inviteToken without password -> PASSWORD_REQUIRED
    expect(() =>
      roomService.joinRoom(created.roomCode, 'Alice', undefined, { inviteToken: 'wrong-token' })
    ).toThrow(RoomAccessError);

    // Correct password succeeds
    const p1 = roomService.joinRoom(created.roomCode, 'Alice', undefined, { password: '1234' });
    expect(p1.playerId).toBeDefined();

    // Valid inviteToken bypasses password
    const p2 = roomService.joinRoom(created.roomCode, 'Bob', undefined, { inviteToken });
    expect(p2.playerId).toBeDefined();
  });

  it('joinRoom enforces check order: started -> locked (even w/ valid token/PIN) -> full -> password -> name', () => {
    const created = roomService.createRoom({
      isPlayer: false,
      password: '2468',
    });
    const room = roomService.getRoom(created.roomCode)!;
    const inviteToken = room.invitePassToken!;

    // 1. Locked room blocks even valid inviteToken and valid password
    roomService.setLobbyLocked(created.roomCode, created.hostToken, true);
    expect(() =>
      roomService.joinRoom(created.roomCode, 'LockedTest1', undefined, { inviteToken })
    ).toThrow('khóa');
    expect(() =>
      roomService.joinRoom(created.roomCode, 'LockedTest2', undefined, { password: '2468' })
    ).toThrow('khóa');
    roomService.setLobbyLocked(created.roomCode, created.hostToken, false);

    // 2. Full room (16 players) fails with ROOM_FULL before checking password
    for (let i = 1; i <= MAX_ROOM_PLAYERS; i++) {
      roomService.joinRoom(created.roomCode, `P${i}`, undefined, { password: '2468' });
    }
    expect(() =>
      roomService.joinRoom(created.roomCode, 'OverflowPlayer', undefined, {})
    ).toThrow('tối đa 16');

    // 3. Started game fails before locked / full / password
    roomService.startGame(created.roomCode, created.hostToken);
    room.isLobbyLocked = true;
    expect(() =>
      roomService.joinRoom(created.roomCode, 'LatePlayer', undefined, {})
    ).toThrow('đã bắt đầu');
  });

  it('rematch preserves password hash, salt, hostRoomPassword, and invitePassToken', () => {
    const created = roomService.createRoom({
      isPlayer: true,
      username: 'Host',
      password: '7777',
    });
    const room = roomService.getRoom(created.roomCode)!;
    const origSalt = room.roomPasswordSalt;
    const origHash = room.roomPasswordHash;
    const origPin = room.hostRoomPassword;
    const origInvite = room.invitePassToken;

    for (let i = 1; i <= 5; i++) {
      roomService.joinRoom(created.roomCode, `Player${i}`, undefined, { password: '7777' });
    }
    roomService.startGame(created.roomCode, created.hostToken);
    room.gameState!.phase = 'GAME_OVER';
    roomService.rematch(created.roomCode, created.hostToken);

    expect(room.gameState).toBeNull();
    expect(room.roomPasswordSalt).toBe(origSalt);
    expect(room.roomPasswordHash).toBe(origHash);
    expect(room.hostRoomPassword).toBe(origPin);
    expect(room.invitePassToken).toBe(origInvite);

    // New player after rematch still needs password
    expect(() => roomService.joinRoom(created.roomCode, 'PostRematch')).toThrow(RoomAccessError);
    const joined = roomService.joinRoom(created.roomCode, 'PostRematch', undefined, {
      password: '7777',
    });
    expect(joined.playerId).toBeDefined();
  });

  it('strict secrecy: never exposes password/hash/salt/inviteToken in PublicRoomView, non-host PlayerPrivateView, or listPublicRooms', () => {
    const created = roomService.createRoom({
      isPlayer: true,
      username: 'HostOne',
      password: '5678',
    });
    const p1 = roomService.joinRoom(created.roomCode, 'GuestOne', undefined, { password: '5678' });
    const room = roomService.getRoom(created.roomCode)!;

    // PublicRoomView
    const pub = createPublicRoomView(room);
    expect(pub.hasPassword).toBe(true);
    expect((pub as any).roomPassword).toBeUndefined();
    expect((pub as any).roomPasswordHash).toBeUndefined();
    expect((pub as any).roomPasswordSalt).toBeUndefined();
    expect((pub as any).hostRoomPassword).toBeUndefined();
    expect((pub as any).invitePassToken).toBeUndefined();

    // Non-host PlayerPrivateView
    const guestView = createPlayerPrivateView(room, p1.playerId)!;
    expect(guestView.roomPassword).toBeUndefined();
    expect(guestView.invitePassToken).toBeUndefined();
    expect((guestView as any).roomPasswordHash).toBeUndefined();
    expect((guestView as any).roomPasswordSalt).toBeUndefined();

    // Host PlayerPrivateView & HostBoardView
    const hostPlayerView = createPlayerPrivateView(room, created.playerId!)!;
    expect(hostPlayerView.roomPassword).toBe('5678');
    expect(hostPlayerView.invitePassToken).toBe(room.invitePassToken);

    const hostBoard = createHostBoardView(room);
    expect(hostBoard.roomPassword).toBe('5678');
    expect(hostBoard.invitePassToken).toBe(room.invitePassToken);

    // listPublicRooms
    const listed = roomService.listPublicRooms();
    expect(listed.length).toBe(1);
    expect(listed[0].hasPassword).toBe(true);
    expect(listed[0].roomName).toBe('Bàn của HostOne');
    expect(listed[0].hostName).toBe('HostOne');
    expect((listed[0] as any).roomPassword).toBeUndefined();
    expect((listed[0] as any).roomPasswordHash).toBeUndefined();
    expect((listed[0] as any).roomPasswordSalt).toBeUndefined();
    expect((listed[0] as any).invitePassToken).toBeUndefined();
  });

  it('listPublicRooms applies 90s empty grace window, sort order, and 50-room limit', () => {
    const baseTime = 1_700_000_000_000;

    // Room: game over (newest)
    const rGameOver = roomService.createRoom({ isPlayer: false });
    const gameOverRoom = roomService.getRoom(rGameOver.roomCode)!;
    gameOverRoom.createdAt = baseTime + 5000;
    for (let i = 1; i <= 6; i++) roomService.joinRoom(rGameOver.roomCode, `GO${i}`);
    roomService.startGame(rGameOver.roomCode, rGameOver.hostToken);
    gameOverRoom.gameState!.phase = 'GAME_OVER';

    // Room: playing
    const rPlaying = roomService.createRoom({ isPlayer: false });
    const playingRoom = roomService.getRoom(rPlaying.roomCode)!;
    playingRoom.createdAt = baseTime + 4000;
    for (let i = 1; i <= 6; i++) roomService.joinRoom(rPlaying.roomCode, `PL${i}`);
    roomService.startGame(rPlaying.roomCode, rPlaying.hostToken);

    // Room: locked lobby
    const rLocked = roomService.createRoom({ isPlayer: false });
    const lockedRoom = roomService.getRoom(rLocked.roomCode)!;
    lockedRoom.createdAt = baseTime + 3000;
    lockedRoom.isLobbyLocked = true;

    // Room: open lobby older
    const rOpenOld = roomService.createRoom({ isPlayer: true, username: 'OldHost' });
    roomService.getRoom(rOpenOld.roomCode)!.createdAt = baseTime + 1000;

    // Room: open lobby newer
    const rOpenNew = roomService.createRoom({ isPlayer: true, username: 'NewHost' });
    roomService.getRoom(rOpenNew.roomCode)!.createdAt = baseTime + 2000;

    // Room: 0 connected within 90s vs >90s
    const rGhost = roomService.createRoom({ isPlayer: false });
    const ghostRoom = roomService.getRoom(rGhost.roomCode)!;
    ghostRoom.createdAt = baseTime + 1500;
    ghostRoom.host.socketId = null;
    roomService.syncRoomConnectionActivity(rGhost.roomCode, baseTime);

    const withinGrace = roomService.listPublicRooms(baseTime + ROOM_EMPTY_GRACE_MS);
    expect(withinGrace.map((r) => r.roomCode)).toEqual([
      rOpenNew.roomCode,
      rGhost.roomCode,
      rOpenOld.roomCode,
      rLocked.roomCode,
      rPlaying.roomCode,
      rGameOver.roomCode,
    ]);

    const afterGrace = roomService.listPublicRooms(baseTime + ROOM_EMPTY_GRACE_MS + 1);
    expect(afterGrace.map((r) => r.roomCode)).toEqual([
      rOpenNew.roomCode,
      rOpenOld.roomCode,
      rLocked.roomCode,
      rPlaying.roomCode,
      rGameOver.roomCode,
    ]);

    // Verify 50-room cap
    for (let i = 0; i < MAX_PUBLIC_ROOMS + 10; i++) {
      const extra = roomService.createRoom({ isPlayer: false });
      roomService.getRoom(extra.roomCode)!.createdAt = baseTime - i;
    }
    expect(roomService.listPublicRooms(baseTime).length).toBe(MAX_PUBLIC_ROOMS);
  });

  it('socket room:create, room:list, room:join password errors, invite bypass, and failed PIN rate limit', async () => {
    const hostClient = createClient();
    const badCreate = await emitWithAck(hostClient, 'room:create', {
      isPlayer: false,
      password: '12',
    });
    expect(badCreate.ok).toBe(false);
    if (!badCreate.ok) {
      expect(badCreate.error.code).toBe('INVALID_SETTINGS');
    }

    const createRes = await emitWithAck<{ roomCode: string; hostToken: string }>(
      hostClient,
      'room:create',
      { isPlayer: true, username: 'SocketHost', password: '3690' }
    );
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) return;
    const { roomCode } = createRes.data;
    const room = roomService.getRoom(roomCode)!;

    // room:list returns safe summary
    const guestClient = createClient();
    const listRes = await emitWithAck<{ rooms: Array<Record<string, unknown>> }>(
      guestClient,
      'room:list'
    );
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.data.rooms.length).toBe(1);
      expect(listRes.data.rooms[0].roomCode).toBe(roomCode);
      expect(listRes.data.rooms[0].hasPassword).toBe(true);
      expect(listRes.data.rooms[0].roomName).toBe('Bàn của SocketHost');
      expect(listRes.data.rooms[0].roomPassword).toBeUndefined();
      expect(listRes.data.rooms[0].invitePassToken).toBeUndefined();
    }

    // Missing password -> PASSWORD_REQUIRED
    const noPwRes = await emitWithAck(guestClient, 'room:join', {
      roomCode,
      username: 'GuestA',
    });
    expect(noPwRes.ok).toBe(false);
    if (!noPwRes.ok) {
      expect(noPwRes.error.code).toBe('PASSWORD_REQUIRED');
    }

    // Valid inviteToken bypasses password
    const inviteClient = createClient();
    const inviteRes = await emitWithAck(inviteClient, 'room:join', {
      roomCode,
      username: 'InvitedGuest',
      inviteToken: room.invitePassToken!,
    });
    expect(inviteRes.ok).toBe(true);

    // 10 failed password attempts -> 11th is RATE_LIMITED
    for (let i = 0; i < 10; i++) {
      const failRes = await emitWithAck(guestClient, 'room:join', {
        roomCode,
        username: `Guesser${i}`,
        password: '0000',
      });
      expect(failRes.ok).toBe(false);
      if (!failRes.ok) {
        expect(failRes.error.code).toBe('INVALID_PASSWORD');
      }
    }
    const blockedRes = await emitWithAck(guestClient, 'room:join', {
      roomCode,
      username: 'GuesserBlocked',
      password: '3690',
    });
    expect(blockedRes.ok).toBe(false);
    if (!blockedRes.ok) {
      expect(blockedRes.error.code).toBe('RATE_LIMITED');
    }

    // room:list socket rate limit (30/min/socket)
    const listSpamClient = createClient();
    for (let i = 0; i < 30; i++) {
      const okList = await emitWithAck(listSpamClient, 'room:list');
      expect(okList.ok).toBe(true);
    }
    const rateLimitedList = await emitWithAck(listSpamClient, 'room:list');
    expect(rateLimitedList.ok).toBe(false);
    if (!rateLimitedList.ok) {
      expect(rateLimitedList.error.code).toBe('RATE_LIMITED');
    }
  });

  it('REST GET /api/rooms returns CORS + Cache-Control: no-store and hides password secrets', async () => {
    const app = createServerApp({ corsOrigin: '*', port: 0 });
    const port = await app.start(0);
    try {
      const created = app.roomService.createRoom({
        isPlayer: true,
        username: 'RestHost',
        password: '1357',
      });

      const res = await fetch(`http://127.0.0.1:${port}/api/rooms`);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('cache-control')).toBe('no-store');

      const body = (await res.json()) as {
        ok: boolean;
        rooms: Array<Record<string, unknown>>;
      };
      expect(body.ok).toBe(true);
      expect(body.rooms.length).toBe(1);
      expect(body.rooms[0].roomCode).toBe(created.roomCode);
      expect(body.rooms[0].hasPassword).toBe(true);
      expect(body.rooms[0].roomPassword).toBeUndefined();
      expect(body.rooms[0].invitePassToken).toBeUndefined();
    } finally {
      await app.stop();
    }
  });
});
