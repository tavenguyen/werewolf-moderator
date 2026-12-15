import { describe, expect, it } from 'bun:test';
import type { Socket } from 'socket.io-client';
import { SocketAdapter } from '../socketAdapter';

interface FakeSocketControl {
  socket: Socket;
  trigger: (event: string, ...args: unknown[]) => void;
  emitted: Array<{ event: string; payload: unknown }>;
  setNextAckHandler: (fn: (event: string, payload: unknown, ack?: (res: unknown) => void) => void) => void;
}

function createFakeSocket(): FakeSocketControl {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const emitted: Array<{ event: string; payload: unknown }> = [];
  let ackHandler: ((event: string, payload: unknown, ack?: (res: unknown) => void) => void) | null = null;

  const fakeSocket = {
    connected: true,
    disconnected: false,
    on(event: string, fn: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
      return this;
    },
    once(event: string, fn: (...args: unknown[]) => void) {
      const wrapper = (...args: unknown[]) => {
        this.off(event, wrapper);
        fn(...args);
      };
      return this.on(event, wrapper);
    },
    off(event: string, fn: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      listeners.set(
        event,
        list.filter((item) => item !== fn)
      );
      return this;
    },
    connect() {
      this.connected = true;
      for (const fn of [...(listeners.get('connect') ?? [])]) {
        fn();
      }
      return this;
    },
    emit(event: string, payload: unknown, ack?: (res: unknown) => void) {
      emitted.push({ event, payload });
      if (ackHandler) {
        ackHandler(event, payload, ack);
        return this;
      }
      ack?.({ ok: true, data: {} });
      return this;
    },
  };

  return {
    socket: fakeSocket as unknown as Socket,
    emitted,
    trigger(event: string, ...args: unknown[]) {
      for (const fn of [...(listeners.get(event) ?? [])]) {
        fn(...args);
      }
    },
    setNextAckHandler(fn) {
      ackHandler = fn;
    },
  };
}

function withMockLocalStorage<T>(fn: (store: Map<string, string>) => Promise<T> | T): Promise<T> {
  const store = new Map<string, string>();
  const originalStorage = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  return Promise.resolve()
    .then(() => fn(store))
    .finally(() => {
      if (originalStorage === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = originalStorage;
      }
    });
}

