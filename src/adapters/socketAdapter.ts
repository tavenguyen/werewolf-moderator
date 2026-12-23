import { io, type Socket } from 'socket.io-client';
import type {
  CreateRoomOptions,
  GameSessionAdapter,
  GameSessionState,
  HostMode,
  NightActionInput,
  ResumeFailureReason,
  ResumeSessionResult,
} from './types';
import type {
  ClientCreateRoomPayload,
  ClientDayVotePayload,
  ClientEmergencyEliminatePayload,
  ClientHostControlPayload,
  ClientHunterShotPayload,
  ClientIssueReclaimTicketPayload,
  ClientJoinRoomPayload,
  ClientLastEchoSubmitPayload,
  ClientMayorElectPayload,
  ClientMayorTransferPayload,
  ClientNightActionPayload,
  ClientPriestActionPayload,
  ClientReclaimSeatPayload,
  ClientResumePayload,
  ClientRevealConfirmPayload,
  ClientSeanceAnswerPayload,
  ClientSeancePickQuestionPayload,
  ClientSkipSpecialPhasePayload,
  ClientStartGamePayload,
  ClientUpdateSettingsPayload,
  HostBoardView,
  PlayerPrivateView,
  PostGameView,
  PresenceUpdatePayload,
  PublicRoomView,
  ServerResponse,
  TimerSnapshotPayload,
} from '../server/types';
import type { GamePhase, PlayerId, RoomSettings, SeanceQuestionId } from '../engine/types';
import type { AudioCuePayload } from '../audio/audioController';
import type { RecoverableSessionSummary } from './localEngineAdapter';

const STORAGE_KEY = 'werewolf_socket_session';
const ONLINE_SESSION_TTL_MS = 3 * 60 * 60 * 1000; // 3 giờ cho ván đang chơi dở (khớp ROOM_IDLE_TIMEOUT_MS)
const ONLINE_LOBBY_TTL_MS = 30 * 60 * 1000; // 30 phút cho sảnh chờ chưa bắt đầu
const AUTO_RESUME_IMMEDIATE_MS = 10 * 60 * 1000; // 10 phút (khớp ngưỡng AFK 10p)
const JOIN_CREATE_TIMEOUT_MS = 40000; // 40s hỗ trợ cold-start Render

class AdapterAckError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AdapterAckError';
    this.code = code;
  }
}

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface StoredSession {
  roomCode: string;
  token: string;
  isHost: boolean;
  hostMode: HostMode;
  playerId?: PlayerId;
  mySeatIndex?: number;
  lastPhase?: GamePhase;
  savedAt?: number;
  expiresAt?: number;
}

function parseOnlineCount(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return null;
  }
  const val = (payload as Record<string, unknown>).onlineCount;
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 ? val : null;
}

export class SocketAdapter implements GameSessionAdapter {
  private socket: Socket | null = null;
  private serverUrl: string;
  private resumeTimeoutMs: number;
  private requestTimeoutMs: number;
  private socketFactory?: (url: string) => Socket;
  private state: GameSessionState;
  private listeners: Set<(state: GameSessionState) => void> = new Set();
  private token: string | null = null;
  private pendingRoomCode: string | null = null;
  private pendingJoinOrCreate = false;
  private sessionEpoch = 0;
  private isSelfClosingRoom = false;
  private lifecycleCleanup: (() => void) | null = null;
  private audioCueCallback: ((cue: AudioCuePayload, serverClockOffsetMs: number) => void) | null =
    null;
  private hostTransferredCallback: ((isNowHost: boolean) => void) | null = null;
  private activeResumePromise: Promise<ResumeSessionResult> | null = null;
  private lastAutoResumeAt = 0;
  private static readonly AUTO_RESUME_COOLDOWN_MS = 1500;
  private pendingSnapshotPatch: Partial<GameSessionState> | null = null;
  private snapshotFlushScheduled = false;

  constructor(
    serverUrl?: string,
    options?: {
      resumeTimeoutMs?: number;
      requestTimeoutMs?: number;
      socketFactory?: (url: string) => Socket;
    }
  ) {
    this.resumeTimeoutMs = options?.resumeTimeoutMs ?? JOIN_CREATE_TIMEOUT_MS;
    this.requestTimeoutMs = options?.requestTimeoutMs ?? JOIN_CREATE_TIMEOUT_MS;
    this.socketFactory = options?.socketFactory;
    if (serverUrl) {
      this.serverUrl = serverUrl;
    } else if (typeof window !== 'undefined') {
      const envUrl = (import.meta as unknown as { env?: { VITE_SERVER_URL?: string } }).env?.VITE_SERVER_URL;
      if (envUrl) {
        this.serverUrl = envUrl;
      } else {
        // Mặc định kết nối cùng origin (trực tiếp qua Vite dev server plugin hoặc reverse proxy)
        this.serverUrl = window.location.origin;
      }
    } else {
      this.serverUrl = 'http://localhost:3001';
    }

    this.state = {
      roomCode: '',
      deviceMode: 'MULTI_DEVICE',
      hostMode: 'CENTER_BOARD',
      isHost: false,
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      serverClockOffsetMs: 0,
      onlineCount: null,
      isConnected: false,
      isConnecting: false,
      error: null,
      roomClosedNotice: null,
      hostTransferredNotice: null,
    };
  }

