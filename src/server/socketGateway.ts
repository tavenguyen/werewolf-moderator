import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { executeDayVote, executeHunterShot, executeMayorSuccession, executeNightPhase } from '../engine/gameEngine';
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
  resolveSeanceTimeout,
  submitNightmarePoint,
  submitRetributionGuarantee,
} from '../engine/lunarEvents';
import { ROLES_BY_ID } from '../engine/roles';
import { getAliveNeighbors } from '../engine/seating';
import {
  getAuraSeerResult,
  getRawWolfTargets,
  isWerewolfForInvestigation,
} from '../engine/nightResolution';
import {
  createHostBoardView,
  createPlayerPrivateView,
  createPostGameView,
  createPublicRoomView,
  getRawWolfPackVictim,
  getWolfPackVictimCandidates,
} from './projections';
import { RoomService } from './roomService';
import { TimerManager, DEFAULT_DAY_DISCUSS_SEC, DEFAULT_VOTE_LOCK_SEC } from './timerManager';
import type {
  ClientCreateRoomPayload,
  ClientDayVotePayload,
  ClientEmergencyEliminatePayload,
  ClientHostControlPayload,
  ClientHunterShotPayload,
  ClientLastEchoSubmitPayload,
  ClientMayorElectPayload,
  ClientMayorTransferPayload,
  ClientNightActionPayload,
  ClientSeanceAnswerPayload,
  ClientSeancePickQuestionPayload,
  ClientStartGamePayload,
  ClientUpdateSettingsPayload,
  RoomPlayer,
  RoomState,
  ServerErrorCode,
  ServerResponse,
} from './types';
import type { PlayerId } from '../engine/types';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class SocketGateway {
  private io: Server;
  private roomService: RoomService;
  private timerManager: TimerManager;

  constructor(io: Server, roomService: RoomService, timerManager: TimerManager) {
    this.io = io;
    this.roomService = roomService;
    this.timerManager = timerManager;
  }

  public registerEvents(): void {
    this.io.on('connection', (socket: Socket) => {
      this.handleConnection(socket);
    });
  }

  private handleConnection(socket: Socket): void {
    // 1. Tạo phòng
    socket.on(
      'room:create',
      (payload: ClientCreateRoomPayload, cb?: (res: ServerResponse) => void) => {
        try {
          const result = this.roomService.createRoom(payload);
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

          socket.join(result.roomCode);

          this.sendOk(cb, result);
          this.broadcastRoom(room);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Lỗi khi tạo phòng.';
          this.sendError(cb, 'INTERNAL_ERROR', message);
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
          typeof payload.username !== 'string'
        ) {
          this.sendError(cb, 'INVALID_SETTINGS', 'Dữ liệu tham gia phòng không hợp lệ.');
          return;
        }

        const { roomCode, username } = payload;

        try {
          const result = this.roomService.joinRoom(roomCode, username);
          const room = this.roomService.getRoom(roomCode);
          if (!room) {
            this.sendError(cb, 'ROOM_NOT_FOUND', 'Bàn chưa tồn tại hoặc đã kết thúc.');
            return;
          }

          const player = room.players.get(result.playerId);
          if (player) {
            player.socketId = socket.id;
          }

          socket.join(roomCode);

          this.sendOk(cb, result);
          this.broadcastRoom(room);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Lỗi khi tham gia phòng.';
          const code: ServerErrorCode =
            message.includes('chưa tồn tại') || message.includes('không tồn tại')
              ? 'ROOM_NOT_FOUND'
              : message.includes('đã có người sử dụng')
                ? 'NAME_TAKEN'
                : message.includes('tối đa')
                  ? 'ROOM_FULL'
                  : message.includes('đã bắt đầu')
                    ? 'GAME_ALREADY_STARTED'
                    : 'INTERNAL_ERROR';
          this.sendError(cb, code, message);
        }
      }
    );

    // 3. Khôi phục phiên (Resume)
    socket.on('room:resume', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        typeof payload.token !== 'string'
      ) {
        this.sendError(cb, 'INVALID_TOKEN', 'Dữ liệu khôi phục phiên không hợp lệ.');
        return;
      }

      const { roomCode, token } = payload;
      const room = this.roomService.getRoom(roomCode);
      if (!room) {
        this.sendError(cb, 'ROOM_NOT_FOUND', 'Bàn chưa tồn tại hoặc đã kết thúc.');
        return;
      }

      // Kiểm tra Host
      if (room.host.hostToken === token) {
        this.roomService.reconnectHost(roomCode, token, socket.id);
        socket.join(roomCode);
        this.sendOk(cb, {
          isHost: true,
          isPlayer: room.host.isPlayer,
          playerId: room.host.playerId,
        });
        this.broadcastRoom(room);
        return;
      }

      // Kiểm tra Player
      const player = this.roomService.reconnectPlayer(roomCode, token, socket.id);
      if (player) {
        socket.join(roomCode);
        this.sendOk(cb, { isHost: false, playerId: player.id });
        this.broadcastRoom(room);
        return;
      }

      this.sendError(cb, 'INVALID_TOKEN', 'Token không hợp lệ hoặc đã hết hạn.');
    });

    // 3b. Rời phòng (Leave)
    socket.on('room:leave', (payload: unknown, cb?: (res: ServerResponse) => void) => {
      if (
        !isPlainObject(payload) ||
        typeof payload.roomCode !== 'string' ||
        typeof payload.token !== 'string'
      ) {
        this.sendError(cb, 'INVALID_TOKEN', 'Dữ liệu rời phòng không hợp lệ.');
        return;
      }

      const { roomCode, token } = payload;
      const room = this.roomService.getRoom(roomCode);
      if (!room) {
        this.sendError(cb, 'ROOM_NOT_FOUND', 'Bàn chưa tồn tại hoặc đã kết thúc.');
        return;
      }

      const ok = this.roomService.leaveRoom(roomCode, token);
      socket.leave(roomCode);

      this.sendOk(cb, { left: ok });
      const updatedRoom = this.roomService.getRoom(roomCode);
      if (updatedRoom) {
        this.broadcastRoom(updatedRoom);
      }
    });

    // 4. Cài đặt phòng (Host)
    socket.on(
      'lobby:updateSettings',
      (payload: ClientUpdateSettingsPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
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

    // 5. Bắt đầu ván (Host)
    socket.on(
      'lobby:start',
      (payload: ClientStartGamePayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền bắt đầu ván đấu.' };
          }

          this.roomService.startGame(payload.roomCode, payload.token, payload.customRoleIds);

          if (!room.gameState) {
            throw { code: 'INTERNAL_ERROR', message: 'Không thể tạo GameState.' };
          }

          // Tạo Night Turn Plan cho Đêm 1
          room.nightTurnPlan = generateNightTurnPlan(room.gameState);
          room.currentNightTurnIndex = 0;
          room.nightActionsAccumulator = {};
          room.nightActionAcks.clear();
          room.currentNightSeed = crypto.randomInt(1, 1_000_000);
          room.seerInvestigationResult = undefined;
          room.sorcererInvestigationResult = undefined;
          room.auraInvestigationResult = undefined;
          room.foxInvestigationResult = undefined;
          room.piInvestigationResult = undefined;
          room.lastVoteTally = undefined;
          room.publicHistoryLogs = [];

          // Bắt đầu timer cho lượt đêm đầu tiên
          this.startCurrentNightTurnTimer(room);

          this.broadcastRoom(room);
          return { started: true };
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
        const typedPayload = payload as unknown as ClientNightActionPayload;

        this.runInQueue(typedPayload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, typedPayload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'NIGHT') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha ban đêm.' };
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

          // Idempotency: Kiểm tra người chơi đã gửi action trong lượt này chưa
          if (room.nightActionAcks.has(player.id)) {
            throw { code: 'ALREADY_ACTED', message: 'Bạn đã thực hiện hành động lượt này.' };
          }

          // Ghi nhận hành động vào accumulator
          this.applyNightAction(room, player.id, currentTurn.turnKey, typedPayload.action);
          room.nightActionAcks.add(player.id);

          // Cập nhật lại snapshot cho riêng player để khóa nút ngay lập tức
          this.sendPrivateView(room, player);

          return { ack: true };
        });
      }
    );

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

        // Bù trễ mạng ngầm (+1s)
        if (!this.timerManager.isWithinGracePeriod(room)) {
          throw { code: 'VOTE_LOCKED', message: 'Thời gian bỏ phiếu đã kết thúc.' };
        }

        if (gameState.phase === 'DAY_DISCUSS') {
          if (gameState.dayState?.voteLocked) {
            throw { code: 'VOTE_LOCKED', message: 'Hòm phiếu đang bị khóa trong 60s đầu.' };
          }

          if (Object.prototype.hasOwnProperty.call(gameState.dayState?.ballots ?? {}, player.id)) {
            throw { code: 'ALREADY_VOTED', message: 'Bạn đã gửi phiếu biểu quyết kín.' };
          }

          room.gameState = castDayVote(gameState, player.id, typedPayload.targetPlayerId);
          this.broadcastRoom(room);
          return { voted: true };
        }

        if (gameState.phase === 'DAY_RUNOFF') {
          if (
            Object.prototype.hasOwnProperty.call(
              gameState.dayState?.runoffBallots ?? {},
              player.id
            )
          ) {
            throw { code: 'ALREADY_VOTED', message: 'Bạn đã gửi phiếu Runoff.' };
          }

          room.gameState = castRunoffVote(gameState, player.id, typedPayload.targetPlayerId);
          this.broadcastRoom(room);
          return { voted: true };
        }

        throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha bỏ phiếu biểu quyết.' };
      });
    });

    // 8. Chốt vote ban ngày (Host chốt sớm hoặc tự động)
    socket.on(
      'day:finalizePublicVote',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền chốt biểu quyết.' };
          }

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

          if (phase === 'DAY_RUNOFF') {
            this.executeFinalizeRunoffVote(room);
            return { finalized: true };
          }

          if (room.gameState.dayState?.voteLocked) {
            throw { code: 'VOTE_LOCKED', message: 'Phiếu đang bị khóa.' };
          }

          if (!canHostTallyEarly(room.gameState)) {
            throw { code: 'CANNOT_TALLY_YET', message: 'Chưa đủ người chơi gửi phiếu.' };
          }

          this.executeFinalizeDayVote(room);
          return { finalized: true };
        });
      }
    );

    // 9. Bầu cử Trưởng làng Ngày 1
    socket.on(
      'mayor:elect',
      (payload: ClientMayorElectPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'DAY_MAYOR_ELECTION') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha bầu cử Trưởng làng.' };
          }

          if (!this.timerManager.isWithinGracePeriod(room)) {
            throw { code: 'VOTE_LOCKED', message: 'Hết thời gian bầu cử.' };
          }

          if (
            Object.prototype.hasOwnProperty.call(
              room.gameState.dayState?.mayorBallots ?? {},
              player.id
            )
          ) {
            throw { code: 'ALREADY_VOTED', message: 'Bạn đã bỏ phiếu bầu Trưởng làng.' };
          }

          room.gameState = castMayorBallot(room.gameState, player.id, payload.candidateId);
          this.broadcastRoom(room);
          return { voted: true };
        });
      }
    );

    // 10. Phát súng Thợ săn (Hunter Shot)
    socket.on(
      'hunter:shot',
      (payload: ClientHunterShotPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'HUNTER_SHOT') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha Thợ săn nổ súng.' };
          }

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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }

          if (room.gameState?.phase !== 'MAYOR_SUCCESSION') {
            throw { code: 'INVALID_PHASE', message: 'Không phải pha truyền huy hiệu.' };
          }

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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          if (room.gameState?.phase !== 'LUNAR_SEANCE') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Cầu Hồn.' };
          }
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          if (room.gameState?.phase !== 'LUNAR_SEANCE') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Cầu Hồn.' };
          }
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          if (room.gameState?.phase !== 'LAST_ECHO_MARK') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Dư Âm Cuối Cùng.' };
          }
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          const ret = room.gameState?.lunarState?.retributionState;
          if (!room.gameState || !ret || ret.stage !== 'PICK_TARGET') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha Oan Hồn Chỉ Mặt.' };
          }
          if (ret.accuserId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Chỉ người vừa chết mới được chỉ định.' };
          }
          room.gameState = pickRetributionTarget(room.gameState, player.id, payload.targetPlayerId);
          this.broadcastRoom(room);
          return { submitted: true };
        });
      }
    );

    socket.on(
      'lunar:retributionGuarantee',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          const ret = room.gameState?.lunarState?.retributionState;
          if (!room.gameState || !ret || ret.stage !== 'GUARANTEE') {
            throw { code: 'INVALID_PHASE', message: 'Hiện không ở pha bảo lãnh.' };
          }
          room.gameState = submitRetributionGuarantee(room.gameState, player.id);
          if (room.gameState.phase !== 'DAY_VOTE') {
            this.routePostLastEchoPhase(room);
          } else {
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          const player = this.findPlayerByToken(room, payload.token);
          if (!player) {
            throw { code: 'INVALID_TOKEN', message: 'Người chơi không hợp lệ.' };
          }
          const nm = room.gameState?.lunarState?.nightmareState;
          if (!room.gameState || !nm || nm.activeVoterId !== player.id) {
            throw { code: 'NOT_YOUR_TURN', message: 'Chưa tới lượt chỉ điểm của bạn.' };
          }
          room.gameState = submitNightmarePoint(
            room.gameState,
            player.id,
            payload.targetPlayerId ?? null
          );
          if (room.gameState.phase === 'DAY_RUNOFF') {
            this.broadcastRoom(room);
          } else if (room.gameState.phase !== 'DAY_VOTE') {
            this.routePostLastEchoPhase(room);
          } else {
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền tạm dừng.' };
          }
          const phase = room.gameState?.phase;
          if (phase !== 'DAY_DISCUSS' && phase !== 'DAY_MAYOR_ELECTION') {
            throw { code: 'PAUSE_NOT_ALLOWED', message: 'Chỉ có thể tạm dừng ở pha thảo luận ban ngày.' };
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền tiếp tục.' };
          }
          const expectedGeneration = room.gameGeneration;
          const ok = this.timerManager.resumeTimer(
            room,
            () => this.handleTimerExpiry(room, expectedGeneration),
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền gia hạn thời gian.' };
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
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền mở hòm phiếu sớm.' };
          }
          if (!room.gameState || room.gameState.phase !== 'DAY_DISCUSS') {
            throw { code: 'INVALID_PHASE', message: 'Chỉ có thể mở khóa phiếu trong pha thảo luận ngày.' };
          }
          const ok = this.timerManager.unlockVoteEarly(room);
          if (ok) {
            const unlockNotice = 'Quản trò đã mở hòm phiếu sớm!';
            if (!room.publicHistoryLogs.includes(unlockNotice)) {
              room.publicHistoryLogs.push(unlockNotice);
            }
            this.broadcastRoom(room);
          }
          return { unlocked: ok };
        });
      }
    );

    socket.on(
      'host:emergencyEliminate',
      (payload: ClientEmergencyEliminatePayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền loại khẩn cấp.' };
          }
          const prevPhase = room.gameState?.phase;
          const prevLastEchoExecutorId =
            room.gameState?.lunarState?.lastEchoState?.activeExecutorId ?? null;
          this.roomService.emergencyEliminate(
            payload.roomCode,
            payload.token,
            payload.targetPlayerId
          );

          if (room.gameState) {
            const expectedGeneration = room.gameGeneration;
            if (room.gameState.phase === 'GAME_OVER') {
              this.timerManager.clearRoomTimer(room);
            } else if (
              room.gameState.phase === 'HUNTER_SHOT' &&
              prevPhase !== 'HUNTER_SHOT'
            ) {
              this.timerManager.startHunterShotTimer(room, () => {
                this.handleHunterTimeout(room, expectedGeneration);
              });
            } else if (
              room.gameState.phase === 'MAYOR_SUCCESSION' &&
              prevPhase !== 'MAYOR_SUCCESSION'
            ) {
              this.timerManager.startMayorSuccessionTimer(room, () => {
                this.handleMayorSuccessionTimeout(room, expectedGeneration);
              });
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
                this.timerManager.startLastEchoTimer(room, () => {
                  this.handleLastEchoTimeout(room, expectedGeneration);
                });
              }
            }
          }

          this.broadcastRoom(room);
          return { eliminated: true };
        });
      }
    );

    socket.on(
      'host:rematch',
      (payload: ClientHostControlPayload, cb?: (res: ServerResponse) => void) => {
        this.runInQueue(payload.roomCode, cb, async (room) => {
          if (room.host.hostToken !== payload.token) {
            throw { code: 'NOT_HOST', message: 'Chỉ Host mới có quyền tái đấu.' };
          }
          this.roomService.rematch(payload.roomCode, payload.token);
          this.broadcastRoom(room);
          return { rematched: true };
        });
      }
    );

    // 13. Ngắt kết nối socket
    socket.on('disconnect', () => {
      const info = this.roomService.handleSocketDisconnect(socket.id);
      if (info) {
        const room = this.roomService.getRoom(info.roomCode);
        if (room) {
          this.broadcastRoom(room);
        }
      }
    });
  }

  // -------------------------------------------------------------
  // Điều phối Pha & Timer Callbacks
  // -------------------------------------------------------------

  /**
   * Bắt đầu timer cho lượt đêm hiện tại (Fake delay 7–14s).
   */
  private startCurrentNightTurnTimer(room: RoomState): void {
    const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
    if (!currentTurn) return;

    const expectedGeneration = room.gameGeneration;
    const expectedTurnIndex = room.currentNightTurnIndex;
    this.timerManager.startNightTurnTimer(room, () => {
      this.advanceNightTurn(room, expectedGeneration, expectedTurnIndex);
    });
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

      const currentTurn = room.nightTurnPlan[room.currentNightTurnIndex];
      if (currentTurn?.turnKey === 'wolf_pack') {
        this.tallyWolfPackCandidate(room);
      }

      room.currentNightTurnIndex += 1;

      if (room.currentNightTurnIndex < room.nightTurnPlan.length) {
        room.nightActionAcks.clear();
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
      this.timerManager.clearRoomTimer(room);
      this.broadcastRoom(room);
      return;
    }

    const expectedGeneration = room.gameGeneration;

    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.startHunterShotTimer(room, () => {
        this.handleHunterTimeout(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.startMayorSuccessionTimer(room, () => {
        this.handleMayorSuccessionTimeout(room, expectedGeneration);
      });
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
      this.timerManager.startLunarSeanceTimer(room, () => {
        this.handleSeanceTimeout(room, expectedGeneration);
      });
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
   * Bắt đầu pha Thảo luận ban ngày (tùy chỉnh thảo luận & khóa vote).
   */
  private startDayDiscussion(room: RoomState): void {
    this.clearUnlockVoteNotice(room);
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
        this.broadcastRoom(room);
      },
      discussSec,
      lockSec
    );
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

    const { nextState } = tallyMayorElection(room.gameState);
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

    if (winOutcome) {
      room.gameState.phase = 'GAME_OVER';
      this.timerManager.clearRoomTimer(room);
      this.broadcastRoom(room);
      return;
    }

    const postVoteGen = room.gameGeneration;
    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.startHunterShotTimer(room, () => {
        this.handleHunterTimeout(room, postVoteGen);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'LAST_ECHO_MARK') {
      this.timerManager.startLastEchoTimer(room, () => {
        this.handleLastEchoTimeout(room, postVoteGen);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.startMayorSuccessionTimer(room, () => {
        this.handleMayorSuccessionTimeout(room, postVoteGen);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'NIGHT') {
      this.startNewNight(room);
      return;
    }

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

    if (winOutcome) {
      room.gameState.phase = 'GAME_OVER';
      this.timerManager.clearRoomTimer(room);
      this.broadcastRoom(room);
      return;
    }

    const postRunoffGen = room.gameGeneration;
    if (room.gameState.phase === 'LAST_ECHO_MARK') {
      this.timerManager.startLastEchoTimer(room, () => {
        this.handleLastEchoTimeout(room, postRunoffGen);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.startHunterShotTimer(room, () => {
        this.handleHunterTimeout(room, postRunoffGen);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.startMayorSuccessionTimer(room, () => {
        this.handleMayorSuccessionTimeout(room, postRunoffGen);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'NIGHT') {
      this.startNewNight(room);
      return;
    }

    this.broadcastRoom(room);
  }

  /**
   * Bắt đầu một Đêm mới:
   */
  private startNewNight(room: RoomState): void {
    if (!room.gameState) return;
    this.clearUnlockVoteNotice(room);
    room.gameState.dayState = undefined;

    room.nightTurnPlan = generateNightTurnPlan(room.gameState);
    room.currentNightTurnIndex = 0;
    room.nightActionsAccumulator = {};
    room.nightActionAcks.clear();
    room.currentNightSeed = crypto.randomInt(1, 1_000_000);
    room.seerInvestigationResult = undefined;
    room.sorcererInvestigationResult = undefined;
    room.auraInvestigationResult = undefined;
    room.foxInvestigationResult = undefined;
    room.piInvestigationResult = undefined;

    this.startCurrentNightTurnTimer(room);
    this.broadcastRoom(room);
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
    const expectedGeneration = room.gameGeneration;

    if (room.gameState.phase === 'LAST_ECHO_MARK') {
      this.timerManager.startLastEchoTimer(room, () => {
        this.handleLastEchoTimeout(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'HUNTER_SHOT') {
      this.timerManager.startHunterShotTimer(room, () => {
        this.handleHunterTimeout(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.startMayorSuccessionTimer(room, () => {
        this.handleMayorSuccessionTimeout(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState.phase === 'NIGHT') {
      this.startNewNight(room);
      return;
    }

    this.broadcastRoom(room);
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
      this.timerManager.startHunterShotTimer(room, () => {
        this.handleHunterTimeout(room, expectedGeneration);
      });
      this.broadcastRoom(room);
      return;
    }

    if (room.gameState?.phase === 'MAYOR_SUCCESSION') {
      this.timerManager.startMayorSuccessionTimer(room, () => {
        this.handleMayorSuccessionTimeout(room, expectedGeneration);
      });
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
        this.startNewNight(room);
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
        this.timerManager.startLunarSeanceTimer(room, () => {
          this.handleSeanceTimeout(room, expectedGeneration);
        });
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
        this.startNewNight(room);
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
        this.timerManager.startLunarSeanceTimer(room, () => {
          this.handleSeanceTimeout(room, expectedGeneration);
        });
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

  private handleTimerExpiry(room: RoomState, expectedGeneration?: number): void {
    if (!room.gameState) return;
    if (expectedGeneration !== undefined && room.gameGeneration !== expectedGeneration) return;
    const phase = room.gameState.phase;

    if (phase === 'NIGHT') {
      this.advanceNightTurn(room, expectedGeneration);
    } else if (phase === 'DAY_DISCUSS') {
      this.finalizeDayVote(room, expectedGeneration);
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
    const acc = room.nightActionsAccumulator;
    const gameState = room.gameState;
    if (!gameState) return;

    switch (turnKey) {
      case 'cupid':
        if (action.target1 && action.target2) {
          acc.cupid = { target1: action.target1, target2: action.target2 };
        }
        break;

      case 'bodyguard': {
        if (action.targetId) {
          const target = gameState.players.find((p) => p.id === action.targetId);
          if (!target || !target.isAlive) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu Bảo Vệ không hợp lệ.' };
          }
          if (
            !gameState.lunarState?.silverShieldActiveTonight &&
            target.id === gameState.lastProtectedPlayerId
          ) {
            throw {
              code: 'INVALID_TARGET',
              message: 'Không thể bảo vệ cùng một người hai đêm liên tiếp.',
            };
          }
          acc.bodyguard = { targetId: action.targetId };
        }
        break;
      }

      case 'wolf_pack': {
        if (action.isSkip && !room.settings.allowWolfSkip) {
          throw { code: 'INVALID_TARGET', message: 'Không được phép bỏ qua lượt cắn.' };
        }
        const isDoubleKill = Boolean(
          gameState.wolfCubDoubleKillNextNight || gameState.lunarState?.wolfDoubleKillTonight
        );
        const maxTargets = isDoubleKill ? 2 : 1;
        const targetsToValidate = action.isSkip
          ? []
          : isDoubleKill && action.targetIds
            ? Array.from(new Set(action.targetIds)).slice(0, maxTargets)
            : (() => {
                const singleTarget = action.targetId ?? action.targetIds?.[0] ?? null;
                return singleTarget ? [singleTarget] : [];
              })();

        for (const targetId of targetsToValidate) {
          const target = gameState.players.find((p) => p.id === targetId);
          if (!target || !target.isAlive) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu bầy Sói không hợp lệ.' };
          }
          if (
            !room.settings.allowWolfFriendlyFire &&
            (target.faction === 'WEREWOLF' || target.roleId === 'white_wolf')
          ) {
            throw { code: 'INVALID_TARGET', message: 'Không thể cắn đồng đội Ma Sói.' };
          }
        }

        if (!acc.wolfPack) {
          acc.wolfPack = { individualVotes: {} };
        }
        if (isDoubleKill && action.targetIds) {
          if (!acc.wolfPack.multiVotes) {
            acc.wolfPack.multiVotes = {};
          }
          acc.wolfPack.multiVotes[playerId] = action.isSkip ? [] : targetsToValidate;
        } else {
          if (!acc.wolfPack.individualVotes) {
            acc.wolfPack.individualVotes = {};
          }
          const singleTarget = action.targetId ?? action.targetIds?.[0] ?? null;
          acc.wolfPack.individualVotes[playerId] = action.isSkip ? null : singleTarget;
        }
        break;
      }

      case 'white_wolf': {
        if (action.targetId) {
          const target = gameState.players.find((p) => p.id === action.targetId);
          if (
            !target ||
            !target.isAlive ||
            target.id === playerId ||
            (target.faction !== 'WEREWOLF' && target.roleId !== 'werewolf')
          ) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu Sói Trắng không hợp lệ.' };
          }
        }
        acc.whiteWolf = { targetId: action.targetId ?? null };
        break;
      }

      case 'seer':
        if (action.targetId) {
          const target = gameState.players.find((p) => p.id === action.targetId);
          if (!target || !target.isAlive || target.id === playerId) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu Tiên Tri không hợp lệ.' };
          }
          acc.seer = { targetId: action.targetId };
          if (gameState.lunarState?.mistyMoonActiveTonight) {
            const cluster = this.inspectClusterForMistyMoon(gameState, action.targetId);
            room.seerInvestigationResult = {
              targetId: action.targetId,
              result: cluster.hasWerewolf ? 'WEREWOLF' : 'VILLAGER',
              hasWerewolf: cluster.hasWerewolf,
              inspectedPlayerIds: cluster.inspectedPlayerIds,
              mistyMoon: true,
            };
          } else {
            const effectiveRoleId =
              target.roleId === 'drunk' && gameState.roundNumber >= 3 && target.drunkRealRoleId
                ? target.drunkRealRoleId
                : target.roleId;
            const def = ROLES_BY_ID[effectiveRoleId];
            let result: string = def?.seerResult ?? 'VILLAGER';
            if (room.settings.seerRevealMode === 'EXACT_ROLE') {
              result = effectiveRoleId;
            } else {
              if (effectiveRoleId === 'lycan') result = 'WEREWOLF';
              if (effectiveRoleId === 'minion') result = 'VILLAGER';
            }
            room.seerInvestigationResult = {
              targetId: action.targetId,
              result,
            };
          }
        }
        break;

      case 'sorcerer':
        if (action.targetId) {
          const target = gameState.players.find((p) => p.id === action.targetId);
          if (!target || !target.isAlive || target.id === playerId) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu Pháp Sư không hợp lệ.' };
          }
          acc.sorcerer = { targetId: action.targetId };
          if (gameState.lunarState?.mistyMoonActiveTonight) {
            const cluster = this.inspectClusterForMistyMoon(gameState, action.targetId);
            room.sorcererInvestigationResult = {
              targetId: action.targetId,
              isSeer: false,
              hasWerewolf: cluster.hasWerewolf,
              inspectedPlayerIds: cluster.inspectedPlayerIds,
              mistyMoon: true,
            };
          } else {
            const effectiveRoleId =
              target.roleId === 'drunk' && gameState.roundNumber >= 3 && target.drunkRealRoleId
                ? target.drunkRealRoleId
                : target.roleId;
            room.sorcererInvestigationResult = {
              targetId: action.targetId,
              isSeer: effectiveRoleId === 'seer',
            };
          }
        }
        break;

      case 'witch': {
        if (action.heal && gameState.witchHealUsed) {
          throw { code: 'INVALID_TARGET', message: 'Bình cứu đã hết.' };
        }
        if (action.poisonTargetId && gameState.witchPoisonUsed) {
          throw { code: 'INVALID_TARGET', message: 'Bình độc đã hết.' };
        }
        if (action.heal && action.poisonTargetId && !room.settings.allowWitchBothPotionsSameNight) {
          throw {
            code: 'INVALID_TARGET',
            message: 'Không được dùng cả hai bình trong cùng một đêm.',
          };
        }
        acc.witch = {
          heal: action.heal,
          healTargetId: action.healTargetId ?? null,
          poisonTargetId: action.poisonTargetId ?? null,
        };
        break;
      }

      case 'wild_child':
      case 'night_wild_child':
        if (action.targetId) {
          acc.wildChild = { targetId: action.targetId };
        }
        break;

      case 'dire_wolf':
      case 'night_dire_wolf':
        if (action.targetId) {
          acc.direWolf = { targetId: action.targetId };
        }
        break;

      case 'hoodlum':
      case 'night_hoodlum':
        if (action.target1 && action.target2) {
          acc.hoodlum = { target1: action.target1, target2: action.target2 };
        }
        break;

      case 'mason':
      case 'night_mason':
        // Xác nhận lượt (acknowledgement)
        break;

      case 'wolf_accursed':
      case 'night_wolf_accursed':
        if (action.curseTargetId) {
          const victimId = getRawWolfPackVictim(room);
          const target = gameState.players.find((p) => p.id === action.curseTargetId);
          if (
            !target ||
            !target.isAlive ||
            target.id === playerId ||
            (victimId !== null && target.id !== victimId)
          ) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu Sói Nguyền không hợp lệ.' };
          }
        }
        acc.accursedWolf = { curseTargetId: action.curseTargetId ?? null };
        break;

      case 'big_bad_wolf':
      case 'night_big_bad_wolf':
        if (action.targetId) {
          const packVictims = new Set(getWolfPackVictimCandidates(room));
          const target = gameState.players.find((p) => p.id === action.targetId);
          if (
            !target ||
            !target.isAlive ||
            target.id === playerId ||
            packVictims.has(target.id) ||
            (!room.settings.allowWolfFriendlyFire &&
              (target.faction === 'WEREWOLF' || target.roleId === 'white_wolf'))
          ) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu Sói Đói không hợp lệ.' };
          }
        }
        acc.bigBadWolf = { targetId: action.targetId ?? null };
        break;

      case 'aura_seer':
      case 'night_aura_seer':
        if (action.targetId) {
          const target = gameState.players.find((p) => p.id === action.targetId);
          if (!target || !target.isAlive || target.id === playerId) {
            throw { code: 'INVALID_TARGET', message: 'Mục tiêu Tiên Tri Hào Quang không hợp lệ.' };
          }
          acc.auraSeer = { targetId: action.targetId };
          room.auraInvestigationResult = {
            targetId: action.targetId,
            result: getAuraSeerResult(target, gameState.roundNumber),
          };
        }
        break;

      case 'pi':
      case 'night_pi':
        if (action.targetId) {
          acc.pi = { targetId: action.targetId };
          const neighbors = getAliveNeighbors(gameState.players, action.targetId);
          const group = neighbors ? neighbors.group : [];
          const inspectedPlayerIds = group.map((p) => p.id);
          const hasWerewolf = group.some((p) =>
            isWerewolfForInvestigation(p, gameState.roundNumber)
          );
          room.piInvestigationResult = {
            targetId: action.targetId,
            hasWerewolf,
            inspectedPlayerIds,
          };
        }
        break;

      case 'fox':
      case 'night_fox':
        acc.fox = { targetId: action.targetId ?? '', isSkip: action.isSkip };
        if (action.targetId && !action.isSkip) {
          const cluster = this.inspectClusterForMistyMoon(gameState, action.targetId);
          const mistyMoon = Boolean(gameState.lunarState?.mistyMoonActiveTonight);
          room.foxInvestigationResult = {
            targetId: action.targetId,
            hasWerewolf: cluster.hasWerewolf,
            inspectedPlayerIds: cluster.inspectedPlayerIds,
            ...(cluster.hasWerewolf || mistyMoon ? { keptPower: true } : {}),
          };
        }
        break;

      case 'spellcaster':
      case 'night_spellcaster':
        if (action.targetId) {
          acc.spellcaster = { targetId: action.targetId };
        }
        break;

      case 'troublemaker':
      case 'night_troublemaker':
        acc.troublemaker = { activate: Boolean(action.activate) };
        break;

      case 'doppelganger':
      case 'night_doppelganger':
        if (action.targetId) {
          acc.doppelganger = { targetId: action.targetId };
        }
        break;

      case 'pied_piper':
      case 'night_pied_piper':
        if (action.targetIds) {
          acc.piedPiper = { targetIds: action.targetIds };
        }
        break;

      case 'cult_leader':
      case 'night_cult_leader':
        if (action.targetId) {
          acc.cultLeader = { targetId: action.targetId };
        }
        break;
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
      const hostView = createHostBoardView(room);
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

  private clearUnlockVoteNotice(room: RoomState): void {
    room.publicHistoryLogs = room.publicHistoryLogs.filter(
      (msg) => msg !== 'Quản trò đã mở hòm phiếu sớm!'
    );
  }

  private inspectClusterForMistyMoon(
    gameState: NonNullable<RoomState['gameState']>,
    targetId: PlayerId
  ): { hasWerewolf: boolean; inspectedPlayerIds: PlayerId[] } {
    const neighbors = getAliveNeighbors(gameState.players, targetId);
    const target = gameState.players.find((p) => p.id === targetId && p.isAlive);
    const group = neighbors ? neighbors.group : (target ? [target] : []);
    const inspectedPlayerIds = group.map((p) => p.id);
    const hasWerewolf = group.some((p) =>
      isWerewolfForInvestigation(p, gameState.roundNumber)
    );
    return { hasWerewolf, inspectedPlayerIds };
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
