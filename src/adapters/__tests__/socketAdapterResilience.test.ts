import EventEmitter from 'node:events';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Socket } from 'socket.io-client';
import { SocketAdapter } from '../socketAdapter';
import type { PublicRoomView } from '../../server/types';

class FakeClientSocket extends EventEmitter {
  public connected = true;
  public disconnected = false;
  public connectCalls = 0;
  public emitted: Array<{ event: string; payload: unknown; cb?: (res: unknown) => void }> = [];

  public connect(): this {
    this.connectCalls += 1;
    this.connected = true;
    this.disconnected = false;
    return this;
  }

  public disconnect(): this {
    this.connected = false;
    this.disconnected = true;
    return this;
  }

  public override emit(event: string, ...args: unknown[]): boolean {
    if (event === 'connect' || event === 'disconnect' || event === 'connect_error' || event.startsWith('room:') || event.startsWith('timer:') || event.startsWith('host:')) {
      // Distinguish server-pushed listeners vs client emitWithAck
      if (this.listenerCount(event) > 0 && args.length <= 1 && typeof args[0] !== 'function') {
        return super.emit(event, ...args);
      }
    }
    const last = args[args.length - 1];
    const cb = typeof last === 'function' ? (last as (res: unknown) => void) : undefined;
    this.emitted.push({ event, payload: args[0], cb });
    return true;
  }

