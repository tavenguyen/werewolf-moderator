import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Socket } from 'socket.io-client';
import { SocketAdapter } from '../socketAdapter';
import type { AudioCuePayload } from '../../audio/audioController';
import type { HostBoardView, PlayerPrivateView, PublicRoomView, TimerSnapshotPayload } from '../../server/types';

interface FakeSocketControl {
  socket: Socket;
  trigger: (event: string, ...args: unknown[]) => void;
  emitted: Array<{ event: string; payload: unknown; ack?: (res: unknown) => void }>;
  setAckHandler: (fn: (event: string, payload: unknown, ack?: (res: unknown) => void) => void) => void;
}

function createFakeSocket(): FakeSocketControl {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const emitted: Array<{ event: string; payload: unknown; ack?: (res: unknown) => void }> = [];
  let ackHandler: ((event: string, payload: unknown, ack?: (res: unknown) => void) => void) | null =
    null;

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
      this.disconnected = false;
      return this;
    },
    disconnect() {
      this.connected = false;
      this.disconnected = true;
      return this;
    },
    emit(event: string, payload: unknown, ack?: (res: unknown) => void) {
      emitted.push({ event, payload, ack });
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
    setAckHandler(fn) {
      ackHandler = fn;
    },
  };
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    store,
    api: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  };
}

