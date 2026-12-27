import { useEffect, useRef, useState } from 'react';
import type { ScreenName } from '../../navigation';
import { useGameSession } from '../../adapters/useGameSession';
import {
  audioController,
  NARRATION_PROMPTS,
  type AudioAmplifierState,
  type AudioStatus,
  type VoicePlaybackState,
} from '../../audio/audioController';
import { getArsonistMaxDousePerNight, ROLES_BY_ID } from '../../engine/roles';
import { getRoleImage } from '../../assets/roles';
import {
  computeSingleDeviceAdvanceDelayMs,
  computeSingleDevicePostConfirmDelayMs,
  createSingleDeviceNightTurnSchedule,
  getNightTurnSkipPolicy,
  MIN_SILENCE_AFTER_VOICE_MS,
  type SingleDeviceNightTurnSchedule,
} from '../../engine/nightTurnPolicy';
import CompactHostControlBar from '../../components/CompactHostControlBar';
import CircularSeatMap from '../../components/CircularSeatMap';
import { GameIcon } from '../../components/GameIcons';
import GamePausedOverlay from '../../components/GamePausedOverlay';
import LeaveOrCloseRoomModal from '../../components/LeaveOrCloseRoomModal';
import QuickEndGameModal from '../../components/QuickEndGameModal';
import SpeakerAmplifierControl from '../../components/SpeakerAmplifierControl';
import { formatTime } from '../../utils/formatTime';
import { formatSeatBadge } from '../../utils/formatSeat';
import { useServerCountdown } from '../../utils/useServerCountdown';
import type { PlayerId } from '../../engine/types';
import './night.css';

type NightScreenProps = {
  onNavigate?: (screen: ScreenName) => void;
  onOpenRules?: (tab?: 'rules' | 'roles') => void;
};

