import { useEffect, useRef, useState } from 'react';
import type { ScreenName } from '../../navigation';
import { useGameSession } from '../../adapters/useGameSession';
import {
  audioController,
  type AudioStatus,
  type VoicePlaybackState,
} from '../../audio/audioController';
import { ROLES_BY_ID } from '../../engine/roles';
import { SEANCE_QUESTIONS } from '../../engine/lunarEvents';
import { getRoleImage } from '../../assets/roles';
import { formatTime } from '../../utils/formatTime';
import { getSpecialPhaseSkipTarget } from '../../utils/specialPhaseSkip';
import { useServerCountdown } from '../../utils/useServerCountdown';
import CompactHostControlBar from '../../components/CompactHostControlBar';
import CircularSeatMap, { type CircularSeatPlayer } from '../../components/CircularSeatMap';
import ReactionFloatingButton from '../../components/ReactionFloatingButton';
import { GameIcon } from '../../components/GameIcons';
import { formatSeatBadge, getDisplaySeatNumber } from '../../utils/formatSeat';
import GamePausedOverlay from '../../components/GamePausedOverlay';
import LeaveOrCloseRoomModal from '../../components/LeaveOrCloseRoomModal';
import QuickEndGameModal from '../../components/QuickEndGameModal';
import SpeakerAmplifierControl from '../../components/SpeakerAmplifierControl';
import VoteRevealFlipCard from '../../components/VoteRevealFlipCard';
import type { LunarEventCategory, PlayerId, SeanceQuestionId } from '../../engine/types';
import type { VoteRevealCard } from '../../server/types';
import './day.css';

const VOTE_REVEAL_AUDIO_KEYS: Record<VoteRevealCard['roleId'], string> = {
  prince: 'day_prince_reveal',
  village_idiot: 'day_village_idiot_reveal',
  hunter: 'hunter_vote_reveal',
  tanner: 'tanner_win_reveal',
  angel: 'angel_win',
};

type DayScreenProps = {
  onNavigate?: (screen: ScreenName) => void;
  onOpenRules?: (tab?: 'rules' | 'roles') => void;
};

