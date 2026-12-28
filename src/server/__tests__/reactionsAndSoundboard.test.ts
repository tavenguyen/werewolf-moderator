import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { RoomService } from '../roomService';
import { TimerManager } from '../timerManager';
import { SocketGateway } from '../socketGateway';
import { createPublicRoomView } from '../projections';
import { createMockIoServer, type MockClientSocket, type MockSocketIOServer } from './mockSocket';
import type { GameState, PlayerId } from '../../engine/types';
import type { RoomReactionEventPayload, ServerResponse } from '../types';

type ExtendedGameState = GameState & {
  mutedPlayerIds?: PlayerId[];
  voodooSilencedPlayerId?: PlayerId | null;
};

function emitAck<T = unknown>(
  socket: MockClientSocket,
  event: string,
  payload: unknown
): Promise<ServerResponse<T>> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: ServerResponse<T>) => resolve(res));
  });
}

describe('Discord-style Emoji Reactions & Meme Soundboard - Server Guards & Cooldowns', () => {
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
    gateway = new SocketGateway(mockIo as never, roomService, timerManager);
    gateway.registerEvents();
  });

  afterEach(() => {
    for (const c of clientSockets) {
      c.disconnect();
    }
    clientSockets.length = 0;
    gateway.destroy();
    roomService.destroy();
    mockIo.close();
  });

  const createClient = (): MockClientSocket => {
    const c = mockIo.createClientSocket();
    clientSockets.push(c);
    return c;
  };

  const setupLobbyRoom = async (playerCount = 6) => {
    const hostClient = createClient();
    const createRes = await emitAck<{ roomCode: string; hostToken: string }>(
      hostClient,
      'room:create',
      { isPlayer: false }
    );
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) throw new Error('Failed to create room');
    const { roomCode, hostToken } = createRes.data;

    const players: Array<{ client: MockClientSocket; token: string; id: string; name: string }> =
      [];
    for (let i = 1; i <= playerCount; i++) {
      const client = createClient();
      const name = `Player ${i}`;
      const joinRes = await emitAck<{ playerToken: string; playerId: string }>(
        client,
        'room:join',
        { roomCode, username: name }
      );
      expect(joinRes.ok).toBe(true);
      if (!joinRes.ok) throw new Error(`Failed to join ${name}`);
      players.push({
        client,
        token: joinRes.data.playerToken,
        id: joinRes.data.playerId,
        name,
      });
    }

    const room = roomService.getRoom(roomCode)!;
    return { hostClient, roomCode, hostToken, players, room };
  };

  const startActiveGame = async (playerCount = 6) => {
    const setup = await setupLobbyRoom(playerCount);
    const { hostClient, roomCode, hostToken, players } = setup;

    const baseRoles = [
      'werewolf',
      'werewolf',
      'seer',
      'villager',
      'villager',
      'villager',
      ...Array(Math.max(0, playerCount - 6)).fill('villager'),
    ];

    const startRes = await emitAck(hostClient, 'lobby:start', {
      roomCode,
      token: hostToken,
      customRoleIds: baseRoles,
    });
    expect(startRes.ok).toBe(true);

    return setup;
  };

  it('cho phép thả emoji trong LOBBY (cả người chơi và Host bảng trung tâm) và không ghi vào historyLogs', async () => {
    const { hostClient, roomCode, hostToken, players, room } = await setupLobbyRoom(2);
    const received: RoomReactionEventPayload[] = [];
    players[0].client.on('room:reactionEvent', (evt: RoomReactionEventPayload) => {
      received.push(evt);
    });

    const playerRes = await emitAck<{ cooldownUntil: number }>(
      players[0].client,
      'room:reaction',
      {
        roomCode,
        token: players[0].token,
        kind: 'EMOJI',
        emoji: '🐺',
      }
    );
    expect(playerRes.ok).toBe(true);
    if (playerRes.ok) {
      expect(playerRes.data.cooldownUntil).toBeGreaterThan(Date.now() - 100);
    }

    const hostRes = await emitAck<{ cooldownUntil: number }>(hostClient, 'room:reaction', {
      roomCode,
      hostToken,
      kind: 'EMOJI',
      emoji: '🔥',
    });
    expect(hostRes.ok).toBe(true);

    // Chờ setImmediate phát event từ mock socket
    await new Promise((r) => setImmediate(r));
    expect(received.length).toBe(2);
    expect(received[0].senderId).toBe(players[0].id);
    expect(received[0].senderName).toBe(players[0].name);
    expect(received[0].seatIndex).toBe(0);
    expect(received[0].kind).toBe('EMOJI');
    expect(received[0].emoji).toBe('🐺');

    expect(received[1].senderId).toBe('host');
    expect(received[1].senderName).toBe('Quản trò');
    expect(received[1].seatIndex).toBeNull();
    expect(received[1].emoji).toBe('🔥');

    // Ephemeral: tuyệt đối không lưu vào publicHistoryLogs
    expect(room.publicHistoryLogs).toEqual([]);
  });

  it('chặn thả phản ứng trong FIRST_NIGHT_SETUP và NIGHT', async () => {
    const { roomCode, players, room } = await startActiveGame(6);
    expect(room.gameState?.phase).toBe('FIRST_NIGHT_SETUP');

    const setupRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'EMOJI',
      emoji: '😂',
    });
    expect(setupRes.ok).toBe(false);
    if (!setupRes.ok) {
      expect(setupRes.error.code).toBe('INVALID_PHASE');
      expect(setupRes.error.message).toContain('ban đêm');
    }

    // Chuyển sang NIGHT
    room.gameState!.phase = 'NIGHT';
    const nightRes = await emitAck(players[1].client, 'room:reaction', {
      roomCode,
      token: players[1].token,
      kind: 'EMOJI',
      emoji: '💀',
    });
    expect(nightRes.ok).toBe(false);
    if (!nightRes.ok) {
      expect(nightRes.error.code).toBe('INVALID_PHASE');
      expect(nightRes.error.message).toContain('ban đêm');
    }
  });

  it('chặn người đã chết trong ván đang diễn ra (DAY_DISCUSS), nhưng cho phép lại khi GAME_OVER', async () => {
    const { roomCode, players, room } = await startActiveGame(6);
    const gs = room.gameState!;
    gs.phase = 'DAY_DISCUSS';
    const deadPlayer = gs.players.find((p) => p.id === players[0].id)!;
    deadPlayer.isAlive = false;

    const deadDayRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'EMOJI',
      emoji: '👻',
    });
    expect(deadDayRes.ok).toBe(false);
    if (!deadDayRes.ok) {
      expect(deadDayRes.error.code).toBe('PLAYER_DEAD');
      expect(deadDayRes.error.message).toContain('Người đã chết');
    }

    // Khi ván kết thúc (GAME_OVER), người đã chết vẫn có thể thả emoji ăn mừng
    gs.phase = 'GAME_OVER';
    const eventLogBefore = gs.eventLog.length;
    const historyBefore = gs.historyLogs.length;

    const gameOverRes = await emitAck<{ cooldownUntil: number }>(
      players[0].client,
      'room:reaction',
      {
        roomCode,
        token: players[0].token,
        kind: 'EMOJI',
        emoji: '🎉',
      }
    );
    expect(gameOverRes.ok).toBe(true);
    expect(gs.eventLog.length).toBe(eventLogBefore);
    expect(gs.historyLogs.length).toBe(historyBefore);
  });

  it('chặn người chơi bị Spellcaster (mutedPlayerId / mutedPlayerIds) hoặc Voodoo Wolf (voodooSilencedPlayerId) cấm nói', async () => {
    const { roomCode, players, room } = await startActiveGame(6);
    const gs = room.gameState! as ExtendedGameState;
    gs.phase = 'DAY_DISCUSS';

    // 1. Spellcaster mutedPlayerId
    gs.mutedPlayerId = players[0].id;
    const spellcasterRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'EMOJI',
      emoji: '🤐',
    });
    expect(spellcasterRes.ok).toBe(false);
    if (!spellcasterRes.ok) {
      expect(spellcasterRes.error.code).toBe('NOT_AUTHORIZED');
      expect(spellcasterRes.error.message).toContain('cấm nói');
    }

    // 2. Spellcaster mutedPlayerIds array
    gs.mutedPlayerIds = [players[1].id];
    const mutedListRes = await emitAck(players[1].client, 'room:reaction', {
      roomCode,
      token: players[1].token,
      kind: 'EMOJI',
      emoji: '🤐',
    });
    expect(mutedListRes.ok).toBe(false);
    if (!mutedListRes.ok) {
      expect(mutedListRes.error.code).toBe('NOT_AUTHORIZED');
      expect(mutedListRes.error.message).toContain('cấm nói');
    }

    // 3. Voodoo Wolf voodooSilencedPlayerId
    gs.voodooSilencedPlayerId = players[2].id;
    const voodooRes = await emitAck(players[2].client, 'room:reaction', {
      roomCode,
      token: players[2].token,
      kind: 'EMOJI',
      emoji: '🤡',
    });
    expect(voodooRes.ok).toBe(false);
    if (!voodooRes.ok) {
      expect(voodooRes.error.code).toBe('NOT_AUTHORIZED');
      expect(voodooRes.error.message).toContain('cấm nói');
    }

    // 4. Người chơi không bị câm vẫn thả được bình thường
    const aliveNormalRes = await emitAck(players[3].client, 'room:reaction', {
      roomCode,
      token: players[3].token,
      kind: 'EMOJI',
      emoji: '🤨',
    });
    expect(aliveNormalRes.ok).toBe(true);
  });

  it('từ chối văn bản thường, XSS, multi-emoji và memeId không tồn tại', async () => {
    const { roomCode, players } = await setupLobbyRoom(2);
    const invalidInputs = [
      'hello world',
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '😂😂',
      '🐺🔥',
      '   ',
      '123',
    ];

    for (const badEmoji of invalidInputs) {
      const res = await emitAck(players[0].client, 'room:reaction', {
        roomCode,
        token: players[0].token,
        kind: 'EMOJI',
        emoji: badEmoji,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('INVALID_PAYLOAD');
      }
    }

    const badMemeRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'MEME',
      memeId: 'non_existent_meme_id',
    });
    expect(badMemeRes.ok).toBe(false);
    if (!badMemeRes.ok) {
      expect(badMemeRes.error.code).toBe('INVALID_PAYLOAD');
    }
  });

  it('áp dụng hồi chiêu cá nhân 3 giây cho EMOJI và cho phép người chơi khác gửi song song', async () => {
    const { roomCode, players } = await setupLobbyRoom(2);
    let fakeNow = 1_700_000_000_000;
    const nowSpy = spyOn(Date, 'now').mockImplementation(() => fakeNow);

    try {
      const firstRes = await emitAck<{ cooldownUntil: number }>(
        players[0].client,
        'room:reaction',
        {
          roomCode,
          token: players[0].token,
          kind: 'EMOJI',
          emoji: '👏',
        }
      );
      expect(firstRes.ok).toBe(true);
      if (firstRes.ok) {
        expect(firstRes.data.cooldownUntil).toBe(fakeNow + 3_000);
      }

      // 1 giây sau -> vẫn bị chặn RATE_LIMITED
      fakeNow += 1_000;
      const blockedRes = await emitAck(players[0].client, 'room:reaction', {
        roomCode,
        token: players[0].token,
        kind: 'EMOJI',
        emoji: '😂',
      });
      expect(blockedRes.ok).toBe(false);
      if (!blockedRes.ok) {
        expect(blockedRes.error.code).toBe('RATE_LIMITED');
        expect(blockedRes.error.message).toContain('2 giây');
      }

      // Người chơi khác không bị ảnh hưởng bởi hồi chiêu cá nhân của người chơi 1
      const otherPlayerRes = await emitAck(players[1].client, 'room:reaction', {
        roomCode,
        token: players[1].token,
        kind: 'EMOJI',
        emoji: '🔥',
      });
      expect(otherPlayerRes.ok).toBe(true);

      // Sau đủ 3 giây -> người chơi 1 được thả lại
      fakeNow += 2_000;
      const retryRes = await emitAck(players[0].client, 'room:reaction', {
        roomCode,
        token: players[0].token,
        kind: 'EMOJI',
        emoji: '😂',
      });
      expect(retryRes.ok).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('Host bật/tắt phản ứng qua host:setReactionsEnabled và chặn người không phải Host', async () => {
    const { hostClient, roomCode, hostToken, players, room } = await setupLobbyRoom(2);

    // Non-host bị chặn
    const nonHostRes = await emitAck(players[0].client, 'host:setReactionsEnabled', {
      roomCode,
      token: players[0].token,
      enabled: false,
    });
    expect(nonHostRes.ok).toBe(false);
    if (!nonHostRes.ok) {
      expect(nonHostRes.error.code).toBe('NOT_HOST');
    }

    // Host tắt phản ứng
    const disableRes = await emitAck<{ reactionsDisabled: boolean }>(
      hostClient,
      'host:setReactionsEnabled',
      {
        roomCode,
        token: hostToken,
        enabled: false,
      }
    );
    expect(disableRes.ok).toBe(true);
    if (disableRes.ok) {
      expect(disableRes.data.reactionsDisabled).toBe(true);
    }
    expect(createPublicRoomView(room).reactionsDisabled).toBe(true);

    // Người chơi thả emoji bị từ chối
    const blockedRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'EMOJI',
      emoji: '🐺',
    });
    expect(blockedRes.ok).toBe(false);
    if (!blockedRes.ok) {
      expect(blockedRes.error.code).toBe('NOT_AUTHORIZED');
      expect(blockedRes.error.message).toBe('Quản trò đã tạm tắt phản ứng vui trong phòng.');
    }

    // Host bật lại
    const enableRes = await emitAck<{ reactionsDisabled: boolean }>(
      hostClient,
      'host:setReactionsEnabled',
      {
        roomCode,
        token: hostToken,
        enabled: true,
      }
    );
    expect(enableRes.ok).toBe(true);
    if (enableRes.ok) {
      expect(enableRes.data.reactionsDisabled).toBe(false);
    }
    expect(createPublicRoomView(room).reactionsDisabled).toBe(false);

    // Thả emoji thành công trở lại
    const allowedRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'EMOJI',
      emoji: '🐺',
    });
    expect(allowedRes.ok).toBe(true);
  });

  it('chặn thả phản ứng khi ván đấu đang tạm dừng (paused)', async () => {
    const { roomCode, players, room } = await startActiveGame(6);
    room.gameState!.phase = 'DAY_DISCUSS';
    room.timers.isPaused = true;

    const pausedRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'EMOJI',
      emoji: '⏳',
    });
    expect(pausedRes.ok).toBe(false);
    if (!pausedRes.ok) {
      expect(pausedRes.error.code).toBe('GAME_PAUSED');
    }
  });

  it('phát Sound Meme hợp lệ (tao_la_bo) và áp dụng cooldown toàn phòng 4s + cá nhân 8s', async () => {
    const { roomCode, players } = await setupLobbyRoom(2);
    const received: RoomReactionEventPayload[] = [];
    players[0].client.on('room:reactionEvent', (evt: RoomReactionEventPayload) => {
      received.push(evt);
    });

    let fakeNow = 1_700_000_000_000;
    const nowSpy = spyOn(Date, 'now').mockImplementation(() => fakeNow);

    try {
      const firstRes = await emitAck<{ cooldownUntil: number }>(
        players[0].client,
        'room:reaction',
        {
          roomCode,
          token: players[0].token,
          kind: 'MEME',
          memeId: 'tao_la_bo',
        }
      );
      expect(firstRes.ok).toBe(true);
      if (firstRes.ok) {
        expect(firstRes.data.cooldownUntil).toBe(fakeNow + 8_000);
      }

      await new Promise((r) => setImmediate(r));
      expect(received).toHaveLength(1);
      expect(received[0].kind).toBe('MEME');
      expect(received[0].memeId).toBe('tao_la_bo');
      expect(received[0].label).toBe('Tao là bố của chúng mày');
      expect(received[0].emoji).toBe('😎');
      expect(received[0].audioKey).toBe('hunter_death_taunt');

      // 2 giây sau -> người chơi khác bị chặn bởi cooldown toàn phòng 4s
      fakeNow += 2_000;
      const roomBlocked = await emitAck(players[1].client, 'room:reaction', {
        roomCode,
        token: players[1].token,
        kind: 'MEME',
        memeId: 'tao_la_bo',
      });
      expect(roomBlocked.ok).toBe(false);
      if (!roomBlocked.ok) {
        expect(roomBlocked.error.code).toBe('RATE_LIMITED');
      }

      // Đủ 4 giây -> người chơi khác gửi được, nhưng người chơi 1 vẫn dính cooldown cá nhân 8s
      fakeNow += 2_000;
      const personalBlocked = await emitAck(players[0].client, 'room:reaction', {
        roomCode,
        token: players[0].token,
        kind: 'MEME',
        memeId: 'tao_la_bo',
      });
      expect(personalBlocked.ok).toBe(false);
      if (!personalBlocked.ok) {
        expect(personalBlocked.error.code).toBe('RATE_LIMITED');
      }

      const secondPlayerOk = await emitAck(players[1].client, 'room:reaction', {
        roomCode,
        token: players[1].token,
        kind: 'MEME',
        memeId: 'tao_la_bo',
      });
      expect(secondPlayerOk.ok).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('chuyển tiếp effect hợp lệ và bỏ qua effect không hợp lệ/XSS mà không từ chối reaction', async () => {
    const { roomCode, players } = await setupLobbyRoom(3);
    const received: RoomReactionEventPayload[] = [];
    players[0].client.on('room:reactionEvent', (evt: RoomReactionEventPayload) => {
      received.push(evt);
    });

    // Valid effect: fountain-burst
    const validBurst = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'EMOJI',
      emoji: '🎆',
      effect: 'fountain-burst',
    });
    expect(validBurst.ok).toBe(true);

    // Valid effect: rain-drop
    const validRain = await emitAck(players[1].client, 'room:reaction', {
      roomCode,
      token: players[1].token,
      kind: 'EMOJI',
      emoji: '😂',
      effect: 'rain-drop',
    });
    expect(validRain.ok).toBe(true);

    // Invalid / XSS effect: omitted without rejecting the reaction
    const invalidEffect = await emitAck(players[2].client, 'room:reaction', {
      roomCode,
      token: players[2].token,
      kind: 'EMOJI',
      emoji: '🔥',
      effect: '<script>alert(1)</script>',
    });
    expect(invalidEffect.ok).toBe(true);

    await new Promise((r) => setImmediate(r));
    expect(received).toHaveLength(3);
    expect(received[0].effect).toBe('fountain-burst');
    expect(received[1].effect).toBe('rain-drop');
    expect(received[2].effect).toBeUndefined();
    expect('effect' in received[2]).toBe(false);
  });

  it('từ chối CUSTOM_EMOJI có ID không hợp lệ và bỏ qua imageUrl do client gửi lên', async () => {
    const { roomCode, players } = await setupLobbyRoom(2);
    const received: RoomReactionEventPayload[] = [];
    players[0].client.on('room:reactionEvent', (evt: RoomReactionEventPayload) => {
      received.push(evt);
    });

    const missingIdRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'CUSTOM_EMOJI',
      customEmojiId: '   ',
      imageUrl: 'https://evil.example/xss.png',
    });
    expect(missingIdRes.ok).toBe(false);
    if (!missingIdRes.ok) {
      expect(missingIdRes.error.code).toBe('INVALID_PAYLOAD');
    }

    const unknownIdRes = await emitAck(players[0].client, 'room:reaction', {
      roomCode,
      token: players[0].token,
      kind: 'CUSTOM_EMOJI',
      customEmojiId: 'non_existent_sticker_999',
      imageUrl: 'https://evil.example/arbitrary.png',
    });
    expect(unknownIdRes.ok).toBe(false);
    if (!unknownIdRes.ok) {
      expect(unknownIdRes.error.code).toBe('INVALID_PAYLOAD');
      expect(unknownIdRes.error.message).toBe('Sticker không hợp lệ hoặc không có trong danh sách.');
    }

    await new Promise((r) => setImmediate(r));
    expect(received).toHaveLength(0);
  });
});