  public setAudioCueHandler(
    handler: ((cue: AudioCuePayload, serverClockOffsetMs: number) => void) | null
  ): void {
    this.audioCueCallback = handler;
  }

  public setHostTransferredHandler(handler: ((isNowHost: boolean) => void) | null): void {
    this.hostTransferredCallback = handler;
  }

  public getState(): GameSessionState {
    return this.state;
  }

  public subscribe(listener: (state: GameSessionState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // ignore listener errors
      }
    }
  }

  private clearPendingSnapshotFlush(): void {
    this.pendingSnapshotPatch = null;
    this.snapshotFlushScheduled = false;
  }

  private updateState(partial: Partial<GameSessionState>): void {
    this.clearPendingSnapshotFlush();
    this.state = { ...this.state, ...partial };
    this.notifyListeners();
  }

  private queueSnapshotState(partial: Partial<GameSessionState>): void {
    this.pendingSnapshotPatch = { ...(this.pendingSnapshotPatch ?? {}), ...partial };
    this.state = { ...this.state, ...partial };
    if (this.snapshotFlushScheduled) {
      return;
    }
    this.snapshotFlushScheduled = true;
    const flush = () => {
      if (!this.snapshotFlushScheduled) return;
      this.snapshotFlushScheduled = false;
      this.pendingSnapshotPatch = null;
      this.notifyListeners();
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(flush);
    } else {
      void Promise.resolve().then(flush);
    }
  }

  private triggerAutoResume(): void {
    if (!this.state.roomCode && !this.hasRecoverableSession()) {
      return;
    }
    const now = Date.now();
    if (now - this.lastAutoResumeAt < SocketAdapter.AUTO_RESUME_COOLDOWN_MS) {
      return;
    }
    if (this.activeResumePromise) {
      return;
    }
    this.lastAutoResumeAt = now;
    void this.resumeSessionWithResult().catch(() => {
      // ignore silent re-sync error
    });
  }

  private ensureSocket(): Socket {
    if (this.socket) {
      return this.socket;
    }

    this.updateState({ isConnecting: true });

    this.socket = this.socketFactory
      ? this.socketFactory(this.serverUrl)
      : io(this.serverUrl, {
          autoConnect: true,
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000,
          randomizationFactor: 0.5,
          transports: ['polling', 'websocket'],
        });

    this.attachLifecycleListeners();

    this.socket.on('connect', () => {
      const hadActiveSession = Boolean(this.state.roomCode && this.hasRecoverableSession());
      this.updateState({ isConnected: true, isConnecting: false, error: null });
      // Chỉ tự động khôi phục phiên (resume) khi adapter đã có phiên phòng hoạt động trước khi rớt mạng
      if (hadActiveSession) {
        this.triggerAutoResume();
      }
    });

    this.socket.on('disconnect', (reason?: string) => {
      this.updateState({ isConnected: false, isConnecting: false, onlineCount: null });
      if (
        reason === 'io server disconnect' &&
        (this.state.roomCode || this.hasRecoverableSession())
      ) {
        this.socket?.connect();
      }
    });

    this.socket.on('connect_error', (err) => {
      this.updateState({
        isConnected: false,
        isConnecting: false,
        onlineCount: null,
        error: { code: 'CONNECT_ERROR', message: `Không thể kết nối máy chủ: ${err.message}` },
      });
    });

    this.socket.on('presence:update', (payload: unknown) => {
      const count = parseOnlineCount(payload);
      if (count !== null) {
        this.updateState({ onlineCount: count });
      }
    });

    // Projections
    this.socket.on('room:publicSnapshot', (view: PublicRoomView) => {
      if (this.shouldIgnoreRoomEvent(view.roomCode)) return;
      this.syncStoredSessionPhase(view.phase);
      const clockOffsetPatch =
        typeof view.serverNow === 'number' && Number.isFinite(view.serverNow)
          ? { serverClockOffsetMs: view.serverNow - Date.now() }
          : {};
      if (view.phase === 'LOBBY') {
        this.queueSnapshotState({
          publicView: view,
          roomCode: view.roomCode,
          postGameView: null,
          privateView: null,
          ...clockOffsetPatch,
        });
      } else {
        this.queueSnapshotState({ publicView: view, roomCode: view.roomCode, ...clockOffsetPatch });
      }
    });

    this.socket.on('timer:snapshot', (snapshot: TimerSnapshotPayload) => {
      if (this.shouldIgnoreRoomEvent()) return;
      const clockOffsetPatch =
        typeof snapshot.serverNow === 'number' && Number.isFinite(snapshot.serverNow)
          ? { serverClockOffsetMs: snapshot.serverNow - Date.now() }
          : {};
      this.queueSnapshotState({ timerSnapshot: snapshot, ...clockOffsetPatch });
    });

    this.socket.on('room:hostSnapshot', (hostView: HostBoardView) => {
      if (this.shouldIgnoreRoomEvent(hostView.publicRoom?.roomCode)) return;
      this.queueSnapshotState({ hostView });
    });

    this.socket.on('room:playerSnapshot', (privateView: PlayerPrivateView) => {
      // Cho phép snapshot về trước ack của createRoom/joinRoom/resumeSession/reclaimSeat
      if (
        !this.state.roomCode &&
        !this.token &&
        !this.pendingRoomCode &&
        !this.pendingJoinOrCreate
      ) {
        return;
      }
      this.queueSnapshotState({
        privateView,
        playerId: privateView.playerId,
        mySeatIndex: privateView.seatIndex,
      });
    });

    this.socket.on('room:closed', (payload?: { message?: string }) => {
      const wasSelfClosing = this.isSelfClosingRoom;
      this.isSelfClosingRoom = false;
      this.sessionEpoch += 1;
      this.clearStoredSession();
      this.token = null;
      this.pendingRoomCode = null;
      this.pendingJoinOrCreate = false;
      this.updateState({
        roomCode: '',
        playerId: undefined,
        mySeatIndex: undefined,
        isHost: false,
        hostMode: 'CENTER_BOARD',
        publicView: null,
        hostView: null,
        privateView: null,
        postGameView: null,
        timerSnapshot: null,
        hostTransferredNotice: null,
        error: null,
        roomClosedNotice: wasSelfClosing
          ? null
          : payload?.message || 'Quản trò đã đóng phòng.',
      });
    });

    this.socket.on('room:kicked', (payload?: { reason?: string; message?: string }) => {
      this.sessionEpoch += 1;
      this.clearStoredSession();
      this.token = null;
      this.pendingRoomCode = null;
      this.pendingJoinOrCreate = false;
      this.updateState({
        roomCode: '',
        playerId: undefined,
        mySeatIndex: undefined,
        isHost: false,
        hostMode: 'CENTER_BOARD',
        publicView: null,
        hostView: null,
        privateView: null,
        postGameView: null,
        timerSnapshot: null,
        hostTransferredNotice: null,
        error: null,
        roomClosedNotice: payload?.message || 'Bạn đã bị Quản trò xóa khỏi phòng.',
      });
    });

    this.socket.on(
      'room:hostTransferred',
      (payload?: {
        newHostPlayerId: PlayerId;
        newHostName: string;
        previousHostWasPlayer: boolean;
      }) => {
        if (!payload || !payload.newHostPlayerId) return;
        if (this.shouldIgnoreRoomEvent()) return;

        if (payload.newHostPlayerId === this.state.playerId) {
          const existing = this.getStoredSession();
          if (existing) {
            this.saveSession({ ...existing, isHost: true, hostMode: 'PLAYER_HOST' });
          }
          this.updateState({
            isHost: true,
            hostMode: 'PLAYER_HOST',
            hostTransferredNotice: {
              newHostPlayerId: payload.newHostPlayerId,
              newHostName: payload.newHostName,
              message: 'Bạn đã trở thành Quản trò của phòng!',
            },
          });
          this.hostTransferredCallback?.(true);
        } else if (this.state.isHost) {
          const existing = this.getStoredSession();
          if (existing) {
            this.saveSession({ ...existing, isHost: false });
          }
          this.updateState({
            isHost: false,
            hostView: null,
          });
          this.hostTransferredCallback?.(false);
        }
      }
    );

    this.socket.on('audio:cue', (cue: AudioCuePayload) => {
      if (!cue || this.shouldIgnoreRoomEvent()) return;
      this.audioCueCallback?.(cue, this.state.serverClockOffsetMs ?? 0);
    });

    this.socket.on('game:postGame', (postGameView: PostGameView) => {
      if (this.shouldIgnoreRoomEvent()) return;
      this.updateState({ postGameView });
    });

    return this.socket;
  }

  private shouldIgnoreRoomEvent(payloadRoomCode?: string): boolean {
    if (this.pendingJoinOrCreate) {
      return false;
    }
    const activeRoomCode = this.pendingRoomCode || this.state.roomCode;
    if (!this.token && !activeRoomCode) {
      return true;
    }
    if (payloadRoomCode && activeRoomCode && payloadRoomCode !== activeRoomCode) {
      return true;
    }
    return false;
  }

  private attachLifecycleListeners(): void {
    if (
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      this.lifecycleCleanup !== null
    ) {
      return;
    }

    const handleResumeTrigger = () => {
      if (!this.state.roomCode && !this.hasRecoverableSession()) {
        return;
      }
      if (!this.socket || this.socket.disconnected) {
        if (this.socket) {
          this.socket.connect();
        }
        return;
      }
      if (this.socket.connected && this.state.roomCode && this.token) {
        this.triggerAutoResume();
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleResumeTrigger();
      }
    };

    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted || document.visibilityState === 'visible') {
        handleResumeTrigger();
      }
    };

    const onOnline = () => {
      handleResumeTrigger();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);

    this.lifecycleCleanup = () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
    };
  }

  public destroy(): void {
    if (this.lifecycleCleanup) {
      this.lifecycleCleanup();
      this.lifecycleCleanup = null;
    }
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  public connectPresence(): void {
    const socket = this.ensureSocket();
    if (socket.disconnected) {
      socket.connect();
    }
    if (socket.connected && this.state.onlineCount === null) {
      socket.emit('presence:get', (res: ServerResponse<PresenceUpdatePayload>) => {
        if (res?.ok) {
          const count = parseOnlineCount(res.data);
          if (count !== null) {
            this.updateState({ onlineCount: count });
          }
        }
      });
    }
  }

  private isEpochActive(expectedEpoch?: number): boolean {
    return expectedEpoch === undefined || expectedEpoch === this.sessionEpoch;
  }

  private async emitWithAck<T>(
    event: string,
    payload: unknown,
    timeoutMs = 15000,
    onProgress?: (msg: string) => void,
    expectedEpoch?: number
  ): Promise<T> {
    const socket = this.ensureSocket();

    // Nếu socket chưa kết nối, chờ kết nối với thông báo tiến trình (hỗ trợ cold-start Render)
    // Không reject ngay ở connect_error thoáng qua để Socket.IO tự retry đến hết timeoutMs
    if (!socket.connected) {
      if (socket.disconnected) {
        socket.connect();
      }
      await new Promise<void>((resolve, reject) => {
        const progressiveTimer: ReturnType<typeof setTimeout> | null =
          timeoutMs > 3200
            ? setTimeout(() => {
                const msg = 'Đang đánh thức máy chủ, vui lòng đợi trong giây lát...';
                if (this.isEpochActive(expectedEpoch)) {
                  this.updateState({ error: { code: 'COLD_START_WAKING', message: msg } });
                }
                onProgress?.(msg);
              }, 3200)
            : null;

        const connectTimer = setTimeout(() => {
          if (progressiveTimer) clearTimeout(progressiveTimer);
          socket.off('connect', onConnect);
          const errMsg = 'Không thể kết nối đến máy chủ. Vui lòng thử lại sau vài giây.';
          if (this.isEpochActive(expectedEpoch)) {
            this.updateState({
              isConnecting: false,
              error: { code: 'CONNECT_TIMEOUT', message: errMsg },
            });
          }
          reject(new AdapterAckError('CONNECT_TIMEOUT', errMsg));
        }, timeoutMs);

        const onConnect = () => {
          if (progressiveTimer) clearTimeout(progressiveTimer);
          clearTimeout(connectTimer);
          if (this.isEpochActive(expectedEpoch)) {
            this.updateState({ isConnecting: false, error: null });
          }
          resolve();
        };

        socket.once('connect', onConnect);
      });
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const progressiveAckTimer: ReturnType<typeof setTimeout> | null =
        timeoutMs > 3200
          ? setTimeout(() => {
              if (settled) return;
              const msg = 'Đang đánh thức máy chủ, vui lòng đợi trong giây lát...';
              if (this.isEpochActive(expectedEpoch)) {
                this.updateState({ error: { code: 'COLD_START_WAKING', message: msg } });
              }
              onProgress?.(msg);
            }, 3200)
          : null;

      const ackTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          if (progressiveAckTimer) clearTimeout(progressiveAckTimer);
          const errMsg = 'Máy chủ chưa phản hồi. Vui lòng thử lại.';
          if (this.isEpochActive(expectedEpoch)) {
            this.updateState({
              isConnecting: false,
              error: { code: 'TIMEOUT', message: errMsg },
            });
          }
          reject(new AdapterAckError('TIMEOUT', errMsg));
        }
      }, timeoutMs);

      socket.emit(event, payload, (res: ServerResponse<T>) => {
        if (settled) return;
        settled = true;
        clearTimeout(ackTimer);
        if (progressiveAckTimer) clearTimeout(progressiveAckTimer);

        if (!res) {
          const errMsg = 'Máy chủ không phản hồi';
          if (this.isEpochActive(expectedEpoch)) {
            this.updateState({ error: { code: 'NO_RESPONSE', message: errMsg } });
          }
          reject(new AdapterAckError('NO_RESPONSE', errMsg));
          return;
        }
        if (res.ok) {
          resolve(res.data);
        } else {
          if (this.isEpochActive(expectedEpoch)) {
            this.updateState({ error: { code: res.error.code, message: res.error.message } });
          }
          reject(new AdapterAckError(res.error.code, res.error.message));
        }
      });
    });
  }

  private saveSession(session: StoredSession): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const now = Date.now();
      const phase = session.lastPhase ?? 'LOBBY';
      const ttlMs = phase === 'LOBBY' ? ONLINE_LOBBY_TTL_MS : ONLINE_SESSION_TTL_MS;
      const withExpiry: StoredSession = {
        ...session,
        lastPhase: phase,
        savedAt: now,
        expiresAt: now + ttlMs,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(withExpiry));
    } catch {
      // ignore storage error
    }
  }

  private syncStoredSessionPhase(phase: GamePhase): void {
    if (phase === 'GAME_OVER') {
      this.clearStoredSession();
      return;
    }
    const existing = this.getStoredSession();
    if (!existing) return;
    this.saveSession({ ...existing, lastPhase: phase });
  }

  public clearStoredSession(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  public getStoredSession(): StoredSession | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (!data) return null;
      const session = JSON.parse(data) as StoredSession;
      if (
        session.lastPhase === 'GAME_OVER' ||
        (session.expiresAt && Date.now() > session.expiresAt)
      ) {
        this.clearStoredSession();
        return null;
      }
      return session;
    } catch {
      return null;
    }
  }

  public getRecoverableSessionSummary(): RecoverableSessionSummary | null {
    const session = this.getStoredSession();
    if (!session || !session.roomCode || !session.token) return null;
    const savedAt = typeof session.savedAt === 'number' ? session.savedAt : Date.now();
    return {
      roomCode: session.roomCode,
      phase: session.lastPhase ?? 'LOBBY',
      savedAt,
      isStale: Date.now() - savedAt > AUTO_RESUME_IMMEDIATE_MS,
    };
  }

  public hasRecoverableSession(): boolean {
    const session = this.getStoredSession();
    return Boolean(session && session.roomCode && session.token);
  }

  public async createRoom(options: CreateRoomOptions): Promise<{ roomCode: string }> {
    const epoch = ++this.sessionEpoch;
    this.ensureSocket();
    const payload: ClientCreateRoomPayload = {
      isPlayer: options.isPlayer,
      username: options.username,
      clientRequestId: generateRequestId(),
    };

    interface CreateResponse {
      roomCode: string;
      hostToken: string;
      playerId?: PlayerId;
      playerToken?: string;
    }

    this.pendingJoinOrCreate = true;
    this.updateState({
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      error: null,
    });
    let data: CreateResponse;
    try {
      data = await this.emitWithAck<CreateResponse>(
        'room:create',
        payload,
        this.requestTimeoutMs,
        undefined,
        epoch
      );
    } finally {
      if (epoch === this.sessionEpoch) {
        this.pendingJoinOrCreate = false;
      }
    }

    if (epoch !== this.sessionEpoch) {
      return { roomCode: data.roomCode };
    }

    this.token = data.hostToken;
    const hostMode: HostMode = options.isPlayer ? 'PLAYER_HOST' : 'CENTER_BOARD';

    this.updateState({
      roomCode: data.roomCode,
      isHost: true,
      hostMode,
      playerId: data.playerId,
      mySeatIndex: options.isPlayer ? 0 : undefined,
      deviceMode: 'MULTI_DEVICE',
      error: null,
      roomClosedNotice: null,
      hostTransferredNotice: null,
    });

    this.saveSession({
      roomCode: data.roomCode,
      token: data.hostToken,
      isHost: true,
      hostMode,
      playerId: data.playerId,
      mySeatIndex: options.isPlayer ? 0 : undefined,
    });

    return { roomCode: data.roomCode };
  }

  public async joinRoom(
    roomCode: string,
    username: string
  ): Promise<{ playerId: PlayerId; seatIndex: number }> {
    const cleanRoomCode = roomCode.trim();
    const epoch = ++this.sessionEpoch;
    this.ensureSocket();
    const payload: ClientJoinRoomPayload = {
      roomCode: cleanRoomCode,
      username,
      clientRequestId: generateRequestId(),
    };

    interface JoinResponse {
      playerId: PlayerId;
      playerToken: string;
      seatIndex: number;
    }

    this.pendingRoomCode = cleanRoomCode;
    this.updateState({
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      error: null,
    });
    let data: JoinResponse;
    try {
      data = await this.emitWithAck<JoinResponse>(
        'room:join',
        payload,
        this.requestTimeoutMs,
        undefined,
        epoch
      );
    } finally {
      if (epoch === this.sessionEpoch) {
        this.pendingRoomCode = null;
      }
    }

    if (epoch !== this.sessionEpoch) {
      return { playerId: data.playerId, seatIndex: data.seatIndex };
    }

    this.token = data.playerToken;

    this.updateState({
      roomCode: cleanRoomCode,
      isHost: false,
      hostMode: 'CENTER_BOARD',
      playerId: data.playerId,
      mySeatIndex: data.seatIndex,
      deviceMode: 'MULTI_DEVICE',
      error: null,
      roomClosedNotice: null,
      hostTransferredNotice: null,
    });

    this.saveSession({
      roomCode: cleanRoomCode,
      token: data.playerToken,
      isHost: false,
      hostMode: 'CENTER_BOARD',
      playerId: data.playerId,
      mySeatIndex: data.seatIndex,
    });

    return { playerId: data.playerId, seatIndex: data.seatIndex };
  }

  public async resumeSession(): Promise<boolean> {
    const result = await this.resumeSessionWithResult();
    return result.ok;
  }

  public async resumeSessionWithResult(): Promise<ResumeSessionResult> {
    if (this.activeResumePromise) {
      return this.activeResumePromise;
    }
    const promise = this.runResumeSessionWithResult().finally(() => {
      if (this.activeResumePromise === promise) {
        this.activeResumePromise = null;
      }
    });
    this.activeResumePromise = promise;
    return promise;
  }

  private async runResumeSessionWithResult(): Promise<ResumeSessionResult> {
    const myEpoch = this.sessionEpoch;
    const saved = this.getStoredSession();
    if (!saved || !saved.roomCode || !saved.token) {
      return { ok: false, reason: 'NO_SESSION' };
    }

    this.ensureSocket();

    const payload: ClientResumePayload = {
      roomCode: saved.roomCode,
      token: saved.token,
    };

    interface ResumeResponse {
      isHost: boolean;
      isPlayer?: boolean;
      playerId?: PlayerId;
    }

    this.pendingRoomCode = saved.roomCode;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const data = await Promise.race([
        this.emitWithAck<ResumeResponse>(
          'room:resume',
          payload,
          this.resumeTimeoutMs,
          undefined,
          myEpoch
        ),
        new Promise<never>((_, reject) => {
          fallbackTimer = setTimeout(() => {
            reject(new AdapterAckError('TIMEOUT', 'Máy chủ chưa phản hồi. Vui lòng thử lại.'));
          }, this.resumeTimeoutMs);
        }),
      ]);
      if (myEpoch !== this.sessionEpoch) {
        return { ok: false, reason: 'CANCELLED' };
      }
      this.token = saved.token;
      const nextPlayerId = data.playerId ?? saved.playerId;
      this.updateState({
        roomCode: saved.roomCode,
        isHost: data.isHost,
        hostMode: saved.hostMode,
        playerId: nextPlayerId,
        mySeatIndex: saved.mySeatIndex,
        deviceMode: 'MULTI_DEVICE',
        isConnecting: false,
        error: null,
      });
      this.saveSession({
        ...saved,
        isHost: data.isHost,
        playerId: nextPlayerId,
      });
      return { ok: true };
    } catch (err: unknown) {
      if (myEpoch !== this.sessionEpoch) {
        return { ok: false, reason: 'CANCELLED' };
      }
      const errorCode = err instanceof AdapterAckError ? err.code : '';
      let reason: ResumeFailureReason = 'UNKNOWN';
      if (errorCode === 'ROOM_NOT_FOUND') {
        reason = 'ROOM_NOT_FOUND';
        this.clearStoredSession();
      } else if (errorCode === 'INVALID_TOKEN') {
        reason = 'INVALID_TOKEN';
        this.clearStoredSession();
      } else if (errorCode === 'TIMEOUT' || errorCode === 'CONNECT_TIMEOUT') {
        reason = 'TIMEOUT';
      } else if (errorCode === 'CONNECT_ERROR' || errorCode === 'NO_RESPONSE') {
        reason = 'NETWORK';
      }
      this.updateState({ isConnecting: false });
      return {
        ok: false,
        reason,
        message: err instanceof Error ? err.message : undefined,
      };
    } finally {
      if (myEpoch === this.sessionEpoch) {
        this.pendingRoomCode = null;
      }
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
      }
    }
  }

  public async issueReclaimTicket(
    targetPlayerId: PlayerId
  ): Promise<{ ticket: string; expiresAt: number }> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientIssueReclaimTicketPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    };
    return this.emitWithAck<{ ticket: string; expiresAt: number }>(
      'host:issueReclaimTicket',
      payload
    );
  }

  public async reclaimSeat(
    roomCode: string,
    ticket: string
  ): Promise<{ playerId: PlayerId; seatIndex: number; name: string }> {
    const cleanRoomCode = roomCode.trim();
    const epoch = ++this.sessionEpoch;
    this.ensureSocket();
    const payload: ClientReclaimSeatPayload = {
      roomCode: cleanRoomCode,
      ticket: ticket.trim(),
    };

    interface ReclaimResponse {
      playerId: PlayerId;
      playerToken: string;
      seatIndex: number;
      name: string;
    }

    this.pendingRoomCode = cleanRoomCode;
    this.updateState({
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      error: null,
    });
    let data: ReclaimResponse;
    try {
      data = await this.emitWithAck<ReclaimResponse>(
        'room:reclaim',
        payload,
        this.requestTimeoutMs,
        undefined,
        epoch
      );
    } finally {
      if (epoch === this.sessionEpoch) {
        this.pendingRoomCode = null;
      }
    }

    if (epoch !== this.sessionEpoch) {
      return { playerId: data.playerId, seatIndex: data.seatIndex, name: data.name };
    }

    this.token = data.playerToken;
    this.updateState({
      roomCode: cleanRoomCode,
      isHost: false,
      hostMode: 'CENTER_BOARD',
      playerId: data.playerId,
      mySeatIndex: data.seatIndex,
      deviceMode: 'MULTI_DEVICE',
      error: null,
      roomClosedNotice: null,
      hostTransferredNotice: null,
    });

    this.saveSession({
      roomCode: cleanRoomCode,
      token: data.playerToken,
      isHost: false,
      hostMode: 'CENTER_BOARD',
      playerId: data.playerId,
      mySeatIndex: data.seatIndex,
    });

    return {
      playerId: data.playerId,
      seatIndex: data.seatIndex,
      name: data.name,
    };
  }

  public async leaveRoom(): Promise<void> {
    this.sessionEpoch += 1;
    const roomCode = this.state.roomCode;
    const token = this.token;
    this.clearStoredSession();
    this.token = null;
    this.pendingRoomCode = null;
    this.pendingJoinOrCreate = false;
    if (roomCode && token) {
      try {
        await this.emitWithAck('room:leave', {
          roomCode,
          token,
        });
      } catch {
        // ignore
      }
    }

    this.updateState({
      roomCode: '',
      isHost: false,
      hostMode: 'CENTER_BOARD',
      playerId: undefined,
      mySeatIndex: undefined,
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      error: null,
      roomClosedNotice: null,
      hostTransferredNotice: null,
    });
  }

  public clearRoomClosedNotice(): void {
    this.updateState({ roomClosedNotice: null });
  }

  public clearHostTransferredNotice(): void {
    this.updateState({ hostTransferredNotice: null });
  }

  public async updateSettings(settings: Partial<RoomSettings>): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientUpdateSettingsPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      settings,
    };
    await this.emitWithAck('lobby:updateSettings', payload);
  }

  public async startGame(customRoleIds?: string[]): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientStartGamePayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      customRoleIds,
    };
    await this.emitWithAck('lobby:start', payload);
  }

  public async confirmRoleReveal(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientRevealConfirmPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('reveal:confirm', payload);
  }

  public async startFirstNight(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:startFirstNight', payload);
  }

  public async sendNightAction(roleId: string, action: NightActionInput): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientNightActionPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      roleId,
      action,
    };
    await this.emitWithAck('night:action', payload);
  }

  public async sendWolfDraft(targetPlayerId: PlayerId | null): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    await this.emitWithAck('night:wolfDraft', {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    });
  }

  public async confirmWolfPackFinal(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    await this.emitWithAck('night:wolfFinalConfirm', {
      roomCode: this.state.roomCode,
      token: this.token,
    });
  }

  public async sendDayVote(targetPlayerId: PlayerId | null): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientDayVotePayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    };
    await this.emitWithAck('day:vote', payload);
  }

  public async sendPriestAction(
    targetPlayerId: PlayerId
  ): Promise<{ hitWolf: boolean; killedPlayerId: PlayerId }> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientPriestActionPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    };
    return this.emitWithAck<{ hitWolf: boolean; killedPlayerId: PlayerId }>(
      'day:priestAction',
      payload
    );
  }

  public async sendHunterShot(targetPlayerId: PlayerId | null): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHunterShotPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    };
    await this.emitWithAck('hunter:shot', payload);
  }

  public async sendMayorTransfer(successorPlayerId: PlayerId | null): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientMayorTransferPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      successorPlayerId,
    };
    await this.emitWithAck('mayor:transfer', payload);
  }

  public async sendMayorElect(candidateId: PlayerId | null): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientMayorElectPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      candidateId,
    };
    await this.emitWithAck('mayor:elect', payload);
  }

  public async sendSeancePickQuestion(questionId: SeanceQuestionId): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientSeancePickQuestionPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      questionId,
    };
    await this.emitWithAck('seance:pickQuestion', payload);
  }

  public async sendSeanceAnswer(answer: 'YES' | 'NO'): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientSeanceAnswerPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      answer,
    };
    await this.emitWithAck('seance:answer', payload);
  }

  public async sendLastEchoTarget(targetPlayerId: PlayerId | null): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientLastEchoSubmitPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    };
    await this.emitWithAck('lunar:submitLastEcho', payload);
  }

  public async sendRetributionPickTarget(targetPlayerId: PlayerId): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    await this.emitWithAck('lunar:retributionPickTarget', {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    });
  }

  public async sendRetributionGuarantee(_guarantorPlayerId?: PlayerId): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    await this.emitWithAck('lunar:retributionGuarantee', {
      roomCode: this.state.roomCode,
      token: this.token,
    });
  }

  public async sendNightmarePoint(targetPlayerId: PlayerId | null): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    await this.emitWithAck('lunar:nightmarePoint', {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    });
  }

  public async finalizePublicVote(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('day:finalizePublicVote', payload);
  }

  public async hostPause(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:pause', payload);
  }

  public async hostResume(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:resume', payload);
  }

  public async hostExtendTime(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:extendTime', payload);
  }

  public async hostUnlockVote(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:unlockVote', payload);
  }

  public async hostSkipNightTurn(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:skipNightTurn', payload);
  }

  public async hostSkipSpecialPhase(params: {
    expectedPhase: GamePhase;
    expectedActorId?: PlayerId | null;
  }): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientSkipSpecialPhasePayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      expectedPhase: params.expectedPhase,
      expectedActorId: params.expectedActorId,
    };
    await this.emitWithAck('host:skipSpecialPhase', payload);
  }

  public async hostEmergencyEliminate(targetPlayerId: PlayerId): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientEmergencyEliminatePayload = {
      roomCode: this.state.roomCode,
      token: this.token,
      targetPlayerId,
    };
    await this.emitWithAck('host:emergencyEliminate', payload);
  }

  public async hostRematch(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:rematch', payload);
  }

  public async abortGameToLobby(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:abort_to_lobby', payload);
  }

  public async proceedToNextNight(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:proceedToNextNight', payload);
  }

  public async endGameToSummary(): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };
    await this.emitWithAck('host:end_to_summary', payload);
  }

  public async hostSetLobbyLocked(locked: boolean): Promise<void> {
    if (!this.token) throw new Error('Chưa xác thực');
    await this.emitWithAck('host:setLobbyLocked', {
      roomCode: this.state.roomCode,
      token: this.token,
      locked,
    });
  }

  public async hostCloseRoom(): Promise<void> {
    if (!this.token || !this.state.roomCode) {
      this.sessionEpoch += 1;
      this.clearStoredSession();
      this.token = null;
      this.updateState({
        roomCode: '',
        playerId: undefined,
        mySeatIndex: undefined,
        isHost: false,
        publicView: null,
        privateView: null,
        hostView: null,
        postGameView: null,
        timerSnapshot: null,
        hostTransferredNotice: null,
        error: null,
        roomClosedNotice: null,
      });
      return;
    }

    const payload: ClientHostControlPayload = {
      roomCode: this.state.roomCode,
      token: this.token,
    };

    this.isSelfClosingRoom = true;
    try {
      await this.emitWithAck('host:close_room', payload);
    } finally {
      this.isSelfClosingRoom = false;
    }

    this.sessionEpoch += 1;
    this.clearStoredSession();
    this.token = null;
    this.updateState({
      roomCode: '',
      playerId: undefined,
      mySeatIndex: undefined,
      isHost: false,
      publicView: null,
      privateView: null,
      hostView: null,
      postGameView: null,
      timerSnapshot: null,
      hostTransferredNotice: null,
      error: null,
      roomClosedNotice: null,
    });
  }
}
