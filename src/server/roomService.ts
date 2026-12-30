import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { DEFAULT_ROOM_SETTINGS, createInitialGameState, executeEmergencyEliminate } from '../engine/gameEngine';
import { recordWinOutcomeEvent } from '../engine/matchLog';
import { getSmartPreset } from '../engine/presets';
import { assignRolesWithAntiRepeat, recordAssignedRoles } from '../engine/roleAssignment';
import { CommandQueue } from './commandQueue';
import { sanitizeNickname } from '../utils/mobileEnv';
import type { PlayerId, RoomSettings } from '../engine/types';
import type {
  HostReclaimRequestedPayload,
  HostTransferredPayload,
  PublicRoomSummary,
  RoomPlayer,
  RoomState,
} from './types';

export const ROOM_IDLE_TIMEOUT_MS = 3 * 60 * 60 * 1000; // 3 giờ
export const RECLAIM_TICKET_TTL_MS = 10 * 60 * 1000; // 10 phút
export const RECLAIM_REQUEST_TTL_MS = 60 * 1000; // 60 giây
export const RECENT_REQUEST_TTL_MS = 60 * 1000; // 60 giây
export const MAX_ACTIVE_ROOMS = 500;
export const ROOM_EMPTY_GRACE_MS = 90_000; // 90 giây
export const MAX_PUBLIC_ROOMS = 50;
export const MAX_ROOM_PLAYERS = 16;

export class RoomAccessError extends Error {
  public readonly code: 'PASSWORD_REQUIRED' | 'INVALID_PASSWORD';

  constructor(code: 'PASSWORD_REQUIRED' | 'INVALID_PASSWORD', message: string) {
    super(message);
    this.name = 'RoomAccessError';
    this.code = code;
  }
}

export function normalizeRoomPin(raw?: string): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\D/g, '');
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const scryptAsync = promisify(crypto.scrypt);

const ALLOWED_BOOLEAN_SETTINGS_KEYS = [
  'revealOnDeath',
  'allowWolfSkip',
  'allowWolfFriendlyFire',
  'witchKnowsVictim',
  'witchWasteHealOnEmpty',
  'allowWitchSelfHeal',
  'ghostMode',
  'hasMayor',
  'allowBodyguardSelfProtect',
  'allowWitchBothPotionsSameNight',
  'witchDoubleProtectKills',
  'firstNightNoKill',
  'allowCupidSelfMatch',
  'autoScaleDayDiscussion',
  'revealVoterIdentities',
  'hunterShootsOnPoison',
  'allowHunterSkipShot',
  'lunarEventsEnabled',
  'lunarAllowSpiritism',
  'arsonistTargetKnowsDoused',
  'spellcasterAnnounceMutedPublicly',
] as const;

const ALLOWED_NUMERIC_SETTING_BOUNDS: Readonly<
  Record<
    'nightWolfTurnSeconds' | 'nightRoleTurnSeconds' | 'dayDiscussionSeconds' | 'dayVoteLockSeconds',
    { min: number; max: number }
  >
> = {
  nightWolfTurnSeconds: { min: 15, max: 300 },
  nightRoleTurnSeconds: { min: 15, max: 300 },
  dayDiscussionSeconds: { min: 30, max: 1800 },
  dayVoteLockSeconds: { min: 0, max: 600 },
};

const MAX_CUSTOM_DECK_KEYS = 50;
const MAX_CUSTOM_DECK_KEY_LEN = 64;

export function sanitizeRoomSettings(raw: unknown): Partial<RoomSettings> {
  if (raw === undefined) {
    return {};
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Cài đặt phòng không hợp lệ.');
  }

  const input = raw as Record<string, unknown>;
  const sanitized: Partial<RoomSettings> = {};

  for (const key of ALLOWED_BOOLEAN_SETTINGS_KEYS) {
    if (typeof input[key] === 'boolean') {
      sanitized[key] = input[key];
    }
  }

  if (input.witchHealMode === 'SINGLE' || input.witchHealMode === 'AOE') {
    sanitized.witchHealMode = input.witchHealMode;
  }
  if (input.tieVoteMode === 'ESCAPE' || input.tieVoteMode === 'RUNOFF') {
    sanitized.tieVoteMode = input.tieVoteMode;
  }
  if (input.seerRevealMode === 'FACTION' || input.seerRevealMode === 'EXACT_ROLE') {
    sanitized.seerRevealMode = input.seerRevealMode;
  }
  if (input.lynchThreshold === 'PLURALITY' || input.lynchThreshold === 'MAJORITY') {
    sanitized.lynchThreshold = input.lynchThreshold;
  }
  if (input.lunarEventCadence === 'EVERY_DAY' || input.lunarEventCadence === 'ALTERNATE_DAYS') {
    sanitized.lunarEventCadence = input.lunarEventCadence;
  }

  for (const key of Object.keys(ALLOWED_NUMERIC_SETTING_BOUNDS) as Array<
    keyof typeof ALLOWED_NUMERIC_SETTING_BOUNDS
  >) {
    const val = input[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      const { min, max } = ALLOWED_NUMERIC_SETTING_BOUNDS[key];
      sanitized[key] = Math.min(max, Math.max(min, Math.round(val)));
    }
  }

  if (
    input.customDeck !== undefined &&
    typeof input.customDeck === 'object' &&
    input.customDeck !== null &&
    !Array.isArray(input.customDeck)
  ) {
    const deck: Record<string, number> = {};
    let count = 0;
    for (const [roleId, qty] of Object.entries(input.customDeck as Record<string, unknown>)) {
      if (count >= MAX_CUSTOM_DECK_KEYS) break;
      if (roleId.length === 0 || roleId.length > MAX_CUSTOM_DECK_KEY_LEN) continue;
      if (typeof qty === 'number' && Number.isFinite(qty)) {
        deck[roleId] = Math.min(MAX_ROOM_PLAYERS, Math.max(0, Math.round(qty)));
        count++;
      }
    }
    sanitized.customDeck = deck;
  }

  return sanitized;
}

function hashRoomPassword(pin: string, salt: string): string {
  return crypto.scryptSync(pin, salt, 32).toString('hex');
}

