import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CreateRoomOptions,
  DeviceMode,
  FloatingReactionBurst,
  GameSessionAdapter,
  GameSessionState,
  NightActionInput,
  ResumeSessionResult,
} from './types';
import { SocketAdapter } from './socketAdapter';
import { LocalEngineAdapter } from './localEngineAdapter';
import type { GamePhase, PlayerId, RoomSettings, SeanceQuestionId, WinOutcome } from '../engine/types';
import type {
  PublicRoomSummary,
  RoomReactionEventPayload,
  RoomReactionKind,
  VoteRevealCard,
} from '../server/types';
import { requestWakeLock, releaseWakeLock } from '../utils/wakeLock';
import { audioController, NARRATION_PROMPTS } from '../audio/audioController';
import {
  isValidReactionEffect,
  resolveReactionEffect,
  type ReactionEffectStyle,
} from '../audio/memeSoundboard';

const FLOATING_REACTION_TTL_MS = 3800;
const MAX_FLOATING_BURSTS = 8;

function hashStringToSeed(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const VOTE_REVEAL_AUDIO_KEYS: Record<VoteRevealCard['roleId'], string> = {
  prince: 'day_prince_reveal',
  village_idiot: 'day_village_idiot_reveal',
  hunter: 'hunter_vote_reveal',
  tanner: 'tanner_win_reveal',
  angel: 'angel_win',
};

function getGameOverAudioKey(winner: WinOutcome['winner'] | undefined): string | null {
  switch (winner) {
    case 'ANGEL':
      return 'angel_win';
    case 'VILLAGER':
      return 'game_over_village';
    case 'WEREWOLF':
      return 'game_over_werewolf';
    case 'TANNER':
      return 'tanner_win_reveal';
    case 'COUPLE':
    case 'WHITE_WOLF':
    case 'PIED_PIPER':
    case 'CULT_LEADER':
    case 'HOODLUM':
    case 'LONE_WOLF':
    case 'ARSONIST':
      return 'game_over_third_party';
    default:
      return null;
  }
}

export interface PendingResumePrompt {
  roomCode: string;
  deviceMode: DeviceMode;
  phase: GamePhase;
}

export interface GameSessionContextValue {
  state: GameSessionState;
  adapter: GameSessionAdapter;
  deviceMode: DeviceMode;
  setDeviceMode: (mode: DeviceMode) => void;
  isAutoResumed: boolean;
  pendingResumePrompt: PendingResumePrompt | null;
  wakeLockBlocked: boolean;
  presence: { onlineCount: number | null; isConnected: boolean; isConnecting: boolean };
  seatReactions: Record<PlayerId, RoomReactionEventPayload>;
  latestReactionToast: RoomReactionEventPayload | null;
  floatingReactions: FloatingReactionBurst[];
  actions: {
    connectPresence: () => void;
    createRoom: (options: CreateRoomOptions) => Promise<{ roomCode: string }>;
    joinRoom: (
      roomCode: string,
      username: string,
      options?: { password?: string; inviteToken?: string }
    ) => Promise<{ playerId: PlayerId; seatIndex: number }>;
    fetchRoomList: () => Promise<PublicRoomSummary[]>;
    resumeSession: () => Promise<boolean>;
    resumeSessionWithResult: () => Promise<ResumeSessionResult>;
    acceptPendingResume: () => Promise<ResumeSessionResult>;
    dismissPendingResume: () => Promise<void>;
    issueReclaimTicket: (targetPlayerId: PlayerId) => Promise<{ ticket: string; expiresAt: number }>;
    reclaimSeat: (
      roomCode: string,
      ticket: string
    ) => Promise<{ playerId: PlayerId; seatIndex: number; name: string }>;
    requestSeatReclaim: (
      roomCode: string,
      username: string
    ) => Promise<{ requestId: string; seatIndex: number; name: string; expiresAt: number }>;
    resolveSeatReclaim: (
      requestId: string,
      approve: boolean
    ) => Promise<{ resolved: boolean; approved: boolean }>;
    forceReconnect: () => Promise<ResumeSessionResult>;
    hasRecoverableSession: () => boolean;
    leaveRoom: () => Promise<void>;
    updateSettings: (settings: Partial<RoomSettings>) => Promise<void>;
    startGame: (customRoleIds?: string[]) => Promise<void>;
    confirmRoleReveal: () => Promise<void>;
    startFirstNight: () => Promise<void>;
    sendNightAction: (roleId: string, action: NightActionInput) => Promise<void>;
    sendDayVote: (targetPlayerId: PlayerId | null) => Promise<void>;
    sendPriestAction: (
      targetPlayerId: PlayerId,
      claimedActorId?: PlayerId
    ) => Promise<{ hitWolf: boolean; killedPlayerId: PlayerId }>;
    sendAlphaWolfHowl: (claimedActorId?: PlayerId) => Promise<{ activated: boolean }>;
    sendHunterShot: (targetPlayerId: PlayerId | null) => Promise<void>;
    sendMayorTransfer: (successorPlayerId: PlayerId | null) => Promise<void>;
    sendMayorElect: (candidateId: PlayerId | null) => Promise<void>;
    sendSeancePickQuestion: (questionId: SeanceQuestionId) => Promise<void>;
    sendSeanceAnswer: (answer: 'YES' | 'NO') => Promise<void>;
    sendLastEchoTarget: (targetPlayerId: PlayerId | null) => Promise<void>;
    sendWolfDraft: (targetPlayerId: PlayerId | null) => Promise<void>;
    confirmWolfPackFinal: () => Promise<void>;
    sendRetributionPickTarget: (targetPlayerId: PlayerId) => Promise<void>;
    sendRetributionGuarantee: (guarantorPlayerId?: PlayerId) => Promise<void>;
    sendNightmarePoint: (targetPlayerId: PlayerId | null) => Promise<void>;
    finalizePublicVote: () => Promise<void>;
    hostPause: () => Promise<void>;
    hostResume: () => Promise<void>;
    hostExtendTime: () => Promise<void>;
    hostUnlockVote: () => Promise<void>;
    hostSkipNightTurn: () => Promise<void>;
    hostSkipSpecialPhase: (params: {
      expectedPhase: GamePhase;
      expectedActorId?: PlayerId | null;
    }) => Promise<void>;
    hostEmergencyEliminate: (targetPlayerId: PlayerId) => Promise<void>;
    hostRematch: () => Promise<void>;
    abortGameToLobby: () => Promise<void>;
    endGameToSummary: () => Promise<void>;
    hostCloseRoom: () => Promise<void>;
    hostSetLobbyLocked: (locked: boolean) => Promise<void>;
    sendReaction: (payload: {
      kind: RoomReactionKind;
      emoji?: string;
      memeId?: string;
      customEmojiId?: string;
      effect?: ReactionEffectStyle;
    }) => Promise<{ cooldownUntil: number }>;
    hostSetReactionsEnabled: (enabled: boolean) => Promise<{ reactionsDisabled: boolean }>;
    clearRoomClosedNotice: () => void;
    clearHostTransferredNotice: () => void;
    proceedToNextNight: () => Promise<void>;
    setLocalActivePlayer: (playerId: PlayerId) => void;
    advanceLocalTurn: () => void;
    addOfflinePlayer: (name: string) => void;
    removeOfflinePlayer: (playerId: PlayerId) => void;
  };
}

const GameSessionContext = createContext<GameSessionContextValue | null>(null);

export interface GameSessionProviderProps {
  children: React.ReactNode;
  initialDeviceMode?: DeviceMode;
}

export function GameSessionProvider({
  children,
  initialDeviceMode = 'MULTI_DEVICE',
}: GameSessionProviderProps) {
  const [deviceMode, setDeviceModeState] = useState<DeviceMode>(initialDeviceMode);
  const [isAutoResumed, setIsAutoResumed] = useState(false);
  const [pendingResumePrompt, setPendingResumePrompt] = useState<PendingResumePrompt | null>(null);
  const [wakeLockBlocked, setWakeLockBlocked] = useState(false);
  const userActionStartedRef = useRef(0);
  const hasInviteOrReclaimParamRef = useRef<boolean | null>(null);
  if (hasInviteOrReclaimParamRef.current === null) {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const roomParam = params.get('room')?.trim() ?? '';
      const reclaimParam = params.get('reclaim')?.trim() ?? '';
      hasInviteOrReclaimParamRef.current = /^\d{4}$/.test(roomParam) || reclaimParam.length > 0;
    } else {
      hasInviteOrReclaimParamRef.current = false;
    }
  }
  const prevCueSyncRef = useRef<{ roomCode: string; gameGeneration?: number }>({
    roomCode: '',
    gameGeneration: undefined,
  });
  const preloadedAudioMatchRef = useRef<string | null>(null);
  const prevHostAudioRef = useRef<{
    gameGeneration?: number;
    phase?: GamePhase;
    voteLocked?: boolean;
    playedRevealKeys: Set<string>;
    playedEventAudioKeys: Set<string>;
    playedGameOverGen?: number;
    playedNightIntroKey?: string;
    playedBearGrowlRound?: number;
    playedMorningRound?: number;
    playedDuskVerdictRound?: number;
  }>({
    playedRevealKeys: new Set(),
    playedEventAudioKeys: new Set(),
  });

  // Khởi tạo 2 adapter đơn nhất
  const socketAdapter = useMemo(() => new SocketAdapter(), []);
  const localEngineAdapter = useMemo(() => new LocalEngineAdapter(), []);

  const activeAdapter: GameSessionAdapter = useMemo(() => {
    return deviceMode === 'SINGLE_DEVICE' ? localEngineAdapter : socketAdapter;
  }, [deviceMode, localEngineAdapter, socketAdapter]);

  const [state, setState] = useState<GameSessionState>(() => activeAdapter.getState());
  const [seatReactions, setSeatReactions] = useState<Record<PlayerId, RoomReactionEventPayload>>({});
  const [latestReactionToast, setLatestReactionToast] = useState<RoomReactionEventPayload | null>(
    null
  );
  const [floatingReactions, setFloatingReactions] = useState<FloatingReactionBurst[]>([]);
  const seatReactionTimersRef = useRef<Map<PlayerId, ReturnType<typeof setTimeout>>>(new Map());
  const reactionToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floatingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const currentPhaseRef = useRef<GamePhase | undefined>(state.publicView?.phase);
  currentPhaseRef.current = state.publicView?.phase;
  const isHostRef = useRef<boolean>(state.isHost);
  isHostRef.current = state.isHost;

  const clearAllReactions = useCallback(() => {
    for (const timer of seatReactionTimersRef.current.values()) {
      clearTimeout(timer);
    }
    seatReactionTimersRef.current.clear();
    if (reactionToastTimerRef.current !== null) {
      clearTimeout(reactionToastTimerRef.current);
      reactionToastTimerRef.current = null;
    }
    for (const timer of floatingTimersRef.current.values()) {
      clearTimeout(timer);
    }
    floatingTimersRef.current.clear();
    setSeatReactions({});
    setLatestReactionToast(null);
    setFloatingReactions([]);
  }, []);
  const [presence, setPresence] = useState<{
    onlineCount: number | null;
    isConnected: boolean;
    isConnecting: boolean;
  }>(() => {
    const initial = socketAdapter.getState();
    return {
      onlineCount: initial.onlineCount,
      isConnected: initial.isConnected,
      isConnecting: initial.isConnecting,
    };
  });

  useEffect(() => {
    setState(activeAdapter.getState());
    const unsubscribe = activeAdapter.subscribe((newState) => {
      setState((prev) => {
        if (
          activeAdapter === socketAdapter &&
          prev.roomCode &&
          newState.roomCode === prev.roomCode &&
          prev.onlineCount !== newState.onlineCount &&
          prev.publicView === newState.publicView &&
          prev.privateView === newState.privateView &&
          prev.hostView === newState.hostView &&
          prev.postGameView === newState.postGameView &&
          prev.timerSnapshot === newState.timerSnapshot &&
          prev.isHost === newState.isHost &&
          prev.hostMode === newState.hostMode &&
          prev.isConnected === newState.isConnected &&
          prev.isConnecting === newState.isConnecting &&
          prev.error === newState.error &&
          prev.roomClosedNotice === newState.roomClosedNotice &&
          prev.hostTransferredNotice === newState.hostTransferredNotice &&
          prev.pendingReclaimRequests === newState.pendingReclaimRequests
        ) {
          return prev;
        }
        return newState;
      });
    });
    return unsubscribe;
  }, [activeAdapter, socketAdapter]);

  useEffect(() => {
    if (deviceMode !== 'MULTI_DEVICE') {
      socketAdapter.setAudioCueHandler(null);
      return;
    }
    socketAdapter.setAudioCueHandler((cue, offsetMs) => {
      audioController.playAudioCue(cue, offsetMs);
    });
    return () => {
      socketAdapter.setAudioCueHandler(null);
    };
  }, [deviceMode, socketAdapter]);

  useEffect(() => {
    socketAdapter.setHostTransferredHandler((isNowHost) => {
      audioController.applyMultiDevicePlayerDefaultMute(!isNowHost);
    });
    return () => {
      socketAdapter.setHostTransferredHandler(null);
    };
  }, [socketAdapter]);

  useEffect(() => {
    const REACTION_TTL_MS = 3200;
    const handleReactionEvent = (evt: RoomReactionEventPayload) => {
      const phase = currentPhaseRef.current;
      if (phase === 'NIGHT' || phase === 'FIRST_NIGHT_SETUP') {
        return;
      }

      const prevSeatTimer = seatReactionTimersRef.current.get(evt.senderId);
      if (prevSeatTimer !== undefined) {
        clearTimeout(prevSeatTimer);
      }
      setSeatReactions((prev) => ({
        ...prev,
        [evt.senderId]: evt,
      }));
      const seatTimer = setTimeout(() => {
        seatReactionTimersRef.current.delete(evt.senderId);
        setSeatReactions((prev) => {
          if (prev[evt.senderId]?.id !== evt.id) return prev;
          const next = { ...prev };
          delete next[evt.senderId];
          return next;
        });
      }, REACTION_TTL_MS);
      seatReactionTimersRef.current.set(evt.senderId, seatTimer);

      if (reactionToastTimerRef.current !== null) {
        clearTimeout(reactionToastTimerRef.current);
      }
      setLatestReactionToast(evt);
      reactionToastTimerRef.current = setTimeout(() => {
        reactionToastTimerRef.current = null;
        setLatestReactionToast((prev) => (prev?.id === evt.id ? null : prev));
      }, REACTION_TTL_MS);

      const seed = hashStringToSeed(evt.id);
      const effect: ReactionEffectStyle =
        evt.kind === 'MEME'
          ? isValidReactionEffect(evt.effect)
            ? evt.effect
            : 'fountain-burst'
          : isValidReactionEffect(evt.effect)
            ? evt.effect
            : resolveReactionEffect('random', seed);
      const burst: FloatingReactionBurst = { id: evt.id, event: evt, effect, seed };

      const prevBurstTimer = floatingTimersRef.current.get(evt.id);
      if (prevBurstTimer !== undefined) {
        clearTimeout(prevBurstTimer);
      }
      setFloatingReactions((prev) => {
        const next = [...prev.filter((item) => item.id !== evt.id), burst];
        if (next.length > MAX_FLOATING_BURSTS) {
          const overflow = next.slice(0, next.length - MAX_FLOATING_BURSTS);
          for (const dropped of overflow) {
            const t = floatingTimersRef.current.get(dropped.id);
            if (t !== undefined) {
              clearTimeout(t);
              floatingTimersRef.current.delete(dropped.id);
            }
          }
          return next.slice(next.length - MAX_FLOATING_BURSTS);
        }
        return next;
      });
      const burstTimer = setTimeout(() => {
        floatingTimersRef.current.delete(evt.id);
        setFloatingReactions((prev) => prev.filter((item) => item.id !== evt.id));
      }, FLOATING_REACTION_TTL_MS);
      floatingTimersRef.current.set(evt.id, burstTimer);

      const isDayPhase =
        phase === 'DAY_DISCUSS' ||
        phase === 'DAY_VOTE' ||
        phase === 'DAY_RUNOFF' ||
        phase === 'DAY_MAYOR_ELECTION';
      if (
        evt.kind === 'MEME' &&
        evt.audioKey &&
        (deviceMode === 'SINGLE_DEVICE' || isHostRef.current || isDayPhase)
      ) {
        (
          audioController as typeof audioController & {
            playMemeSound?: (audioKey: string) => void;
          }
        ).playMemeSound?.(evt.audioKey);
      }
    };

    activeAdapter.setReactionHandler?.(handleReactionEvent);
    return () => {
      activeAdapter.setReactionHandler?.(null);
      clearAllReactions();
    };
  }, [activeAdapter, clearAllReactions]);

  useEffect(() => {
    const phase = state.publicView?.phase;
    if (!state.roomCode || phase === 'NIGHT' || phase === 'FIRST_NIGHT_SETUP') {
      clearAllReactions();
    }
  }, [state.roomCode, state.publicView?.phase, clearAllReactions]);

  useEffect(() => {
    const unsubscribe = socketAdapter.subscribe((next) => {
      setPresence((prev) => {
        if (
          prev.onlineCount === next.onlineCount &&
          prev.isConnected === next.isConnected &&
          prev.isConnecting === next.isConnecting
        ) {
          return prev;
        }
        return {
          onlineCount: next.onlineCount,
          isConnected: next.isConnected,
          isConnecting: next.isConnecting,
        };
      });
    });
    return unsubscribe;
  }, [socketAdapter]);

  // Tự động khôi phục phiên chơi đang diễn ra khi tải lại trang (F5 ngắn hạn)
  // Nếu có ?room=XXXX hoặc ?reclaim=... thì bỏ qua auto-resume hoàn toàn.
  // Nếu rời web lâu (>10 phút) thì hiển thị gợi ý trên Trang chủ thay vì tự kéo vào phòng.
  useEffect(() => {
    if (hasInviteOrReclaimParamRef.current) {
      return;
    }

    let cancelled = false;
    const startActionEpoch = userActionStartedRef.current;
    const isAborted = () => cancelled || userActionStartedRef.current !== startActionEpoch;

    const localSummary = localEngineAdapter.getRecoverableSessionSummary();
    const socketSummary = socketAdapter.getRecoverableSessionSummary();

    const candidates = [
      localSummary ? { mode: 'SINGLE_DEVICE' as const, summary: localSummary } : null,
      socketSummary ? { mode: 'MULTI_DEVICE' as const, summary: socketSummary } : null,
    ]
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.summary.savedAt - a.summary.savedAt);

    if (candidates.length > 0) {
      void (async () => {
        try {
          for (const candidate of candidates) {
            if (isAborted()) return;
            if (candidate.summary.phase === 'LOBBY') {
              continue;
            }
            if (!candidate.summary.isStale) {
              if (candidate.mode === 'SINGLE_DEVICE') {
                const ok = await localEngineAdapter.resumeSession();
                if (isAborted()) return;
                if (ok) {
                  audioController.setDeviceMode(candidate.mode);
                  setDeviceModeState(candidate.mode);
                  setIsAutoResumed(true);
                  return;
                }
              } else {
                const res = await socketAdapter.resumeSessionWithResult();
                if (isAborted()) return;
                if (res.ok) {
                  audioController.setDeviceMode(candidate.mode);
                  setDeviceModeState(candidate.mode);
                  setIsAutoResumed(true);
                  return;
                }
                if (
                  res.reason === 'TIMEOUT' ||
                  res.reason === 'NETWORK' ||
                  res.reason === 'RATE_LIMITED' ||
                  res.reason === 'UNKNOWN'
                ) {
                  setPendingResumePrompt({
                    roomCode: candidate.summary.roomCode,
                    deviceMode: candidate.mode,
                    phase: candidate.summary.phase,
                  });
                  return;
                }
              }
            } else {
              setPendingResumePrompt({
                roomCode: candidate.summary.roomCode,
                deviceMode: candidate.mode,
                phase: candidate.summary.phase,
              });
              return;
            }
          }
        } catch {
          // Bỏ qua lỗi khôi phục phiên để không làm gián đoạn khởi động ứng dụng
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [localEngineAdapter, socketAdapter]);

  // Quản lý Screen Wake Lock: Giữ sáng màn hình khi đang trong ván chơi (không phải LOBBY và không phải GAME_OVER)
  useEffect(() => {
    const phase = state.publicView?.phase;
    if (phase && phase !== 'LOBBY' && phase !== 'GAME_OVER') {
      void requestWakeLock().then((ok) => {
        setWakeLockBlocked(!ok);
      });
    } else {
      setWakeLockBlocked(false);
      void releaseWakeLock();
      if (phase === 'GAME_OVER') {
        audioController.stopBGM(500);
      }
    }
  }, [state.publicView?.phase]);

  useEffect(() => {
    audioController.applyMultiDevicePlayerDefaultMute(
      deviceMode === 'MULTI_DEVICE' && !state.isHost && Boolean(state.roomCode)
    );
  }, [deviceMode, state.isHost, state.roomCode]);

  useEffect(() => {
    const phase = state.publicView?.phase ?? null;
    const isPaused = Boolean(state.publicView?.isPaused);
    audioController.setPlaybackContext({
      phase,
      isPaused,
      autoUnmuteOnNight: deviceMode === 'SINGLE_DEVICE' || state.isHost,
    });
  }, [state.publicView?.phase, state.publicView?.isPaused, deviceMode, state.isHost]);

  // Đặt lại đồng bộ audio cue khi đổi phòng hoặc bắt đầu ván mới (rematch)
  useEffect(() => {
    const roomCode = state.roomCode ?? '';
    const gameGeneration = state.publicView?.gameGeneration;
    const prev = prevCueSyncRef.current;
    if (prev.roomCode !== roomCode || prev.gameGeneration !== gameGeneration) {
      prev.roomCode = roomCode;
      prev.gameGeneration = gameGeneration;
      audioController.resetServerCueSync?.();
    }
  }, [state.roomCode, state.publicView?.gameGeneration]);

  // Tải trước file audio các lượt cần thiết một lần mỗi ván trên thiết bị có bật loa
  useEffect(() => {
    const phase = state.publicView?.phase;
    if (phase !== 'FIRST_NIGHT_SETUP' && phase !== 'NIGHT') {
      return;
    }
    const isSpeakerDevice =
      deviceMode === 'SINGLE_DEVICE' || state.isHost || !audioController.getIsVoiceMuted();
    if (!isSpeakerDevice) {
      return;
    }
    const roomCode = state.roomCode ?? '';
    const gameGeneration = state.publicView?.gameGeneration ?? 0;
    const matchKey = `${roomCode}:${gameGeneration}`;
    if (preloadedAudioMatchRef.current === matchKey) {
      return;
    }
    preloadedAudioMatchRef.current = matchKey;

    const systemKeys = [
      'night_start',
      'night_end',
      'night_peaceful',
      'night_casualties',
      'wolf_pack',
      'witch',
      'seer',
      'bodyguard',
      'day_discuss',
      'day_vote',
    ];
    const customDeck = state.publicView?.settings?.customDeck ?? {};
    const deckRoleKeys = Object.entries(customDeck)
      .filter(([, count]) => count > 0)
      .map(([roleId]) => roleId);
    const keysToPreload = Array.from(new Set([...systemKeys, ...deckRoleKeys]));
    audioController.preloadTurnAudioKeys?.(keysToPreload);
  }, [
    deviceMode,
    state.isHost,
    state.roomCode,
    state.publicView?.gameGeneration,
    state.publicView?.phase,
    state.publicView?.settings?.customDeck,
  ]);

  // Điều phối âm thanh tự động trong chế độ nhiều máy (MULTI_DEVICE):
  // Host phát loa mặc định, máy người chơi mặc định tắt tiếng và chỉ phát nếu người chơi tự bật loa
  useEffect(() => {
    if (deviceMode !== 'MULTI_DEVICE') {
      return;
    }

    const publicView = state.publicView;
    const phase = publicView?.phase;
    if (!phase) return;

    const gameGeneration = publicView.gameGeneration ?? 0;
    const roundNumber = publicView.roundNumber ?? 0;
    const voteLocked = publicView.voteLocked;
    const prev = prevHostAudioRef.current;

    if (prev.gameGeneration !== gameGeneration) {
      prev.playedRevealKeys.clear();
      prev.playedEventAudioKeys.clear();
      prev.playedGameOverGen = undefined;
      prev.playedNightIntroKey = undefined;
      prev.playedBearGrowlRound = undefined;
      prev.playedMorningRound = undefined;
      prev.playedDuskVerdictRound = undefined;
    }

    const prevPhase = prev.phase;
    const prevVoteLocked = prev.voteLocked;
    prev.gameGeneration = gameGeneration;
    prev.phase = phase;
    prev.voteLocked = voteLocked;

    const newRevealCards = (publicView.voteRevealCards ?? []).filter((card) => {
      const key = `${gameGeneration}-${card.roundNumber}-${card.playerId}-${card.roleId}`;
      if (prev.playedRevealKeys.has(key)) return false;
      prev.playedRevealKeys.add(key);
      return true;
    });

    const playNarrationQueue = (keys: string[], onFinished?: () => void) => {
      const validKeys = keys.filter((k) => Boolean(NARRATION_PROMPTS[k]));
      const playAt = (idx: number) => {
        if (idx >= validKeys.length) {
          onFinished?.();
          return;
        }
        audioController.playTurnNarration(
          validKeys[idx],
          () => {
            if (prevHostAudioRef.current.gameGeneration !== gameGeneration) return;
            playAt(idx + 1);
          },
          true
        );
      };
      playAt(0);
    };

    const playRevealSequence = (cards: VoteRevealCard[], onFinished?: () => void) => {
      const keys = cards
        .map((c) => VOTE_REVEAL_AUDIO_KEYS[c.roleId])
        .filter((k): k is string => Boolean(k));
      playNarrationQueue(keys, onFinished);
    };

    // Kiểm tra âm thanh Mục Sư ban ngày (tạt trúng Sói / tạt nhầm)
    const priestEvents = (publicView.publicTimeline ?? []).filter(
      (ev) => ev.actionType === 'HOLY_WATER'
    );
    for (const ev of priestEvents) {
      const key = `${gameGeneration}-priest-${ev.id}`;
      if (!prev.playedEventAudioKeys.has(key)) {
        prev.playedEventAudioKeys.add(key);
        const isBackfire =
          ev.text.includes('tử nạn ngược') ||
          (publicView.deaths ?? []).some(
            (d) =>
              d.roundNumber === ev.roundNumber && d.cause === 'PRIEST_BACKFIRE'
          );
        const priestAudioKey = isBackfire
          ? 'day_priest_backfire'
          : 'day_priest_hit';
        audioController.playTurnNarration(priestAudioKey, undefined, true);
      }
    }

    if (phase === 'FIRST_NIGHT_SETUP') {
      if (prevPhase !== 'FIRST_NIGHT_SETUP') {
        audioController.stopBGM(500);
        audioController.playTurnNarration('setup_role_reveal', undefined, true);
      }
      return;
    }

    if (phase === 'NIGHT') {
      if (publicView.nightIntroUntil != null) {
        const introKey = `${gameGeneration}-${roundNumber}`;
        const shouldPlayIntro = prev.playedNightIntroKey !== introKey;
        if (shouldPlayIntro) {
          prev.playedNightIntroKey = introKey;
        }
        if (newRevealCards.length > 0) {
          playRevealSequence(newRevealCards, () => {
            if (
              shouldPlayIntro &&
              prevHostAudioRef.current.gameGeneration === gameGeneration &&
              prevHostAudioRef.current.phase === 'NIGHT'
            ) {
              audioController.playTurnNarration('night_start', undefined, true);
            }
          });
        } else if (shouldPlayIntro) {
          audioController.playTurnNarration('night_start', undefined, true);
        }
        return;
      }

      audioController.playNightBGM();
      const currentTurn = publicView.currentTurnInfo?.turnKey;
      if (newRevealCards.length > 0) {
        playRevealSequence(newRevealCards, () => {
          if (
            prevHostAudioRef.current.gameGeneration === gameGeneration &&
            prevHostAudioRef.current.phase === 'NIGHT' &&
            currentTurn
          ) {
            audioController.playTurnNarration(currentTurn);
          }
        });
      } else if (currentTurn) {
        audioController.playTurnNarration(currentTurn);
      }
      return;
    }

    if (
      phase === 'DAY_MAYOR_ELECTION' ||
      phase === 'HUNTER_SHOT' ||
      phase === 'MAYOR_SUCCESSION'
    ) {
      audioController.stopNightBGM();
      const phaseAudioKey =
        phase === 'DAY_MAYOR_ELECTION'
          ? 'mayor_election'
          : phase === 'HUNTER_SHOT'
            ? 'hunter_shot'
            : 'mayor_succession';

      const playPhasePrompt = () => {
        if (
          prevHostAudioRef.current.gameGeneration !== gameGeneration ||
          prevHostAudioRef.current.phase !== phase
        ) {
          return;
        }
        const shouldPlayBear =
          phase === 'DAY_MAYOR_ELECTION' &&
          Boolean(publicView.bearGrowled) &&
          Boolean(NARRATION_PROMPTS.day_bear_growl) &&
          prevHostAudioRef.current.playedBearGrowlRound !== roundNumber;

        if (shouldPlayBear) {
          prevHostAudioRef.current.playedBearGrowlRound = roundNumber;
          audioController.playTurnNarration('day_bear_growl', () => {
            if (
              prevHostAudioRef.current.gameGeneration === gameGeneration &&
              prevHostAudioRef.current.phase === phase &&
              NARRATION_PROMPTS[phaseAudioKey]
            ) {
              audioController.playTurnNarration(phaseAudioKey, undefined, true);
            }
          });
        } else if (NARRATION_PROMPTS[phaseAudioKey]) {
          audioController.playTurnNarration(phaseAudioKey, undefined, true);
        }
      };

      if (newRevealCards.length > 0) {
        playRevealSequence(newRevealCards, playPhasePrompt);
      } else if (prevPhase !== phase) {
        playPhasePrompt();
      }
      return;
    }

    if (phase === 'DAY_DISCUSS') {
      audioController.stopNightBGM();

      // Dusk Verdict Buffer (MULTI_DEVICE): phát kết quả treo cổ / không ai chết
      if (
        publicView.dayVerdict?.isPendingNextNight &&
        prev.playedDuskVerdictRound !== roundNumber
      ) {
        prev.playedDuskVerdictRound = roundNumber;
        const verdictKeys: string[] = [];
        for (const c of newRevealCards) {
          const rk = VOTE_REVEAL_AUDIO_KEYS[c.roleId];
          if (rk) verdictKeys.push(rk);
        }
        if (publicView.dayVerdict.headline.includes('đã bị treo cổ')) {
          verdictKeys.push('day_execution');
        } else if (publicView.dayVerdict.headline.includes('Không ai bị treo cổ')) {
          verdictKeys.push('day_no_execution');
        }
        if (verdictKeys.length > 0) {
          playNarrationQueue(verdictKeys);
        }
        return;
      }

      if (newRevealCards.length > 0) {
        playRevealSequence(newRevealCards);
      } else if (prevPhase !== 'DAY_DISCUSS') {
        if (prevPhase === 'DAY_MAYOR_ELECTION' || prev.playedMorningRound === roundNumber) {
          const discussQueue: string[] = [];
          if (
            Boolean(publicView.bearGrowled) &&
            prev.playedBearGrowlRound !== roundNumber
          ) {
            prev.playedBearGrowlRound = roundNumber;
            discussQueue.push('day_bear_growl');
          }
          discussQueue.push('day_discuss');
          playNarrationQueue(discussQueue);
        } else {
          prev.playedMorningRound = roundNumber;
          const morningQueue: string[] = ['night_end'];
          const roundDeaths = (publicView.deaths ?? []).filter(
            (d) => d.roundNumber === roundNumber
          );
          morningQueue.push(roundDeaths.length > 0 ? 'night_casualties' : 'night_peaceful');

          const announcements = publicView.morningAnnouncements ?? [];
          if (roundDeaths.some((d) => d.cause === 'COUPLE_HEARTBREAK')) {
            morningQueue.push('lovers_heartbreak');
          }
          if (
            roundDeaths.some((d) => d.cause === 'TETANUS') ||
            announcements.some(
              (a) =>
                a.actionType === 'TETANUS_DEATH' ||
                a.actionType === 'RUSTY_KNIGHT_INFECT'
            )
          ) {
            morningQueue.push('rusty_knight_curse');
          }
          if (publicView.lunarView?.currentDayEvent) {
            morningQueue.push('day_lunar_event');
          }
          if (
            Boolean(publicView.bearGrowled) &&
            prev.playedBearGrowlRound !== roundNumber
          ) {
            prev.playedBearGrowlRound = roundNumber;
            morningQueue.push('day_bear_growl');
          }
          morningQueue.push('day_discuss');
          playNarrationQueue(morningQueue);
        }
      } else if (prevVoteLocked === true && voteLocked === false) {
        audioController.playTurnNarration('day_vote', undefined, true);
      }
      return;
    }

    if (phase === 'DAY_RUNOFF') {
      audioController.stopNightBGM();
      if (prevPhase !== 'DAY_RUNOFF') {
        audioController.playTurnNarration('day_runoff', undefined, true);
      }
      return;
    }

    if (phase === 'GAME_OVER') {
      audioController.stopBGM(500);
      const winner = state.postGameView?.winOutcome?.winner;
      if (winner && prev.playedGameOverGen !== gameGeneration) {
        prev.playedGameOverGen = gameGeneration;
        const gameOverKey = getGameOverAudioKey(winner);
        if (gameOverKey) {
          audioController.playTurnNarration(gameOverKey, undefined, true);
        }
      }
    }
  }, [
    deviceMode,
    state.publicView?.gameGeneration,
    state.publicView?.roundNumber,
    state.publicView?.phase,
    state.publicView?.nightIntroUntil,
    state.publicView?.bearGrowled,
    state.publicView?.voteLocked,
    state.publicView?.voteRevealCards,
    state.publicView?.dayVerdict?.isPendingNextNight,
    state.publicView?.dayVerdict?.headline,
    state.publicView?.publicTimeline,
    state.publicView?.morningAnnouncements,
    state.publicView?.lunarView?.currentDayEvent,
    state.publicView?.deaths,
    state.publicView?.currentTurnInfo?.turnKey,
    state.postGameView?.winOutcome?.winner,
  ]);

  // MULTI_DEVICE Host: nhắc nhở night_hurry_up nếu lượt đêm kéo dài quá lâu (18s sau khi đọc xong lời gọi vai)
  useEffect(() => {
    if (deviceMode !== 'MULTI_DEVICE' || !state.isHost) return;
    if (state.publicView?.isPaused === true) return;
    const phase = state.publicView?.phase;
    const turnKey = state.publicView?.currentTurnInfo?.turnKey;
    if (phase !== 'NIGHT' || state.publicView?.nightIntroUntil != null || !turnKey) return;

    const audioDurationMs = NARRATION_PROMPTS[turnKey]?.durationMs ?? 6000;
    let cancelled = false;
    let timer = 0;

    const triggerHurry = () => {
      if (cancelled) return;
      const remainingVoiceMs = audioController.getActiveVoiceRemainingMs();
      if (remainingVoiceMs > 0) {
        timer = window.setTimeout(triggerHurry, remainingVoiceMs + 400);
        return;
      }
      audioController.playNarrationOverlay('night_hurry_up');
    };

    timer = window.setTimeout(triggerHurry, audioDurationMs + 18000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    deviceMode,
    state.isHost,
    state.publicView?.phase,
    state.publicView?.isPaused,
    state.publicView?.nightIntroUntil,
    state.publicView?.currentTurnInfo?.turnKey,
    state.publicView?.currentTurnInfo?.turnIndex,
  ]);

  // Dọn tài nguyên khi phòng bị đóng từ phía Host hoặc server
  useEffect(() => {
    if (!state.roomClosedNotice) return;
    audioController.stopAll({ clearDecodedBytes: true });
    void releaseWakeLock();
    setIsAutoResumed(false);
  }, [state.roomClosedNotice]);

  const setDeviceMode = (mode: DeviceMode) => {
    audioController.setDeviceMode(mode);
    setDeviceModeState(mode);
  };

  useEffect(() => {
    audioController.setDeviceMode(deviceMode);
  }, [deviceMode]);

  const connectPresence = useCallback(() => {
    socketAdapter.connectPresence();
  }, [socketAdapter]);

  const actions = useMemo(() => {
    const resumeSessionWithResult = async (): Promise<ResumeSessionResult> => {
      if (pendingResumePrompt) {
        if (pendingResumePrompt.deviceMode === 'SINGLE_DEVICE') {
          const ok = await localEngineAdapter.resumeSession();
          if (ok) {
            setDeviceMode('SINGLE_DEVICE');
            setPendingResumePrompt(null);
            return { ok: true };
          }
          return { ok: false, reason: 'ROOM_NOT_FOUND' };
        }
        const res = await socketAdapter.resumeSessionWithResult();
        if (res.ok) {
          setDeviceMode('MULTI_DEVICE');
          setPendingResumePrompt(null);
        }
        return res;
      }

      const localSummary = localEngineAdapter.getRecoverableSessionSummary();
      const socketSummary = socketAdapter.getRecoverableSessionSummary();
      const order: DeviceMode[] =
        localSummary && socketSummary
          ? localSummary.savedAt >= socketSummary.savedAt
            ? ['SINGLE_DEVICE', 'MULTI_DEVICE']
            : ['MULTI_DEVICE', 'SINGLE_DEVICE']
          : localSummary
            ? ['SINGLE_DEVICE', 'MULTI_DEVICE']
            : ['MULTI_DEVICE', 'SINGLE_DEVICE'];

      let lastFailure: ResumeSessionResult = { ok: false, reason: 'NO_SESSION' };
      for (const mode of order) {
        if (mode === 'SINGLE_DEVICE') {
          const localOk = await localEngineAdapter.resumeSession();
          if (localOk) {
            setDeviceMode('SINGLE_DEVICE');
            setPendingResumePrompt(null);
            return { ok: true };
          }
        } else {
          const socketRes = await socketAdapter.resumeSessionWithResult();
          if (socketRes.ok) {
            setDeviceMode('MULTI_DEVICE');
            setPendingResumePrompt(null);
            return { ok: true };
          }
          if (socketRes.reason !== 'NO_SESSION') {
            lastFailure = socketRes;
          }
        }
      }
      return lastFailure;
    };

    return {
      connectPresence,
      createRoom: async (options: CreateRoomOptions) => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        setPendingResumePrompt(null);
        const mode = options.deviceMode ?? deviceMode;
        const targetAdapter = mode === 'SINGLE_DEVICE' ? localEngineAdapter : socketAdapter;

        if (mode === 'SINGLE_DEVICE' && socketAdapter.getState().roomCode) {
          await socketAdapter.leaveRoom();
        }

        const result = await targetAdapter.createRoom(options);

        if (typeof localStorage !== 'undefined') {
          try {
            if (mode === 'SINGLE_DEVICE') {
              localStorage.removeItem('werewolf_socket_session');
            } else {
              localStorage.removeItem('werewolf_local_game_session');
            }
          } catch {
            // ignore storage errors
          }
        }
        if (mode !== deviceMode) {
          setDeviceMode(mode);
        }
        return result;
      },
      joinRoom: async (
        roomCode: string,
        username: string,
        options?: { password?: string; inviteToken?: string }
      ) => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        setPendingResumePrompt(null);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.removeItem('werewolf_local_game_session');
          } catch {
            // ignore storage errors
          }
        }
        setDeviceMode('MULTI_DEVICE');
        return socketAdapter.joinRoom(roomCode, username, options);
      },
      fetchRoomList: async () => {
        return socketAdapter.fetchRoomList();
      },
      resumeSessionWithResult,
      resumeSession: async () => {
        const res = await resumeSessionWithResult();
        return res.ok;
      },
      acceptPendingResume: async (): Promise<ResumeSessionResult> => {
        const target = pendingResumePrompt;
        if (!target) {
          return resumeSessionWithResult();
        }
        if (target.deviceMode === 'SINGLE_DEVICE') {
          const ok = await localEngineAdapter.resumeSession();
          if (ok) {
            setPendingResumePrompt(null);
            audioController.setDeviceMode('SINGLE_DEVICE');
            setDeviceModeState('SINGLE_DEVICE');
            setIsAutoResumed(true);
            return { ok: true };
          }
          setPendingResumePrompt(null);
          return { ok: false, reason: 'ROOM_NOT_FOUND' };
        }
        const res = await socketAdapter.resumeSessionWithResult();
        if (res.ok) {
          setPendingResumePrompt(null);
          audioController.setDeviceMode('MULTI_DEVICE');
          setDeviceModeState('MULTI_DEVICE');
          setIsAutoResumed(true);
        } else if (res.reason === 'ROOM_NOT_FOUND' || res.reason === 'INVALID_TOKEN') {
          setPendingResumePrompt(null);
        }
        return res;
      },
      dismissPendingResume: async () => {
        const target = pendingResumePrompt;
        setPendingResumePrompt(null);
        if (!target) {
          await localEngineAdapter.leaveRoom();
          socketAdapter.clearStoredSession();
          return;
        }
        if (target.deviceMode === 'SINGLE_DEVICE') {
          await localEngineAdapter.leaveRoom();
        } else {
          socketAdapter.clearStoredSession();
        }
      },
      issueReclaimTicket: async (targetPlayerId: PlayerId) => {
        return socketAdapter.issueReclaimTicket(targetPlayerId);
      },
      reclaimSeat: async (roomCode: string, ticket: string) => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        setPendingResumePrompt(null);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.removeItem('werewolf_local_game_session');
          } catch {
            // ignore storage errors
          }
        }
        const result = await socketAdapter.reclaimSeat(roomCode, ticket);
        setDeviceMode('MULTI_DEVICE');
        return result;
      },
      requestSeatReclaim: async (roomCode: string, username: string) => {
        return socketAdapter.requestSeatReclaim(roomCode, username);
      },
      resolveSeatReclaim: async (requestId: string, approve: boolean) => {
        return socketAdapter.resolveSeatReclaim(requestId, approve);
      },
      forceReconnect: async (): Promise<ResumeSessionResult> => {
        const res = await socketAdapter.forceReconnect();
        if (res.ok) {
          setPendingResumePrompt(null);
          audioController.setDeviceMode('MULTI_DEVICE');
          setDeviceModeState('MULTI_DEVICE');
        }
        return res;
      },
      hasRecoverableSession: () => {
        return localEngineAdapter.hasRecoverableSession() || socketAdapter.hasRecoverableSession();
      },
      leaveRoom: async () => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        audioController.stopAll({ clearDecodedBytes: true });
        await activeAdapter.leaveRoom();
        await releaseWakeLock();
      },
      updateSettings: async (settings: Partial<RoomSettings>) => {
        return activeAdapter.updateSettings(settings);
      },
      startGame: async (customRoleIds?: string[]) => {
        return activeAdapter.startGame(customRoleIds);
      },
      confirmRoleReveal: async () => {
        if (activeAdapter.confirmRoleReveal) {
          return activeAdapter.confirmRoleReveal();
        }
      },
      startFirstNight: async () => {
        if (activeAdapter.startFirstNight) {
          return activeAdapter.startFirstNight();
        }
      },
      sendNightAction: async (roleId: string, action: NightActionInput) => {
        return activeAdapter.sendNightAction(roleId, action);
      },
      sendDayVote: async (targetPlayerId: PlayerId | null) => {
        return activeAdapter.sendDayVote(targetPlayerId);
      },
      sendWolfDraft: async (targetPlayerId: PlayerId | null) => {
        if (activeAdapter.sendWolfDraft) {
          return activeAdapter.sendWolfDraft(targetPlayerId);
        }
      },
      confirmWolfPackFinal: async () => {
        if (activeAdapter.confirmWolfPackFinal) {
          return activeAdapter.confirmWolfPackFinal();
        }
      },
      sendPriestAction: async (targetPlayerId: PlayerId, claimedActorId?: PlayerId) => {
        if (!activeAdapter.sendPriestAction) {
          throw new Error('Chế độ hiện tại chưa hỗ trợ hành động Mục Sư.');
        }
        return activeAdapter.sendPriestAction(targetPlayerId, claimedActorId);
      },
      sendAlphaWolfHowl: async (claimedActorId?: PlayerId) => {
        if (!activeAdapter.sendAlphaWolfHowl) {
          throw new Error('Chế độ hiện tại chưa hỗ trợ kỹ năng Sói Đầu Đàn.');
        }
        return activeAdapter.sendAlphaWolfHowl(claimedActorId);
      },
      sendHunterShot: async (targetPlayerId: PlayerId | null) => {
        return activeAdapter.sendHunterShot(targetPlayerId);
      },
      sendMayorTransfer: async (successorPlayerId: PlayerId | null) => {
        return activeAdapter.sendMayorTransfer(successorPlayerId);
      },
      sendMayorElect: async (candidateId: PlayerId | null) => {
        return activeAdapter.sendMayorElect(candidateId);
      },
      sendSeancePickQuestion: async (questionId: SeanceQuestionId) => {
        if (activeAdapter.sendSeancePickQuestion) {
          return activeAdapter.sendSeancePickQuestion(questionId);
        }
      },
      sendSeanceAnswer: async (answer: 'YES' | 'NO') => {
        if (activeAdapter.sendSeanceAnswer) {
          return activeAdapter.sendSeanceAnswer(answer);
        }
      },
      sendLastEchoTarget: async (targetPlayerId: PlayerId | null) => {
        if (activeAdapter.sendLastEchoTarget) {
          return activeAdapter.sendLastEchoTarget(targetPlayerId);
        }
      },
      sendRetributionPickTarget: async (targetPlayerId: PlayerId) => {
        if (activeAdapter.sendRetributionPickTarget) {
          return activeAdapter.sendRetributionPickTarget(targetPlayerId);
        }
      },
      sendRetributionGuarantee: async (guarantorPlayerId?: PlayerId) => {
        if (activeAdapter.sendRetributionGuarantee) {
          return activeAdapter.sendRetributionGuarantee(guarantorPlayerId);
        }
      },
      sendNightmarePoint: async (targetPlayerId: PlayerId | null) => {
        if (activeAdapter.sendNightmarePoint) {
          return activeAdapter.sendNightmarePoint(targetPlayerId);
        }
      },
      finalizePublicVote: async () => {
        return activeAdapter.finalizePublicVote();
      },
      hostPause: async () => {
        return activeAdapter.hostPause();
      },
      hostResume: async () => {
        return activeAdapter.hostResume();
      },
      hostExtendTime: async () => {
        return activeAdapter.hostExtendTime();
      },
      hostUnlockVote: async () => {
        if (activeAdapter.hostUnlockVote) {
          return activeAdapter.hostUnlockVote();
        }
      },
      hostEmergencyEliminate: async (targetPlayerId: PlayerId) => {
        return activeAdapter.hostEmergencyEliminate(targetPlayerId);
      },
      hostSkipNightTurn: async () => {
        if (activeAdapter.hostSkipNightTurn) {
          return activeAdapter.hostSkipNightTurn();
        }
      },
      hostSkipSpecialPhase: async (params: {
        expectedPhase: GamePhase;
        expectedActorId?: PlayerId | null;
      }) => {
        if (activeAdapter.hostSkipSpecialPhase) {
          return activeAdapter.hostSkipSpecialPhase(params);
        }
      },
      hostRematch: async () => {
        audioController.stopAll();
        return activeAdapter.hostRematch();
      },
      abortGameToLobby: async () => {
        audioController.stopAll();
        if (activeAdapter.abortGameToLobby) {
          return activeAdapter.abortGameToLobby();
        }
      },
      endGameToSummary: async () => {
        audioController.stopAll();
        if (activeAdapter.endGameToSummary) {
          return activeAdapter.endGameToSummary();
        }
      },
      hostCloseRoom: async () => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        audioController.stopAll({ clearDecodedBytes: true });
        await activeAdapter.hostCloseRoom();
        await releaseWakeLock();
      },
      hostSetLobbyLocked: async (locked: boolean) => {
        if (activeAdapter.hostSetLobbyLocked) {
          return activeAdapter.hostSetLobbyLocked(locked);
        }
      },
      sendReaction: async (payload: {
        kind: RoomReactionKind;
        emoji?: string;
        memeId?: string;
        customEmojiId?: string;
        effect?: ReactionEffectStyle;
      }) => {
        if (!activeAdapter.sendReaction) {
          throw new Error('Chế độ hiện tại chưa hỗ trợ phản ứng vui.');
        }
        return activeAdapter.sendReaction(payload);
      },
      hostSetReactionsEnabled: async (enabled: boolean) => {
        if (!activeAdapter.hostSetReactionsEnabled) {
          throw new Error('Chế độ hiện tại chưa hỗ trợ bật/tắt phản ứng vui.');
        }
        return activeAdapter.hostSetReactionsEnabled(enabled);
      },
      clearRoomClosedNotice: () => {
        activeAdapter.clearRoomClosedNotice?.();
      },
      clearHostTransferredNotice: () => {
        activeAdapter.clearHostTransferredNotice?.();
      },
      proceedToNextNight: async () => {
        if (activeAdapter.proceedToNextNight) {
          return activeAdapter.proceedToNextNight();
        }
      },
      setLocalActivePlayer: (playerId: PlayerId) => {
        if (activeAdapter.setLocalActivePlayer) {
          activeAdapter.setLocalActivePlayer(playerId);
        }
      },
      advanceLocalTurn: () => {
        if (activeAdapter.advanceLocalTurn) {
          activeAdapter.advanceLocalTurn();
        }
      },
      addOfflinePlayer: (name: string) => {
        if (activeAdapter.addOfflinePlayer) {
          activeAdapter.addOfflinePlayer(name);
        }
      },
      removeOfflinePlayer: (playerId: PlayerId) => {
        if (activeAdapter.removeOfflinePlayer) {
          activeAdapter.removeOfflinePlayer(playerId);
        }
      },
    };
  }, [activeAdapter, connectPresence, deviceMode, localEngineAdapter, pendingResumePrompt, socketAdapter]);

  const value: GameSessionContextValue = {
    state,
    adapter: activeAdapter,
    deviceMode,
    setDeviceMode,
    isAutoResumed,
    pendingResumePrompt,
    wakeLockBlocked,
    presence,
    seatReactions,
    latestReactionToast,
    floatingReactions,
    actions,
  };

  return <GameSessionContext.Provider value={value}>{children}</GameSessionContext.Provider>;
}

export function useGameSession(): GameSessionContextValue {
  const context = useContext(GameSessionContext);
  if (!context) {
    throw new Error('useGameSession phải được sử dụng bên trong GameSessionProvider');
  }
  return context;
}
