import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CreateRoomOptions,
  DeviceMode,
  GameSessionAdapter,
  GameSessionState,
  NightActionInput,
} from './types';
import { SocketAdapter } from './socketAdapter';
import { LocalEngineAdapter } from './localEngineAdapter';
import type { GamePhase, PlayerId, RoomSettings, SeanceQuestionId, WinOutcome } from '../engine/types';
import type { VoteRevealCard } from '../server/types';
import { requestWakeLock, releaseWakeLock } from '../utils/wakeLock';
import { audioController, NARRATION_PROMPTS } from '../audio/audioController';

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
  actions: {
    connectPresence: () => void;
    createRoom: (options: CreateRoomOptions) => Promise<{ roomCode: string }>;
    joinRoom: (roomCode: string, username: string) => Promise<{ playerId: PlayerId; seatIndex: number }>;
    resumeSession: () => Promise<boolean>;
    acceptPendingResume: () => Promise<boolean>;
    dismissPendingResume: () => Promise<void>;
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
    sendHunterShot: (targetPlayerId: PlayerId | null) => Promise<void>;
    sendMayorTransfer: (successorPlayerId: PlayerId | null) => Promise<void>;
    sendMayorElect: (candidateId: PlayerId | null) => Promise<void>;
    sendSeancePickQuestion: (questionId: SeanceQuestionId) => Promise<void>;
    sendSeanceAnswer: (answer: 'YES' | 'NO') => Promise<void>;
    sendLastEchoTarget: (targetPlayerId: PlayerId | null) => Promise<void>;
    sendWolfDraft: (targetPlayerId: PlayerId | null) => Promise<void>;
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
    clearRoomClosedNotice: () => void;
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
      setState(newState);
    });
    return unsubscribe;
  }, [activeAdapter]);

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
  // Nếu rời web lâu (>15 phút) thì hiển thị gợi ý trên Trang chủ thay vì tự kéo vào phòng
  useEffect(() => {
    let cancelled = false;
    const startActionEpoch = userActionStartedRef.current;
    const isAborted = () => cancelled || userActionStartedRef.current !== startActionEpoch;

    const localSummary = localEngineAdapter.getRecoverableSessionSummary();
    const socketSummary = socketAdapter.getRecoverableSessionSummary();

    if (localSummary || socketSummary) {
      void (async () => {
        try {
          if (isAborted()) return;
          if (localSummary) {
            if (!localSummary.isStale && localSummary.phase !== 'LOBBY') {
              const localOk = await localEngineAdapter.resumeSession();
              if (isAborted()) return;
              if (localOk) {
                audioController.setDeviceMode('SINGLE_DEVICE');
                setDeviceModeState('SINGLE_DEVICE');
                setIsAutoResumed(true);
                return;
              }
            } else if (localSummary.phase !== 'LOBBY') {
              setPendingResumePrompt({
                roomCode: localSummary.roomCode,
                deviceMode: 'SINGLE_DEVICE',
                phase: localSummary.phase,
              });
              return;
            }
          }

          if (socketSummary) {
            if (!socketSummary.isStale && socketSummary.phase !== 'LOBBY') {
              const socketOk = await socketAdapter.resumeSession();
              if (isAborted()) return;
              if (socketOk) {
                audioController.setDeviceMode('MULTI_DEVICE');
                setDeviceModeState('MULTI_DEVICE');
                setIsAutoResumed(true);
                return;
              }
            } else if (socketSummary.phase !== 'LOBBY') {
              setPendingResumePrompt({
                roomCode: socketSummary.roomCode,
                deviceMode: 'MULTI_DEVICE',
                phase: socketSummary.phase,
              });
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
      (ev) => ev.actionType === 'PRIEST_HOLY_WATER'
    );
    for (const ev of priestEvents) {
      const key = `${gameGeneration}-priest-${ev.id}`;
      if (!prev.playedEventAudioKeys.has(key)) {
        prev.playedEventAudioKeys.add(key);
        const priestAudioKey =
          ev.outcome === 'SUCCESS' ? 'day_priest_hit' : 'day_priest_backfire';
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
          const hasNightDeaths = (publicView.deaths ?? []).some(
            (d) => d.roundNumber === roundNumber
          );
          morningQueue.push(hasNightDeaths ? 'night_casualties' : 'night_peaceful');

          const announcements = publicView.morningAnnouncements ?? [];
          if (announcements.some((a) => a.actionType === 'COUPLE_HEARTBREAK')) {
            morningQueue.push('lovers_heartbreak');
          }
          if (announcements.some((a) => a.actionType === 'RUSTY_KNIGHT_CURSE')) {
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
    audioController.stopAll();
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

  const actions = useMemo(() => {
    return {
      connectPresence: () => {
        socketAdapter.connectPresence();
      },
      createRoom: async (options: CreateRoomOptions) => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        const mode = options.deviceMode ?? deviceMode;
        if (mode !== deviceMode) {
          setDeviceMode(mode);
        }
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
        const targetAdapter = mode === 'SINGLE_DEVICE' ? localEngineAdapter : socketAdapter;
        return targetAdapter.createRoom(options);
      },
      joinRoom: async (roomCode: string, username: string) => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.removeItem('werewolf_local_game_session');
          } catch {
            // ignore storage errors
          }
        }
        return activeAdapter.joinRoom(roomCode, username);
      },
      resumeSession: async () => {
        // Thử resume local trước, nếu không được thử socket
        const localOk = await localEngineAdapter.resumeSession();
        if (localOk) {
          setDeviceMode('SINGLE_DEVICE');
          setPendingResumePrompt(null);
          return true;
        }
        const socketOk = await socketAdapter.resumeSession();
        if (socketOk) {
          setDeviceMode('MULTI_DEVICE');
          setPendingResumePrompt(null);
          return true;
        }
        return false;
      },
      acceptPendingResume: async () => {
        const target = pendingResumePrompt;
        setPendingResumePrompt(null);
        if (!target) return false;
        if (target.deviceMode === 'SINGLE_DEVICE') {
          const ok = await localEngineAdapter.resumeSession();
          if (ok) {
            audioController.setDeviceMode('SINGLE_DEVICE');
            setDeviceModeState('SINGLE_DEVICE');
            setIsAutoResumed(true);
          }
          return ok;
        }
        const ok = await socketAdapter.resumeSession();
        if (ok) {
          audioController.setDeviceMode('MULTI_DEVICE');
          setDeviceModeState('MULTI_DEVICE');
          setIsAutoResumed(true);
        }
        return ok;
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
      hasRecoverableSession: () => {
        return localEngineAdapter.hasRecoverableSession() || socketAdapter.hasRecoverableSession();
      },
      leaveRoom: async () => {
        userActionStartedRef.current += 1;
        setIsAutoResumed(false);
        audioController.stopAll();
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
      sendPriestAction: async (targetPlayerId: PlayerId, claimedActorId?: PlayerId) => {
        if (!activeAdapter.sendPriestAction) {
          throw new Error('Chế độ hiện tại chưa hỗ trợ hành động Mục Sư.');
        }
        return activeAdapter.sendPriestAction(targetPlayerId, claimedActorId);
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
        audioController.stopAll();
        await activeAdapter.hostCloseRoom();
        await releaseWakeLock();
      },
      clearRoomClosedNotice: () => {
        activeAdapter.clearRoomClosedNotice?.();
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
  }, [activeAdapter, deviceMode, localEngineAdapter, pendingResumePrompt, socketAdapter]);

  const value: GameSessionContextValue = {
    state,
    adapter: activeAdapter,
    deviceMode,
    setDeviceMode,
    isAutoResumed,
    pendingResumePrompt,
    wakeLockBlocked,
    presence,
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
