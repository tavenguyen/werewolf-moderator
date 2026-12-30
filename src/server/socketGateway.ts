import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { Effect, Result } from 'effect';
import { assertGameNotPausedEffect, isPausablePhase } from '../effects/pauseMachine';
import * as gameEngine from '../engine/gameEngine';
import {
  executeDayVote,
  executeHunterShot,
  executeMayorSuccession,
  executeNightPhase,
  executePriestHolyWater,
} from '../engine/gameEngine';
import { checkWinCondition } from '../engine/winConditions';
import { applyAndValidateNightAction } from '../engine/nightActionValidator';
import {
  computeMultiDevicePostActionFloorSec,
  computeWhiteWolfNoTargetFloorMs,
  getNightTurnDurationSeconds,
} from '../engine/nightTurnPolicy';
import { applyNightTurnTimeoutFallback } from '../engine/nightTurnTimeoutFallback';
import { generateNightTurnPlan } from '../engine/turnPlan';
import {
  buildVoteMetadata,
  canHostTallyEarly,
  castDayVote,
  castMayorBallot,
  castRunoffVote,
  getEffectiveVoterWeight,
  tallyDayVotes,
  tallyMayorElection,
  tallyRunoffVotes,
} from '../engine/voting';
import {
  applyLastEchoChoice,
  applySeanceAnswer,
  applySeancePickQuestion,
  drawLunarEventIfNeeded,
  pickRetributionTarget,
  resolveLastEchoTimeout,
  resolveRetributionTimeout,
  resolveSeanceTimeout,
  submitNightmarePoint,
  submitRetributionGuarantee,
} from '../engine/lunarEvents';
import { isWolfSpeciesPlayer, ROLES_BY_ID } from '../engine/roles';
import {
  getMemeSoundById,
  isSingleValidEmoji,
  isValidReactionEffect,
} from '../audio/memeSoundboard';
import { getCustomEmojiById } from '../audio/customEmojiManifest';
import { getRawWolfTargets } from '../engine/nightResolution';
import {
  createHostBoardView,
  createPlayerPrivateView,
  createPostGameView,
  createPublicRoomView,
  getRawWolfPackVictim,
  getWolfPackVictimCandidates,
} from './projections';
import { RoomAccessError, RoomService } from './roomService';
import {
  TimerManager,
  DEFAULT_DAY_DISCUSS_SEC,
  DEFAULT_NIGHT_DISCONNECT_GRACE_SEC,
  DEFAULT_VOTE_LOCK_SEC,
} from './timerManager';
import type {
  AudioCuePayload,
  ClientAlphaWolfHowlPayload,
  ClientCreateRoomPayload,
  ClientDayVotePayload,
  ClientEmergencyEliminatePayload,
  ClientHostControlPayload,
  ClientHunterShotPayload,
  ClientLastEchoSubmitPayload,
  ClientMayorElectPayload,
  ClientMayorTransferPayload,
  ClientNightActionPayload,
  ClientPriestActionPayload,
  ClientRevealConfirmPayload,
  ClientSeanceAnswerPayload,
  ClientSeancePickQuestionPayload,
  ClientSkipSpecialPhasePayload,
  ClientStartGamePayload,
  ClientUpdateSettingsPayload,
  HostReclaimRequestedPayload,
  PresenceUpdatePayload,
  PublicRoomView,
  RoomKickedPayload,
  RoomPlayer,
  RoomReactionEventPayload,
  RoomReactionKind,
  RoomReclaimResolvedPayload,
  RoomState,
  ServerErrorCode,
  ServerResponse,
  VoteRevealCard,
} from './types';
import type { PlayerId } from '../engine/types';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class SocketGateway {
  private io: Server;
  private roomService: RoomService;
  private timerManager: TimerManager;
  private connectedSocketIds: Set<string> = new Set();
  private lastPresenceEmitAt = 0;
  private lastPresenceCount = -1;
  private presenceThrottleTimer: NodeJS.Timeout | null = null;
  private maintenanceTimer: NodeJS.Timeout | null = null;
  private rateLimitBuckets = new Map<string, number[]>();
  private reactionPlayerCooldowns = new Map<string, number>();
  private reactionRoomMemeCooldowns = new Map<string, number>();

  private static readonly PRESENCE_THROTTLE_MS = 2000;
  private static readonly REACTION_EMOJI_COOLDOWN_MS = 3_000;
  private static readonly REACTION_MEME_COOLDOWN_MS = 8_000;
  private static readonly REACTION_ROOM_MEME_COOLDOWN_MS = 4_000;
  private static readonly RATE_LIMIT_WINDOW_MS = 60_000;
  private static readonly RATE_LIMIT_MAX_BUCKETS = 10_000;
  private static readonly RATE_LIMIT_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
  private static readonly RATE_LIMIT_CREATE_MAX = 5;
  private static readonly RATE_LIMIT_JOIN_MAX = 60;
  private static readonly RATE_LIMIT_JOIN_PW_FAIL_MAX = 10;
  private static readonly RATE_LIMIT_LIST_SOCKET_MAX = 30;
  private static readonly RATE_LIMIT_LIST_IP_MAX = 240;
  private static readonly RATE_LIMIT_RESUME_TOKEN_MAX = 30;
  private static readonly RATE_LIMIT_RESUME_IP_MAX = 120;
  private static readonly RATE_LIMIT_RECLAIM_MAX = 60;
  private static readonly RATE_LIMIT_REQUEST_RECLAIM_MAX = 20;
  private static readonly RATE_LIMIT_WOLF_DRAFT_MAX = 20;
  private static readonly RATE_LIMIT_WOLF_DRAFT_WINDOW_MS = 5_000;
  private static readonly RATE_LIMIT_REACTION_SOCKET_MAX = 20;
  private static readonly RATE_LIMIT_REACTION_WINDOW_MS = 10_000;
  private static readonly MAX_TOKEN_LENGTH = 128;

  constructor(io: Server, roomService: RoomService, timerManager: TimerManager) {
    this.io = io;
    this.roomService = roomService;
    this.timerManager = timerManager;
    this.roomService.registerCleanupHook((roomCode) => {
      this.timerManager.clearVoteUnlockTimer(roomCode);
      this.timerManager.clearNightDisconnectGraceTimer(roomCode);
      this.timerManager.clearHostFailoverTimer(roomCode);
      this.reactionRoomMemeCooldowns.delete(roomCode);
      const prefix = `${roomCode}:`;
      for (const key of this.reactionPlayerCooldowns.keys()) {
        if (key.startsWith(prefix)) {
          this.reactionPlayerCooldowns.delete(key);
        }
      }
    });
    this.roomService.registerExpiredRoomHook((_roomCode, room) => {
      this.closeRoomInternal(
        room,
        'ROOM_EXPIRED',
        'Phòng đã tự động đóng do không có hoạt động trong thời gian dài.'
      );
    });
    this.maintenanceTimer = setInterval(() => {
      this.sweepRateLimitBuckets();
      const roomCount = this.roomService.getRoomCount();
      if (roomCount > 0) {
        const mem = process.memoryUsage();
        const rssMb = Math.round(mem.rss / 1024 / 1024);
        const heapMb = Math.round(mem.heapUsed / 1024 / 1024);
        // eslint-disable-next-line no-console
        console.info(
          `[Metrics] rooms=${roomCount} online=${this.getOnlineCountInternal()} rss=${rssMb}MB heap=${heapMb}MB rateBuckets=${this.rateLimitBuckets.size}`
        );
      }
    }, SocketGateway.RATE_LIMIT_SWEEP_INTERVAL_MS);
    this.maintenanceTimer.unref?.();
  }

  public sweepRateLimitBuckets(now = Date.now()): number {
    const cutoff = now - SocketGateway.RATE_LIMIT_WINDOW_MS;
    let deletedCount = 0;
    for (const [key, timestamps] of this.rateLimitBuckets.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        this.rateLimitBuckets.delete(key);
        deletedCount++;
      } else if (recent.length !== timestamps.length) {
        this.rateLimitBuckets.set(key, recent);
      }
    }
    for (const [key, until] of this.reactionPlayerCooldowns.entries()) {
      if (until <= now) {
        this.reactionPlayerCooldowns.delete(key);
      }
    }
    for (const [roomCode, until] of this.reactionRoomMemeCooldowns.entries()) {
      if (until <= now) {
        this.reactionRoomMemeCooldowns.delete(roomCode);
      }
    }
    return deletedCount;
  }

  public destroy(): void {
    if (this.maintenanceTimer) {
      clearInterval(this.maintenanceTimer);
      this.maintenanceTimer = null;
    }
    if (this.presenceThrottleTimer) {
      clearTimeout(this.presenceThrottleTimer);
      this.presenceThrottleTimer = null;
    }
    this.reactionPlayerCooldowns.clear();
    this.reactionRoomMemeCooldowns.clear();
    this.rateLimitBuckets.clear();
    this.connectedSocketIds.clear();
  }

  private getOnlineCountInternal(): number {
    return this.connectedSocketIds.size;
  }

  public getOnlineCount(): number {
    return this.getOnlineCountInternal();
  }

  private getClientRateLimitKey(socket: Socket, bucket: string): string {
    let ip: string | undefined;
    if (process.env.TRUST_PROXY === 'true') {
      const xff = socket.handshake?.headers?.['x-forwarded-for'];
      const forwarded =
        typeof xff === 'string'
          ? xff.split(',')[0]?.trim()
          : Array.isArray(xff)
            ? xff[0]?.split(',')[0]?.trim()
            : undefined;
      if (forwarded) {
        ip = forwarded;
      }
    }
    return `${bucket}:${ip || socket.handshake?.address || socket.id}`;
  }

  private checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    if (
      !this.rateLimitBuckets.has(key) &&
      this.rateLimitBuckets.size >= SocketGateway.RATE_LIMIT_MAX_BUCKETS
    ) {
      this.sweepRateLimitBuckets(now);
    }
    const cutoff = now - windowMs;
    const existing = this.rateLimitBuckets.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      this.rateLimitBuckets.set(key, recent);
      return false;
    }
    recent.push(now);
    this.rateLimitBuckets.set(key, recent);
    return true;
  }

  private isRateLimited(key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    const cutoff = now - windowMs;
    const existing = this.rateLimitBuckets.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);
    if (recent.length !== existing.length) {
      if (recent.length === 0) {
        this.rateLimitBuckets.delete(key);
      } else {
        this.rateLimitBuckets.set(key, recent);
      }
    }
    return recent.length >= maxRequests;
  }

  private recordRateLimitFailure(key: string, windowMs: number): void {
    const now = Date.now();
    if (
      !this.rateLimitBuckets.has(key) &&
      this.rateLimitBuckets.size >= SocketGateway.RATE_LIMIT_MAX_BUCKETS
    ) {
      this.sweepRateLimitBuckets(now);
    }
    const cutoff = now - windowMs;
    const existing = this.rateLimitBuckets.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);
    recent.push(now);
    this.rateLimitBuckets.set(key, recent);
  }

  private evictSocketFromRoom(
    socketId: string | null | undefined,
    roomCode: string,
    reason: string,
    message: string
  ): void {
    if (!socketId) return;
    const payload: RoomKickedPayload = { reason, message };
    this.io.to(socketId).emit('room:kicked', payload);
    (
      this.io as unknown as {
        in?: (r: string) => { socketsLeave?: (r: string) => void };
      }
    )
      .in?.(socketId)
      ?.socketsLeave?.(roomCode);
  }

  private getGameOverAudioKey(winner?: string): string {
    switch (winner) {
      case 'ANGEL':
        return 'angel_win';
      case 'TANNER':
        return 'tanner_win_reveal';
      case 'VILLAGER':
        return 'game_over_village';
      case 'WEREWOLF':
        return 'game_over_werewolf';
      case 'DRAW':
      default:
        return 'game_over_third_party';
    }
  }

  private emitAudioCue(
    room: RoomState,
    audioKey: string,
    mode: 'turn' | 'overlay' = 'turn',
    force = false
  ): void {
    room.audioCueSeq = (room.audioCueSeq ?? 0) + 1;
    const payload: AudioCuePayload = {
      seq: room.audioCueSeq,
      audioKey,
      variationIndex: crypto.randomInt(0, 3),
      playAtServerMs: Date.now() + 350,
      mode,
      ...(force ? { force: true } : {}),
    };
    this.io.to(room.roomCode).emit('audio:cue', payload);
  }

  private leaveOtherRooms(socket: Socket, targetRoomCode: string): void {
    for (const roomName of socket.rooms) {
      if (roomName !== socket.id && roomName !== targetRoomCode) {
        void socket.leave(roomName);
      }
    }
  }

  private broadcastPresence(force = false): void {
    const currentCount = this.connectedSocketIds.size;
    if (!force && currentCount === this.lastPresenceCount) {
      return;
    }
    const now = Date.now();
    const elapsed = now - this.lastPresenceEmitAt;
    if (!force && elapsed < SocketGateway.PRESENCE_THROTTLE_MS) {
      if (!this.presenceThrottleTimer) {
        this.presenceThrottleTimer = setTimeout(() => {
          this.presenceThrottleTimer = null;
          this.broadcastPresence(false);
        }, SocketGateway.PRESENCE_THROTTLE_MS - elapsed);
        if (this.presenceThrottleTimer.unref) {
          this.presenceThrottleTimer.unref();
        }
      }
      return;
    }
    this.lastPresenceEmitAt = now;
    this.lastPresenceCount = currentCount;
    const payload: PresenceUpdatePayload = {
      onlineCount: currentCount,
    };
    this.io.emit('presence:update', payload);
  }

  public registerEvents(): void {
    this.io.on('connection', (socket: Socket) => {
      this.handleConnection(socket);
    });
  }

  private handleConnection(socket: Socket): void {
    this.connectedSocketIds.add(socket.id);
    this.broadcastPresence();

    socket.on(
      'presence:get',
      (cb?: (res: ServerResponse<PresenceUpdatePayload>) => void) => {
        this.sendOk(cb, { onlineCount: this.getOnlineCount() });
      }
    );

    socket.on(
      'room:list',
      (cbOrPayload?: unknown, maybeCb?: (res: ServerResponse) => void) => {
        const cb =
          typeof cbOrPayload === 'function'
            ? (cbOrPayload as (res: ServerResponse) => void)
            : maybeCb;

        if (
          !this.checkRateLimit(
            `room:list:sock:${socket.id}`,
            SocketGateway.RATE_LIMIT_LIST_SOCKET_MAX,
            SocketGateway.RATE_LIMIT_WINDOW_MS
          ) ||
          !this.checkRateLimit(
            this.getClientRateLimitKey(socket, 'room:list:ip'),
            SocketGateway.RATE_LIMIT_LIST_IP_MAX,
            SocketGateway.RATE_LIMIT_WINDOW_MS
          )
        ) {
          this.sendError(
            cb,
            'RATE_LIMITED',
            'Bạn đang làm mới danh sách phòng quá nhanh, vui lòng thử lại sau.'
          );
          return;
        }

        this.sendOk(cb, { rooms: this.roomService.listPublicRooms() });
      }
    );

    // 1. Tạo phòng
    socket.on(
      'room:create',
      async (payload: unknown, cb?: (res: ServerResponse) => void) => {
        if (!isPlainObject(payload) || typeof payload.isPlayer !== 'boolean') {
          this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu tạo phòng không hợp lệ.');
          return;
        }

        if (
          !this.checkRateLimit(
            this.getClientRateLimitKey(socket, 'room:create'),
            SocketGateway.RATE_LIMIT_CREATE_MAX,
            SocketGateway.RATE_LIMIT_WINDOW_MS
          )
        ) {
          this.sendError(
            cb,
            'RATE_LIMITED',
            'Bạn đang tạo phòng quá nhanh, vui lòng thử lại sau ít phút.'
          );
          return;
        }

        const createOptions: ClientCreateRoomPayload & {
          settings?: Record<string, unknown>;
        } = {
          isPlayer: payload.isPlayer,
          username: typeof payload.username === 'string' ? payload.username : undefined,
          clientRequestId:
            typeof payload.clientRequestId === 'string' ? payload.clientRequestId : undefined,
          password: typeof payload.password === 'string' ? payload.password : undefined,
          settings: isPlainObject(payload.settings) ? payload.settings : undefined,
        };

        try {
          const result = await this.roomService.createRoomAsync(createOptions);
          const room = this.roomService.getRoom(result.roomCode);
          if (!room) {
            this.sendError(cb, 'ROOM_NOT_FOUND', 'Không thể khởi tạo phòng.');
            return;
          }

          room.host.socketId = socket.id;
          if (result.playerId) {
            const player = room.players.get(result.playerId);
            if (player) {
              player.socketId = socket.id;
            }
          }
          this.roomService.bindSocketToRoom(socket.id, result.roomCode);
          this.roomService.syncRoomConnectionActivity(result.roomCode);

          this.leaveOtherRooms(socket, result.roomCode);
          socket.join(result.roomCode);

          this.sendOk(cb, result);
          this.broadcastRoom(room);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Lỗi khi tạo phòng.';
          const code: ServerErrorCode = message.includes('Mật khẩu phòng')
            ? 'INVALID_SETTINGS'
            : 'INTERNAL_ERROR';
          this.sendError(cb, code, message);
        }
      }
    );

    // 2. Tham gia phòng
    socket.on(
      'room:join',
      (payload: unknown, cb?: (res: ServerResponse) => void) => {
        if (
          !isPlainObject(payload) ||
          typeof payload.roomCode !== 'string' ||
          !payload.roomCode.trim() ||
          typeof payload.username !== 'string'
        ) {
          this.sendError(cb, 'INVALID_SETTINGS', 'Dữ liệu tham gia phòng không hợp lệ.');
          return;
        }

        if (
          !this.checkRateLimit(
            this.getClientRateLimitKey(socket, 'room:join'),
            SocketGateway.RATE_LIMIT_JOIN_MAX,
            SocketGateway.RATE_LIMIT_WINDOW_MS
          )
        ) {
          this.sendError(
            cb,
            'RATE_LIMITED',
            'Bạn đang gửi yêu cầu vào phòng quá nhanh, vui lòng thử lại sau.'
          );
          return;
        }

        const cleanRoomCode = payload.roomCode.trim();
        const username = payload.username;
        const clientRequestId =
          typeof payload.clientRequestId === 'string' ? payload.clientRequestId : undefined;
        const password = typeof payload.password === 'string' ? payload.password : undefined;
        const inviteToken =
          typeof payload.inviteToken === 'string' ? payload.inviteToken : undefined;
        const pwFailKey = this.getClientRateLimitKey(socket, `room:join:pwfail:${cleanRoomCode}`);

        if (
          this.isRateLimited(
            pwFailKey,
            SocketGateway.RATE_LIMIT_JOIN_PW_FAIL_MAX,
            SocketGateway.RATE_LIMIT_WINDOW_MS
          )
        ) {
          this.sendError(
            cb,
            'RATE_LIMITED',
            'Bạn đã nhập sai mật khẩu quá nhiều lần, vui lòng thử lại sau ít phút.'
          );
          return;
        }

        this.runInQueue(cleanRoomCode, cb, async (room) => {
          try {
            const result = await this.roomService.joinRoomAsync(cleanRoomCode, username, clientRequestId, {
              password,
              inviteToken,
            });
            const player = room.players.get(result.playerId);
            if (player) {
              player.socketId = socket.id;
            }
            this.roomService.bindSocketToRoom(socket.id, cleanRoomCode);
            this.roomService.syncRoomConnectionActivity(cleanRoomCode);

            this.leaveOtherRooms(socket, cleanRoomCode);
            socket.join(cleanRoomCode);

            if (room.hostTransferPending && room.host.socketId === null) {
              const transferred = this.roomService.transferHostToNextPlayer(cleanRoomCode);
              if (transferred) {
                this.io.to(cleanRoomCode).emit('room:hostTransferred', transferred);
              }
            }

            this.broadcastRoom(room);
            return result;
          } catch (err: unknown) {
            if (err instanceof RoomAccessError) {
              if (err.code === 'INVALID_PASSWORD') {
                this.recordRateLimitFailure(pwFailKey, SocketGateway.RATE_LIMIT_WINDOW_MS);
              }
              throw { code: err.code, message: err.message };
            }
            const message = err instanceof Error ? err.message : 'Lỗi khi tham gia phòng.';
            const code: ServerErrorCode =
              message.includes('chưa tồn tại') || message.includes('không tồn tại')
                ? 'ROOM_NOT_FOUND'
                : message.includes('đang khóa')
                  ? 'ROOM_LOCKED'
                  : message.includes('đã có người sử dụng')
                    ? 'NAME_TAKEN'
                    : message.includes('tối đa')
                      ? 'ROOM_FULL'
                      : message.includes('đã bắt đầu')
                        ? 'GAME_ALREADY_STARTED'
                        : message.includes('không được để trống')
                          ? 'INVALID_SETTINGS'
                          : 'INTERNAL_ERROR';
            throw { code, message };
          }
        });
      }
    );

    // 3. Khôi phục phiên (Resume)
    socket.on('room:resume', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        !payload.roomCode.trim() ||
        typeof payload.token !== 'string' ||
        payload.token.length > SocketGateway.MAX_TOKEN_LENGTH
      ) {
        const logRoom =
          isPlainObject(payload) && typeof payload.roomCode === 'string' && payload.roomCode.trim()
            ? payload.roomCode.trim().slice(0, 16)
            : 'unknown';
        // eslint-disable-next-line no-console
        console.info(`[ResumeFailed] room=${logRoom} code=INVALID_PAYLOAD`);
        this.sendError(cb, 'INVALID_TOKEN', 'Dữ liệu khôi phục phiên không hợp lệ.');
        return;
      }

      const cleanRoomCode = payload.roomCode.trim();
      const tokenHash = crypto
        .createHash('sha256')
        .update(payload.token)
        .digest('hex')
        .slice(0, 16);
      if (
        !this.checkRateLimit(
          `resume:tok:${tokenHash}`,
          SocketGateway.RATE_LIMIT_RESUME_TOKEN_MAX,
          SocketGateway.RATE_LIMIT_WINDOW_MS
        ) ||
        !this.checkRateLimit(
          this.getClientRateLimitKey(socket, 'resume:ip'),
          SocketGateway.RATE_LIMIT_RESUME_IP_MAX,
          SocketGateway.RATE_LIMIT_WINDOW_MS
        )
      ) {
        // eslint-disable-next-line no-console
        console.info(`[ResumeFailed] room=${cleanRoomCode} code=RATE_LIMITED`);
        this.sendError(
          cb,
          'RATE_LIMITED',
          'Bạn đang thử kết nối lại quá nhanh, vui lòng chờ ít giây.'
        );
        return;
      }

      if (!this.roomService.getRoom(cleanRoomCode)) {
        // eslint-disable-next-line no-console
        console.info(`[ResumeFailed] room=${cleanRoomCode} code=ROOM_NOT_FOUND`);
        this.sendError(cb, 'ROOM_NOT_FOUND', 'Bàn chưa tồn tại hoặc đã kết thúc.');
        return;
      }

      const token = payload.token;
      this.runInQueue(cleanRoomCode, cb, async (room) => {
        // Kiểm tra Host
        if (room.host.hostToken === token) {
          const { previousSocketId } = this.roomService.reconnectHostWithEviction(
            cleanRoomCode,
            token,
            socket.id
          );
          if (previousSocketId) {
            this.evictSocketFromRoom(
              previousSocketId,
              cleanRoomCode,
              'SESSION_REPLACED',
              'Phiên Quản trò đã được mở lại trên thiết bị hoặc tab khác.'
            );
          }
          this.timerManager.clearHostFailoverTimer(cleanRoomCode);
          this.roomService.syncRoomConnectionActivity(cleanRoomCode);
          this.leaveOtherRooms(socket, cleanRoomCode);
          socket.join(cleanRoomCode);
          this.broadcastRoomReconnect(room, room.host.playerId, socket.id);
          return {
            isHost: true,
            isPlayer: room.host.isPlayer,
            playerId: room.host.playerId,
          };
        }

        // Kiểm tra Player
        const { player, previousSocketId } = this.roomService.reconnectPlayerWithEviction(
          cleanRoomCode,
          token,
          socket.id
        );
        if (player) {
          if (previousSocketId) {
            this.evictSocketFromRoom(
              previousSocketId,
              cleanRoomCode,
              'SESSION_REPLACED',
              'Phiên chơi của bạn đã được mở lại trên thiết bị hoặc tab khác.'
            );
          }
          this.leaveOtherRooms(socket, cleanRoomCode);
          socket.join(cleanRoomCode);
          this.roomService.syncRoomConnectionActivity(cleanRoomCode);
          this.timerManager.clearNightDisconnectGraceTimer(cleanRoomCode);

          if (room.hostTransferPending && room.host.socketId === null) {
            const transferred = this.roomService.transferHostToNextPlayer(cleanRoomCode);
            if (transferred) {
              this.io.to(cleanRoomCode).emit('room:hostTransferred', transferred);
            }
          }

          this.broadcastRoomReconnect(room, player.id, socket.id);
          return {
            isHost: room.host.playerId === player.id && room.host.isPlayer,
            playerId: player.id,
          };
        }

        // eslint-disable-next-line no-console
        console.info(`[ResumeFailed] room=${cleanRoomCode} code=INVALID_TOKEN`);
        throw { code: 'INVALID_TOKEN', message: 'Token không hợp lệ hoặc đã hết hạn.' };
      });
    });

    // 3a. Host cấp link khôi phục ghế (Reclaim Ticket)
    socket.on('host:issueReclaimTicket', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        !payload.roomCode.trim() ||
        typeof payload.token !== 'string' ||
        typeof payload.targetPlayerId !== 'string' ||
        !payload.targetPlayerId.trim()
      ) {
        this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu cấp link vào lại không hợp lệ.');
        return;
      }

      const cleanRoomCode = payload.roomCode.trim();
      const token = payload.token;
      const targetPlayerId = payload.targetPlayerId.trim();

      this.runInQueue(cleanRoomCode, cb, async (room) => {
        if (room.host.hostToken !== token) {
          throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền cấp link vào lại.' };
        }
        try {
          return this.roomService.issueReclaimTicket(cleanRoomCode, token, targetPlayerId);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Không thể cấp link vào lại.';
          const code: ServerErrorCode =
            message.includes('không tồn tại') || message.includes('đã bị loại')
              ? 'INVALID_TARGET'
              : 'INTERNAL_ERROR';
          throw { code, message };
        }
      });
    });

    // 3a-2. Người chơi dùng Reclaim Ticket vào lại đúng ghế
    socket.on('room:reclaim', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        !payload.roomCode.trim() ||
        typeof payload.ticket !== 'string' ||
        !payload.ticket.trim()
      ) {
        this.sendError(cb, 'INVALID_TOKEN', 'Dữ liệu vào lại ghế không hợp lệ.');
        return;
      }

      if (
        !this.checkRateLimit(
          this.getClientRateLimitKey(socket, 'room:reclaim'),
          SocketGateway.RATE_LIMIT_RECLAIM_MAX,
          SocketGateway.RATE_LIMIT_WINDOW_MS
        )
      ) {
        this.sendError(
          cb,
          'RATE_LIMITED',
          'Bạn đang thử vào lại ghế quá nhanh, vui lòng chờ ít giây.'
        );
        return;
      }

      const cleanRoomCode = payload.roomCode.trim();
      const ticket = payload.ticket.trim();

      this.runInQueue(cleanRoomCode, cb, async (room) => {
        try {
          const result = this.roomService.reclaimSeat(cleanRoomCode, ticket, socket.id);
          if (result.previousSocketId) {
            this.evictSocketFromRoom(
              result.previousSocketId,
              cleanRoomCode,
              'SESSION_REPLACED',
              'Ghế của bạn đã được khôi phục trên thiết bị hoặc tab khác.'
            );
          }
          this.leaveOtherRooms(socket, cleanRoomCode);
          socket.join(cleanRoomCode);
          this.roomService.syncRoomConnectionActivity(cleanRoomCode);
          this.timerManager.clearNightDisconnectGraceTimer(cleanRoomCode);
          this.broadcastRoomReconnect(room, result.playerId, socket.id);
          const { previousSocketId: _ignored, ...publicResult } = result;
          return publicResult;
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : 'Link vào lại không hợp lệ hoặc đã hết hạn.';
          throw { code: 'INVALID_TOKEN', message };
        }
      });
    });

    // 3a-3. Người chơi gửi yêu cầu xin Quản trò cho vào lại ghế (60s TTL, không lộ vai trò)
    socket.on('room:requestReclaim', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        !payload.roomCode.trim() ||
        typeof payload.username !== 'string' ||
        !payload.username.trim()
      ) {
        this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu yêu cầu vào lại ghế không hợp lệ.');
        return;
      }

      if (
        !this.checkRateLimit(
          this.getClientRateLimitKey(socket, 'room:requestReclaim'),
          SocketGateway.RATE_LIMIT_REQUEST_RECLAIM_MAX,
          SocketGateway.RATE_LIMIT_WINDOW_MS
        )
      ) {
        this.sendError(
          cb,
          'RATE_LIMITED',
          'Bạn đang gửi yêu cầu quá nhanh, vui lòng chờ ít giây.'
        );
        return;
      }

      const cleanRoomCode = payload.roomCode.trim();
      const username = payload.username;

      this.runInQueue(cleanRoomCode, cb, async (room) => {
        try {
          const reqPayload: HostReclaimRequestedPayload = this.roomService.createReclaimRequest(
            cleanRoomCode,
            username,
            socket.id
          );
          if (room.host.socketId) {
            this.io.to(room.host.socketId).emit('host:reclaimRequested', reqPayload);
          }
          return {
            requested: true,
            expiresAt: reqPayload.expiresAt,
          };
        } catch (err: unknown) {
          const message =
            err instanceof Error
              ? err.message
              : 'Không thể gửi yêu cầu vào lại ghế với thông tin đã nhập.';
          throw { code: 'INVALID_TARGET', message };
        }
      });
    });

    // 3a-4. Host duyệt hoặc từ chối yêu cầu xin vào lại ghế
    socket.on(
      'host:resolveReclaimRequest',
      (payload: unknown, cb?: (res: ServerResponse) => void) => {
        if (
          !isPlainObject(payload) ||
          typeof payload.roomCode !== 'string' ||
          !payload.roomCode.trim() ||
          typeof payload.token !== 'string' ||
          typeof payload.requestId !== 'string' ||
          !payload.requestId.trim() ||
          typeof payload.approve !== 'boolean'
        ) {
          this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu xử lý yêu cầu vào lại không hợp lệ.');
          return;
        }

        const cleanRoomCode = payload.roomCode.trim();
        const token = payload.token;
        const requestId = payload.requestId.trim();
        const approve = payload.approve;

        this.runInQueue(cleanRoomCode, cb, async (room) => {
          if (room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền xử lý yêu cầu vào lại ghế.' };
          }
          try {
            const result = this.roomService.resolveReclaimRequest(
              cleanRoomCode,
              token,
              requestId,
              approve
            );

            if (!result.approved) {
              const rejectPayload: RoomReclaimResolvedPayload = {
                approved: false,
                roomCode: cleanRoomCode,
                message: 'Quản trò đã từ chối yêu cầu vào lại ghế.',
              };
              this.io.to(result.requesterSocketId).emit('room:reclaimResolved', rejectPayload);
              return { approved: false };
            }

            if (result.previousSocketId) {
              this.evictSocketFromRoom(
                result.previousSocketId,
                cleanRoomCode,
                'SESSION_REPLACED',
                'Ghế của bạn đã được khôi phục trên thiết bị hoặc tab khác.'
              );
            }

            const requesterSocket = this.io.sockets?.sockets?.get(result.requesterSocketId);
            if (requesterSocket) {
              this.leaveOtherRooms(requesterSocket, cleanRoomCode);
              requesterSocket.join(cleanRoomCode);
            }

            this.timerManager.clearNightDisconnectGraceTimer(cleanRoomCode);
            this.roomService.syncRoomConnectionActivity(cleanRoomCode);

            const approvePayload: RoomReclaimResolvedPayload = {
              approved: true,
              roomCode: cleanRoomCode,
              playerId: result.playerId,
              playerToken: result.playerToken,
              seatIndex: result.seatIndex,
              name: result.name,
            };
            this.io.to(result.requesterSocketId).emit('room:reclaimResolved', approvePayload);
            this.broadcastRoom(room);

            return {
              approved: true,
              playerId: result.playerId,
              seatIndex: result.seatIndex,
              name: result.name,
            };
          } catch (err: unknown) {
            const message =
              err instanceof Error
                ? err.message
                : 'Yêu cầu vào lại ghế không tồn tại hoặc đã hết hạn.';
            throw { code: 'INVALID_TARGET', message };
          }
        });
      }
    );

    // 3b. Rời phòng (Leave)
    socket.on('room:leave', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        !payload.roomCode.trim() ||
        typeof payload.token !== 'string' ||
        payload.token.length > SocketGateway.MAX_TOKEN_LENGTH
      ) {
        this.sendError(cb, 'INVALID_TOKEN', 'Dữ liệu rời phòng không hợp lệ.');
        return;
      }

      const cleanRoomCode = payload.roomCode.trim();
      const token = payload.token;
      this.runInQueue(cleanRoomCode, cb, async (room) => {
        const isHost = room.host.hostToken === token;
        if (isHost) {
          const hasOtherConnectedPlayer = Array.from(room.players.values()).some(
            (p) =>
              p.isConnected &&
              !p.leftRoom &&
              p.playerToken &&
              p.id !== room.host.playerId
          );

          if (hasOtherConnectedPlayer) {
            const transferred = this.roomService.transferHostToNextPlayer(cleanRoomCode);
            this.timerManager.clearHostFailoverTimer(cleanRoomCode);
            const ok = this.roomService.leaveRoom(cleanRoomCode, token);
            socket.leave(cleanRoomCode);
            this.roomService.unbindSocket(socket.id);
            if (transferred) {
              this.io.to(cleanRoomCode).emit('room:hostTransferred', transferred);
            }
            const updatedRoom = this.roomService.getRoom(cleanRoomCode);
            if (updatedRoom) {
              if (updatedRoom.gameState?.phase === 'FIRST_NIGHT_SETUP') {
                if (!this.maybeCompleteRoleReveal(updatedRoom)) {
                  this.broadcastRoom(updatedRoom);
                }
              } else {
                if (
                  updatedRoom.gameState?.phase === 'NIGHT' &&
                  updatedRoom.nightIntroUntil == null
                ) {
                  this.evaluateNightTurnProgress(updatedRoom);
                }
                if (!this.maybeAutoFinalizeVote(updatedRoom)) {
                  this.broadcastRoom(updatedRoom);
                }
              }
            }
            return { left: ok, transferred: Boolean(transferred) };
          }

          if (room.gameState === null || room.gameState.phase === 'GAME_OVER') {
            this.closeRoomInternal(room, 'HOST_LEFT', 'Quản trò đã đóng phòng.');
            socket.leave(cleanRoomCode);
            return { left: true, closed: true };
          }

          const hasOtherSeatedPlayer = Array.from(room.players.values()).some(
            (p) => !p.leftRoom && p.playerToken && p.id !== room.host.playerId
          );
          if (hasOtherSeatedPlayer) {
            room.hostTransferPending = true;
          }
        }

        const ok = this.roomService.leaveRoom(cleanRoomCode, token);
        socket.leave(cleanRoomCode);
        const updatedRoom = this.roomService.getRoom(cleanRoomCode);
        if (updatedRoom) {
          if (updatedRoom.gameState?.phase === 'FIRST_NIGHT_SETUP') {
            if (!this.maybeCompleteRoleReveal(updatedRoom)) {
              this.broadcastRoom(updatedRoom);
            }
          } else {
            if (
              updatedRoom.gameState?.phase === 'NIGHT' &&
              updatedRoom.nightIntroUntil == null
            ) {
              this.evaluateNightTurnProgress(updatedRoom);
            }
            if (!this.maybeAutoFinalizeVote(updatedRoom)) {
              this.broadcastRoom(updatedRoom);
            }
          }
        }
        return { left: ok };
      });
    });

    // 4. Cài đặt phòng (Host)
    socket.on(
      'lobby:updateSettings',
      (payload: ClientUpdateSettingsPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền đổi cài đặt.' };
          }
          const updated = this.roomService.updateSettings(
            payload.roomCode,
            payload.token,
            payload.settings
          );
          this.broadcastRoom(room);
          return updated;
        });
      }
    );

    // 4b. Khóa / mở khóa sảnh chờ (Host)
    socket.on('host:setLobbyLocked', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        typeof payload.token !== 'string' ||
        typeof payload.locked !== 'boolean'
      ) {
        this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu khóa phòng không hợp lệ.');
        return;
      }

      this.runInQueue(payload.roomCode, cb, async (room) => {
        if (room.host.hostToken !== payload.token) {
          throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền khóa hoặc mở khóa phòng.' };
        }
        const locked = this.roomService.setLobbyLocked(
          room.roomCode,
          payload.token,
          payload.locked as boolean
        );
        this.broadcastRoom(room);
        return { isLobbyLocked: locked };
      });
    });

    // 4c. Bật / tắt phản ứng vui & soundboard (Host)
    socket.on(
      'host:setReactionsEnabled',
      (payload: unknown, cb?: (res: ServerResponse<{ reactionsDisabled: boolean }>) => void) => {
        if (
          !isPlainObject(payload) ||
          typeof payload.roomCode !== 'string' ||
          !payload.roomCode.trim() ||
          typeof payload.token !== 'string' ||
          typeof payload.enabled !== 'boolean'
        ) {
          this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu bật/tắt phản ứng vui không hợp lệ.');
          return;
        }

        const cleanRoomCode = payload.roomCode.trim();
        const token = payload.token;
        const enabled = payload.enabled;

        this.runInQueue(cleanRoomCode, cb, async (room) => {
          if (room.host.hostToken !== token) {
            throw {
              code: 'NOT_HOST',
              message: 'Chỉ Host mới có quyền bật hoặc tắt phản ứng vui.',
            };
          }
          const reactionsDisabled = this.roomService.setReactionsEnabled(
            room.roomCode,
            token,
            enabled
          );
          this.broadcastRoom(room);
          return { reactionsDisabled };
        });
      }
    );

    // 4d. Thả Emoji Reaction / Meme Soundboard / Custom Sticker tạm thời (không lưu eventLog / historyLogs)
    socket.on(
      'room:reaction',
      (payload: unknown, cb?: (res: ServerResponse<{ cooldownUntil: number }>) => void) => {
        if (
          !isPlainObject(payload) ||
          typeof payload.roomCode !== 'string' ||
          !payload.roomCode.trim() ||
          (payload.kind !== 'EMOJI' && payload.kind !== 'MEME' && payload.kind !== 'CUSTOM_EMOJI')
        ) {
          this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu phản ứng không hợp lệ.');
          return;
        }

        const cleanRoomCode = payload.roomCode.trim();
        const kind: RoomReactionKind = payload.kind;
        const rawEmoji = typeof payload.emoji === 'string' ? payload.emoji.trim() : '';
        const rawMemeId = typeof payload.memeId === 'string' ? payload.memeId.trim() : '';
        const rawCustomEmojiId =
          typeof payload.customEmojiId === 'string' ? payload.customEmojiId.trim() : '';
        const reactionEffect = isValidReactionEffect(payload.effect) ? payload.effect : undefined;
        const rawPlayerToken =
          typeof payload.playerToken === 'string'
            ? payload.playerToken
            : typeof payload.token === 'string'
              ? payload.token
              : undefined;
        const rawHostToken =
          typeof payload.hostToken === 'string'
            ? payload.hostToken
            : typeof payload.token === 'string'
              ? payload.token
              : undefined;

        if (
          (rawPlayerToken !== undefined && rawPlayerToken.length > SocketGateway.MAX_TOKEN_LENGTH) ||
          (rawHostToken !== undefined && rawHostToken.length > SocketGateway.MAX_TOKEN_LENGTH)
        ) {
          this.sendError(cb, 'INVALID_TOKEN', 'Token không hợp lệ.');
          return;
        }

        if (
          !this.checkRateLimit(
            `reaction:sock:${socket.id}`,
            SocketGateway.RATE_LIMIT_REACTION_SOCKET_MAX,
            SocketGateway.RATE_LIMIT_REACTION_WINDOW_MS
          )
        ) {
          this.sendError(cb, 'RATE_LIMITED', 'Bạn đang thả phản ứng quá nhanh, vui lòng chậm lại.');
          return;
        }

        this.runInQueue(cleanRoomCode, cb, async (room) => {
          let senderId: PlayerId | null = null;
          let senderName = '';
          let seatIndex: number | null = null;
          let isSeatedPlayer = false;

          if (rawPlayerToken) {
            const matchedPlayer = this.findPlayerByToken(room, rawPlayerToken);
            if (matchedPlayer) {
              senderId = matchedPlayer.id;
              senderName = matchedPlayer.name;
              seatIndex = matchedPlayer.seatIndex;
              isSeatedPlayer = true;
            }
          }

          if (!senderId && rawHostToken && room.host.hostToken === rawHostToken) {
            if (room.host.isPlayer && room.host.playerId) {
              const hostPlayer = room.players.get(room.host.playerId);
              if (hostPlayer) {
                senderId = hostPlayer.id;
                senderName = hostPlayer.name;
                seatIndex = hostPlayer.seatIndex;
                isSeatedPlayer = true;
              }
            } else {
              senderId = 'host';
              senderName = 'Quản trò';
              seatIndex = null;
              isSeatedPlayer = false;
            }
          }

          if (!senderId) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.reactionsDisabled === true) {
            throw {
              code: 'NOT_AUTHORIZED',
              message: 'Quản trò đã tạm tắt phản ứng vui trong phòng.',
            };
          }

          if (room.gameState?.dayState?.isPaused || room.timers?.isPaused) {
            throw {
              code: 'GAME_PAUSED',
              message: 'Ván đấu đang tạm dừng, không thể thả phản ứng.',
            };
          }

          const phase = room.gameState?.phase ?? 'LOBBY';
          if (phase === 'FIRST_NIGHT_SETUP' || phase === 'NIGHT') {
            throw {
              code: 'INVALID_PHASE',
              message: 'Không thể thả phản ứng vào ban đêm.',
            };
          }

          if (room.gameState && phase !== 'LOBBY' && phase !== 'GAME_OVER' && isSeatedPlayer) {
            const gamePlayer = room.gameState.players.find((p) => p.id === senderId);
            if (!gamePlayer || !gamePlayer.isAlive) {
              throw {
                code: 'PLAYER_DEAD',
                message: 'Người đã chết không thể thả phản ứng khi ván đang diễn ra.',
              };
            }

            const extendedGameState = room.gameState as typeof room.gameState & {
              mutedPlayerIds?: PlayerId[];
              voodooSilencedPlayerId?: PlayerId | null;
            };
            const isMuted =
              room.gameState.mutedPlayerId === senderId ||
              Boolean(extendedGameState.mutedPlayerIds?.includes(senderId)) ||
              extendedGameState.voodooSilencedPlayerId === senderId;
            if (isMuted) {
              throw {
                code: 'NOT_AUTHORIZED',
                message: 'Bạn đang bị cấm nói hôm nay nên không thể thả phản ứng.',
              };
            }
          }

          let reactionEmoji: string | undefined;
          let reactionMemeId: string | undefined;
          let reactionCustomEmojiId: string | undefined;
          let reactionImageUrl: string | undefined;
          let reactionLabel: string | undefined;
          let reactionAudioKey: string | undefined;

          if (kind === 'EMOJI') {
            if (!rawEmoji || !isSingleValidEmoji(rawEmoji)) {
              throw {
                code: 'INVALID_PAYLOAD',
                message: 'Chỉ chấp nhận một biểu tượng cảm xúc hợp lệ.',
              };
            }
            reactionEmoji = rawEmoji;
          } else if (kind === 'CUSTOM_EMOJI') {
            if (!rawCustomEmojiId) {
              throw {
                code: 'INVALID_PAYLOAD',
                message: 'Sticker không hợp lệ hoặc không có trong danh sách.',
              };
            }
            const customEmoji = getCustomEmojiById(rawCustomEmojiId);
            if (!customEmoji) {
              throw {
                code: 'INVALID_PAYLOAD',
                message: 'Sticker không hợp lệ hoặc không có trong danh sách.',
              };
            }
            reactionCustomEmojiId = customEmoji.id;
            reactionLabel = customEmoji.title;
            reactionImageUrl = customEmoji.url;
          } else {
            const meme = rawMemeId ? getMemeSoundById(rawMemeId) : undefined;
            if (!meme) {
              throw {
                code: 'INVALID_PAYLOAD',
                message: 'Âm thanh meme không hợp lệ hoặc không tồn tại.',
              };
            }
            reactionMemeId = meme.id;
            reactionEmoji = meme.emoji;
            reactionLabel = meme.label;
            reactionAudioKey = meme.audioKey;
          }

          const now = Date.now();
          const playerCooldownKey = `${room.roomCode}:${senderId}`;
          const playerCooldownUntil = this.reactionPlayerCooldowns.get(playerCooldownKey) ?? 0;
          if (now < playerCooldownUntil) {
            const remainingSec = Math.max(1, Math.ceil((playerCooldownUntil - now) / 1000));
            throw {
              code: 'RATE_LIMITED',
              message: `Vui lòng chờ ${remainingSec} giây trước khi thả phản ứng tiếp.`,
            };
          }

          if (kind === 'MEME') {
            const roomMemeCooldownUntil = this.reactionRoomMemeCooldowns.get(room.roomCode) ?? 0;
            if (now < roomMemeCooldownUntil) {
              const remainingSec = Math.max(1, Math.ceil((roomMemeCooldownUntil - now) / 1000));
              throw {
                code: 'RATE_LIMITED',
                message: `Âm thanh phòng đang hồi chiêu, vui lòng chờ ${remainingSec} giây.`,
              };
            }
          }

          const cooldownMs =
            kind === 'MEME'
              ? SocketGateway.REACTION_MEME_COOLDOWN_MS
              : SocketGateway.REACTION_EMOJI_COOLDOWN_MS;
          const cooldownUntil = now + cooldownMs;
          this.reactionPlayerCooldowns.set(playerCooldownKey, cooldownUntil);
          if (kind === 'MEME') {
            this.reactionRoomMemeCooldowns.set(
              room.roomCode,
              now + SocketGateway.REACTION_ROOM_MEME_COOLDOWN_MS
            );
          }

          const reactionEvent: RoomReactionEventPayload = {
            id: crypto.randomUUID(),
            senderId,
            senderName,
            seatIndex,
            kind,
            ...(reactionEmoji !== undefined ? { emoji: reactionEmoji } : {}),
            ...(reactionMemeId !== undefined ? { memeId: reactionMemeId } : {}),
            ...(reactionCustomEmojiId !== undefined
              ? { customEmojiId: reactionCustomEmojiId }
              : {}),
            ...(reactionImageUrl !== undefined ? { imageUrl: reactionImageUrl } : {}),
            ...(reactionLabel !== undefined ? { label: reactionLabel } : {}),
            ...(reactionAudioKey !== undefined ? { audioKey: reactionAudioKey } : {}),
            ...(reactionEffect !== undefined ? { effect: reactionEffect } : {}),
            createdAt: now,
          };

          this.io.to(room.roomCode).emit('room:reactionEvent', reactionEvent);
          return { cooldownUntil };
        });
      }
    );

    // 5. Bắt đầu ván (Host) -> vào pha nhận vai FIRST_NIGHT_SETUP
    socket.on(
      'lobby:start',
      (payload: ClientStartGamePayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền bắt đầu ván đấu.' };
          }

          this.roomService.startGame(payload.roomCode, payload.token, payload.customRoleIds);

          if (!room.gameState) {
            throw { code: 'INTERNAL_ERROR', message: 'Không thể tạo GameState.' };
          }

          // Giữ ở FIRST_NIGHT_SETUP để người chơi xem và xác nhận vai trò
          room.gameState.phase = 'FIRST_NIGHT_SETUP';
          room.nightTurnPlan = generateNightTurnPlan(room.gameState);
          room.currentNightTurnIndex = 0;
          room.nightActionsAccumulator = {};
          room.nightActionAcks.clear();
          room.wolfPackFinalConfirmIds?.clear();
          room.currentNightSeed = crypto.randomInt(1, 1_000_000);
          room.seerInvestigationResult = undefined;
          room.sorcererInvestigationResult = undefined;
          room.auraInvestigationResult = undefined;
          room.foxInvestigationResult = undefined;
          room.piInvestigationResult = undefined;
          room.mediumInvestigationResult = undefined;
          room.investigationResultsByPlayer = undefined;
          room.lastVoteTally = undefined;
          room.publicHistoryLogs = [];
          room.roleRevealAcks.clear();
          room.nightIntroUntil = null;
          room.nightIntroRemainingMs = null;
          room.currentNightTurnStartedAt = null;
    room.nightPostActionPending = false;
          room.forcedEndReason = null;

          this.timerManager.clearRoomTimer(room);
          room.timers.phase = 'FIRST_NIGHT_SETUP';

          this.broadcastRoom(room);
          return { started: true };
        });
      }
    );

    // 5b. Người chơi xác nhận đã xem vai (Role Reveal Confirm)
    socket.on(
      'reveal:confirm',
      (payload: ClientRevealConfirmPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string') {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          const player = this.findPlayerByToken(room, token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'FIRST_NIGHT_SETUP') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha nhận vai Đêm 1.' };
          }

          this.assertNotPaused(room, 'reveal:confirm');

          const gsPlayer = room.gameState.players.find((p) => p.id === player.id);
          if (!gsPlayer?.isAlive) {
            throw { code: 'PLAYER_DEAD', message: 'Người chơi đã bị loại không thể xác nhận.' };
          }

          if (room.roleRevealAcks.has(player.id)) {
            return { confirmed: true, alreadyConfirmed: true };
          }

          room.roleRevealAcks.add(player.id);

          const allConfirmed = this.maybeCompleteRoleReveal(room);
          if (!allConfirmed) {
            this.broadcastRoom(room);
          }

          return { confirmed: true, allConfirmed };
        });
      }
    );

    // 5c. Host chủ động bắt đầu Đêm 1 ngay từ màn nhận vai
    socket.on(
      'host:startFirstNight',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string' || room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền bắt đầu Đêm 1.' };
          }

          if (room.gameState?.phase !== 'FIRST_NIGHT_SETUP') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha nhận vai Đêm 1.' };
          }

          this.assertNotPaused(room, 'host:startFirstNight');
          const revealStatus = this.getRoleRevealStatus(room);
          if (!revealStatus.allConfirmed) {
            throw {
              code: 'CANNOT_START_YET',
              message: `Cần tất cả người chơi xác nhận đã xem vai (${revealStatus.confirmedCount}/${revealStatus.totalCount}) trước khi bắt đầu Đêm 1.`,
            };
          }
          this.enterFirstNightWithIntro(room);
          return { startedNight: true };
        });
      }
    );

    // 6. Hành động Ban Đêm (Night Action)
    socket.on(
      'night:action',
      (payload: unknown, cb?: (res: ServerResponse) => void) => {
        if (!isPlainObject(payload) || typeof payload.roomCode !== 'string') {
          this.sendError(cb, 'INVALID_SETTINGS', 'Dữ liệu hành động đêm không hợp lệ.');
          return;
        }
        if (!isPlainObject(payload.action)) {
          this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu hành động đêm không hợp lệ.');
          return;
        }
        const typedPayload = payload as unknown as ClientNightActionPayload;

        this.runInQueue(typedPayload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, typedPayload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'NIGHT') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha ban đêm.' };
          }

          this.assertNotPaused(room, 'night:action');

          if (room.nightIntroUntil != null || room.nightIntroRemainingMs != null) {
            throw {
              code: 'NOT_YOUR_TURN',
              message: 'Cả làng đang nhắm mắt đi ngủ, chưa đến lượt hành động.',
            };
          }

          const gsPlayer = room.gameState.players.find((p) => p.id === player.id);
          if (!gsPlayer?.isAlive) {
            throw { code: 'NOT_YOUR_TURN', message: 'Người chơi đã chết không thể hành động.' };
          }

          // Kiểm tra Grace Period ngầm (+1s)
          if (!this.timerManager.isWithinGracePeriod(room)) {
            throw { code: 'NOT_YOUR_TURN', message: 'Lượt hành động đã kết thúc.' };
          }

          const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
          if (!currentTurn) {
            throw { code: 'NOT_YOUR_TURN', message: 'Không có lượt hoạt động.' };
          }

          if (!currentTurn.activePlayerIds.includes(player.id) || !currentTurn.canAct) {
            throw { code: 'NOT_YOUR_TURN', message: 'Không phải lượt của bạn.' };
          }

          if (
            typedPayload.roleId !== currentTurn.turnKey &&
            typedPayload.roleId !== currentTurn.roleId &&
            typedPayload.roleId !== `night_${currentTurn.turnKey}`
          ) {
            throw {
              code: 'NOT_YOUR_TURN',
              message: 'Vai trò hành động không khớp với lượt hiện tại.',
            };
          }

          const isWolfPackTurn =
            currentTurn.turnKey === 'wolf_pack' || currentTurn.turnKey === 'night_wolf_pack';

          // Idempotency: Cho phép Bầy Sói đổi chốt khi lượt chưa bắt đầu đếm lùi sang vai tiếp theo
          if (
            room.nightActionAcks.has(player.id) &&
            (!isWolfPackTurn || Boolean(room.nightPostActionPending))
          ) {
            throw { code: 'ALREADY_ACTED', message: 'Bạn đã thực hiện hành động lượt này.' };
          }

          // Ghi nhận hành động vào accumulator
          this.applyNightAction(room, player.id, currentTurn.turnKey, typedPayload.action);
          room.nightActionAcks.add(player.id);
          if (isWolfPackTurn) {
            if (!room.wolfPackDraftTargets) {
              room.wolfPackDraftTargets = {};
            }
            room.wolfPackDraftTargets[player.id] =
              typedPayload.action?.targetId ?? typedPayload.action?.targetIds?.[0] ?? null;
            room.wolfPackFinalConfirmIds?.clear();
          }

          // Chỉ chuyển lượt sau khi tất cả người chơi hợp lệ của lượt hiện tại đã hoàn thành
          this.timerManager.clearNightDisconnectGraceTimer(room.roomCode);
          if (this.areAllActiveNightActorsDone(room)) {
            this.schedulePostActionNightAdvance(room);
          }

          // Cập nhật lại snapshot cho riêng player (và đồng đội Sói nếu là wolf_pack)
          if (isWolfPackTurn) {
            for (const wolfId of currentTurn.activePlayerIds) {
              const wolfPlayer = room.players.get(wolfId);
              if (wolfPlayer) {
                this.sendPrivateView(room, wolfPlayer);
              }
            }
          } else {
            this.sendPrivateView(room, player);
          }

          if (room.nightPostActionPending) {
            this.broadcastRoom(room);
          }

          return { ack: true };
        });
      }
    );

    // 6b. Nháp mục tiêu Bầy Sói theo thời gian thực (chỉ phát cho Sói cùng lượt)
    socket.on('night:wolfDraft', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        typeof payload.token !== 'string'
      ) {
        this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu nháp Bầy Sói không hợp lệ.');
        return;
      }
      const roomCode = payload.roomCode;
      const token = payload.token;
      const targetPlayerId =
        typeof payload.targetPlayerId === 'string'
          ? payload.targetPlayerId
          : payload.targetPlayerId === null
            ? null
            : undefined;
      if (targetPlayerId === undefined) {
        this.sendError(cb, 'INVALID_TARGET', 'Mục tiêu nháp không hợp lệ.');
        return;
      }

      if (
        !this.checkRateLimit(
          `wolfDraft:sock:${socket.id}`,
          SocketGateway.RATE_LIMIT_WOLF_DRAFT_MAX,
          SocketGateway.RATE_LIMIT_WOLF_DRAFT_WINDOW_MS
        )
      ) {
        this.sendError(cb, 'RATE_LIMITED', 'Bạn đang đổi mục tiêu nháp quá nhanh, vui lòng chậm lại.');
        return;
      }

      this.runInQueue(roomCode, cb, async (room) => {
        const player = this.findPlayerByToken(room, token);
        if (!player) {
          throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
        }
        if (!room.gameState || room.gameState.phase !== 'NIGHT' || room.nightIntroUntil != null) {
          throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha hành động ban đêm.' };
        }
        this.assertNotPaused(room, 'night:wolfDraft');

        const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
        const isWolfPackTurn =
          currentTurn &&
          (currentTurn.turnKey === 'wolf_pack' || currentTurn.turnKey === 'night_wolf_pack');
        if (!isWolfPackTurn || !currentTurn.activePlayerIds.includes(player.id) || !currentTurn.canAct) {
          throw { code: 'NOT_YOUR_TURN', message: 'Không phải lượt Bầy Sói.' };
        }

        if (room.nightPostActionPending) {
          throw { code: 'ALREADY_ACTED', message: 'Bầy Sói đã chốt mục tiêu cho đêm nay.' };
        }

        if (targetPlayerId !== null) {
          const targetPlayer = room.gameState.players.find(
            (p) => p.id === targetPlayerId && p.isAlive
          );
          if (!targetPlayer) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu nháp không tồn tại hoặc đã chết.' };
          }
          if (
            !room.settings.allowWolfFriendlyFire &&
            (targetPlayer.faction === 'WEREWOLF' ||
              isWolfSpeciesPlayer(targetPlayer, room.gameState.roundNumber))
          ) {
            throw { code: 'INVALID_TARGET', message: 'Không thể nhắm vào đồng đội Ma Sói.' };
          }
        }

        if (!room.wolfPackDraftTargets) {
          room.wolfPackDraftTargets = {};
        }
        room.wolfPackDraftTargets[player.id] = targetPlayerId;
        room.nightActionAcks.delete(player.id);
        room.wolfPackFinalConfirmIds?.clear();
        delete room.nightActionsAccumulator.wolfPack?.individualVotes?.[player.id];
        delete room.nightActionsAccumulator.wolfPack?.multiVotes?.[player.id];

        for (const wolfId of currentTurn.activePlayerIds) {
          const wolfPlayer = room.players.get(wolfId);
          if (wolfPlayer) {
            this.sendPrivateView(room, wolfPlayer);
          }
        }

        return { drafted: true };
      });
    });

    // 6c. Xác nhận cuối cùng của Bầy Sói (2-step Wolf Pack)
    socket.on('night:wolfFinalConfirm', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        typeof payload.token !== 'string'
      ) {
        this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu xác nhận Bầy Sói không hợp lệ.');
        return;
      }

      const roomCode = payload.roomCode;
      const token = payload.token;

      this.runInQueue(roomCode, cb, async (room) => {
        const player = this.findPlayerByToken(room, token);
        if (!player) {
          throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
        }
        if (!room.gameState || room.gameState.phase !== 'NIGHT' || room.nightIntroUntil != null) {
          throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha hành động ban đêm.' };
        }
        this.assertNotPaused(room, 'night:wolfFinalConfirm');

        const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
        const isWolfPackTurn =
          currentTurn &&
          (currentTurn.turnKey === 'wolf_pack' || currentTurn.turnKey === 'night_wolf_pack');
        if (!isWolfPackTurn || !currentTurn.activePlayerIds.includes(player.id) || !currentTurn.canAct) {
          throw { code: 'NOT_YOUR_TURN', message: 'Không phải lượt Bầy Sói.' };
        }

        const gsPlayer = room.gameState.players.find((p) => p.id === player.id);
        if (!gsPlayer?.isAlive) {
          throw { code: 'NOT_YOUR_TURN', message: 'Người chơi đã chết không thể xác nhận.' };
        }

        if (!this.areAllStep1NightActorsDone(room)) {
          throw {
            code: 'WOLF_PACK_NOT_ALL_PICKED',
            message: 'Cần tất cả Sói chọn mục tiêu trước khi xác nhận cuối cùng.',
          };
        }

        room.wolfPackFinalConfirmIds ??= new Set();
        room.wolfPackFinalConfirmIds.add(player.id);

        this.timerManager.clearNightDisconnectGraceTimer(room.roomCode);
        if (this.areAllActiveNightActorsDone(room)) {
          this.schedulePostActionNightAdvance(room);
        }

        for (const wolfId of currentTurn.activePlayerIds) {
          const wolfPlayer = room.players.get(wolfId);
          if (wolfPlayer) {
            this.sendPrivateView(room, wolfPlayer);
          }
        }

        if (room.nightPostActionPending) {
          this.broadcastRoom(room);
        }

        return { confirmed: true };
      });
    });

    // 7. Bỏ phiếu Biểu quyết Ban Ngày (Day Vote)
    socket.on('day:vote', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (!isPlainObject(payload) || typeof payload.roomCode !== 'string') {
        this.sendError(cb, 'INVALID_SETTINGS', 'Dữ liệu bỏ phiếu không hợp lệ.');
        return;
      }
      const typedPayload = payload as unknown as ClientDayVotePayload;

      this.runInQueue(typedPayload.roomCode, cb, async (room) => {
        const player = this.findPlayerByToken(room, typedPayload.token);
        if (!player) {
          throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
        }

        const gameState = room.gameState;
        if (!gameState) {
          throw { code: 'GAME_NOT_STARTED', message: 'Ván chơi chưa bắt đầu.' };
        }

        this.assertNotPaused(room, 'day:vote');

        // Bù trễ mạng ngầm (+1s)
        if (!this.timerManager.isWithinGracePeriod(room)) {
          throw { code: 'VOTE_LOCKED', message: 'Thời gian bỏ phiếu đã kết thúc.' };
        }

        const isDayVoteOpenPhase =
          gameState.phase === 'DAY_DISCUSS' ||
          (gameState.phase === 'DAY_VOTE' &&
            !gameState.lunarState?.retributionState &&
            !gameState.lunarState?.nightmareState);

        if (isDayVoteOpenPhase) {
          if (room.pendingDayVerdict?.isPendingNextNight) {
            throw { code: 'INVALID_PHASE', message: 'Đã chốt kết quả ban ngày, đang chuẩn bị vào Đêm.' };
          }
          if (gameState.dayState?.voteLocked) {
            throw { code: 'VOTE_LOCKED', message: 'Hòm phiếu đang bị khóa trong 60s đầu.' };
          }
          const gsPlayer = gameState.players.find((p) => p.id === player.id);
          if (!gsPlayer?.isAlive) {
            throw { code: 'PLAYER_DEAD', message: 'Người chơi đã chết không thể bỏ phiếu.' };
          }
          if (getEffectiveVoterWeight(gameState, gsPlayer) <= 0) {
            throw { code: 'NOT_AUTHORIZED', message: 'Bạn đã mất quyền bỏ phiếu.' };
          }
          if (
            typedPayload.targetPlayerId !== null &&
            (typeof typedPayload.targetPlayerId !== 'string' ||
              !gameState.players.some(
                (p) => p.id === typedPayload.targetPlayerId && p.isAlive
              ))
          ) {
            throw {
              code: 'INVALID_TARGET',
              message: 'Mục tiêu bỏ phiếu không hợp lệ hoặc đã chết.',
            };
          }

          room.gameState = castDayVote(gameState, player.id, typedPayload.targetPlayerId);
          if (!this.maybeAutoFinalizeVote(room)) {
            this.broadcastRoom(room);
          }
          return { voted: true };
        }

        if (gameState.phase === 'DAY_RUNOFF') {
          const gsPlayer = gameState.players.find((p) => p.id === player.id);
          if (!gsPlayer?.isAlive) {
            throw { code: 'PLAYER_DEAD', message: 'Người chơi đã chết không thể bỏ phiếu.' };
          }
          if (getEffectiveVoterWeight(gameState, gsPlayer) <= 0) {
            throw { code: 'NOT_AUTHORIZED', message: 'Bạn đã mất quyền bỏ phiếu.' };
          }
          const runoffCandidates = gameState.dayState?.runoffCandidates ?? [];
          if (
            typedPayload.targetPlayerId !== null &&
            (typeof typedPayload.targetPlayerId !== 'string' ||
              !runoffCandidates.includes(typedPayload.targetPlayerId) ||
              !gameState.players.some(
                (p) => p.id === typedPayload.targetPlayerId && p.isAlive
              ))
          ) {
            throw {
              code: 'INVALID_TARGET',
              message: 'Mục tiêu vòng bỏ phiếu lại không hợp lệ.',
            };
          }

          room.gameState = castRunoffVote(gameState, player.id, typedPayload.targetPlayerId);
          if (!this.maybeAutoFinalizeVote(room)) {
            this.broadcastRoom(room);
          }
          return { voted: true };
        }

        throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha bỏ phiếu biểu quyết.' };
      });
    });

    // 8. Chốt vote ban ngày (Host chốt sớm hoặc tự động)
    socket.on(
      'day:finalizePublicVote',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền chốt biểu quyết.' };
          }

          this.assertNotPaused(room, 'day:finalizePublicVote');

          const phase = room.gameState?.phase;
          if (
            !room.gameState ||
            (phase !== 'DAY_DISCUSS' && phase !== 'DAY_MAYOR_ELECTION' && phase !== 'DAY_RUNOFF')
          ) {
            throw { code: 'INVALID_PHASE', message: 'Không ở pha thảo luận biểu quyết.' };
          }

          if (phase === 'DAY_MAYOR_ELECTION') {
            this.executeFinalizeMayorElection(room);
            return { finalized: true };
          }

          if (phase === 'DAY_DISCUSS' && room.pendingDayVerdict?.isPendingNextNight) {
            throw { code: 'INVALID_PHASE', message: 'Đã chốt kết quả ban ngày, đang chuẩn bị vào Đêm.' };
          }

          if (phase === 'DAY_RUNOFF') {
            this.executeFinalizeRunoffVote(room);
            return { finalized: true };
          }

          if (room.gameState.dayState?.voteLocked) {
            throw { code: 'VOTE_LOCKED', message: 'Phiếu đang bị khóa.' };
          }

          if (!canHostTallyEarly(room.gameState, this.getLeftRoomPlayerIds(room))) {
            throw { code: 'CANNOT_TALLY_YET', message: 'Chưa đủ người chơi gửi phiếu.' };
          }

          this.executeFinalizeDayVote(room);
          return { finalized: true };
        });
      }
    );

    // 8b. Kỹ năng Mục Sư ban ngày (Priest Holy Water)
    socket.on(
      'day:priestAction',
      (payload: ClientPriestActionPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          const targetPlayerId = (payload as { targetPlayerId?: unknown }).targetPlayerId;
          if (typeof token !== 'string') {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          if (typeof targetPlayerId !== 'string' || !targetPlayerId.trim()) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu không hợp lệ.' };
          }

          const player = this.findPlayerByToken(room, token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (!room.gameState || room.gameState.phase !== 'DAY_DISCUSS' || room.pendingDayVerdict?.isPendingNextNight) {
            throw {
              code: 'INVALID_PHASE',
              message: 'Chỉ có thể dùng Nước Thánh trong giờ thảo luận ban ngày.',
            };
          }

          this.assertNotPaused(room, 'day:priestAction');

          const { nextState, hitWolf, killedPlayerId, winOutcome } = executePriestHolyWater(
            room.gameState,
            player.id,
            targetPlayerId
          );
          room.gameState = nextState;

          if (winOutcome || room.gameState.phase === 'GAME_OVER') {
            this.clearUnlockVoteNotice(room);
            this.timerManager.clearRoomTimer(room);
          } else if (room.gameState.phase === 'HUNTER_SHOT') {
            this.clearUnlockVoteNotice(room);
            this.timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');
          } else if (room.gameState.phase === 'MAYOR_SUCCESSION') {
            this.clearUnlockVoteNotice(room);
            this.timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');
          } else if (
            room.gameState.phase === 'DAY_DISCUSS' &&
            this.maybeAutoFinalizeVote(room)
          ) {
            return { hitWolf, killedPlayerId };
          }

          this.broadcastRoom(room);
          return { hitWolf, killedPlayerId };
        });
      }
    );

    // 8c. Kỹ năng Sói Đầu Đàn ban ngày (Alpha Wolf Howl)
    socket.on(
      'day:alphaWolfHowl',
      (payload: ClientAlphaWolfHowlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const rawPayload = payload as unknown as Record<string, unknown>;
          const rawPlayerToken =
            typeof rawPayload.playerToken === 'string'
              ? rawPayload.playerToken
              : typeof rawPayload.token === 'string'
                ? rawPayload.token
                : undefined;
          const rawHostToken =
            typeof rawPayload.hostToken === 'string'
              ? rawPayload.hostToken
              : typeof rawPayload.token === 'string' && room.host.hostToken === rawPayload.token
                ? rawPayload.token
                : undefined;

          let actorId: PlayerId | undefined;
          if (rawPlayerToken) {
            const matchedPlayer = this.findPlayerByToken(room, rawPlayerToken);
            if (matchedPlayer) {
              actorId = matchedPlayer.id;
            }
          }

          if (!actorId && rawHostToken && room.host.hostToken === rawHostToken) {
            const claimedActorId = rawPayload.claimedActorId;
            if (typeof claimedActorId === 'string' && claimedActorId.trim()) {
              actorId = claimedActorId.trim();
            } else if (room.host.isPlayer && room.host.playerId) {
              actorId = room.host.playerId;
            } else {
              throw { code: 'INVALID_PAYLOAD', message: 'Thao tác không hợp lệ.' };
            }
          }

          if (!actorId) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (
            !room.gameState ||
            (room.gameState.phase !== 'DAY_DISCUSS' && room.gameState.phase !== 'DAY_VOTE') ||
            room.pendingDayVerdict?.isPendingNextNight
          ) {
            throw {
              code: 'INVALID_PHASE',
              message: 'Chỉ có thể thực hiện thao tác này trong pha ban ngày.',
            };
          }

          this.assertNotPaused(room, 'day:alphaWolfHowl');

          const rawRequestId = rawPayload.requestId;
          const requestId =
            typeof rawRequestId === 'string' && rawRequestId.trim() ? rawRequestId.trim() : null;
          const dedupeKey = requestId ? `day:alphaWolfHowl:${actorId}:${requestId}` : null;
          if (dedupeKey && room.recentRequestIds?.has(dedupeKey)) {
            const cached = room.recentRequestIds.get(dedupeKey)!;
            if (Date.now() - cached.createdAt < 60_000) {
              return cached.result as { activated: boolean };
            }
            room.recentRequestIds.delete(dedupeKey);
          }

          const actor = room.gameState.players.find((p) => p.id === actorId);
          const effectiveActorRole =
            actor &&
            actor.roleId === 'drunk' &&
            room.gameState.roundNumber >= 3 &&
            actor.drunkRealRoleId
              ? actor.drunkRealRoleId
              : actor?.roleId;
          if (!actor || !actor.isAlive || effectiveActorRole !== 'alpha_wolf') {
            throw { code: 'NOT_AUTHORIZED', message: 'Thao tác không hợp lệ.' };
          }

          const executeAlphaWolfHowlFn = (
            gameEngine as typeof gameEngine & {
              executeAlphaWolfHowl?: (
                state: NonNullable<typeof room.gameState>,
                id: PlayerId
              ) => { nextState: NonNullable<typeof room.gameState> };
            }
          ).executeAlphaWolfHowl;
          if (typeof executeAlphaWolfHowlFn !== 'function') {
            throw { code: 'INTERNAL_ERROR', message: 'Thao tác chưa khả dụng.' };
          }

          let nextState: NonNullable<typeof room.gameState>;
          try {
            ({ nextState } = executeAlphaWolfHowlFn(room.gameState, actor.id));
          } catch {
            throw { code: 'NOT_AUTHORIZED', message: 'Thao tác không hợp lệ.' };
          }

          room.gameState = nextState;

          const result = { activated: true };
          if (dedupeKey) {
            if (!room.recentRequestIds) {
              room.recentRequestIds = new Map();
            }
            if (room.recentRequestIds.size > 100) {
              const cutoff = Date.now() - 60_000;
              for (const [k, v] of room.recentRequestIds.entries()) {
                if (v.createdAt < cutoff) {
                  room.recentRequestIds.delete(k);
                }
              }
            }
            room.recentRequestIds.set(dedupeKey, { createdAt: Date.now(), result });
          }

          this.broadcastRoom(room);
          return result;
        });
      }
    );

    // 9. Bầu cử Trưởng làng Ngày 1
    socket.on(
      'mayor:elect',
      (payload: ClientMayorElectPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'DAY_MAYOR_ELECTION') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha bầu cử Trưởng làng.' };
          }

          this.assertNotPaused(room, 'mayor:elect');

          if (!this.timerManager.isWithinGracePeriod(room)) {
            throw { code: 'VOTE_LOCKED', message: 'Hết thời gian bầu cử.' };
          }

          const gsPlayer = room.gameState.players.find((p) => p.id === player.id);
          if (!gsPlayer?.isAlive) {
            throw { code: 'PLAYER_DEAD', message: 'Người chơi đã chết không thể bầu Trưởng làng.' };
          }
          if (
            payload.candidateId !== null &&
            (typeof payload.candidateId !== 'string' ||
              !room.gameState.players.some((p) => p.id === payload.candidateId && p.isAlive))
          ) {
            throw { code: 'INVALID_TARGET', message: 'Ứng viên Trưởng làng không hợp lệ.' };
          }

          room.gameState = castMayorBallot(room.gameState, player.id, payload.candidateId);
          if (!this.maybeAutoFinalizeVote(room)) {
            this.broadcastRoom(room);
          }
          return { voted: true };
        });
      }
    );

    // 10. Phát súng Thợ săn (Hunter Shot)
    socket.on(
      'hunter:shot',
      (payload: ClientHunterShotPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'HUNTER_SHOT') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha Thợ săn nổ súng.' };
          }

          this.assertNotPaused(room, 'hunter:shot');

          if (room.gameState.pendingHunterShotPlayerId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Bạn không phải Thợ săn được nổ súng.' };
          }

          if (!this.timerManager.isWithinGracePeriod(room)) {
            throw { code: 'VOTE_LOCKED', message: 'Hết thời gian nổ súng.' };
          }

          this.timerManager.clearRoomTimer(room);
          const { nextState, winOutcome, resumedInterruptedNight } = executeHunterShot(
            room.gameState,
            payload.targetPlayerId
          );
          room.gameState = nextState;

          this.routePostHunterPhase(room, winOutcome, resumedInterruptedNight);
          return { shot: true };
        });
      }
    );

    // 11. Truyền huy hiệu Trưởng làng (Mayor Succession)
    socket.on(
      'mayor:transfer',
      (payload: ClientMayorTransferPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'MAYOR_SUCCESSION') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha truyền huy hiệu.' };
          }

          this.assertNotPaused(room, 'mayor:transfer');

          if (room.gameState.pendingMayorSuccessionPlayerId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Bạn không phải Trưởng làng qua đời.' };
          }

          if (!this.timerManager.isWithinGracePeriod(room)) {
            throw { code: 'VOTE_LOCKED', message: 'Hết thời gian truyền huy hiệu.' };
          }

          this.timerManager.clearRoomTimer(room);
          const { nextState, winOutcome, resumedInterruptedNight } = executeMayorSuccession(
            room.gameState,
            payload.successorPlayerId
          );
          room.gameState = nextState;

          this.routePostMayorSuccessionPhase(room, winOutcome, resumedInterruptedNight);
          return { transferred: true };
        });
      }
    );

    // 11b. Sự kiện Trăng: Cầu Hồn (Seance) & Dư Âm Cuối Cùng (Last Echo)
    socket.on(
      'seance:pickQuestion',
      (payload: ClientSeancePickQuestionPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          if (room.gameState?.phase !== 'LUNAR_SEANCE') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Cầu Hồn.' };
          }
          this.assertNotPaused(room, 'seance:pickQuestion');
          const seance = room.gameState.lunarState?.seanceState;
          if (!seance || seance.stage !== 'PICK_QUESTION' || seance.mediumPlayerId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Bạn không có quyền chọn câu hỏi lúc này.' };
          }
          const nextState = applySeancePickQuestion(
            room.gameState,
            player.id,
            payload.questionId
          );
          if (nextState.lunarState?.seanceState?.stage !== 'WAIT_ANSWER') {
            throw { code: 'INVALID_TARGET', message: 'Câu hỏi Cầu Hồn không hợp lệ.' };
          }
          room.gameState = nextState;
          this.broadcastRoom(room);
          return { picked: true };
        });
      }
    );

    socket.on(
      'seance:answer',
      (payload: ClientSeanceAnswerPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          if (room.gameState?.phase !== 'LUNAR_SEANCE') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Cầu Hồn.' };
          }
          this.assertNotPaused(room, 'seance:answer');
          if (payload.answer !== 'YES' && payload.answer !== 'NO') {
            throw { code: 'INVALID_TARGET', message: 'Câu trả lời Cầu Hồn chỉ chấp nhận YES hoặc NO.' };
          }
          const seance = room.gameState.lunarState?.seanceState;
          if (!seance || seance.stage !== 'WAIT_ANSWER' || seance.targetDeadPlayerId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Bạn không phải linh hồn được gọi lúc này.' };
          }
          room.gameState = applySeanceAnswer(room.gameState, player.id, payload.answer);
          if (room.gameState.phase === 'DAY_DISCUSS') {
            this.startDayDiscussion(room);
          }
          this.broadcastRoom(room);
          return { answered: true };
        });
      }
    );

    socket.on(
      'lunar:submitLastEcho',
      (payload: ClientLastEchoSubmitPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          if (room.gameState?.phase !== 'LAST_ECHO_MARK') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Dư Âm Cuối Cùng.' };
          }
          this.assertNotPaused(room, 'lunar:submitLastEcho');
          const lastEcho = room.gameState.lunarState?.lastEchoState;
          if (!lastEcho || lastEcho.activeExecutorId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Không phải lượt Dư Âm Cuối Cùng của bạn.' };
          }
          room.gameState = applyLastEchoChoice(
            room.gameState,
            player.id,
            payload.targetPlayerId ?? null
          );
          this.routePostLastEchoPhase(room);
          return { submitted: true };
        });
      }
    );

    socket.on(
      'lunar:retributionPickTarget',
      (
        payload: { roomCode: string; token: string; targetPlayerId: PlayerId },
        cb?: (res: ServerResponse) => void
      ) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          const ret = room.gameState?.lunarState?.retributionState;
          if (!room.gameState || !ret || ret.stage !== 'PICK_TARGET') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Oan Hồn Chỉ Mặt.' };
          }
          this.assertNotPaused(room, 'lunar:retributionPickTarget');
          if (ret.accuserId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Chỉ người vừa chết mới được chỉ định.' };
          }
          room.gameState = pickRetributionTarget(room.gameState, player.id, payload.targetPlayerId);
          this.startPendingDayVoteLunarTimer(room);
          this.broadcastRoom(room);
          return { submitted: true };
        });
      }
    );

    socket.on(
      'lunar:retributionGuarantee',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          const ret = room.gameState?.lunarState?.retributionState;
          if (!room.gameState || !ret || ret.stage !== 'GUARANTEE') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha bảo lãnh.' };
          }
          this.assertNotPaused(room, 'lunar:retributionGuarantee');
          room.gameState = submitRetributionGuarantee(room.gameState, player.id);
          if (room.gameState.phase !== 'DAY_VOTE') {
            this.routePostLastEchoPhase(room);
          } else {
            this.startPendingDayVoteLunarTimer(room);
            this.broadcastRoom(room);
          }
          return { submitted: true };
        });
      }
    );

    socket.on(
      'lunar:nightmarePoint',
      (
        payload: { roomCode: string; token: string; targetPlayerId: PlayerId | null },
        cb?: (res: ServerResponse) => void
      ) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          const nm = room.gameState?.lunarState?.nightmareState;
          if (!room.gameState || !nm || nm.activeVoterId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Chưa tới lượt chỉ điểm của bạn.' };
          }
          this.assertNotPaused(room, 'lunar:nightmarePoint');
          room.gameState = submitNightmarePoint(
            room.gameState,
            player.id,
            payload.targetPlayerId ?? null
          );
          if (room.gameState.phase === 'DAY_RUNOFF') {
            const runoffGen = room.gameGeneration;
            this.timerManager.startMayorElectionTimer(
              room,
              () => {
                this.finalizeRunoffVote(room, runoffGen);
              },
              30
            );
            room.timers.phase = 'DAY_RUNOFF';
            this.broadcastRoom(room);
          } else if (room.gameState.phase !== 'DAY_VOTE') {
            this.routePostLastEchoPhase(room);
          } else {
            this.startPendingDayVoteLunarTimer(room);
            this.broadcastRoom(room);
          }
          return { submitted: true };
        });
      }
    );

    // 12. Điều khiển Host: Pause / Resume / Extend / EmergencyEliminate / Rematch
    socket.on(
      'host:pause',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền tạm dừng.' };
          }
          const phase = room.gameState?.phase;
          if (!room.gameState || !isPausablePhase(phase)) {
            throw { code: 'PAUSE_NOT_ALLOWED', message: 'Không thể tạm dừng ở pha hiện tại.' };
          }
          const ok = this.timerManager.pauseTimer(room);
          if (!ok) {
            throw { code: 'PAUSE_NOT_ALLOWED', message: 'Không thể tạm dừng lúc này.' };
          }
          this.broadcastRoom(room);
          return { paused: true };
        });
      }
    );

    socket.on(
      'host:resume',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền tiếp tục.' };
          }
          const expectedGeneration = room.gameGeneration;
          const expectedNightTurnIndex = room.currentNightTurnIndex;
          if (
            room.timers.isPaused &&
            room.timers.pausedAt != null &&
            room.currentNightTurnStartedAt != null
          ) {
            room.currentNightTurnStartedAt += Math.max(
              0,
              this.timerManager.getNow() - room.timers.pausedAt
            );
          }
          const ok = this.timerManager.resumeTimer(
            room,
            () => this.handleTimerExpiry(room, expectedGeneration, expectedNightTurnIndex),
            () => this.broadcastRoom(room)
          );
          if (!ok) {
            throw { code: 'PAUSE_NOT_ALLOWED', message: 'Không thể tiếp tục lúc này.' };
          }
          this.broadcastRoom(room);
          return { resumed: true };
        });
      }
    );

    socket.on(
      'host:extendTime',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền gia hạn thời gian.' };
          }
          if (!room.gameState || room.gameState.phase !== 'DAY_DISCUSS' || room.pendingDayVerdict?.isPendingNextNight) {
            throw {
              code: 'INVALID_PHASE',
              message: 'Chỉ có thể gia hạn thời gian trong pha thảo luận ngày.',
            };
          }
          const expectedGeneration = room.gameGeneration;
          const ok = this.timerManager.extendDayTimer(room, () =>
            this.finalizeDayVote(room, expectedGeneration)
          );
          if (!ok) {
            throw {
              code: 'MAX_EXTENSIONS_REACHED',
              message: 'Đã đạt tối đa 2 lần gia hạn hoặc không ở pha thảo luận.',
            };
          }
          this.broadcastRoom(room);
          return { extended: true };
        });
      }
    );

    socket.on(
      'host:unlockVote',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền mở hòm phiếu sớm.' };
          }
          if (!room.gameState || room.gameState.phase !== 'DAY_DISCUSS' || room.pendingDayVerdict?.isPendingNextNight) {
            throw { code: 'INVALID_PHASE', message: 'Chỉ có thể mở khóa phiếu trong pha thảo luận ngày.' };
          }
          this.assertNotPaused(room, 'host:unlockVote');
          const ok = this.timerManager.unlockVoteEarly(room);
          if (ok) {
            const unlockNotice = 'Quản trò đã mở hòm phiếu sớm!';
            if (!room.publicHistoryLogs.includes(unlockNotice)) {
              room.publicHistoryLogs.push(unlockNotice);
            }
            this.triggerDelayedDayDeathsOnVoteOpen(room);
            this.broadcastRoom(room);
          }
          return { unlocked: ok };
        });
      }
    );

    socket.on(
      'host:emergencyEliminate',
      (payload: ClientEmergencyEliminatePayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền loại khẩn cấp.' };
          }
          const prevPhase = room.gameState?.phase;
          const prevLastEchoExecutorId =
            room.gameState?.lunarState?.lastEchoState?.activeExecutorId ?? null;
          const prevRetribution = room.gameState?.lunarState?.retributionState;
          const wasRetributionTarget =
            prevPhase === 'DAY_VOTE' &&
            prevRetribution?.stage === 'GUARANTEE' &&
            prevRetribution.targetId === payload.targetPlayerId;
          const targetSocketId = room.players.get(payload.targetPlayerId)?.socketId ?? null;
          const wasInLobby = room.gameState === null;
          this.roomService.emergencyEliminate(
            payload.roomCode,
            payload.token,
            payload.targetPlayerId
          );
          this.evictSocketFromRoom(
            targetSocketId,
            room.roomCode,
            'HOST_KICKED',
            wasInLobby
              ? 'Bạn đã được Quản trò mời rời khỏi phòng.'
              : 'Bạn đã bị Quản trò loại khẩn cấp khỏi bàn chơi.'
          );

          if (room.gameState) {
            if (room.gameState.phase === 'GAME_OVER') {
              this.timerManager.clearRoomTimer(room);
            } else if (
              room.gameState.phase === 'HUNTER_SHOT' &&
              prevPhase !== 'HUNTER_SHOT'
            ) {
              this.timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');
            } else if (
              room.gameState.phase === 'MAYOR_SUCCESSION' &&
              prevPhase !== 'MAYOR_SUCCESSION'
            ) {
              this.timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');
            } else if (prevPhase === 'LUNAR_SEANCE' && room.gameState.phase === 'DAY_DISCUSS') {
              this.startDayDiscussion(room);
            } else if (prevPhase === 'LAST_ECHO_MARK') {
              if (room.gameState.phase === 'NIGHT') {
                this.startNewNight(room);
                return { eliminated: true };
              }
              if (
                room.gameState.phase === 'LAST_ECHO_MARK' &&
                prevLastEchoExecutorId !==
                  (room.gameState.lunarState?.lastEchoState?.activeExecutorId ?? null)
              ) {
                this.timerManager.enterUntimedPhase(room, 'LAST_ECHO_MARK');
              }
            } else if (prevPhase === 'DAY_VOTE' && room.gameState.phase === 'DAY_VOTE') {
              const ret = room.gameState.lunarState?.retributionState;
              if (ret && ret.stage === 'GUARANTEE') {
                if (wasRetributionTarget) {
                  ret.stage = 'RESOLVED';
                  room.gameState = executeDayVote(room.gameState, null).nextState;
                } else if (ret.targetId) {
                  const livingNonTargetCount = room.gameState.players.filter(
                    (p) => p.isAlive && p.id !== ret.targetId
                  ).length;
                  if (livingNonTargetCount < 2) {
                    room.gameState = resolveRetributionTimeout(
                      room.gameState,
                      crypto.randomInt(1, 1_000_000)
                    );
                  }
                }
                if (room.gameState.phase !== 'DAY_VOTE') {
                  this.routePostLastEchoPhase(room);
                  return { eliminated: true };
                }
                this.startPendingDayVoteLunarTimer(room);
              }

              const nm = room.gameState.lunarState?.nightmareState;
              if (nm) {
                if (nm.activeVoterId === payload.targetPlayerId) {
                  room.gameState = submitNightmarePoint(
                    room.gameState,
                    payload.targetPlayerId,
                    null
                  );
                } else if (nm.queuePlayerIds.includes(payload.targetPlayerId)) {
                  nm.queuePlayerIds = nm.queuePlayerIds.filter(
                    (id) => id !== payload.targetPlayerId
                  );
                }
                if (room.gameState.phase === 'DAY_RUNOFF') {
                  const runoffGen = room.gameGeneration;
                  this.timerManager.startMayorElectionTimer(
                    room,
                    () => {
                      this.finalizeRunoffVote(room, runoffGen);
                    },
                    30
                  );
                  room.timers.phase = 'DAY_RUNOFF';
                  this.broadcastRoom(room);
                  return { eliminated: true };
                }
                if (room.gameState.phase !== 'DAY_VOTE') {
                  this.routePostLastEchoPhase(room);
                  return { eliminated: true };
                }
                this.startPendingDayVoteLunarTimer(room);
              }
            } else if (room.gameState.phase === 'NIGHT') {
              this.evaluateNightTurnProgress(room);
            } else if (room.gameState.phase === 'FIRST_NIGHT_SETUP') {
              if (this.maybeCompleteRoleReveal(room)) {
                return { eliminated: true };
              }
            } else if (this.maybeAutoFinalizeVote(room)) {
              return { eliminated: true };
            }
          }

          this.broadcastRoom(room);
          return { eliminated: true };
        });
      }
    );

    socket.on(
      'host:skipNightTurn',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string' || room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền bỏ qua lượt đêm.' };
          }
          if (!room.gameState || room.gameState.phase !== 'NIGHT') {
            throw { code: 'INVALID_PHASE', message: 'Chỉ có thể bỏ qua lượt trong Pha Đêm.' };
          }
          if (room.nightIntroUntil != null) {
            throw { code: 'INVALID_PHASE', message: 'Đang trong thời gian chuẩn bị vào Đêm.' };
          }
          this.assertNotPaused(room, 'host:skipNightTurn');

          this.timerManager.clearNightDisconnectGraceTimer(room.roomCode);
          this.schedulePostActionNightAdvance(room);
          this.broadcastRoom(room);
          return { skipped: true };
        });
      }
    );

    socket.on(
      'host:skipSpecialPhase',
      (payload: ClientSkipSpecialPhasePayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string' || room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền bỏ qua pha đặc biệt.' };
          }
          if (!room.gameState) {
            throw { code: 'GAME_NOT_STARTED', message: 'Ván chơi chưa bắt đầu.' };
          }
          this.assertNotPaused(room, 'host:skipSpecialPhase');

          const currentPhase = room.gameState.phase;
          if (currentPhase !== payload.expectedPhase) {
            throw {
              code: 'INVALID_PHASE',
              message: 'Pha hiện tại đã thay đổi, không thể bỏ qua.',
            };
          }

          if (currentPhase === 'HUNTER_SHOT') {
            const currentActorId = room.gameState.pendingHunterShotPlayerId ?? null;
            if (currentActorId != null && payload.expectedActorId !== currentActorId) {
              throw { code: 'NOT_YOUR_TURN', message: 'Người giữ lượt Thợ Săn đã thay đổi.' };
            }
            const { nextState, winOutcome, resumedInterruptedNight } = executeHunterShot(
              room.gameState,
              null
            );
            room.gameState = nextState;
            this.routePostHunterPhase(room, winOutcome, resumedInterruptedNight);
            return { skipped: true };
          }

          if (currentPhase === 'MAYOR_SUCCESSION') {
            const currentActorId = room.gameState.pendingMayorSuccessionPlayerId ?? null;
            if (currentActorId != null && payload.expectedActorId !== currentActorId) {
              throw {
                code: 'NOT_YOUR_TURN',
                message: 'Người giữ lượt kế vị Trưởng Làng đã thay đổi.',
              };
            }
            const { nextState, winOutcome, resumedInterruptedNight } = executeMayorSuccession(
              room.gameState,
              null
            );
            room.gameState = nextState;
            this.routePostMayorSuccessionPhase(room, winOutcome, resumedInterruptedNight);
            return { skipped: true };
          }

          if (currentPhase === 'LUNAR_SEANCE') {
            const seance = room.gameState.lunarState?.seanceState;
            if (!seance || seance.stage === 'RESOLVED') {
              throw { code: 'INVALID_PHASE', message: 'Phiên Cầu Hồn đã kết thúc.' };
            }
            const currentActorId =
              seance.stage === 'PICK_QUESTION' ? seance.mediumPlayerId : seance.targetDeadPlayerId;
            if (payload.expectedActorId !== currentActorId) {
              throw { code: 'NOT_YOUR_TURN', message: 'Người giữ lượt Cầu Hồn đã thay đổi.' };
            }
            room.gameState = resolveSeanceTimeout(room.gameState, { reason: 'HOST_SKIP' });
            if (room.gameState.phase === 'DAY_DISCUSS') {
              this.startDayDiscussion(room);
            }
            this.broadcastRoom(room);
            return { skipped: true };
          }

          if (currentPhase === 'LAST_ECHO_MARK') {
            const currentActorId =
              room.gameState.lunarState?.lastEchoState?.activeExecutorId ?? null;
            if (!currentActorId) {
              throw { code: 'INVALID_PHASE', message: 'Không có người giữ lượt Lời Trăng Trối.' };
            }
            if (payload.expectedActorId !== currentActorId) {
              throw {
                code: 'NOT_YOUR_TURN',
                message: 'Người giữ lượt Lời Trăng Trối đã thay đổi.',
              };
            }
            room.gameState = resolveLastEchoTimeout(room.gameState);
            this.routePostLastEchoPhase(room);
            return { skipped: true };
          }

          if (currentPhase === 'DAY_VOTE') {
            const ret = room.gameState.lunarState?.retributionState;
            if (ret && (ret.stage === 'PICK_TARGET' || ret.stage === 'GUARANTEE')) {
              const currentActorId =
                ret.stage === 'PICK_TARGET' ? ret.accuserId : (ret.targetId ?? null);
              if (currentActorId != null && payload.expectedActorId !== currentActorId) {
                throw {
                  code: 'NOT_YOUR_TURN',
                  message: 'Trạng thái Oan Hồn Chỉ Mặt đã thay đổi.',
                };
              }
              room.gameState = resolveRetributionTimeout(
                room.gameState,
                crypto.randomInt(1, 1_000_000)
              );
              if (room.gameState.phase !== 'DAY_VOTE') {
                this.routePostLastEchoPhase(room);
              } else {
                this.startPendingDayVoteLunarTimer(room);
                this.broadcastRoom(room);
              }
              return { skipped: true };
            }

            const nm = room.gameState.lunarState?.nightmareState;
            if (nm?.activeVoterId) {
              const currentActorId = nm.activeVoterId;
              if (payload.expectedActorId !== currentActorId) {
                throw { code: 'NOT_YOUR_TURN', message: 'Người giữ lượt Ác Mộng đã thay đổi.' };
              }
              room.gameState = submitNightmarePoint(room.gameState, currentActorId, null);
              if (room.gameState.phase === 'DAY_RUNOFF') {
                const runoffGen = room.gameGeneration;
                this.timerManager.startMayorElectionTimer(
                  room,
                  () => {
                    this.finalizeRunoffVote(room, runoffGen);
                  },
                  30
                );
                room.timers.phase = 'DAY_RUNOFF';
                this.broadcastRoom(room);
              } else if (room.gameState.phase !== 'DAY_VOTE') {
                this.routePostLastEchoPhase(room);
              } else {
                this.startPendingDayVoteLunarTimer(room);
                this.broadcastRoom(room);
              }
              return { skipped: true };
            }
          }

          throw {
            code: 'INVALID_PHASE',
            message: 'Pha hiện tại không phải pha đặc biệt có thể bỏ qua.',
          };
        });
      }
    );

    socket.on(
      'host:proceedToNextNight',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string' || room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền chuyển sang Ban Đêm.' };
          }
          if (!room.gameState || !room.pendingDayVerdict?.isPendingNextNight) {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở màn hình tổng kết trước khi vào Đêm.' };
          }
          this.assertNotPaused(room, 'host:proceedToNextNight');
          this.proceedFromDuskToNight(room);
          return { proceeded: true };
        });
      }
    );

    socket.on(
      'host:rematch',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền tái đấu.' };
          }
          const result = this.roomService.rematch(payload.roomCode, payload.token);
          this.broadcastRoom(room);
          return { rematched: true, alreadyInLobby: result.alreadyInLobby };
        });
      }
    );

    socket.on(
      'host:abort_to_lobby',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string' || room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền hủy ván về sảnh.' };
          }
          this.timerManager.clearRoomTimer(room);
          const result = this.roomService.abortToLobby(room.roomCode, token);
          this.broadcastRoom(room);
          return result;
        });
      }
    );

    socket.on(
      'host:end_to_summary',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string' || room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền kết thúc ván sớm.' };
          }
          if (!room.gameState) {
            throw { code: 'GAME_NOT_STARTED', message: 'Ván chơi chưa bắt đầu.' };
          }
          this.timerManager.clearRoomTimer(room);
          const result = this.roomService.endGameToSummary(room.roomCode, token);
          this.broadcastRoom(room);
          return result;
        });
      }
    );

    socket.on(
      'host:close_room',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueueWithPayload(payload, cb, async (room) => {
          const token = (payload as { token?: unknown }).token;
          if (typeof token !== 'string' || room.host.hostToken !== token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền đóng phòng.' };
          }
          this.closeRoomInternal(room, 'HOST_CLOSED', 'Quản trò đã đóng phòng.');
          return { closed: true };
        });
      }
    );

    // 13. Ngắt kết nối socket
    socket.on('disconnect', (reason: string) => {
      const info = this.roomService.handleSocketDisconnect(socket.id);
      if (info) {
        this.roomService.syncRoomConnectionActivity(info.roomCode);
        const room = this.roomService.getRoom(info.roomCode);
        if (room) {
          const phase = room.gameState?.phase ?? 'LOBBY';
          const connectedPlayers = Array.from(room.players.values()).filter(
            (p) => p.isConnected && !p.leftRoom
          ).length;
          // eslint-disable-next-line no-console
          console.info(
            `[Disconnect] room=${info.roomCode} phase=${phase} isHost=${info.isHost} reason=${reason ?? 'unknown'} connectedPlayers=${connectedPlayers}`
          );
          if (info.isHost) {
            this.timerManager.startHostFailoverTimer(room.roomCode, () => {
              const queue = this.roomService.getCommandQueue(room.roomCode);
              void queue.enqueue(async () => {
                const liveRoom = this.roomService.getRoom(room.roomCode);
                if (!liveRoom || liveRoom.host.socketId !== null) return;
                const transferred = this.roomService.transferHostToNextPlayer(liveRoom.roomCode);
                if (transferred) {
                  this.io.to(liveRoom.roomCode).emit('room:hostTransferred', transferred);
                  this.broadcastRoom(liveRoom);
                } else {
                  liveRoom.hostTransferPending = true;
                }
              });
            });
          }
          if (room.gameState?.phase === 'NIGHT' && room.nightIntroUntil == null) {
            this.evaluateNightTurnProgress(room);
          }
          this.broadcastRoomReconnect(room);
        }
      }
      if (this.connectedSocketIds.delete(socket.id)) {
        this.broadcastPresence();
      }
    });
  }

  // -------------------------------------------------------------
  // Điều phối Pha & Timer Callbacks
  // -------------------------------------------------------------

  private static readonly POST_ACTION_ADVANCE_DEFAULT_SEC = 2;
  private static readonly POST_ACTION_ADVANCE_INVESTIGATION_SEC = 6;
  private static readonly INVESTIGATION_NIGHT_TURN_KEYS = new Set([
    'seer',
    'night_seer',
    'apprentice_seer',
    'night_apprentice_seer',
    'aura_seer',
    'night_aura_seer',
    'sorcerer',
    'night_sorcerer',
    'fox',
    'night_fox',
    'pi',
    'night_pi',
    'medium',
    'night_medium',
  ]);

  private getLeftRoomPlayerIds(room: RoomState): Set<PlayerId> {
    const ids = new Set<PlayerId>();
    for (const player of room.players.values()) {
      if (player.leftRoom) {
        ids.add(player.id);
      }
    }
    return ids;
  }

  private getRoleRevealStatus(room: RoomState): {
    totalCount: number;
    confirmedCount: number;
    allConfirmed: boolean;
  } {
    if (!room.gameState || room.gameState.phase !== 'FIRST_NIGHT_SETUP') {
      return { totalCount: 0, confirmedCount: 0, allConfirmed: false };
    }
    const activeAlive = room.gameState.players.filter(
      (p) => p.isAlive && !room.players.get(p.id)?.leftRoom
    );
    const alivePlayers =
      activeAlive.length > 0 ? activeAlive : room.gameState.players.filter((p) => p.isAlive);
    const confirmedCount = alivePlayers.filter((p) => room.roleRevealAcks.has(p.id)).length;
    return {
      totalCount: alivePlayers.length,
      confirmedCount,
      allConfirmed: alivePlayers.length > 0 && confirmedCount === alivePlayers.length,
    };
  }

  private maybeCompleteRoleReveal(room: RoomState): boolean {
    if (!room.gameState || room.gameState.phase !== 'FIRST_NIGHT_SETUP') {
      return false;
    }
    const { allConfirmed } = this.getRoleRevealStatus(room);
    if (allConfirmed) {
      this.enterFirstNightWithIntro(room);
      return true;
    }
    return false;
  }

  private isRealNightTurn(turn: { canAct: boolean; activePlayerIds: string[] } | undefined): boolean {
    return Boolean(turn && turn.canAct && turn.activePlayerIds.length > 0);
  }

  private getLivingActiveNightActors(room: RoomState): PlayerId[] {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (!currentTurn || !this.isRealNightTurn(currentTurn) || !room.gameState) {
      return [];
    }
    return currentTurn.activePlayerIds.filter((id) => {
      const gsPlayer = room.gameState?.players.find((p) => p.id === id);
      const roomPlayer = room.players.get(id);
      return Boolean(gsPlayer?.isAlive && !roomPlayer?.leftRoom);
    });
  }

  private doesWolfPackNeedFinalConfirm(room: RoomState): boolean {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (!currentTurn) return false;
    const isWolfPackTurn =
      currentTurn.turnKey === 'wolf_pack' || currentTurn.turnKey === 'night_wolf_pack';
    if (!isWolfPackTurn) return false;
    return this.getLivingActiveNightActors(room).length >= 2;
  }

  private areAllStep1NightActorsDone(room: RoomState): boolean {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (!currentTurn || !this.isRealNightTurn(currentTurn) || !room.gameState) {
      return false;
    }
    return currentTurn.activePlayerIds.every((id) => {
      const gsPlayer = room.gameState?.players.find((p) => p.id === id);
      const roomPlayer = room.players.get(id);
      return !gsPlayer?.isAlive || Boolean(roomPlayer?.leftRoom) || room.nightActionAcks.has(id);
    });
  }

  private areAllActiveNightActorsDone(room: RoomState): boolean {
    if (!this.areAllStep1NightActorsDone(room)) {
      return false;
    }
    if (this.doesWolfPackNeedFinalConfirm(room)) {
      const livingActive = this.getLivingActiveNightActors(room);
      return livingActive.every((id) => room.wolfPackFinalConfirmIds?.has(id));
    }
    return true;
  }

  private evaluateNightTurnProgress(room: RoomState): void {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (
      !room.gameState ||
      room.gameState.phase !== 'NIGHT' ||
      room.nightIntroUntil != null ||
      !currentTurn ||
      !this.isRealNightTurn(currentTurn)
    ) {
      return;
    }
    if (room.timers.isPaused || room.nightPostActionPending) {
      return;
    }

    if (this.areAllActiveNightActorsDone(room)) {
      this.timerManager.clearNightDisconnectGraceTimer(room.roomCode);
      this.schedulePostActionNightAdvance(room);
      return;
    }

    const pendingActiveIds = currentTurn.activePlayerIds.filter((id) => {
      const gsPlayer = room.gameState?.players.find((p) => p.id === id);
      const roomPlayer = room.players.get(id);
      return Boolean(gsPlayer?.isAlive && !roomPlayer?.leftRoom && !room.nightActionAcks.has(id));
    });

    if (
      pendingActiveIds.length > 0 &&
      pendingActiveIds.every((id) => !room.players.get(id)?.isConnected)
    ) {
      const expectedGeneration = room.gameGeneration;
      const expectedTurnIndex = room.currentNightTurnIndex;
      const isWolfPackTurn =
        currentTurn.turnKey === 'wolf_pack' ||
        currentTurn.turnKey === 'werewolf' ||
        currentTurn.turnKey === 'night_wolf_pack';
      const remainingSec =
        room.timers.deadlineAt != null
          ? Math.max(0, Math.ceil((room.timers.deadlineAt - this.timerManager.getNow()) / 1000))
          : DEFAULT_NIGHT_DISCONNECT_GRACE_SEC;
      // Không để grace timer 30s cắt sớm các lượt vai đơn ngắn (vd 45s/60s); chỉ rút ngắn lượt Bầy Sói dài.
      const effectiveGraceSec = isWolfPackTurn
        ? DEFAULT_NIGHT_DISCONNECT_GRACE_SEC
        : Math.max(DEFAULT_NIGHT_DISCONNECT_GRACE_SEC, remainingSec);
      this.timerManager.startNightDisconnectGraceTimer(
        room,
        () => {
          this.handleNightDisconnectGraceTimeout(room, expectedGeneration, expectedTurnIndex);
        },
        effectiveGraceSec
      );
    } else {
      this.timerManager.clearNightDisconnectGraceTimer(room.roomCode);
    }
  }

  private handleNightDisconnectGraceTimeout(
    room: RoomState,
    expectedGeneration: number,
    expectedTurnIndex: number
  ): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || room.gameState.phase !== 'NIGHT') return;
      if (room.gameGeneration !== expectedGeneration) return;
      if (room.currentNightTurnIndex !== expectedTurnIndex) return;
      if (room.timers.isPaused || room.nightPostActionPending) return;

      const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
      if (!currentTurn || !this.isRealNightTurn(currentTurn)) return;

      const stillPendingConnected = currentTurn.activePlayerIds.some((id) => {
        const gsPlayer = room.gameState?.players.find((p) => p.id === id);
        const roomPlayer = room.players.get(id);
        return Boolean(
          gsPlayer?.isAlive &&
            !roomPlayer?.leftRoom &&
            roomPlayer?.isConnected &&
            !room.nightActionAcks.has(id)
        );
      });

      if (!stillPendingConnected) {
        this.schedulePostActionNightAdvance(room);
      }
    });
  }

  private schedulePostActionNightAdvance(room: RoomState): void {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (!currentTurn) return;
    room.nightPostActionPending = true;
    this.timerManager.clearNightDisconnectGraceTimer(room.roomCode);
    const expectedGeneration = room.gameGeneration;
    const expectedTurnIndex = room.currentNightTurnIndex;
    const { minSec } = this.timerManager.getNightDelayRangeSec();
    const effectiveMinSec = computeMultiDevicePostActionFloorSec(currentTurn.turnKey, minSec);
    const baseDelaySec = SocketGateway.INVESTIGATION_NIGHT_TURN_KEYS.has(currentTurn.turnKey)
      ? SocketGateway.POST_ACTION_ADVANCE_INVESTIGATION_SEC
      : SocketGateway.POST_ACTION_ADVANCE_DEFAULT_SEC;
    const isWhiteWolfTurn =
      currentTurn.turnKey === 'white_wolf' || currentTurn.turnKey === 'night_white_wolf';
    const now = this.timerManager.getNow();
    const elapsedMs = Math.max(0, now - (room.currentNightTurnStartedAt ?? now));
    const minFloorRemainingSec =
      effectiveMinSec >= 7 && !isWhiteWolfTurn
        ? Math.ceil(Math.max(0, effectiveMinSec * 1000 - elapsedMs) / 1000)
        : 0;
    let delaySec = Math.max(baseDelaySec, minFloorRemainingSec);

    if (
      (currentTurn.turnKey === 'white_wolf' || currentTurn.turnKey === 'night_white_wolf') &&
      room.gameState
    ) {
      const whiteWolfId = currentTurn.activePlayerIds[0];
      const hasLivingWolfTeammate = room.gameState.players.some(
        (p) =>
          p.isAlive &&
          p.id !== whiteWolfId &&
          (p.faction === 'WEREWOLF' || p.roleId === 'werewolf')
      );
      if (!hasLivingWolfTeammate) {
        const { maxSec } = this.timerManager.getNightDelayRangeSec();
        const floorMs =
          maxSec >= 7 ? computeWhiteWolfNoTargetFloorMs() : Math.max(0, maxSec) * 1000;
        const now = this.timerManager.getNow();
        const elapsedMs = Math.max(0, now - (room.currentNightTurnStartedAt ?? now));
        delaySec = Math.max(
          SocketGateway.POST_ACTION_ADVANCE_DEFAULT_SEC,
          Math.ceil(Math.max(0, floorMs - elapsedMs) / 1000)
        );
      }
    }

    this.timerManager.startNightTurnTimer(
      room,
      () => {
        this.advanceNightTurn(room, expectedGeneration, expectedTurnIndex);
      },
      delaySec
    );
  }

  /**
   * Điều phối timer lượt đêm:
   * - Lượt thật (có người sống cần hành động): chạy đồng hồ cố định theo vai (Sói 120s, vai khác 30s) để tránh treo.
   * - Lượt giả (vai đã chết): giữ fake delay 7–14s để tránh lộ thông tin và không treo ván.
   */
  private startCurrentNightTurnTimer(room: RoomState): void {
    room.nightPostActionPending = false;
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (!currentTurn) {
      this.resolveNightAndTransition(room);
      return;
    }

    room.currentNightTurnStartedAt = this.timerManager.getNow();
    const expectedGeneration = room.gameGeneration;
    const expectedTurnIndex = room.currentNightTurnIndex;

    if (this.isRealNightTurn(currentTurn) && !this.areAllActiveNightActorsDone(room)) {
      const turnDurationSec = getNightTurnDurationSeconds(currentTurn.turnKey, room.settings);
      this.timerManager.startNightTurnTimer(
        room,
        () => {
          this.handleNightTurnTimeout(room, expectedGeneration, expectedTurnIndex);
        },
        turnDurationSec
      );
      this.evaluateNightTurnProgress(room);
      return;
    }

    room.nightPostActionPending = true;
    this.timerManager.startNightTurnTimer(
      room,
      () => {
        this.advanceNightTurn(room, expectedGeneration, expectedTurnIndex);
      },
      undefined,
      currentTurn.turnKey
    );
  }

  private handleNightTurnTimeout(
    room: RoomState,
    expectedGeneration: number,
    expectedTurnIndex: number
  ): void {
    this.advanceNightTurn(room, expectedGeneration, expectedTurnIndex);
  }

  /**
   * Chuyển tiếp lượt Đêm tiếp theo hoặc chốt Đêm.
   */
  private advanceNightTurn(
    room: RoomState,
    expectedGeneration?: number,
    expectedTurnIndex?: number
  ): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || room.gameState.phase !== 'NIGHT') return;
      if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;
      if (expectedTurnIndex !== undefined && room.currentNightTurnIndex !== expectedTurnIndex) {
        return;
      }
      if (room.timers.isPaused) return;

      this.timerManager.clearNightDisconnectGraceTimer(room.roomCode);
      room.nightPostActionPending = false;

      const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
      if (currentTurn && room.gameState) {
        const seed = room.currentNightSeed ?? crypto.randomInt(1, 1_000_000);
        room.currentNightSeed = seed;
        applyNightTurnTimeoutFallback({
          gameState: room.gameState,
          settings: room.settings,
          accumulator: room.nightActionsAccumulator,
          turn: currentTurn,
          mode: 'MULTI_DEVICE',
          randomSeed: seed,
          wolfPackDraftTargets: room.wolfPackDraftTargets,
        });
      }
      if (currentTurn?.turnKey === 'wolf_pack') {
        this.tallyWolfPackCandidate(room);
        room.wolfPackDraftTargets = {};
      }

      room.currentNightTurnIndex += 1;

      if (room.currentNightTurnIndex < room.nightTurnPlan.length) {
        room.nightActionAcks.clear();
        room.wolfPackFinalConfirmIds?.clear();
        const nextTurn = room.nightTurnPlan[room.currentNightTurnIndex];
        if (nextTurn) {
          this.emitAudioCue(room, nextTurn.turnKey, 'turn');
        }
        this.startCurrentNightTurnTimer(room);
        this.broadcastRoom(room);
      } else {
        // Đã hết các lượt đêm -> Phân giải đêm (executeNightPhase)
        this.resolveNightAndTransition(room);
      }
    });
  }

  /**
   * Tally tạm thời phiếu của bầy Sói để Phù thủy biết nạn nhân nếu có kỹ năng witchKnowsVictim.
   */
  private tallyWolfPackCandidate(room: RoomState): void {
    const wolfActions = room.nightActionsAccumulator.wolfPack;
    if (!wolfActions || !room.gameState) return;
    if (!wolfActions.individualVotes && !wolfActions.multiVotes) return;

    const seed = room.currentNightSeed ?? crypto.randomInt(1, 1_000_000);
    room.currentNightSeed = seed;
    wolfActions.targets = getRawWolfTargets(
      room.gameState,
      { wolfPack: wolfActions },
      seed
    );
  }

  /**
   * Phân giải đêm và chuyển pha:
   */
  private resolveNightAndTransition(room: RoomState): void {
    if (!room.gameState) return;
    this.clearUnlockVoteNotice(room);

    const nightSeed = room.currentNightSeed ?? crypto.randomInt(1, 1_000_000);
    const { nextState, winOutcome } = executeNightPhase(
      room.gameState,
      room.nightActionsAccumulator,
      nightSeed
    );
    room.gameState = nextState;

    if (winOutcome) {
      room.gameState.phase = 'GAME_OVER';
      room.timers.phase = 'GAME_OVER';
      this.timerManager.clearRoomTimer(room);
      this.emitAudioCue(room, this.getGameOverAudioKey(winOutcome.winner ?? undefined), 'turn');
      this.broadcastRoom(room);
      return;
    }

    const expectedGeneration = room.gameGeneration;

    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');
      this.broadcastRoom(room);
      return;
    }

    if (
      room.gameState.phase === 'DAY_MAYOR_ELECTION' ||
      room.gameState.phase === 'DAY_DISCUSS'
    ) {
      room.gameState = drawLunarEventIfNeeded(
        room.gameState,
        room.currentNightSeed,
        'MULTI_DEVICE'
      );
    }

    if (room.gameState.phase === 'LUNAR_SEANCE') {
      this.timerManager.enterUntimedPhase(room, 'LUNAR_SEANCE');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'DAY_MAYOR_ELECTION') {
      this.timerManager.startMayorElectionTimer(room, () => {
        this.finalizeMayorElection(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'DAY_DISCUSS') {
      this.startDayDiscussion(room);
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'DAY_VOTE') {
      this.broadcastRoom(room);
    }
  }

  /**
   * Kích hoạt cái chết trì hoãn của Luyện đan sư khi chuyển từ thảo luận sang mở hòm phiếu.
   * Tránh chạy trùng nếu đã được xử lý trước đó hoặc chưa có nạn nhân đến hạn.
   */
  public triggerDelayedDayDeathsOnVoteOpen(room: RoomState): boolean {
    const gameState = room.gameState;
    if (!gameState || gameState.phase === 'GAME_OVER') return false;

    const aliveBefore = new Map(gameState.players.map((p) => [p.id, p.isAlive]));
    const hasDueDelayedDeath = gameState.players.some(
      (p) =>
        p.isAlive &&
        p.delayedDeathDay === gameState.roundNumber &&
        Boolean(p.delayedDeathCause)
    );
    if (!hasDueDelayedDeath) return false;

    const { state: nextState } = gameEngine.resolveDelayedDayDeaths(gameState);

    const newlyDead = nextState.players.filter(
      (p) => aliveBefore.get(p.id) === true && !p.isAlive
    );
    room.gameState = nextState;

    if (newlyDead.length === 0) return false;

    for (const victim of newlyDead) {
      const deathNotice = `Ngày ${nextState.roundNumber}: ${victim.name} đột ngột gục ngã ngay trước giờ bỏ phiếu.`;
      if (!room.publicHistoryLogs.includes(deathNotice)) {
        room.publicHistoryLogs.push(deathNotice);
      }
      if (!nextState.historyLogs.includes(deathNotice)) {
        nextState.historyLogs.push(deathNotice);
      }
    }

    this.syncRoomPlayersAlive(room);

    const winOutcome = checkWinCondition(nextState);
    if (winOutcome || nextState.phase === 'GAME_OVER') {
      room.pendingDayVerdictDraft = null;
      room.pendingDayVerdict = null;
      nextState.phase = 'GAME_OVER';
      this.timerManager.clearRoomTimer(room);
      this.emitAudioCue(room, this.getGameOverAudioKey(winOutcome?.winner ?? undefined), 'turn');
    }

    return true;
  }

  /**
   * Bắt đầu pha Thảo luận ban ngày (tùy chỉnh thảo luận & khóa vote).
   */
  private startDayDiscussion(room: RoomState): void {
    this.clearUnlockVoteNotice(room);
    this.emitAudioCue(room, 'day_discuss', 'turn');
    const discussSec = room.settings.dayDiscussionSeconds ?? DEFAULT_DAY_DISCUSS_SEC;
    const lockSec = room.settings.dayVoteLockSeconds ?? DEFAULT_VOTE_LOCK_SEC;
    const expectedGeneration = room.gameGeneration;

    this.timerManager.startDayDiscussTimer(
      room,
      () => {
        this.finalizeDayVote(room, expectedGeneration);
      },
      () => {
        // Callback mở khóa biểu quyết
        this.triggerDelayedDayDeathsOnVoteOpen(room);
        this.broadcastRoom(room);
      },
      discussSec,
      lockSec
    );

    if (room.gameState?.dayState && !room.gameState.dayState.voteLocked) {
      this.triggerDelayedDayDeathsOnVoteOpen(room);
    }
  }

  private maybeAutoFinalizeVote(room: RoomState): boolean {
    const gameState = room.gameState;
    if (!gameState || !gameState.dayState || room.pendingDayVerdict?.isPendingNextNight || room.timers.isPaused) {
      return false;
    }

    const excluded = this.getLeftRoomPlayerIds(room);

    if (gameState.phase === 'DAY_MAYOR_ELECTION') {
      const eligible = gameState.players.filter((p) => p.isAlive && !excluded.has(p.id));
      const ballots = gameState.dayState.mayorBallots ?? {};
      if (
        eligible.length > 0 &&
        eligible.every((p) => Object.prototype.hasOwnProperty.call(ballots, p.id))
      ) {
        this.executeFinalizeMayorElection(room);
        return true;
      }
      return false;
    }

    if (
      gameState.phase === 'DAY_DISCUSS' ||
      (gameState.phase === 'DAY_VOTE' &&
        !gameState.lunarState?.retributionState &&
        !gameState.lunarState?.nightmareState)
    ) {
      if (gameState.dayState.voteLocked) return false;
      if (canHostTallyEarly(gameState, excluded)) {
        this.executeFinalizeDayVote(room);
        return true;
      }
      return false;
    }

    if (gameState.phase === 'DAY_RUNOFF') {
      const eligible = gameState.players.filter(
        (p) => p.isAlive && getEffectiveVoterWeight(gameState, p) > 0 && !excluded.has(p.id)
      );
      const ballots = gameState.dayState.runoffBallots ?? {};
      if (
        eligible.length > 0 &&
        eligible.every((p) => Object.prototype.hasOwnProperty.call(ballots, p.id))
      ) {
        this.executeFinalizeRunoffVote(room);
        return true;
      }
      return false;
    }

    return false;
  }

  /**
   * Chốt kết quả Bầu cử Trưởng làng Ngày 1.
   */
  private finalizeMayorElection(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      this.executeFinalizeMayorElection(room, expectedGeneration);
    });
  }

  public executeFinalizeMayorElection(room: RoomState, expectedGeneration?: number): void {
    if (!room.gameState || room.gameState.phase !== 'DAY_MAYOR_ELECTION') return;
    if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;

    const mayorTally = this.computeBallotTally(
      room,
      room.gameState.dayState?.mayorBallots,
      false
    );
    this.setRoomLastVoteTally(room, mayorTally);

    const { nextState } = tallyMayorElection(room.gameState, crypto.randomInt(1, 1_000_000));
    room.gameState = nextState;

    // Sau khi bầu Mayor xong, chuyển sang DAY_DISCUSS
    this.startDayDiscussion(room);
    this.broadcastRoom(room);
  }

  /**
   * Chốt phiếu Biểu quyết treo cổ ban ngày (Vote kín).
   */
  public finalizeDayVote(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      this.executeFinalizeDayVote(room, expectedGeneration);
    });
  }

  public executeFinalizeDayVote(room: RoomState, expectedGeneration?: number): void {
    if (!room.gameState) return;
    if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;
    if (room.pendingDayVerdict?.isPendingNextNight) return;
    if (room.gameState.phase !== 'DAY_DISCUSS' && room.gameState.phase !== 'DAY_VOTE') return;

    // Tally vote kín: chỉ công bố map số phiếu + abstainCount, nếu bật revealVoterIdentities thì bổ sung voterDetails
    const { tallies, abstainCount, voterDetails } = this.computeBallotTally(
      room,
      room.gameState.dayState?.ballots,
      true,
      true
    );
    this.setRoomLastVoteTally(room, { tallies, abstainCount, voterDetails });

    const { nextState: talliedState, outcome } = tallyDayVotes(room.gameState);
    room.gameState = talliedState;
    this.clearUnlockVoteNotice(room);

    if (outcome.type === 'RUNOFF' && outcome.candidateIds) {
      // Hòa phiếu -> Vòng Runoff
      room.gameState.phase = 'DAY_RUNOFF';
      this.emitAudioCue(room, 'day_vote', 'turn');
      const runoffGen = room.gameGeneration;
      this.timerManager.startMayorElectionTimer(
        room,
        () => {
          this.finalizeRunoffVote(room, runoffGen);
        },
        30
      );
      room.timers.phase = 'DAY_RUNOFF';
      this.broadcastRoom(room);
      return;
    }

    let targetsToExecute: PlayerId | PlayerId[] | null = null;
    if (outcome.type === 'EXECUTE' && outcome.targetPlayerId) {
      const targets = [outcome.targetPlayerId];
      if (room.gameState.doubleVoteDay) {
        const secondCandidate = Object.entries(tallies)
          .sort((a, b) => b[1] - a[1])
          .find(([id]) => id !== outcome.targetPlayerId);
        if (secondCandidate) {
          targets.push(secondCandidate[0]);
        }
      }
      targetsToExecute = targets;
    }

    const voteSummary = buildVoteMetadata(
      room.gameState,
      'DAY',
      { tallies, abstainCount, voterDetails },
      { includeVoters: true }
    );

    const { nextState, winOutcome } = executeDayVote(
      room.gameState,
      targetsToExecute,
      voteSummary
    );
    room.gameState = nextState;

    const executedList = Array.isArray(targetsToExecute)
      ? targetsToExecute
      : targetsToExecute
        ? [targetsToExecute]
        : [];
    const verdictDraft = this.buildDayVerdictPayload(room, executedList);

    if (winOutcome) {
      room.pendingDayVerdictDraft = null;
      room.pendingDayVerdict = null;
      room.gameState.phase = 'GAME_OVER';
      room.timers.phase = 'GAME_OVER';
      this.timerManager.clearRoomTimer(room);
      this.emitAudioCue(room, this.getGameOverAudioKey(winOutcome.winner ?? undefined), 'turn');
      this.broadcastRoom(room);
      return;
    }

    room.pendingDayVerdictDraft = verdictDraft;

    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'LAST_ECHO_MARK') {
      this.timerManager.enterUntimedPhase(room, 'LAST_ECHO_MARK');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'NIGHT') {
      this.enterDuskVerdictBuffer(room, verdictDraft);
      return;
    }

    this.startPendingDayVoteLunarTimer(room);
    this.broadcastRoom(room);
  }

  /**
   * Chốt biểu quyết Runoff.
   */
  private finalizeRunoffVote(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      this.executeFinalizeRunoffVote(room, expectedGeneration);
    });
  }

  public executeFinalizeRunoffVote(room: RoomState, expectedGeneration?: number): void {
    if (!room.gameState || room.gameState.phase !== 'DAY_RUNOFF') return;
    if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;

    const { tallies, abstainCount, voterDetails } = this.computeBallotTally(
      room,
      room.gameState.dayState?.runoffBallots,
      true
    );
    this.setRoomLastVoteTally(room, { tallies, abstainCount, voterDetails });

    const { nextState: runoffState, outcome } = tallyRunoffVotes(room.gameState);
    room.gameState = runoffState;
    this.clearUnlockVoteNotice(room);

    const executeTargetId =
      outcome.type === 'EXECUTE' ? (outcome.targetPlayerId ?? null) : null;

    const voteSummary = buildVoteMetadata(
      room.gameState,
      'RUNOFF',
      { tallies, abstainCount, voterDetails },
      { includeVoters: true }
    );

    const { nextState, winOutcome } = executeDayVote(
      room.gameState,
      executeTargetId,
      voteSummary
    );
    room.gameState = nextState;

    const executedList = executeTargetId ? [executeTargetId] : [];
    const verdictDraft = this.buildDayVerdictPayload(room, executedList);

    if (winOutcome) {
      room.pendingDayVerdictDraft = null;
      room.pendingDayVerdict = null;
      room.gameState.phase = 'GAME_OVER';
      room.timers.phase = 'GAME_OVER';
      this.timerManager.clearRoomTimer(room);
      this.emitAudioCue(room, this.getGameOverAudioKey(winOutcome.winner ?? undefined), 'turn');
      this.broadcastRoom(room);
      return;
    }

    room.pendingDayVerdictDraft = verdictDraft;

    if (room.gameState.phase === 'LAST_ECHO_MARK') {
      this.timerManager.enterUntimedPhase(room, 'LAST_ECHO_MARK');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'NIGHT') {
      this.enterDuskVerdictBuffer(room, verdictDraft);
      return;
    }

    this.startPendingDayVoteLunarTimer(room);
    this.broadcastRoom(room);
  }

  /**
   * Chuyển từ FIRST_NIGHT_SETUP (hoặc ngày) sang NIGHT với intro buffer (nếu > 0).
   */
  private enterFirstNightWithIntro(room: RoomState): void {
    if (!room.gameState) return;
    this.clearUnlockVoteNotice(room);

    room.gameState.phase = 'NIGHT';
    room.nightTurnPlan = generateNightTurnPlan(room.gameState);
    room.currentNightTurnIndex = 0;
    room.nightActionsAccumulator = {};
    room.nightActionAcks.clear();
    room.wolfPackFinalConfirmIds?.clear();
    room.currentNightSeed = crypto.randomInt(1, 1_000_000);
    room.seerInvestigationResult = undefined;
    room.sorcererInvestigationResult = undefined;
    room.auraInvestigationResult = undefined;
    room.foxInvestigationResult = undefined;
    room.piInvestigationResult = undefined;
    room.mediumInvestigationResult = undefined;
    room.investigationResultsByPlayer = undefined;
    room.currentNightTurnStartedAt = null;
    room.nightPostActionPending = false;
    this.emitAudioCue(room, 'night_start', 'turn');

    if (this.timerManager.getNightIntroDurationMs() > 0) {
      const expectedGeneration = room.gameGeneration;
      this.timerManager.startNightIntroTimer(room, () => {
        this.finishNightIntro(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    const firstTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (firstTurn) {
      this.emitAudioCue(room, firstTurn.turnKey, 'turn');
    }
    this.startCurrentNightTurnTimer(room);
    this.broadcastRoom(room);
  }

  private finishNightIntro(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || room.gameState.phase !== 'NIGHT') return;
      if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;
      if (room.timers.isPaused) return;
      if (room.nightIntroUntil == null && room.nightIntroRemainingMs == null) return;

      room.nightIntroUntil = null;
      room.nightIntroRemainingMs = null;
      const firstTurn = room.nightTurnPlan[room.currentNightTurnIndex];
      if (firstTurn) {
        this.emitAudioCue(room, firstTurn.turnKey, 'turn');
      }
      this.startCurrentNightTurnTimer(room);
      this.broadcastRoom(room);
    });
  }

  /**
   * Bắt đầu một Đêm mới:
   */
  private startNewNight(room: RoomState): void {
    if (!room.gameState) return;
    room.pendingDayVerdict = null;
    room.pendingDayVerdictDraft = null;
    room.pendingNextNightRound = null;
    room.lastVoteTally = undefined;
    room.gameState.dayState = undefined;
    this.enterFirstNightWithIntro(room);
  }

  private buildDayVerdictPayload(
    room: RoomState,
    targetsToExecute: PlayerId[]
  ): NonNullable<PublicRoomView['dayVerdict']> {
    const gameState = room.gameState!;
    if (targetsToExecute.length === 0) {
      return {
        headline: 'Không ai bị treo cổ',
        detail: '',
        isPendingNextNight: true,
      };
    }

    const deadParts: string[] = [];
    const revealParts: string[] = [];
    const revealCards: VoteRevealCard[] = [];

    for (const tId of targetsToExecute) {
      const p = gameState.players.find((pl) => pl.id === tId);
      if (!p) continue;
      if (!p.isAlive) {
        const roleName = ROLES_BY_ID[p.roleId]?.nameVi ?? p.roleId;
        deadParts.push(room.settings.revealOnDeath ? `${p.name} (${roleName})` : p.name);
      } else if (p.roleId === 'prince') {
        revealParts.push(`${p.name} lật bài Hoàng tử thoát chết!`);
        revealCards.push({
          playerId: p.id,
          playerName: p.name,
          seatIndex: p.seatIndex,
          roleId: 'prince',
          losesVote: false,
          roundNumber: Math.max(1, gameState.roundNumber - 1),
        });
      } else if (p.roleId === 'village_idiot') {
        revealParts.push(`${p.name} lật bài Thằng ngốc thoát chết nhưng mất quyền bỏ phiếu!`);
        revealCards.push({
          playerId: p.id,
          playerName: p.name,
          seatIndex: p.seatIndex,
          roleId: 'village_idiot',
          losesVote: true,
          roundNumber: Math.max(1, gameState.roundNumber - 1),
        });
      }
    }

    const headline =
      deadParts.length > 0
        ? `${deadParts.join(', ')} đã bị treo cổ`
        : revealParts.length > 0
          ? 'Lật bài thoát chết!'
          : 'Không ai bị treo cổ';

    return {
      headline,
      detail: revealParts.join(' '),
      isPendingNextNight: true,
      ...(revealCards.length > 0 ? { reveals: revealCards } : {}),
    };
  }

  private enterDuskVerdictBuffer(
    room: RoomState,
    verdictOverride?: PublicRoomView['dayVerdict'] | null
  ): void {
    if (!room.gameState) return;
    if (this.timerManager.getDuskVerdictDurationMs() <= 0) {
      this.startNewNight(room);
      return;
    }

    const targetNightRound = room.gameState.roundNumber;
    const verdict = verdictOverride ??
      room.pendingDayVerdictDraft ?? {
        headline: 'Kết thúc ban ngày',
        detail: '',
        isPendingNextNight: true,
      };
    room.pendingDayVerdictDraft = null;
    room.pendingNextNightRound = targetNightRound;
    room.pendingDayVerdict = verdict;
    room.gameState.roundNumber = Math.max(1, targetNightRound - 1);
    room.gameState.phase = 'DAY_DISCUSS';

    const expectedGeneration = room.gameGeneration;
    this.timerManager.startDuskVerdictTimer(room, () => {
      this.handleDuskVerdictTimeout(room, expectedGeneration);
    });
    this.broadcastRoom(room);
  }

  private handleDuskVerdictTimeout(room: RoomState, expectedGeneration: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || !room.pendingDayVerdict?.isPendingNextNight) return;
      if (room.gameGeneration !== expectedGeneration) return;
      this.proceedFromDuskToNight(room);
    });
  }

  private proceedFromDuskToNight(room: RoomState): void {
    if (!room.gameState) return;
    const targetNightRound =
      room.pendingNextNightRound ?? room.gameState.roundNumber + 1;
    room.pendingDayVerdict = null;
    room.pendingDayVerdictDraft = null;
    room.pendingNextNightRound = null;
    room.gameState.roundNumber = targetNightRound;
    room.gameState.phase = 'NIGHT';
    this.startNewNight(room);
  }

  /**
   * Xử lý timeout Thợ săn (tự động tính là bắn trượt).
   */
  private handleHunterTimeout(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || room.gameState.phase !== 'HUNTER_SHOT') return;
      if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;

      const { nextState, winOutcome, resumedInterruptedNight } = executeHunterShot(
        room.gameState,
        null
      );
      room.gameState = nextState;
      this.routePostHunterPhase(room, winOutcome, resumedInterruptedNight);
    });
  }

  /**
   * Xử lý timeout Mayor Succession (mất danh hiệu Trưởng làng).
   */
  private handleMayorSuccessionTimeout(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || room.gameState.phase !== 'MAYOR_SUCCESSION') return;
      if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;

      const { nextState, winOutcome, resumedInterruptedNight } = executeMayorSuccession(
        room.gameState,
        null
      );
      room.gameState = nextState;
      this.routePostMayorSuccessionPhase(room, winOutcome, resumedInterruptedNight);
    });
  }

  private handleSeanceTimeout(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || room.gameState.phase !== 'LUNAR_SEANCE') return;
      if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;

      room.gameState = resolveSeanceTimeout(room.gameState);
      if (room.gameState.phase === 'DAY_DISCUSS') {
        this.startDayDiscussion(room);
      }
      this.broadcastRoom(room);
    });
  }

  private handleLastEchoTimeout(room: RoomState, expectedGeneration?: number): void {
    const queue = this.roomService.getCommandQueue(room.roomCode);
    void queue.enqueue(async () => {
      if (!room.gameState || room.gameState.phase !== 'LAST_ECHO_MARK') return;
      if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;

      room.gameState = resolveLastEchoTimeout(room.gameState);
      this.routePostLastEchoPhase(room);
    });
  }

  private routePostLastEchoPhase(room: RoomState): void {
    if (!room.gameState) return;

    if (room.gameState.phase === 'GAME_OVER') {
      this.timerManager.clearRoomTimer(room);
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'LAST_ECHO_MARK') {
      this.timerManager.enterUntimedPhase(room, 'LAST_ECHO_MARK');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'NIGHT') {
      this.enterDuskVerdictBuffer(room);
      return;
    }

    this.startPendingDayVoteLunarTimer(room);
    this.broadcastRoom(room);
  }

  private startPendingDayVoteLunarTimer(room: RoomState): void {
    if (!room.gameState || room.gameState.phase !== 'DAY_VOTE') return;
    const ret = room.gameState.lunarState?.retributionState;
    if (ret && (ret.stage === 'PICK_TARGET' || ret.stage === 'GUARANTEE')) {
      this.timerManager.enterUntimedPhase(room, 'DAY_VOTE');
      return;
    }

    const nm = room.gameState.lunarState?.nightmareState;
    if (nm?.activeVoterId) {
      this.timerManager.enterUntimedPhase(room, 'DAY_VOTE');
    }
  }

  private maybeDrawLunarEventForDay(room: RoomState): void {
    if (!room.gameState) return;
    if (
      room.gameState.phase !== 'DAY_MAYOR_ELECTION' &&
      room.gameState.phase !== 'DAY_DISCUSS'
    ) {
      return;
    }
    if (!room.gameState.lunarState?.currentDayEvent && !room.gameState.lunarState?.seanceState) {
      room.gameState = drawLunarEventIfNeeded(
        room.gameState,
        room.currentNightSeed,
        'MULTI_DEVICE'
      );
    }
  }

  private routePostHunterPhase(
    room: RoomState,
    winOutcome: unknown,
    resumedInterruptedNight?: boolean
  ): void {
    if (winOutcome || room.gameState?.phase === 'GAME_OVER') {
      this.clearUnlockVoteNotice(room);
      this.timerManager.clearRoomTimer(room);
      this.broadcastRoom(room);
      return;
    }

    const expectedGeneration = room.gameGeneration;

    if (room.gameState?.phase === 'HUNTER_SHOT') {
      this.timerManager.enterUntimedPhase(room, 'HUNTER_SHOT');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState?.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.enterUntimedPhase(room, 'MAYOR_SUCCESSION');
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState?.phase === 'NIGHT') {
      if (resumedInterruptedNight) {
        this.clearUnlockVoteNotice(room);
        if (room.currentNightTurnIndex < room.nightTurnPlan.length) {
          this.startCurrentNightTurnTimer(room);
          this.broadcastRoom(room);
        } else {
          this.resolveNightAndTransition(room);
        }
      } else {
        this.enterDuskVerdictBuffer(room);
      }
      return;
    }

    if (
      room.gameState?.phase === 'DAY_MAYOR_ELECTION' ||
      room.gameState?.phase === 'DAY_DISCUSS'
    ) {
      this.maybeDrawLunarEventForDay(room);
      if ((room.gameState.phase as string) === 'LUNAR_SEANCE') {
        this.clearUnlockVoteNotice(room);
        this.timerManager.enterUntimedPhase(room, 'LUNAR_SEANCE');
        this.broadcastRoom(room);
        return;
      }
    }

    if (room.gameState?.phase === 'DAY_MAYOR_ELECTION') {
      this.clearUnlockVoteNotice(room);
      this.timerManager.startMayorElectionTimer(room, () => {
        this.finalizeMayorElection(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState?.phase === 'DAY_RUNOFF') {
      this.clearUnlockVoteNotice(room);
      this.timerManager.startMayorElectionTimer(
        room,
        () => {
          this.finalizeRunoffVote(room, expectedGeneration);
        },
        30
      );
      room.timers.phase = 'DAY_RUNOFF';
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState?.phase === 'DAY_DISCUSS') {
      this.startDayDiscussion(room);
      this.broadcastRoom(room);
      return;
    }

    this.broadcastRoom(room);
  }

  private routePostMayorSuccessionPhase(
    room: RoomState,
    winOutcome: unknown,
    resumedInterruptedNight?: boolean
  ): void {
    if (winOutcome || room.gameState?.phase === 'GAME_OVER') {
      this.clearUnlockVoteNotice(room);
      this.timerManager.clearRoomTimer(room);
      this.broadcastRoom(room);
      return;
    }

    const expectedGeneration = room.gameGeneration;

    if (room.gameState?.phase === 'NIGHT') {
      if (resumedInterruptedNight) {
        this.clearUnlockVoteNotice(room);
        if (room.currentNightTurnIndex < room.nightTurnPlan.length) {
          this.startCurrentNightTurnTimer(room);
          this.broadcastRoom(room);
        } else {
          this.resolveNightAndTransition(room);
        }
      } else {
        this.enterDuskVerdictBuffer(room);
      }
      return;
    }

    if (
      room.gameState?.phase === 'DAY_MAYOR_ELECTION' ||
      room.gameState?.phase === 'DAY_DISCUSS'
    ) {
      this.maybeDrawLunarEventForDay(room);
      if ((room.gameState.phase as string) === 'LUNAR_SEANCE') {
        this.clearUnlockVoteNotice(room);
        this.timerManager.enterUntimedPhase(room, 'LUNAR_SEANCE');
        this.broadcastRoom(room);
        return;
      }
    }

    if (room.gameState?.phase === 'DAY_MAYOR_ELECTION') {
      this.clearUnlockVoteNotice(room);
      this.timerManager.startMayorElectionTimer(room, () => {
        this.finalizeMayorElection(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState?.phase === 'DAY_RUNOFF') {
      this.clearUnlockVoteNotice(room);
      this.timerManager.startMayorElectionTimer(
        room,
        () => {
          this.finalizeRunoffVote(room, expectedGeneration);
        },
        30
      );
      room.timers.phase = 'DAY_RUNOFF';
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState?.phase === 'DAY_DISCUSS') {
      this.startDayDiscussion(room);
      this.broadcastRoom(room);
      return;
    }

    this.broadcastRoom(room);
  }

  private assertNotPaused(room: RoomState, action: string): void {
    const result = Effect.runSync(
      Effect.result(assertGameNotPausedEffect(room.timers.isPaused, action))
    );
    if (Result.isFailure(result)) {
      throw { code: 'GAME_PAUSED' as const, message: result.failure.message };
    }
  }

  private handleTimerExpiry(
    room: RoomState,
    expectedGeneration?: number,
    expectedNightTurnIndex?: number
  ): void {
    if (!room.gameState) return;
    if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;
    const phase = room.gameState.phase;

    if (phase === 'NIGHT') {
      if (room.nightIntroUntil != null || room.nightIntroRemainingMs != null) {
        this.finishNightIntro(room, expectedGeneration);
      } else {
        this.advanceNightTurn(room, expectedGeneration, expectedNightTurnIndex);
      }
    } else if (phase === 'DAY_DISCUSS') {
      if (room.pendingDayVerdict?.isPendingNextNight) {
        this.handleDuskVerdictTimeout(room, expectedGeneration ?? room.gameGeneration);
      } else {
        this.finalizeDayVote(room, expectedGeneration);
      }
    } else if (phase === 'DAY_RUNOFF') {
      this.finalizeRunoffVote(room, expectedGeneration);
    } else if (phase === 'DAY_MAYOR_ELECTION') {
      this.finalizeMayorElection(room, expectedGeneration);
    } else if (phase === 'HUNTER_SHOT') {
      this.handleHunterTimeout(room, expectedGeneration);
    } else if (phase === 'MAYOR_SUCCESSION') {
      this.handleMayorSuccessionTimeout(room, expectedGeneration);
    } else if (phase === 'LUNAR_SEANCE') {
      this.handleSeanceTimeout(room, expectedGeneration);
    } else if (phase === 'LAST_ECHO_MARK') {
      this.handleLastEchoTimeout(room, expectedGeneration);
    }
  }

  // -------------------------------------------------------------
  // Helpers & Projections Broadcast
  // -------------------------------------------------------------

  /**
   * Áp dụng hành động đêm của từng vai vào NightActions Accumulator.
   */
  private applyNightAction(
    room: RoomState,
    playerId: PlayerId,
    turnKey: string,
    action: ClientNightActionPayload['action']
  ): void {
    const gameState = room.gameState;
    if (!gameState) return;

    const isNightRiderTurn = turnKey === 'night_rider' || turnKey === 'night_night_rider';
    const isVoodooWolfTurn = turnKey === 'voodoo_wolf' || turnKey === 'night_voodoo_wolf';
    if (isNightRiderTurn) {
      if (!isPlainObject(action)) {
        throw { code: 'INVALID_PAYLOAD', message: 'Dữ liệu hành động Kỵ Sĩ Đêm không hợp lệ.' };
      }
      if (
        action.steerDirection !== undefined &&
        action.steerDirection !== 'LEFT' &&
        action.steerDirection !== 'RIGHT'
      ) {
        throw { code: 'INVALID_PAYLOAD', message: 'Hướng lái Kỵ Sĩ Đêm không hợp lệ.' };
      }
      if (
        action.patrolTargetId !== undefined &&
        action.patrolTargetId !== null &&
        typeof action.patrolTargetId !== 'string'
      ) {
        throw { code: 'INVALID_PAYLOAD', message: 'Mục tiêu tuần tra Kỵ Sĩ Đêm không hợp lệ.' };
      }
    }
    if (isVoodooWolfTurn) {
      if (!isPlainObject(action)) {
        throw { code: 'INVALID_PAYLOAD', message: 'Dữ liệu hành động Sói Trù Yểm không hợp lệ.' };
      }
      if (
        action.targetId !== undefined &&
        action.targetId !== null &&
        typeof action.targetId !== 'string'
      ) {
        throw { code: 'INVALID_TARGET', message: 'Mục tiêu Sói Trù Yểm không hợp lệ.' };
      }
      if (action.isSkip !== undefined && typeof action.isSkip !== 'boolean') {
        throw { code: 'INVALID_PAYLOAD', message: 'Dữ liệu hành động Sói Trù Yểm không hợp lệ.' };
      }
    }

    const normalizedAction = isNightRiderTurn
      ? {
          isSkip: action.isSkip,
          steerDirection: action.steerDirection,
          patrolTargetId: action.patrolTargetId ?? null,
        }
      : isVoodooWolfTurn
        ? {
            targetId: action.isSkip ? null : (action.targetId ?? null),
            isSkip: Boolean(action.isSkip),
          }
        : action;

    const results = applyAndValidateNightAction({
      gameState,
      settings: room.settings,
      accumulator: room.nightActionsAccumulator,
      playerId,
      turnKey,
      action: normalizedAction,
      mode: 'MULTI_DEVICE',
      rawWolfPackVictim:
        turnKey === 'wolf_accursed' || turnKey === 'night_wolf_accursed'
          ? getRawWolfPackVictim(room)
          : undefined,
      wolfPackVictimCandidates:
        turnKey === 'big_bad_wolf' || turnKey === 'night_big_bad_wolf'
          ? getWolfPackVictimCandidates(room)
          : undefined,
    });

    if (results.seerInvestigationResult) {
      room.seerInvestigationResult = results.seerInvestigationResult;
    }
    if (results.sorcererInvestigationResult) {
      room.sorcererInvestigationResult = results.sorcererInvestigationResult;
    }
    if (results.auraInvestigationResult) {
      room.auraInvestigationResult = results.auraInvestigationResult;
    }
    if (results.piInvestigationResult) {
      room.piInvestigationResult = results.piInvestigationResult;
    }
    if (results.foxInvestigationResult) {
      room.foxInvestigationResult = results.foxInvestigationResult;
    }
    if (results.mediumInvestigationResult) {
      room.mediumInvestigationResult = results.mediumInvestigationResult;
    }
    if (results.investigationResultsByPlayer) {
      room.investigationResultsByPlayer = {
        ...(room.investigationResultsByPlayer ?? {}),
      };
      for (const [id, entry] of Object.entries(results.investigationResultsByPlayer)) {
        if (!entry) continue;
        if (entry.seerInvestigationResult) {
          room.investigationResultsByPlayer[id] = entry.seerInvestigationResult;
        } else if (entry.auraInvestigationResult) {
          room.investigationResultsByPlayer[id] = entry.auraInvestigationResult;
        } else if (entry.foxInvestigationResult) {
          room.investigationResultsByPlayer[id] = {
            targetId: entry.foxInvestigationResult.targetId,
            result: entry.foxInvestigationResult.hasWerewolf,
            hasWerewolf: entry.foxInvestigationResult.hasWerewolf,
            inspectedPlayerIds: entry.foxInvestigationResult.inspectedPlayerIds,
            keptPower: entry.foxInvestigationResult.keptPower,
          };
        } else if (entry.piInvestigationResult) {
          room.investigationResultsByPlayer[id] = {
            targetId: entry.piInvestigationResult.targetId,
            result: entry.piInvestigationResult.hasWerewolf,
            hasWerewolf: entry.piInvestigationResult.hasWerewolf,
            inspectedPlayerIds: entry.piInvestigationResult.inspectedPlayerIds,
          };
        } else if (entry.mediumInvestigationResult) {
          room.investigationResultsByPlayer[id] = {
            targetId: entry.mediumInvestigationResult.targetId,
            result: entry.mediumInvestigationResult.faction,
            inspectedRoleId: entry.mediumInvestigationResult.roleId,
            inspectedFaction: entry.mediumInvestigationResult.faction,
          };
        }
      }
    }
  }

  /**
   * Đồng bộ trạng thái sống/chết từ GameState sang danh sách RoomPlayer.
   */
  private syncRoomPlayersAlive(room: RoomState): void {
    if (!room.gameState) return;
    for (const gsPlayer of room.gameState.players) {
      const rp = room.players.get(gsPlayer.id);
      if (rp) {
        rp.isAlive = gsPlayer.isAlive;
      }
    }
  }

  /**
   * Broadcast toàn bộ projections tương ứng tới đúng client trong phòng.
   */
  public broadcastRoom(room: RoomState): void {
    this.syncRoomPlayersAlive(room);

    // 1. Public Room View (gửi tới toàn phòng)
    const publicView = createPublicRoomView(room);
    this.io.to(room.roomCode).emit('room:publicSnapshot', publicView);

    // 2. Timer Snapshot
    const timerSnapshot = this.timerManager.createTimerSnapshot(room);
    this.io.to(room.roomCode).emit('timer:snapshot', timerSnapshot);

    // 3. Host Board View (chỉ gửi riêng cho Host)
    if (room.host.socketId) {
      const hostView = createHostBoardView(room, publicView);
      this.io.to(room.host.socketId).emit('room:hostSnapshot', hostView);
    }

    // 4. Player Private Views (chỉ gửi vai riêng cho từng người chơi)
    for (const player of room.players.values()) {
      this.sendPrivateView(room, player);
    }

    // 5. Post Game View (nếu GAME_OVER)
    if (room.gameState?.phase === 'GAME_OVER') {
      const postGameView = createPostGameView(room);
      if (postGameView) {
        this.io.to(room.roomCode).emit('game:postGame', postGameView);
      }
    }
  }

  /**
   * Broadcast nhẹ cho sự kiện reconnect/reclaim/disconnect:
   * - Gửi publicSnapshot, timer:snapshot, và hostSnapshot (tái sử dụng publicView)
   * - Chỉ gửi playerSnapshot cho đúng reconnectedPlayerId (tránh gửi lại cho cả bàn)
   * - Nếu GAME_OVER và có postGameSocketId, chỉ gửi game:postGame cho socket đó
   */
  private broadcastRoomReconnect(
    room: RoomState,
    reconnectedPlayerId?: PlayerId,
    postGameSocketId?: string | null
  ): void {
    this.syncRoomPlayersAlive(room);

    // 1. Public Room View (gửi tới toàn phòng)
    const publicView = createPublicRoomView(room);
    this.io.to(room.roomCode).emit('room:publicSnapshot', publicView);

    // 2. Timer Snapshot
    const timerSnapshot = this.timerManager.createTimerSnapshot(room);
    this.io.to(room.roomCode).emit('timer:snapshot', timerSnapshot);

    // 3. Host Board View (chỉ gửi riêng cho Host, tái sử dụng publicView)
    if (room.host.socketId) {
      const hostView = createHostBoardView(room, publicView);
      this.io.to(room.host.socketId).emit('room:hostSnapshot', hostView);
    }

    // 4. Player Private View (chỉ gửi cho người chơi vừa kết nối lại)
    if (reconnectedPlayerId) {
      const reconnectedPlayer = room.players.get(reconnectedPlayerId);
      if (reconnectedPlayer) {
        this.sendPrivateView(room, reconnectedPlayer);
      }
    }

    // 5. Post Game View (chỉ gửi cho socket vừa kết nối lại nếu GAME_OVER)
    if (room.gameState?.phase === 'GAME_OVER' && postGameSocketId) {
      const postGameView = createPostGameView(room);
      if (postGameView) {
        this.io.to(postGameSocketId).emit('game:postGame', postGameView);
      }
    }
  }

  private sendPrivateView(room: RoomState, player: RoomPlayer): void {
    if (!player.socketId) return;
    const privateView = createPlayerPrivateView(room, player.id);
    if (privateView) {
      this.io.to(player.socketId).emit('room:playerSnapshot', privateView);
    }
  }

  private findPlayerByToken(room: RoomState, token: string): RoomPlayer | undefined {
    if (
      room.host.isPlayer &&
      room.host.playerId &&
      room.host.hostToken &&
      room.host.hostToken === token
    ) {
      return room.players.get(room.host.playerId);
    }
    for (const player of room.players.values()) {
      if (player.playerToken && player.playerToken === token) {
        return player;
      }
    }
    return undefined;
  }

  private runInQueueWithPayload<T>(
    payload: unknown,
    cb: ((res: ServerResponse<T>) => void) | undefined,
    task: (room: RoomState) => Promise<T>
  ): void {
    if (!isPlainObject(payload) || typeof payload.roomCode !== 'string' || !payload.roomCode.trim()) {
      this.sendError(cb, 'INVALID_PAYLOAD', 'Dữ liệu yêu cầu không hợp lệ.');
      return;
    }
    this.runInQueue(payload.roomCode, cb, task);
  }

  private runInQueue<T>(
    roomCode: string,
    cb: ((res: ServerResponse<T>) => void) | undefined,
    task: (room: RoomState) => Promise<T>
  ): void {
    const room = this.roomService.getRoom(roomCode);
    if (!room) {
      this.sendError(cb, 'ROOM_NOT_FOUND', 'Bàn chưa tồn tại hoặc đã kết thúc.');
      return;
    }

    const queue = this.roomService.getCommandQueue(roomCode);
    void queue
      .enqueue(async () => {
        return task(room);
      })
      .then((data) => {
        this.sendOk(cb, data);
      })
      .catch((err: unknown) => {
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          'message' in err &&
          typeof (err as { code: string }).code === 'string' &&
          typeof (err as { message: string }).message === 'string'
        ) {
          const typedErr = err as { code: ServerErrorCode; message: string };
          this.sendError(cb, typedErr.code, typedErr.message);
        } else {
          const message = err instanceof Error ? err.message : 'Lỗi xử lý yêu cầu.';
          this.sendError(cb, 'INTERNAL_ERROR', message);
        }
      });
  }

  private closeRoomInternal(room: RoomState, reason: string, message: string): void {
    this.timerManager.clearRoomTimer(room);
    this.timerManager.clearVoteUnlockTimer(room.roomCode);
    this.io.to(room.roomCode).emit('room:closed', { reason, message });
    (
      this.io as unknown as {
        in?: (r: string) => { socketsLeave?: (r: string) => void };
      }
    )
      .in?.(room.roomCode)
      ?.socketsLeave?.(room.roomCode);
    this.roomService.deleteRoom(room.roomCode);
  }

  private clearUnlockVoteNotice(room: RoomState): void {
    room.publicHistoryLogs = room.publicHistoryLogs.filter(
      (msg) => msg !== 'Quản trò đã mở hòm phiếu sớm!'
    );
  }

  private computeBallotTally(
    room: RoomState,
    ballots: Record<PlayerId, PlayerId | null> | undefined,
    useVoteWeight: boolean,
    includePenaltyVotes: boolean = false
  ): {
    tallies: Record<PlayerId, number>;
    abstainCount: number;
    voterDetails: Record<PlayerId, PlayerId[]>;
  } {
    const gameState = room.gameState!;
    const livingVoters = gameState.players.filter((p) =>
      useVoteWeight ? p.isAlive && getEffectiveVoterWeight(gameState, p) > 0 : p.isAlive
    );
    const tallies: Record<PlayerId, number> = {};
    const voterDetails: Record<PlayerId, PlayerId[]> = {};
    let abstainCount = 0;

    for (const voter of livingVoters) {
      const weight = useVoteWeight ? getEffectiveVoterWeight(gameState, voter) : 1;
      const targetId = ballots?.[voter.id];
      if (!targetId) {
        abstainCount += weight;
        continue;
      }

      const target = gameState.players.find((pl) => pl.id === targetId && pl.isAlive);
      if (!target) {
        abstainCount += weight;
        continue;
      }

      tallies[targetId] = (tallies[targetId] ?? 0) + weight;
      if (!voterDetails[targetId]) voterDetails[targetId] = [];
      voterDetails[targetId].push(voter.id);
    }

    if (includePenaltyVotes && gameState.lunarState?.todayPenaltyVotes) {
      for (const [targetId, penalty] of Object.entries(gameState.lunarState.todayPenaltyVotes)) {
        if (penalty > 0 && gameState.players.some((p) => p.id === targetId && p.isAlive)) {
          tallies[targetId] = (tallies[targetId] ?? 0) + penalty;
        }
      }
    }

    return { tallies, abstainCount, voterDetails };
  }

  private setRoomLastVoteTally(
    room: RoomState,
    tally: {
      tallies: Record<PlayerId, number>;
      abstainCount: number;
      voterDetails: Record<PlayerId, PlayerId[]>;
    }
  ): void {
    const shouldRevealVoters = Boolean(
      room.settings.revealVoterIdentities || room.gameState?.lunarState?.openBallotActiveToday
    );
    room.lastVoteTally = shouldRevealVoters
      ? {
          tallies: tally.tallies,
          abstainCount: tally.abstainCount,
          voterDetails: tally.voterDetails,
        }
      : {
          tallies: tally.tallies,
          abstainCount: tally.abstainCount,
        };
  }

  private sendOk<T>(cb: ((res: ServerResponse<T>) => void) | undefined, data: T): void {
    if (cb) {
      cb({ ok: true, data });
    }
  }

  private sendError<T = unknown>(
    cb: ((res: ServerResponse<T>) => void) | undefined,
    code: ServerErrorCode,
    message: string
  ): void {
    if (cb) {
      cb({ ok: false, error: { code, message } });
    }
  }
}