const INVESTIGATION_TURN_KEYS = new Set([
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

export default function NightScreen({ onNavigate, onOpenRules }: NightScreenProps) {
  const { state, actions, deviceMode, wakeLockBlocked } = useGameSession();

  const [mode, setMode] = useState<'sleep' | 'action'>('sleep');
  const [witchTab, setWitchTab] = useState<'heal' | 'poison'>('heal');
  const [wakeLockDismissed, setWakeLockDismissed] = useState(false);
  const [selectedTargetId, setSelectedTargetId] = useState<PlayerId | null>(null);
  const [cupidTargets, setCupidTargets] = useState<PlayerId[]>([]);
  const [hoodlumTargets, setHoodlumTargets] = useState<PlayerId[]>([]);
  const [piedPiperTargets, setPiedPiperTargets] = useState<PlayerId[]>([]);
  const [transporterTargets, setTransporterTargets] = useState<PlayerId[]>([]);
  const [arsonistMode, setArsonistMode] = useState<'DOUSE' | 'IGNITE'>('DOUSE');
  const [arsonistTargets, setArsonistTargets] = useState<PlayerId[]>([]);
  const [alchemistMode, setAlchemistMode] = useState<'CLEANSE' | 'SUSTAIN' | 'POISON'>('CLEANSE');
  const [nightRiderSteer, setNightRiderSteer] = useState<'LEFT' | 'RIGHT'>('LEFT');
  const [nightRiderPatrolId, setNightRiderPatrolId] = useState<PlayerId | null>(null);
  const [wolfTargets, setWolfTargets] = useState<PlayerId[]>([]);
  const [witchPoisonTargetId, setWitchPoisonTargetId] = useState<PlayerId | null>(null);
  const [isWitchHeal, setIsWitchHeal] = useState(false);
  const [witchHealTargetId, setWitchHealTargetId] = useState<PlayerId | null>(null);
  const [notice, setNotice] = useState('');
  const [sleepNotice, setSleepNotice] = useState('');
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [showingResult, setShowingResult] = useState(false);
  const [audioStatus, setAudioStatus] = useState<AudioStatus>(() => audioController.getAudioStatus());
  const [voiceState, setVoiceState] = useState<VoicePlaybackState>(() =>
    audioController.getVoicePlaybackState()
  );
  const [ampState, setAmpState] = useState<AudioAmplifierState>(() =>
    audioController.getAmplifierState()
  );

  const privateView = state.privateView;
  const publicView = state.publicView;
  const isPaused = Boolean(publicView?.isPaused);
  const isSingleDevice = deviceMode === 'SINGLE_DEVICE';
  const isPlayerHost = state.isHost && state.hostMode === 'PLAYER_HOST';

  const myRoleId = privateView?.roleId || 'villager';
  const roleDef = ROLES_BY_ID[myRoleId] ?? ROLES_BY_ID.villager;
  const myRoleImage = getRoleImage(myRoleId);
  const canAct = Boolean(privateView?.canActCurrentTurn && !hasSubmitted);
  const validTargets = privateView?.validTargets ?? [];
  const currentTurnInfo = publicView?.currentTurnInfo;

  const currentTurnKey = privateView?.turnKey || privateView?.roleId || '';
  const isWolfPack = currentTurnKey === 'wolf_pack' || currentTurnKey === 'werewolf';
  const isWolfDoubleKill =
    isWolfPack &&
    Boolean(
      (privateView?.skills as { wolfCubDoubleKillNextNight?: boolean } | undefined)
        ?.wolfCubDoubleKillNextNight
    ) &&
    validTargets.length >= 2;
  const isCupid = currentTurnKey === 'cupid' || currentTurnKey === 'night_cupid';
  const isMason = currentTurnKey === 'mason' || currentTurnKey === 'night_mason';
  const isMinion = currentTurnKey === 'minion' || currentTurnKey === 'night_minion';
  const isWhiteWolf = currentTurnKey === 'white_wolf' || currentTurnKey === 'night_white_wolf';
  const isHoodlum = currentTurnKey === 'hoodlum' || currentTurnKey === 'night_hoodlum';
  const isWildChild = currentTurnKey === 'wild_child' || currentTurnKey === 'night_wild_child';
  const isDireWolf = currentTurnKey === 'dire_wolf' || currentTurnKey === 'night_dire_wolf';
  const isWolfAccursed = currentTurnKey === 'wolf_accursed' || currentTurnKey === 'night_wolf_accursed';
  const isBigBadWolf = currentTurnKey === 'big_bad_wolf' || currentTurnKey === 'night_big_bad_wolf';
  const isBodyguard = currentTurnKey === 'bodyguard' || currentTurnKey === 'night_bodyguard';
  const isSeer = currentTurnKey === 'seer' || currentTurnKey === 'night_seer';
  const isApprenticeSeer =
    currentTurnKey === 'apprentice_seer' || currentTurnKey === 'night_apprentice_seer';
  const isSorcerer = currentTurnKey === 'sorcerer' || currentTurnKey === 'night_sorcerer';
  const isAuraSeer = currentTurnKey === 'aura_seer' || currentTurnKey === 'night_aura_seer';
  const isPi = currentTurnKey === 'pi' || currentTurnKey === 'night_pi';
  const isFox = currentTurnKey === 'fox' || currentTurnKey === 'night_fox';
  const isMistyMoonSeerRole = isSeer || isApprenticeSeer || isSorcerer || isFox;
  const isSpellcaster = currentTurnKey === 'spellcaster' || currentTurnKey === 'night_spellcaster';
  const isTroublemaker = currentTurnKey === 'troublemaker' || currentTurnKey === 'night_troublemaker';
  const isDoppelganger = currentTurnKey === 'doppelganger' || currentTurnKey === 'night_doppelganger';
  const isPiedPiper = currentTurnKey === 'pied_piper' || currentTurnKey === 'night_pied_piper';
  const isCultLeader = currentTurnKey === 'cult_leader' || currentTurnKey === 'night_cult_leader';
  const isTransporter = currentTurnKey === 'transporter' || currentTurnKey === 'night_transporter';
  const isMedium = currentTurnKey === 'medium' || currentTurnKey === 'night_medium';
  const isArsonist = currentTurnKey === 'arsonist' || currentTurnKey === 'night_arsonist';
  const isPlaguebearer =
    currentTurnKey === 'plaguebearer' || currentTurnKey === 'night_plaguebearer';
  const isAlchemist =
    currentTurnKey === 'alchemist' || currentTurnKey === 'night_alchemist';
  const isNightRider =
    currentTurnKey === 'night_rider' || currentTurnKey === 'night_night_rider';
  const isVigilante = currentTurnKey === 'vigilante' || currentTurnKey === 'night_vigilante';
  const isVoodooWolf = currentTurnKey === 'voodoo_wolf' || currentTurnKey === 'night_voodoo_wolf';
  const isWitch = currentTurnKey === 'witch';
  const wolfPackRequiresFinalConfirm = Boolean(privateView?.skills?.wolfPackRequiresFinalConfirm);
  const wolfPackAllPicked = Boolean(privateView?.skills?.wolfPackAllPicked);
  const wolfPackLocked = Boolean(privateView?.skills?.wolfPackLocked);
  const wolfPackFinalConfirmedSet = new Set(privateView?.skills?.wolfPackFinalConfirmedIds ?? []);
  const isWolfFinalConfirmStep = Boolean(
    !isSingleDevice &&
      isWolfPack &&
      wolfPackRequiresFinalConfirm &&
      wolfPackAllPicked &&
      !wolfPackLocked
  );
  const isWolfWaitingTeammates = Boolean(
    !isSingleDevice &&
      isWolfPack &&
      privateView?.isAlive &&
      privateView?.skills?.wolfPackLocked === false &&
      (hasSubmitted ||
        (privateView.skills?.wolfPackConfirmedIds ?? []).includes(privateView.playerId) ||
        (wolfPackRequiresFinalConfirm && wolfPackAllPicked))
  );
  const showNightActionWorkspace = canAct || showingResult || isWolfWaitingTeammates;
  const effectiveWolfChoices: Record<PlayerId, PlayerId | null> = {
    ...(privateView?.skills?.wolfPackDrafts ?? {}),
    ...(privateView?.playerId && canAct && (selectedTargetId !== null || wolfTargets.length > 0)
      ? { [privateView.playerId]: selectedTargetId ?? wolfTargets[0] ?? null }
      : {}),
  };
  const distinctWolfTargets = new Set(
    Object.values(effectiveWolfChoices).filter((id): id is PlayerId => Boolean(id))
  );
  const hasWolfDisagreement = distinctWolfTargets.size >= 2;
  const wolfPackConfirmedSet = new Set(privateView?.skills?.wolfPackConfirmedIds ?? []);
  const dousedPlayerIds = privateView?.skills?.dousedPlayerIds ?? [];
  const arsonistMaxDouse =
    privateView?.skills?.arsonistMaxDouse ??
    getArsonistMaxDousePerNight(publicView?.players.length ?? 8);
  const arsonistTargetLabel = arsonistMaxDouse === 1 ? '1 người' : '1–2 người';
  const plaguebearerSkills = privateView?.skills as
    | {
        infectedPlayerIds?: PlayerId[];
        pestilenceAwakened?: boolean;
        lastNightInfectedIds?: PlayerId[];
      }
    | undefined;
  const infectedPlayerIds = plaguebearerSkills?.infectedPlayerIds ?? [];
  const lastNightInfectedIds = plaguebearerSkills?.lastNightInfectedIds ?? [];
  const lastNightInfectedPlayers = (publicView?.players ?? []).filter(
    (p) => p.isAlive && lastNightInfectedIds.includes(p.id)
  );
  const pestilenceAwakened = Boolean(plaguebearerSkills?.pestilenceAwakened);
  const livingOtherCount = (publicView?.players ?? []).filter(
    (p) => p.isAlive && p.id !== (privateView?.playerId ?? state.playerId)
  ).length;
  const livingInfectedCount = infectedPlayerIds.filter((id) =>
    (publicView?.players ?? []).some((p) => p.isAlive && p.id === id)
  ).length;
  const alchemistSkills = privateView?.skills as
    | {
        alchemistCleanseUsed?: boolean;
        alchemistSustainUsed?: boolean;
        alchemistPoisonUsed?: boolean;
        alchemistCleanseResult?: boolean | string | null;
      }
    | undefined;
  const alchemistCleanseUsed = Boolean(alchemistSkills?.alchemistCleanseUsed);
  const alchemistSustainUsed = Boolean(alchemistSkills?.alchemistSustainUsed);
  const alchemistPoisonUsed = Boolean(alchemistSkills?.alchemistPoisonUsed);
  const alchemistAllUsed =
    alchemistCleanseUsed && alchemistSustainUsed && alchemistPoisonUsed;
  const alchemistCleanseResult = alchemistSkills?.alchemistCleanseResult;
  type NightRiderNeighbor =
    | { id?: PlayerId; playerId?: PlayerId; seatIndex?: number; name?: string }
    | PlayerId
    | null
    | undefined;
  type NightRiderFields = {
    aliveLeftNeighbor?: NightRiderNeighbor;
    aliveRightNeighbor?: NightRiderNeighbor;
    nightRiderSteerDirection?: 'LEFT' | 'RIGHT' | null;
    nightRiderBoostUsed?: boolean;
  };
  const nightRiderView = privateView as (typeof privateView & NightRiderFields) | null;
  const nightRiderSkills = privateView?.skills as NightRiderFields | undefined;
  const nightRiderLeftRaw =
    nightRiderView?.aliveLeftNeighbor ?? nightRiderSkills?.aliveLeftNeighbor ?? null;
  const nightRiderRightRaw =
    nightRiderView?.aliveRightNeighbor ?? nightRiderSkills?.aliveRightNeighbor ?? null;
  const nightRiderDefaultSteer: 'LEFT' | 'RIGHT' =
    (nightRiderView?.nightRiderSteerDirection ?? nightRiderSkills?.nightRiderSteerDirection) ===
    'RIGHT'
      ? 'RIGHT'
      : 'LEFT';
  const nightRiderBoostUsed = Boolean(
    nightRiderView?.nightRiderBoostUsed ?? nightRiderSkills?.nightRiderBoostUsed
  );
  const formatNightRiderNeighbor = (raw: NightRiderNeighbor): string => {
    if (!raw) return 'Chưa rõ';
    const playerId = typeof raw === 'string' ? raw : raw.id ?? raw.playerId;
    const found = playerId ? publicView?.players.find((p) => p.id === playerId) : undefined;
    const seatIndex =
      typeof raw === 'object' && typeof raw.seatIndex === 'number'
        ? raw.seatIndex
        : found?.seatIndex;
    const name = (typeof raw === 'object' && raw.name) || found?.name || '';
    if (typeof seatIndex === 'number' && name) {
      return `${formatSeatBadge(seatIndex, publicView?.players)} ${name}`;
    }
    return name || 'Chưa rõ';
  };
  const nightRiderLeftLabel = formatNightRiderNeighbor(nightRiderLeftRaw);
  const nightRiderRightLabel = formatNightRiderNeighbor(nightRiderRightRaw);
  const nightRiderPatrolCandidates = (publicView?.players ?? []).filter(
    (p) => p.isAlive && p.id !== (privateView?.playerId ?? state.playerId)
  );
  const vigilanteBulletsLeft = privateView?.skills?.vigilanteBulletsLeft ?? 2;
  const voodooWolfSkills = privateView?.skills as { voodooChargesLeft?: number } | undefined;
  const voodooChargesLeft = voodooWolfSkills?.voodooChargesLeft;

  const renderInvestigationResult = (
    inv: NonNullable<NonNullable<typeof privateView>['investigationResult']>
  ) => {
    if (inv.mistyMoon) {
      const inspectedNames = (inv.inspectedPlayerIds ?? [])
        .map((id) => {
          const p = publicView?.players.find((pl) => pl.id === id);
          return p ? `#${p.seatIndex} ${p.name}` : id;
        })
        .join(', ');
      const statusText = inv.hasWerewolf
        ? 'CÓ MA SÓI TRONG NHÓM 3 NGƯỜI!'
        : 'AN TOÀN · KHÔNG CÓ MA SÓI!';
      return (
        <>
          <span><GameIcon name="fog" /> {`ĐÊM SƯƠNG MÙ (CỤM 3 NGƯỜI): ${statusText}`}</span>
          {inspectedNames && (
            <small className="misty-moon-inspected-list">Nhóm đã soi: {inspectedNames}</small>
          )}
          {(myRoleId === 'fox' || isFox) && inv.keptPower === true && (
            <small className="misty-moon-fox-kept">
              Đêm Sương Mù giữ nguyên quyền năng của Cáo!
            </small>
          )}
        </>
      );
    }
    if (inv.result === 'SPECIAL') {
      return 'CÓ HÀO QUANG ĐẶC BIỆT';
    }
    if (inv.result === 'NORMAL') {
      return 'HÀO QUANG BÌNH THƯỜNG';
    }
    if (typeof inv.hasWerewolf === 'boolean') {
      const statusText = inv.hasWerewolf
        ? 'CÓ MA SÓI TRONG NHÓM 3 NGƯỜI!'
        : 'AN TOÀN · KHÔNG CÓ MA SÓI!';
      if (privateView?.skills?.mistyMoonActiveTonight && !inv.hasWerewolf && inv.keptPower === true) {
        return (
          <>
            <span>{statusText}</span>
            <small className="misty-moon-fox-kept">
              Đêm Sương Mù giữ nguyên quyền năng của Cáo!
            </small>
          </>
        );
      }
      return statusText;
    }
    if (inv.inspectedFaction) {
      const exactRole = ROLES_BY_ID[inv.inspectedRoleId ?? String(inv.result)];
      const factionLabel =
        inv.inspectedFaction === 'WEREWOLF'
          ? 'PHE MA SÓI'
          : inv.inspectedFaction === 'THIRD_PARTY'
          ? 'PHE THỨ BA'
          : 'PHE DÂN LÀNG';
      return exactRole
        ? `LINH HỒN: ${exactRole.nameVi.toUpperCase()} (${factionLabel})`
        : `LINH HỒN: ${factionLabel}`;
    }
    if (typeof inv.result === 'string') {
      if (inv.result === 'PESTILENCE') return '☠️ THẦN CHẾT (PHE THỨ 3)!';
      if (inv.result === 'WEREWOLF') return 'LÀ MA SÓI';
      if (inv.result === 'VILLAGER') return 'LÀ DÂN LÀNG';
      const exactRole = ROLES_BY_ID[inv.result];
      return exactRole ? `VAI TRÒ: ${exactRole.nameVi}` : inv.result;
    }
    return inv.result ? 'ĐÚNG LÀ TIÊN TRI' : 'KHÔNG PHẢI TIÊN TRI';
  };

  const [isCurseAction, setIsCurseAction] = useState<boolean | null>(null);
  const [isTroublemakerActive, setIsTroublemakerActive] = useState<boolean | null>(null);
  const [avatarError, setAvatarError] = useState(false);
  const [avatarLoaded, setAvatarLoaded] = useState(false);
  const [isPeekingRole, setIsPeekingRole] = useState(false);
  const [peekAvatarError, setPeekAvatarError] = useState(false);
  const [peekAvatarLoaded, setPeekAvatarLoaded] = useState(false);
  const [isCooldownAfterAction, setIsCooldownAfterAction] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [showQuickEndModal, setShowQuickEndModal] = useState(false);
  const [isQuickEnding, setIsQuickEnding] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [isLeavingRoom, setIsLeavingRoom] = useState(false);
  const [showActionHurryBanner, setShowActionHurryBanner] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const headerMenuRef = useRef<HTMLDivElement>(null);
  const turnStartedAtRef = useRef<number>(Date.now());
  const actionFinishedAtRef = useRef<number | null>(null);
  const postConfirmDelayMsRef = useRef<number>(6000);
  const turnScheduleRef = useRef<SingleDeviceNightTurnSchedule | null>(null);
  const voiceDeferCountRef = useRef<number>(0);
  const hurryDispatchedRef = useRef<boolean>(false);
  const hasSubmittedRef = useRef<boolean>(false);
  const prevNightIntroActiveRef = useRef<boolean>(false);
  const pausedAtLocalRef = useRef<number | null>(null);
  const submitSleepTimerRef = useRef<number | null>(null);
  const resultTimerRef = useRef<number | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const sleepNoticeTimerRef = useRef<number | null>(null);
  const hurryTimerRef = useRef<number | null>(null);
  const peekHoldTimerRef = useRef<number | null>(null);
  const isAdvancingRef = useRef(false);

  useEffect(() => {
    setAvatarError(false);
    setAvatarLoaded(false);
    setPeekAvatarError(false);
    setPeekAvatarLoaded(false);
  }, [myRoleId, myRoleImage, privateView?.turnKey, privateView?.playerId]);

  // Chống lộ ảnh chụp App Switcher / Control Center: tự thu về màn hình tối sleep khi ẩn app hoặc mất focus
  useEffect(() => {
    if (mode !== 'action') return;
    const hideActionForPrivacy = () => {
      setMultiTurnUnlocked(false);
      setShowingResult(false);
      setMode('sleep');
    };
    const handleVisibility = () => {
      if (document.hidden) {
        hideActionForPrivacy();
      }
    };
    window.addEventListener('blur', hideActionForPrivacy);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', hideActionForPrivacy);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [mode]);

  // Đóng thẻ xem vai ngay lập tức nếu rời chế độ ngủ, đổi pha hoặc mất focus cửa sổ
  useEffect(() => {
    if (mode !== 'sleep' || isSingleDevice || !privateView?.roleId) {
      setIsPeekingRole(false);
    }
  }, [mode, isSingleDevice, privateView?.roleId, privateView?.playerId, publicView?.phase]);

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

  useEffect(() => {
    const unsubStatus = audioController.subscribeAudioStatus((status) => {
      setAudioStatus(status);
    });
    const unsubVoice = audioController.subscribeVoiceState((nextVoiceState) => {
      setVoiceState(nextVoiceState);
    });
    const unsubAmp = audioController.subscribeAmplifierState((nextAmpState) => {
      setAmpState(nextAmpState);
    });
    return () => {
      unsubStatus();
      unsubVoice();
      unsubAmp();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (submitSleepTimerRef.current !== null) {
        window.clearTimeout(submitSleepTimerRef.current);
      }
      if (resultTimerRef.current !== null) {
        window.clearTimeout(resultTimerRef.current);
      }
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
      }
      if (sleepNoticeTimerRef.current !== null) {
        window.clearTimeout(sleepNoticeTimerRef.current);
      }
      if (hurryTimerRef.current !== null) {
        window.clearTimeout(hurryTimerRef.current);
      }
      if (peekHoldTimerRef.current !== null) {
        window.clearTimeout(peekHoldTimerRef.current);
      }
    };
  }, []);

  // Lấy thông tin nạn nhân bị sói cắn nếu là phù thủy (hỗ trợ nhiều nạn nhân qua witchVictimIds)
  const skillsWithOptionalVictims = privateView?.skills as
    | (NonNullable<typeof privateView>['skills'] & { witchVictimIds?: PlayerId[] })
    | undefined;
  const witchVictimIds: PlayerId[] =
    Array.isArray(skillsWithOptionalVictims?.witchVictimIds) &&
    skillsWithOptionalVictims.witchVictimIds.length > 0
      ? skillsWithOptionalVictims.witchVictimIds
      : skillsWithOptionalVictims?.witchVictimId
      ? [skillsWithOptionalVictims.witchVictimId]
      : [];
  const victimPlayers = witchVictimIds
    .map((id) => publicView?.players.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const primaryVictimId = witchVictimIds[0] ?? null;
  const disallowBothWitchPotions = publicView?.settings?.allowWitchBothPotionsSameNight === false;
  const witchHealUsed = Boolean(privateView?.skills?.witchHealUsed);
  const witchPoisonUsed = Boolean(privateView?.skills?.witchPoisonUsed);
  const witchBothUsed = witchHealUsed && witchPoisonUsed;
  const witchHealMode = publicView?.settings?.witchHealMode ?? 'AOE';
  const witchKnowsVictim = publicView?.settings?.witchKnowsVictim !== false;
  const isWitchSingleVictimChoice =
    isWitch && witchHealMode === 'SINGLE' && victimPlayers.length > 1;
  const validWitchHealTargetId =
    witchHealTargetId && witchVictimIds.includes(witchHealTargetId) ? witchHealTargetId : null;
  const skipPolicy = getNightTurnSkipPolicy(currentTurnKey, publicView?.settings);

  // Lấy thông tin nạn nhân của bầy Sói cho Sói nguyền
  const accursedVictimId = validTargets[0] || privateView?.skills?.wolfPackVictimId;
  const accursedVictim = accursedVictimId
    ? publicView?.players.find((p) => p.id === accursedVictimId)
    : null;
  const isAccursedVictimWolfTeammate = Boolean(
    isWolfAccursed &&
      accursedVictimId &&
      (accursedVictimId === privateView?.playerId ||
        (privateView?.teammates ?? []).some((t) => t.id === accursedVictimId))
  );
  const isAccursedCurseBlocked = Boolean(
    isAccursedVictimWolfTeammate && publicView?.settings?.allowWolfFriendlyFire === true
  );

  // Đóng thẻ kết quả điều tra khi đổi lượt hoặc đổi người chơi
  useEffect(() => {
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
    setShowingResult(false);
  }, [privateView?.turnKey, privateView?.playerId]);

  // Luôn reset hasSubmitted, showingResult và cooldown mỗi khi sang lượt mới (kể cả lượt giả / vai đã chết)
  useEffect(() => {
    turnStartedAtRef.current = Date.now();
    actionFinishedAtRef.current = null;
    postConfirmDelayMsRef.current = 6000;
    turnScheduleRef.current = null;
    voiceDeferCountRef.current = 0;
    hurryDispatchedRef.current = false;
    hasSubmittedRef.current = false;
    isSubmittingRef.current = false;
    setIsSubmitting(false);
    setIsCooldownAfterAction(false);
    setHasSubmitted(false);
    setWitchTab(
      privateView?.skills?.witchHealUsed && !privateView?.skills?.witchPoisonUsed
        ? 'poison'
        : 'heal'
    );
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
    setShowingResult(false);
  }, [
    currentTurnInfo?.turnIndex,
    privateView?.turnKey,
    publicView?.roundNumber,
    publicView?.gameGeneration,
    isSingleDevice,
  ]);

  useEffect(() => {
    if (isWitch && witchHealUsed && !witchPoisonUsed) {
      setWitchTab('poison');
    }
  }, [isWitch, witchHealUsed, witchPoisonUsed]);

  useEffect(() => {
    if (!isAlchemist) return;
    if (alchemistMode === 'CLEANSE' && alchemistCleanseUsed) {
      setAlchemistMode(!alchemistSustainUsed ? 'SUSTAIN' : 'POISON');
    } else if (alchemistMode === 'SUSTAIN' && alchemistSustainUsed) {
      setAlchemistMode(!alchemistCleanseUsed ? 'CLEANSE' : 'POISON');
    } else if (alchemistMode === 'POISON' && alchemistPoisonUsed) {
      setAlchemistMode(!alchemistCleanseUsed ? 'CLEANSE' : 'SUSTAIN');
    }
  }, [
    isAlchemist,
    alchemistMode,
    alchemistCleanseUsed,
    alchemistSustainUsed,
    alchemistPoisonUsed,
  ]);

  useEffect(() => {
    if (isNightRider) {
      setNightRiderSteer(nightRiderDefaultSteer);
    }
  }, [isNightRider, nightRiderDefaultSteer]);

  // Đóng băng mốc thời gian local khi Pause để auto-advance không nhảy sớm khi Resume
  useEffect(() => {
    if (isPaused) {
      if (pausedAtLocalRef.current === null) {
        pausedAtLocalRef.current = Date.now();
      }
      return;
    }
    if (pausedAtLocalRef.current !== null) {
      const pausedDuration = Math.max(0, Date.now() - pausedAtLocalRef.current);
      pausedAtLocalRef.current = null;
      turnStartedAtRef.current += pausedDuration;
      if (actionFinishedAtRef.current !== null) {
        actionFinishedAtRef.current += pausedDuration;
      }
    }
  }, [isPaused]);

  // Tự động tắt thông báo xác nhận sau 2.5s để màn hình ngủ 1 máy trở về trung tính giống hệt lượt giả
  useEffect(() => {
    if (!isCooldownAfterAction || isPaused) return;
    const elapsedMs =
      actionFinishedAtRef.current !== null ? Math.max(0, Date.now() - actionFinishedAtRef.current) : 0;
    const neutralDelayMs = Math.min(2500, postConfirmDelayMsRef.current);
    const remainingCooldownMs = Math.max(0, neutralDelayMs - elapsedMs);
    const timerId = window.setTimeout(() => {
      setIsCooldownAfterAction(false);
    }, remainingCooldownMs);
    return () => window.clearTimeout(timerId);
  }, [isCooldownAfterAction, isPaused]);

  const serverClockOffsetMs = state.serverClockOffsetMs ?? 0;
  const isNightIntroActive =
    publicView?.phase === 'NIGHT' &&
    (publicView?.nightIntroUntil != null ||
      (isPaused && publicView?.nightIntroPausedRemainingMs != null));

  const introSecondsLeft = useServerCountdown({
    deadlineAt: publicView?.phase === 'NIGHT' ? publicView?.nightIntroUntil : null,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds:
      publicView?.nightIntroPausedRemainingMs != null
        ? Math.ceil(publicView.nightIntroPausedRemainingMs / 1000)
        : null,
    fallbackSeconds: 0,
  });

  const privateTurnDeadlineAt =
    publicView?.phase === 'NIGHT' && !isNightIntroActive
      ? (privateView?.turnDeadlineAt ?? null)
      : null;
  const privateTurnPausedSec = privateView?.turnPausedRemainingSeconds ?? null;

  const rawNightTurnSecondsLeft = useServerCountdown({
    deadlineAt: privateTurnDeadlineAt,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds: privateTurnPausedSec,
    fallbackSeconds: 0,
  });
  const nightTurnSecondsLeft =
    !isSingleDevice &&
    publicView?.phase === 'NIGHT' &&
    !isNightIntroActive &&
    (privateTurnDeadlineAt != null || (isPaused && privateTurnPausedSec != null))
      ? rawNightTurnSecondsLeft
      : null;

  // Đặt lại mốc thời gian lượt 1 ngay khi Night Intro vừa kết thúc để không tính gộp thời gian intro vào sàn chờ
  useEffect(() => {
    const wasActive = prevNightIntroActiveRef.current;
    prevNightIntroActiveRef.current = isNightIntroActive;
    if (wasActive && !isNightIntroActive) {
      turnStartedAtRef.current = Date.now();
    }
  }, [isNightIntroActive]);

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

  // Reset trạng thái thao tác khi sang lượt mới / đổi người chơi (không phụ thuộc canActCurrentTurn để tránh reset mất hasSubmitted sau khi gửi)
  useEffect(() => {
    isAdvancingRef.current = false;
    if (submitSleepTimerRef.current !== null) {
      window.clearTimeout(submitSleepTimerRef.current);
      submitSleepTimerRef.current = null;
    }
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (sleepNoticeTimerRef.current !== null) {
      window.clearTimeout(sleepNoticeTimerRef.current);
      sleepNoticeTimerRef.current = null;
    }
    if (hurryTimerRef.current !== null) {
      window.clearTimeout(hurryTimerRef.current);
      hurryTimerRef.current = null;
    }
    hasSubmittedRef.current = false;
    setHasSubmitted(false);
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
    setShowingResult(false);
    setSelectedTargetId(null);
    setCupidTargets([]);
    setHoodlumTargets([]);
    setPiedPiperTargets([]);
    setTransporterTargets([]);
    setArsonistMode('DOUSE');
    setArsonistTargets([]);
    setAlchemistMode(
      !alchemistCleanseUsed
        ? 'CLEANSE'
        : !alchemistSustainUsed
        ? 'SUSTAIN'
        : 'POISON'
    );
    setNightRiderSteer(nightRiderDefaultSteer);
    setNightRiderPatrolId(null);
    setWolfTargets([]);
    setWitchPoisonTargetId(null);
    setIsWitchHeal(false);
    setWitchHealTargetId(null);
    setIsCurseAction(null);
    setIsTroublemakerActive(null);
    setNotice('');
    setSleepNotice('');
    setShowActionHurryBanner(false);
    if (isSingleDevice) {
      setMode('sleep');
    }
  }, [
    isSingleDevice,
    currentTurnInfo?.turnIndex,
    privateView?.turnKey,
    publicView?.roundNumber,
    publicView?.gameGeneration,
  ]);

  const [multiTurnUnlocked, setMultiTurnUnlocked] = useState(false);

  // Giữ màn hình tối (sleep) khi sang lượt mới ở MULTI_DEVICE; không rung và không tự bật sáng bài trước mặt cả bàn
  useEffect(() => {
    setMultiTurnUnlocked(false);
  }, [
    isSingleDevice,
    currentTurnInfo?.turnIndex,
    privateView?.turnKey,
    publicView?.roundNumber,
    publicView?.gameGeneration,
  ]);

  useEffect(() => {
    if (!isSingleDevice && !canAct && !isWolfWaitingTeammates && !showingResult) {
      setMultiTurnUnlocked(false);
    }
  }, [isSingleDevice, canAct, isWolfWaitingTeammates, showingResult]);

  // Luôn giữ Sleep Overlay ở cả Single-device lẫn Multi-device cho tới khi người chơi chủ động chạm mở lượt
  useEffect(() => {
    if (isSingleDevice) {
      if (showingResult) {
        setMode('action');
      } else if (!canAct) {
        setMode('sleep');
      }
      return;
    }

    if (showingResult || ((canAct || isWolfWaitingTeammates) && multiTurnUnlocked)) {
      if (submitSleepTimerRef.current !== null) {
        window.clearTimeout(submitSleepTimerRef.current);
        submitSleepTimerRef.current = null;
      }
      setMode('action');
    } else {
      setMode('sleep');
    }
  }, [isSingleDevice, canAct, showingResult, isWolfWaitingTeammates, multiTurnUnlocked]);

  // Single-device Smart Fake Delay & Anti-timing-leak: giữ phân phối thời gian đồng đều giữa lượt thật và lượt giả
  useEffect(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (hurryTimerRef.current !== null) {
      window.clearTimeout(hurryTimerRef.current);
      hurryTimerRef.current = null;
    }

    if (
      !isSingleDevice ||
      publicView?.phase !== 'NIGHT' ||
      isNightIntroActive ||
      isPaused
    ) {
      return;
    }

    const turnKey = currentTurnInfo?.turnKey ?? '';
    const isInvestigationTurn = INVESTIGATION_TURN_KEYS.has(turnKey);
    const audioDurationMs = NARRATION_PROMPTS[turnKey]?.durationMs ?? 5000;
    const introLeadMs =
      currentTurnInfo?.turnIndex === 1 && !publicView?.nightIntroUntil ? 4500 : 0;

    if (!turnScheduleRef.current) {
      turnScheduleRef.current = createSingleDeviceNightTurnSchedule({
        audioDurationMs,
        isInvestigationTurn,
        introLeadMs,
      });
    }
    const schedule = turnScheduleRef.current;
    const didSubmit = hasSubmitted || hasSubmittedRef.current;
    const isWaitingRealPlayer = Boolean(privateView?.canActCurrentTurn && !didSubmit);

    // Phát night_hurry_up đồng nhất cả lượt thật (khi chưa bấm xong) và ~18% lượt giả, không bao giờ cắt ngang giọng chính
    const targetHurryAtMs = isWaitingRealPlayer ? schedule.realHurryAtMs : schedule.fakeHurryAtMs;
    if (targetHurryAtMs !== null && !hurryDispatchedRef.current && !didSubmit) {
      const elapsedSinceTurnStart = Math.max(0, Date.now() - turnStartedAtRef.current);
      const hurryDelayMs = Math.max(
        0,
        targetHurryAtMs - elapsedSinceTurnStart,
        audioController.getActiveVoiceRemainingMs() + 400
      );
      const dispatchHurry = () => {
        hurryTimerRef.current = null;
        if (hasSubmittedRef.current || hurryDispatchedRef.current) return;
        const remainingVoice = audioController.getActiveVoiceRemainingMs();
        if (remainingVoice > 0) {
          hurryTimerRef.current = window.setTimeout(dispatchHurry, remainingVoice + 400);
          return;
        }
        hurryDispatchedRef.current = true;
        audioController.playNarrationOverlay('night_hurry_up');
      };
      hurryTimerRef.current = window.setTimeout(dispatchHurry, hurryDelayMs);
    }

    // Lượt thật đang chờ người chơi thao tác: đợi vô thời hạn, không tự động skip
    if (isWaitingRealPlayer || mode !== 'sleep') {
      return () => {
        if (hurryTimerRef.current !== null) {
          window.clearTimeout(hurryTimerRef.current);
          hurryTimerRef.current = null;
        }
      };
    }

    const scheduleAdvance = () => {
      const now = Date.now();
      const delayMs = computeSingleDeviceAdvanceDelayMs({
        schedule,
        isRealSubmittedTurn: didSubmit,
        elapsedSinceTurnStartMs: now - turnStartedAtRef.current,
        elapsedSinceActionMs: now - (actionFinishedAtRef.current ?? now),
        activeVoiceRemainingMs: audioController.getActiveVoiceRemainingMs(),
      });

      autoAdvanceTimerRef.current = window.setTimeout(() => {
        autoAdvanceTimerRef.current = null;
        const remainingVoiceMs = audioController.getActiveVoiceRemainingMs();
        if (remainingVoiceMs > 0 && voiceDeferCountRef.current < 3) {
          voiceDeferCountRef.current += 1;
          autoAdvanceTimerRef.current = window.setTimeout(
            () => {
              autoAdvanceTimerRef.current = null;
              if (isAdvancingRef.current) return;
              isAdvancingRef.current = true;
              actions.advanceLocalTurn();
            },
            remainingVoiceMs + MIN_SILENCE_AFTER_VOICE_MS
          );
          return;
        }
        if (isAdvancingRef.current) return;
        isAdvancingRef.current = true;
        actions.advanceLocalTurn();
      }, delayMs);
    };

    scheduleAdvance();

    return () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      if (hurryTimerRef.current !== null) {
        window.clearTimeout(hurryTimerRef.current);
        hurryTimerRef.current = null;
      }
    };
  }, [
    isSingleDevice,
    mode,
    isPaused,
    publicView?.phase,
    publicView?.nightIntroUntil,
    isNightIntroActive,
    currentTurnInfo?.turnIndex,
    currentTurnInfo?.turnKey,
    privateView?.canActCurrentTurn,
    hasSubmitted,
    actions,
  ]);

  // Single-device: Khi người chơi ĐÃ cầm máy (mode === 'action'), chỉ nhắc nhẹ trên UI sau 25s, KHÔNG phát loa ngoài
  useEffect(() => {
    setShowActionHurryBanner(false);
    if (
      !isSingleDevice ||
      mode !== 'action' ||
      hasSubmitted ||
      publicView?.phase !== 'NIGHT' ||
      isNightIntroActive ||
      isPaused
    ) {
      return;
    }

    const timerId = window.setTimeout(() => {
      setShowActionHurryBanner(true);
    }, 25000);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [
    isSingleDevice,
    mode,
    isPaused,
    hasSubmitted,
    publicView?.phase,
    isNightIntroActive,
    currentTurnInfo?.turnIndex,
    privateView?.turnKey,
  ]);

  useEffect(() => {
    document.body.classList.toggle('night-sleep-active', mode === 'sleep');
    return () => document.body.classList.remove('night-sleep-active');
  }, [mode]);

  const maxPiedPiperTargets = Math.min(2, validTargets.length);
  const isPiedPiperValid = piedPiperTargets.length === maxPiedPiperTargets && maxPiedPiperTargets > 0;

  const finishSingleDeviceTurn = () => {
    // Không gọi audioController.stopVoice(false) để tránh cắt ngang giọng Quản trò làm lộ vai
    hasSubmittedRef.current = true;
    actionFinishedAtRef.current = Date.now();
    postConfirmDelayMsRef.current =
      turnScheduleRef.current?.postConfirmDelayMs ?? computeSingleDevicePostConfirmDelayMs();
    setIsCooldownAfterAction(true);
  };

  const handleConfirmAction = async (overrideSkip = false) => {
    if (!privateView || isSubmittingRef.current) return;
    if (isPaused) {
      setNotice('Ván đấu đang tạm dừng. Vui lòng chờ Quản trò tiếp tục.');
      return;
    }
    if (!isSingleDevice && !state.isConnected) {
      setNotice('Mất kết nối máy chủ. Vui lòng chờ kết nối lại.');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    try {
      if (isWitch) {
        if (overrideSkip) {
          await actions.sendNightAction('witch', {
            heal: false,
            healTargetId: null,
            poisonTargetId: null,
          });
        } else {
          if (disallowBothWitchPotions && isWitchHeal && witchPoisonTargetId) {
            setNotice('Luật phòng không cho phép dùng cả Bình Cứu và Bình Độc trong cùng một đêm.');
            return;
          }
          if (isWitchHeal && isWitchSingleVictimChoice && !validWitchHealTargetId) {
            setNotice('Chế độ cứu 1 người: vui lòng chọn 1 nạn nhân cụ thể để cứu.');
            return;
          }
          await actions.sendNightAction('witch', {
            heal: isWitchHeal,
            healTargetId: isWitchHeal
              ? isWitchSingleVictimChoice
                ? validWitchHealTargetId
                : primaryVictimId
              : null,
            poisonTargetId: witchPoisonTargetId,
          });
        }
      } else if (isCupid) {
        if (overrideSkip) {
          await actions.sendNightAction('cupid', { targetId: null, isSkip: true });
        } else {
          if (cupidTargets.length !== 2 || cupidTargets[0] === cupidTargets[1]) {
            setNotice('Vui lòng chọn đủ 2 người chơi khác nhau để ghép đôi.');
            return;
          }
          await actions.sendNightAction('cupid', {
            target1: cupidTargets[0],
            target2: cupidTargets[1],
          });
        }
      } else if (isHoodlum) {
        if (overrideSkip) {
          await actions.sendNightAction('hoodlum', { targetId: null, isSkip: true });
        } else {
          if (hoodlumTargets.length !== 2 || hoodlumTargets[0] === hoodlumTargets[1]) {
            setNotice('Vui lòng chọn đủ 2 người chơi khác nhau làm kẻ thù.');
            return;
          }
          await actions.sendNightAction('hoodlum', {
            target1: hoodlumTargets[0],
            target2: hoodlumTargets[1],
          });
        }
      } else if (isMason) {
        await actions.sendNightAction('mason', {});
      } else if (isMinion) {
        await actions.sendNightAction('minion', {});
      } else if (isWildChild) {
        if (overrideSkip) {
          await actions.sendNightAction('wild_child', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người làm thần tượng.');
            return;
          }
          await actions.sendNightAction('wild_child', {
            targetId: selectedTargetId,
          });
        }
      } else if (isDireWolf) {
        if (overrideSkip) {
          await actions.sendNightAction('dire_wolf', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người làm bạn đồng hành.');
            return;
          }
          await actions.sendNightAction('dire_wolf', {
            targetId: selectedTargetId,
          });
        }
      } else if (isWolfAccursed) {
        if (!overrideSkip && isCurseAction && isAccursedCurseBlocked) {
          setNotice('Nạn nhân là Sói đồng đội — không thể dùng phép Nguyền hóa Sói.');
          return;
        }
        const curseTargetId =
          !overrideSkip && isCurseAction && accursedVictimId ? accursedVictimId : null;
        await actions.sendNightAction('wolf_accursed', {
          curseTargetId,
        });
      } else if (isBigBadWolf) {
        if (overrideSkip) {
          await actions.sendNightAction('big_bad_wolf', {
            targetId: null,
            isSkip: true,
          });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 nạn nhân để cắn xé thêm.');
            return;
          }
          await actions.sendNightAction('big_bad_wolf', {
            targetId: selectedTargetId,
          });
        }
      } else if (isTroublemaker) {
        if (!overrideSkip && isTroublemakerActive === null) {
          setNotice('Vui lòng chọn Kích hoạt hoặc Bỏ qua.');
          return;
        }
        await actions.sendNightAction('troublemaker', {
          activate: overrideSkip ? false : Boolean(isTroublemakerActive),
        });
      } else if (isFox) {
        if (overrideSkip || privateView?.skills?.foxLostPower) {
          await actions.sendNightAction('fox', { isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người làm tâm điểm để Con Cáo đánh hơi hoặc bấm Bỏ qua.');
            return;
          }
          await actions.sendNightAction('fox', {
            targetId: selectedTargetId,
            isSkip: false,
          });
        }
      } else if (isWhiteWolf) {
        if (overrideSkip || validTargets.length === 0) {
          await actions.sendNightAction('white_wolf', {
            targetId: null,
            isSkip: true,
          });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 Sói đồng đội để ám sát hoặc bấm Bỏ qua.');
            return;
          }
          await actions.sendNightAction('white_wolf', {
            targetId: selectedTargetId,
            isSkip: false,
          });
        }
      } else if (isAuraSeer) {
        if (overrideSkip) {
          await actions.sendNightAction('aura_seer', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người để quan sát vầng hào quang.');
            return;
          }
          await actions.sendNightAction('aura_seer', {
            targetId: selectedTargetId,
          });
        }
      } else if (isPi) {
        if (overrideSkip) {
          await actions.sendNightAction('pi', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 nghi phạm để điều tra cụm 3 người.');
            return;
          }
          await actions.sendNightAction('pi', {
            targetId: selectedTargetId,
          });
        }
      } else if (isSpellcaster) {
        if (overrideSkip) {
          await actions.sendNightAction('spellcaster', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người để phù phép câm lặng.');
            return;
          }
          await actions.sendNightAction('spellcaster', {
            targetId: selectedTargetId,
          });
        }
      } else if (isDoppelganger) {
        if (overrideSkip) {
          await actions.sendNightAction('doppelganger', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người làm bản sao.');
            return;
          }
          await actions.sendNightAction('doppelganger', {
            targetId: selectedTargetId,
          });
        }
      } else if (isPiedPiper) {
        if (overrideSkip) {
          await actions.sendNightAction('pied_piper', { targetIds: [], isSkip: true });
        } else {
          if (piedPiperTargets.length !== maxPiedPiperTargets) {
            setNotice(`Vui lòng chọn đủ ${maxPiedPiperTargets} người để thôi miên.`);
            return;
          }
          await actions.sendNightAction('pied_piper', {
            targetIds: piedPiperTargets,
          });
        }
      } else if (isCultLeader) {
        if (overrideSkip) {
          await actions.sendNightAction('cult_leader', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người để kết nạp vào giáo phái.');
            return;
          }
          await actions.sendNightAction('cult_leader', {
            targetId: selectedTargetId,
          });
        }
      } else if (isTransporter) {
        if (overrideSkip) {
          await actions.sendNightAction('transporter', { isSkip: true });
        } else {
          if (transporterTargets.length !== 2 || transporterTargets[0] === transporterTargets[1]) {
            setNotice('Vui lòng chọn đúng 2 người chơi khác nhau để hoán đổi.');
            return;
          }
          await actions.sendNightAction('transporter', {
            target1: transporterTargets[0],
            target2: transporterTargets[1],
          });
        }
      } else if (isMedium) {
        if (overrideSkip || validTargets.length === 0) {
          await actions.sendNightAction('medium', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người đã chết để gọi hồn hoặc bấm Bỏ qua.');
            return;
          }
          await actions.sendNightAction('medium', {
            targetId: selectedTargetId,
          });
        }
      } else if (isArsonist) {
        if (overrideSkip) {
          await actions.sendNightAction('arsonist', { isSkip: true });
        } else if (arsonistMode === 'IGNITE') {
          if (dousedPlayerIds.length === 0) {
            setNotice('Chưa có người chơi còn sống nào bị tưới xăng để châm lửa.');
            return;
          }
          await actions.sendNightAction('arsonist', { mode: 'IGNITE' });
        } else {
          if (arsonistTargets.length === 0) {
            setNotice(`Vui lòng chọn ${arsonistMaxDouse === 1 ? '1 người' : '1 hoặc 2 người'} để tưới xăng hoặc bấm Bỏ qua.`);
            return;
          }
          await actions.sendNightAction('arsonist', {
            mode: 'DOUSE',
            targetIds: arsonistTargets,
          });
        }
      } else if (isPlaguebearer) {
        if (overrideSkip || validTargets.length === 0) {
          await actions.sendNightAction('plaguebearer', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice(
              pestilenceAwakened
                ? 'Vui lòng chọn 1 người để kết liễu hoặc bấm Bỏ qua.'
                : 'Vui lòng chọn 1 người để gieo mầm bệnh hoặc bấm Bỏ qua.'
            );
            return;
          }
          await actions.sendNightAction('plaguebearer', {
            targetId: selectedTargetId,
          });
        }
      } else if (isAlchemist) {
        if (overrideSkip || alchemistAllUsed || validTargets.length === 0) {
          await actions.sendNightAction('alchemist', { isSkip: true });
        } else {
          const isModeUsed =
            (alchemistMode === 'CLEANSE' && alchemistCleanseUsed) ||
            (alchemistMode === 'SUSTAIN' && alchemistSustainUsed) ||
            (alchemistMode === 'POISON' && alchemistPoisonUsed);
          if (isModeUsed) {
            setNotice('Đan dược này đã hết lượt dùng. Hãy chọn đan khác hoặc bấm Bỏ qua.');
            return;
          }
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người chơi để dùng đan dược hoặc bấm Bỏ qua.');
            return;
          }
          await actions.sendNightAction('alchemist', {
            mode: alchemistMode,
            targetId: selectedTargetId,
          });
        }
      } else if (isNightRider) {
        await actions.sendNightAction('night_rider', {
          steerDirection: nightRiderSteer,
          patrolTargetId: nightRiderBoostUsed ? null : (nightRiderPatrolId || null),
        });
      } else if (isVigilante) {
        if (overrideSkip || validTargets.length === 0) {
          await actions.sendNightAction('vigilante', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 mục tiêu để bắn hoặc bấm Bỏ qua để giữ đạn.');
            return;
          }
          await actions.sendNightAction('vigilante', {
            targetId: selectedTargetId,
          });
        }
      } else if (isVoodooWolf) {
        if (overrideSkip || validTargets.length === 0 || voodooChargesLeft === 0) {
          await actions.sendNightAction('voodoo_wolf', { targetId: null, isSkip: true });
        } else {
          if (!selectedTargetId) {
            setNotice('Vui lòng chọn 1 người để trù yểm hoặc bấm Bỏ qua để dành lượt.');
            return;
          }
          await actions.sendNightAction('voodoo_wolf', {
            targetId: selectedTargetId,
          });
        }
      } else if (isWolfPack) {
        if (overrideSkip) {
          if (!skipPolicy.canSkip) {
            setNotice('Luật phòng không cho phép bầy Sói bỏ qua lượt cắn.');
            return;
          }
          await actions.sendNightAction('wolf_pack', {
            targetId: null,
            targetIds: [],
            isSkip: true,
          });
        } else if (isWolfDoubleKill) {
          if (wolfTargets.length !== 2 || wolfTargets[0] === wolfTargets[1]) {
            setNotice('Vui lòng chọn đủ 2 nạn nhân khác nhau (Sói Con đã hy sinh).');
            return;
          }
          await actions.sendNightAction('wolf_pack', {
            targetIds: wolfTargets,
          });
        } else {
          if (!skipPolicy.canSkip && selectedTargetId === null) {
            setNotice('Luật phòng không cho phép bầy Sói bỏ qua lượt cắn.');
            return;
          }
          await actions.sendNightAction('wolf_pack', {
            targetId: selectedTargetId,
            targetIds: selectedTargetId ? [selectedTargetId] : [],
            isSkip: selectedTargetId === null,
          });
        }
      } else {
        if (overrideSkip) {
          await actions.sendNightAction(privateView.roleId, {
            targetId: null,
            isSkip: true,
          });
        } else {
          await actions.sendNightAction(privateView.roleId, {
            targetId: selectedTargetId,
            isSkip: selectedTargetId === null,
          });
        }
      }

      if (hurryTimerRef.current !== null) {
        window.clearTimeout(hurryTimerRef.current);
        hurryTimerRef.current = null;
      }
      hasSubmittedRef.current = true;
      setHasSubmitted(true);
      const successMsg = overrideSkip
        ? isWolfPack
          ? '✓ Bầy Sói đã bỏ qua lượt cắn đêm nay.'
          : isBigBadWolf
          ? '✓ Sói Đại Ca đã bỏ qua lượt cắn thêm.'
          : isWhiteWolf
          ? '✓ Sói Trắng đã bỏ qua đêm nay.'
          : isFox
          ? '✓ Cáo bỏ qua lượt đánh hơi đêm nay.'
          : isVoodooWolf
          ? '✓ Sói Trù Yểm đã bỏ qua, giữ lại lượt trù yểm.'
          : '✓ Đã bỏ qua hành động đêm nay.'
        : isMason
        ? '✓ Đã nhận diện anh em Hội Tam Điểm.'
        : isMinion
        ? '✓ Đã nhận diện bầy Ma Sói.'
        : isWhiteWolf
        ? '✓ Sói Trắng đã chọn mục tiêu.'
        : isCupid
        ? '✓ Đã bắn mũi tên ghép đôi hai người chơi.'
        : isWildChild
        ? '✓ Đã chọn xong thần tượng.'
        : isDireWolf
        ? '✓ Đã chọn bạn đồng hành.'
        : isHoodlum
        ? '✓ Đã chọn 2 kẻ thù cần loại bỏ.'
        : isWolfAccursed
        ? isCurseAction
          ? '✓ Đã nguyền nạn nhân thành Ma Sói.'
          : '✓ Đã bỏ qua lượt nguyền, giữ lại phép.'
        : isBigBadWolf
        ? '✓ Đã chọn mục tiêu cắn thêm.'
        : isAuraSeer
        ? '✓ Đã soi hào quang người chơi.'
        : isFox
        ? privateView?.skills?.foxLostPower
          ? '✓ Cáo bỏ qua lượt đánh hơi đêm nay.'
          : '✓ Cáo đã đánh hơi nhóm 3 người.'
        : isPi
        ? '✓ Thám tử đã điều tra nhóm tình nghi.'
        : isSpellcaster
        ? '✓ Đã phù phép câm lặng mục tiêu.'
        : isTroublemaker
        ? isTroublemakerActive
          ? '✓ Đã kích hoạt: hôm nay làng sẽ treo cổ 2 người!'
          : '✓ Đã bỏ qua, giữ lại quyền năng cho đêm sau.'
        : isDoppelganger
        ? '✓ Đã chọn người để sao chép vai.'
        : isPiedPiper
        ? '✓ Đã cất tiếng sáo thôi miên.'
        : isCultLeader
        ? '✓ Đã kết nạp tín đồ mới.'
        : isNightRider
        ? nightRiderPatrolId && !nightRiderBoostUsed
          ? `✓ Đã bẻ lái ${nightRiderSteer === 'LEFT' ? 'Trái' : 'Phải'} và kích hoạt Bứt Tốc.`
          : `✓ Đã chốt hướng bẻ lái ${nightRiderSteer === 'LEFT' ? 'Trái' : 'Phải'}.`
        : isVoodooWolf
        ? '✓ Đã gieo bùa trù yểm (khóa miệng & khóa bỏ phiếu ngày mai).'
        : '✓ Đã xác nhận hành động đêm.';
      setNotice(successMsg);
      const shouldShowResult =
        INVESTIGATION_TURN_KEYS.has(currentTurnKey) &&
        !overrideSkip &&
        !(isFox && privateView?.skills?.foxLostPower) &&
        Boolean(selectedTargetId);

      if (shouldShowResult) {
        setShowingResult(true);
        if (resultTimerRef.current !== null) {
          window.clearTimeout(resultTimerRef.current);
        }
        resultTimerRef.current = window.setTimeout(() => {
          resultTimerRef.current = null;
          if (isSingleDevice) {
            finishSingleDeviceTurn();
          }
          setShowingResult(false);
          setMode('sleep');
          setNotice('');
        }, 8000);
      } else {
        if (submitSleepTimerRef.current !== null) {
          window.clearTimeout(submitSleepTimerRef.current);
        }
        if (isSingleDevice) {
          finishSingleDeviceTurn();
          setMode('sleep');
          setNotice('');
        } else if (!isWolfPack) {
          submitSleepTimerRef.current = window.setTimeout(() => {
            submitSleepTimerRef.current = null;
            setMultiTurnUnlocked(false);
            setMode('sleep');
            setNotice('');
          }, 250);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi gửi hành động';
      setNotice(msg);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleDismissResult = () => {
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
    if (isSingleDevice) {
      finishSingleDeviceTurn();
    }
    setShowingResult(false);
    setMode('sleep');
    setNotice('');
  };

  const handleTapToAct = () => {
    if (isPaused) return;
    void audioController.unlockAudio(2500, { replayPendingTurn: false });
    if (!isSingleDevice) {
      setMode('action');
      return;
    }

    if (isCooldownAfterAction || isNightIntroActive) {
      return;
    }

    if (canAct && !hasSubmitted) {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      if (hurryTimerRef.current !== null) {
        window.clearTimeout(hurryTimerRef.current);
        hurryTimerRef.current = null;
      }
      setSleepNotice('');
      setMode('action');
    } else {
      if (sleepNoticeTimerRef.current !== null) {
        window.clearTimeout(sleepNoticeTimerRef.current);
      }
      setSleepNotice('Chưa đến lượt của bạn');
      sleepNoticeTimerRef.current = window.setTimeout(() => {
        sleepNoticeTimerRef.current = null;
        setSleepNotice('');
      }, 2000);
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

  const handleSelectTarget = (tId: PlayerId) => {
    if (isWolfDoubleKill) {
      setWolfTargets((prev) => {
        if (prev.includes(tId)) {
          return prev.filter((id) => id !== tId);
        }
        if (prev.length < 2) {
          return [...prev, tId];
        }
        return [prev[0], tId];
      });
    } else if (isCupid) {
      setCupidTargets((prev) => {
        if (prev.includes(tId)) {
          return prev.filter((id) => id !== tId);
        }
        if (prev.length < 2) {
          return [...prev, tId];
        }
        return [prev[0], tId];
      });
    } else if (isHoodlum) {
      setHoodlumTargets((prev) => {
        if (prev.includes(tId)) {
          return prev.filter((id) => id !== tId);
        }
        if (prev.length < 2) {
          return [...prev, tId];
        }
        return [prev[0], tId];
      });
    } else if (isPiedPiper) {
      const maxTargets = Math.min(2, validTargets.length);
      setPiedPiperTargets((prev) => {
        if (prev.includes(tId)) {
          return prev.filter((id) => id !== tId);
        }
        if (prev.length < maxTargets) {
          return [...prev, tId];
        }
        if (maxTargets === 1) {
          return [tId];
        }
        return [prev[0], tId];
      });
    } else if (isTransporter) {
      setTransporterTargets((prev) => {
        if (prev.includes(tId)) {
          return prev.filter((id) => id !== tId);
        }
        if (prev.length < 2) {
          return [...prev, tId];
        }
        return [prev[0], tId];
      });
    } else if (isArsonist) {
      const maxDouse = Math.min(arsonistMaxDouse, validTargets.length);
      setArsonistTargets((prev) => {
        if (prev.includes(tId)) {
          return prev.filter((id) => id !== tId);
        }
        if (prev.length < maxDouse) {
          return [...prev, tId];
        }
        if (maxDouse === 1) {
          return [tId];
        }
        return [prev[0], tId];
      });
    } else {
      const nextTarget = selectedTargetId === tId ? null : tId;
      setSelectedTargetId(nextTarget);
      if (!isSingleDevice && isWolfPack && !isWolfDoubleKill) {
        void actions.sendWolfDraft?.(nextTarget).catch(() => undefined);
      }
    }
  };

  const isCupidValid = cupidTargets.length === 2 && cupidTargets[0] !== cupidTargets[1];
  const isHoodlumValid = hoodlumTargets.length === 2 && hoodlumTargets[0] !== hoodlumTargets[1];
  const isTransporterValid =
    transporterTargets.length === 2 && transporterTargets[0] !== transporterTargets[1];
  const isArsonistValid =
    arsonistMode === 'IGNITE'
      ? dousedPlayerIds.length > 0
      : arsonistTargets.length >= 1 && arsonistTargets.length <= arsonistMaxDouse;
  const isWolfDoubleValid = wolfTargets.length === 2 && wolfTargets[0] !== wolfTargets[1];
  const isWitchHealSelectionValid =
    !isWitchHeal || !isWitchSingleVictimChoice || Boolean(validWitchHealTargetId);
  const isWitchHasSelection = isWitchHeal || Boolean(witchPoisonTargetId);
  const isWitchValid = witchBothUsed || (isWitchHasSelection && isWitchHealSelectionValid);
  const canConfirm =
    isMason || isMinion
      ? true
      : isWolfDoubleKill
      ? isWolfDoubleValid
      : isWolfPack
      ? selectedTargetId !== null || wolfTargets.length > 0
      : isWitch
      ? isWitchValid
      : isCupid
      ? isCupidValid
      : isHoodlum
      ? isHoodlumValid
      : isTransporter
      ? isTransporterValid
      : isArsonist
      ? isArsonistValid
      : isAlchemist
      ? alchemistAllUsed ||
        (Boolean(selectedTargetId) &&
          !(
            (alchemistMode === 'CLEANSE' && alchemistCleanseUsed) ||
            (alchemistMode === 'SUSTAIN' && alchemistSustainUsed) ||
            (alchemistMode === 'POISON' && alchemistPoisonUsed)
          ))
      : isNightRider
      ? true
      : isPiedPiper
      ? isPiedPiperValid
      : isWolfAccursed
      ? isCurseAction === true
        ? !isAccursedCurseBlocked
        : isCurseAction === false || !accursedVictim
      : isTroublemaker
      ? isTroublemakerActive !== null
      : isFox
      ? Boolean(privateView?.skills?.foxLostPower) || Boolean(selectedTargetId)
      : Boolean(selectedTargetId);

  return (
    <main className={`night-screen app-page ${mode === 'sleep' ? 'night-sleep mode-sleep' : ''}`}>
      {/* Compact Host Control Bar cho Host kiêm Người chơi */}
      {isPlayerHost && <CompactHostControlBar onNavigate={onNavigate} />}

      {/* Night Intro Buffer Overlay (Single-device & Multi-device) */}
      {isNightIntroActive && (
        <div className="night-intro-overlay" role="status" aria-live="polite">
          <div className="stealth-moon-wrap" aria-hidden="true">
            <div className="stealth-moon-ring" />
            <div className="sleep-icon">☾</div>
          </div>
          <h1 className="night-intro-title">
            {isSingleDevice
              ? 'Đặt điện thoại ngửa giữa bàn · Cả làng nhắm mắt đi ngủ'
              : 'Úp điện thoại xuống bàn · Cả làng nhắm mắt đi ngủ'}
          </h1>
          <p className="night-intro-countdown">
            {introSecondsLeft > 0 ? `${introSecondsLeft} giây` : 'Đang bắt đầu đêm...'}
          </p>
          {isSingleDevice &&
            (ampState.isMuted ||
              ampState.levelPercent === 0 ||
              voiceState.isVoiceMuted ||
              audioStatus !== 'unlocked') && (
              <button
                type="button"
                className="night-intro-audio-warn-btn"
                onClick={() => {
                  if (ampState.isMuted) {
                    audioController.toggleMute();
                  }
                  if (ampState.levelPercent === 0) {
                    audioController.setVoiceAmplifierLevel(100);
                  }
                  if (voiceState.isVoiceMuted) {
                    audioController.setVoiceMuted(false);
                  }
                  void audioController.unlockAudio(2500, { replayPendingTurn: true });
                }}
              >
                <GameIcon name="volumeOn" size={16} />
                <span>Loa đang tắt — Chạm để bật trước khi nhắm mắt</span>
              </button>
            )}
          {state.isHost && (
            <button
              type="button"
              className="night-intro-pause-btn"
              onClick={() => void actions.hostPause()}
              aria-label="Tạm dừng trong lúc chuẩn bị đi ngủ"
            >
              <GameIcon name="pause" size={16} />
              <span>Tạm dừng</span>
            </button>
          )}
        </div>
      )}

      <header className="screen-header night-header">
        <div className="phase-label">
          <span className="status-ember" aria-hidden="true" />
          <span>
            TRỜI TỐI · ĐÊM THỨ {publicView?.roundNumber || 1}
            {currentTurnInfo && <b> • {currentTurnInfo.titleVi}</b>}
          </span>
        </div>

        <div className="night-header-actions">
          {!isSingleDevice && canAct && (
            <nav aria-label="Chế độ ban đêm" className="segmented-control">
              <button
                type="button"
                aria-pressed={mode === 'sleep'}
                onClick={() => setMode('sleep')}
                className={mode === 'sleep' ? 'segment active' : 'segment'}
              >
                Đêm tối
              </button>
              <button
                type="button"
                aria-pressed={mode === 'action'}
                onClick={() => setMode('action')}
                className={mode === 'action' ? 'segment active' : 'segment'}
              >
                Hành động
              </button>
            </nav>
          )}
          {!isSingleDevice && !state.isHost && (
            <>
              <button
                type="button"
                className={`night-voice-mute-btn is-stealth ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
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
                <span>{voiceState.isVoiceMuted ? 'Giọng: TẮT' : 'Giọng: BẬT'}</span>
              </button>
              {!voiceState.isVoiceMuted && audioStatus !== 'unlocked' && (
                <button
                  type="button"
                  className="night-voice-mute-btn is-stealth"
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
              <div className="night-more-menu-wrap" ref={headerMenuRef}>
                <button
                  type="button"
                  className="night-more-menu-btn is-stealth"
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
                      className="night-more-backdrop"
                      aria-label="Đóng tùy chọn"
                      onClick={() => setShowHeaderMenu(false)}
                    />
                    <div className="night-more-dropdown" role="menu">
                      <div className="night-more-sheet-head">
                        <span>Tùy chọn</span>
                        <button
                          type="button"
                          className="night-more-sheet-close"
                          onClick={() => setShowHeaderMenu(false)}
                          aria-label="Đóng"
                        >
                          ×
                        </button>
                      </div>
                      {onOpenRules && (
                        <button
                          type="button"
                          role="menuitem"
                          className="night-more-dropdown-item"
                          onClick={() => {
                            setShowHeaderMenu(false);
                            onOpenRules('roles');
                          }}
                        >
                          Luật &amp; Vai trò
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        className="night-more-dropdown-item is-danger"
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
          {isSingleDevice && state.isHost && mode !== 'action' && (
            <>
              <SpeakerAmplifierControl variant="header" allowTestSample={false} />
              <button
                type="button"
                className={`night-pause-btn ${isPaused ? 'is-paused' : ''}`}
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
                <span>{isPaused ? 'Tiếp tục' : 'Tạm dừng'}</span>
              </button>
              <button
                type="button"
                className={`night-voice-mute-btn ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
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
                <span>{voiceState.isVoiceMuted ? 'Giọng: TẮT' : 'Giọng: BẬT'}</span>
              </button>
              <div className="night-more-menu-wrap" ref={headerMenuRef}>
                <button
                  type="button"
                  className="night-more-menu-btn"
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
                      className="night-more-backdrop"
                      aria-label="Đóng tùy chọn quản trò"
                      onClick={() => setShowHeaderMenu(false)}
                    />
                    <div className="night-more-dropdown" role="menu">
                      <div className="night-more-sheet-head">
                        <span>Tùy chọn quản trò</span>
                        <button
                          type="button"
                          className="night-more-sheet-close"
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
                        className="night-more-dropdown-item"
                        onClick={() => audioController.setMuteDayVoice(!voiceState.muteDayVoice)}
                      >
                        <span>{voiceState.muteDayVoice ? '✓ ' : ''}Tắt đọc ban ngày</span>
                      </button>
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={voiceState.muteWhenPaused}
                        className="night-more-dropdown-item"
                        onClick={() => audioController.setMuteWhenPaused(!voiceState.muteWhenPaused)}
                      >
                        <span>{voiceState.muteWhenPaused ? '✓ ' : ''}Tự im khi Pause</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="night-more-dropdown-item is-danger"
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
          className={`night-connection-banner ${state.error ? 'is-error' : ''}`}
          role={state.error ? 'alert' : 'status'}
        >
          <span>
            {state.error
              ? state.error.message
              : state.isConnecting
              ? 'Đang kết nối lại máy chủ...'
              : 'Mất kết nối máy chủ. Thao tác tạm khóa cho đến khi kết nối lại.'}
          </span>
        </div>
      )}

      {wakeLockBlocked && !wakeLockDismissed && (
        <div className="wake-lock-warning-banner" role="status">
          <span>
            Trình duyệt không giữ sáng màn hình (có thể do Tiết kiệm pin iOS). Hãy giữ màn hình sáng để loa không bị ngắt.
          </span>
          <button
            type="button"
            className="wake-lock-warning-dismiss"
            aria-label="Đóng cảnh báo giữ sáng màn hình"
            onClick={() => setWakeLockDismissed(true)}
          >
            ×
          </button>
        </div>
      )}

      {/* 1. Màn hình Đêm Tĩnh Lặng */}
      {mode === 'sleep' && (
        <section className="night-content sleep-content" aria-live="polite">
          <div className="stealth-moon-wrap" aria-hidden="true">
            <div className="stealth-moon-ring" />
            <div className="sleep-icon">☾</div>
          </div>

          <div className="night-calling-card">
            <span className="turn-step-pill">
              {currentTurnInfo?.totalTurns
                ? `LƯỢT ${currentTurnInfo.turnIndex ?? 1} / ${currentTurnInfo.totalTurns}`
                : 'ĐÊM TỐI'}
            </span>
            <h1 className="night-calling-title">
              {currentTurnInfo ? currentTurnInfo.titleVi : 'Đêm tĩnh lặng'}
            </h1>
            <p className="night-calling-hint">
              {isSingleDevice
                ? 'Hãy nhắm mắt và lắng nghe lời quản trò.'
                : privateView?.isAlive === false
                ? `Bạn đã rời cuộc chơi · Đang theo dõi ban đêm (còn ${(publicView?.players ?? []).filter((p) => p.isAlive).length} người sống)`
                : canAct
                ? 'Đến lượt bạn thức giấc!'
                : 'Hãy nhắm mắt và lắng nghe lời quản trò.'}
            </p>
          </div>

          {!isSingleDevice && (canAct || isWolfWaitingTeammates) && !multiTurnUnlocked && (
            <div className="multi-unlock-wrap">
              {isPaused && (
                <p className="night-paused-inline-notice" role="status">
                  <GameIcon name="pause" size={14} /> Ván đấu đang tạm dừng — tạm khóa mở lượt.
                </p>
              )}
              <button
                type="button"
                className="jump-to-action-btn neutral-tap-btn"
                disabled={isPaused}
                onClick={() => {
                  if (isPaused) return;
                  void audioController.unlockAudio(2500, { replayPendingTurn: false });
                  setMultiTurnUnlocked(true);
                }}
              >
                <span>
                  {isPaused
                    ? 'Đang tạm dừng — Tạm khóa mở lượt'
                    : isWolfWaitingTeammates
                    ? 'Chạm để xem trạng thái bầy Sói'
                    : 'Chạm để mở lượt của bạn'}
                </span>
              </button>
            </div>
          )}

          {isSingleDevice ? (
            <>
              {audioStatus !== 'unlocked' && (
                <button
                  type="button"
                  className="sleep-audio-unlock-btn"
                  onClick={() => {
                    void audioController.unlockAudio(2500, { replayPendingTurn: true });
                  }}
                >
                  <GameIcon name="volumeOn" /> Bật loa Quản trò
                </button>
              )}

              {isCooldownAfterAction && (
                <p className="sleep-turn-confirmation" role="status">
                  ✓ Đã ghi nhận · Hãy đặt máy xuống và nhắm mắt lại
                </p>
              )}

              <button
                type="button"
                className="jump-to-action-btn neutral-tap-btn"
                disabled={isCooldownAfterAction}
                onClick={handleTapToAct}
              >
                {isCooldownAfterAction ? 'Đang chờ cả làng nhắm mắt...' : 'Chạm để thực hiện lượt'}
              </button>

              {sleepNotice && !isCooldownAfterAction && (
                <p className="sleep-turn-notice" role="status">
                  {sleepNotice}
                </p>
              )}

              <p className="sleep-face-down-hint">Đặt điện thoại ngửa giữa bàn · Mọi người nhắm mắt</p>
            </>
          ) : (
            <>
              {privateView?.roleId && (
                <div className="night-role-peek-wrap">
                  <button
                    type="button"
                    className={`night-role-peek-pill ${isPeekingRole ? 'is-peeking' : ''}`}
                    aria-expanded={isPeekingRole}
                    aria-label="Giữ để xem vai trò bí mật của bạn"
                    onPointerDown={(e) => {
                      if (e.button !== undefined && e.button !== 0) return;
                      if (peekHoldTimerRef.current !== null) {
                        window.clearTimeout(peekHoldTimerRef.current);
                      }
                      peekHoldTimerRef.current = window.setTimeout(() => {
                        peekHoldTimerRef.current = null;
                        setIsPeekingRole(true);
                      }, 200);
                    }}
                    onPointerUp={() => {
                      if (peekHoldTimerRef.current !== null) {
                        window.clearTimeout(peekHoldTimerRef.current);
                        peekHoldTimerRef.current = null;
                      }
                      setIsPeekingRole(false);
                    }}
                    onPointerLeave={() => {
                      if (peekHoldTimerRef.current !== null) {
                        window.clearTimeout(peekHoldTimerRef.current);
                        peekHoldTimerRef.current = null;
                      }
                      setIsPeekingRole(false);
                    }}
                    onPointerCancel={() => {
                      if (peekHoldTimerRef.current !== null) {
                        window.clearTimeout(peekHoldTimerRef.current);
                        peekHoldTimerRef.current = null;
                      }
                      setIsPeekingRole(false);
                    }}
                    onBlur={() => {
                      if (peekHoldTimerRef.current !== null) {
                        window.clearTimeout(peekHoldTimerRef.current);
                        peekHoldTimerRef.current = null;
                      }
                      setIsPeekingRole(false);
                    }}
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
                    <span aria-hidden="true"><GameIcon name="eye" /></span>
                    <span>{isPeekingRole ? 'Thả tay để ẩn vai' : 'Giữ để xem vai'}</span>
                  </button>
                </div>
              )}

              <p className="sleep-face-down-hint">Hãy úp điện thoại xuống bàn</p>
            </>
          )}
        </section>
      )}

      {!isSingleDevice && mode === 'sleep' && isPeekingRole && privateView?.roleId && (() => {
        const faction = privateView.faction ?? roleDef.faction;
        const factionLabel =
          faction === 'WEREWOLF'
            ? 'PHE MA SÓI'
            : faction === 'THIRD_PARTY'
            ? 'PHE THỨ BA'
            : 'PHE DÂN LÀNG';
        const shortReminder = roleDef.shortDesc || 'Giữ kín vai trò của bạn.';
        const loverPlayer = privateView.loverId
          ? publicView?.players.find((p) => p.id === privateView.loverId)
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
            ? `#${loverPlayer.seatIndex} ${loverPlayer.name}`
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
        if (privateView.roleId === 'voodoo_wolf' && typeof voodooChargesLeft === 'number') {
          secretStatuses.push(`Lượt trù yểm còn lại: ${voodooChargesLeft} lần`);
        }
        if (privateView.skills?.isMuted) {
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
          <div className="role-peek-overlay" role="dialog" aria-label="Thông tin vai trò cá nhân">
            <div className={`role-peek-card faction-${faction}`}>
              <div className="role-peek-header">
                <span className={`role-peek-faction faction-${faction}`}>{factionLabel}</span>
                <span className="role-peek-cover-hint">Thả tay để che lại</span>
              </div>
              <div className="role-peek-body">
                {myRoleImage && !peekAvatarError ? (
                  <img
                    key={`peek-${privateView?.playerId ?? ''}-${myRoleId}-${myRoleImage}`}
                    src={myRoleImage}
                    alt=""
                    aria-hidden="true"
                    className="role-peek-art"
                    style={{ opacity: peekAvatarLoaded ? 1 : 0 }}
                    decoding="async"
                    draggable={false}
                    onLoad={() => setPeekAvatarLoaded(true)}
                    onError={() => setPeekAvatarError(true)}
                  />
                ) : (
                  <div className="role-peek-art-fallback" aria-hidden="true">✦</div>
                )}
                <div className="role-peek-info">
                  <strong className="role-peek-name">{roleDef.nameVi}</strong>
                  <p className="role-peek-desc">{shortReminder}</p>
                </div>
              </div>
              {secretStatuses.length > 0 && (
                <ul className="role-peek-status-list">
                  {secretStatuses.map((status) => (
                    <li key={status}>{status}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        );
      })()}

      {/* 3. Lượt Hành Động Bí Mật Trong Đêm */}
      {mode === 'action' && showNightActionWorkspace && (
        <section className="night-content role-content" aria-live="polite">
          <div className="role-heading">
            <div className="role-caller">
              {myRoleImage && !avatarError ? (
                <img
                  key={`action-${privateView?.playerId ?? ''}-${myRoleId}-${myRoleImage}`}
                  src={myRoleImage}
                  alt=""
                  aria-hidden="true"
                  className="night-role-avatar"
                  style={{ opacity: avatarLoaded ? 1 : 0 }}
                  decoding="async"
                  draggable={false}
                  onLoad={() => setAvatarLoaded(true)}
                  onError={() => setAvatarError(true)}
                />
              ) : (
                <span className="role-glyph" aria-hidden="true">✦</span>
              )}
              <div>
                <h2>{isWolfPack ? 'BẦY MA SÓI THỨC GIẤC' : `${roleDef.nameVi} THỨC GIẤC`}</h2>
                <small>HÃY HÀNH ĐỘNG TRONG YÊN LẶNG</small>
              </div>
            </div>
            <div className="role-heading-controls">
              {nightTurnSecondsLeft !== null && (
                <span
                  className={`timer-chip night-turn-timer-chip ${nightTurnSecondsLeft <= 10 ? 'is-urgent' : ''}`}
                  aria-live="off"
                  title="Thời gian còn lại của lượt đêm"
                >
                  <span className="timer-pulse-ember" aria-hidden="true" />
                  <span>{formatTime(nightTurnSecondsLeft)}</span>
                </span>
              )}
              {onOpenRules && (
                <button
                  type="button"
                  className="night-rules-quick-btn"
                  onClick={() => onOpenRules('roles')}
                  title="Tra cứu luật & vai trò"
                  style={{
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#e2e8f0',
                    borderRadius: '6px',
                    padding: '6px 10px',
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  <GameIcon name="scroll" size={14} /> Luật
                </button>
              )}
            </div>
          </div>

          {showingResult ? (
            <div className="investigation-result-panel">
              <div className="investigation-result-card">
                <span>KẾT QUẢ ĐIỀU TRA:</span>
                <strong>
                  {privateView?.investigationResult
                    ? renderInvestigationResult(privateView.investigationResult)
                    : 'Đang nhận kết quả điều tra...'}
                </strong>
              </div>
              <div className="role-actions">
                <button
                  type="button"
                  className="primary-confirm-btn"
                  onClick={handleDismissResult}
                >
                  <span>{isSingleDevice ? 'Đã nhớ · Nhắm mắt lại' : 'Đã nhớ · Úp màn hình'}</span>
                </button>
              </div>
            </div>
          ) : isWolfWaitingTeammates ? (
            (() => {
              const wolfIds = Array.from(
                new Set([
                  privateView!.playerId,
                  ...(privateView?.teammates ?? []).map((t) => t.id),
                  ...Object.keys(privateView?.skills?.wolfPackDrafts ?? {}),
                ])
              ).filter((wId) => {
                const wolfPlayer = publicView?.players.find((p) => p.id === wId);
                return !wolfPlayer || wolfPlayer.isAlive !== false;
              });
              const totalWolves = wolfIds.length;
              const finalCount = wolfIds.filter((wId) => wolfPackFinalConfirmedSet.has(wId)).length;
              const hasSelfFinalConfirmed = wolfPackFinalConfirmedSet.has(privateView!.playerId);
              const aliveDraftTargets = wolfIds.map(
                (wId) => privateView?.skills?.wolfPackDrafts?.[wId] ?? null
              );
              const aliveDistinctTargets = new Set(
                aliveDraftTargets.filter((id): id is PlayerId => Boolean(id))
              );
              const aliveSkipCount = aliveDraftTargets.filter((id) => !id).length;
              const isWolfStep2Split =
                aliveDistinctTargets.size >= 2 ||
                (aliveDistinctTargets.size === 1 && aliveSkipCount > 0);
              const projectedSingleTargetId =
                aliveDistinctTargets.size === 1 && aliveSkipCount === 0
                  ? Array.from(aliveDistinctTargets)[0]
                  : null;
              const projectedTargetPlayer = projectedSingleTargetId
                ? publicView?.players.find((p) => p.id === projectedSingleTargetId)
                : null;

              return (
                <div className={`wolf-waiting-panel ${isWolfFinalConfirmStep ? 'is-final-step' : ''}`}>
                  <div className="wolf-waiting-header">
                    <strong>
                      {isWolfFinalConfirmStep
                        ? 'Tất cả Sói đã chọn xong — Bước 2: Chốt cuối'
                        : '✓ Đã ghi nhận lựa chọn của bạn'}
                    </strong>
                    <p>
                      {isWolfFinalConfirmStep
                        ? 'Kiểm tra mục tiêu của cả bầy rồi bấm xác nhận chốt để chuyển sang lượt tiếp theo.'
                        : 'Đang chờ Sói đồng đội bấm chốt. Bạn vẫn có thể quay lại chọn lại nếu cần.'}
                    </p>
                  </div>

                  {isWolfFinalConfirmStep && (
                    isWolfStep2Split ? (
                      <div className="wolf-disagreement-warning" role="alert">
                        <strong>
                          <GameIcon name="alert" size={14} /> Bầy Sói đang chọn khác mục tiêu nhau
                        </strong>
                        <p>
                          Nếu chốt sẽ tính theo <b>đa số / ngẫu nhiên nếu hòa</b>.
                        </p>
                      </div>
                    ) : (
                      <div className="wolf-projected-summary" role="status">
                        {projectedTargetPlayer
                          ? `Nạn nhân dự kiến: #${String(projectedTargetPlayer.seatIndex).padStart(2, '0')} ${projectedTargetPlayer.name}`
                          : 'Dự kiến: Bỏ qua lượt cắn'}
                      </div>
                    )
                  )}

                  <div className="wolf-pack-draft-list" role="status">
                    {wolfIds.map((wId) => {
                      const wolfPlayer = publicView?.players.find((p) => p.id === wId);
                      const draftTargetId = privateView?.skills?.wolfPackDrafts?.[wId] ?? null;
                      const targetPlayer = draftTargetId
                        ? publicView?.players.find((p) => p.id === draftTargetId)
                        : null;
                      const isSelfWolf = wId === privateView?.playerId;
                      const isFinalConfirmed = wolfPackFinalConfirmedSet.has(wId);
                      const isStep1Locked = wolfPackConfirmedSet.has(wId);
                      const isRowConfirmed = isWolfFinalConfirmStep ? isFinalConfirmed : isStep1Locked;
                      const wolfSeatLabel = wolfPlayer
                        ? `#${String(wolfPlayer.seatIndex).padStart(2, '0')} ${wolfPlayer.name}`
                        : 'Sói';
                      const targetLabel = targetPlayer
                        ? `#${String(targetPlayer.seatIndex).padStart(2, '0')} ${targetPlayer.name}`
                        : isWolfFinalConfirmStep
                        ? 'Bỏ qua'
                        : 'Chưa chọn';
                      return (
                        <div key={wId} className={`wolf-pack-draft-row ${isRowConfirmed ? 'is-confirmed' : ''}`}>
                          <span>
                            <GameIcon name="wolf" size={14} />{' '}
                            <strong>{wolfSeatLabel}{isSelfWolf ? ' (Bạn)' : ''}</strong>
                          </span>
                          <span className="wolf-pack-draft-choice">
                            <span>→ {targetLabel}</span>
                            <em className={`wolf-pack-status-tag ${isRowConfirmed ? 'is-locked' : ''}`}>
                              {isWolfFinalConfirmStep
                                ? isFinalConfirmed
                                  ? '✓ Đã chốt'
                                  : 'Chờ bấm chốt'
                                : isStep1Locked
                                ? 'Đã chốt'
                                : 'Đang chọn'}
                            </em>
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {!isWolfFinalConfirmStep && hasWolfDisagreement && (
                    <div className="wolf-disagreement-warning" role="alert">
                      <strong><GameIcon name="alert" size={14} /> Bầy Sói đang chọn khác mục tiêu nhau</strong>
                      <p>
                        Nếu chốt đủ mà chưa thống nhất, hệ thống tính theo <b>đa số thắng</b> và <b>chọn ngẫu nhiên nếu hòa</b>.
                      </p>
                    </div>
                  )}

                  <div className="role-actions">
                    {isWolfFinalConfirmStep && (
                      <button
                        type="button"
                        className={`primary-confirm-btn wolf-final-confirm-btn ${
                          hasSelfFinalConfirmed || isPaused || isSubmitting || !state.isConnected
                            ? 'disabled'
                            : ''
                        }`}
                        disabled={
                          hasSelfFinalConfirmed || isPaused || isSubmitting || !state.isConnected
                        }
                        onClick={async () => {
                          if (hasSelfFinalConfirmed || isPaused || isSubmitting) return;
                          setIsSubmitting(true);
                          setNotice('');
                          try {
                            await actions.confirmWolfPackFinal?.();
                          } catch (err) {
                            setNotice(
                              err instanceof Error
                                ? err.message
                                : 'Không thể xác nhận chốt nạn nhân lúc này.'
                            );
                          } finally {
                            setIsSubmitting(false);
                          }
                        }}
                      >
                        <span>
                          {hasSelfFinalConfirmed
                            ? `✓ Đã chốt · Đang chờ đồng đội (${finalCount}/${totalWolves})`
                            : `✓ Xác nhận chốt nạn nhân (${finalCount}/${totalWolves})`}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="secondary-button wolf-undo-btn"
                      disabled={isSubmitting || !state.isConnected}
                      onClick={async () => {
                        const currentPick =
                          selectedTargetId ??
                          privateView?.skills?.wolfPackDrafts?.[privateView.playerId] ??
                          null;
                        setIsSubmitting(true);
                        try {
                          await actions.sendWolfDraft?.(currentPick);
                          hasSubmittedRef.current = false;
                          setHasSubmitted(false);
                          setNotice('');
                        } catch (err) {
                          setNotice(
                            err instanceof Error ? err.message : 'Không thể quay lại chọn lại lúc này.'
                          );
                        } finally {
                          setIsSubmitting(false);
                        }
                      }}
                    >
                      {isWolfFinalConfirmStep ? '↩ Đổi mục tiêu' : '↩ Quay lại chọn lại'}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setMultiTurnUnlocked(false);
                        setMode('sleep');
                      }}
                    >
                      ☾ Ẩn màn hình chờ đồng đội
                    </button>
                  </div>
                </div>
              );
            })()
          ) : isMason ? (
            <div className="mason-turn-panel">
              <div className="mason-header-badge">
                <span className="mason-symbol" aria-hidden="true"><GameIcon name="shield" size={18} /></span>
                <div>
                  <strong>HỘI TAM ĐIỂM</strong>
                  <p>
                    Tất cả thành viên Hội Tam Điểm đều thuộc phe Dân làng và biết mặt nhau ngay từ Đêm 1.
                  </p>
                </div>
              </div>

              <div className="mason-partners-container">
                <div className="mason-list-header">
                  <span className="mason-dot" aria-hidden="true" />
                  <span>DANH SÁCH ANH EM TRONG HỘI</span>
                </div>

                {privateView?.skills?.masonPartnerIds && privateView.skills.masonPartnerIds.length > 0 ? (
                  <div className="mason-grid">
                    {privateView.skills.masonPartnerIds.map((partnerId) => {
                      const partner = publicView?.players.find((p) => p.id === partnerId);
                      if (!partner) return null;
                      return (
                        <div key={partnerId} className="mason-card">
                          <div className="mason-card-avatar" aria-hidden="true"><GameIcon name="link" size={18} /></div>
                          <div className="mason-card-info">
                            <span className="mason-seat-badge">Ghế #{partner.seatIndex}</span>
                            <span className="mason-name">{partner.name}</span>
                          </div>
                          <span className="mason-partner-badge-green">ĐỒNG MINH TAM ĐIỂM</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mason-single-note">
                    <span>Bạn là thành viên duy nhất trong hội, không có ai khác.</span>
                  </div>
                )}
              </div>

              <div className="role-actions">
                <button
                  type="button"
                  className="primary-confirm-btn mason-confirm-btn"
                  disabled={isSubmitting || (!isSingleDevice && !state.isConnected)}
                  onClick={() => void handleConfirmAction(false)}
                >
                  <span>{isSubmitting ? 'ĐANG GỬI...' : <><GameIcon name="check" size={14} /> ĐÃ BIẾT MẶT ANH EM</>}</span>
                </button>
              </div>
            </div>
          ) : isMinion ? (
            <div className="minion-turn-panel">
              <div className="minion-header-badge">
                <span className="minion-symbol" aria-hidden="true"><GameIcon name="wolf" size={24} /></span>
                <div>
                  <strong>KẺ PHẢN BỘI (MINION)</strong>
                  <p>
                    Bạn thuộc phe Ma Sói và biết danh tính các Ma Sói ngay từ Đêm 1 để âm thầm hỗ trợ bầy Sói.
                  </p>
                </div>
              </div>

              <div className="minion-partners-container">
                <div className="minion-list-header">
                  <span className="minion-dot" aria-hidden="true" />
                  <span>DANH SÁCH BẦY MA SÓI</span>
                </div>

                {(privateView?.teammates ?? []).length > 0 ? (
                  <div className="minion-grid">
                    {(privateView?.teammates ?? []).map((teammate) => {
                      const playerInfo = publicView?.players.find((p) => p.id === teammate.id);
                      const seatText = playerInfo ? `Ghế #${playerInfo.seatIndex}` : 'Đồng minh';
                      return (
                        <div key={teammate.id} className="minion-card">
                          <div className="minion-card-avatar" aria-hidden="true">
                            <GameIcon name="wolf" size={18} />
                          </div>
                          <div className="minion-card-info">
                            <span className="minion-seat-badge">{seatText}</span>
                            <span className="minion-name">{playerInfo?.name ?? teammate.name}</span>
                          </div>
                          <span className="minion-wolf-badge">MA SÓI</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="minion-empty-note">
                    <span>Chưa nhận diện được Ma Sói nào.</span>
                  </div>
                )}
              </div>

              <div className="role-actions">
                <button
                  type="button"
                  className="primary-confirm-btn minion-confirm-btn"
                  disabled={isSubmitting || (!isSingleDevice && !state.isConnected)}
                  onClick={() => void handleConfirmAction(false)}
                >
                  <span>{isSubmitting ? 'ĐANG GỬI...' : <><GameIcon name="check" size={14} /> ĐÃ NHẬN DIỆN BẦY SÓI</>}</span>
                </button>
              </div>
            </div>
          ) : isWolfAccursed ? (
            <div className="wolf-accursed-turn-panel">
              <div className="wolf-accursed-header-badge">
                <span className="wolf-glyph" aria-hidden="true"><GameIcon name="wolf" /><GameIcon name="flask" /></span>
                <div>
                  <strong>SÓI NGUYỀN</strong>
                  <p>
                    Bạn có 1 cơ hội duy nhất trong cả ván để biến nạn nhân của bầy Sói thành Ma Sói thay vì để họ chết.
                  </p>
                </div>
              </div>

              {accursedVictim ? (
                <div className="victim-card accursed-victim-card">
                  <div className="victim-info">
                    <div className="victim-glyph-wrap" aria-hidden="true">
                      <span className="victim-glyph"><GameIcon name="wolf" size={18} /></span>
                    </div>
                    <div className="victim-meta">
                      <small>NẠN NHÂN CỦA BẦY SÓI ĐÊM NAY</small>
                      <strong>#{accursedVictim.seatIndex} {accursedVictim.name}</strong>
                    </div>
                  </div>

                  {isAccursedCurseBlocked && (
                    <p className="accursed-teammate-warning" role="alert">
                      <GameIcon name="alert" size={14} /> Nạn nhân đang là Sói đồng đội — không thể dùng phép Nguyền hóa Sói lên đồng đội.
                    </p>
                  )}

                  <div className="accursed-decision-actions">
                    <button
                      type="button"
                      disabled={isAccursedCurseBlocked || isPaused || isSubmitting || (!isSingleDevice && !state.isConnected)}
                      className={`curse-button ${isCurseAction === true ? 'is-complete' : ''}`}
                      onClick={() => {
                        if (!isAccursedCurseBlocked) setIsCurseAction(true);
                      }}
                    >
                      <span>{isCurseAction === true ? <><GameIcon name="check" size={14} /> ĐÃ CHỌN NGUYỀN (HÓA SÓI)</> : 'NGUYỀN NẠN NHÂN (HÓA SÓI)'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isPaused || isSubmitting || (!isSingleDevice && !state.isConnected)}
                      className={`skip-curse-button ${isCurseAction === false ? 'is-complete' : ''}`}
                      onClick={() => void handleConfirmAction(true)}
                    >
                      <span>{isCurseAction === false ? <><GameIcon name="check" size={14} /> GIỮ LẠI PHÉP CHO ĐÊM SAU</> : 'BỎ QUA (GIỮ LẠI PHÉP)'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="accursed-empty-note">
                  <p>Bầy Sói đêm nay không cắn ai hoặc nạn nhân không thể bị nguyền.</p>
                  <button
                    type="button"
                    disabled={isSubmitting || (!isSingleDevice && !state.isConnected)}
                    className="secondary-button"
                    onClick={() => void handleConfirmAction(true)}
                  >
                    Bỏ qua, giữ lại phép
                  </button>
                </div>
              )}

              <div className="role-actions">
                <button
                  type="button"
                  className={`primary-confirm-btn ${!canConfirm || isPaused || isSubmitting || (!isSingleDevice && !state.isConnected) ? 'disabled' : ''}`}
                  disabled={!canConfirm || isPaused || isSubmitting || (!isSingleDevice && !state.isConnected)}
                  onClick={() => void handleConfirmAction(false)}
                >
                  <span>
                    {isCurseAction === true
                      ? 'XÁC NHẬN NGUYỀN HÓA SÓI'
                      : isCurseAction === false
                      ? 'XÁC NHẬN BỎ QUA ĐÊM NAY'
                      : 'CHỌN NGUYỀN HOẶC BỎ QUA'}
                  </span>
                </button>
              </div>
            </div>
          ) : isTroublemaker ? (
            <div className="troublemaker-turn-panel wolf-accursed-turn-panel">
              <div className="troublemaker-header-badge wolf-accursed-header-badge">
                <span className="troublemaker-glyph wolf-glyph" aria-hidden="true"><GameIcon name="bolt" /><GameIcon name="mask" /></span>
                <div>
                  <strong>KẺ PHÁ RỐI</strong>
                  <p>
                    Bạn có 1 lần duy nhất trong cả ván để khuấy đảo, khiến cả làng phải biểu quyết treo cổ 2 người vào ngày hôm sau!
                  </p>
                </div>
              </div>

              <div className="troublemaker-decision-actions accursed-decision-actions">
                <button
                  type="button"
                  className={`curse-button ${isTroublemakerActive === true ? 'is-complete' : ''}`}
                  onClick={() => setIsTroublemakerActive(true)}
                >
                  <span>{isTroublemakerActive === true ? <><GameIcon name="check" size={14} /> ĐÃ CHỌN TREO CỔ 2 NGƯỜI</> : <><GameIcon name="bolt" /> GÂY RỐI (TREO CỔ 2 NGƯỜI)</>}</span>
                </button>
                <button
                  type="button"
                  disabled={isSubmitting || (!isSingleDevice && !state.isConnected)}
                  className={`skip-curse-button ${isTroublemakerActive === false ? 'is-complete' : ''}`}
                  onClick={() => void handleConfirmAction(true)}
                >
                  <span>{isTroublemakerActive === false ? <><GameIcon name="check" size={14} /> GIỮ LẠI CHO ĐÊM SAU</> : 'BỎ QUA (GIỮ CHO ĐÊM SAU)'}</span>
                </button>
              </div>

              <div className="role-actions">
                <button
                  type="button"
                  className={`primary-confirm-btn ${!canConfirm || isPaused || isSubmitting || (!isSingleDevice && !state.isConnected) ? 'disabled' : ''}`}
                  disabled={!canConfirm || isPaused || isSubmitting || (!isSingleDevice && !state.isConnected)}
                  onClick={() => void handleConfirmAction(false)}
                >
                  <span>
                    {isTroublemakerActive === true
                      ? 'XÁC NHẬN GÂY RỐI'
                      : isTroublemakerActive === false
                      ? 'XÁC NHẬN BỎ QUA ĐÊM NAY'
                      : 'CHỌN GÂY RỐI HOẶC BỎ QUA'}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Nạn nhân Phù Thủy / Bình thuốc cứu */}
              {isWitch && !witchHealUsed && !witchPoisonUsed && (
                <div className="witch-potion-tabs" role="tablist" aria-label="Chọn bình thuốc Phù Thủy">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={witchTab === 'heal'}
                    className={`witch-potion-tab ${witchTab === 'heal' ? 'active' : ''}`}
                    onClick={() => setWitchTab('heal')}
                  >
                    Bình Cứu {isWitchHeal ? '✓' : ''}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={witchTab === 'poison'}
                    className={`witch-potion-tab ${witchTab === 'poison' ? 'active' : ''}`}
                    onClick={() => setWitchTab('poison')}
                  >
                    Bình Độc {witchPoisonTargetId ? '✓' : ''}
                  </button>
                </div>
              )}
              {isWitch &&
                !witchHealUsed &&
                (witchPoisonUsed || witchTab === 'heal') && (() => {
                const isHealBlockedByPoison = disallowBothWitchPotions && witchPoisonTargetId !== null;
                const isEmptyKnownVictim = witchKnowsVictim && victimPlayers.length === 0;
                const selectedHealVictim = validWitchHealTargetId
                  ? victimPlayers.find((vp) => vp.id === validWitchHealTargetId)
                  : null;

                return (
                  <div className="victim-card">
                    <div className="victim-info">
                      <div className="victim-glyph-wrap" aria-hidden="true">
                        <span className="victim-glyph"><GameIcon name={victimPlayers.length > 0 ? 'skull' : 'flask'} /></span>
                      </div>
                      <div className="victim-meta">
                        {victimPlayers.length > 0 ? (
                          <>
                            <small>
                              {isWitchSingleVictimChoice
                                ? `CHỌN 1 NẠN NHÂN ĐỂ CỨU (${victimPlayers.length} NGƯỜI BỊ SÓI CẮN)`
                                : victimPlayers.length > 1
                                ? `CÁC NẠN NHÂN BỊ SÓI CẮN ĐÊM NAY (${victimPlayers.length})`
                                : 'NẠN NHÂN BỊ SÓI CẮN ĐÊM NAY'}
                            </small>
                            {victimPlayers.length === 1 ? (
                              <strong>#{victimPlayers[0].seatIndex} {victimPlayers[0].name}</strong>
                            ) : isWitchSingleVictimChoice ? (
                              <div
                                className="witch-victim-select-list"
                                role="group"
                                aria-label="Chọn 1 nạn nhân để dùng Bình Cứu"
                              >
                                {victimPlayers.map((vp) => {
                                  const isSelectedForHeal = validWitchHealTargetId === vp.id && isWitchHeal;
                                  return (
                                    <button
                                      key={vp.id}
                                      type="button"
                                      disabled={isHealBlockedByPoison}
                                      aria-pressed={isSelectedForHeal}
                                      className={`witch-victim-choice ${isSelectedForHeal ? 'selected' : ''}`}
                                      onClick={() => {
                                        if (isSelectedForHeal) {
                                          setWitchHealTargetId(null);
                                          setIsWitchHeal(false);
                                        } else {
                                          setWitchHealTargetId(vp.id);
                                          setIsWitchHeal(true);
                                        }
                                      }}
                                    >
                                      <span>#{vp.seatIndex} {vp.name}</span>
                                      <span aria-hidden="true">{isSelectedForHeal ? <><GameIcon name="check" size={14} /> Cứu</> : '○'}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              <ul className="witch-victim-list">
                                {victimPlayers.map((vp) => (
                                  <li key={vp.id}>
                                    <strong>#{vp.seatIndex} {vp.name}</strong>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        ) : witchKnowsVictim ? (
                          <>
                            <small>NẠN NHÂN BỊ SÓI CẮN ĐÊM NAY</small>
                            <strong>Đêm nay không có nạn nhân bị Sói cắn.</strong>
                          </>
                        ) : (
                          <>
                            <small>BÌNH THUỐC CỨU (CỨU MÙ)</small>
                            <strong>Không hiển thị nạn nhân theo luật phòng</strong>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isHealBlockedByPoison || isEmptyKnownVictim}
                      className={`hold-button heal-button ${isWitchHeal ? 'is-complete' : ''}`}
                      onClick={() => {
                        if (isWitchHeal) {
                          setIsWitchHeal(false);
                          setWitchHealTargetId(null);
                        } else {
                          setIsWitchHeal(true);
                        }
                      }}
                    >
                      <span>
                        {isEmptyKnownVictim
                          ? 'KHÔNG CÓ NẠN NHÂN ĐỂ CỨU'
                          : isWitchSingleVictimChoice
                          ? isWitchHeal && selectedHealVictim
                            ? <><GameIcon name="check" size={14} /> {`CỨU #${selectedHealVictim.seatIndex} ${selectedHealVictim.name}`}</>
                            : isWitchHeal
                            ? 'CHỌN 1 NẠN NHÂN BÊN TRÊN'
                            : 'DÙNG BÌNH CỨU (CHỌN 1 NGƯỜI)'
                          : victimPlayers.length > 0
                          ? isWitchHeal
                            ? <><GameIcon name="check" size={14} /> DÙNG BÌNH CỨU</>
                            : 'DÙNG BÌNH CỨU NGƯỜI'
                          : isWitchHeal
                          ? <><GameIcon name="check" size={14} /> ĐÃ CHỌN CỨU MÙ</>
                          : 'DÙNG BÌNH CỨU NGƯỜI (CỨU MÙ)'}
                      </span>
                    </button>
                    {isHealBlockedByPoison && (
                      <p className="witch-potion-rule-note" role="status">
                        Luật phòng không cho dùng cả Bình Cứu và Bình Độc trong cùng một đêm. Hãy bỏ chọn Bình Độc nếu muốn cứu.
                      </p>
                    )}
                  </div>
                );
              })()}

              {isWitch && privateView?.skills?.witchHealUsed && (
                <div className="witch-used-note" role="status">
                  <span><GameIcon name="flask" /> Bình thuốc cứu đã được sử dụng trong ván này.</span>
                </div>
              )}

              {/* Thông báo Con Cáo mất phép */}
              {isFox && privateView?.skills?.foxLostPower && (
                <div className="fox-lost-power-banner" style={{ background: '#261b1b', border: '1px solid #7f1d1d', borderRadius: 8, padding: 12, margin: '8px 0', color: '#fca5a5', fontSize: 13 }}>
                  <span><GameIcon name="alert" /> Cáo đã mất khứu giác do từng đánh hơi trúng nhóm an toàn (không có Ma Sói).</span>
                </div>
              )}

              {/* Chọn mục tiêu hợp lệ (ẩn với Phù thủy và Con Cáo đã mất phép) */}
              {!isWitch && !(isFox && privateView?.skills?.foxLostPower) && (
                <>
                  {isBodyguard && privateView?.skills?.silverShieldActiveTonight && (
                    <div className="lunar-night-hint silver-shield-hint" role="status">
                      <span><GameIcon name="shield" /> Khiên Trăng Bạc: Đêm nay được phép bảo vệ lại người đêm qua</span>
                    </div>
                  )}

                  {isMistyMoonSeerRole && privateView?.skills?.mistyMoonActiveTonight && (
                    <div className="lunar-night-hint misty-moon-hint" role="status">
                      <span><GameIcon name="fog" /> Đêm Sương Mù: Chạm 1 người để soi cụm 3 người cạnh nhau</span>
                    </div>
                  )}

                  {showActionHurryBanner && (
                    <div className="lunar-night-hint misty-moon-hint" role="status">
                      <span>Cả làng đang chờ bạn chốt lượt...</span>
                    </div>
                  )}

                  {!isSingleDevice && nightTurnSecondsLeft !== null && (
                    <div className="lunar-night-hint misty-moon-hint" role="status">
                      <span>
                        {!skipPolicy.canSkip
                          ? isWolfPack
                            ? 'Bắt buộc chọn mục tiêu — hết giờ sẽ ưu tiên bản nháp hoặc tự chọn ngẫu nhiên.'
                            : 'Bắt buộc chọn mục tiêu — nếu hết giờ hệ thống sẽ tự chọn ngẫu nhiên.'
                          : isWolfPack
                          ? 'Nếu hết giờ chưa chốt, ưu tiên bản nháp (nếu có) hoặc bỏ qua đêm nay.'
                          : 'Nếu hết giờ chưa xác nhận, lượt này sẽ tự động bỏ qua đêm nay.'}
                      </span>
                    </div>
                  )}

                  <div className="target-heading">
                    <div>
                      <strong>
                        {isWolfDoubleKill
                          ? 'CHỌN 2 NẠN NHÂN ĐỂ BẦY SÓI CẮN (SÓI CON ĐÃ HY SINH)'
                          : isWolfPack
                          ? 'CHỌN 1 NẠN NHÂN ĐỂ BẦY SÓI CẮN'
                          : isCupid
                          ? 'CHỌN 2 NGƯỜI ĐỂ GHÉP ĐÔI'
                          : isHoodlum
                          ? 'CHỌN 2 KẺ THÙ CẦN LOẠI BỎ'
                      : isWildChild
                      ? 'CHỌN 1 NGƯỜI LÀM THẦN TƯỢNG'
                      : isDireWolf
                      ? 'CHỌN 1 BẠN ĐỒNG HÀNH'
                      : isBigBadWolf
                      ? 'CHỌN 1 MỤC TIÊU CẮN THÊM'
                      : isWhiteWolf
                      ? 'CHỌN 1 SÓI ĐỒNG ĐỘI ĐỂ ÁM SÁT'
                      : isAuraSeer
                      ? 'CHỌN 1 NGƯỜI ĐỂ SOI HÀO QUANG'
                      : isFox
                      ? 'CHỌN 1 NGƯỜI ĐỂ ĐÁNH HƠI'
                      : isPi
                      ? 'CHỌN 1 NGƯỜI ĐỂ THÁM TỬ ĐIỀU TRA'
                      : isSpellcaster
                      ? 'CHỌN 1 NGƯỜI ĐỂ CẤM NÓI'
                      : isDoppelganger
                      ? 'CHỌN 1 NGƯỜI ĐỂ SAO CHÉP VAI'
                      : isPiedPiper
                      ? `CHỌN NGƯỜI ĐỂ THÔI MIÊN (TỐI ĐA ${maxPiedPiperTargets})`
                      : isCultLeader
                      ? 'CHỌN 1 NGƯỜI VÀO GIÁO PHÁI'
                      : isNightRider
                      ? 'KỴ SĨ ĐÊM · CHỐT HƯỚNG TUẦN TRA'
                      : isVoodooWolf
                      ? 'CHỌN 1 NGƯỜI ĐỂ TRÙ YỂM'
                      : 'CHỌN MỤC TIÊU HÀNH ĐỘNG'}
                  </strong>
                  <small>
                    {isWolfDoubleKill
                      ? 'Sói Con đã chết đêm/ngày trước: đêm nay bầy Sói được chọn 2 nạn nhân'
                      : isWolfPack
                      ? 'Bầy Sói thống nhất chọn 1 nạn nhân để cắn đêm nay'
                      : isCupid
                      ? 'Hai người này sẽ trở thành Cặp đôi (nếu một người chết, người kia cũng chết theo)'
                      : isHoodlum
                      ? 'Bạn thắng khi cả 2 người này đều chết và bạn còn sống'
                      : isWildChild
                      ? 'Nếu người này chết, bạn sẽ hóa Ma Sói từ đêm hôm sau'
                      : isDireWolf
                      ? 'Nếu người này chết, bạn sẽ chết theo ngay lập tức'
                      : isBigBadWolf
                      ? 'Cắn thêm một người, độc lập với bầy Sói'
                      : isWhiteWolf
                      ? 'Vào đêm chẵn, Sói Trắng có thể ám sát 1 Sói đồng đội hoặc bỏ qua'
                      : isAuraSeer
                      ? 'Xem người đó là thường dân / Sói thường hay mang Hào quang đặc biệt'
                      : isFox
                      ? 'Kiểm tra người này + 2 người sống ngồi cạnh xem có Sói không (cả 3 là Dân sẽ mất phép)'
                      : isPi
                      ? 'Dùng 1 lần trong ván: kiểm tra người này + 2 người sống ngồi cạnh có Sói không (chỉ báo Có/Không)'
                      : isSpellcaster
                      ? 'Người này sẽ bị câm lặng hoàn toàn vào ngày mai (không chọn người đêm trước)'
                      : isDoppelganger
                      ? 'Khi người này chết, bạn sẽ nhận vai trò và kỹ năng của họ'
                      : isPiedPiper
                      ? 'Thôi miên người còn sống. Bạn thắng khi tất cả người sống đều bị thôi miên'
                      : isCultLeader
                      ? 'Kết nạp người còn sống. Bạn thắng khi tất cả người sống đều vào giáo phái'
                      : isTransporter
                      ? 'Chọn 2 người để hoán đổi vị trí mục tiêu cho mọi kỹ năng đơn mục tiêu đêm nay'
                      : isMedium
                      ? 'Chọn 1 người đã ngã xuống để gọi hồn và nhìn thấy vai trò cùng phe thật của họ'
                      : isArsonist
                      ? `Tưới xăng tối đa ${arsonistTargetLabel} còn sống (chưa hại ngay) hoặc chuyển tab Châm lửa đốt toàn bộ người đang dính xăng`
                      : isPlaguebearer
                      ? pestilenceAwakened
                        ? '☠️ THẦN CHẾT ĐÃ GIÁNG THẾ — Chọn 1 người để kết liễu (bất tử ban đêm)'
                        : 'Chọn 1 người còn sống để gieo mầm bệnh. Khi tất cả người sống đều nhiễm bệnh, bạn sẽ thức tỉnh thành Thần Chết.'
                      : isAlchemist
                      ? alchemistMode === 'CLEANSE'
                        ? 'Tẩy Tủy Đan: giải 7 hiệu ứng xấu thật trên mục tiêu và báo riêng CÓ/SẠCH.'
                        : alchemistMode === 'SUSTAIN'
                        ? 'Dưỡng Hồn Đan: miễn debuff đêm và giữ mạng sống qua buổi sáng (rời ván trước giờ bỏ phiếu nếu bị giết).'
                        : 'Hóa Công Tán: độc trễ — nạn nhân được báo bí mật lúc bình minh và gục ngã ngay trước giờ bỏ phiếu.'
                      : isNightRider
                      ? 'Chọn hướng bẻ lái bắt buộc đêm nay; tùy chọn dùng Bứt Tốc nếu còn.'
                      : isVigilante
                      ? `Còn ${vigilanteBulletsLeft}/2 viên đạn · Xuyên Bảo vệ, bắn nhầm phe Dân sẽ tự sát đêm sau`
                      : isVoodooWolf
                      ? 'Có thể chọn bất kỳ ai còn sống (kể cả chính mình hoặc đồng đội Sói), không chọn trùng đêm trước.'
                      : 'Chọn người chơi theo luật'}
                  </small>
                </div>
                <span className="target-hint">
                  {isTransporter
                    ? transporterTargets.length === 0
                      ? 'Chọn đúng 2 người để hoán đổi (0/2)'
                      : transporterTargets.length === 1
                      ? `Đã chọn 1/2: #${publicView?.players.find((p) => p.id === transporterTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === transporterTargets[0])?.name}`
                      : `Tráo: #${publicView?.players.find((p) => p.id === transporterTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === transporterTargets[0])?.name} ↔ #${publicView?.players.find((p) => p.id === transporterTargets[1])?.seatIndex} ${publicView?.players.find((p) => p.id === transporterTargets[1])?.name}`
                    : isArsonist
                    ? arsonistMode === 'IGNITE'
                      ? `Châm lửa thiêu ${dousedPlayerIds.length} người đang dính xăng`
                      : `Tưới xăng: ${arsonistTargets.length}/${arsonistMaxDouse} người (đang dính: ${dousedPlayerIds.length})`
                    : isPlaguebearer
                    ? pestilenceAwakened
                      ? selectedTargetId
                        ? `Kết liễu: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                        : '☠️ Thần Chết — Chọn 1 mục tiêu'
                      : `Đã nhiễm: ${livingInfectedCount}/${livingOtherCount}`
                    : isAlchemist
                    ? selectedTargetId
                      ? `${
                          alchemistMode === 'CLEANSE'
                            ? 'Tẩy Tủy'
                            : alchemistMode === 'SUSTAIN'
                            ? 'Dưỡng Hồn'
                            : 'Hóa Công'
                        }: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : alchemistAllUsed
                      ? 'Đã dùng hết 3 đan dược'
                      : 'Chọn 1 người dùng đan'
                    : isNightRider
                    ? nightRiderPatrolId && !nightRiderBoostUsed
                      ? `Bẻ lái ${nightRiderSteer === 'LEFT' ? 'Trái' : 'Phải'} + Bứt Tốc`
                      : `Hướng: ${nightRiderSteer === 'LEFT' ? 'Trái' : 'Phải'}`
                    : isMedium
                    ? selectedTargetId
                      ? `Gọi hồn: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người đã chết'
                    : isVigilante
                    ? selectedTargetId
                      ? `Mục tiêu bắn: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : `Còn ${vigilanteBulletsLeft}/2 đạn`
                    : isVoodooWolf
                    ? selectedTargetId
                      ? `Trù yểm: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : typeof voodooChargesLeft === 'number'
                      ? `Còn ${voodooChargesLeft} lượt`
                      : 'Chọn 1 người để trù yểm'
                    : isWolfDoubleKill
                    ? wolfTargets.length === 0
                      ? 'Chọn đủ 2 nạn nhân (0/2)'
                      : wolfTargets.length === 1
                      ? `Đã chọn 1/2: #${publicView?.players.find((p) => p.id === wolfTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === wolfTargets[0])?.name}`
                      : `Nạn nhân: #${publicView?.players.find((p) => p.id === wolfTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === wolfTargets[0])?.name} & #${publicView?.players.find((p) => p.id === wolfTargets[1])?.seatIndex} ${publicView?.players.find((p) => p.id === wolfTargets[1])?.name}`
                    : isCupid
                    ? cupidTargets.length === 0
                      ? 'Chọn đúng 2 người khác nhau (0/2)'
                      : cupidTargets.length === 1
                      ? `Đã chọn 1/2: #${publicView?.players.find((p) => p.id === cupidTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === cupidTargets[0])?.name}`
                      : `Cặp đôi: #${publicView?.players.find((p) => p.id === cupidTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === cupidTargets[0])?.name} & #${publicView?.players.find((p) => p.id === cupidTargets[1])?.seatIndex} ${publicView?.players.find((p) => p.id === cupidTargets[1])?.name}`
                    : isHoodlum
                    ? hoodlumTargets.length === 0
                      ? 'Chọn đúng 2 người khác nhau (0/2)'
                      : hoodlumTargets.length === 1
                      ? `Đã chọn 1/2: #${publicView?.players.find((p) => p.id === hoodlumTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === hoodlumTargets[0])?.name}`
                      : `Kẻ thù: #${publicView?.players.find((p) => p.id === hoodlumTargets[0])?.seatIndex} ${publicView?.players.find((p) => p.id === hoodlumTargets[0])?.name} & #${publicView?.players.find((p) => p.id === hoodlumTargets[1])?.seatIndex} ${publicView?.players.find((p) => p.id === hoodlumTargets[1])?.name}`
                    : isWildChild
                    ? selectedTargetId
                      ? `Thần tượng: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người làm thần tượng'
                    : isDireWolf
                    ? selectedTargetId
                      ? `Bạn đồng hành: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người làm bạn đồng hành'
                    : isBigBadWolf
                    ? selectedTargetId
                      ? `Mục tiêu cắn thêm: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người để cắn thêm'
                    : isWhiteWolf
                    ? selectedTargetId
                      ? `Ám sát đồng đội: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 Sói đồng đội'
                    : isAuraSeer
                    ? selectedTargetId
                      ? `Soi hào quang: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người để soi hào quang'
                    : isFox
                    ? selectedTargetId
                      ? `Tâm điểm: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người làm tâm điểm'
                    : isPi
                    ? selectedTargetId
                      ? `Nghi phạm: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người điều tra'
                    : isSpellcaster
                    ? selectedTargetId
                      ? `Cấm nói: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người để cấm nói'
                    : isDoppelganger
                    ? selectedTargetId
                      ? `Sao chép vai: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người để sao chép'
                    : isPiedPiper
                    ? `Đã chọn: ${piedPiperTargets.length}/${maxPiedPiperTargets} người`
                    : isCultLeader
                    ? selectedTargetId
                      ? `Tín đồ mới: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                      : 'Chọn 1 người kết nạp'
                    : selectedTargetId
                    ? `Mục tiêu: ${publicView?.players.find((p) => p.id === selectedTargetId)?.name}`
                    : 'Chưa chọn ai'}
                </span>
              </div>

              {isVoodooWolf && (
                <div
                  className="plaguebearer-status-banner"
                  role="status"
                  style={{
                    padding: '10px 12px',
                    marginBottom: 10,
                    borderRadius: 10,
                    border: '1px solid rgba(190, 24, 93, 0.5)',
                    background: 'rgba(107, 34, 72, 0.24)',
                    color: '#fce7f3',
                    fontSize: 13,
                    display: 'grid',
                    gap: 4,
                  }}
                >
                  <strong>
                    🪡 Lượt trù yểm còn lại:{' '}
                    {typeof voodooChargesLeft === 'number' ? `${voodooChargesLeft} lần` : '—'}
                  </strong>
                  <span style={{ fontSize: 12, opacity: 0.92 }}>
                    Có thể chọn bất kỳ ai còn sống (kể cả chính mình hoặc đồng đội Sói), không chọn trùng đêm trước.
                  </span>
                </div>
              )}

              {isArsonist && (
                <div className="arsonist-mode-switch" role="tablist" aria-label="Hành động Kẻ Phóng Hỏa">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={arsonistMode === 'DOUSE'}
                    className={`arsonist-mode-btn ${arsonistMode === 'DOUSE' ? 'is-active' : ''}`}
                    onClick={() => setArsonistMode('DOUSE')}
                  >
                    <GameIcon name="flask" size={14} /> Tưới xăng ({arsonistTargetLabel})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={arsonistMode === 'IGNITE'}
                    disabled={dousedPlayerIds.length === 0}
                    className={`arsonist-mode-btn is-ignite ${arsonistMode === 'IGNITE' ? 'is-active' : ''}`}
                    onClick={() => {
                      setArsonistTargets([]);
                      setArsonistMode('IGNITE');
                    }}
                  >
                    <GameIcon name="candle" size={14} /> Châm lửa ({dousedPlayerIds.length})
                  </button>
                </div>
              )}

              {isPlaguebearer && (
                <div className="plaguebearer-status-banner" role="status">
                  {pestilenceAwakened ? (
                    <strong>☠️ THẦN CHẾT ĐÃ GIÁNG THẾ — Chọn 1 người để kết liễu (bất tử ban đêm)</strong>
                  ) : (
                    <>
                      <strong>
                        🦠 Đã nhiễm: {livingInfectedCount}/{livingOtherCount}
                      </strong>
                      {(publicView?.roundNumber ?? 1) >= 2 && (
                        <div style={{ fontSize: '0.82rem', opacity: 0.9, marginTop: '4px' }}>
                          {lastNightInfectedPlayers.length > 0
                            ? `Đêm qua lây thêm: ${lastNightInfectedPlayers
                                .map((p) => `${formatSeatBadge(p.seatIndex, publicView?.players)} ${p.name}`)
                                .join(', ')}`
                            : 'Đêm qua chưa lây thêm ai.'}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {isAlchemist && (
                <>
                  <div
                    className="arsonist-mode-switch"
                    role="tablist"
                    aria-label="Chọn đan dược Luyện đan sư"
                    style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={alchemistMode === 'CLEANSE'}
                      disabled={alchemistCleanseUsed}
                      className={`arsonist-mode-btn ${alchemistMode === 'CLEANSE' ? 'is-active' : ''}`}
                      onClick={() => setAlchemistMode('CLEANSE')}
                    >
                      Tẩy Tủy ({alchemistCleanseUsed ? '0' : '1'})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={alchemistMode === 'SUSTAIN'}
                      disabled={alchemistSustainUsed}
                      className={`arsonist-mode-btn ${alchemistMode === 'SUSTAIN' ? 'is-active' : ''}`}
                      onClick={() => setAlchemistMode('SUSTAIN')}
                    >
                      Dưỡng Hồn ({alchemistSustainUsed ? '0' : '1'})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={alchemistMode === 'POISON'}
                      disabled={alchemistPoisonUsed}
                      className={`arsonist-mode-btn is-ignite ${alchemistMode === 'POISON' ? 'is-active' : ''}`}
                      onClick={() => setAlchemistMode('POISON')}
                    >
                      Hóa Công ({alchemistPoisonUsed ? '0' : '1'})
                    </button>
                  </div>
                  {alchemistCleanseResult !== undefined && alchemistCleanseResult !== null && (
                    <div
                      className="plaguebearer-status-banner"
                      role="status"
                      style={{
                        padding: '8px 12px',
                        marginBottom: 10,
                        borderRadius: 10,
                        border: '1px solid rgba(59, 127, 120, 0.55)',
                        background: 'rgba(59, 127, 120, 0.16)',
                        color: '#ccfbf1',
                        fontSize: 13,
                      }}
                    >
                      <strong>
                        ⚗️ Kết quả Tẩy Tủy Đan:{' '}
                        {alchemistCleanseResult === true ||
                        alchemistCleanseResult === 'HAS_DEBUFF' ||
                        alchemistCleanseResult === 'CLEANSED'
                          ? 'CÓ hiệu ứng xấu (đã thanh tẩy)'
                          : 'SẠCH'}
                      </strong>
                    </div>
                  )}
                </>
              )}

              {isNightRider ? (
                <div
                  className="night-rider-panel"
                  style={{
                    display: 'grid',
                    gap: 14,
                    marginTop: 4,
                  }}
                >
                  <section
                    aria-label="Chốt hướng bẻ lái bắt buộc"
                    style={{
                      display: 'grid',
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: 13, letterSpacing: '0.04em', color: '#bae6fd' }}>
                      1. CHỐT HƯỚNG BẺ LÁI BẮT BUỘC
                    </strong>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: 10,
                      }}
                    >
                      <button
                        type="button"
                        aria-pressed={nightRiderSteer === 'LEFT'}
                        onClick={() => setNightRiderSteer('LEFT')}
                        style={{
                          minHeight: 64,
                          padding: '10px 12px',
                          borderRadius: 12,
                          border:
                            nightRiderSteer === 'LEFT'
                              ? '1.5px solid #38bdf8'
                              : '1px solid rgba(148, 163, 184, 0.28)',
                          background:
                            nightRiderSteer === 'LEFT'
                              ? 'rgba(56, 189, 248, 0.18)'
                              : 'rgba(15, 23, 42, 0.72)',
                          color: nightRiderSteer === 'LEFT' ? '#e0f2fe' : '#cbd5e1',
                          fontWeight: nightRiderSteer === 'LEFT' ? 700 : 500,
                          fontSize: 13,
                          lineHeight: 1.35,
                          textAlign: 'left',
                          cursor: 'pointer',
                          boxShadow:
                            nightRiderSteer === 'LEFT'
                              ? '0 0 0 1px rgba(56, 189, 248, 0.35), 0 8px 20px rgba(8, 47, 73, 0.35)'
                              : 'none',
                        }}
                      >
                        ← Trái ({nightRiderLeftLabel})
                      </button>
                      <button
                        type="button"
                        aria-pressed={nightRiderSteer === 'RIGHT'}
                        onClick={() => setNightRiderSteer('RIGHT')}
                        style={{
                          minHeight: 64,
                          padding: '10px 12px',
                          borderRadius: 12,
                          border:
                            nightRiderSteer === 'RIGHT'
                              ? '1.5px solid #38bdf8'
                              : '1px solid rgba(148, 163, 184, 0.28)',
                          background:
                            nightRiderSteer === 'RIGHT'
                              ? 'rgba(56, 189, 248, 0.18)'
                              : 'rgba(15, 23, 42, 0.72)',
                          color: nightRiderSteer === 'RIGHT' ? '#e0f2fe' : '#cbd5e1',
                          fontWeight: nightRiderSteer === 'RIGHT' ? 700 : 500,
                          fontSize: 13,
                          lineHeight: 1.35,
                          textAlign: 'right',
                          cursor: 'pointer',
                          boxShadow:
                            nightRiderSteer === 'RIGHT'
                              ? '0 0 0 1px rgba(56, 189, 248, 0.35), 0 8px 20px rgba(8, 47, 73, 0.35)'
                              : 'none',
                        }}
                      >
                        Phải ({nightRiderRightLabel}) →
                      </button>
                    </div>
                  </section>

                  <section
                    aria-label="Băng qua nhà — 1 lần/ván"
                    style={{
                      display: 'grid',
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: 13, letterSpacing: '0.04em', color: '#bae6fd' }}>
                      2. BĂNG QUA NHÀ — 1 LẦN/VÁN
                    </strong>
                    {nightRiderBoostUsed ? (
                      <div
                        role="status"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '8px 12px',
                          borderRadius: 999,
                          border: '1px solid rgba(148, 163, 184, 0.28)',
                          background: 'rgba(30, 41, 59, 0.65)',
                          color: '#94a3b8',
                          fontSize: 12.5,
                          fontWeight: 500,
                        }}
                      >
                        Đã dùng Bứt Tốc — không thể băng qua nhà
                      </div>
                    ) : (
                      <>
                        <p
                          style={{
                            margin: 0,
                            fontSize: 12.5,
                            color: '#cbd5e1',
                            lineHeight: 1.4,
                          }}
                        >
                          Dùng Bứt Tốc là mất luôn giáp tự thoát chết tại nhà.
                        </p>
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))',
                            gap: 8,
                          }}
                        >
                          <button
                            type="button"
                            aria-pressed={nightRiderPatrolId === null}
                            onClick={() => setNightRiderPatrolId(null)}
                            style={{
                              minHeight: 42,
                              padding: '8px 10px',
                              borderRadius: 10,
                              border:
                                nightRiderPatrolId === null
                                  ? '1.5px solid #94a3b8'
                                  : '1px solid rgba(148, 163, 184, 0.24)',
                              background:
                                nightRiderPatrolId === null
                                  ? 'rgba(71, 85, 105, 0.45)'
                                  : 'rgba(15, 23, 42, 0.55)',
                              color: '#e2e8f0',
                              fontSize: 12.5,
                              fontWeight: nightRiderPatrolId === null ? 700 : 500,
                              cursor: 'pointer',
                            }}
                          >
                            Không dùng
                          </button>
                          {nightRiderPatrolCandidates.map((p) => {
                            const isSelected = nightRiderPatrolId === p.id;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() =>
                                  setNightRiderPatrolId((prev) => (prev === p.id ? null : p.id))
                                }
                                style={{
                                  minHeight: 42,
                                  padding: '8px 10px',
                                  borderRadius: 10,
                                  border: isSelected
                                    ? '1.5px solid #38bdf8'
                                    : '1px solid rgba(148, 163, 184, 0.24)',
                                  background: isSelected
                                    ? 'rgba(56, 189, 248, 0.2)'
                                    : 'rgba(15, 23, 42, 0.55)',
                                  color: isSelected ? '#e0f2fe' : '#cbd5e1',
                                  fontSize: 12.5,
                                  fontWeight: isSelected ? 700 : 500,
                                  textAlign: 'left',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  cursor: 'pointer',
                                }}
                              >
                                {formatSeatBadge(p.seatIndex, publicView?.players)} {p.name}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </section>
                </div>
              ) : isArsonist && arsonistMode === 'IGNITE' ? (
                <div className="arsonist-ignite-preview" role="status">
                  <strong>Danh sách sẽ bị thiêu rụi đêm nay ({dousedPlayerIds.length} người):</strong>
                  <p>
                    {dousedPlayerIds
                      .map((id) => {
                        const pl = publicView?.players.find((p) => p.id === id);
                        return pl ? `#${pl.seatIndex} ${pl.name}` : id;
                      })
                      .join(', ')}
                  </p>
                  <small>Lửa xuyên qua Bảo vệ, Bình cứu Phù thủy và giáp Già làng.</small>
                </div>
              ) : validTargets.length === 0 ? (
                <div className="night-empty-targets" role="status">
                  <strong>Không có mục tiêu hợp lệ đêm nay</strong>
                  <p>
                    {isWhiteWolf
                      ? 'Không còn Sói đồng đội nào sống sót để ra tay đêm nay. Bấm xác nhận để tiếp tục (hệ thống tự giữ nhịp chờ chống lộ).'
                      : 'Không còn người chơi phù hợp để chọn cho kỹ năng này. Hãy xác nhận bỏ qua lượt để tiếp tục.'}
                  </p>
                </div>
              ) : (
                <CircularSeatMap
                  targets={validTargets}
                  players={publicView?.players ?? []}
                  myPlayerId={
                    isSingleDevice
                      ? null
                      : state.playerId ?? privateView?.playerId ?? state.hostView?.hostPlayerId ?? null
                  }
                  dousedPlayerIds={isArsonist ? dousedPlayerIds : []}
                  isSingleDevice={isSingleDevice}
                  selectedIds={
                    isWolfDoubleKill
                      ? wolfTargets
                      : isCupid
                      ? cupidTargets
                      : isHoodlum
                      ? hoodlumTargets
                      : isTransporter
                      ? transporterTargets
                      : isArsonist
                      ? arsonistTargets
                      : isPiedPiper
                      ? piedPiperTargets
                      : selectedTargetId
                      ? [selectedTargetId]
                      : []
                  }
                  showOrderBadge={
                    isWolfDoubleKill ||
                    isCupid ||
                    isHoodlum ||
                    isTransporter ||
                    isArsonist ||
                    isPiedPiper
                  }
                  centerIcon={
                    <GameIcon
                      name={isWolfPack ? 'wolf' : isCupid ? 'heart' : isPiedPiper ? 'music' : 'target'}
                      size={20}
                    />
                  }
                  ariaLabel="Sơ đồ ghế chọn mục tiêu"
                  variant={
                    isCupid || isHoodlum ? 'hoodlum' : isPiedPiper ? 'piedpiper' : 'default'
                  }
                  onSelect={handleSelectTarget}
                />
              )}
                </>
              )}

              {/* Bình thuốc độc cho Phù Thủy */}
              {isWitch &&
                !witchPoisonUsed &&
                (witchHealUsed || witchTab === 'poison') && (() => {
                const isPoisonBlockedByHeal = disallowBothWitchPotions && isWitchHeal;
                return (
                  <div className="witch-poison-section">
                    <strong>BÌNH THUỐC ĐỘC</strong>
                    {isPoisonBlockedByHeal && (
                      <div className="witch-potion-rule-banner" role="status">
                        <p className="witch-potion-rule-note">
                          Đã chọn dùng Bình Cứu — luật phòng không cho dùng thêm Bình Độc trong cùng đêm.
                        </p>
                        <button
                          type="button"
                          className="secondary-button witch-unselect-heal-btn"
                          onClick={() => {
                            setIsWitchHeal(false);
                            setWitchHealTargetId(null);
                          }}
                        >
                          Bỏ chọn Bình Cứu để dùng Bình Độc
                        </button>
                      </div>
                    )}
                    <CircularSeatMap
                      targets={validTargets.filter((id) => id !== (privateView?.playerId ?? state.playerId))}
                      players={publicView?.players ?? []}
                      myPlayerId={
                        isSingleDevice
                          ? null
                          : state.playerId ?? privateView?.playerId ?? state.hostView?.hostPlayerId ?? null
                      }
                      isSingleDevice={isSingleDevice}
                      selectedIds={witchPoisonTargetId ? [witchPoisonTargetId] : []}
                      centerIcon={<GameIcon name="skull" size={20} />}
                      ariaLabel="Chọn mục tiêu đầu độc"
                      disabled={isPoisonBlockedByHeal}
                      variant="poison"
                      onSelect={(tId) =>
                        setWitchPoisonTargetId((prev) => (prev === tId ? null : tId))
                      }
                    />
                  </div>
                );
              })()}

              {isWitch && witchPoisonUsed && (
                <div className="witch-used-note" role="status">
                  <span><GameIcon name="skull" /> Bình thuốc độc đã được sử dụng trong ván này.</span>
                </div>
              )}

              {isWitch && witchBothUsed && (
                <div className="witch-used-note witch-both-used-note" role="status">
                  <span>
                    <GameIcon name="flask" size={14} /> Bạn đã dùng hết cả Bình Cứu và Bình Độc. Bấm <strong>XÁC NHẬN</strong> để bỏ qua lượt.
                  </span>
                </div>
              )}

              {/* Kết quả Điều tra (Tiên Tri / Pháp Sư / Tiên Tri Hào Quang / Con Cáo / Thám Tử) */}
              {privateView?.investigationResult && (
                <div className="investigation-result-card">
                  <span>KẾT QUẢ ĐIỀU TRA:</span>
                  <strong>{renderInvestigationResult(privateView.investigationResult)}</strong>
                </div>
              )}

              {!isSingleDevice && isWolfPack && privateView?.skills?.wolfPackDrafts && (() => {
                const draftEntries = Object.entries(privateView.skills.wolfPackDrafts).filter(
                  ([wolfId]) => wolfId !== privateView.playerId
                );
                if (draftEntries.length === 0 && !hasWolfDisagreement) return null;
                const confirmedSet = new Set(privateView.skills.wolfPackConfirmedIds ?? []);
                return (
                  <>
                    {draftEntries.length > 0 && (
                      <div className="witch-used-note" role="status">
                        <span>
                          <GameIcon name="wolf" size={14} /> Đồng đội đang chọn:{' '}
                          {draftEntries
                            .map(([wolfId, targetId]) => {
                              const wolf = publicView?.players.find((p) => p.id === wolfId);
                              const target = targetId
                                ? publicView?.players.find((p) => p.id === targetId)
                                : null;
                              const wolfName = wolf ? wolf.name : 'Sói';
                              const targetName = target ? `#${target.seatIndex} ${target.name}` : 'Chưa chọn';
                              return `${wolfName} → ${targetName}${confirmedSet.has(wolfId) ? ' (Đã chốt)' : ''}`;
                            })
                            .join(' · ')}
                        </span>
                      </div>
                    )}
                    {hasWolfDisagreement && (
                      <div className="wolf-disagreement-warning" role="alert">
                        <strong><GameIcon name="alert" size={14} /> Bầy Sói đang chọn khác mục tiêu nhau</strong>
                        <p>
                          Nếu chốt ngay mà không thống nhất, kết quả tính theo <b>đa số thắng</b> và <b>chọn ngẫu nhiên nếu hòa</b>.
                        </p>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="role-actions">
                {!isWitch && !isNightRider && !(isFox && privateView?.skills?.foxLostPower) && validTargets.length === 0 ? (
                  <button
                    type="button"
                    className={`primary-confirm-btn ${isSubmitting || (!isSingleDevice && !state.isConnected) ? 'disabled' : ''}`}
                    disabled={isSubmitting || (!isSingleDevice && !state.isConnected)}
                    onClick={() => void handleConfirmAction(true)}
                  >
                    <span>
                      {isSubmitting ? (
                        'ĐANG GỬI...'
                      ) : isWhiteWolf ? (
                        <>
                          <GameIcon name="check" size={14} /> Xác nhận / Tiếp tục
                        </>
                      ) : (
                        <>
                          <GameIcon name="check" size={14} /> XÁC NHẬN BỎ QUA LƯỢT
                        </>
                      )}
                    </span>
                  </button>
                ) : (
                  <div className={isWitch ? 'role-actions-stack witch-sticky-confirm' : 'role-actions-stack'}>
                    {isWitch && !witchBothUsed && (() => {
                      const healVictim = validWitchHealTargetId
                        ? victimPlayers.find((vp) => vp.id === validWitchHealTargetId)
                        : null;
                      const poisonTarget = witchPoisonTargetId
                        ? publicView?.players.find((p) => p.id === witchPoisonTargetId)
                        : null;
                      const healSummary = isWitchHeal
                        ? healVictim
                          ? `#${healVictim.seatIndex} ${healVictim.name}`
                          : 'Có'
                        : 'Không';
                      const poisonSummary = poisonTarget
                        ? `#${poisonTarget.seatIndex} ${poisonTarget.name}`
                        : 'Không';
                      return (
                        <p className="witch-selection-summary" role="status">
                          Đang chọn: <strong>Bình Cứu: {healSummary}</strong> · <strong>Bình Độc: {poisonSummary}</strong>
                        </p>
                      );
                    })()}
                    <button
                      type="button"
                      className={`primary-confirm-btn ${!canConfirm || isPaused || isSubmitting || (!isSingleDevice && !state.isConnected) ? 'disabled' : ''}`}
                      disabled={!canConfirm || isPaused || isSubmitting || (!isSingleDevice && !state.isConnected)}
                      onClick={() => void handleConfirmAction(false)}
                    >
                      <span>
                        {isWolfDoubleKill
                          ? isWolfDoubleValid
                            ? 'XÁC NHẬN CẮN 2 NẠN NHÂN'
                            : `CHỌN ĐỦ 2 NẠN NHÂN (${wolfTargets.length}/2)`
                          : isWolfPack && selectedTargetId === null && wolfTargets.length === 0
                          ? 'CHỌN 1 NẠN NHÂN ĐỂ CẮN'
                          : !isSingleDevice && isWolfPack && wolfPackRequiresFinalConfirm
                          ? (() => {
                              const pickedId = selectedTargetId ?? wolfTargets[0] ?? null;
                              const pickedPlayer = pickedId
                                ? publicView?.players.find((p) => p.id === pickedId)
                                : null;
                              return pickedPlayer
                                ? `Chọn nạn nhân: ${pickedPlayer.name}`
                                : 'Chọn nạn nhân';
                            })()
                          : isWitch
                          ? witchBothUsed
                            ? 'XÁC NHẬN'
                            : isWitchHeal && isWitchSingleVictimChoice && !validWitchHealTargetId
                            ? 'CHỌN 1 NẠN NHÂN ĐỂ CỨU'
                            : isWitchHeal || witchPoisonTargetId
                            ? 'XÁC NHẬN'
                            : 'CHỌN BÌNH CỨU HOẶC ĐỘC'
                          : isCupid
                          ? isCupidValid
                            ? 'XÁC NHẬN GHÉP ĐÔI'
                            : `CHỌN ĐỦ 2 NGƯỜI (${cupidTargets.length}/2)`
                          : isHoodlum
                          ? isHoodlumValid
                            ? 'XÁC NHẬN 2 KẺ THÙ'
                            : `CHỌN ĐỦ 2 KẺ THÙ (${hoodlumTargets.length}/2)`
                          : isWildChild
                          ? 'XÁC NHẬN CHỌN THẦN TƯỢNG'
                          : isDireWolf
                          ? 'XÁC NHẬN BẠN ĐỒNG HÀNH'
                          : isBigBadWolf
                          ? 'XÁC NHẬN CẮN THÊM'
                          : isWhiteWolf
                          ? selectedTargetId
                            ? 'XÁC NHẬN ÁM SÁT SÓI ĐỒNG ĐỘI'
                            : 'CHỌN 1 SÓI ĐỒNG ĐỘI'
                          : isAuraSeer
                          ? 'XÁC NHẬN SOI HÀO QUANG'
                          : isFox
                          ? privateView?.skills?.foxLostPower
                            ? 'XÁC NHẬN BỎ QUA ĐÊM NAY'
                            : 'XÁC NHẬN ĐÁNH HƠI'
                          : isPi
                          ? 'XÁC NHẬN ĐIỀU TRA'
                          : isSpellcaster
                          ? 'XÁC NHẬN CẤM NÓI'
                          : isDoppelganger
                          ? 'XÁC NHẬN SAO CHÉP VAI'
                          : isPiedPiper
                          ? isPiedPiperValid
                            ? `XÁC NHẬN THÔI MIÊN (${piedPiperTargets.length}/${maxPiedPiperTargets})`
                            : `CHỌN ĐỦ NGƯỜI THÔI MIÊN (${piedPiperTargets.length}/${maxPiedPiperTargets})`
                          : isCultLeader
                          ? selectedTargetId
                            ? 'XÁC NHẬN KẾT NẠP TÍN ĐỒ'
                            : 'CHỌN 1 NGƯỜI CHƠI'
                          : isTransporter
                          ? isTransporterValid
                            ? 'XÁC NHẬN HOÁN ĐỔI 2 MỤC TIÊU'
                            : `CHỌN ĐỦ 2 NGƯỜI (${transporterTargets.length}/2)`
                          : isMedium
                          ? selectedTargetId
                            ? 'XÁC NHẬN GỌI HỒN NGƯỜI ĐÃ CHẾT'
                            : 'CHỌN 1 NGƯỜI ĐÃ CHẾT'
                          : isArsonist
                          ? arsonistMode === 'IGNITE'
                            ? `XÁC NHẬN CHÂM LỬA (${dousedPlayerIds.length} MỤC TIÊU)`
                            : arsonistTargets.length > 0
                            ? `XÁC NHẬN TƯỚI XĂNG (${arsonistTargets.length} NGƯỜI)`
                            : arsonistMaxDouse === 1
                            ? 'CHỌN 1 NGƯỜI ĐỂ TƯỚI XĂNG'
                            : 'CHỌN 1–2 NGƯỜI ĐỂ TƯỚI XĂNG'
                          : isPlaguebearer
                          ? selectedTargetId
                            ? pestilenceAwakened
                              ? 'XÁC NHẬN KẾT LIỄU'
                              : 'XÁC NHẬN GIEO MẦM BỆNH'
                            : pestilenceAwakened
                            ? 'CHỌN 1 NGƯỜI ĐỂ KẾT LIỄU'
                            : 'CHỌN 1 NGƯỜI ĐỂ GIEO BỆNH'
                          : isAlchemist
                          ? alchemistAllUsed
                            ? 'XÁC NHẬN BỎ QUA ĐÊM NAY'
                            : selectedTargetId
                            ? alchemistMode === 'CLEANSE'
                              ? 'XÁC NHẬN DÙNG TẨY TỦY ĐAN'
                              : alchemistMode === 'SUSTAIN'
                              ? 'XÁC NHẬN DÙNG DƯỠNG HỒN ĐAN'
                              : 'XÁC NHẬN DÙNG HÓA CÔNG TÁN'
                            : 'CHỌN 1 NGƯỜI DÙNG ĐAN'
                          : isNightRider
                          ? nightRiderPatrolId && !nightRiderBoostUsed
                            ? 'XÁC NHẬN BẺ LÁI & BỨT TỐC'
                            : `XÁC NHẬN BẺ LÁI ${nightRiderSteer === 'LEFT' ? 'TRÁI' : 'PHẢI'}`
                          : isVigilante
                          ? selectedTargetId
                            ? `XÁC NHẬN BẮN (CÒN ${vigilanteBulletsLeft}/2 ĐẠN)`
                            : 'CHỌN 1 MỤC TIÊU ĐỂ BẮN'
                          : isVoodooWolf
                          ? selectedTargetId
                            ? typeof voodooChargesLeft === 'number'
                              ? `XÁC NHẬN TRÙ YỂM (CÒN ${voodooChargesLeft} LẦN)`
                              : 'XÁC NHẬN TRÙ YỂM'
                            : 'CHỌN 1 NGƯỜI ĐỂ TRÙ YỂM'
                          : selectedTargetId
                          ? 'XÁC NHẬN HÀNH ĐỘNG'
                          : 'CHỌN 1 NGƯỜI CHƠI'}
                      </span>
                    </button>

                    {skipPolicy.canSkip &&
                      !skipPolicy.hasDedicatedSkipUi &&
                      !(isWitch && witchBothUsed) &&
                      !(isFox && privateView?.skills?.foxLostPower) && (
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={isPaused || isSubmitting || (!isSingleDevice && !state.isConnected)}
                          onClick={() => {
                            setSelectedTargetId(null);
                            setWolfTargets([]);
                            setTransporterTargets([]);
                            setArsonistTargets([]);
                            setIsWitchHeal(false);
                            setWitchHealTargetId(null);
                            setWitchPoisonTargetId(null);
                            void handleConfirmAction(true);
                          }}
                        >
                          {!isSingleDevice && isWolfPack && wolfPackRequiresFinalConfirm
                            ? 'Bỏ qua lượt cắn'
                            : skipPolicy.skipButtonLabel}
                        </button>
                      )}
                  </div>
                )}
              </div>
            </>
          )}

          {notice && <p className="screen-notice" role="status">{notice}</p>}
        </section>
      )}

      <footer className="screen-footer night-footer">
        <span>GIỮ IM LẶNG TUYỆT ĐỐI</span>
        <span>•</span>
        <span>KHÔNG GÂY TIẾNG ĐỘNG</span>
      </footer>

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
        remainingSeconds={isNightIntroActive ? introSecondsLeft : null}
        onResume={actions.hostResume}
        phaseLabel={isNightIntroActive ? 'Chuẩn bị đi ngủ' : 'Ban đêm'}
      />
    </main>
  );
}