function verifyRoomPasswordHash(pin: string, salt: string, expectedHashHex: string): boolean {
  const derived = crypto.scryptSync(pin, salt, 32);
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export async function hashRoomPasswordAsync(pin: string, salt: string): Promise<string> {
  const derived = (await scryptAsync(pin, salt, 32)) as Buffer;
  return derived.toString('hex');
}

export async function verifyRoomPasswordHashAsync(
  pin: string,
  salt: string,
  expectedHashHex: string
): Promise<boolean> {
  const derived = (await scryptAsync(pin, salt, 32)) as Buffer;
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface CreateRoomResult {
  roomCode: string;
  hostToken: string;
  playerToken?: string;
  playerId?: PlayerId;
}

export interface JoinRoomResult {
  playerToken: string;
  playerId: PlayerId;
  seatIndex: number;
}

export class RoomService {
  private rooms = new Map<string, RoomState>();
  private socketToRoom = new Map<string, string>();
  private cleanupTimer: NodeJS.Timeout | null = null;
  private commandQueues = new Map<string, CommandQueue>();
  private roomCleanupHooks = new Set<(roomCode: string) => void>();
  private roomExpiredHooks = new Set<(roomCode: string, room: RoomState) => void>();
  private recentCreateRequests = new Map<string, { createdAt: number; result: CreateRoomResult }>();

  public registerCleanupHook(hook: (roomCode: string) => void): void {
    this.roomCleanupHooks.add(hook);
  }

  public registerExpiredRoomHook(hook: (roomCode: string, room: RoomState) => void): void {
    this.roomExpiredHooks.add(hook);
  }

  public bindSocketToRoom(socketId: string | null | undefined, roomCode: string): void {
    if (!socketId) return;
    this.socketToRoom.set(socketId, roomCode);
  }

  public unbindSocket(socketId: string | null | undefined): void {
    if (!socketId) return;
    this.socketToRoom.delete(socketId);
  }

  private unbindRoomSockets(room: RoomState): void {
    if (room.host.socketId) {
      this.socketToRoom.delete(room.host.socketId);
    }
    for (const player of room.players.values()) {
      if (player.socketId) {
        this.socketToRoom.delete(player.socketId);
      }
    }
  }

  private notifyRoomRemoved(roomCode: string): void {
    for (const hook of this.roomCleanupHooks) {
      hook(roomCode);
    }
  }

  constructor() {
    // Tự động quét dọn phòng idle mỗi 10 phút
    this.cleanupTimer = setInterval(() => {
      this.cleanupIdleRooms();
    }, 10 * 60 * 1000);
    // Cho phép tiến trình Node thoát tự nhiên nếu chỉ còn timer này
    if (this.cleanupTimer.unref) {
      this.cleanupTimer.unref();
    }
  }

  public getRoom(roomCode: string): RoomState | undefined {
    return this.rooms.get(roomCode);
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public getCommandQueue(roomCode: string): CommandQueue {
    let queue = this.commandQueues.get(roomCode);
    if (!queue) {
      queue = new CommandQueue();
      this.commandQueues.set(roomCode, queue);
    }
    return queue;
  }

  public touchRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (room) {
      room.lastActivityAt = Date.now();
    }
  }

  private getConnectedCount(room: RoomState): number {
    const hostPlayer =
      room.host.isPlayer && room.host.playerId ? room.players.get(room.host.playerId) : undefined;
    const hostConnected =
      room.host.socketId !== null ||
      Boolean(hostPlayer && hostPlayer.isConnected && !hostPlayer.leftRoom);
    let count = hostConnected ? 1 : 0;
    for (const player of room.players.values()) {
      if (room.host.isPlayer && room.host.playerId === player.id) continue;
      if (player.isConnected && !player.leftRoom) {
        count++;
      }
    }
    return count;
  }

  public syncRoomConnectionActivity(roomCode: string, now = Date.now()): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    if (this.getConnectedCount(room) === 0) {
      room.allDisconnectedSince ??= now;
    } else {
      room.allDisconnectedSince = null;
    }
  }

  public listPublicRooms(now = Date.now()): PublicRoomSummary[] {
    const entries: Array<{ sortGroup: number; summary: PublicRoomSummary }> = [];

    for (const room of this.rooms.values()) {
      const connectedCount = this.getConnectedCount(room);
      if (
        connectedCount === 0 &&
        room.allDisconnectedSince != null &&
        now - room.allDisconnectedSince > ROOM_EMPTY_GRACE_MS
      ) {
        continue;
      }

      const hostPlayer =
        room.host.isPlayer && room.host.playerId ? room.players.get(room.host.playerId) : undefined;
      const hostName = hostPlayer?.name || 'Quản trò';
      const roomName = hostPlayer?.name ? `Bàn của ${hostPlayer.name}` : `Bàn #${room.roomCode}`;
      const status: PublicRoomSummary['status'] =
        !room.gameState || room.gameState.phase === 'LOBBY'
          ? 'LOBBY'
          : room.gameState.phase === 'GAME_OVER'
            ? 'GAME_OVER'
            : 'PLAYING';
      const playerCount = room.players.size;
      const isLobbyLocked = Boolean(room.isLobbyLocked);
      const sortGroup =
        status === 'LOBBY'
          ? !isLobbyLocked && playerCount < MAX_ROOM_PLAYERS
            ? 0
            : 1
          : status === 'PLAYING'
            ? 2
            : 3;

      entries.push({
        sortGroup,
        summary: {
          roomCode: room.roomCode,
          roomName,
          hostName,
          status,
          playerCount,
          connectedCount,
          maxPlayers: MAX_ROOM_PLAYERS,
          hasPassword: Boolean(room.roomPasswordHash),
          isLobbyLocked,
          createdAt: room.createdAt,
        },
      });
    }

    entries.sort((a, b) => {
      if (a.sortGroup !== b.sortGroup) {
        return a.sortGroup - b.sortGroup;
      }
      return b.summary.createdAt - a.summary.createdAt;
    });

    return entries.slice(0, MAX_PUBLIC_ROOMS).map((e) => e.summary);
  }

  /**
   * Sinh mã phòng 4 chữ số ngẫu nhiên không trùng lặp ('1000' -> '9999').
   */
  public generateUniqueRoomCode(): string {
    let attempts = 0;
    while (attempts < 10000) {
      // 1000 đến 9999 (CSPRNG)
      const code = crypto.randomInt(1000, 10000).toString();
      if (!this.rooms.has(code)) {
        return code;
      }
      attempts++;
    }
    throw new Error('Hệ thống hết mã phòng khả dụng!');
  }

  /**
   * Sinh token CSPRNG bảo mật không thể đoán.
   */
  public generateSecureToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Tạo phòng mới:
   * - Host bảng trung tâm: không username, không chiếm ghế, không nhận vai trò.
   * - Host kiêm người chơi: bắt buộc username, chiếm ghế 0 và nhận vai trò.
   */
  public createRoom(options: {
    isPlayer: boolean;
    username?: string;
    settings?: Partial<RoomSettings>;
    clientRequestId?: string;
    password?: string;
  }): CreateRoomResult {
    const now = Date.now();
    const requestId =
      typeof options.clientRequestId === 'string' && options.clientRequestId.trim()
        ? options.clientRequestId.trim()
        : undefined;

    if (requestId) {
      for (const [id, entry] of this.recentCreateRequests.entries()) {
        if (now - entry.createdAt > RECENT_REQUEST_TTL_MS) {
          this.recentCreateRequests.delete(id);
        }
      }
      const existing = this.recentCreateRequests.get(requestId);
      if (existing && this.rooms.has(existing.result.roomCode)) {
        return existing.result;
      }
    }

    if (this.rooms.size >= MAX_ACTIVE_ROOMS) {
      throw new Error(
        `Máy chủ hiện đã đạt giới hạn tối đa ${MAX_ACTIVE_ROOMS} phòng đang hoạt động, vui lòng thử lại sau ít phút.`
      );
    }

    let roomPasswordSalt: string | null = null;
    let roomPasswordHash: string | null = null;
    let hostRoomPassword: string | null = null;
    let invitePassToken: string | null = null;

    if (options.password !== undefined) {
      if (typeof options.password !== 'string') {
        throw new Error('Mật khẩu phòng phải gồm đúng 4 chữ số.');
      }
      const trimmedPin = options.password.trim();
      if (trimmedPin.length > 0) {
        if (!/^\d{4}$/.test(trimmedPin)) {
          throw new Error('Mật khẩu phòng phải gồm đúng 4 chữ số.');
        }
        roomPasswordSalt = crypto.randomBytes(16).toString('hex');
        roomPasswordHash = hashRoomPassword(trimmedPin, roomPasswordSalt);
        hostRoomPassword = trimmedPin;
        invitePassToken = crypto.randomBytes(12).toString('base64url');
      }
    }

    const roomCode = this.generateUniqueRoomCode();
    const hostToken = this.generateSecureToken();

    const mergedSettings: RoomSettings = {
      ...DEFAULT_ROOM_SETTINGS,
      ...sanitizeRoomSettings(options.settings),
    };

    const playersMap = new Map<PlayerId, RoomPlayer>();
    let playerToken: string | undefined = undefined;
    let hostPlayerId: PlayerId | undefined = undefined;

    if (options.isPlayer) {
      const cleanName = sanitizeNickname(options.username ?? '');
      if (!cleanName) {
        throw new Error('Host kiêm người chơi bắt buộc phải nhập tên người chơi.');
      }

      hostPlayerId = `p_1_${crypto.randomBytes(4).toString('hex')}`;
      playerToken = this.generateSecureToken();

      playersMap.set(hostPlayerId, {
        id: hostPlayerId,
        name: cleanName,
        normalizedName: cleanName.toLowerCase(),
        playerToken,
        socketId: null,
        seatIndex: 0,
        isAlive: true,
        isConnected: true,
        leftRoom: false,
        disconnectedAt: null,
      });
    }

    const roomState: RoomState = {
      roomCode,
      createdAt: now,
      lastActivityAt: now,
      gameGeneration: 1,
      host: {
        hostToken,
        socketId: null,
        isPlayer: options.isPlayer,
        playerId: hostPlayerId,
      },
      players: playersMap,
      settings: mergedSettings,
      gameState: null,
      currentNightTurnIndex: 0,
      nightTurnPlan: [],
      nightActionsAccumulator: {},
      nightActionAcks: new Set<PlayerId>(),
      wolfPackDraftTargets: {},
      wolfPackFinalConfirmIds: new Set<PlayerId>(),
      hostTransferPending: false,
      isLobbyLocked: false,
      reactionsDisabled: false,
      roomPasswordSalt,
      roomPasswordHash,
      hostRoomPassword,
      invitePassToken,
      allDisconnectedSince: null,
      audioCueSeq: 0,
      roleRevealAcks: new Set<PlayerId>(),
      nightIntroUntil: null,
      nightIntroRemainingMs: null,
      currentNightTurnStartedAt: null,
      nightPostActionPending: false,
      forcedEndReason: null,
      publicHistoryLogs: [],
      reclaimTickets: new Map(),
      recentRequestIds: new Map(),
      timers: {
        timerId: null,
        deadlineAt: null,
        serverCutoffAt: null,
        isPaused: false,
        phase: 'LOBBY',
      },
    };

    this.rooms.set(roomCode, roomState);
    this.commandQueues.set(roomCode, new CommandQueue());

    const result: CreateRoomResult = {
      roomCode,
      hostToken,
      playerToken,
      playerId: hostPlayerId,
    };

    if (requestId) {
      this.recentCreateRequests.set(requestId, { createdAt: now, result });
    }

    return result;
  }

  /**
   * Tham gia phòng (Người chơi):
   * Kiểm tra phòng, trạng thái chưa start, trùng tên NFC + trim().toLowerCase().
   */
  public joinRoom(
    roomCode: string,
    username: string,
    clientRequestId?: string,
    access?: { password?: string; inviteToken?: string }
  ): JoinRoomResult {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) {
      throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    }

    const now = Date.now();
    const requestId =
      typeof clientRequestId === 'string' && clientRequestId.trim()
        ? clientRequestId.trim()
        : undefined;

    if (requestId) {
      room.recentRequestIds ??= new Map();
      for (const [id, entry] of room.recentRequestIds.entries()) {
        if (now - entry.createdAt > RECENT_REQUEST_TTL_MS) {
          room.recentRequestIds.delete(id);
        }
      }
      const cached = room.recentRequestIds.get(requestId);
      if (cached) {
        return cached.result as JoinRoomResult;
      }
    }

    if (room.gameState && room.gameState.phase !== 'LOBBY') {
      throw new Error('Ván chơi đã bắt đầu, không thể tham gia lúc này.');
    }

    if ((room as { isLobbyLocked?: boolean }).isLobbyLocked === true) {
      throw new Error('Phòng hiện đang khóa, không nhận thêm người chơi mới.');
    }

    if (room.players.size >= MAX_ROOM_PLAYERS) {
      throw new Error('Phòng đã đủ số lượng tối đa 16 người chơi.');
    }

    if (room.roomPasswordHash) {
      const providedInvite =
        typeof access?.inviteToken === 'string' ? access.inviteToken.trim() : '';
      const hasValidInvite =
        Boolean(providedInvite) &&
        Boolean(room.invitePassToken) &&
        timingSafeEqualString(providedInvite, room.invitePassToken!);

      if (!hasValidInvite) {
        const rawPassword = typeof access?.password === 'string' ? access.password.trim() : '';
        const normalizedPin = normalizeRoomPin(rawPassword);
        if (!rawPassword || !normalizedPin) {
          throw new RoomAccessError('PASSWORD_REQUIRED', 'Phòng này yêu cầu mật khẩu 4 số.');
        }
        if (
          !/^\d{4}$/.test(rawPassword) ||
          !room.roomPasswordSalt ||
          !verifyRoomPasswordHash(rawPassword, room.roomPasswordSalt, room.roomPasswordHash)
        ) {
          throw new RoomAccessError('INVALID_PASSWORD', 'Mật khẩu phòng chưa đúng.');
        }
      }
    }

    const cleanName = sanitizeNickname(username);
    if (!cleanName) {
      throw new Error('Tên người chơi không được để trống.');
    }

    const normalized = cleanName.toLowerCase();
    for (const player of room.players.values()) {
      if (player.normalizedName === normalized) {
        throw new Error(`Tên [${cleanName}] đã có người sử dụng trong phòng.`);
      }
    }

    const seatIndex = room.players.size;
    const playerId: PlayerId = `p_${seatIndex + 1}_${crypto.randomBytes(4).toString('hex')}`;
    const playerToken = this.generateSecureToken();

    const newPlayer: RoomPlayer = {
      id: playerId,
      name: cleanName,
      normalizedName: normalized,
      playerToken,
      socketId: null,
      seatIndex,
      isAlive: true,
      isConnected: true,
      leftRoom: false,
      disconnectedAt: null,
    };

    room.players.set(playerId, newPlayer);
    this.syncRoomConnectionActivity(cleanRoomCode, now);
    this.touchRoom(cleanRoomCode);

    const result: JoinRoomResult = {
      playerToken,
      playerId,
      seatIndex,
    };

    if (requestId) {
      room.recentRequestIds ??= new Map();
      room.recentRequestIds.set(requestId, { createdAt: now, result });
    }

    return result;
  }

  /**
   * Phiên bản bất đồng bộ của createRoom: dùng crypto.scrypt bất đồng bộ
   * để không chặn event loop khi phòng có mật khẩu.
   */
  public async createRoomAsync(options: {
    isPlayer: boolean;
    username?: string;
    settings?: Partial<RoomSettings>;
    clientRequestId?: string;
    password?: string;
  }): Promise<CreateRoomResult> {
    const now = Date.now();
    const requestId =
      typeof options.clientRequestId === 'string' && options.clientRequestId.trim()
        ? options.clientRequestId.trim()
        : undefined;

    if (requestId) {
      for (const [id, entry] of this.recentCreateRequests.entries()) {
        if (now - entry.createdAt > RECENT_REQUEST_TTL_MS) {
          this.recentCreateRequests.delete(id);
        }
      }
      const existing = this.recentCreateRequests.get(requestId);
      if (existing && this.rooms.has(existing.result.roomCode)) {
        return existing.result;
      }
    }

    if (this.rooms.size >= MAX_ACTIVE_ROOMS) {
      throw new Error(
        `Máy chủ hiện đã đạt giới hạn tối đa ${MAX_ACTIVE_ROOMS} phòng đang hoạt động, vui lòng thử lại sau ít phút.`
      );
    }

    let roomPasswordSalt: string | null = null;
    let roomPasswordHash: string | null = null;
    let hostRoomPassword: string | null = null;
    let invitePassToken: string | null = null;

    if (options.password !== undefined) {
      if (typeof options.password !== 'string') {
        throw new Error('Mật khẩu phòng phải gồm đúng 4 chữ số.');
      }
      const trimmedPin = options.password.trim();
      if (trimmedPin.length > 0) {
        if (!/^\d{4}$/.test(trimmedPin)) {
          throw new Error('Mật khẩu phòng phải gồm đúng 4 chữ số.');
        }
        roomPasswordSalt = crypto.randomBytes(16).toString('hex');
        roomPasswordHash = await hashRoomPasswordAsync(trimmedPin, roomPasswordSalt);
        hostRoomPassword = trimmedPin;
        invitePassToken = crypto.randomBytes(12).toString('base64url');
      }
    }

    if (this.rooms.size >= MAX_ACTIVE_ROOMS) {
      throw new Error(
        `Máy chủ hiện đã đạt giới hạn tối đa ${MAX_ACTIVE_ROOMS} phòng đang hoạt động, vui lòng thử lại sau ít phút.`
      );
    }

    const roomCode = this.generateUniqueRoomCode();
    const hostToken = this.generateSecureToken();

    const mergedSettings: RoomSettings = {
      ...DEFAULT_ROOM_SETTINGS,
      ...sanitizeRoomSettings(options.settings),
    };

    const playersMap = new Map<PlayerId, RoomPlayer>();
    let playerToken: string | undefined = undefined;
    let hostPlayerId: PlayerId | undefined = undefined;

    if (options.isPlayer) {
      const cleanName = sanitizeNickname(options.username ?? '');
      if (!cleanName) {
        throw new Error('Host kiêm người chơi bắt buộc phải nhập tên người chơi.');
      }

      hostPlayerId = `p_1_${crypto.randomBytes(4).toString('hex')}`;
      playerToken = this.generateSecureToken();

      playersMap.set(hostPlayerId, {
        id: hostPlayerId,
        name: cleanName,
        normalizedName: cleanName.toLowerCase(),
        playerToken,
        socketId: null,
        seatIndex: 0,
        isAlive: true,
        isConnected: true,
        leftRoom: false,
        disconnectedAt: null,
      });
    }

    const roomState: RoomState = {
      roomCode,
      createdAt: now,
      lastActivityAt: now,
      gameGeneration: 1,
      host: {
        hostToken,
        socketId: null,
        isPlayer: options.isPlayer,
        playerId: hostPlayerId,
      },
      players: playersMap,
      settings: mergedSettings,
      gameState: null,
      currentNightTurnIndex: 0,
      nightTurnPlan: [],
      nightActionsAccumulator: {},
      nightActionAcks: new Set<PlayerId>(),
      wolfPackDraftTargets: {},
      wolfPackFinalConfirmIds: new Set<PlayerId>(),
      hostTransferPending: false,
      isLobbyLocked: false,
      reactionsDisabled: false,
      roomPasswordSalt,
      roomPasswordHash,
      hostRoomPassword,
      invitePassToken,
      allDisconnectedSince: null,
      audioCueSeq: 0,
      roleRevealAcks: new Set<PlayerId>(),
      nightIntroUntil: null,
      nightIntroRemainingMs: null,
      currentNightTurnStartedAt: null,
      nightPostActionPending: false,
      forcedEndReason: null,
      publicHistoryLogs: [],
      reclaimTickets: new Map(),
      recentRequestIds: new Map(),
      timers: {
        timerId: null,
        deadlineAt: null,
        serverCutoffAt: null,
        isPaused: false,
        phase: 'LOBBY',
      },
    };

    this.rooms.set(roomCode, roomState);
    this.commandQueues.set(roomCode, new CommandQueue());

    const result: CreateRoomResult = {
      roomCode,
      hostToken,
      playerToken,
      playerId: hostPlayerId,
    };

    if (requestId) {
      this.recentCreateRequests.set(requestId, { createdAt: now, result });
    }

    return result;
  }

  /**
   * Phiên bản bất đồng bộ của joinRoom: dùng crypto.scrypt bất đồng bộ
   * khi kiểm tra mật khẩu phòng.
   */
  public async joinRoomAsync(
    roomCode: string,
    username: string,
    clientRequestId?: string,
    access?: { password?: string; inviteToken?: string }
  ): Promise<JoinRoomResult> {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) {
      throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    }

    const now = Date.now();
    const requestId =
      typeof clientRequestId === 'string' && clientRequestId.trim()
        ? clientRequestId.trim()
        : undefined;

    if (requestId) {
      room.recentRequestIds ??= new Map();
      for (const [id, entry] of room.recentRequestIds.entries()) {
        if (now - entry.createdAt > RECENT_REQUEST_TTL_MS) {
          room.recentRequestIds.delete(id);
        }
      }
      const cached = room.recentRequestIds.get(requestId);
      if (cached) {
        return cached.result as JoinRoomResult;
      }
    }

    if (room.gameState && room.gameState.phase !== 'LOBBY') {
      throw new Error('Ván chơi đã bắt đầu, không thể tham gia lúc này.');
    }

    if ((room as { isLobbyLocked?: boolean }).isLobbyLocked === true) {
      throw new Error('Phòng hiện đang khóa, không nhận thêm người chơi mới.');
    }

    if (room.players.size >= MAX_ROOM_PLAYERS) {
      throw new Error('Phòng đã đủ số lượng tối đa 16 người chơi.');
    }

    if (room.roomPasswordHash) {
      const providedInvite =
        typeof access?.inviteToken === 'string' ? access.inviteToken.trim() : '';
      const hasValidInvite =
        Boolean(providedInvite) &&
        Boolean(room.invitePassToken) &&
        timingSafeEqualString(providedInvite, room.invitePassToken!);

      if (!hasValidInvite) {
        const rawPassword = typeof access?.password === 'string' ? access.password.trim() : '';
        const normalizedPin = normalizeRoomPin(rawPassword);
        if (!rawPassword || !normalizedPin) {
          throw new RoomAccessError('PASSWORD_REQUIRED', 'Phòng này yêu cầu mật khẩu 4 số.');
        }
        if (!/^\d{4}$/.test(rawPassword) || !room.roomPasswordSalt) {
          throw new RoomAccessError('INVALID_PASSWORD', 'Mật khẩu phòng chưa đúng.');
        }
        const matched = await verifyRoomPasswordHashAsync(
          rawPassword,
          room.roomPasswordSalt,
          room.roomPasswordHash
        );
        if (!matched) {
          throw new RoomAccessError('INVALID_PASSWORD', 'Mật khẩu phòng chưa đúng.');
        }
      }
    }

    if (room.gameState && room.gameState.phase !== 'LOBBY') {
      throw new Error('Ván chơi đã bắt đầu, không thể tham gia lúc này.');
    }
    if ((room as { isLobbyLocked?: boolean }).isLobbyLocked === true) {
      throw new Error('Phòng hiện đang khóa, không nhận thêm người chơi mới.');
    }
    if (room.players.size >= MAX_ROOM_PLAYERS) {
      throw new Error('Phòng đã đủ số lượng tối đa 16 người chơi.');
    }

    const cleanName = sanitizeNickname(username);
    if (!cleanName) {
      throw new Error('Tên người chơi không được để trống.');
    }

    const normalized = cleanName.toLowerCase();
    for (const player of room.players.values()) {
      if (player.normalizedName === normalized) {
        throw new Error(`Tên [${cleanName}] đã có người sử dụng trong phòng.`);
      }
    }

    const seatIndex = room.players.size;
    const playerId: PlayerId = `p_${seatIndex + 1}_${crypto.randomBytes(4).toString('hex')}`;
    const playerToken = this.generateSecureToken();

    const newPlayer: RoomPlayer = {
      id: playerId,
      name: cleanName,
      normalizedName: normalized,
      playerToken,
      socketId: null,
      seatIndex,
      isAlive: true,
      isConnected: true,
      leftRoom: false,
      disconnectedAt: null,
    };

    room.players.set(playerId, newPlayer);
    this.syncRoomConnectionActivity(cleanRoomCode, now);
    this.touchRoom(cleanRoomCode);

    const result: JoinRoomResult = {
      playerToken,
      playerId,
      seatIndex,
    };

    if (requestId) {
      room.recentRequestIds ??= new Map();
      room.recentRequestIds.set(requestId, { createdAt: now, result });
    }

    return result;
  }

  public setLobbyLocked(roomCode: string, hostToken: string, locked: boolean): boolean {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) {
      throw new Error('Chỉ Host mới có quyền khóa hoặc mở khóa phòng.');
    }
    if (room.gameState !== null) {
      throw new Error('Chỉ có thể khóa/mở khóa phòng khi đang ở sảnh chờ.');
    }
    room.isLobbyLocked = Boolean(locked);
    this.touchRoom(cleanRoomCode);
    return room.isLobbyLocked;
  }

  public setReactionsEnabled(roomCode: string, hostToken: string, enabled: boolean): boolean {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) {
      throw new Error('Chỉ Host mới có quyền bật hoặc tắt phản ứng vui.');
    }
    room.reactionsDisabled = !enabled;
    this.touchRoom(cleanRoomCode);
    return room.reactionsDisabled;
  }

  /**
   * Người chơi hoặc Host rời phòng (Leave Room).
   */
  public leaveRoom(roomCode: string, token: string): boolean {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) return false;

    // Nếu là Host rời phòng
    if (room.host.hostToken === token) {
      if (room.gameState === null || room.gameState.phase === 'GAME_OVER') {
        // Trong Lobby hoặc GAME_OVER: xóa phòng hoàn toàn
        this.deleteRoom(cleanRoomCode);
        return true;
      }
      // Trong ván: đánh dấu Host disconnect
      this.unbindSocket(room.host.socketId);
      room.host.socketId = null;
      if (room.host.isPlayer && room.host.playerId) {
        const hostPlayer = room.players.get(room.host.playerId);
        if (hostPlayer) {
          this.unbindSocket(hostPlayer.socketId);
          hostPlayer.socketId = null;
          hostPlayer.isConnected = false;
          hostPlayer.disconnectedAt = Date.now();
        }
      }
      this.touchRoom(cleanRoomCode);
      this.syncRoomConnectionActivity(cleanRoomCode);
      return true;
    }

    // Nếu là Player rời phòng
    for (const [id, player] of room.players.entries()) {
      if (player.playerToken === token) {
        this.unbindSocket(player.socketId);
        if (room.gameState === null) {
          // Trong Lobby: Xóa khỏi danh sách và sắp xếp lại ghế
          room.players.delete(id);
          room.reclaimTickets?.delete(id);
          let seat = 0;
          for (const pl of room.players.values()) {
            pl.seatIndex = seat++;
          }
        } else {
          // Trong ván: Giữ nguyên ghế và GameState, đánh dấu rời phòng
          player.isConnected = false;
          player.socketId = null;
          player.leftRoom = true;
          player.disconnectedAt = Date.now();
        }
        this.touchRoom(cleanRoomCode);
        this.syncRoomConnectionActivity(cleanRoomCode);
        return true;
      }
    }

    return false;
  }

  /**
   * Reconnect Host:
   * Xác thực hostToken, cập nhật socketId mới (bao gồm player record nếu là Host kiêm người chơi).
   */
  public reconnectHost(roomCode: string, hostToken: string, socketId: string): boolean {
    return this.reconnectHostWithEviction(roomCode, hostToken, socketId).ok;
  }

  public reconnectHostWithEviction(
    roomCode: string,
    hostToken: string,
    socketId: string
  ): { ok: boolean; previousSocketId: string | null } {
    const room = this.rooms.get(roomCode);
    if (!room) return { ok: false, previousSocketId: null };

    if (room.host.hostToken !== hostToken) {
      return { ok: false, previousSocketId: null };
    }

    const previousSocketId =
      room.host.socketId && room.host.socketId !== socketId ? room.host.socketId : null;
    if (previousSocketId) {
      this.unbindSocket(previousSocketId);
    }

    room.host.socketId = socketId;
    room.hostTransferPending = false;
    this.bindSocketToRoom(socketId, roomCode);
    if (room.host.isPlayer && room.host.playerId) {
      const hostPlayer = room.players.get(room.host.playerId);
      if (hostPlayer) {
        if (hostPlayer.socketId && hostPlayer.socketId !== socketId) {
          this.unbindSocket(hostPlayer.socketId);
        }
        hostPlayer.socketId = socketId;
        hostPlayer.isConnected = true;
        hostPlayer.leftRoom = false;
        hostPlayer.disconnectedAt = null;
        room.reclaimTickets?.delete(hostPlayer.id);
      }
    }
    this.touchRoom(roomCode);
    this.syncRoomConnectionActivity(roomCode);
    return { ok: true, previousSocketId };
  }

  /**
   * Reconnect Player:
   * Xác thực playerToken, cập nhật socketId và đánh dấu isConnected = true.
   */
  public reconnectPlayer(
    roomCode: string,
    playerToken: string,
    socketId: string
  ): RoomPlayer | null {
    return this.reconnectPlayerWithEviction(roomCode, playerToken, socketId).player;
  }

  public reconnectPlayerWithEviction(
    roomCode: string,
    playerToken: string,
    socketId: string
  ): { player: RoomPlayer | null; previousSocketId: string | null } {
    const room = this.rooms.get(roomCode);
    if (!room) return { player: null, previousSocketId: null };

    for (const player of room.players.values()) {
      if (player.playerToken && player.playerToken === playerToken) {
        const previousSocketId =
          player.socketId && player.socketId !== socketId ? player.socketId : null;
        if (previousSocketId) {
          this.unbindSocket(previousSocketId);
        }
        player.socketId = socketId;
        player.isConnected = true;
        player.leftRoom = false;
        player.disconnectedAt = null;
        this.bindSocketToRoom(socketId, roomCode);
        room.reclaimTickets?.delete(player.id);
        this.touchRoom(roomCode);
        this.syncRoomConnectionActivity(roomCode);
        return { player, previousSocketId };
      }
    }

    return { player: null, previousSocketId: null };
  }

  /**
   * Host cấp link khôi phục ghế (Reclaim Ticket) cho người chơi đang offline.
   * Vé dùng 1 lần, hết hạn sau 10 phút và thay thế vé cũ nếu có.
   */
  public issueReclaimTicket(
    roomCode: string,
    hostToken: string,
    targetPlayerId: PlayerId
  ): { ticket: string; expiresAt: number } {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) {
      throw new Error('Chỉ Host mới có quyền cấp link vào lại.');
    }

    const player = room.players.get(targetPlayerId);
    if (!player) {
      throw new Error('Người chơi không tồn tại.');
    }
    if (!player.playerToken) {
      throw new Error('Người chơi đã bị loại khỏi phòng.');
    }
    if (room.host.isPlayer && room.host.playerId === targetPlayerId) {
      throw new Error('Host không thể tự cấp link vào lại cho chính mình.');
    }

    const ticket = crypto.randomBytes(16).toString('base64url');
    const expiresAt = Date.now() + RECLAIM_TICKET_TTL_MS;
    room.reclaimTickets ??= new Map();
    room.reclaimTickets.set(targetPlayerId, { ticket, expiresAt });
    this.touchRoom(cleanRoomCode);

    return { ticket, expiresAt };
  }

  /**
   * Người chơi dùng Reclaim Ticket để vào lại đúng ghế của mình:
   * - Dùng 1 lần (xóa ngay khi dùng)
   * - Thu hồi playerToken cũ bằng cách cấp playerToken mới
   */
  public reclaimSeat(
    roomCode: string,
    ticket: string,
    socketId: string
  ): {
    playerId: PlayerId;
    playerToken: string;
    seatIndex: number;
    name: string;
    previousSocketId: string | null;
  } {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) {
      throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    }

    const cleanTicket = ticket.trim();
    if (!cleanTicket || !room.reclaimTickets) {
      throw new Error('Link vào lại không hợp lệ hoặc đã được sử dụng.');
    }

    let matchedPlayerId: PlayerId | null = null;
    let matchedEntry: { ticket: string; expiresAt: number } | null = null;
    for (const [playerId, entry] of room.reclaimTickets.entries()) {
      if (entry.ticket === cleanTicket) {
        matchedPlayerId = playerId;
        matchedEntry = entry;
        break;
      }
    }

    if (!matchedPlayerId || !matchedEntry) {
      throw new Error('Link vào lại không hợp lệ hoặc đã được sử dụng.');
    }

    // Xóa vé ngay khi sử dụng (1-time use)
    room.reclaimTickets.delete(matchedPlayerId);

    if (Date.now() > matchedEntry.expiresAt) {
      throw new Error('Link vào lại đã hết hạn.');
    }

    const player = room.players.get(matchedPlayerId);
    if (!player || !player.playerToken) {
      throw new Error('Ghế người chơi không còn khả dụng.');
    }

    const previousSocketId =
      player.socketId && player.socketId !== socketId ? player.socketId : null;
    if (previousSocketId) {
      this.unbindSocket(previousSocketId);
    }

    const newPlayerToken = this.generateSecureToken();
    player.playerToken = newPlayerToken;
    player.socketId = socketId;
    player.isConnected = true;
    player.leftRoom = false;
    player.disconnectedAt = null;
    if (room.host.isPlayer && room.host.playerId === matchedPlayerId) {
      room.host.hostToken = newPlayerToken;
      room.host.socketId = socketId;
      room.hostTransferPending = false;
    }
    this.bindSocketToRoom(socketId, cleanRoomCode);
    this.syncRoomConnectionActivity(cleanRoomCode);
    this.touchRoom(cleanRoomCode);

    return {
      playerId: player.id,
      playerToken: newPlayerToken,
      seatIndex: player.seatIndex,
      name: player.name,
      previousSocketId,
    };
  }

  /**
   * Người chơi gửi yêu cầu "Xin Quản trò cho vào lại ghế" (TTL 60s, không tiết lộ vai trò).
   */
  public createReclaimRequest(
    roomCode: string,
    username: string,
    requesterSocketId: string
  ): HostReclaimRequestedPayload {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) {
      throw new Error('Không thể gửi yêu cầu vào lại ghế với thông tin đã nhập.');
    }

    const cleanName = sanitizeNickname(username);
    if (!cleanName) {
      throw new Error('Không thể gửi yêu cầu vào lại ghế với thông tin đã nhập.');
    }
    const normalized = cleanName.normalize('NFC').toLowerCase();

    const now = Date.now();
    room.pendingReclaimRequests ??= new Map();
    for (const [id, entry] of room.pendingReclaimRequests.entries()) {
      if (now > entry.expiresAt) {
        room.pendingReclaimRequests.delete(id);
      }
    }

    let matchedPlayer: RoomPlayer | null = null;
    for (const player of room.players.values()) {
      if (player.normalizedName.normalize('NFC') === normalized && Boolean(player.playerToken)) {
        matchedPlayer = player;
        break;
      }
    }

    if (!matchedPlayer) {
      throw new Error('Không thể gửi yêu cầu vào lại ghế với thông tin đã nhập.');
    }

    if (
      room.host.isPlayer &&
      room.host.playerId === matchedPlayer.id &&
      room.host.socketId !== null
    ) {
      throw new Error('Không thể gửi yêu cầu vào lại ghế với thông tin đã nhập.');
    }

    // Chỉ giữ 1 yêu cầu active cho mỗi playerId
    for (const [id, entry] of room.pendingReclaimRequests.entries()) {
      if (entry.playerId === matchedPlayer.id) {
        room.pendingReclaimRequests.delete(id);
      }
    }

    const requestId = crypto.randomBytes(16).toString('base64url');
    const expiresAt = now + RECLAIM_REQUEST_TTL_MS;
    const reqRecord = {
      requestId,
      playerId: matchedPlayer.id,
      name: matchedPlayer.name,
      seatIndex: matchedPlayer.seatIndex,
      requesterSocketId,
      expiresAt,
    };
    room.pendingReclaimRequests.set(requestId, reqRecord);
    this.touchRoom(cleanRoomCode);

    return {
      requestId,
      playerId: reqRecord.playerId,
      name: reqRecord.name,
      seatIndex: reqRecord.seatIndex,
      expiresAt: reqRecord.expiresAt,
    };
  }

  /**
   * Host duyệt hoặc từ chối yêu cầu vào lại ghế.
   */
  public resolveReclaimRequest(
    roomCode: string,
    hostToken: string,
    requestId: string,
    approve: boolean,
    newSocketId?: string
  ):
    | { approved: false; requesterSocketId: string; name: string }
    | {
        approved: true;
        requesterSocketId: string;
        previousSocketId: string | null;
        playerId: PlayerId;
        playerToken: string;
        seatIndex: number;
        name: string;
      } {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) {
      throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    }
    if (room.host.hostToken !== hostToken) {
      throw new Error('Chỉ Host mới có quyền xử lý yêu cầu vào lại ghế.');
    }

    const cleanRequestId = requestId.trim();
    const entry = room.pendingReclaimRequests?.get(cleanRequestId);
    if (!entry) {
      throw new Error('Yêu cầu vào lại ghế không tồn tại hoặc đã được xử lý.');
    }
    room.pendingReclaimRequests?.delete(cleanRequestId);

    if (Date.now() > entry.expiresAt) {
      throw new Error('Yêu cầu vào lại ghế đã hết hạn.');
    }

    if (!approve) {
      this.touchRoom(cleanRoomCode);
      return {
        approved: false,
        requesterSocketId: entry.requesterSocketId,
        name: entry.name,
      };
    }

    const player = room.players.get(entry.playerId);
    if (!player || !player.playerToken) {
      throw new Error('Ghế người chơi không còn khả dụng.');
    }

    const targetSocketId = newSocketId || entry.requesterSocketId;
    const previousSocketId =
      player.socketId && player.socketId !== targetSocketId ? player.socketId : null;
    if (previousSocketId) {
      this.unbindSocket(previousSocketId);
    }

    const newPlayerToken = this.generateSecureToken();
    player.playerToken = newPlayerToken;
    player.socketId = targetSocketId;
    player.isConnected = true;
    player.leftRoom = false;
    player.disconnectedAt = null;
    this.bindSocketToRoom(targetSocketId, cleanRoomCode);
    room.reclaimTickets?.delete(player.id);

    if (room.host.isPlayer && room.host.playerId === player.id) {
      room.host.hostToken = newPlayerToken;
      room.host.socketId = targetSocketId;
      room.hostTransferPending = false;
    }

    this.syncRoomConnectionActivity(cleanRoomCode);
    this.touchRoom(cleanRoomCode);
    return {
      approved: true,
      requesterSocketId: entry.requesterSocketId,
      previousSocketId,
      playerId: player.id,
      playerToken: newPlayerToken,
      seatIndex: player.seatIndex,
      name: player.name,
    };
  }

  /**
   * Chuyển quyền Quản trò (Host) sang người chơi đang kết nối kế tiếp.
   * - Nếu có gameState: ưu tiên người chơi còn sống trước, sau đó theo seatIndex tăng dần.
   * - Nếu không còn người chơi sống kết nối: fallback sang người chơi đã chết còn kết nối.
   * - Nếu Host cũ là PLAYER_HOST, giữ nguyên oldHostPlayer.playerToken = oldHostToken để họ có thể reconnect như người chơi thường.
   */
  public transferHostToNextPlayer(roomCode: string): HostTransferredPayload | null {
    const cleanRoomCode = roomCode.trim();
    const room = this.rooms.get(cleanRoomCode);
    if (!room) return null;

    const currentHostPlayerId = room.host.playerId;
    const candidates = Array.from(room.players.values()).filter((p) => {
      if (!p.isConnected || p.leftRoom) return false;
      if (!p.playerToken) return false;
      if (currentHostPlayerId && p.id === currentHostPlayerId) return false;
      return true;
    });

    if (candidates.length === 0) {
      return null;
    }

    const isAliveInRoom = (p: RoomPlayer): boolean => {
      if (!room.gameState) return true;
      const gs = room.gameState.players.find((pl) => pl.id === p.id);
      return gs ? gs.isAlive : p.isAlive;
    };

    candidates.sort((a, b) => {
      if (room.gameState) {
        const aAlive = isAliveInRoom(a) ? 0 : 1;
        const bAlive = isAliveInRoom(b) ? 0 : 1;
        if (aAlive !== bAlive) return aAlive - bAlive;
      }
      return a.seatIndex - b.seatIndex;
    });

    const newHost = candidates[0];
    const previousHostWasPlayer = Boolean(room.host.isPlayer && room.host.playerId);
    const oldHostToken = room.host.hostToken;

    if (previousHostWasPlayer && room.host.playerId) {
      const oldHostPlayer = room.players.get(room.host.playerId);
      if (oldHostPlayer) {
        oldHostPlayer.playerToken = oldHostToken;
      }
    }

    room.host = {
      hostToken: newHost.playerToken,
      socketId: newHost.socketId,
      isPlayer: true,
      playerId: newHost.id,
    };
    room.hostTransferPending = false;
    if (newHost.socketId) {
      this.bindSocketToRoom(newHost.socketId, cleanRoomCode);
    }

    room.publicHistoryLogs.push(`${newHost.name} đã tiếp quản quyền Quản trò.`);
    if (room.gameState) {
      room.gameState.historyLogs.push(`${newHost.name} đã tiếp quản quyền Quản trò.`);
    }

    this.touchRoom(cleanRoomCode);

    return {
      newHostPlayerId: newHost.id,
      newHostName: newHost.name,
      previousHostWasPlayer,
    };
  }

  /**
   * Ngắt kết nối socket:
   * Tra cứu O(1) qua socketToRoom và đánh dấu offline, không xóa người chơi.
   */
  public handleSocketDisconnect(socketId: string): {
    roomCode: string;
    isHost: boolean;
    playerId?: PlayerId;
  } | null {
    const mappedRoomCode = this.socketToRoom.get(socketId);
    if (!mappedRoomCode) {
      return null;
    }

    this.socketToRoom.delete(socketId);
    const room = this.rooms.get(mappedRoomCode);
    if (!room) {
      return null;
    }

    if (room.host.socketId === socketId) {
      room.host.socketId = null;
      if (room.host.isPlayer && room.host.playerId) {
        const hostPlayer = room.players.get(room.host.playerId);
        if (hostPlayer) {
          hostPlayer.socketId = null;
          hostPlayer.isConnected = false;
          hostPlayer.disconnectedAt = Date.now();
        }
      }
      this.syncRoomConnectionActivity(room.roomCode);
      return { roomCode: room.roomCode, isHost: true };
    }

    for (const player of room.players.values()) {
      if (player.socketId === socketId) {
        player.socketId = null;
        player.isConnected = false;
        player.disconnectedAt = Date.now();
        this.syncRoomConnectionActivity(room.roomCode);
        return {
          roomCode: room.roomCode,
          isHost: false,
          playerId: player.id,
        };
      }
    }

    return null;
  }

  /**
   * Bắt đầu ván chơi:
   * Lấy preset ngẫu nhiên hoặc danh sách vai được truyền vào, khởi tạo GameEngine.
   */
  public startGame(roomCode: string, hostToken: string, customRoleIds?: string[]): void {
    const room = this.rooms.get(roomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) throw new Error('Chỉ Host mới có quyền bắt đầu ván đấu.');
    if (room.gameState !== null) throw new Error('Ván đấu đã được bắt đầu trước đó.');

    const playerCount = room.players.size;
    if (playerCount < 6 || playerCount > 16) {
      throw new Error(`Số lượng người chơi phải từ 6 đến 16 (hiện tại: ${playerCount}).`);
    }

    let roleIds: string[];
    if (customRoleIds && customRoleIds.length === playerCount) {
      roleIds = [...customRoleIds];
    } else {
      const preset = getSmartPreset(playerCount);
      if (!preset) {
        throw new Error(`Không tìm thấy preset cấu hình vai trò cho ${playerCount} người chơi.`);
      }
      roleIds = [...preset.roles];
    }

    const playersInput = Array.from(room.players.values())
      .sort((a, b) => a.seatIndex - b.seatIndex)
      .map((p) => ({
        id: p.id,
        name: p.name,
        seatIndex: p.seatIndex,
      }));

    if (!room.roleHistoryByPlayerId) {
      room.roleHistoryByPlayerId = new Map();
    }
    const playerIds = playersInput.map((p) => p.id);
    const assignedRoleIds = assignRolesWithAntiRepeat(
      playerIds,
      roleIds,
      room.roleHistoryByPlayerId
    );
    recordAssignedRoles(room.roleHistoryByPlayerId, playerIds, assignedRoleIds);

    room.gameState = createInitialGameState(
      playersInput,
      assignedRoleIds,
      room.settings,
      room.gameGeneration
    );

    // Bắt đầu bằng pha nhận vai FIRST_NIGHT_SETUP trước khi vào Đêm 1
    room.gameState.phase = 'FIRST_NIGHT_SETUP';
    room.roleRevealAcks.clear();
    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
    room.currentNightTurnStartedAt = null;
    room.forcedEndReason = null;
    room.publicHistoryLogs = [];
    this.touchRoom(roomCode);
  }

  /**
   * Cập nhật cài đặt phòng (Lobby):
   */
  public updateSettings(
    roomCode: string,
    hostToken: string,
    settings: Partial<RoomSettings>
  ): RoomSettings {
    const room = this.rooms.get(roomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) throw new Error('Chỉ Host mới có quyền thay đổi cài đặt.');
    if (room.gameState !== null) throw new Error('Không thể thay đổi cài đặt khi ván chơi đã bắt đầu.');

    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
      throw new Error('Cài đặt phòng không hợp lệ.');
    }

    if (settings.nightWolfTurnSeconds !== undefined) {
      const v = settings.nightWolfTurnSeconds;
      if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v) || v < 15 || v > 300) {
        throw new Error('Thời gian lượt Bầy Ma Sói phải là số nguyên từ 15 đến 300 giây.');
      }
    }
    if (settings.nightRoleTurnSeconds !== undefined) {
      const v = settings.nightRoleTurnSeconds;
      if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v) || v < 15 || v > 300) {
        throw new Error('Thời gian lượt các vai đêm khác phải là số nguyên từ 15 đến 300 giây.');
      }
    }
    if (
      settings.arsonistTargetKnowsDoused !== undefined &&
      typeof settings.arsonistTargetKnowsDoused !== 'boolean'
    ) {
      throw new Error('Cài đặt người bị tẩm dầu biết mình dính dầu không hợp lệ.');
    }
    if (
      settings.spellcasterAnnounceMutedPublicly !== undefined &&
      typeof settings.spellcasterAnnounceMutedPublicly !== 'boolean'
    ) {
      throw new Error('Cài đặt công bố người bị câm lặng không hợp lệ.');
    }

    const sanitizedSettings = sanitizeRoomSettings(settings);
    room.settings = { ...room.settings, ...sanitizedSettings, lynchThreshold: 'MAJORITY' };
    this.touchRoom(roomCode);
    return room.settings;
  }

  /**
   * Host loại khẩn cấp (Emergency Eliminate):
   * Thu hồi token ngay lập tức; nếu đang trong ván thì đưa vào xử lý cái chết.
   */
  public emergencyEliminate(
    roomCode: string,
    hostToken: string,
    targetPlayerId: PlayerId
  ): { previousSocketId: string | null } {
    const room = this.rooms.get(roomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) throw new Error('Chỉ Host mới có quyền loại khẩn cấp.');

    // Chặn hoàn toàn trường hợp Host tự loại chính mình
    if (room.host.isPlayer && room.host.playerId === targetPlayerId) {
      throw new Error('Host không thể tự loại chính mình khỏi bàn.');
    }

    const player = room.players.get(targetPlayerId);
    if (!player) throw new Error('Người chơi không tồn tại.');

    const previousSocketId = player.socketId ?? null;
    if (previousSocketId) {
      this.unbindSocket(previousSocketId);
    }

    // Thu hồi token ngay lập tức
    player.playerToken = '';
    player.isConnected = false;
    player.socketId = null;
    room.roleRevealAcks.delete(targetPlayerId);
    room.reclaimTickets?.delete(targetPlayerId);

    if (room.gameState) {
      const pState = room.gameState.players.find((p) => p.id === targetPlayerId);
      if (pState && pState.isAlive) {
        const { nextState } = executeEmergencyEliminate(room.gameState, targetPlayerId);
        room.gameState = nextState;
        if (room.gameState.phase !== 'DAY_DISCUSS') {
          room.publicHistoryLogs = room.publicHistoryLogs.filter(
            (msg) => msg !== 'Quản trò đã mở hòm phiếu sớm!'
          );
        }

        for (const gsPlayer of room.gameState.players) {
          const rp = room.players.get(gsPlayer.id);
          if (rp) {
            rp.isAlive = gsPlayer.isAlive;
          }
        }
      }
    } else {
      // Trong Lobby: Xóa hoàn toàn khỏi ghế và sắp xếp lại seatIndex
      room.players.delete(targetPlayerId);
      let idx = 0;
      for (const pl of room.players.values()) {
        pl.seatIndex = idx++;
      }
    }

    this.touchRoom(roomCode);
    return { previousSocketId };
  }

  private resetRoomToLobbyState(room: RoomState): void {
    // Reset các biến vòng lặp đêm/ngày & kết quả điều tra
    room.currentNightTurnIndex = 0;
    room.nightTurnPlan = [];
    room.nightActionsAccumulator = {};
    room.nightActionAcks.clear();
    room.wolfPackDraftTargets = {};
    room.wolfPackFinalConfirmIds?.clear();
    room.currentNightSeed = undefined;
    room.roleRevealAcks.clear();
    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
    room.currentNightTurnStartedAt = null;
    room.nightPostActionPending = false;
    room.pendingDayVerdict = null;
    room.pendingDayVerdictDraft = null;
    room.pendingNextNightRound = null;
    room.forcedEndReason = null;
    room.lastVoteTally = undefined;
    room.publicHistoryLogs = [];
    room.seerInvestigationResult = undefined;
    room.sorcererInvestigationResult = undefined;
    room.auraInvestigationResult = undefined;
    room.foxInvestigationResult = undefined;
    room.piInvestigationResult = undefined;
    room.mediumInvestigationResult = undefined;
    room.investigationResultsByPlayer = undefined;
    room.reclaimTickets?.clear();
    room.pendingReclaimRequests?.clear();
    room.recentRequestIds?.clear();

    // Reset timers về trạng thái LOBBY
    if (room.timers.timerId) {
      clearTimeout(room.timers.timerId);
    }
    room.timers = {
      timerId: null,
      deadlineAt: null,
      serverCutoffAt: null,
      isPaused: false,
      phase: 'LOBBY',
    };

    // Loại bỏ những người đã rời phòng hẳn và sắp xếp lại ghế
    for (const [id, p] of room.players.entries()) {
      if (p.leftRoom === true && !p.isConnected) {
        room.players.delete(id);
        room.roleHistoryByPlayerId?.delete(id);
      }
    }
    const remainingPlayers = Array.from(room.players.values()).sort(
      (a, b) => a.seatIndex - b.seatIndex
    );
    let seat = 0;
    for (const p of remainingPlayers) {
      p.seatIndex = seat++;
      p.isAlive = true;
      p.leftRoom = false;
    }

    // Trả phòng về LOBBY (gameState = null), giữ nguyên room.settings và tăng thế hệ ván
    room.gameState = null;
    room.gameGeneration += 1;
  }

  /**
   * Tái đấu (Rematch):
   * Đưa phòng về lại LOBBY để Host/người chơi có thể chỉnh lại cấu hình trước khi bắt đầu ván mới.
   * Giữ nguyên roster, tokens, settings (bao gồm customDeck), tăng gameGeneration và hồi sinh toàn bộ players.
   */
  public rematch(roomCode: string, hostToken: string): { alreadyInLobby: boolean } {
    const room = this.rooms.get(roomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) throw new Error('Chỉ Host mới có quyền khởi động ván mới.');
    if (room.gameState === null) {
      return { alreadyInLobby: true };
    }
    if (room.gameState.phase !== 'GAME_OVER') {
      throw new Error('Chỉ có thể tái đấu khi ván chơi đã kết thúc (GAME_OVER).');
    }

    this.resetRoomToLobbyState(room);
    this.touchRoom(roomCode);
    return { alreadyInLobby: false };
  }

  /**
   * Hủy ván đang chơi và đưa phòng về lại LOBBY (idempotent nếu đã ở LOBBY).
   */
  public abortToLobby(roomCode: string, hostToken: string): { alreadyInLobby: boolean } {
    const room = this.rooms.get(roomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) throw new Error('Chỉ Host mới có quyền hủy ván về sảnh.');
    if (room.gameState === null) {
      return { alreadyInLobby: true };
    }

    this.resetRoomToLobbyState(room);
    this.touchRoom(roomCode);
    return { alreadyInLobby: false };
  }

  /**
   * Kết thúc ván sớm để chuyển thẳng sang bảng tổng kết GAME_OVER (idempotent).
   */
  public endGameToSummary(roomCode: string, hostToken: string): { alreadyEnded: boolean } {
    const room = this.rooms.get(roomCode);
    if (!room) throw new Error('Bàn chưa tồn tại hoặc đã kết thúc.');
    if (room.host.hostToken !== hostToken) throw new Error('Chỉ Host mới có quyền kết thúc ván sớm.');
    if (!room.gameState) {
      throw new Error('Ván chơi chưa bắt đầu.');
    }
    if (room.gameState.phase === 'GAME_OVER') {
      return { alreadyEnded: true };
    }

    if (room.timers.timerId) {
      clearTimeout(room.timers.timerId);
      room.timers.timerId = null;
    }
    room.gameState.phase = 'GAME_OVER';
    room.timers.phase = 'GAME_OVER';
    room.timers.isPaused = false;
    room.timers.deadlineAt = null;
    room.timers.serverCutoffAt = null;
    room.timers.pausedAt = undefined;
    room.timers.remainingBeforePause = undefined;
    room.timers.voteLockDeadlineAt = undefined;
    room.timers.remainingVoteLockMs = undefined;
    room.nightIntroUntil = null;
    room.nightIntroRemainingMs = null;
    room.forcedEndReason = 'HOST_ENDED';

    const hasWinEvent = (room.gameState.eventLog ?? []).some((e) => e.actionType === 'WIN');
    if (!hasWinEvent) {
      recordWinOutcomeEvent(
        room.gameState,
        {
          winner: 'DRAW',
          reason: 'Quản trò đã kết thúc ván chơi sớm.',
          winningPlayerIds: [],
        },
        room.gameState.roundNumber
      );
    }

    this.touchRoom(roomCode);
    return { alreadyEnded: false };
  }

  /**
   * Quét và hủy các phòng đã không hoạt động quá 3 giờ.
   */
  public cleanupIdleRooms(): number {
    const now = Date.now();
    let cleanedCount = 0;

    for (const [id, entry] of this.recentCreateRequests.entries()) {
      if (now - entry.createdAt > RECENT_REQUEST_TTL_MS) {
        this.recentCreateRequests.delete(id);
      }
    }

    for (const [code, room] of Array.from(this.rooms.entries())) {
      if (now - room.lastActivityAt > ROOM_IDLE_TIMEOUT_MS) {
        for (const hook of this.roomExpiredHooks) {
          hook(code, room);
        }
        if (this.rooms.has(code)) {
          this.unbindRoomSockets(room);
          if (room.timers.timerId) {
            clearTimeout(room.timers.timerId);
            room.timers.timerId = null;
          }
          const queue = this.commandQueues.get(code);
          if (queue) {
            queue.clear();
            this.commandQueues.delete(code);
          }
          this.rooms.delete(code);
          this.notifyRoomRemoved(code);
        }
        cleanedCount++;
      }
    }

    return cleanedCount;
  }

  public deleteRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (room) {
      this.unbindRoomSockets(room);
      if (room.timers.timerId) {
        clearTimeout(room.timers.timerId);
        room.timers.timerId = null;
      }
      const queue = this.commandQueues.get(roomCode);
      if (queue) {
        queue.clear();
        this.commandQueues.delete(roomCode);
      }
      this.rooms.delete(roomCode);
      this.notifyRoomRemoved(roomCode);
    }
  }

  public destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const [code, room] of this.rooms.entries()) {
      if (room.timers.timerId) {
        clearTimeout(room.timers.timerId);
      }
      this.notifyRoomRemoved(code);
    }
    this.rooms.clear();
    this.socketToRoom.clear();
    this.commandQueues.clear();
    this.recentCreateRequests.clear();
  }
}