  public pushServerEvent(event: string, payload?: unknown): void {
    super.emit(event, payload);
  }
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

describe('SocketAdapter - Mobile Resilience, Guards & Reclaim (J2, J3, J6)', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: createMemoryStorage(),
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: originalLocalStorage,
    });
  });

  it('TTL 30m LOBBY, 3h trong ván, 10m AUTO_RESUME_IMMEDIATE_MS và refresh TTL khi nhận room:publicSnapshot', async () => {
    const fakeSocket = new FakeClientSocket();
    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fakeSocket as unknown as Socket,
    });

    const joinPromise = adapter.joinRoom('1234', 'An');
    const joinCall = fakeSocket.emitted.find((e) => e.event === 'room:join')!;
    joinCall.cb?.({
      ok: true,
      data: { playerId: 'p1', playerToken: 'tok-1', seatIndex: 0 },
    });
    await joinPromise;

    const storedLobby = JSON.parse(localStorage.getItem('werewolf_socket_session')!);
    expect(storedLobby.expiresAt - storedLobby.savedAt).toBe(30 * 60 * 1000);

    // Chuyển sang DAY_DISCUSS -> TTL thành 3h
    fakeSocket.pushServerEvent('room:publicSnapshot', {
      roomCode: '1234',
      phase: 'DAY_DISCUSS',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);

    const storedInGame = JSON.parse(localStorage.getItem('werewolf_socket_session')!);
    expect(storedInGame.expiresAt - storedInGame.savedAt).toBe(3 * 60 * 60 * 1000);

    // Kiểm tra ngưỡng isStale = 10 phút
    const staleSaved = { ...storedInGame, savedAt: Date.now() - 11 * 60 * 1000 };
    localStorage.setItem('werewolf_socket_session', JSON.stringify(staleSaved));
    expect(adapter.getRecoverableSessionSummary()?.isStale).toBe(true);
  });

  it('Chặn snapshot trễ sau leaveRoom() hoặc khác roomCode, nhưng giữ room:playerSnapshot khi có token (J2)', async () => {
    const fakeSocket = new FakeClientSocket();
    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fakeSocket as unknown as Socket,
    });

    const joinPromise = adapter.joinRoom('1234', 'An');
    fakeSocket.emitted.find((e) => e.event === 'room:join')!.cb?.({
      ok: true,
      data: { playerId: 'p1', playerToken: 'tok-1', seatIndex: 0 },
    });
    await joinPromise;

    // Khác roomCode -> bị bỏ qua
    fakeSocket.pushServerEvent('room:publicSnapshot', {
      roomCode: '9999',
      phase: 'LOBBY',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    expect(adapter.getState().publicView).toBeNull();

    // Đúng roomCode -> nhận
    fakeSocket.pushServerEvent('room:publicSnapshot', {
      roomCode: '1234',
      phase: 'LOBBY',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    expect(adapter.getState().publicView?.roomCode).toBe('1234');

    // leaveRoom -> xóa sạch và chặn snapshot trễ
    const leavePromise = adapter.leaveRoom();
    fakeSocket.emitted.find((e) => e.event === 'room:leave')!.cb?.({ ok: true, data: {} });
    await leavePromise;

    expect(adapter.getState().playerId).toBeUndefined();
    expect(adapter.getState().mySeatIndex).toBeUndefined();

    fakeSocket.pushServerEvent('room:publicSnapshot', {
      roomCode: '1234',
      phase: 'DAY_DISCUSS',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    expect(adapter.getState().publicView).toBeNull();
  });

  it('Chủ động reconnect khi disconnect reason === io server disconnect (J3)', async () => {
    const fakeSocket = new FakeClientSocket();
    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fakeSocket as unknown as Socket,
    });

    const joinPromise = adapter.joinRoom('1234', 'An');
    fakeSocket.emitted.find((e) => e.event === 'room:join')!.cb?.({
      ok: true,
      data: { playerId: 'p1', playerToken: 'tok-1', seatIndex: 0 },
    });
    await joinPromise;

    const beforeCalls = fakeSocket.connectCalls;
    fakeSocket.pushServerEvent('disconnect', 'io server disconnect');
    expect(fakeSocket.connectCalls).toBe(beforeCalls + 1);
  });

  it('emitWithAck không reject ngay ở connect_error thoáng qua và resumeSessionWithResult giữ token khi TIMEOUT (J6)', async () => {
    const fakeSocket = new FakeClientSocket();
    fakeSocket.connected = false;
    fakeSocket.disconnected = true;

    localStorage.setItem(
      'werewolf_socket_session',
      JSON.stringify({
        roomCode: '1234',
        token: 'tok-keep',
        isHost: false,
        hostMode: 'CENTER_BOARD',
        lastPhase: 'DAY_DISCUSS',
        savedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      })
    );

    const adapter = new SocketAdapter('http://localhost:3001', {
      resumeTimeoutMs: 60,
      socketFactory: () => fakeSocket as unknown as Socket,
    });

    // Override connect() so it stays disconnected to simulate transient connect_error + timeout
    fakeSocket.connect = () => fakeSocket;

    const resumePromise = adapter.resumeSessionWithResult();
    fakeSocket.pushServerEvent('connect_error', new Error('xhr poll error'));

    const result = await resumePromise;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('TIMEOUT');
    }
    // Token vẫn được giữ lại để người chơi thử lại
    expect(localStorage.getItem('werewolf_socket_session')).not.toBeNull();
  });

  it('resumeSessionWithResult xóa token khi ROOM_NOT_FOUND (J6) và reclaimSeat cập nhật token mới', async () => {
    const fakeSocket = new FakeClientSocket();
    localStorage.setItem(
      'werewolf_socket_session',
      JSON.stringify({
        roomCode: '1234',
        token: 'tok-old',
        isHost: false,
        hostMode: 'CENTER_BOARD',
        lastPhase: 'DAY_DISCUSS',
        savedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      })
    );

    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fakeSocket as unknown as Socket,
    });

    const resPromise = adapter.resumeSessionWithResult();
    fakeSocket.emitted.find((e) => e.event === 'room:resume')!.cb?.({
      ok: false,
      error: { code: 'ROOM_NOT_FOUND', message: 'Bàn chưa tồn tại' },
    });
    const res = await resPromise;
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('ROOM_NOT_FOUND');
    }
    expect(localStorage.getItem('werewolf_socket_session')).toBeNull();

    const reclaimPromise = adapter.reclaimSeat('1234', 'ticket-abc');
    fakeSocket.emitted.find((e) => e.event === 'room:reclaim')!.cb?.({
      ok: true,
      data: { playerId: 'p1', playerToken: 'tok-new', seatIndex: 2, name: 'An' },
    });
    const reclaimed = await reclaimPromise;
    expect(reclaimed).toEqual({ playerId: 'p1', seatIndex: 2, name: 'An' });
    const stored = JSON.parse(localStorage.getItem('werewolf_socket_session')!);
    expect(stored.token).toBe('tok-new');
    expect(stored.mySeatIndex).toBe(2);
  });

  it('Nhận được room:publicSnapshot và room:playerSnapshot khi snapshot đến TRƯỚC ack của createRoom, joinRoom, reclaimSeat và resumeSessionWithResult', async () => {
    const fakeSocket = new FakeClientSocket();
    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fakeSocket as unknown as Socket,
    });

    // 1. createRoom: snapshot đến trước ack
    const createPromise = adapter.createRoom({ isPlayer: false });
    const createCall = fakeSocket.emitted.find((e) => e.event === 'room:create')!;
    fakeSocket.pushServerEvent('room:publicSnapshot', {
      roomCode: '5678',
      phase: 'LOBBY',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    createCall.cb?.({ ok: true, data: { roomCode: '5678', hostToken: 'host-tok' } });
    await createPromise;
    expect(adapter.getState().publicView?.roomCode).toBe('5678');

    // 2. joinRoom: publicSnapshot & playerSnapshot đến trước ack
    const joinPromise = adapter.joinRoom('4321', 'Minh');
    const joinCall = fakeSocket.emitted.find((e) => e.event === 'room:join')!;
    fakeSocket.pushServerEvent('room:publicSnapshot', {
      roomCode: '4321',
      phase: 'LOBBY',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    fakeSocket.pushServerEvent('room:playerSnapshot', {
      playerId: 'p2',
      seatIndex: 1,
      isAlive: true,
      roleId: 'villager',
      initialRoleId: 'villager',
      faction: 'VILLAGER',
      isMayor: false,
      canActCurrentTurn: false,
      turnKey: null,
      validTargets: [],
      skills: {},
    });
    joinCall.cb?.({
      ok: true,
      data: { playerId: 'p2', playerToken: 'tok-p2', seatIndex: 1 },
    });
    await joinPromise;
    expect(adapter.getState().publicView?.roomCode).toBe('4321');
    expect(adapter.getState().privateView?.playerId).toBe('p2');

    // 3. reclaimSeat: snapshot đến trước ack
    const reclaimPromise = adapter.reclaimSeat('4321', 'ticket-1');
    const reclaimCall = fakeSocket.emitted.find((e) => e.event === 'room:reclaim')!;
    fakeSocket.pushServerEvent('room:publicSnapshot', {
      roomCode: '4321',
      phase: 'DAY_DISCUSS',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    fakeSocket.pushServerEvent('room:playerSnapshot', {
      playerId: 'p2',
      seatIndex: 1,
      isAlive: true,
      roleId: 'seer',
      initialRoleId: 'seer',
      faction: 'VILLAGER',
      isMayor: false,
      canActCurrentTurn: false,
      turnKey: null,
      validTargets: [],
      skills: {},
    });
    reclaimCall.cb?.({
      ok: true,
      data: { playerId: 'p2', playerToken: 'tok-p2-new', seatIndex: 1, name: 'Minh' },
    });
    await reclaimPromise;
    expect(adapter.getState().publicView?.phase).toBe('DAY_DISCUSS');
    expect(adapter.getState().privateView?.roleId).toBe('seer');

    // 4. resumeSessionWithResult trên adapter mới: snapshot đến trước ack
    const fakeSocket2 = new FakeClientSocket();
    const adapter2 = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fakeSocket2 as unknown as Socket,
    });
    const resumePromise = adapter2.resumeSessionWithResult();
    const resumeCall = fakeSocket2.emitted.find((e) => e.event === 'room:resume')!;
    fakeSocket2.pushServerEvent('room:publicSnapshot', {
      roomCode: '4321',
      phase: 'LUNAR_SEANCE',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    fakeSocket2.pushServerEvent('room:playerSnapshot', {
      playerId: 'p2',
      seatIndex: 1,
      isAlive: true,
      roleId: 'seer',
      initialRoleId: 'seer',
      faction: 'VILLAGER',
      isMayor: false,
      canActCurrentTurn: false,
      turnKey: null,
      validTargets: [],
      skills: {},
    });
    resumeCall.cb?.({
      ok: true,
      data: { isHost: false, playerId: 'p2' },
    });
    const resumeRes = await resumePromise;
    expect(resumeRes.ok).toBe(true);
    expect(adapter2.getState().publicView?.phase).toBe('LUNAR_SEANCE');
    expect(adapter2.getState().privateView?.roleId).toBe('seer');
  });
});