export default function DayScreen({ onNavigate, onOpenRules }: DayScreenProps) {
  const { state, adapter, actions, deviceMode, seatReactions } = useGameSession();

  const publicView = state.publicView;
  const privateView = state.privateView;
  const isSingleDevice = deviceMode === 'SINGLE_DEVICE';
  const isPlayerHost = state.isHost && state.hostMode === 'PLAYER_HOST';
  const myPlayerId = !isSingleDevice
    ? (state.playerId ?? privateView?.playerId ?? state.hostView?.hostPlayerId ?? null)
    : null;

  const [mode, setMode] = useState<'shared' | 'player'>('player');
  const [selectedPlayerId, setSelectedPlayerId] = useState<PlayerId | null | undefined>(undefined);
  const [selectedSingleTargets, setSelectedSingleTargets] = useState<PlayerId[]>([]);
  const [isSubmittingVote, setIsSubmittingVote] = useState(false);
  const [isSubmittingSpecial, setIsSubmittingSpecial] = useState(false);
  const [showConfirmFinalize, setShowConfirmFinalize] = useState(false);
  const [isSubmittingFinalize, setIsSubmittingFinalize] = useState(false);
  const [notice, setNotice] = useState('');
  const [audioStatus, setAudioStatus] = useState<AudioStatus>(() => audioController.getAudioStatus());
  const [voiceState, setVoiceState] = useState<VoicePlaybackState>(() =>
    audioController.getVoicePlaybackState()
  );

  useEffect(() => {
    const unsubStatus = audioController.subscribeAudioStatus((status) => {
      setAudioStatus(status);
    });
    const unsubVoice = audioController.subscribeVoiceState((nextVoiceState) => {
      setVoiceState(nextVoiceState);
    });
    return () => {
      unsubStatus();
      unsubVoice();
    };
  }, []);
  const [isPeekingRole, setIsPeekingRole] = useState(false);
  const [peekAvatarError, setPeekAvatarError] = useState(false);
  const [dismissedDousedRound, setDismissedDousedRound] = useState<number | null>(null);
  const [dismissedMutedRound, setDismissedMutedRound] = useState<number | null>(null);
  const [dismissedDelayedDeathRound, setDismissedDelayedDeathRound] = useState<number | null>(null);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [showQuickEndModal, setShowQuickEndModal] = useState(false);
  const [isQuickEnding, setIsQuickEnding] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [isLeavingRoom, setIsLeavingRoom] = useState(false);
  const [showPriestModal, setShowPriestModal] = useState(false);
  const [priestClaimedActorId, setPriestClaimedActorId] = useState<PlayerId | null>(null);
  const [priestTargetId, setPriestTargetId] = useState<PlayerId | null>(null);
  const [isSubmittingPriest, setIsSubmittingPriest] = useState(false);
  const [priestModalError, setPriestModalError] = useState('');
  const [showAlphaHowlModal, setShowAlphaHowlModal] = useState(false);
  const [isSubmittingAlphaHowl, setIsSubmittingAlphaHowl] = useState(false);
  const [alphaHowlModalError, setAlphaHowlModalError] = useState('');
  const [isProceedingNextNight, setIsProceedingNextNight] = useState(false);
  const [dismissedRevealKeys, setDismissedRevealKeys] = useState<Record<string, boolean>>({});
  const headerMenuRef = useRef<HTMLDivElement>(null);
  const peekHoldTimerRef = useRef<number | null>(null);
  const playedRevealFlipKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (peekHoldTimerRef.current !== null) {
        window.clearTimeout(peekHoldTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    playedRevealFlipKeysRef.current.clear();
  }, [publicView?.gameGeneration, publicView?.roundNumber]);

  const handleVoteRevealCardFlip = (card: VoteRevealCard, index = 0) => {
    if (!(isSingleDevice || state.isHost)) return;
    const key = `${publicView?.gameGeneration ?? 0}-${card.roundNumber}-${card.playerId}-${card.roleId}`;
    if (playedRevealFlipKeysRef.current.has(key)) return;
    playedRevealFlipKeysRef.current.add(key);

    if (index > 0) return;
    const turnKey = VOTE_REVEAL_AUDIO_KEYS[card.roleId];
    if (!turnKey) return;
    audioController.playTurnNarration(turnKey);
  };

  const phase = publicView?.phase ?? 'DAY_DISCUSS';
  const lunarView = publicView?.lunarView ?? null;
  const dayVerdict = publicView?.dayVerdict;
  const isVerdictPendingNextNight = Boolean(dayVerdict?.isPendingNextNight);
  const isHunterShotPhase = phase === 'HUNTER_SHOT';
  const isMayorSuccessionPhase = phase === 'MAYOR_SUCCESSION';
  const isLunarSeancePhase = phase === 'LUNAR_SEANCE';
  const isLastEchoMarkPhase = phase === 'LAST_ECHO_MARK';
  const isMayorElectionPhase = phase === 'DAY_MAYOR_ELECTION';
  const isRunoffPhase = phase === 'DAY_RUNOFF';
  const isRetributionPhase =
    phase === 'DAY_VOTE' &&
    lunarView?.dayVoteVariant === 'RETRIBUTION' &&
    Boolean(lunarView.retribution && lunarView.retribution.stage !== 'RESOLVED');
  const isNightmarePhase =
    phase === 'DAY_VOTE' &&
    lunarView?.dayVoteVariant === 'NIGHTMARE' &&
    Boolean(lunarView.nightmare && lunarView.nightmare.activeVoterId);
  const isSpecialInstantPhase =
    isHunterShotPhase ||
    isMayorSuccessionPhase ||
    isLunarSeancePhase ||
    isLastEchoMarkPhase ||
    isRetributionPhase ||
    isNightmarePhase;

  const players = publicView?.players ?? [];
  const livingPlayers = players.filter((p) => p.isAlive);
  const deadPlayers = players.filter((p) => !p.isAlive);
  const isPaused = publicView?.isPaused ?? false;
  const voteLocked = publicView?.voteLocked ?? false;
  const effectiveVoteLocked = isMayorElectionPhase || isRunoffPhase ? false : voteLocked;
  const serverClockOffsetMs = state.serverClockOffsetMs ?? 0;

  const fallbackSeconds = isVerdictPendingNextNight
    ? 5
    : isMayorElectionPhase
    ? 45
    : isRunoffPhase
    ? 30
    : isHunterShotPhase ||
      isMayorSuccessionPhase ||
      isLunarSeancePhase ||
      isLastEchoMarkPhase ||
      isRetributionPhase ||
      isNightmarePhase
    ? 0
    : (publicView?.settings?.dayDiscussionSeconds ?? 180);

  const remainingTime = useServerCountdown({
    deadlineAt: publicView?.deadlineAt,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds: publicView?.pausedRemainingSeconds,
    fallbackSeconds,
  });

  const syncedVoteLockRemaining = useServerCountdown({
    deadlineAt: effectiveVoteLocked ? publicView?.voteLockDeadlineAt : null,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds: publicView?.voteLockRemainingSeconds ?? 0,
    fallbackSeconds: publicView?.voteLockRemainingSeconds ?? 0,
  });
  const voteLockRemaining =
    publicView?.voteLockDeadlineAt != null
      ? syncedVoteLockRemaining
      : (publicView?.voteLockRemainingSeconds ?? 0);

  const lastVoteTally = publicView?.lastVoteTally;

  type DayExtraSkills = {
    canUseAlphaWolfHowl?: boolean;
    alphaWolfHowlUsed?: boolean;
    alphaWolfHowlLockedReason?: string | null;
    isVoteSilencedToday?: boolean;
  };
  type DayExtraPublicView = {
    alphaWolfHowlActiveToday?: boolean;
    voodooSilencedPlayerId?: PlayerId | null;
    mutedPlayerIds?: PlayerId[];
  };
  type DayExtraActions = {
    sendAlphaWolfHowl?: () => Promise<unknown>;
  };
  const extraSkills = privateView?.skills as DayExtraSkills | undefined;
  const extraPublicView = publicView as (typeof publicView & DayExtraPublicView) | null | undefined;
  const extraActions = actions as typeof actions & DayExtraActions;

  const canUseAlphaWolfHowl = Boolean(extraSkills?.canUseAlphaWolfHowl);
  const alphaWolfHowlUsed = Boolean(extraSkills?.alphaWolfHowlUsed);
  const alphaWolfHowlLockedReason = extraSkills?.alphaWolfHowlLockedReason ?? null;
  const isVoteSilencedToday = Boolean(extraSkills?.isVoteSilencedToday);
  const alphaWolfHowlActiveToday = Boolean(extraPublicView?.alphaWolfHowlActiveToday);
  const voodooSilencedPlayerId = extraPublicView?.voodooSilencedPlayerId ?? null;
  const mutedPlayerIds = extraPublicView?.mutedPlayerIds ?? [];

  const isAlphaWolfHowlPhase =
    !isSingleDevice &&
    (phase === 'DAY_DISCUSS' || phase === 'DAY_VOTE') &&
    !isPaused &&
    !isVerdictPendingNextNight &&
    !isSpecialInstantPhase;
  const showAlphaWolfHowlAction = isAlphaWolfHowlPhase && canUseAlphaWolfHowl;
  const showAlphaWolfHowlLocked =
    isAlphaWolfHowlPhase &&
    !canUseAlphaWolfHowl &&
    !alphaWolfHowlUsed &&
    Boolean(alphaWolfHowlLockedReason);
  const hasAlphaWolfMenuEntry = showAlphaWolfHowlAction || showAlphaWolfHowlLocked;
  const canShowPriestInMenu =
    !isSingleDevice &&
    phase === 'DAY_DISCUSS' &&
    !isPaused &&
    !isVerdictPendingNextNight &&
    !isSpecialInstantPhase &&
    Boolean(privateView?.skills?.canUsePriestHolyWater);

  const currentPlayerPublic = players.find((p) => p.id === state.playerId);
  const isCurrentPlayerAlive = privateView ? privateView.isAlive : (currentPlayerPublic?.isAlive ?? true);
  const currentVoteWeight = currentPlayerPublic?.voteWeight ?? 1;
  const cannotVoteReason = !isCurrentPlayerAlive
    ? 'Bạn đã chết nên không thể tham gia bỏ phiếu.'
    : isVoteSilencedToday
    ? 'Bạn đang bị Sói Trù Yểm khóa miệng và khóa quyền bỏ phiếu hôm nay.'
    : currentVoteWeight === 0
    ? 'Bạn đã mất quyền bỏ phiếu (Thằng Ngốc đã lật bài) nên chỉ có thể theo dõi.'
    : null;

  const [isConfirmingSpecialSkip, setIsConfirmingSpecialSkip] = useState(false);
  const specialSkipTarget = getSpecialPhaseSkipTarget(publicView);

  // Reset lựa chọn bỏ phiếu khi sang ngày mới, đổi phase, hoặc khi đổi người chơi ở chế độ 1 máy
  useEffect(() => {
    setSelectedPlayerId(undefined);
    setIsSubmittingVote(false);
    setIsSubmittingSpecial(false);
    setIsConfirmingSpecialSkip(false);
    setShowConfirmFinalize(false);
    setIsSubmittingFinalize(false);
    setShowPriestModal(false);
    setPriestClaimedActorId(null);
    setPriestTargetId(null);
    setPriestModalError('');
    setShowAlphaHowlModal(false);
    setAlphaHowlModalError('');
    setIsProceedingNextNight(false);
    setNotice('');
  }, [
    publicView?.roundNumber,
    publicView?.phase,
    state.playerId,
    publicView?.activeHunterPlayerId,
    specialSkipTarget?.expectedActorId,
    specialSkipTarget?.label,
  ]);

  useEffect(() => {
    if (!showHeaderMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setShowHeaderMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowHeaderMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showHeaderMenu]);

  // Reset lựa chọn bỏ phiếu khi sang ngày mới hoặc đổi phase
  useEffect(() => {
    setSelectedSingleTargets([]);
  }, [publicView?.roundNumber, publicView?.phase]);

  // Đóng thẻ xem vai khi đổi người chơi/pha hoặc mất focus
  useEffect(() => {
    setPeekAvatarError(false);
    setIsPeekingRole(false);
  }, [privateView?.roleId, privateView?.playerId, publicView?.phase, isSingleDevice]);

  useEffect(() => {
    if (!isPeekingRole) return;
    const hidePeek = () => setIsPeekingRole(false);
    const handleVisibility = () => {
      if (document.hidden) {
        hidePeek();
      }
    };
    window.addEventListener('pointerup', hidePeek);
    window.addEventListener('pointercancel', hidePeek);
    window.addEventListener('blur', hidePeek);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pointerup', hidePeek);
      window.removeEventListener('pointercancel', hidePeek);
      window.removeEventListener('blur', hidePeek);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isPeekingRole]);

  const hasVotedOnServer = !isSingleDevice && Boolean(privateView?.hasVotedCurrentPhase);
  const serverVoteTarget = privateView?.myVoteTargetId ?? null;
  const activeVoteSelection =
    selectedPlayerId !== undefined
      ? selectedPlayerId
      : hasVotedOnServer
      ? serverVoteTarget
      : undefined;
  const isUnchangedServerVote =
    hasVotedOnServer && activeVoteSelection !== undefined && activeVoteSelection === serverVoteTarget;

  const handleCastVote = async () => {
    if (
      activeVoteSelection === undefined ||
      isUnchangedServerVote ||
      isSubmittingVote ||
      effectiveVoteLocked ||
      cannotVoteReason
    ) {
      return;
    }
    if (!isSingleDevice && !state.isConnected) {
      setNotice('Mất kết nối máy chủ. Đang chờ kết nối lại...');
      return;
    }

    setIsSubmittingVote(true);
    try {
      if (isMayorElectionPhase) {
        await actions.sendMayorElect(activeVoteSelection);
      } else {
        await actions.sendDayVote(activeVoteSelection);
      }
      setSelectedPlayerId(activeVoteSelection);
      const targetName = activeVoteSelection
        ? players.find((p) => p.id === activeVoteSelection)?.name
        : 'phiếu trắng';
      setNotice(
        isMayorElectionPhase
          ? activeVoteSelection
            ? `✓ Đã bỏ phiếu bầu ${targetName} làm Trưởng làng.`
            : '✓ Đã bỏ phiếu trắng bầu Trưởng làng.'
          : activeVoteSelection
          ? `✓ Đã bỏ phiếu kín cho ${targetName}.`
          : '✓ Đã bỏ phiếu trắng.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi gửi phiếu';
      setNotice(msg);
    } finally {
      setIsSubmittingVote(false);
    }
  };

  const handleHunterShot = async (targetId: PlayerId | null) => {
    if (isSubmittingSpecial) return;
    setIsSubmittingSpecial(true);
    setNotice('');
    try {
      await actions.sendHunterShot(targetId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể thực hiện phát súng Thợ săn';
      setNotice(msg);
    } finally {
      setIsSubmittingSpecial(false);
    }
  };

  const handleMayorTransfer = async (successorId: PlayerId | null) => {
    if (isSubmittingSpecial) return;
    setIsSubmittingSpecial(true);
    setNotice('');
    try {
      await actions.sendMayorTransfer(successorId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể trao huy hiệu Trưởng làng';
      setNotice(msg);
    } finally {
      setIsSubmittingSpecial(false);
    }
  };

  const handleSeancePickQuestion = async (questionId: SeanceQuestionId) => {
    if (isSubmittingSpecial) return;
    setIsSubmittingSpecial(true);
    setNotice('');
    try {
      await actions.sendSeancePickQuestion?.(questionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể chọn câu hỏi chiêu hồn';
      setNotice(msg);
    } finally {
      setIsSubmittingSpecial(false);
    }
  };

  const handleSeanceAnswer = async (answer: 'YES' | 'NO') => {
    if (isSubmittingSpecial) return;
    setIsSubmittingSpecial(true);
    setNotice('');
    try {
      await actions.sendSeanceAnswer?.(answer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể gửi câu trả lời chiêu hồn';
      setNotice(msg);
    } finally {
      setIsSubmittingSpecial(false);
    }
  };

  const handleLastEchoSubmit = async (targetId: PlayerId | null) => {
    if (isSubmittingSpecial) return;
    setIsSubmittingSpecial(true);
    setNotice('');
    try {
      await actions.sendLastEchoTarget?.(targetId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể để lại Dấu Ấn Di Ngôn';
      setNotice(msg);
    } finally {
      setIsSubmittingSpecial(false);
    }
  };

  const maxSingleTargets =
    !isMayorElectionPhase && !isRunoffPhase && Boolean(publicView?.doubleVoteDay) ? 2 : 1;

  const handleToggleSingleTarget = (playerId: PlayerId) => {
    if (effectiveVoteLocked || isSubmittingFinalize) return;
    setSelectedSingleTargets((prev) => {
      if (prev.includes(playerId)) {
        return prev.filter((id) => id !== playerId);
      }
      if (maxSingleTargets === 1) {
        return [playerId];
      }
      if (prev.length < maxSingleTargets) {
        return [...prev, playerId];
      }
      return [prev[0], playerId];
    });
    setNotice('');
  };

  const buildSingleDeviceTallies = (targets: PlayerId[]): Record<PlayerId, number> => {
    if (targets.length === 0) return {};
    const maxPenalty = Object.values(todayPenaltyVotes).reduce(
      (maxVal, count) => Math.max(maxVal, count),
      0
    );
    const primaryWeight = Math.max(2, livingPlayers.length + maxPenalty + 2);
    if (targets.length === 1) {
      return { [targets[0]]: primaryWeight };
    }
    return {
      [targets[0]]: primaryWeight,
      [targets[1]]: Math.max(1, primaryWeight - 1),
    };
  };

  const handleConfirmFinalizeVote = async (overrideSkip = false) => {
    if (isSubmittingFinalize) return;
    setIsSubmittingFinalize(true);
    setNotice('');
    try {
      if (isSingleDevice && adapter.submitPublicHandVotes) {
        const targetsToSubmit = overrideSkip ? [] : selectedSingleTargets;
        await adapter.submitPublicHandVotes(buildSingleDeviceTallies(targetsToSubmit));
      } else {
        await actions.finalizePublicVote();
      }
      setShowConfirmFinalize(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể chốt kết quả lúc này';
      setNotice(msg);
      setShowConfirmFinalize(false);
    } finally {
      setIsSubmittingFinalize(false);
    }
  };

  const handleProceedToNextNight = async () => {
    if (isProceedingNextNight) return;
    setIsProceedingNextNight(true);
    setNotice('');
    try {
      await actions.proceedToNextNight?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể chuyển sang đêm tiếp theo';
      setNotice(msg);
      setIsProceedingNextNight(false);
    }
  };

  const handleRevealAndEnd = async () => {
    if (isQuickEnding) return;
    setIsQuickEnding(true);
    setNotice('');
    try {
      await actions.endGameToSummary?.();
      setShowQuickEndModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể kết thúc ván lúc này';
      setNotice(msg);
    } finally {
      setIsQuickEnding(false);
    }
  };

  const handleAbortToLobby = async () => {
    if (isQuickEnding) return;
    setIsQuickEnding(true);
    setNotice('');
    try {
      await actions.abortGameToLobby?.();
      setShowQuickEndModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đưa cả bàn về phòng chờ';
      setNotice(msg);
    } finally {
      setIsQuickEnding(false);
    }
  };

  const neighborsFurySet = new Set(lunarView?.neighborsFuryPlayerIds ?? []);
  const todayPenaltyVotes = lunarView?.todayPenaltyVotes ?? {};
  const circularPlayers: CircularSeatPlayer[] = players.map((player) => ({
    id: player.id,
    name: player.name,
    seatIndex: player.seatIndex,
    isAlive: player.isAlive,
    isMayor: player.isMayor,
    voteWeight: player.voteWeight,
    isFury: neighborsFurySet.has(player.id),
    penaltyVotes: todayPenaltyVotes[player.id] ?? 0,
  }));

  const showMultiDeviceVoteDock =
    !isSingleDevice &&
    mode === 'player' &&
    !isSpecialInstantPhase &&
    !isVerdictPendingNextNight &&
    !cannotVoteReason;

  const showSingleDeviceFinalizeDock =
    isSingleDevice &&
    state.isHost &&
    !isSpecialInstantPhase &&
    !isVerdictPendingNextNight;

  const hasPinnedVoteDock = showMultiDeviceVoteDock || showSingleDeviceFinalizeDock;

  const getMoonCategoryBadge = (category: LunarEventCategory): { iconName: 'moon' | 'candle'; label: string } => {
    switch (category) {
      case 'FULL_MOON':
        return { iconName: 'moon', label: 'Trăng Tròn' };
      case 'CRESCENT':
        return { iconName: 'moon', label: 'Trăng Lưỡi Liềm' };
      case 'NEW_MOON':
        return { iconName: 'moon', label: 'Trăng Non' };
      case 'SPIRITISM':
      default:
        return { iconName: 'candle', label: 'Thuật Chiêu Hồn' };
    }
  };

  const singleVoteSummary = (() => {
    const pickedPlayers = selectedSingleTargets
      .map((id) => players.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p && p.isAlive));

    const leaderText =
      pickedPlayers.length === 0
        ? 'Bỏ qua / Không chọn ai'
        : `Đã chọn: ${pickedPlayers.map((p) => `#${getDisplaySeatNumber(p.seatIndex, players)} ${p.name}`).join(' & ')}`;

    return { pickedPlayers, leaderText };
  })();

  const isUrgent = remainingTime <= 30;
  const baseDiscussSec = lunarView?.flashTrialActiveToday
    ? 90
    : (publicView?.settings?.dayDiscussionSeconds ?? 180);
  const progressMax = isMayorElectionPhase
    ? 45
    : isRunoffPhase
    ? 30
    : baseDiscussSec + (publicView?.extensionsUsed ?? 0) * 30;
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset =
    circumference - (Math.min(remainingTime, progressMax) / progressMax) * circumference;

  const handlePeekStart = () => {
    if (peekHoldTimerRef.current !== null) {
      window.clearTimeout(peekHoldTimerRef.current);
    }
    peekHoldTimerRef.current = window.setTimeout(() => {
      peekHoldTimerRef.current = null;
      setIsPeekingRole(true);
    }, 200);
  };

  const handlePeekEnd = () => {
    if (peekHoldTimerRef.current !== null) {
      window.clearTimeout(peekHoldTimerRef.current);
      peekHoldTimerRef.current = null;
    }
    setIsPeekingRole(false);
  };

  return (
    <main className={`day-screen app-page ${hasPinnedVoteDock ? 'has-vote-dock' : ''} ${isPlayerHost ? 'has-host-bar' : ''}`}>
      {/* Compact Host Bar cho Host kiêm Người chơi */}
      {isPlayerHost && <CompactHostControlBar onNavigate={onNavigate} />}

      <header className="screen-header day-header">
        <div className="phase-label">
          <span>
            NGÀY {publicView?.roundNumber || 1}
            {isHunterShotPhase
              ? ' · PHÁT SÚNG THỢ SĂN'
              : isMayorSuccessionPhase
              ? ' · CHỌN TRƯỞNG LÀNG KẾ NHIỆM'
              : isLunarSeancePhase
              ? ' · THUẬT CHIÊU HỒN'
              : isLastEchoMarkPhase
              ? ' · LỜI TRĂNG TRỐI'
              : isMayorElectionPhase
              ? ' · BẦU TRƯỞNG LÀNG'
              : isRunoffPhase
              ? ' · BỎ PHIẾU LẠI'
              : ''}
          </span>
        </div>

        <div className="day-header-actions">
          {!isSingleDevice && privateView?.roleId && (
            <button
              type="button"
              className={`day-role-peek-pill day-header-peek-btn ${isPeekingRole ? 'is-peeking' : ''}`}
              aria-pressed={isPeekingRole}
              aria-expanded={isPeekingRole}
              aria-label="Giữ để xem vai trò bí mật của bạn"
              onPointerDown={(e) => {
                if (e.button !== undefined && e.button !== 0) return;
                handlePeekStart();
              }}
              onPointerUp={handlePeekEnd}
              onPointerLeave={handlePeekEnd}
              onPointerCancel={handlePeekEnd}
              onBlur={handlePeekEnd}
              onKeyDown={(e) => {
                if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                  e.preventDefault();
                  setIsPeekingRole(true);
                }
              }}
              onKeyUp={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault();
                  setIsPeekingRole(false);
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span aria-hidden="true"><GameIcon name="eye" size={14} /></span>
              <span>{isPeekingRole ? 'Ẩn vai' : 'Xem vai'}</span>
            </button>
          )}
          {!isSingleDevice && (
            <nav aria-label="Chế độ xem ban ngày" className="day-mode-switch">
              <button
                type="button"
                aria-pressed={mode === 'player'}
                onClick={() => setMode('player')}
                className={mode === 'player' ? 'day-mode-active' : ''}
              >
                BỎ PHIẾU
              </button>
              <button
                type="button"
                aria-pressed={mode === 'shared'}
                onClick={() => setMode('shared')}
                className={mode === 'shared' ? 'day-mode-active' : ''}
              >
                BÀN CHƠI
              </button>
            </nav>
          )}
          <button
            type="button"
            className="day-rules-button"
            onClick={() => onOpenRules?.('roles')}
            title="Tra cứu luật làng và vai trò"
          >
            <span className="day-rules-label-full">Luật &amp; Vai trò</span>
            <span className="day-rules-label-short">Luật</span>
          </button>
          {!isSingleDevice && !state.isHost && (
            <>
              <button
                type="button"
                className={`day-voice-mute-btn is-stealth ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
                aria-pressed={voiceState.isVoiceMuted}
                aria-label={voiceState.isVoiceMuted ? 'Bật giọng đọc Quản trò' : 'Tắt giọng đọc Quản trò'}
                title={
                  voiceState.isVoiceMuted
                    ? 'Đang tắt giọng đọc Quản trò · Bấm để bật lại'
                    : 'Tắt riêng giọng đọc Quản trò'
                }
                onClick={() => {
                  void audioController.unlockAudio();
                  audioController.toggleVoiceMute();
                }}
              >
                <GameIcon name={voiceState.isVoiceMuted ? 'micOff' : 'mic'} size={14} />
                <span className="day-voice-label">{voiceState.isVoiceMuted ? 'Giọng: TẮT' : 'Giọng: BẬT'}</span>
              </button>
              {!voiceState.isVoiceMuted && audioStatus !== 'unlocked' && (
                <button
                  type="button"
                  className="day-voice-mute-btn is-stealth"
                  onClick={() => {
                    void audioController.unlockAudio();
                  }}
                  aria-label="Kích hoạt loa Quản trò"
                  title="Trình duyệt đang chặn âm thanh · Bấm để kích hoạt loa"
                >
                  <GameIcon name="volumeOn" size={14} />
                  <span>Bật loa</span>
                </button>
              )}
              <div className="day-more-menu-wrap" ref={headerMenuRef}>
                <button
                  type="button"
                  className="day-more-menu-btn is-stealth"
                  aria-haspopup="menu"
                  aria-expanded={showHeaderMenu}
                  aria-label="Tùy chọn người chơi"
                  onClick={() => setShowHeaderMenu((prev) => !prev)}
                >
                  ⋮
                </button>
                {showHeaderMenu && (
                  <>
                    <button
                      type="button"
                      className="day-more-backdrop"
                      aria-label="Đóng tùy chọn"
                      onClick={() => setShowHeaderMenu(false)}
                    />
                    <div className="day-more-dropdown" role="menu">
                      <div className="day-more-sheet-head">
                        <span>Tùy chọn</span>
                        <button
                          type="button"
                          className="day-more-sheet-close"
                          onClick={() => setShowHeaderMenu(false)}
                          aria-label="Đóng"
                        >
                          ×
                        </button>
                      </div>
                      {canShowPriestInMenu && (
                        <button
                          type="button"
                          role="menuitem"
                          className="day-more-dropdown-item"
                          onClick={() => {
                            setShowHeaderMenu(false);
                            setPriestClaimedActorId(null);
                            setPriestTargetId(null);
                            setPriestModalError('');
                            setShowPriestModal(true);
                          }}
                        >
                          <GameIcon name="flask" size={14} /> Tạt Nước Thánh (Mục sư · 1 lần)
                        </button>
                      )}
                      {showAlphaWolfHowlAction && (
                        <button
                          type="button"
                          role="menuitem"
                          className="day-more-dropdown-item"
                          onClick={() => {
                            setShowHeaderMenu(false);
                            setAlphaHowlModalError('');
                            setShowAlphaHowlModal(true);
                          }}
                        >
                          <GameIcon name="wolf" size={14} /> Hú gọi bầy (Sói Đầu Đàn · x2 phiếu Sói)
                        </button>
                      )}
                      {showAlphaWolfHowlLocked && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled
                          className="day-more-dropdown-item"
                          style={{ opacity: 0.58, cursor: 'not-allowed' }}
                          title={alphaWolfHowlLockedReason ?? undefined}
                        >
                          <GameIcon name="wolf" size={14} /> Hú gọi bầy ({alphaWolfHowlLockedReason})
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        className="day-more-dropdown-item is-danger"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setShowLeaveModal(true);
                        }}
                      >
                        Rời phòng...
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
          {isPlayerHost && (canShowPriestInMenu || hasAlphaWolfMenuEntry) && (
            <div className="day-more-menu-wrap" ref={headerMenuRef}>
              <button
                type="button"
                className="day-more-menu-btn is-stealth"
                aria-haspopup="menu"
                aria-expanded={showHeaderMenu}
                aria-label="Kỹ năng bí mật"
                onClick={() => setShowHeaderMenu((prev) => !prev)}
              >
                ⋮
              </button>
              {showHeaderMenu && (
                <>
                  <button
                    type="button"
                    className="day-more-backdrop"
                    aria-label="Đóng tùy chọn"
                    onClick={() => setShowHeaderMenu(false)}
                  />
                  <div className="day-more-dropdown" role="menu">
                    {canShowPriestInMenu && (
                      <button
                        type="button"
                        role="menuitem"
                        className="day-more-dropdown-item"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setPriestClaimedActorId(null);
                          setPriestTargetId(null);
                          setPriestModalError('');
                          setShowPriestModal(true);
                        }}
                      >
                        <GameIcon name="flask" size={14} /> Tạt Nước Thánh (Mục sư · 1 lần)
                      </button>
                    )}
                    {showAlphaWolfHowlAction && (
                      <button
                        type="button"
                        role="menuitem"
                        className="day-more-dropdown-item"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setAlphaHowlModalError('');
                          setShowAlphaHowlModal(true);
                        }}
                      >
                        <GameIcon name="wolf" size={14} /> Hú gọi bầy (Sói Đầu Đàn · x2 phiếu Sói)
                      </button>
                    )}
                    {showAlphaWolfHowlLocked && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled
                        className="day-more-dropdown-item"
                        style={{ opacity: 0.58, cursor: 'not-allowed' }}
                        title={alphaWolfHowlLockedReason ?? undefined}
                      >
                        <GameIcon name="wolf" size={14} /> Hú gọi bầy ({alphaWolfHowlLockedReason})
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {isSingleDevice && state.isHost && (
            <>
              <SpeakerAmplifierControl variant="header" allowTestSample={true} />
              <button
                type="button"
                className={`day-pause-btn ${isPaused ? 'is-paused' : ''}`}
                aria-pressed={isPaused}
                aria-label={isPaused ? 'Tiếp tục ván đấu' : 'Tạm dừng ván đấu'}
                title={isPaused ? 'Tiếp tục ván đấu' : 'Tạm dừng ván đấu'}
                onClick={() => {
                  if (isPaused) {
                    void actions.hostResume();
                  } else {
                    void actions.hostPause();
                  }
                }}
              >
                <GameIcon name={isPaused ? 'play' : 'pause'} size={14} />
                <span className="day-pause-label">{isPaused ? 'Tiếp tục' : 'Tạm dừng'}</span>
              </button>
              <button
                type="button"
                className={`day-voice-mute-btn ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
                aria-pressed={voiceState.isVoiceMuted}
                aria-label={voiceState.isVoiceMuted ? 'Bật giọng đọc Quản trò' : 'Tắt giọng đọc Quản trò'}
                title={
                  voiceState.isVoiceMuted
                    ? 'Đang tắt giọng đọc Quản trò · Bấm để bật lại'
                    : 'Tắt riêng giọng đọc Quản trò'
                }
                onClick={() => audioController.toggleVoiceMute()}
              >
                <GameIcon name={voiceState.isVoiceMuted ? 'micOff' : 'mic'} size={14} />
                <span className="day-voice-label">{voiceState.isVoiceMuted ? 'Giọng: TẮT' : 'Giọng: BẬT'}</span>
              </button>
              <div className="day-more-menu-wrap" ref={headerMenuRef}>
                <button
                  type="button"
                  className="day-more-menu-btn"
                  aria-haspopup="menu"
                  aria-expanded={showHeaderMenu}
                  aria-label="Tùy chọn quản trò"
                  onClick={() => setShowHeaderMenu((prev) => !prev)}
                >
                  ⋮
                </button>
                {showHeaderMenu && (
                  <>
                    <button
                      type="button"
                      className="day-more-backdrop"
                      aria-label="Đóng tùy chọn quản trò"
                      onClick={() => setShowHeaderMenu(false)}
                    />
                    <div className="day-more-dropdown" role="menu">
                      <div className="day-more-sheet-head">
                        <span>Tùy chọn quản trò</span>
                        <button
                          type="button"
                          className="day-more-sheet-close"
                          onClick={() => setShowHeaderMenu(false)}
                          aria-label="Đóng"
                        >
                          ×
                        </button>
                      </div>
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={voiceState.muteDayVoice}
                        className="day-more-dropdown-item"
                        onClick={() => audioController.setMuteDayVoice(!voiceState.muteDayVoice)}
                      >
                        <span>{voiceState.muteDayVoice ? '✓ ' : ''}Tắt đọc ban ngày</span>
                      </button>
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={voiceState.muteWhenPaused}
                        className="day-more-dropdown-item"
                        onClick={() => audioController.setMuteWhenPaused(!voiceState.muteWhenPaused)}
                      >
                        <span>{voiceState.muteWhenPaused ? '✓ ' : ''}Tự im khi Pause</span>
                      </button>
                      {!isSingleDevice &&
                        phase === 'DAY_DISCUSS' &&
                        !isPaused &&
                        !isVerdictPendingNextNight &&
                        !isSpecialInstantPhase &&
                        Boolean(privateView?.skills?.canUsePriestHolyWater) && (
                          <button
                            type="button"
                            role="menuitem"
                            className="day-more-dropdown-item"
                            onClick={() => {
                              setShowHeaderMenu(false);
                              setPriestClaimedActorId(null);
                              setPriestTargetId(null);
                              setPriestModalError('');
                              setShowPriestModal(true);
                            }}
                          >
                            <GameIcon name="flask" size={14} /> Tạt Nước Thánh (Mục sư · 1 lần)
                          </button>
                        )}
                      <button
                        type="button"
                        role="menuitem"
                        className="day-more-dropdown-item is-danger"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          setShowQuickEndModal(true);
                        }}
                      >
                        Kết thúc ván...
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {!isSingleDevice && (!state.isConnected || state.error) && (
        <div
          className="day-event-banner"
          role={state.error ? 'alert' : 'status'}
          style={{
            borderLeft: `4px solid ${state.error ? '#dc2626' : '#f59e0b'}`,
            background: state.error ? '#2d1515' : '#261e12',
            color: state.error ? '#fca5a5' : '#fde68a',
            margin: '8px 0 0',
          }}
        >
          <div className="banner-text">
            <strong>{state.error ? 'Lỗi kết nối' : state.isConnecting ? 'Đang kết nối lại' : 'Mất kết nối'}</strong>
            <span>
              {state.error
                ? state.error.message
                : state.isConnecting
                ? 'Đang kết nối lại máy chủ...'
                : 'Mất kết nối máy chủ. Thao tác bỏ phiếu tạm khóa cho đến khi kết nối lại.'}
            </span>
          </div>
        </div>
      )}

      <div
        className={`day-main ${
          isSingleDevice && !isVerdictPendingNextNight && !isSpecialInstantPhase
            ? 'is-desktop-split'
            : ''
        }`}
      >
        {(!isVerdictPendingNextNight && !isSpecialInstantPhase) && (
        <div className="day-col-status">
        {/* Banner công khai Sói Đầu Đàn cất tiếng hú */}
        {alphaWolfHowlActiveToday && (
          <div
            className="day-event-banner alpha-wolf-howl-banner"
            role="status"
            style={{
              border: '1px solid rgba(220, 38, 38, 0.55)',
              borderLeft: '4px solid #dc2626',
              background: 'rgba(127, 29, 29, 0.34)',
              color: '#fecaca',
            }}
          >
            <div className="banner-text">
              <strong>
                🐺 Sói Đầu Đàn đã cất tiếng hú — Phiếu bầu của toàn bộ bầy Sói hôm nay được nhân đôi (ẩn tên người bầu).
              </strong>
            </div>
          </div>
        )}

        {/* Khối 1: Đồng hồ & 1 dòng thông báo sáng duy nhất */}
        {!isVerdictPendingNextNight && (
          <section className={`day-clock-card ${isUrgent ? 'is-urgent' : ''}`}>
            <span className="eyebrow">THỜI GIAN THẢO LUẬN</span>

            <div className="day-clock-graphic">
              <svg className="timer-svg" viewBox="0 0 160 160">
                <circle
                  cx="80"
                  cy="80"
                  r={radius}
                  className="timer-ring-bg"
                  strokeWidth="6"
                  fill="none"
                />
                <circle
                  cx="80"
                  cy="80"
                  r={radius}
                  className={`timer-ring-progress ${isUrgent ? 'urgent-ring' : ''}`}
                  strokeWidth="6"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              <div className="clock-digits-wrap">
                <div className="day-clock" aria-live="off">{formatTime(remainingTime)}</div>
                <span className="clock-status-tag">
                  {isPaused ? 'TẠM DỪNG' : isUrgent ? 'SẮP HẾT GIỜ' : 'ĐANG THẢO LUẬN'}
                </span>
              </div>
            </div>

            {/* Điều khiển cho Host (1 nút = 1 vị trí: ẩn Tạm dừng nếu đã có ở header Single-Device hoặc CompactHostControlBar; ẩn +30s nếu PLAYER_HOST đã có ở CompactHostControlBar) */}
            {state.isHost && (
              (() => {
                const showPauseUnderClock = !isSingleDevice && !isPlayerHost;
                const showExtendUnderClock = !isPlayerHost && (publicView?.extensionsUsed ?? 0) < 2;
                if (!showPauseUnderClock && !showExtendUnderClock) return null;
                return (
                  <div className="day-timer-actions">
                    {showPauseUnderClock && (
                      <button
                        type="button"
                        className="action-btn-pause"
                        onClick={() => (isPaused ? actions.hostResume() : actions.hostPause())}
                      >
                        <span>{isPaused ? 'Tiếp tục' : 'Tạm dừng'}</span>
                      </button>
                    )}
                    {showExtendUnderClock && (
                      <button
                        type="button"
                        className="action-btn-extend"
                        onClick={() => actions.hostExtendTime()}
                      >
                        <span>+30s</span>
                      </button>
                    )}
                  </div>
                );
              })()
            )}

            {/* Nút kích hoạt kỹ năng ban ngày: Mục Sư tạt Nước Thánh (1 máy hiện công khai; Nhiều máy ẩn vào menu ⋮ để chống lộ vai) */}
            {isSingleDevice &&
              phase === 'DAY_DISCUSS' &&
              !isPaused &&
              !isVerdictPendingNextNight &&
              !isSpecialInstantPhase &&
              Boolean(publicView?.hasPriestInGame) &&
              !publicView?.priestUsed && (
                <div className="day-priest-action-bar">
                  <button
                    type="button"
                    className="day-priest-trigger-btn"
                    onClick={() => {
                      setPriestClaimedActorId(null);
                      setPriestTargetId(null);
                      setPriestModalError('');
                      setShowPriestModal(true);
                    }}
                  >
                    <span aria-hidden="true"><GameIcon name="flask" size={14} /></span>
                    <span>Nước Thánh (Mục sư)</span>
                  </button>
                </div>
              )}

            {/* 1 dòng thông báo sáng duy nhất — chỉ đọc DAWN_SUMMARY từ morningAnnouncements */}
            {!isSpecialInstantPhase && (
              <p className="day-single-morning-line" aria-live="polite">
                {publicView?.morningAnnouncements?.find((m) => m.actionType === 'DAWN_SUMMARY')
                  ?.text ?? 'Đêm qua bình yên.'}
              </p>
            )}

            {/* Nhắc nhở cố định khi ván có Sói nguyền (không lộ sống/chết hay đã dùng phép) */}
            {publicView?.hasAccursedWolfInGame === true &&
              (phase === 'DAY_DISCUSS' || phase === 'DAY_MAYOR_ELECTION') && (
                <p className="day-single-morning-line day-accursed-reminder" role="status">
                  Xem lại vai của bạn mỗi sáng nhé.
                </p>
              )}
          </section>
        )}

        {/* Banner công khai sự kiện Nước Thánh (Mục sư) */}
        {(publicView?.publicTimeline ?? [])
          .filter((ev) => ev.actionType === 'HOLY_WATER')
          .map((ev) => (
            <div key={ev.id} className="day-event-banner holy-water-banner" role="status">
              <div className="banner-text">
                <strong>Nước Thánh (Mục sư)</strong>
                <span>{ev.text}</span>
              </div>
            </div>
          ))}

        {/* Banner Gấu gầm (Bear Tamer) - chỉ hiển thị khi gấu thực sự gầm để không lộ cái chết */}
        {publicView?.bearGrowled === true && (
          <div className="day-event-banner bear-growled" role="status">
            <div className="banner-text">
              <strong>Gấu đã gầm</strong>
              <span>Có Ma Sói ngồi cạnh người thuần gấu.</span>
            </div>
          </div>
        )}

        {/* Banner Hoàng tử / Thằng ngốc đã lật bài */}
        {(() => {
          const revealCards = publicView?.voteRevealCards ?? [];
          const princeReveal = revealCards.find((c) => c.roleId === 'prince');
          const idiotReveal = revealCards.find((c) => c.roleId === 'village_idiot');
          return (
            <>
              {(princeReveal || publicView?.princeRevealed) && (
                <div className="day-event-banner prince-revealed" role="status">
                  <span className="banner-icon" aria-hidden="true">
                    <GameIcon name="crown" size={18} />
                  </span>
                  <div className="banner-text">
                    <strong>
                      {princeReveal
                        ? `Hoàng tử lộ diện (#${getDisplaySeatNumber(princeReveal.seatIndex, players)} ${princeReveal.playerName})`
                        : 'Hoàng tử lộ diện'}
                    </strong>
                    <span>Án treo cổ bị hủy bỏ — Giữ nguyên quyền bỏ phiếu.</span>
                  </div>
                </div>
              )}
              {idiotReveal && (
                <div className="day-event-banner idiot-revealed" role="status">
                  <span className="banner-icon" aria-hidden="true">
                    <GameIcon name="alert" size={18} />
                  </span>
                  <div className="banner-text">
                    <strong>
                      Thằng ngốc lộ diện (#{idiotReveal.seatIndex} {idiotReveal.playerName})
                    </strong>
                    <span>Thoát chết nhưng mất quyền bỏ phiếu vĩnh viễn.</span>
                  </div>
                </div>
              )}
            </>
          );
        })()}

        {/* Banner Người bị phù phép câm lặng (Spellcaster) */}
        {(() => {
          const spellcasterMutedIds = Array.from(
            new Set([
              ...(publicView?.mutedPlayerId ? [publicView.mutedPlayerId] : []),
              ...mutedPlayerIds,
            ])
          ).filter((id) => id !== voodooSilencedPlayerId);
          return spellcasterMutedIds.map((mutedId) => {
            const mutedPlayer = players.find((p) => p.id === mutedId);
            if (!mutedPlayer || !mutedPlayer.isAlive) return null;
            return (
              <div
                key={`spell-mute-${mutedId}`}
                className="day-event-banner muted-player-banner"
                role="status"
                style={{ borderLeft: '4px solid #ef4444' }}
              >
                <div className="banner-text">
                  <strong>Cấm nói hôm nay</strong>
                  <span>#{mutedPlayer.seatIndex} {mutedPlayer.name} không được phát biểu.</span>
                </div>
              </div>
            );
          });
        })()}

        {/* Banner Người bị Sói Trù Yểm khóa miệng & khóa quyền bỏ phiếu */}
        {voodooSilencedPlayerId && (() => {
          const voodooPlayer = players.find((p) => p.id === voodooSilencedPlayerId);
          if (!voodooPlayer || !voodooPlayer.isAlive) return null;
          return (
            <div
              className="day-event-banner voodoo-silenced-banner"
              role="status"
              style={{
                borderLeft: '4px solid #be185d',
                background: 'rgba(107, 34, 72, 0.28)',
                color: '#fbcfe8',
              }}
            >
              <div className="banner-text">
                <strong>🪡 Bị Sói Trù Yểm hôm nay</strong>
                <span>
                  #{voodooPlayer.seatIndex} {voodooPlayer.name} bị khóa miệng và mất quyền bỏ phiếu hôm nay.
                </span>
              </div>
            </div>
          );
        })()}

        {/* Banner Kẻ phá rối kích hoạt treo cổ 2 người (Troublemaker) */}
        {publicView?.doubleVoteDay && (
          <div className="day-event-banner double-vote-banner" role="status" style={{ borderLeft: '4px solid #eab308' }}>
            <div className="banner-text">
              <strong>Treo cổ 2 người</strong>
              <span>Làng sẽ treo cổ 2 người nhiều phiếu nhất.</span>
            </div>
          </div>
        )}

        {/* Cảnh báo riêng cho người bị câm / bị trù yểm (chỉ hiện ở Multi-device, có nút ẩn để tránh người ngồi cạnh nhìn thấy) */}
        {!isSingleDevice &&
          (privateView?.skills?.isMuted ||
            isVoteSilencedToday ||
            state.playerId === publicView?.mutedPlayerId ||
            state.playerId === voodooSilencedPlayerId) &&
          dismissedMutedRound !== (publicView?.roundNumber ?? 1) && (
            <div
              className="personal-mute-warning"
              role="alert"
              style={{
                background: '#2d1515',
                border: '1px solid #dc2626',
                borderRadius: 8,
                padding: 12,
                margin: '8px 0',
                color: '#fca5a5',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <strong>
                  {isVoteSilencedToday || state.playerId === voodooSilencedPlayerId
                    ? 'Bạn đang bị Sói Trù Yểm khóa miệng & khóa phiếu'
                    : 'Bạn đang bị cấm nói'}
                </strong>
                <button
                  type="button"
                  onClick={() => setDismissedMutedRound(publicView?.roundNumber ?? 1)}
                  style={{
                    minHeight: 28,
                    padding: '2px 10px',
                    borderRadius: 999,
                    border: '1px solid rgba(252, 165, 165, 0.45)',
                    background: 'rgba(0, 0, 0, 0.25)',
                    color: '#fecaca',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Ẩn
                </button>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 13 }}>
                {isVoteSilencedToday || state.playerId === voodooSilencedPlayerId
                  ? 'Bạn đang bị Sói Trù Yểm khóa miệng và khóa quyền bỏ phiếu hôm nay.'
                  : 'Không được phát biểu, vẫn được bỏ phiếu.'}
              </p>
            </div>
          )}

        {/* Cảnh báo riêng cho người bị tẩm dầu (có nút ẩn để tránh người ngồi cạnh nhìn thấy) */}
        {!isSingleDevice &&
          privateView?.skills?.isDoused &&
          isCurrentPlayerAlive &&
          dismissedDousedRound !== (publicView?.roundNumber ?? 1) && (
            <div className="personal-doused-warning" role="alert">
              <div className="personal-doused-head">
                <strong>🔥 Bạn đang bị tẩm dầu</strong>
                <button
                  type="button"
                  className="personal-doused-dismiss"
                  onClick={() => setDismissedDousedRound(publicView?.roundNumber ?? 1)}
                >
                  Ẩn
                </button>
              </div>
              <p>
                Kẻ phóng hỏa có thể châm lửa thiêu rụi bạn vào đêm bất kỳ. (Vẫn xem lại được trong thẻ Giữ để xem vai).
              </p>
            </div>
          )}

        {/* Cảnh báo riêng cho nạn nhân Hóa Công Tán / Dưỡng Hồn Đan (chỉ hiện trong DAY_DISCUSS kèm nút ẩn tránh lộ màn hình) */}
        {(() => {
          const delayedDeathWarning = (
            privateView?.skills as { delayedDeathWarning?: string | null } | undefined
          )?.delayedDeathWarning;
          if (
            isSingleDevice ||
            phase !== 'DAY_DISCUSS' ||
            !isCurrentPlayerAlive ||
            !delayedDeathWarning ||
            dismissedDelayedDeathRound === (publicView?.roundNumber ?? 1)
          ) {
            return null;
          }
          const isPoison = delayedDeathWarning === 'ALCHEMIST_POISON';
          const isSustained = delayedDeathWarning === 'SUSTAINED_FATAL';
          if (!isPoison && !isSustained) return null;
          return (
            <div
              className="personal-delayed-death-warning"
              role="alert"
              style={{
                background: isPoison ? '#2d1515' : '#261e12',
                border: isPoison ? '1px solid #dc2626' : '1px solid #d97706',
                borderRadius: 8,
                padding: 12,
                margin: '8px 0',
                color: isPoison ? '#fca5a5' : '#fde68a',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <strong>
                  {isPoison
                    ? '⚠️ Bạn đã trúng Hóa Công Tán — bạn sẽ gục ngã ngay trước giờ bỏ phiếu hôm nay!'
                    : '⚠️ Bạn đang hấp hối nhờ Dưỡng Hồn Đan — bạn sẽ rời ván ngay trước giờ bỏ phiếu hôm nay!'}
                </strong>
                <button
                  type="button"
                  onClick={() => setDismissedDelayedDeathRound(publicView?.roundNumber ?? 1)}
                  style={{
                    minHeight: 28,
                    padding: '2px 10px',
                    borderRadius: 999,
                    border: isPoison
                      ? '1px solid rgba(252, 165, 165, 0.45)'
                      : '1px solid rgba(253, 230, 138, 0.45)',
                    background: 'rgba(0, 0, 0, 0.25)',
                    color: isPoison ? '#fecaca' : '#fef3c7',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Ẩn
                </button>
              </div>
            </div>
          );
        })()}

        {/* Thẻ Sự Kiện Tuần Trăng */}
        {lunarView?.currentDayEvent && (() => {
          const ev = lunarView.currentDayEvent;
          const badge = getMoonCategoryBadge(ev.category);
          return (
            <section className={`lunar-event-card category-${ev.category.toLowerCase()}`} aria-live="polite">
              <div className="lunar-event-header">
                <span className="lunar-category-badge">
                  <span aria-hidden="true"><GameIcon name={badge.iconName} size={14} /></span>
                  <span>{badge.label}</span>
                </span>
              </div>
              <strong className="lunar-event-title">{ev.titleVi}</strong>
              <p className="lunar-event-summary">{ev.summaryVi}</p>
              {ev.detailLineVi && ev.detailLineVi !== ev.summaryVi && (
                <p className="lunar-event-detail">{ev.detailLineVi}</p>
              )}
            </section>
          );
        })()}

        {/* Pill Lời Trăng Trối */}
        {lunarView?.lastEchoPermanentActive && (
          <div className="lunar-last-echo-pill" role="status">
            <span aria-hidden="true"><GameIcon name="moon" size={14} /></span>
            <span>Lời Trăng Trối đang hiệu lực</span>
          </div>
        )}

        </div>
        )}

        <div className="day-col-action">
        {/* Khối 3 (khi đã chốt): Thẻ Kết quả duy nhất + Nút Sang Đêm tiếp theo */}
        {isVerdictPendingNextNight && dayVerdict && (
          <section className="day-verdict-card" aria-live="polite">
            <span className="day-verdict-eyebrow">KẾT QUẢ NGÀY {publicView?.roundNumber || 1}</span>
            <h2 className="day-verdict-headline">{dayVerdict.headline}</h2>
            {dayVerdict.reveals && dayVerdict.reveals.length > 0 && (
              <div className="vote-reveal-cards-grid">
                {dayVerdict.reveals.map((card, idx) => (
                  <VoteRevealFlipCard
                    key={`${card.playerId}-${card.roleId}`}
                    card={card}
                    flipDelayMs={320 + idx * 240}
                    onFlip={(flippedCard) => handleVoteRevealCardFlip(flippedCard, idx)}
                  />
                ))}
              </div>
            )}
            {dayVerdict.detail && <p className="day-verdict-detail">{dayVerdict.detail}</p>}
            {lastVoteTally && (
              <div className="day-verdict-tally" aria-label="Tóm tắt phiếu bầu">
                {Object.entries(lastVoteTally.tallies).map(([pId, count]) => {
                  const p = players.find((pl) => pl.id === pId);
                  return (
                    <span key={pId} className="day-verdict-tally-chip">
                      #{p?.seatIndex ?? '?'} {p?.name ?? pId}: <b>{count}</b>
                    </span>
                  );
                })}
                {lastVoteTally.abstainCount > 0 && (
                  <span className="day-verdict-tally-chip is-abstain">
                    Trắng: <b>{lastVoteTally.abstainCount}</b>
                  </span>
                )}
              </div>
            )}
            {!isSingleDevice && (
              <p className="day-verdict-detail">
                {publicView?.isPaused
                  ? 'Đã tạm dừng trước khi vào Đêm.'
                  : remainingTime > 0
                    ? `Tự động vào Đêm ${(publicView?.roundNumber || 1) + 1} sau ${remainingTime}s`
                    : `Đang chuyển sang Đêm ${(publicView?.roundNumber || 1) + 1}...`}
              </p>
            )}
            {(isSingleDevice || state.isHost) && (
              <button
                type="button"
                className="day-verdict-next-btn"
                disabled={isProceedingNextNight}
                onClick={() => void handleProceedToNextNight()}
              >
                {isProceedingNextNight
                  ? 'Đang chuyển...'
                  : `Sang Đêm ${(publicView?.roundNumber || 1) + 1}`}
              </button>
            )}
            {notice && <p role="status" className="vote-notice">{notice}</p>}
          </section>
        )}

        {/* Kết quả biểu quyết gần nhất (chỉ hiện ở Multi-device khi chưa pending verdict) */}
        {!isSingleDevice && !isVerdictPendingNextNight && lastVoteTally && (
          <section className="last-tally-card">
            <strong>KẾT QUẢ BỎ PHIẾU GẦN NHẤT:</strong>
            <div className="tally-breakdown">
              {Object.entries(lastVoteTally.tallies).map(([pId, count]) => {
                const p = players.find((pl) => pl.id === pId);
                const voters = lastVoteTally.voterDetails?.[pId]
                  ?.map((vId) => players.find((pl) => pl.id === vId)?.name || vId)
                  .join(', ');
                return (
                  <span key={pId} className="tally-badge">
                    #{p?.seatIndex} {p?.name}: <b>{count} phiếu</b>
                    {voters && (
                      <small className="tally-voters-list">
                        ({voters})
                      </small>
                    )}
                  </span>
                );
              })}
              <span className="tally-badge abstain-badge">
                Phiếu trắng: <b>{lastVoteTally.abstainCount} phiếu</b>
              </span>
            </div>
          </section>
        )}

        {/* Pha đặc biệt: Phát súng Thợ Săn */}
        {isHunterShotPhase && (() => {
          const canShoot = Boolean(privateView?.canActCurrentTurn && privateView?.turnKey === 'hunter_shot') || isSingleDevice;
          const hunterTargets = privateView?.validTargets?.length
            ? players.filter((p) => privateView.validTargets.includes(p.id))
            : livingPlayers;
          const deaths = publicView?.deaths ?? [];
          const activeHunterId = publicView?.activeHunterPlayerId;
          const hunterDeath = activeHunterId
            ? undefined
            : ([...deaths].reverse().find((d) => d.roleId === 'hunter') ??
                (deaths.length > 0 ? deaths[deaths.length - 1] : undefined));
          const deadHunter = activeHunterId
            ? players.find((p) => p.id === activeHunterId)
            : hunterDeath
              ? players.find((p) => p.id === hunterDeath.playerId)
              : undefined;
          return (
            <section className="day-players-panel special-phase-panel hunter-shot-panel" aria-live="polite">
              <div className="day-panel-heading">
                <div className="heading-group">
                  <span className="heading-dot" />
                  <strong><GameIcon name="target" /> THỢ SĂN NGÃ XUỐNG · PHÁT SÚNG CUỐI CÙNG</strong>
                </div>
                {publicView?.deadlineAt != null ? (
                  <span className="unlocked-label"><GameIcon name="clock" size={13} /> {remainingTime}S</span>
                ) : (
                  <span className="unlocked-label"><GameIcon name="target" size={13} /> Không giới hạn</span>
                )}
              </div>
              <p className="special-phase-desc">
                {deadHunter
                  ? `Thợ săn ${deadHunter.name} (#${getDisplaySeatNumber(deadHunter.seatIndex, players)}) vừa ngã xuống và có quyền nổ một phát súng cuối cùng kéo theo 1 người chơi còn sống.`
                  : 'Thợ săn đã bị hạ gục và có quyền nổ một phát súng cuối cùng kéo theo 1 người chơi còn sống.'}
              </p>

              {isSingleDevice && (() => {
                const currentRound = publicView?.roundNumber ?? 0;
                const hunterReveals = (publicView?.voteRevealCards ?? []).filter(
                  (card) => card.roleId === 'hunter' && card.roundNumber === currentRound
                );
                if (hunterReveals.length === 0) return null;
                return (
                  <div className="vote-reveal-cards-grid">
                    {hunterReveals.map((card, idx) => (
                      <VoteRevealFlipCard
                        key={`${card.playerId}-${card.roleId}`}
                        card={card}
                        flipDelayMs={320 + idx * 240}
                        onFlip={(flippedCard) => handleVoteRevealCardFlip(flippedCard, idx)}
                      />
                    ))}
                  </div>
                );
              })()}

              {canShoot ? (
                <>
                  <CircularSeatMap
                    targets={hunterTargets.map((p) => p.id)}
                    players={circularPlayers}
                    selectedIds={selectedPlayerId ? [selectedPlayerId] : []}
                    myPlayerId={myPlayerId}
                    seatReactions={seatReactions}
                    isSingleDevice={isSingleDevice}
                    allowGridToggle
                    centerIcon={<GameIcon name="target" size={20} />}
                    centerSubtext="Chọn mục tiêu"
                    ariaLabel="Sơ đồ bàn chọn mục tiêu Thợ săn"
                    disabled={isSubmittingSpecial}
                    variant="day-vote"
                    onSelect={(playerId) => {
                      setSelectedPlayerId(selectedPlayerId === playerId ? null : playerId);
                      setNotice('');
                    }}
                  />
                  <div className="special-phase-actions">
                    <button
                      type="button"
                      disabled={!selectedPlayerId || isSubmittingSpecial}
                      className="cast-vote-button hunter-fire-button"
                      onClick={() => handleHunterShot(selectedPlayerId ?? null)}
                    >
                      <span>
                        {selectedPlayerId
                          ? <><GameIcon name="target" /> BẮN MỤC TIÊU: {players.find((p) => p.id === selectedPlayerId)?.name}</>
                          : 'CHỌN 1 NGƯỜI ĐỂ BẮN'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isSubmittingSpecial}
                      className="special-skip-button"
                      onClick={() => handleHunterShot(null)}
                    >
                      <GameIcon name="wind" /> Bắn trượt (Không bắn ai)
                    </button>
                  </div>
                </>
              ) : (
                <div className="special-waiting-note" role="status">
                  Hãy giữ im lặng! Thợ săn đang ngắm bắn mục tiêu cuối cùng...
                </div>
              )}
              {notice && <p role="status" className="vote-notice">{notice}</p>}
            </section>
          );
        })()}

        {/* Pha đặc biệt: Trao huy hiệu Trưởng Làng */}
        {isMayorSuccessionPhase && (() => {
          const canTransfer = Boolean(privateView?.canActCurrentTurn && privateView?.turnKey === 'mayor_succession') || isSingleDevice;
          const successionTargets = privateView?.validTargets?.length
            ? players.filter((p) => privateView.validTargets.includes(p.id))
            : livingPlayers;
          return (
            <section className="day-players-panel special-phase-panel mayor-succession-panel" aria-live="polite">
              <div className="day-panel-heading">
                <div className="heading-group">
                  <span className="heading-dot" />
                  <strong><GameIcon name="crown" /> TRƯỞNG LÀNG TRAO HUY HIỆU KẾ VỊ</strong>
                </div>
                {publicView?.deadlineAt != null ? (
                  <span className="unlocked-label"><GameIcon name="clock" size={13} /> {remainingTime}S</span>
                ) : (
                  <span className="unlocked-label">Đang chờ...</span>
                )}
              </div>
              <p className="special-phase-desc">
                Trưởng làng đã ngã xuống. Hãy chọn 1 người chơi còn sống để trao lại huy hiệu Trưởng làng (2 phiếu biểu quyết).
              </p>

              {canTransfer ? (
                <>
                  <CircularSeatMap
                    targets={successionTargets.map((p) => p.id)}
                    players={circularPlayers}
                    selectedIds={selectedPlayerId ? [selectedPlayerId] : []}
                    myPlayerId={myPlayerId}
                    seatReactions={seatReactions}
                    isSingleDevice={isSingleDevice}
                    allowGridToggle
                    centerIcon={<GameIcon name="crown" size={20} />}
                    centerSubtext="Chọn kế vị"
                    ariaLabel="Sơ đồ bàn chọn Trưởng làng kế vị"
                    disabled={isSubmittingSpecial}
                    variant="mayor"
                    onSelect={(playerId) => {
                      setSelectedPlayerId(selectedPlayerId === playerId ? null : playerId);
                      setNotice('');
                    }}
                  />
                  <div className="special-phase-actions">
                    <button
                      type="button"
                      disabled={!selectedPlayerId || isSubmittingSpecial}
                      className="cast-vote-button"
                      onClick={() => handleMayorTransfer(selectedPlayerId ?? null)}
                    >
                      <span>
                        {selectedPlayerId
                          ? <><GameIcon name="crown" /> TRAO HUY HIỆU CHO: {players.find((p) => p.id === selectedPlayerId)?.name}</>
                          : 'CHỌN 1 NGƯỜI KẾ VỊ'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isSubmittingSpecial}
                      className="special-skip-button"
                      onClick={() => handleMayorTransfer(null)}
                    >
                      Từ bỏ trao huy hiệu
                    </button>
                  </div>
                </>
              ) : (
                <div className="special-waiting-note" role="status">
                  Trưởng làng đang chọn người kế vị trước khi nhắm mắt...
                </div>
              )}
              {notice && <p role="status" className="vote-notice">{notice}</p>}
            </section>
          );
        })()}

        {/* Pha đặc biệt: Thuật Chiêu Hồn (LUNAR_SEANCE) */}
        {isLunarSeancePhase && lunarView?.seance && (() => {
          const seance = lunarView.seance;
          const deadTarget = players.find((p) => p.id === seance.targetDeadPlayerId);
          const deadTargetName = deadTarget ? `#${getDisplaySeatNumber(deadTarget.seatIndex, players)} ${deadTarget.name}` : 'Người đã khuất';
          const canPick = isSingleDevice || Boolean(privateView?.lunarActions?.canPickSeanceQuestion);
          const canAnswer = isSingleDevice || Boolean(privateView?.lunarActions?.canAnswerSeance);
          const questionList: Array<{ id: SeanceQuestionId; text: string }> =
            privateView?.lunarActions?.seanceQuestions?.length
              ? privateView.lunarActions.seanceQuestions
              : (Object.entries(SEANCE_QUESTIONS) as Array<[SeanceQuestionId, string]>).map(
                  ([id, text]) => ({ id, text })
                );
          const selectedQuestionLabel =
            seance.selectedQuestionText ||
            (seance.selectedQuestionId ? SEANCE_QUESTIONS[seance.selectedQuestionId] : null);

          return (
            <section
              className="day-players-panel special-phase-panel lunar-seance-panel"
              role="region"
              aria-labelledby="lunar-seance-title"
              aria-live="polite"
            >
              <div className="day-panel-heading">
                <div className="heading-group">
                  <span className="heading-dot" />
                  <strong id="lunar-seance-title"><GameIcon name="candle" /> THUẬT CHIÊU HỒN</strong>
                </div>
                {publicView?.deadlineAt != null ? (
                  <span className="unlocked-label"><GameIcon name="clock" size={13} /> {remainingTime}s</span>
                ) : (
                  <span className="unlocked-label">Đang chờ...</span>
                )}
              </div>

              <div className="lunar-seance-status">
                <span className="lunar-stage-pill">
                  {seance.stage === 'PICK_QUESTION'
                    ? 'Bước 1/2: Chọn câu hỏi'
                    : seance.stage === 'WAIT_ANSWER'
                    ? 'Bước 2/2: Chờ người chết trả lời'
                    : 'Đã hoàn tất chiêu hồn'}
                </span>
                <p className="special-phase-desc">
                  Đang chiêu hồn {deadTargetName}...
                </p>
              </div>

              {seance.stage === 'PICK_QUESTION' && (
                canPick ? (
                  <div className="lunar-seance-questions">
                    {questionList.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        disabled={isSubmittingSpecial}
                        className="lunar-action-btn lunar-question-btn"
                        onClick={() => handleSeancePickQuestion(q.id)}
                      >
                        {q.text}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="special-waiting-note" role="status">
                    Đang chờ Thầy Chiêu Hồn chọn câu hỏi cho {deadTargetName}...
                  </div>
                )
              )}

              {seance.stage === 'WAIT_ANSWER' && (
                <div className="lunar-seance-answer-stage">
                  {selectedQuestionLabel && (
                    <div className="lunar-selected-question-box">
                      <small>Câu hỏi đã chọn:</small>
                      <strong>{selectedQuestionLabel}</strong>
                    </div>
                  )}
                  {canAnswer ? (
                    <div className="lunar-answer-actions">
                      <button
                        type="button"
                        disabled={isSubmittingSpecial}
                        className="lunar-action-btn lunar-answer-yes"
                        onClick={() => handleSeanceAnswer('YES')}
                      >
                        <GameIcon name="check" size={14} /> Có
                      </button>
                      <button
                        type="button"
                        disabled={isSubmittingSpecial}
                        className="lunar-action-btn lunar-answer-no"
                        onClick={() => handleSeanceAnswer('NO')}
                      >
                        <GameIcon name="close" size={14} /> Không
                      </button>
                    </div>
                  ) : (
                    <div className="special-waiting-note" role="status">
                      Đang chờ {deadTargetName} trả lời...
                    </div>
                  )}
                </div>
              )}

              {seance.stage === 'RESOLVED' && (
                <div className="lunar-seance-answer-stage">
                  {selectedQuestionLabel && (
                    <div className="lunar-selected-question-box">
                      <small>Câu hỏi:</small>
                      <strong>{selectedQuestionLabel}</strong>
                    </div>
                  )}
                  <div className="special-waiting-note" role="status">
                    Câu trả lời: <strong>{seance.answer === 'YES' ? 'Có' : 'Không'}</strong>
                  </div>
                </div>
              )}

              {notice && <p role="status" className="vote-notice">{notice}</p>}
            </section>
          );
        })()}

        {/* Pha đặc biệt: Dấu Ấn Di Ngôn (LAST_ECHO_MARK) */}
        {isLastEchoMarkPhase && (() => {
          const canMark = isSingleDevice || Boolean(privateView?.lunarActions?.canMarkLastEcho);
          const executor = lunarView?.activeLastEchoExecutorId
            ? players.find((p) => p.id === lunarView.activeLastEchoExecutorId)
            : null;
          const executorName = executor ? `#${getDisplaySeatNumber(executor.seatIndex, players)} ${executor.name}` : 'người vừa ngã xuống';
          const markTargets = privateView?.validTargets?.length
            ? players.filter((p) => privateView.validTargets.includes(p.id))
            : livingPlayers;

          return (
            <section
              className="day-players-panel special-phase-panel lunar-last-echo-panel"
              role="region"
              aria-labelledby="last-echo-title"
              aria-live="polite"
            >
              <div className="day-panel-heading">
                <div className="heading-group">
                  <span className="heading-dot" />
                  <strong id="last-echo-title"><GameIcon name="moon" /> LỜI TRĂNG TRỐI</strong>
                </div>
                {publicView?.deadlineAt != null ? (
                  <span className="unlocked-label"><GameIcon name="clock" size={13} /> {remainingTime}s</span>
                ) : (
                  <span className="unlocked-label">Đang chờ...</span>
                )}
              </div>

              <p className="special-phase-desc">
                Lời Trăng Trối: Chọn 1 người chơi còn sống để gán sẵn 1 phiếu treo cổ cho ngày mai
              </p>

              {canMark ? (
                <div className="lunar-last-echo-targets">
                  <CircularSeatMap
                    targets={markTargets.map((p) => p.id)}
                    players={circularPlayers}
                    selectedIds={[]}
                    myPlayerId={myPlayerId}
                    seatReactions={seatReactions}
                    isSingleDevice={isSingleDevice}
                    allowGridToggle
                    centerIcon={<GameIcon name="moon" size={20} />}
                    centerSubtext="+1 phiếu"
                    ariaLabel="Sơ đồ bàn chọn người nhận Dấu Ấn Di Ngôn"
                    disabled={isSubmittingSpecial}
                    variant="day-vote"
                    onSelect={(playerId) => {
                      void handleLastEchoSubmit(playerId);
                    }}
                  />
                  <button
                    type="button"
                    disabled={isSubmittingSpecial}
                    className="special-skip-button lunar-action-btn"
                    onClick={() => handleLastEchoSubmit(null)}
                  >
                    Bỏ qua
                  </button>
                </div>
              ) : (
                <div className="special-waiting-note" role="status">
                  Đang chờ {executorName} để lại Dấu Ấn Di Ngôn...
                </div>
              )}

              {notice && <p role="status" className="vote-notice">{notice}</p>}
            </section>
          );
        })()}

        {/* Pha đặc biệt: Oan Hồn Chỉ Mặt (Retribution) */}
        {isRetributionPhase && lunarView?.retribution && (() => {
          const ret = lunarView.retribution!;
          const accuserName = players.find((p) => p.id === ret.accuserId)?.name ?? ret.accuserId;
          const targetPlayer = ret.targetId ? players.find((p) => p.id === ret.targetId) : undefined;
          const canPickTarget =
            ret.stage === 'PICK_TARGET' && (isSingleDevice || state.playerId === ret.accuserId);
          const alreadyGuaranteed = Boolean(
            state.playerId && ret.guarantorIds.includes(state.playerId)
          );
          const canGuarantee =
            ret.stage === 'GUARANTEE' &&
            (isSingleDevice ||
              (isCurrentPlayerAlive &&
                state.playerId !== ret.targetId &&
                !alreadyGuaranteed));

          return (
            <section className="day-players-panel special-instant-panel" role="region" aria-label="Oan Hồn Chỉ Mặt">
              <div className="day-panel-heading">
                <div className="heading-group">
                  <span className="heading-dot" />
                  <strong><GameIcon name="moon" /> OAN HỒN CHỈ MẶT</strong>
                </div>
                {publicView?.deadlineAt != null ? (
                  <span className="unlocked-label"><GameIcon name="clock" size={13} /> {remainingTime}s</span>
                ) : (
                  <span className="unlocked-label">Đang chờ...</span>
                )}
              </div>
              {ret.stage === 'PICK_TARGET' ? (
                <>
                  <p className="special-phase-desc">
                    <strong>{accuserName}</strong> được chỉ định 1 người sống lên giàn treo cổ.
                  </p>
                  {canPickTarget ? (
                    <CircularSeatMap
                      targets={livingPlayers.map((p) => p.id)}
                      players={circularPlayers}
                      selectedIds={[]}
                      myPlayerId={myPlayerId}
                      seatReactions={seatReactions}
                      isSingleDevice={isSingleDevice}
                      allowGridToggle
                      centerIcon={<GameIcon name="moon" size={20} />}
                      centerSubtext="Chỉ mặt"
                      ariaLabel="Sơ đồ bàn Oan Hồn Chỉ Mặt"
                      disabled={isSubmittingSpecial}
                      variant="day-vote"
                      onSelect={async (playerId) => {
                        setIsSubmittingSpecial(true);
                        setNotice('');
                        try {
                          await actions.sendRetributionPickTarget(playerId);
                        } catch (err: unknown) {
                          setNotice(
                            err instanceof Error ? err.message : 'Không thể chỉ định mục tiêu.'
                          );
                        } finally {
                          setIsSubmittingSpecial(false);
                        }
                      }}
                    />
                  ) : (
                    <p className="special-phase-wait">Đang chờ {accuserName} chỉ mặt...</p>
                  )}
                </>
              ) : (
                <>
                  <p className="special-phase-desc">
                    <strong>{targetPlayer?.name ?? ret.targetId}</strong> bị đưa lên giàn! Cần 2 người làm chứng bảo lãnh (hôn má hoặc đập tay tùy luật bàn):{' '}
                    <strong>{ret.guarantorIds.length}/2</strong>
                  </p>
                  {isSingleDevice ? (
                    <CircularSeatMap
                      targets={livingPlayers
                        .filter((p) => p.id !== ret.targetId && !ret.guarantorIds.includes(p.id))
                        .map((p) => p.id)}
                      players={circularPlayers}
                      selectedIds={ret.guarantorIds}
                      myPlayerId={myPlayerId}
                      seatReactions={seatReactions}
                      isSingleDevice={isSingleDevice}
                      allowGridToggle
                      centerIcon={<GameIcon name="shield" size={20} />}
                      centerSubtext={`Bảo lãnh ${ret.guarantorIds.length}/2`}
                      ariaLabel="Sơ đồ bàn chọn người bảo lãnh"
                      disabled={isSubmittingSpecial}
                      variant="mayor"
                      onSelect={async (playerId) => {
                        setIsSubmittingSpecial(true);
                        setNotice('');
                        try {
                          await actions.sendRetributionGuarantee(playerId);
                        } catch (err: unknown) {
                          setNotice(
                            err instanceof Error ? err.message : 'Không thể xác nhận bảo lãnh.'
                          );
                        } finally {
                          setIsSubmittingSpecial(false);
                        }
                      }}
                    />
                  ) : canGuarantee ? (
                    <button
                      type="button"
                      className="cast-vote-button"
                      disabled={isSubmittingSpecial}
                      onClick={async () => {
                        setIsSubmittingSpecial(true);
                        setNotice('');
                        try {
                          await actions.sendRetributionGuarantee();
                        } catch (err: unknown) {
                          setNotice(
                            err instanceof Error ? err.message : 'Không thể xác nhận bảo lãnh.'
                          );
                        } finally {
                          setIsSubmittingSpecial(false);
                        }
                      }}
                    >
                      Tôi đứng ra bảo lãnh vô tội ({ret.guarantorIds.length}/2)
                    </button>
                  ) : (
                    <p className="special-phase-wait">Đang chờ đủ 2 người sống khác bảo lãnh...</p>
                  )}
                </>
              )}
              {notice && <p role="status" className="vote-notice">{notice}</p>}
            </section>
          );
        })()}

        {/* Pha đặc biệt: Ác Mộng (Nightmare) */}
        {isNightmarePhase && lunarView?.nightmare && (() => {
          const nm = lunarView.nightmare!;
          const activeVoterName =
            players.find((p) => p.id === nm.activeVoterId)?.name ?? nm.activeVoterId;
          const canPoint = isSingleDevice || state.playerId === nm.activeVoterId;

          return (
            <section className="day-players-panel special-instant-panel" role="region" aria-label="Ác Mộng">
              <div className="day-panel-heading">
                <div className="heading-group">
                  <span className="heading-dot" />
                  <strong><GameIcon name="moon" /> ÁC MỘNG — CHỈ ĐIỂM TUẦN TỰ</strong>
                </div>
                {publicView?.deadlineAt != null ? (
                  <span className="unlocked-label"><GameIcon name="clock" size={13} /> {remainingTime}s</span>
                ) : (
                  <span className="unlocked-label">Đang chờ...</span>
                )}
              </div>
              <p className="special-phase-desc">
                Lượt chỉ điểm: <strong>{activeVoterName}</strong> (còn {nm.queuePlayerIds.length} lượt, không được bỏ phiếu trắng).
              </p>
              {canPoint ? (
                <>
                  <CircularSeatMap
                    targets={livingPlayers.map((p) => p.id)}
                    players={circularPlayers}
                    selectedIds={[]}
                    myPlayerId={myPlayerId}
                    seatReactions={seatReactions}
                    isSingleDevice={isSingleDevice}
                    allowGridToggle
                    centerIcon={<GameIcon name="moon" size={20} />}
                    centerSubtext="Chỉ điểm"
                    ariaLabel="Sơ đồ bàn Ác Mộng chỉ điểm"
                    disabled={isSubmittingSpecial}
                    variant="day-vote"
                    onSelect={async (playerId) => {
                      setIsSubmittingSpecial(true);
                      setNotice('');
                      try {
                        await actions.sendNightmarePoint(playerId);
                      } catch (err: unknown) {
                        setNotice(
                          err instanceof Error ? err.message : 'Không thể gửi lượt chỉ điểm.'
                        );
                      } finally {
                        setIsSubmittingSpecial(false);
                      }
                    }}
                  />
                  {isSingleDevice && (
                    <button
                      type="button"
                      disabled={isSubmittingSpecial}
                      className="special-skip-button"
                      onClick={async () => {
                        setIsSubmittingSpecial(true);
                        setNotice('');
                        try {
                          await actions.sendNightmarePoint(null);
                        } catch (err: unknown) {
                          setNotice(
                            err instanceof Error ? err.message : 'Không thể bỏ qua lượt chỉ điểm.'
                          );
                        } finally {
                          setIsSubmittingSpecial(false);
                        }
                      }}
                    >
                      Bỏ qua lượt
                    </button>
                  )}
                </>
              ) : (
                <p className="special-phase-wait">Đang chờ {activeVoterName} chỉ điểm...</p>
              )}
              {notice && <p role="status" className="vote-notice">{notice}</p>}
            </section>
          );
        })()}

        {state.isHost && specialSkipTarget && !isVerdictPendingNextNight && (
          <div
            className="special-host-skip-bar"
            role="region"
            aria-label="Điều khiển Quản trò bỏ qua pha đặc biệt"
            style={{ marginTop: '10px', display: 'flex', justifyContent: 'center' }}
          >
            {!isConfirmingSpecialSkip ? (
              <button
                type="button"
                className="special-skip-button"
                disabled={isSubmittingSpecial || isPaused}
                onClick={() => setIsConfirmingSpecialSkip(true)}
              >
                {specialSkipTarget.label}
              </button>
            ) : (
              <div
                className="special-host-skip-confirm"
                style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}
              >
                <button
                  type="button"
                  className="cast-vote-button"
                  disabled={isSubmittingSpecial || isPaused}
                  onClick={async () => {
                    setIsSubmittingSpecial(true);
                    setNotice('');
                    try {
                      await actions.hostSkipSpecialPhase({
                        expectedPhase: specialSkipTarget.expectedPhase,
                        expectedActorId: specialSkipTarget.expectedActorId,
                      });
                      setIsConfirmingSpecialSkip(false);
                    } catch (err: unknown) {
                      setNotice(
                        err instanceof Error ? err.message : 'Không thể bỏ qua pha đặc biệt lúc này.'
                      );
                    } finally {
                      setIsSubmittingSpecial(false);
                    }
                  }}
                >
                  {specialSkipTarget.confirmLabel}
                </button>
                <button
                  type="button"
                  className="special-skip-button"
                  disabled={isSubmittingSpecial}
                  onClick={() => setIsConfirmingSpecialSkip(false)}
                >
                  Hủy
                </button>
              </div>
            )}
          </div>
        )}

        {/* Danh sách người chơi / Bỏ phiếu */}
        {!isSpecialInstantPhase && !isVerdictPendingNextNight && (mode === 'player' ? (
          <section className="day-players-panel">
            <div className="day-panel-heading">
              <div className="heading-group">
                <strong>
                  {isMayorElectionPhase
                    ? 'Bầu Trưởng làng'
                    : isRunoffPhase
                    ? 'Bỏ phiếu lại'
                    : lunarView?.dayVoteVariant === 'TOTAL_MISTRUST'
                    ? 'Bỏ phiếu TIN TƯỞNG (Ít nhất bị treo)'
                    : 'Bỏ phiếu'}
                </strong>
                {isSingleDevice && (
                  <span className="day-heading-count">
                    {maxSingleTargets > 1
                      ? `· Chọn tối đa ${maxSingleTargets} người (${singleVoteSummary.pickedPlayers.length}/${maxSingleTargets})`
                      : '· Chọn người hoặc bỏ qua'}
                  </span>
                )}
              </div>
              <div className="day-heading-right">
                {effectiveVoteLocked ? (
                  <span className="locked-label">
                    Mở phiếu sau {voteLockRemaining}s
                    {state.isHost && !isPlayerHost && (
                      <button
                        type="button"
                        className="day-early-unlock-link"
                        onClick={() => actions.hostUnlockVote()}
                      >
                        Mở phiếu sớm
                      </button>
                    )}
                  </span>
                ) : isSingleDevice && singleVoteSummary.pickedPlayers.length > 0 ? (
                  <button
                    type="button"
                    className="hand-vote-reset-btn"
                    disabled={isSubmittingFinalize}
                    onClick={() => setSelectedSingleTargets([])}
                  >
                    Bỏ chọn
                  </button>
                ) : (
                  <span className="unlocked-label">
                    {!isSingleDevice && publicView?.voteProgress
                      ? `Đã vote: ${publicView.voteProgress.submitted}/${publicView.voteProgress.total}`
                      : 'Đang mở phiếu'}
                  </span>
                )}
              </div>
            </div>

            {isRunoffPhase && (
              <div className="day-event-banner double-vote-banner" role="status">
                <span className="banner-icon" aria-hidden="true"><GameIcon name="scale" size={18} /></span>
                <div className="banner-text">
                  <strong>VÒNG BỎ PHIẾU LẠI (RUN-OFF)</strong>
                  <span>Vòng trước hòa phiếu. Chỉ bỏ phiếu cho các ứng viên đang hòa phiếu dưới đây.</span>
                </div>
              </div>
            )}

            {isMayorElectionPhase && (
              <div className="day-event-banner prince-revealed" role="status">
                <span className="banner-icon" aria-hidden="true"><GameIcon name="crown" size={18} /></span>
                <div className="banner-text">
                  <strong>BẦU TRƯỞNG LÀNG NGÀY 1</strong>
                  <span>Người thắng cử sẽ nhận huy hiệu Trưởng làng với 2 phiếu biểu quyết.</span>
                </div>
              </div>
            )}

            {(() => {
              const rawRunoffIds =
                isRunoffPhase && publicView?.runoffCandidates && publicView.runoffCandidates.length > 0
                  ? publicView.runoffCandidates
                  : isRunoffPhase && privateView?.validTargets && privateView.validTargets.length > 0
                  ? privateView.validTargets
                  : null;
              const runoffCandidateIds = rawRunoffIds ? new Set(rawRunoffIds) : null;
              const voteCandidates = runoffCandidateIds
                ? players.filter((p) => runoffCandidateIds.has(p.id))
                : players;

              const livingVoteTargetIds = voteCandidates
                .filter((p) => p.isAlive)
                .map((p) => p.id);

              if (isSingleDevice) {
                return (
                  <div className={`public-hand-vote-board ${effectiveVoteLocked ? 'is-vote-locked' : ''}`}>
                    <CircularSeatMap
                      targets={livingVoteTargetIds}
                      players={circularPlayers}
                      selectedIds={selectedSingleTargets}
                      seatReactions={seatReactions}
                      isSingleDevice
                      allowGridToggle
                      showOrderBadge={maxSingleTargets > 1}
                      centerIcon={<GameIcon name={isMayorElectionPhase ? 'crown' : 'scale'} size={20} />}
                      centerSubtext={
                        maxSingleTargets > 1
                          ? `${selectedSingleTargets.length}/${maxSingleTargets} đã chọn`
                          : isMayorElectionPhase
                          ? 'Bầu Trưởng làng'
                          : isRunoffPhase
                          ? `${livingVoteTargetIds.length} ứng viên`
                          : `${livingVoteTargetIds.length} còn sống`
                      }
                      ariaLabel="Sơ đồ bàn tròn bỏ phiếu"
                      disabled={effectiveVoteLocked || isSubmittingFinalize}
                      variant={isMayorElectionPhase ? 'mayor' : 'day-vote'}
                      onSelect={handleToggleSingleTarget}
                    />

                    <button
                      type="button"
                      className={`day-abstain-pill ${selectedSingleTargets.length === 0 ? 'is-selected' : ''}`}
                      disabled={effectiveVoteLocked || isSubmittingFinalize}
                      aria-pressed={selectedSingleTargets.length === 0}
                      onClick={() => setSelectedSingleTargets([])}
                    >
                      <span className="day-abstain-left">
                        <span className="day-abstain-icon" aria-hidden="true">
                          {selectedSingleTargets.length === 0 ? '✓' : '○'}
                        </span>
                        <span className="day-abstain-copy">
                          <strong>Bỏ qua / Không chọn ai</strong>
                          <small>Không loại ai trong lượt này</small>
                        </span>
                      </span>
                    </button>
                  </div>
                );
              }

              const isVoteDisabled = Boolean(cannotVoteReason) || effectiveVoteLocked || isSubmittingVote;

              return (
                <>
                  {cannotVoteReason && (
                    <div className="cannot-vote-warning" role="status">
                      <span><GameIcon name="alert" size={14} /> {cannotVoteReason}</span>
                    </div>
                  )}

                  <CircularSeatMap
                    targets={livingVoteTargetIds}
                    players={circularPlayers}
                    selectedIds={activeVoteSelection ? [activeVoteSelection] : []}
                    myPlayerId={myPlayerId}
                    seatReactions={seatReactions}
                    isSingleDevice={false}
                    allowGridToggle
                    centerIcon={<GameIcon name={isMayorElectionPhase ? 'crown' : 'scale'} size={20} />}
                    centerSubtext={
                      isRunoffPhase
                        ? `${livingVoteTargetIds.length} ứng viên`
                        : isMayorElectionPhase
                        ? 'Bầu Trưởng làng'
                        : `${livingVoteTargetIds.length} còn sống`
                    }
                    ariaLabel="Sơ đồ bàn tròn bỏ phiếu"
                    disabled={isVoteDisabled}
                    variant={isMayorElectionPhase ? 'mayor' : 'day-vote'}
                    onSelect={(playerId) => {
                      setSelectedPlayerId(playerId);
                      setNotice('');
                    }}
                  />

                  <button
                    type="button"
                    disabled={isVoteDisabled}
                    aria-pressed={activeVoteSelection === null}
                    onClick={() => {
                      setSelectedPlayerId(null);
                      setNotice('');
                    }}
                    className={`day-abstain-pill ${activeVoteSelection === null ? 'is-selected' : ''}`}
                  >
                    <span className="day-abstain-left">
                      <span className="day-abstain-icon" aria-hidden="true">
                        {activeVoteSelection === null ? '✓' : '○'}
                      </span>
                      <span className="day-abstain-copy">
                        <strong>Bỏ phiếu trắng</strong>
                        <small>
                          {isMayorElectionPhase
                            ? 'Không bầu ai làm Trưởng làng'
                            : 'Không muốn treo cổ ai hôm nay'}
                        </small>
                      </span>
                    </span>
                  </button>
                </>
              );
            })()}
          </section>
        ) : (
          <section className="day-players-panel">
            <div className="day-panel-heading">
              <div className="heading-group">
                <span className="heading-dot" />
                <strong>BÀN CHƠI DÂN LÀNG</strong>
              </div>
              <span className="player-stats">
                <b>{livingPlayers.length}</b> Sống · <b>{deadPlayers.length}</b> Chết
              </span>
            </div>

            <CircularSeatMap
              players={circularPlayers}
              myPlayerId={myPlayerId}
              seatReactions={seatReactions}
              isSingleDevice={isSingleDevice}
              selectable={false}
              allowGridToggle
              centerIcon={<GameIcon name="sun" size={20} />}
              centerSubtext={`${livingPlayers.length}/${players.length} sống`}
              ariaLabel="Sơ đồ bàn chơi dân làng"
            />
          </section>
        ))}
        </div>
      </div>

      {/* Thanh hành động bỏ phiếu ghim cố định ở cạnh dưới màn hình */}
      {showMultiDeviceVoteDock && (
        <div className="day-vote-dock" role="region" aria-label="Xác nhận bỏ phiếu">
          <div className="day-vote-dock-inner">
            <button
              type="button"
              disabled={
                effectiveVoteLocked ||
                activeVoteSelection === undefined ||
                isUnchangedServerVote ||
                isSubmittingVote ||
                !state.isConnected
              }
              className={`cast-vote-button ${isUnchangedServerVote ? 'is-submitted' : ''}`}
              onClick={handleCastVote}
            >
              <span>
                {effectiveVoteLocked
                  ? 'HÒM PHIẾU ĐANG KHÓA'
                  : isSubmittingVote
                  ? 'ĐANG GỬI PHIẾU...'
                  : activeVoteSelection === undefined
                  ? 'CHỌN MỘT NGƯỜI HOẶC PHIẾU TRẮNG'
                  : isUnchangedServerVote
                  ? (
                    <>
                      <GameIcon name="check" size={14} />{' '}
                      {activeVoteSelection
                        ? `ĐÃ BỎ PHIẾU: ${players.find((p) => p.id === activeVoteSelection)?.name}`
                        : 'ĐÃ BỎ PHIẾU TRẮNG'}
                    </>
                  )
                  : hasVotedOnServer
                  ? activeVoteSelection
                    ? `ĐỔI PHIẾU SANG: ${players.find((p) => p.id === activeVoteSelection)?.name}`
                    : 'ĐỔI SANG PHIẾU TRẮNG'
                  : isMayorElectionPhase
                  ? activeVoteSelection
                    ? `BẦU TRƯỞNG LÀNG: ${players.find((p) => p.id === activeVoteSelection)?.name}`
                    : 'BỎ PHIẾU TRẮNG'
                  : activeVoteSelection
                  ? `BỎ PHIẾU TREO CỔ: ${players.find((p) => p.id === activeVoteSelection)?.name}`
                  : 'BỎ PHIẾU TRẮNG'}
              </span>
            </button>
            {hasVotedOnServer && isUnchangedServerVote && !effectiveVoteLocked && (
              <small className="vote-change-hint">
                Chạm vào người khác nếu muốn đổi phiếu · Tự chốt khi đủ mọi người
              </small>
            )}
            {notice && <p role="status" className="vote-notice">{notice}</p>}
          </div>
        </div>
      )}

      {showSingleDeviceFinalizeDock && (() => {
        const pickedNames = singleVoteSummary.pickedPlayers.map((p) => p.name).join(' & ');
        const primaryLabel = isSubmittingFinalize
          ? 'Đang chốt kết quả...'
          : isMayorElectionPhase
          ? pickedNames
            ? `Xác nhận bầu ${pickedNames}`
            : 'Bỏ qua bầu Trưởng làng'
          : pickedNames
          ? `Xác nhận treo cổ ${pickedNames}`
          : 'Bỏ qua treo cổ hôm nay';

        return (
          <div className="day-vote-dock" role="region" aria-label="Chốt kết quả bỏ phiếu">
            <div className="day-vote-dock-inner">
              <button
                type="button"
                className="finalize-button"
                disabled={effectiveVoteLocked || isSubmittingFinalize}
                onClick={() => void handleConfirmFinalizeVote(false)}
              >
                <span>
                  {effectiveVoteLocked ? 'Hòm phiếu đang khóa' : primaryLabel}
                </span>
              </button>
              {notice && <p role="status" className="vote-notice">{notice}</p>}
            </div>
          </div>
        );
      })()}

      {/* Hộp thoại xác nhận chốt kết quả bỏ phiếu */}
      {showConfirmFinalize && (
        <div
          className="day-confirm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-finalize-title"
        >
          <div className="day-confirm-dialog">
            <h2 id="confirm-finalize-title">Xác nhận chốt kết quả bỏ phiếu?</h2>
            <p className="day-confirm-desc">
              {isSingleDevice
                ? 'Hệ thống sẽ chốt kết quả theo lựa chọn trên màn hình.'
                : 'Hòm phiếu sẽ đóng ngay lập tức và công bố kết quả kiểm phiếu.'}
            </p>
            {isSingleDevice && (
              <p className="day-confirm-summary" role="status">
                {singleVoteSummary.leaderText}
              </p>
            )}
            <div className="day-confirm-actions">
              <button
                type="button"
                className="day-confirm-cancel"
                disabled={isSubmittingFinalize}
                onClick={() => setShowConfirmFinalize(false)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="day-confirm-submit"
                disabled={isSubmittingFinalize}
                onClick={() => void handleConfirmFinalizeVote(false)}
              >
                {isSubmittingFinalize ? 'Đang chốt...' : 'Xác nhận chốt'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Thẻ xem vai trò bí mật khi giữ (Multi-device) */}
      {!isSingleDevice && isPeekingRole && privateView?.roleId && (() => {
        const myRoleDef = ROLES_BY_ID[privateView.roleId] ?? ROLES_BY_ID.villager;
        const myRoleImage = getRoleImage(privateView.roleId);
        const faction = privateView.faction ?? myRoleDef.faction;
        const factionLabel =
          faction === 'WEREWOLF'
            ? 'PHE MA SÓI'
            : faction === 'THIRD_PARTY'
            ? 'PHE THỨ BA'
            : 'PHE DÂN LÀNG';
        const shortReminder = myRoleDef.shortDesc || 'Giữ kín vai trò của bạn.';
        const loverPlayer = privateView.loverId
          ? players.find((p) => p.id === privateView.loverId)
          : null;
        const drunkRealRole = privateView.skills?.drunkRealRoleId
          ? ROLES_BY_ID[privateView.skills.drunkRealRoleId]
          : null;

        const secretStatuses: string[] = [];
        if (privateView.isMayor) {
          secretStatuses.push('Trưởng làng (2 phiếu biểu quyết)');
        }
        if (privateView.loverId) {
          const partnerText = loverPlayer
            ? `#${getDisplaySeatNumber(loverPlayer.seatIndex, players)} ${loverPlayer.name}`
            : 'Người chơi bí mật';
          secretStatuses.push(
            `Cặp đôi với ${partnerText}${privateView.isCrossFactionCouple ? ' (Phe Thứ 3)' : ''}`
          );
        }
        if (privateView.skills?.drunkRealRoleId) {
          secretStatuses.push(
            `Vai trò thật (Đêm 3+): ${drunkRealRole?.nameVi ?? privateView.skills.drunkRealRoleId}`
          );
        }
        if (privateView.roleId === 'elder' && typeof privateView.skills?.elderHp === 'number') {
          secretStatuses.push(`Giáp Già làng còn: ${privateView.skills.elderHp} mạng`);
        }
        if (privateView.roleId === 'witch') {
          secretStatuses.push(
            `Bình Cứu: ${privateView.skills?.witchHealUsed ? 'Đã dùng' : 'Còn'} · Bình Độc: ${privateView.skills?.witchPoisonUsed ? 'Đã dùng' : 'Còn'}`
          );
        }
        if (privateView.roleId === 'fox' && privateView.skills?.foxLostPower) {
          secretStatuses.push('Đã mất khứu giác');
        }
        if (isVoteSilencedToday) {
          secretStatuses.push('Đang bị Sói Trù Yểm khóa miệng & khóa bỏ phiếu');
        } else if (privateView.skills?.isMuted) {
          secretStatuses.push('Đang bị phù phép câm lặng');
        }
        if (privateView.skills?.isDoused) {
          secretStatuses.push('Đang bị tẩm dầu (Kẻ phóng hỏa)');
        }
        if (privateView.skills?.isEnchanted) {
          secretStatuses.push('Đã bị thôi miên');
        }
        if (privateView.skills?.isCultMember) {
          secretStatuses.push('Thành viên giáo phái');
        }
        if (!privateView.isAlive) {
          secretStatuses.push('Bạn đã rời khỏi ván đấu');
        }

        return (
          <div className="day-role-peek-overlay" role="dialog" aria-label="Thông tin vai trò cá nhân">
            <div className={`day-role-peek-card faction-${faction}`}>
              <div className="day-role-peek-header">
                <span className={`day-role-peek-faction faction-${faction}`}>{factionLabel}</span>
                <span className="day-role-peek-hint">Thả tay để che lại</span>
              </div>
              <div className="day-role-peek-body">
                {myRoleImage && !peekAvatarError ? (
                  <img
                    src={myRoleImage}
                    alt=""
                    aria-hidden="true"
                    className="day-role-peek-art"
                    decoding="async"
                    draggable={false}
                    onError={() => setPeekAvatarError(true)}
                  />
                ) : (
                  <div className="day-role-peek-art-fallback" aria-hidden="true">✦</div>
                )}
                <div className="day-role-peek-info">
                  <strong className="day-role-peek-name">{myRoleDef.nameVi}</strong>
                  <p className="day-role-peek-desc">{shortReminder}</p>
                </div>
              </div>
              {secretStatuses.length > 0 && (
                <ul className="day-role-peek-status-list">
                  {secretStatuses.map((status) => (
                    <li key={status}>{status}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        );
      })()}
      {!isSingleDevice && (() => {
        const currentRound = publicView?.roundNumber ?? 0;
        const generation = publicView?.gameGeneration ?? 0;
        const activeReveals = (publicView?.voteRevealCards ?? []).filter((card) => {
          const key = `${generation}-${card.roundNumber}-${card.playerId}`;
          return card.roundNumber === currentRound && !dismissedRevealKeys[key];
        });
        if (activeReveals.length === 0) return null;

        const dismissAllActive = () => {
          setDismissedRevealKeys((prev) => {
            const next = { ...prev };
            for (const card of activeReveals) {
              next[`${generation}-${card.roundNumber}-${card.playerId}`] = true;
            }
            return next;
          });
        };

        return (
          <div
            className="vote-reveal-spotlight-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vote-reveal-spotlight-title"
          >
            <div className="vote-reveal-spotlight-dialog">
              <span className="day-verdict-eyebrow">LẬT BÀI THOÁT CHẾT</span>
              <h2 id="vote-reveal-spotlight-title" className="vote-reveal-spotlight-title">
                Án treo cổ bị hủy bỏ
              </h2>
              <div className="vote-reveal-cards-grid">
                {activeReveals.map((card, idx) => (
                  <VoteRevealFlipCard
                    key={`${card.playerId}-${card.roleId}`}
                    card={card}
                    flipDelayMs={320 + idx * 240}
                    onFlip={(flippedCard) => handleVoteRevealCardFlip(flippedCard, idx)}
                  />
                ))}
              </div>
              <button
                type="button"
                className="vote-reveal-spotlight-close"
                onClick={dismissAllActive}
              >
                Đã hiểu
              </button>
            </div>
          </div>
        );
      })()}
      {showPriestModal && (
        <div
          className="day-priest-modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isSubmittingPriest) setShowPriestModal(false);
          }}
        >
          <section
            className="day-priest-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="day-priest-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="day-priest-modal-head">
              <h2 id="day-priest-modal-title">
                <GameIcon name="flask" size={16} /> Tạt Nước Thánh (Mục Sư)
              </h2>
              <button
                type="button"
                disabled={isSubmittingPriest}
                aria-label="Đóng"
                onClick={() => setShowPriestModal(false)}
              >
                ×
              </button>
            </div>
            <p className="day-priest-modal-desc">
              Danh tính Mục sư sẽ lộ công khai ngay lập tức. Trúng loài Sói (gồm cả Sói Ẩn Mình &amp; Sói Trắng) sẽ tiêu diệt ngay; trượt sẽ khiến chính Mục sư ngã xuống.
            </p>

            {isSingleDevice && (
              <label className="day-priest-field">
                <span>1. Tôi là (chọn đúng ghế của Mục sư):</span>
                <select
                  value={priestClaimedActorId ?? ''}
                  disabled={isSubmittingPriest}
                  onChange={(e) => {
                    const nextActor = (e.target.value || null) as PlayerId | null;
                    setPriestClaimedActorId(nextActor);
                    if (nextActor && nextActor === priestTargetId) {
                      setPriestTargetId(null);
                    }
                    setPriestModalError('');
                  }}
                >
                  <option value="">-- Chọn tên của bạn --</option>
                  {livingPlayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatSeatBadge(p.seatIndex, players)} {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="day-priest-field">
              <span>{isSingleDevice ? '2. Chọn mục tiêu tạt Nước Thánh:' : 'Chọn mục tiêu nghi ngờ là Ma Sói:'}</span>
              <select
                value={priestTargetId ?? ''}
                disabled={isSubmittingPriest}
                onChange={(e) => {
                  setPriestTargetId((e.target.value || null) as PlayerId | null);
                  setPriestModalError('');
                }}
              >
                <option value="">-- Chọn mục tiêu --</option>
                {livingPlayers
                  .filter((p) =>
                    isSingleDevice
                      ? p.id !== priestClaimedActorId
                      : p.id !== state.playerId
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatSeatBadge(p.seatIndex, players)} {p.name}
                    </option>
                  ))}
              </select>
            </label>

            {priestModalError && (
              <p className="day-priest-modal-error" role="alert">
                {priestModalError}
              </p>
            )}

            <div className="day-priest-modal-actions">
              <button
                type="button"
                className="day-priest-cancel-btn"
                disabled={isSubmittingPriest}
                onClick={() => setShowPriestModal(false)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="day-priest-confirm-btn"
                disabled={
                  isSubmittingPriest ||
                  !priestTargetId ||
                  (isSingleDevice && !priestClaimedActorId)
                }
                onClick={async () => {
                  if (!priestTargetId) return;
                  if (isSingleDevice && !priestClaimedActorId) return;
                  setIsSubmittingPriest(true);
                  setPriestModalError('');
                  try {
                    const res = await actions.sendPriestAction(
                      priestTargetId,
                      isSingleDevice ? priestClaimedActorId ?? undefined : undefined
                    );
                    const killedPlayer = players.find((p) => p.id === res.killedPlayerId);
                    setShowPriestModal(false);
                    setNotice(
                      res.hitWolf
                        ? `Nước Thánh trúng Ma Sói! #${killedPlayer ? getDisplaySeatNumber(killedPlayer.seatIndex, players) : '?'} ${killedPlayer?.name ?? ''} đã bị tiêu diệt ngay lập tức!`
                        : `Nước Thánh tạt nhầm người vô tội! Mục sư #${killedPlayer ? getDisplaySeatNumber(killedPlayer.seatIndex, players) : '?'} ${killedPlayer?.name ?? ''} đã ngã xuống!`
                    );
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : 'Thao tác không hợp lệ.';
                    if (isSingleDevice) {
                      setShowPriestModal(false);
                      setNotice('Thao tác không hợp lệ.');
                    } else {
                      setPriestModalError(msg);
                    }
                  } finally {
                    setIsSubmittingPriest(false);
                  }
                }}
              >
                {isSubmittingPriest ? 'Đang thực hiện...' : 'Xác nhận tạt Nước Thánh'}
              </button>
            </div>
          </section>
        </div>
      )}

      {showAlphaHowlModal && (
        <div
          className="day-priest-modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isSubmittingAlphaHowl) setShowAlphaHowlModal(false);
          }}
        >
          <section
            className="day-priest-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="day-alpha-howl-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="day-priest-modal-head">
              <h2 id="day-alpha-howl-modal-title">
                <GameIcon name="wolf" size={16} /> Hú gọi bầy (Sói Đầu Đàn · 1 lần)
              </h2>
              <button
                type="button"
                disabled={isSubmittingAlphaHowl}
                aria-label="Đóng"
                onClick={() => setShowAlphaHowlModal(false)}
              >
                ×
              </button>
            </div>
            <p className="day-priest-modal-desc">
              Cất tiếng hú ngay lập tức để nhân đôi trọng số phiếu bầu của toàn bộ bầy Sói trong ngày hôm nay (ẩn tên người bầu khi kiểm phiếu). Danh tính Sói Đầu Đàn vẫn được giữ kín.
            </p>

            {alphaHowlModalError && (
              <p className="day-priest-modal-error" role="alert">
                {alphaHowlModalError}
              </p>
            )}

            <div className="day-priest-modal-actions">
              <button
                type="button"
                className="day-priest-cancel-btn"
                disabled={isSubmittingAlphaHowl}
                onClick={() => setShowAlphaHowlModal(false)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="day-priest-confirm-btn"
                disabled={isSubmittingAlphaHowl}
                onClick={async () => {
                  if (isSubmittingAlphaHowl) return;
                  setIsSubmittingAlphaHowl(true);
                  setAlphaHowlModalError('');
                  try {
                    await extraActions.sendAlphaWolfHowl?.();
                    setShowAlphaHowlModal(false);
                    setNotice('🐺 Sói Đầu Đàn đã cất tiếng hú! Phiếu bầu của bầy Sói hôm nay được nhân đôi.');
                  } catch (err) {
                    const msg =
                      err instanceof Error ? err.message : 'Không thể kích hoạt tiếng hú lúc này.';
                    setAlphaHowlModalError(msg);
                  } finally {
                    setIsSubmittingAlphaHowl(false);
                  }
                }}
              >
                {isSubmittingAlphaHowl ? 'Đang hú...' : 'Xác nhận cất tiếng hú'}
              </button>
            </div>
          </section>
        </div>
      )}

      <QuickEndGameModal
        isOpen={showQuickEndModal}
        onClose={() => setShowQuickEndModal(false)}
        onRevealAndEnd={handleRevealAndEnd}
        onAbortToLobby={handleAbortToLobby}
        isBusy={isQuickEnding}
      />

      <LeaveOrCloseRoomModal
        isOpen={showLeaveModal}
        variant="player"
        isInActiveMatch={true}
        isBusy={isLeavingRoom}
        onClose={() => {
          if (!isLeavingRoom) setShowLeaveModal(false);
        }}
        onConfirm={async () => {
          setIsLeavingRoom(true);
          try {
            await actions.leaveRoom();
            setShowLeaveModal(false);
            onNavigate?.('home');
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Không thể rời phòng lúc này';
            setNotice(msg);
            setShowLeaveModal(false);
          } finally {
            setIsLeavingRoom(false);
          }
        }}
      />

      <GamePausedOverlay
        isPaused={isPaused}
        isHost={state.isHost}
        remainingSeconds={
          publicView?.deadlineAt || publicView?.pausedRemainingSeconds != null
            ? remainingTime
            : null
        }
        onResume={actions.hostResume}
        phaseLabel="Ban ngày"
      />

      <ReactionFloatingButton />
    </main>
  );
}