describe('SocketAdapter - room:closed & Host Lifecycle Actions', () => {
  it('room:closed xóa session trong localStorage, reset toàn bộ state/views và đặt roomClosedNotice', async () => {
    await withMockLocalStorage(async (store) => {
      const fake = createFakeSocket();
      fake.setNextAckHandler((event, _payload, ack) => {
        if (event === 'room:join') {
          ack?.({
            ok: true,
            data: { playerId: 'p_2', playerToken: 'player-token-2', seatIndex: 2 },
          });
        } else {
          ack?.({ ok: true, data: {} });
        }
      });

      const adapter = new SocketAdapter('http://localhost:3001', {
        socketFactory: () => fake.socket,
      });

      await adapter.joinRoom('4321', 'An');
      expect(store.has('werewolf_socket_session')).toBe(true);

      // Giả lập đã nhận các snapshot trước khi phòng bị đóng
      fake.trigger('room:publicSnapshot', {
        roomCode: '4321',
        gameGeneration: 1,
        phase: 'DAY_DISCUSS',
        roundNumber: 1,
        players: [],
        deadlineAt: null,
        isPaused: false,
        voteLocked: false,
        voteLockRemainingSeconds: null,
        extensionsUsed: 0,
        settings: {},
        deaths: [],
        publicLogs: [],
        publicTimeline: [],
        morningAnnouncements: [],
      });
      fake.trigger('room:playerSnapshot', {
        playerId: 'p_2',
        seatIndex: 2,
        isAlive: true,
        roleId: 'villager',
        initialRoleId: 'villager',
        faction: 'VILLAGER',
        isMayor: false,
        canActCurrentTurn: false,
        turnKey: null,
        validTargets: [],
        skills: {},
        teammates: [],
      });
      fake.trigger('timer:snapshot', {
        deadlineAt: Date.now() + 30_000,
        isPaused: false,
        phase: 'DAY_DISCUSS',
      });

      expect(adapter.getState().publicView?.roomCode).toBe('4321');
      expect(adapter.getState().privateView?.playerId).toBe('p_2');
      expect(adapter.getState().timerSnapshot).not.toBeNull();

      fake.trigger('room:closed', { reason: 'HOST_CLOSED', message: 'Phòng đã bị đóng bởi Host.' });

      const next = adapter.getState();
      expect(store.has('werewolf_socket_session')).toBe(false);
      expect(next.roomCode).toBe('');
      expect(next.playerId).toBeUndefined();
      expect(next.mySeatIndex).toBeUndefined();
      expect(next.isHost).toBe(false);
      expect(next.publicView).toBeNull();
      expect(next.hostView).toBeNull();
      expect(next.privateView).toBeNull();
      expect(next.postGameView).toBeNull();
      expect(next.timerSnapshot).toBeNull();
      expect(next.error).toBeNull();
      expect(next.roomClosedNotice).toBe('Phòng đã bị đóng bởi Host.');

      adapter.clearRoomClosedNotice();
      expect(adapter.getState().roomClosedNotice).toBeNull();
    });
  });

  it('hostCloseRoom gửi host:close_room, xóa session và giữ roomClosedNotice === null ngay cả khi room:closed echo về', async () => {
    await withMockLocalStorage(async (store) => {
      const fake = createFakeSocket();
      fake.setNextAckHandler((event, _payload, ack) => {
        if (event === 'room:create') {
          ack?.({
            ok: true,
            data: { roomCode: '8888', hostToken: 'host-token-8888' },
          });
        } else if (event === 'host:close_room') {
          // Server echo lại room:closed trước khi ack hoàn tất
          fake.trigger('room:closed', {
            reason: 'HOST_CLOSED',
            message: 'Quản trò đã đóng phòng.',
          });
          ack?.({ ok: true, data: { closed: true } });
        } else {
          ack?.({ ok: true, data: {} });
        }
      });

      const adapter = new SocketAdapter('http://localhost:3001', {
        socketFactory: () => fake.socket,
      });

      await adapter.createRoom({ isPlayer: false });
      expect(store.has('werewolf_socket_session')).toBe(true);
      expect(adapter.getState().isHost).toBe(true);
      expect(adapter.getState().roomCode).toBe('8888');

      await adapter.hostCloseRoom();

      const closeCall = fake.emitted.find((item) => item.event === 'host:close_room');
      expect(closeCall).toBeDefined();
      expect(closeCall?.payload).toEqual({
        roomCode: '8888',
        token: 'host-token-8888',
      });

      const next = adapter.getState();
      expect(store.has('werewolf_socket_session')).toBe(false);
      expect(next.roomCode).toBe('');
      expect(next.isHost).toBe(false);
      expect(next.publicView).toBeNull();
      expect(next.hostView).toBeNull();
      expect(next.privateView).toBeNull();
      expect(next.postGameView).toBeNull();
      expect(next.timerSnapshot).toBeNull();
      expect(next.error).toBeNull();
      expect(next.roomClosedNotice).toBeNull();
    });
  });

  it('confirmRoleReveal, startFirstNight, abortGameToLobby, endGameToSummary phát đúng event và payload', async () => {
    await withMockLocalStorage(async () => {
      const fake = createFakeSocket();
      fake.setNextAckHandler((event, _payload, ack) => {
        if (event === 'room:create') {
          ack?.({
            ok: true,
            data: { roomCode: '2468', hostToken: 'host-token-2468', playerId: 'p_1' },
          });
        } else {
          ack?.({ ok: true, data: {} });
        }
      });

      const adapter = new SocketAdapter('http://localhost:3001', {
        socketFactory: () => fake.socket,
      });

      await adapter.createRoom({ isPlayer: true, username: 'HostPlayer' });
      fake.emitted.length = 0;

      await adapter.confirmRoleReveal();
      await adapter.startFirstNight();
      await adapter.abortGameToLobby();
      await adapter.endGameToSummary();

      expect(fake.emitted).toEqual([
        {
          event: 'reveal:confirm',
          payload: { roomCode: '2468', token: 'host-token-2468' },
        },
        {
          event: 'host:startFirstNight',
          payload: { roomCode: '2468', token: 'host-token-2468' },
        },
        {
          event: 'host:abort_to_lobby',
          payload: { roomCode: '2468', token: 'host-token-2468' },
        },
        {
          event: 'host:end_to_summary',
          payload: { roomCode: '2468', token: 'host-token-2468' },
        },
      ]);
    });
  });
});