describe('SocketAdapter v3.9.0 hardening', () => {
  const originalLocalStorage = globalThis.localStorage;
  let memory = createMemoryStorage();

  beforeEach(() => {
    memory = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: memory.api,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: originalLocalStorage,
    });
  });

  it('handles room:kicked by clearing session, resetting state, and setting roomClosedNotice synchronously', async () => {
    const fake = createFakeSocket();
    fake.setAckHandler((event, _payload, ack) => {
      if (event === 'room:join') {
        ack?.({
          ok: true,
          data: { playerId: 'p_2', playerToken: 'tok-2', seatIndex: 1 },
        });
      } else {
        ack?.({ ok: true, data: {} });
      }
    });

    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fake.socket,
    });
    await adapter.joinRoom('1111', 'Bình');
    expect(memory.store.has('werewolf_socket_session')).toBe(true);

    let notifiedCount = 0;
    adapter.subscribe(() => {
      notifiedCount += 1;
    });
    const beforeKick = notifiedCount;

    fake.trigger('room:kicked', { reason: 'HOST_KICK', message: 'Bạn bị mời ra khỏi phòng.' });

    expect(notifiedCount).toBe(beforeKick + 1);
    expect(memory.store.has('werewolf_socket_session')).toBe(false);
    const st = adapter.getState();
    expect(st.roomCode).toBe('');
    expect(st.playerId).toBeUndefined();
    expect(st.publicView).toBeNull();
    expect(st.timerSnapshot).toBeNull();
    expect(st.roomClosedNotice).toBe('Bạn bị mời ra khỏi phòng.');
  });

  it('handles room:hostTransferred for both promotion and downgrade and syncs localStorage', async () => {
    const fake = createFakeSocket();
    fake.setAckHandler((event, _payload, ack) => {
      if (event === 'room:join') {
        ack?.({
          ok: true,
          data: { playerId: 'p_2', playerToken: 'tok-2', seatIndex: 1 },
        });
      } else {
        ack?.({ ok: true, data: {} });
      }
    });

    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fake.socket,
    });
    const hostCallbackCalls: boolean[] = [];
    adapter.setHostTransferredHandler((isNowHost) => hostCallbackCalls.push(isNowHost));

    await adapter.joinRoom('2222', 'Chi');

    // Promote p_2 to host
    fake.trigger('room:hostTransferred', {
      newHostPlayerId: 'p_2',
      newHostName: 'Chi',
      previousHostWasPlayer: true,
    });

    expect(adapter.getState().isHost).toBe(true);
    expect(adapter.getState().hostMode).toBe('PLAYER_HOST');
    expect(adapter.getState().hostTransferredNotice?.message).toBe(
      'Bạn đã trở thành Quản trò của phòng!'
    );
    expect(hostCallbackCalls).toEqual([true]);

    const storedAfterPromote = JSON.parse(memory.store.get('werewolf_socket_session')!);
    expect(storedAfterPromote.isHost).toBe(true);
    expect(storedAfterPromote.hostMode).toBe('PLAYER_HOST');

    // Clear notice
    adapter.clearHostTransferredNotice();
    expect(adapter.getState().hostTransferredNotice).toBeNull();

    // Downgrade to another player
    fake.trigger('room:hostTransferred', {
      newHostPlayerId: 'p_3',
      newHostName: 'Dũng',
      previousHostWasPlayer: true,
    });

    expect(adapter.getState().isHost).toBe(false);
    expect(adapter.getState().hostView).toBeNull();
    expect(hostCallbackCalls).toEqual([true, false]);

    const storedAfterDowngrade = JSON.parse(memory.store.get('werewolf_socket_session')!);
    expect(storedAfterDowngrade.isHost).toBe(false);
  });

  it('forwards audio:cue with serverClockOffsetMs and emits confirmWolfPackFinal / hostSetLobbyLocked', async () => {
    const fake = createFakeSocket();
    fake.setAckHandler((event, _payload, ack) => {
      if (event === 'room:create') {
        ack?.({
          ok: true,
          data: { roomCode: '3333', hostToken: 'host-tok-3', playerId: 'p_1' },
        });
      } else {
        ack?.({ ok: true, data: {} });
      }
    });

    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fake.socket,
    });
    const receivedCues: Array<{ cue: AudioCuePayload; offset: number }> = [];
    adapter.setAudioCueHandler((cue, offset) => receivedCues.push({ cue, offset }));

    await adapter.createRoom({ isPlayer: true, username: 'An' });

    const fakeServerNow = Date.now() + 250;
    fake.trigger('timer:snapshot', {
      timerType: 'NIGHT',
      endsAt: fakeServerNow + 10000,
      serverNow: fakeServerNow,
    } as unknown as TimerSnapshotPayload);

    const cue: AudioCuePayload = {
      seq: 7,
      audioKey: 'wolf_pack',
      variationIndex: 1,
      playAtServerMs: fakeServerNow + 200,
      mode: 'turn',
    };
    fake.trigger('audio:cue', cue);

    expect(receivedCues.length).toBe(1);
    expect(receivedCues[0].cue).toEqual(cue);
    expect(Math.abs(receivedCues[0].offset - 250)).toBeLessThan(50);

    await adapter.confirmWolfPackFinal();
    await adapter.hostSetLobbyLocked(true);

    const wolfConfirmCall = fake.emitted.find((e) => e.event === 'night:wolfFinalConfirm');
    const lockCall = fake.emitted.find((e) => e.event === 'host:setLobbyLocked');
    expect(wolfConfirmCall?.payload).toEqual({ roomCode: '3333', token: 'host-tok-3' });
    expect(lockCall?.payload).toEqual({
      roomCode: '3333',
      token: 'host-tok-3',
      locked: true,
    });
  });

  it('batches consecutive snapshot events in a single microtask notification while keeping getState synchronous', async () => {
    const fake = createFakeSocket();
    fake.setAckHandler((event, _payload, ack) => {
      if (event === 'room:create') {
        ack?.({
          ok: true,
          data: { roomCode: '4444', hostToken: 'host-tok-4', playerId: 'p_1' },
        });
      } else {
        ack?.({ ok: true, data: {} });
      }
    });

    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fake.socket,
    });
    await adapter.createRoom({ isPlayer: true, username: 'Host' });

    let notifyCount = 0;
    adapter.subscribe(() => {
      notifyCount += 1;
    });
    // Initial subscribe callback fires once
    expect(notifyCount).toBe(1);

    fake.trigger('room:publicSnapshot', {
      roomCode: '4444',
      phase: 'NIGHT',
      players: [],
      settings: {},
    } as unknown as PublicRoomView);
    fake.trigger('timer:snapshot', {
      timerType: 'NIGHT',
      endsAt: Date.now() + 5000,
    } as unknown as TimerSnapshotPayload);
    fake.trigger('room:hostSnapshot', {
      publicRoom: { roomCode: '4444', phase: 'NIGHT', players: [], settings: {} },
    } as unknown as HostBoardView);
    fake.trigger('room:playerSnapshot', {
      playerId: 'p_1',
      seatIndex: 0,
    } as unknown as PlayerPrivateView);

    // Synchronous reads reflect latest state immediately, while listeners have not fired yet
    expect(adapter.getState().publicView?.phase).toBe('NIGHT');
    expect(adapter.getState().timerSnapshot).not.toBeNull();
    expect(adapter.getState().hostView).not.toBeNull();
    expect(adapter.getState().privateView?.playerId).toBe('p_1');
    expect(notifyCount).toBe(1);

    // After microtask flush, listeners are notified exactly once
    await Promise.resolve();
    expect(notifyCount).toBe(2);
  });

  it('coalesces concurrent resumeSessionWithResult calls into a single flight', async () => {
    const fake = createFakeSocket();
    let resumeAck: ((res: unknown) => void) | undefined;
    let resumeCalls = 0;

    fake.setAckHandler((event, _payload, ack) => {
      if (event === 'room:resume') {
        resumeCalls += 1;
        resumeAck = ack;
      } else {
        ack?.({ ok: true, data: {} });
      }
    });

    memory.api.setItem(
      'werewolf_socket_session',
      JSON.stringify({
        roomCode: '5555',
        token: 'tok-5',
        isHost: false,
        hostMode: 'CENTER_BOARD',
        playerId: 'p_5',
        lastPhase: 'NIGHT',
        savedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      })
    );

    const adapter = new SocketAdapter('http://localhost:3001', {
      socketFactory: () => fake.socket,
    });

    const p1 = adapter.resumeSessionWithResult();
    const p2 = adapter.resumeSessionWithResult();
    expect(resumeCalls).toBe(1);

    resumeAck?.({ ok: true, data: { isHost: false, playerId: 'p_5' } });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual({ ok: true });
    expect(r2).toEqual({ ok: true });
  });
});
