import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenName } from '../../navigation';
import RulesAndRolesDrawer from '../../components/RulesAndRolesDrawer';
import ReleaseNotesModal from '../../components/ReleaseNotesModal';
import FeedbackModal from '../../components/FeedbackModal';
import SpeakerAmplifierControl from '../../components/SpeakerAmplifierControl';
import {
  getReleaseNotificationState,
  getValidatedReleaseCatalog,
  markReleaseSeenSafe,
} from '../../changelog/releaseService';
import DayNightAtmosphereCanvas from './DayNightAtmosphereCanvas';
import forestBg from '../../assets/dark-forest.jpg';
import { useGameSession } from '../../adapters/useGameSession';
import type { PublicRoomSummary } from '../../server/types';
import { audioController, type SpeakerTestFeedback } from '../../audio/audioController';
import { GameIcon } from '../../components/GameIcons';
import { PROJECT_CREDIT } from '../../config/projectMeta';
import {
  buildAndroidChromeIntentUrl,
  detectAndroidInAppBrowser,
  extractDigitsPin,
  extractInviteTokenFromInput,
  extractRoomCodeFromInput,
  generateRandomRoomPin,
  isLocalStorageAvailable,
  MAX_NICKNAME_LENGTH,
  sanitizeNickname,
} from '../../utils/mobileEnv';
import './home.css';

function formatRoomAge(createdAt: number, now = Date.now()): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) return 'Vừa tạo';
  const diffSec = Math.max(0, Math.floor((now - createdAt) / 1000));
  if (diffSec < 60) return 'Vừa tạo';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}p`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}g`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay}n`;
}

function getErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function RefreshGlyph({ spinning }: { spinning?: boolean }) {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={spinning ? 'is-spinning' : undefined}
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

function SearchGlyph() {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function ArrowLeftGlyph() {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M19 12H5" />
      <path d="M12 19l-7-7 7-7" />
    </svg>
  );
}

type Props = {
  onNavigate?: (screen: ScreenName) => void;
  onPlayerJoined?: (name: string) => void;
  onOpenRules?: (tab?: 'rules' | 'roles') => void;
  isRulesOpen?: boolean;
};

function readStoredSessionRoomCode(): string | null {
  if (typeof window === 'undefined') return null;
  for (const store of [window.localStorage, window.sessionStorage]) {
    try {
      const raw = store.getItem('werewolf_socket_session');
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { roomCode?: unknown };
      if (typeof parsed?.roomCode === 'string' && parsed.roomCode.trim()) {
        return parsed.roomCode.trim();
      }
    } catch {
      // ignore storage parse error
    }
  }
  return null;
}

export default function HomeScreen({ onNavigate: _onNavigate, onPlayerJoined, onOpenRules, isRulesOpen }: Props) {
  const { state, presence, actions, pendingResumePrompt } = useGameSession();

  const [activeModal, setActiveModal] = useState<'join' | 'create' | null>(null);
  const [fallbackDrawerOpen, setFallbackDrawerOpen] = useState(false);
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [isTestingSpeaker, setIsTestingSpeaker] = useState(false);
  const [speakerFeedback, setSpeakerFeedback] = useState<SpeakerTestFeedback | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [pendingReclaim, setPendingReclaim] = useState<{ roomCode: string; ticket: string } | null>(null);
  const [copiedAppLink, setCopiedAppLink] = useState(false);

  const isCoarseOrMobile = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(
      window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 768
    );
  }, []);
  const isAndroidInApp = useMemo(() => detectAndroidInAppBrowser(), []);
  const chromeIntentUrl = useMemo(() => {
    if (!isAndroidInApp || typeof window === 'undefined') return '';
    return buildAndroidChromeIntentUrl(window.location.href);
  }, [isAndroidInApp]);
  const localStorageBlocked = useMemo(() => !isLocalStorageAvailable(), []);

  const releaseCatalog = useMemo(() => getValidatedReleaseCatalog(), []);
  const [notificationState, setNotificationState] = useState(() =>
    getReleaseNotificationState(releaseCatalog)
  );

  // Camera Dolly-in transition state
  const [isDollyIn, setIsDollyIn] = useState(false);

  // Day / Night Atmosphere Factor (0.0 = Sáng nắng ấm, 1.0 = Đêm trăng lạnh)
  const [dayNightFactor, setDayNightFactor] = useState(0.88);

  // Cursor & Parallax Coordinates
  const [cursorPos, setCursorPos] = useState({
    x: typeof window !== 'undefined' ? window.innerWidth * 0.5 : 800,
    y: typeof window !== 'undefined' ? window.innerHeight * 0.45 : 400,
    active: false,
  });

  const [parallaxOffset, setParallaxOffset] = useState({ x: 0, y: 0 });
  const [tilt, setTilt] = useState({ rotateX: 0, rotateY: 0 });

  // Remember username from previous play session (sanitize legacy demo name 'Minh Khang')
  const [nickname, setNickname] = useState(() => {
    try {
      const saved = localStorage.getItem('werewolf_nickname');
      if (saved === 'Minh Khang') {
        localStorage.removeItem('werewolf_nickname');
        return '';
      }
      return saved || '';
    } catch {
      return '';
    }
  });

  const modalCloseBtn = useRef<HTMLButtonElement>(null);
  const roomCodeInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const pinInputRef = useRef<HTMLInputElement>(null);
  const releaseTriggerRef = useRef<HTMLButtonElement>(null);
  const feedbackTriggerRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const attemptIdRef = useRef(0);
  const roomListReqIdRef = useRef(0);
  const [roomCode, setRoomCode] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [inviteRoomCode, setInviteRoomCode] = useState('');
  const [notice, setNotice] = useState('');
  const [canRequestReclaim, setCanRequestReclaim] = useState(false);
  const [reclaimRequestMessage, setReclaimRequestMessage] = useState<string | null>(null);
  const [isRequestingReclaim, setIsRequestingReclaim] = useState(false);
  const [deviceSelection, setDeviceSelection] = useState<'multi' | 'shared'>('multi');
  const [hostRoleSelection, setHostRoleSelection] = useState<'player' | 'board'>('player');
  const [useRoomPassword, setUseRoomPassword] = useState(false);
  const [roomPin, setRoomPin] = useState<string>(() => generateRandomRoomPin());
  const [joinTab, setJoinTab] = useState<'rooms' | 'code'>('rooms');
  const [isEditingName, setIsEditingName] = useState(false);
  const [rooms, setRooms] = useState<PublicRoomSummary[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [roomSearch, setRoomSearch] = useState('');
  const [onlyWaitingRooms, setOnlyWaitingRooms] = useState(false);
  const [pinTargetRoom, setPinTargetRoom] = useState<{
    roomCode: string;
    roomName: string;
    returnTab: 'rooms' | 'code';
  } | null>(null);
  const [joinPin, setJoinPin] = useState('');
  const [pinError, setPinError] = useState(false);
  const [pinShakeKey, setPinShakeKey] = useState(0);
  const [hasRecoverable, setHasRecoverable] = useState<boolean>(() =>
    actions.hasRecoverableSession()
  );
  const [storedRoomCode, setStoredRoomCode] = useState<string | null>(() =>
    readStoredSessionRoomCode()
  );

  const actionsWithReclaim = actions as typeof actions & {
    requestSeatReclaim?: (
      roomCode: string,
      username: string
    ) => Promise<{ requestId: string; seatIndex: number; name: string; expiresAt: number }>;
  };

  useEffect(() => {
    const syncRecoveryState = () => {
      setHasRecoverable(actions.hasRecoverableSession());
      setStoredRoomCode(readStoredSessionRoomCode());
    };
    syncRecoveryState();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncRecoveryState();
      }
    };
    window.addEventListener('storage', syncRecoveryState);
    window.addEventListener('focus', syncRecoveryState);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('storage', syncRecoveryState);
      window.removeEventListener('focus', syncRecoveryState);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [actions, pendingResumePrompt]);

  const recoveryRoomCode = pendingResumePrompt?.roomCode ?? storedRoomCode;

  // Realtime Presence: Kết nối sớm để hiển thị số người đang online trên màn hình chính
  useEffect(() => {
    actions.connectPresence();
  }, [actions.connectPresence]);

  const loadRoomList = useCallback(async () => {
    if (!actions.fetchRoomList) {
      setRooms([]);
      setRoomsError(null);
      return;
    }
    const reqId = ++roomListReqIdRef.current;
    setRoomsLoading(true);
    setRoomsError(null);
    try {
      const list = await actions.fetchRoomList();
      if (roomListReqIdRef.current !== reqId) return;
      setRooms(Array.isArray(list) ? list : []);
    } catch (err) {
      if (roomListReqIdRef.current !== reqId) return;
      const msg = err instanceof Error ? err.message : 'Không tải được danh sách phòng.';
      setRoomsError(msg);
    } finally {
      if (roomListReqIdRef.current === reqId) {
        setRoomsLoading(false);
      }
    }
  }, [actions]);

  // Auto-fill mã phòng từ URL Query (?room=xxxx, ?room=xxxx&invite=yyy hoặc ?room=xxxx&reclaim=ticket) & Dọn sạch URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const queryRoom = params.get('room');
      const queryReclaim = params.get('reclaim')?.trim() ?? '';
      const queryInvite = params.get('invite')?.trim() ?? '';
      const cleanCode = queryRoom ? extractRoomCodeFromInput(queryRoom) : '';
      if (cleanCode.length === 4 && queryReclaim.length > 0) {
        setPendingReclaim({ roomCode: cleanCode, ticket: queryReclaim });
        window.history.replaceState({}, document.title, window.location.pathname);
        return;
      }
      if (cleanCode.length === 4) {
        setRoomCode(cleanCode);
        if (queryInvite.length > 0) {
          setInviteToken(queryInvite);
          setInviteRoomCode(cleanCode);
        } else {
          setInviteToken('');
          setInviteRoomCode('');
        }
        setJoinTab('code');
        setPinTargetRoom(null);
        setActiveModal('join');
        // Dọn sạch query param khỏi thanh URL để tránh F5/rời phòng bị bật lại modal
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {
      // ignore
    }
  }, []);

  // Auto-refresh room list every 15s only while join modal is open & tab is visible
  useEffect(() => {
    if (activeModal !== 'join') return;
    void loadRoomList();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRoomList();
      }
    }, 15_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadRoomList();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeModal, loadRoomList]);

  // Quản lý focus khi mở modal Vào bàn / chuyển sang PIN view (tránh tự bật bàn phím khi đã có tên)
  useEffect(() => {
    if (activeModal !== 'join') return;
    const timer = window.setTimeout(() => {
      if (pinTargetRoom) {
        pinInputRef.current?.focus();
        return;
      }
      if (joinTab === 'code' && !isEditingName) {
        if (roomCode.length < 4) {
          roomCodeInputRef.current?.focus();
        } else if (sanitizeNickname(nickname).length === 0) {
          nameInputRef.current?.focus();
        }
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [activeModal, joinTab, pinTargetRoom, isEditingName, roomCode.length, nickname]);

  useEffect(() => () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  // Keyboard shortcut listener (Escape closes modals)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (feedbackOpen) {
          setFeedbackOpen(false);
        } else if (activeModal && !isLoading) {
          setActiveModal(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeModal, feedbackOpen, isLoading]);

  // Mobile Gyroscope Parallax (tắt hoàn toàn trên thiết bị cảm ứng/mobile để tránh rớt tap Android)
  useEffect(() => {
    if (isCoarseOrMobile) return;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (e.gamma !== null && e.beta !== null) {
        const nx = Math.max(-1, Math.min(1, e.gamma / 22));
        const ny = Math.max(-1, Math.min(1, (e.beta - 42) / 22));
        setParallaxOffset({ x: nx, y: ny });
        setTilt({ rotateX: -ny * 5, rotateY: nx * 6 });
        const gyroFactor = Math.min(Math.max((nx + 1) / 2, 0), 1);
        setDayNightFactor(gyroFactor);
      }
    };

    if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
      window.addEventListener('deviceorientation', handleOrientation);
    }
    return () => {
      if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
        window.removeEventListener('deviceorientation', handleOrientation);
      }
    };
  }, [isCoarseOrMobile]);

  // Desktop Pointer Parallax & Torch Tracking
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isModalOpen || isCoarseOrMobile || e.pointerType === 'touch') return;
    const x = e.clientX;
    const y = e.clientY;
    const w = window.innerWidth;
    const h = window.innerHeight;

    setCursorPos({ x, y, active: true });

    const nx = (x / w - 0.5) * 2;
    const ny = (y / h - 0.5) * 2;
    setParallaxOffset({ x: nx, y: ny });
    setTilt({ rotateX: -ny * 4.5, rotateY: nx * 5.5 });

    const factor = Math.min(Math.max((x - w * 0.12) / (w * 0.76), 0), 1);
    setDayNightFactor(factor);
  };

  const handlePointerLeave = () => {
    setCursorPos((prev) => ({ ...prev, active: false }));
    setParallaxOffset({ x: 0, y: 0 });
    setTilt({ rotateX: 0, rotateY: 0 });
  };

  const handleButtonPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const bx = e.clientX - rect.left;
    const by = e.clientY - rect.top;
    e.currentTarget.style.setProperty('--spotlight-x', `${bx}px`);
    e.currentTarget.style.setProperty('--spotlight-y', `${by}px`);
  };

  const triggerHaptic = () => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(12);
      } catch {
        // ignore
      }
    }
  };

  const handleOpenRules = () => {
    triggerHaptic();
    if (onOpenRules) {
      onOpenRules('roles');
    } else {
      setFallbackDrawerOpen(true);
    }
  };

  const handleCancelSubmit = () => {
    attemptIdRef.current += 1;
    submittingRef.current = false;
    setIsLoading(false);
    setNotice('Đã hủy thao tác.');
  };

  // Reconnect immediately to active game session (App.tsx tự điều hướng theo publicView.phase)
  const handleReconnect = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const myAttemptId = ++attemptIdRef.current;
    triggerHaptic();
    setIsLoading(true);
    setNotice('');
    try {
      const result = await actions.acceptPendingResume();
      if (attemptIdRef.current !== myAttemptId) return;
      if (result.ok) {
        setActiveModal(null);
        setIsDollyIn(true);
      } else if (result.reason === 'ROOM_NOT_FOUND' || result.reason === 'INVALID_TOKEN') {
        setNotice('Phòng không còn tồn tại (có thể máy chủ vừa khởi động lại).');
      } else {
        setNotice('Không thể kết nối máy chủ, vui lòng thử lại.');
      }
    } finally {
      if (attemptIdRef.current === myAttemptId) {
        submittingRef.current = false;
        setIsLoading(false);
      }
    }
  };

  // 1-tap Reclaim Seat từ link ?room=XXXX&reclaim=<ticket>
  const handleReclaimSeat = async () => {
    if (!pendingReclaim || submittingRef.current) return;
    submittingRef.current = true;
    const myAttemptId = ++attemptIdRef.current;
    triggerHaptic();
    setIsLoading(true);
    setNotice('');
    try {
      await actions.reclaimSeat(pendingReclaim.roomCode, pendingReclaim.ticket);
      if (attemptIdRef.current !== myAttemptId) return;
      setPendingReclaim(null);
      setIsDollyIn(true);
    } catch (err) {
      if (attemptIdRef.current !== myAttemptId) return;
      const msg = err instanceof Error ? err.message : 'Link vào lại không hợp lệ hoặc đã hết hạn.';
      setNotice(msg);
      setPendingReclaim(null);
    } finally {
      if (attemptIdRef.current === myAttemptId) {
        submittingRef.current = false;
        setIsLoading(false);
      }
    }
  };

  const handleCopyCurrentLink = async () => {
    if (typeof window === 'undefined') return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedAppLink(true);
      window.setTimeout(() => setCopiedAppLink(false), 2000);
    } catch {
      // ignore clipboard error
    }
  };

  const isTestingSpeakerRef = useRef(false);

  useEffect(() => {
    return () => {
      if (isTestingSpeakerRef.current) {
        audioController.stopVoice();
      }
    };
  }, []);

  useEffect(() => {
    if (activeModal === 'create') return;
    if (isTestingSpeakerRef.current) {
      audioController.stopVoice();
      isTestingSpeakerRef.current = false;
      setIsTestingSpeaker(false);
    }
    setSpeakerFeedback(null);
  }, [activeModal]);

  // Test Speaker button logic (phát audio mẫu day_prince_reveal_v2 qua audioController)
  const handleTestSpeaker = () => {
    triggerHaptic();
    if (isTestingSpeaker) {
      audioController.stopVoice();
      isTestingSpeakerRef.current = false;
      setIsTestingSpeaker(false);
      setSpeakerFeedback(null);
      return;
    }

    isTestingSpeakerRef.current = true;
    setIsTestingSpeaker(true);
    setSpeakerFeedback({
      tone: 'playing',
      message: 'Đang kích hoạt loa và tải giọng mẫu...',
      hint: null,
      canRetry: false,
    });
    audioController.playSpeakerTestSample('day_prince_reveal_v2', {
      durationMs: 4500,
      autoRecoverVolume: true,
      onOutcome: (outcome) => {
        setSpeakerFeedback(outcome.feedback);
        if (!outcome.ok) {
          isTestingSpeakerRef.current = false;
          setIsTestingSpeaker(false);
        }
      },
      onComplete: () => {
        isTestingSpeakerRef.current = false;
        setIsTestingSpeaker(false);
        setSpeakerFeedback((prev) => (prev?.tone === 'playing' ? null : prev));
      },
    });
  };

  // Enter lobby (App.tsx tự điều hướng theo publicView.phase)
  const enterLobby = async (
    action: 'join' | 'create',
    overrides?: { roomCode?: string; password?: string; fromPinView?: boolean }
  ) => {
    if (submittingRef.current) return;
    triggerHaptic();
    const targetCode = overrides?.roomCode ?? roomCode;
    const cleanCode = extractRoomCodeFromInput(targetCode);
    if (action === 'join' && cleanCode.length !== 4) {
      setNotice('Vui lòng nhập đủ 4 chữ số mã bàn.');
      return;
    }
    const cleanName = sanitizeNickname(nickname);
    if (cleanName.length === 0 && (action === 'join' || hostRoleSelection === 'player')) {
      setIsEditingName(true);
      setNotice('Vui lòng nhập tên của bạn.');
      window.setTimeout(() => nameInputRef.current?.focus(), 40);
      return;
    }

    try {
      localStorage.setItem('werewolf_nickname', cleanName);
    } catch {
      // ignore
    }

    submittingRef.current = true;
    const myAttemptId = ++attemptIdRef.current;
    setIsLoading(true);
    setNotice('');
    setPinError(false);
    setCanRequestReclaim(false);
    setReclaimRequestMessage(null);

    try {
      if (action === 'join') {
        const activeInvite =
          inviteToken && inviteRoomCode === cleanCode ? inviteToken : undefined;
        const passwordToSend = overrides?.password;
        if (passwordToSend || activeInvite) {
          await actions.joinRoom(cleanCode, cleanName, {
            ...(passwordToSend ? { password: passwordToSend } : {}),
            ...(activeInvite ? { inviteToken: activeInvite } : {}),
          });
        } else {
          await actions.joinRoom(cleanCode, cleanName);
        }
      } else {
        const isSingle = deviceSelection === 'shared';
        const isPlayer = hostRoleSelection === 'player';
        const chosenMode = isSingle ? 'SINGLE_DEVICE' : 'MULTI_DEVICE';

        await actions.createRoom({
          isPlayer,
          username: isPlayer ? cleanName : undefined,
          deviceMode: chosenMode,
          hostMode: isPlayer ? 'PLAYER_HOST' : 'CENTER_BOARD',
          ...(deviceSelection === 'multi' && useRoomPassword ? { password: roomPin } : {}),
        });
      }

      if (attemptIdRef.current !== myAttemptId) return;
      onPlayerJoined?.(cleanName);
      setActiveModal(null);
      setPinTargetRoom(null);
      setJoinPin('');
      setPinError(false);
      setIsEditingName(false);
      setIsDollyIn(true);
    } catch (err) {
      if (attemptIdRef.current !== myAttemptId) return;
      const errCode = getErrorCode(err);
      const msg = err instanceof Error ? err.message : 'Không thể thực hiện thao tác';
      const lowerMsg = msg.toLowerCase();

      if (action === 'join' && errCode === 'PASSWORD_REQUIRED') {
        const matched = rooms.find((r) => r.roomCode === cleanCode);
        setRoomCode(cleanCode);
        setPinTargetRoom({
          roomCode: cleanCode,
          roomName: matched?.roomName || `Phòng #${cleanCode}`,
          returnTab: joinTab,
        });
        setJoinPin('');
        setPinError(false);
        setNotice('');
        window.setTimeout(() => pinInputRef.current?.focus(), 80);
        return;
      }

      if (action === 'join' && errCode === 'INVALID_PASSWORD') {
        setPinError(true);
        setPinShakeKey((prev) => prev + 1);
        setJoinPin('');
        setNotice(msg || 'Mật khẩu 4 số chưa đúng. Vui lòng thử lại.');
        window.setTimeout(() => pinInputRef.current?.focus(), 60);
        return;
      }

      setNotice(msg);
      if (action === 'join' && lowerMsg.includes('đã bắt đầu')) {
        setCanRequestReclaim(true);
        if (overrides?.fromPinView) {
          setPinTargetRoom(null);
          setJoinTab('code');
        }
      }
      if (
        action === 'join' &&
        (lowerMsg.includes('đã bắt đầu') ||
          lowerMsg.includes('đã khóa') ||
          lowerMsg.includes('không tồn tại') ||
          lowerMsg.includes('đã đóng') ||
          lowerMsg.includes('đã đầy'))
      ) {
        void loadRoomList();
      }
    } finally {
      if (attemptIdRef.current === myAttemptId) {
        submittingRef.current = false;
        setIsLoading(false);
      }
    }
  };

  const handleRoomCodeChange = (raw: string) => {
    setNotice('');
    setCanRequestReclaim(false);
    setReclaimRequestMessage(null);
    const extracted = extractRoomCodeFromInput(raw);
    const pastedInvite = extractInviteTokenFromInput(raw);
    setRoomCode(extracted);
    if (pastedInvite && extracted.length === 4) {
      setInviteToken(pastedInvite);
      setInviteRoomCode(extracted);
    } else if (inviteRoomCode && extracted !== inviteRoomCode) {
      setInviteToken('');
      setInviteRoomCode('');
    }
  };

  const handleRoomCardClick = (room: PublicRoomSummary) => {
    const isFull = room.playerCount >= (room.maxPlayers || 16);
    const isDisabled =
      room.status === 'GAME_OVER' ||
      room.isLobbyLocked ||
      (room.status === 'LOBBY' && isFull);
    if (isDisabled || isLoading) return;

    triggerHaptic();
    setNotice('');
    setCanRequestReclaim(false);
    setReclaimRequestMessage(null);

    if (room.status === 'PLAYING') {
      setRoomCode(room.roomCode);
      setInviteToken('');
      setInviteRoomCode('');
      setPinTargetRoom(null);
      setJoinTab('code');
      setCanRequestReclaim(true);
      setNotice(`Phòng #${room.roomCode} đang diễn ra. Bấm nút bên dưới để xin Quản trò vào lại ghế.`);
      return;
    }

    const cleanName = sanitizeNickname(nickname);
    if (cleanName.length === 0) {
      setIsEditingName(true);
      setRoomCode(room.roomCode);
      setNotice('Vui lòng nhập tên hiển thị của bạn trước khi vào phòng.');
      window.setTimeout(() => nameInputRef.current?.focus(), 40);
      return;
    }

    if (room.hasPassword) {
      setRoomCode(room.roomCode);
      setPinTargetRoom({
        roomCode: room.roomCode,
        roomName: room.roomName || `Phòng #${room.roomCode}`,
        returnTab: 'rooms',
      });
      setJoinPin('');
      setPinError(false);
      setNotice('');
      window.setTimeout(() => pinInputRef.current?.focus(), 80);
      return;
    }

    setRoomCode(room.roomCode);
    void enterLobby('join', { roomCode: room.roomCode });
  };

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    return rooms.filter((room) => {
      if (onlyWaitingRooms && (room.status !== 'LOBBY' || room.isLobbyLocked)) {
        return false;
      }
      if (!q) return true;
      return (
        room.roomCode.toLowerCase().includes(q) ||
        room.roomName.toLowerCase().includes(q) ||
        room.hostName.toLowerCase().includes(q)
      );
    });
  }, [rooms, roomSearch, onlyWaitingRooms]);

  const cleanNickname = sanitizeNickname(nickname);
  const hasInviteForCurrentCode =
    Boolean(inviteToken) && roomCode.length === 4 && inviteRoomCode === roomCode;

  const handleRequestSeatReclaim = async () => {
    if (isRequestingReclaim || !actionsWithReclaim.requestSeatReclaim) return;
    const cleanCode = extractRoomCodeFromInput(roomCode);
    const cleanName = sanitizeNickname(nickname);
    if (cleanCode.length !== 4 || cleanName.length === 0) {
      setNotice('Vui lòng nhập đủ 4 số mã bàn và tên của bạn.');
      return;
    }
    triggerHaptic();
    setIsRequestingReclaim(true);
    setNotice('');
    try {
      await actionsWithReclaim.requestSeatReclaim(cleanCode, cleanName);
      setReclaimRequestMessage(
        'Đã gửi yêu cầu tới Quản trò. Giữ màn hình này mở để tự động vào lại khi được duyệt.'
      );
      setCanRequestReclaim(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể gửi yêu cầu vào lại ghế.';
      setNotice(msg);
    } finally {
      setIsRequestingReclaim(false);
    }
  };

  const handleOpenReleaseNotes = () => {
    triggerHaptic();
    setReleaseNotesOpen(true);
    markReleaseSeenSafe(notificationState.latestVersion);
    setNotificationState(getReleaseNotificationState(releaseCatalog));
  };

  const handleCloseReleaseNotes = useCallback(() => {
    setReleaseNotesOpen(false);
    window.requestAnimationFrame(() => {
      releaseTriggerRef.current?.focus();
    });
  }, []);

  const handleOpenFeedback = useCallback(() => {
    triggerHaptic();
    setFeedbackOpen(true);
  }, []);

  const handleCloseFeedback = useCallback(() => {
    setFeedbackOpen(false);
    window.requestAnimationFrame(() => {
      feedbackTriggerRef.current?.focus();
    });
  }, []);

  const isModalOpen =
    activeModal !== null ||
    fallbackDrawerOpen ||
    Boolean(isRulesOpen) ||
    releaseNotesOpen ||
    feedbackOpen;
  const atmosphereClass = dayNightFactor < 0.5 ? 'atmosphere-day' : 'atmosphere-night';

  return (
    <div
      className={`home-page ${atmosphereClass} ${isModalOpen ? 'is-modal-active' : ''} ${
        isDollyIn ? 'is-dolly-in' : ''
      }`}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {/* Midground Forest Backdrop with Parallax */}
      <div
        className="home-forest-backdrop"
        style={{
          transform: `scale(1.08) translate(${parallaxOffset.x * -20}px, ${parallaxOffset.y * -14}px)`,
        }}
        aria-hidden="true"
      >
        <img
          src={forestBg}
          alt=""
          className="home-forest-img"
        />
        <div className="home-forest-vignette" />
      </div>

      {/* Celestial & Ambient Particles */}
      <DayNightAtmosphereCanvas
        dayNightFactor={dayNightFactor}
        cursorPos={cursorPos}
        parallaxOffset={parallaxOffset}
        paused={isModalOpen}
      />

      {/* Camera Dolly-in curtain */}
      <div className="home-dolly-curtain" aria-hidden="true" />

      {/* Central Interactive Screen */}
      <main className="home-main home-main-stage">
        <div
          className="home-center-stage"
          style={
            isCoarseOrMobile
              ? undefined
              : {
                  transform: `perspective(900px) rotateX(${tilt.rotateX}deg) rotateY(${tilt.rotateY}deg)`,
                }
          }
        >
          {/* Staggered Mist Title: MA SÓI */}
          <h1 className="center-hero-title" aria-label="MA SÓI">
            {['M', 'A', ' ', 'S', 'Ó', 'I'].map((char, index) =>
              char === ' ' ? (
                <span key={index} className="stagger-space" aria-hidden="true">&nbsp;</span>
              ) : (
                <span
                  key={index}
                  className="stagger-char"
                  style={{ animationDelay: `${0.08 + index * 0.08}s` }}
                  aria-hidden="true"
                >
                  {char}
                </span>
              )
            )}
          </h1>

          <p className="home-hero-subtitle">
            Đêm xuống, ai là người còn sống?
          </p>

          {state.roomClosedNotice && (
            <div className="home-room-closed-banner" role="status" aria-live="polite">
              <span className="home-room-closed-icon" aria-hidden="true">
                <GameIcon name="alert" size={16} />
              </span>
              <span className="home-room-closed-text">{state.roomClosedNotice}</span>
              <button
                type="button"
                className="home-room-closed-close"
                onClick={() => actions.clearRoomClosedNotice()}
                aria-label="Đóng thông báo"
              >
                ×
              </button>
            </div>
          )}

          {/* Central Hero Actions */}
          <div className="home-hero-actions-container">
            {isAndroidInApp && (
              <div className="home-env-banner" role="status">
                <span>Nên mở bằng Chrome để không mất phiên khi chuyển ứng dụng.</span>
                <div className="home-env-banner-actions">
                  {chromeIntentUrl && (
                    <a className="home-env-btn" href={chromeIntentUrl}>
                      Mở bằng Chrome
                    </a>
                  )}
                  <button
                    type="button"
                    className="home-env-btn is-secondary"
                    onClick={() => void handleCopyCurrentLink()}
                  >
                    {copiedAppLink ? 'Đã chép link' : 'Chép link'}
                  </button>
                </div>
              </div>
            )}

            {localStorageBlocked && (
              <div className="home-env-banner is-danger" role="alert">
                <span>
                  Trình duyệt đang chặn lưu trữ cục bộ (localStorage). Nếu tải lại trang bạn sẽ không tự giữ phiên.
                </span>
              </div>
            )}

            {pendingReclaim && (
              <div className="home-reclaim-card" role="region" aria-label="Khôi phục ghế">
                <div className="home-reclaim-card-title">
                  Vào lại ghế phòng #{pendingReclaim.roomCode}
                </div>
                <span>Bấm 1 chạm để quay lại đúng ghế và vai trò của bạn.</span>
                <div className="home-reclaim-card-actions">
                  <button
                    type="button"
                    className="home-resume-btn"
                    disabled={isLoading}
                    onClick={() => void handleReclaimSeat()}
                  >
                    {isLoading ? 'Đang vào lại...' : 'Vào lại ghế'}
                  </button>
                  <button
                    type="button"
                    className="home-resume-dismiss-btn"
                    disabled={isLoading}
                    onClick={() => setPendingReclaim(null)}
                  >
                    Bỏ qua
                  </button>
                </div>
              </div>
            )}

            {(pendingResumePrompt || hasRecoverable) && (
              <div className="home-resume-banner" role="region" aria-label="Tiếp tục ván đang chơi">
                <div className="home-resume-info">
                  <span className="home-resume-dot" aria-hidden="true" />
                  <div className="home-resume-text">
                    <strong>Tiếp tục ván đang chơi</strong>
                    <span>
                      {pendingResumePrompt
                        ? `Phòng #${pendingResumePrompt.roomCode} · Bạn đã rời web một lúc`
                        : recoveryRoomCode
                        ? `Phòng #${recoveryRoomCode} · Quay lại bàn đấu trước khi rời đi`
                        : 'Quay lại bàn đấu trước khi rời đi'}
                    </span>
                  </div>
                </div>
                <div className="home-resume-actions">
                  <button
                    type="button"
                    className="home-resume-btn"
                    disabled={isLoading}
                    onClick={handleReconnect}
                  >
                    {isLoading ? 'Đang khôi phục...' : 'Khôi phục ván đấu'}
                  </button>
                  <button
                    type="button"
                    className="home-resume-dismiss-btn"
                    disabled={isLoading}
                    onClick={() => {
                      void actions.dismissPendingResume();
                      setNotice('');
                    }}
                  >
                    Bỏ qua
                  </button>
                </div>
              </div>
            )}

            {notice && !activeModal && (
              <div className="home-modal-alert home-hero-alert" role="alert">
                <span className="home-alert-icon"><GameIcon name="alert" size={14} /></span>
                <span>{notice}</span>
              </div>
            )}

            <div className="home-hero-actions-primary">
              <button
                type="button"
                className={`hero-action-btn btn-join-hero ${activeModal === 'join' ? 'is-active' : ''}`}
                onPointerMove={handleButtonPointerMove}
                onClick={() => {
                  triggerHaptic();
                  actions.clearRoomClosedNotice();
                  setJoinTab('rooms');
                  setPinTargetRoom(null);
                  setJoinPin('');
                  setPinError(false);
                  setIsEditingName(false);
                  setActiveModal('join');
                  setNotice('');
                  setCanRequestReclaim(false);
                  setReclaimRequestMessage(null);
                }}
              >
                <span className="btn-text">Vào bàn</span>
              </button>

              <button
                type="button"
                className={`hero-action-btn btn-create-hero ${activeModal === 'create' ? 'is-active' : ''}`}
                onPointerMove={handleButtonPointerMove}
                onClick={() => {
                  triggerHaptic();
                  actions.clearRoomClosedNotice();
                  if (!useRoomPassword) {
                    setRoomPin(generateRandomRoomPin());
                  }
                  setActiveModal('create');
                  setNotice('');
                  setCanRequestReclaim(false);
                  setReclaimRequestMessage(null);
                }}
              >
                <span className="btn-text">Lập bàn</span>
              </button>
            </div>

            <div className="home-hero-sub-actions">
              <button
                type="button"
                className="hero-action-sub-btn"
                onClick={handleOpenRules}
                title="Tra cứu luật và vai trò thực chiến"
              >
                <GameIcon name="scroll" size={14} />
                <span>Luật và vai trò</span>
              </button>

              <button
                ref={releaseTriggerRef}
                type="button"
                className={`hero-action-sub-btn hero-updates-btn ${
                  notificationState.hasUnread ? 'has-unread' : ''
                }`}
                onClick={handleOpenReleaseNotes}
                aria-label={`Nhật ký cập nhật phiên bản ${notificationState.latestVersion}${
                  notificationState.hasUnread ? ' (có cập nhật mới)' : ''
                }`}
                title="Xem nhật ký cập nhật & sửa lỗi"
              >
                {notificationState.hasUnread && (
                  <span className="home-version-unread-dot" aria-hidden="true" />
                )}
                <span>Cập nhật</span>
                <span className="hero-version-tag">{notificationState.latestVersion}</span>
              </button>

              <button
                ref={feedbackTriggerRef}
                type="button"
                className="hero-action-sub-btn hero-feedback-btn"
                onClick={handleOpenFeedback}
                title="Báo lỗi hoặc gửi ý kiến góp ý nhanh"
              >
                <GameIcon name="megaphone" size={14} />
                <span>Góp ý</span>
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="home-footer">
        <a
          href={PROJECT_CREDIT.repoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="home-credit-link"
          title={`Mã nguồn mở: ${PROJECT_CREDIT.repoSlug} — ${PROJECT_CREDIT.authorName}`}
        >
          <GameIcon name="github" size={13} />
          <span className="home-credit-prefix">Credit ·</span>
          <span className="home-credit-repo">{PROJECT_CREDIT.repoSlug}</span>
        </a>

        <div
          className={`home-online-badge ${
            presence.isConnected && presence.onlineCount !== null
              ? 'is-online'
              : presence.isConnecting
              ? 'is-connecting'
              : 'is-offline'
          }`}
          role="status"
          aria-live="polite"
          title={
            presence.isConnected && presence.onlineCount !== null
              ? `${presence.onlineCount} người đang truy cập máy chủ`
              : presence.isConnecting
              ? 'Đang kết nối máy chủ...'
              : 'Chưa kết nối máy chủ'
          }
        >
          <span className="home-online-dot" aria-hidden="true" />
          <span className="home-online-text">
            {presence.isConnected && presence.onlineCount !== null
              ? `${presence.onlineCount} đang online`
              : presence.isConnecting
              ? 'Đang kết nối...'
              : 'Ngoại tuyến'}
          </span>
        </div>
      </footer>

      {/* MODAL 1: Vào bàn (Mobile-First Bottom Sheet: Room Browser + Code Input + PIN View) */}
      {activeModal === 'join' && (
        <div
          className="home-modal-backdrop is-join-sheet-backdrop"
          role="presentation"
          onClick={() => {
            if (!isLoading) {
              setActiveModal(null);
              setPinTargetRoom(null);
            }
          }}
        >
          <div
            className="home-modal-card join-sheet-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-join-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-drag-handle" aria-hidden="true" />

            <div className="modal-head join-sheet-head">
              <h2 id="modal-join-title">Vào bàn</h2>
              <button
                ref={modalCloseBtn}
                type="button"
                className="modal-close-btn"
                disabled={isLoading}
                onClick={() => {
                  setActiveModal(null);
                  setPinTargetRoom(null);
                }}
                aria-label="Đóng cửa sổ"
              >
                ×
              </button>
            </div>

            {pinTargetRoom ? (
              <form
                className="home-form join-pin-view"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (joinPin.length === 4) {
                    void enterLobby('join', {
                      roomCode: pinTargetRoom.roomCode,
                      password: joinPin,
                      fromPinView: true,
                    });
                  }
                }}
              >
                <button
                  type="button"
                  className="join-pin-back-btn"
                  disabled={isLoading}
                  onClick={() => {
                    const backTab = pinTargetRoom.returnTab;
                    setPinTargetRoom(null);
                    setJoinPin('');
                    setPinError(false);
                    setNotice('');
                    setJoinTab(backTab);
                  }}
                >
                  <ArrowLeftGlyph />
                  <span>Quay lại danh sách</span>
                </button>

                <div className="join-pin-heading">
                  <div className="join-pin-title-row">
                    <span className="join-pin-lock-badge" aria-hidden="true">
                      <GameIcon name="lock" size={14} />
                    </span>
                    <h3 className="join-pin-title">
                      #{pinTargetRoom.roomCode} · {pinTargetRoom.roomName}
                    </h3>
                  </div>
                  <p className="join-pin-subtitle">
                    Nhập mật khẩu 4 số từ Quản trò (quét QR để vào thẳng).
                  </p>
                </div>

                <div
                  key={pinShakeKey}
                  className={`join-pin-boxes-wrapper ${pinError ? 'is-invalid is-shaking' : ''}`}
                >
                  <input
                    ref={pinInputRef}
                    id="modal-room-pin"
                    className="join-pin-native-input"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="one-time-code"
                    enterKeyHint="go"
                    maxLength={4}
                    aria-label="Mật khẩu phòng 4 chữ số"
                    value={joinPin}
                    onPaste={(event) => {
                      event.preventDefault();
                      const pasted = event.clipboardData.getData('text');
                      setPinError(false);
                      setNotice('');
                      setJoinPin(extractDigitsPin(pasted));
                    }}
                    onChange={(event) => {
                      setPinError(false);
                      setNotice('');
                      setJoinPin(extractDigitsPin(event.target.value));
                    }}
                  />
                  <div className="join-pin-display" aria-hidden="true">
                    {[0, 1, 2, 3].map((idx) => {
                      const digit = joinPin[idx] ?? '';
                      const isCurrent = idx === joinPin.length;
                      return (
                        <div
                          key={idx}
                          className={`pin-box ${digit ? 'filled' : ''} ${isCurrent ? 'active' : ''}`}
                        >
                          {digit || '·'}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="join-pin-actions-row">
                  <button
                    type="button"
                    className="join-pin-clear-btn"
                    disabled={joinPin.length === 0 || isLoading}
                    onClick={() => {
                      setJoinPin('');
                      setPinError(false);
                      setNotice('');
                      pinInputRef.current?.focus();
                    }}
                  >
                    Xóa
                  </button>
                </div>

                {notice && (
                  <div className="home-modal-alert" role="alert">
                    <span className="home-alert-icon"><GameIcon name="alert" size={14} /></span>
                    <span>{notice}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className={`home-button home-button-primary join-submit-btn ${
                    joinPin.length === 4 && !isLoading ? 'is-ready' : 'is-disabled'
                  }`}
                  disabled={joinPin.length !== 4 || isLoading}
                >
                  <span>{isLoading ? 'Đang kiểm tra...' : 'Vào chơi'}</span>
                </button>
              </form>
            ) : (
              <div className="join-sheet-body">
                {/* Compact Name Chip / Editor */}
                <div className="join-name-compact-area">
                  {cleanNickname.length > 0 && !isEditingName ? (
                    <div className="join-name-chip">
                      <span className="join-name-chip-text">
                        Tên: <strong>{cleanNickname}</strong>
                      </span>
                      <button
                        type="button"
                        className="join-name-chip-edit"
                        disabled={isLoading}
                        onClick={() => {
                          setIsEditingName(true);
                          window.setTimeout(() => nameInputRef.current?.focus(), 40);
                        }}
                      >
                        Sửa
                      </button>
                    </div>
                  ) : (
                    <div className="join-name-editor">
                      <label className="home-label" htmlFor="modal-nickname">Tên hiển thị</label>
                      <div className="join-name-editor-row">
                        <input
                          ref={nameInputRef}
                          id="modal-nickname"
                          className="home-text-input"
                          value={nickname}
                          maxLength={MAX_NICKNAME_LENGTH}
                          enterKeyHint={joinTab === 'code' ? 'go' : 'done'}
                          onChange={(event) => {
                            setNotice('');
                            setCanRequestReclaim(false);
                            setReclaimRequestMessage(null);
                            setNickname(event.target.value);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && joinTab === 'rooms' && sanitizeNickname(nickname).length > 0) {
                              event.preventDefault();
                              setIsEditingName(false);
                            }
                          }}
                          placeholder="Tên của bạn"
                        />
                        {cleanNickname.length > 0 && (
                          <button
                            type="button"
                            className="join-name-done-btn"
                            onClick={() => setIsEditingName(false)}
                          >
                            Xong
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* 2 Tabs */}
                <div className="home-tabs join-sheet-tabs" role="tablist" aria-label="Cách vào bàn">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={joinTab === 'rooms'}
                    className={joinTab === 'rooms' ? 'selected' : undefined}
                    onClick={() => {
                      setJoinTab('rooms');
                      setNotice('');
                      setCanRequestReclaim(false);
                      setReclaimRequestMessage(null);
                    }}
                  >
                    Danh sách phòng
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={joinTab === 'code'}
                    className={joinTab === 'code' ? 'selected' : undefined}
                    onClick={() => {
                      setJoinTab('code');
                      setNotice('');
                    }}
                  >
                    Nhập mã 4 số
                  </button>
                </div>

                {/* TAB 1: Danh sách phòng */}
                {joinTab === 'rooms' && (
                  <div className="room-browser-panel" role="tabpanel">
                    <div className="room-browser-toolbar">
                      <div className="room-search-wrap">
                        <span className="room-search-icon" aria-hidden="true">
                          <SearchGlyph />
                        </span>
                        <input
                          type="search"
                          className="room-search-input"
                          aria-label="Tìm theo mã hoặc tên phòng"
                          placeholder="Tìm mã hoặc tên phòng..."
                          value={roomSearch}
                          onChange={(e) => setRoomSearch(e.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        className="room-refresh-btn"
                        disabled={roomsLoading}
                        onClick={() => void loadRoomList()}
                        aria-label="Làm mới danh sách phòng"
                        title="Làm mới danh sách phòng"
                      >
                        <RefreshGlyph spinning={roomsLoading} />
                      </button>
                    </div>

                    <div className="room-filter-row">
                      <button
                        type="button"
                        className={`room-filter-chip ${onlyWaitingRooms ? 'is-active' : ''}`}
                        aria-pressed={onlyWaitingRooms}
                        onClick={() => setOnlyWaitingRooms((prev) => !prev)}
                      >
                        Chỉ phòng đang chờ
                      </button>
                      <span className="room-count-hint">
                        {filteredRooms.length} phòng
                      </span>
                    </div>

                    {roomsError && (
                      <div className="room-browser-error" role="alert">
                        <span>{roomsError}</span>
                        <button
                          type="button"
                          className="room-retry-btn"
                          onClick={() => void loadRoomList()}
                        >
                          Thử lại
                        </button>
                      </div>
                    )}

                    {notice && (
                      <div className="home-modal-alert room-browser-alert" role="alert">
                        <span className="home-alert-icon"><GameIcon name="alert" size={14} /></span>
                        <span>{notice}</span>
                      </div>
                    )}

                    <div className="room-browser-list" aria-busy={roomsLoading}>
                      {roomsLoading && rooms.length === 0 ? (
                        <div className="room-skeleton-list" aria-label="Đang tải danh sách phòng">
                          {[0, 1, 2].map((i) => (
                            <div key={i} className="room-skeleton-card" />
                          ))}
                        </div>
                      ) : filteredRooms.length === 0 ? (
                        <div className="room-empty-state">
                          <p className="room-empty-title">
                            {rooms.length === 0
                              ? 'Chưa có phòng nào đang mở'
                              : 'Không tìm thấy phòng phù hợp'}
                          </p>
                          <div className="room-empty-actions">
                            {rooms.length > 0 && (roomSearch.trim() || onlyWaitingRooms) && (
                              <button
                                type="button"
                                className="room-empty-btn"
                                onClick={() => {
                                  setRoomSearch('');
                                  setOnlyWaitingRooms(false);
                                }}
                              >
                                Xóa bộ lọc
                              </button>
                            )}
                            <button
                              type="button"
                              className="room-empty-btn is-primary"
                              onClick={() => {
                                if (!useRoomPassword) {
                                  setRoomPin(generateRandomRoomPin());
                                }
                                setActiveModal('create');
                                setNotice('');
                              }}
                            >
                              Lập bàn mới
                            </button>
                            <button
                              type="button"
                              className="room-empty-btn"
                              onClick={() => setJoinTab('code')}
                            >
                              Nhập mã 4 số
                            </button>
                          </div>
                        </div>
                      ) : (
                        filteredRooms.map((room) => {
                          const maxP = room.maxPlayers || 16;
                          const isFull = room.playerCount >= maxP;
                          const isGameOver = room.status === 'GAME_OVER';
                          const isLocked = room.isLobbyLocked;
                          const isPlaying = room.status === 'PLAYING';
                          const isDisabled =
                            isGameOver || isLocked || (room.status === 'LOBBY' && isFull) || isLoading;

                          const statusLabel = isLocked
                            ? 'Đã khóa'
                            : isPlaying
                            ? 'Đang chơi'
                            : isGameOver
                            ? 'Đang tổng kết'
                            : isFull
                            ? 'Đã đầy'
                            : 'Đang chờ';

                          const statusClass = isLocked
                            ? 'is-locked'
                            : isPlaying
                            ? 'is-playing'
                            : isGameOver
                            ? 'is-gameover'
                            : isFull
                            ? 'is-full'
                            : 'is-lobby';

                          const actionCue = isPlaying
                            ? 'Vào lại →'
                            : isDisabled
                            ? ''
                            : 'Vào →';

                          return (
                            <button
                              key={room.roomCode}
                              type="button"
                              className={`room-card ${isDisabled ? 'is-disabled' : ''} ${statusClass}`}
                              disabled={isDisabled}
                              onClick={() => handleRoomCardClick(room)}
                            >
                              <div className="room-card-line1">
                                <span className="room-card-name">
                                  {room.roomName || `Bàn của ${room.hostName || 'Quản trò'}`}
                                </span>
                                <span className="room-card-code">#{room.roomCode}</span>
                                {room.hasPassword && (
                                  <span className="room-card-lock-icon" title="Phòng có mật khẩu">
                                    <GameIcon name="lock" size={12} />
                                  </span>
                                )}
                                <span className="room-card-age">{formatRoomAge(room.createdAt)}</span>
                              </div>
                              <div className="room-card-line2">
                                <span className={`room-status-badge ${statusClass}`}>
                                  {statusLabel}
                                </span>
                                <span className="room-card-players">
                                  {room.playerCount}/{maxP}
                                </span>
                                {actionCue && (
                                  <span className="room-card-cue">{actionCue}</span>
                                )}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 2: Nhập mã 4 số */}
                {joinTab === 'code' && (
                  <form
                    className="home-form join-code-panel"
                    role="tabpanel"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void enterLobby('join');
                    }}
                  >
                    {hasInviteForCurrentCode && (
                      <div className="join-invite-badge" role="status">
                        <GameIcon name="check" size={14} />
                        <span>Đã nhận lời mời QR — vào thẳng không cần mật khẩu</span>
                      </div>
                    )}

                    {/* Khu vực Mã bàn */}
                    <div className="join-code-section">
                      <div className="home-field-heading">
                        <label htmlFor="modal-room-code">Mã bàn (4 số)</label>
                      </div>

                      <div className="join-code-boxes-wrapper">
                        <input
                          ref={roomCodeInputRef}
                          id="modal-room-code"
                          className="home-code-input"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          value={roomCode}
                          onPaste={(event) => {
                            event.preventDefault();
                            const pasted = event.clipboardData.getData('text');
                            handleRoomCodeChange(pasted);
                          }}
                          onChange={(event) => {
                            handleRoomCodeChange(event.target.value);
                          }}
                        />
                        <div className="home-code-display join-code-grid" aria-hidden="true">
                          {[0, 1, 2, 3].map((idx) => {
                            const digit = roomCode[idx] ?? '';
                            const isCurrent = idx === roomCode.length;
                            return (
                              <div key={idx} className={`code-box ${digit ? 'filled' : ''} ${isCurrent ? 'active' : ''}`}>
                                {digit || '·'}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className={`home-button home-button-primary join-submit-btn ${
                        roomCode.length === 4 && cleanNickname.length > 0 && !isLoading
                          ? 'is-ready'
                          : 'is-disabled'
                      }`}
                      disabled={roomCode.length !== 4 || cleanNickname.length === 0 || isLoading}
                    >
                      <span>{isLoading ? 'Đang kết nối...' : 'Vào chơi'}</span>
                    </button>

                    {isLoading && (
                      <button
                        type="button"
                        className="home-modal-cancel-btn"
                        onClick={handleCancelSubmit}
                      >
                        Hủy
                      </button>
                    )}

                    {hasRecoverable && (
                      <button
                        type="button"
                        className="join-reconnect-inline"
                        disabled={isLoading}
                        onClick={handleReconnect}
                      >
                        <span>
                          {recoveryRoomCode
                            ? `Khôi phục ván chơi dở (Phòng #${recoveryRoomCode})`
                            : 'Khôi phục ván chơi dở gần nhất'}
                        </span>
                      </button>
                    )}

                    {canRequestReclaim && actionsWithReclaim.requestSeatReclaim && !reclaimRequestMessage && (
                      <button
                        type="button"
                        className="home-button"
                        style={{
                          width: '100%',
                          border: '1px solid rgba(212, 175, 55, 0.55)',
                          background: 'rgba(212, 175, 55, 0.14)',
                          color: '#f5d77f',
                          fontWeight: 600,
                        }}
                        disabled={isRequestingReclaim || isLoading}
                        onClick={() => void handleRequestSeatReclaim()}
                      >
                        <span>
                          {isRequestingReclaim
                            ? 'Đang gửi yêu cầu...'
                            : 'Xin Quản trò cho vào lại ghế'}
                        </span>
                      </button>
                    )}

                    {reclaimRequestMessage && (
                      <div
                        className="home-modal-alert"
                        role="status"
                        aria-live="polite"
                        style={{
                          borderColor: 'rgba(121, 215, 153, 0.5)',
                          background: 'rgba(34, 197, 94, 0.14)',
                          color: '#bbf7d0',
                        }}
                      >
                        <span className="home-alert-icon"><GameIcon name="check" size={14} /></span>
                        <span>{reclaimRequestMessage}</span>
                      </div>
                    )}

                    {notice && (
                      <div className="home-modal-alert" role="alert">
                        <span className="home-alert-icon"><GameIcon name="alert" size={14} /></span>
                        <span>{notice}</span>
                      </div>
                    )}
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 2: Lập bàn (Create Room) */}
      {activeModal === 'create' && (
        <div
          className="home-modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isLoading) setActiveModal(null);
          }}
        >
          <div
            className="home-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-create-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2 id="modal-create-title">Lập bàn mới</h2>
              <button
                type="button"
                className="modal-close-btn"
                disabled={isLoading}
                onClick={() => setActiveModal(null)}
                aria-label="Đóng cửa sổ"
              >
                ×
              </button>
            </div>

            <form
              className="home-form"
              onSubmit={(e) => {
                e.preventDefault();
                void enterLobby('create');
              }}
            >
              {/* Khu vực Chế độ chơi */}
              <div className="create-mode-section">
                <div className="home-field-heading">
                  <label>Chế độ thiết bị</label>
                </div>
                <div className="create-mode-grid" role="radiogroup" aria-label="Chế độ chơi">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={deviceSelection === 'multi'}
                    className={`create-mode-btn ${deviceSelection === 'multi' ? 'is-active' : ''}`}
                    onClick={() => setDeviceSelection('multi')}
                  >
                    <span className="mode-btn-title">Mỗi người 1 máy</span>
                    <span className="mode-btn-sub">Quét mã QR vào phòng</span>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={deviceSelection === 'shared'}
                    className={`create-mode-btn ${deviceSelection === 'shared' ? 'is-active' : ''}`}
                    onClick={() => {
                      setDeviceSelection('shared');
                      setHostRoleSelection('board');
                    }}
                  >
                    <span className="mode-btn-title">1 máy dùng chung</span>
                    <span className="mode-btn-sub">Offline 100% không cần mạng</span>
                  </button>
                </div>

                {/* Chọn vai trò Host */}
                <div className="home-field-heading" style={{ marginTop: '12px' }}>
                  <label>Vai trò Quản trò (Host)</label>
                </div>
                <div className="create-mode-grid" role="radiogroup" aria-label="Vai trò Host">
                  {deviceSelection !== 'shared' && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={hostRoleSelection === 'player'}
                      className={`create-mode-btn ${hostRoleSelection === 'player' ? 'is-active' : ''}`}
                      onClick={() => setHostRoleSelection('player')}
                      title="Quản trò vừa chơi vừa điều phối qua thanh Control Bar"
                    >
                      <span className="mode-btn-title">Host kiêm Người chơi</span>
                      <span className="mode-btn-sub">Có thanh Control Bar trên đầu</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="radio"
                    aria-checked={hostRoleSelection === 'board'}
                    className={`create-mode-btn ${hostRoleSelection === 'board' ? 'is-active' : ''}`}
                    onClick={() => setHostRoleSelection('board')}
                    title="Đặt máy giữa bàn làm Bảng trung tâm điều khiển và phát loa"
                  >
                    <span className="mode-btn-title">Bảng trung tâm</span>
                    <span className="mode-btn-sub">
                      {deviceSelection === 'shared'
                        ? '1 máy đặt giữa bàn cho cả nhóm'
                        : 'iPad / TV / Laptop 3 cột'}
                    </span>
                  </button>
                </div>

                <div className="create-speaker-row">
                  <button
                    type="button"
                    className={`create-speaker-outline-btn ${isTestingSpeaker ? 'is-testing' : ''}`}
                    onClick={handleTestSpeaker}
                    title="Kiểm tra âm lượng loa ngoài"
                  >
                    <span className="speaker-glyph" aria-hidden="true"><GameIcon name={isTestingSpeaker ? 'volumeOn' : 'volumeOff'} size={15} /></span>
                    <span>{isTestingSpeaker ? 'Đang phát thử âm thanh...' : 'Thử loa quản trò'}</span>
                  </button>
                  <SpeakerAmplifierControl variant="inline" allowTestSample={false} />
                </div>

                {speakerFeedback && (
                  <div
                    className={`create-speaker-feedback tone-${speakerFeedback.tone}`}
                    role={speakerFeedback.tone === 'error' ? 'alert' : 'status'}
                    aria-live="polite"
                  >
                    <p className="create-speaker-feedback-msg">{speakerFeedback.message}</p>
                    {speakerFeedback.hint && (
                      <p className="create-speaker-feedback-hint">{speakerFeedback.hint}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Mật khẩu phòng 4 số (chỉ cho chế độ Mỗi người 1 máy) */}
              {deviceSelection === 'multi' && (
                <div className="create-password-section">
                  <div className="create-password-toggle-row">
                    <span className="create-password-label">
                      <GameIcon name="lock" size={13} />
                      <span>Đặt mật khẩu phòng</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={useRoomPassword}
                      aria-label="Đặt mật khẩu phòng"
                      className={`create-password-switch ${useRoomPassword ? 'is-on' : ''}`}
                      onClick={() => {
                        triggerHaptic();
                        setUseRoomPassword((prev) => {
                          const next = !prev;
                          if (next && roomPin.length !== 4) {
                            setRoomPin(generateRandomRoomPin());
                          }
                          return next;
                        });
                      }}
                    >
                      <span className="create-password-switch-thumb" />
                    </button>
                  </div>

                  {useRoomPassword && (
                    <div className="create-password-pin-box">
                      <div className="create-password-pin-row">
                        <span className="create-password-pin-value" aria-label={`Mật khẩu phòng ${roomPin}`}>
                          {roomPin}
                        </span>
                        <button
                          type="button"
                          className="create-password-regen-btn"
                          onClick={() => {
                            triggerHaptic();
                            setRoomPin(generateRandomRoomPin());
                          }}
                        >
                          <RefreshGlyph />
                          <span>Đổi mã</span>
                        </button>
                      </div>
                      <p className="create-password-note">
                        Quét QR hoặc bấm link mời sẽ vào thẳng không cần mật khẩu.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Khu vực Tên hiển thị (cần khi Host kiêm người chơi) */}
              {hostRoleSelection === 'player' && (
                <div className="join-name-section">
                  <label className="home-label" htmlFor="modal-host-name">Tên hiển thị của Host</label>
                  <input
                    id="modal-host-name"
                    className="home-text-input"
                    value={nickname}
                    maxLength={MAX_NICKNAME_LENGTH}
                    enterKeyHint="go"
                    onChange={(event) => {
                      setNotice('');
                      setNickname(event.target.value);
                    }}
                    placeholder="Tên của bạn"
                  />
                </div>
              )}

              {/* Nút Tạo bàn */}
              <button
                type="submit"
                className={`home-button home-button-primary create-submit-btn ${
                  (hostRoleSelection === 'board' || sanitizeNickname(nickname).length > 0) && !isLoading
                    ? 'is-ready'
                    : 'is-disabled'
                }`}
                disabled={
                  (hostRoleSelection === 'player' && sanitizeNickname(nickname).length === 0) ||
                  isLoading
                }
              >
                <span>{isLoading ? 'Đang khởi tạo...' : 'Tạo bàn'}</span>
              </button>

              {isLoading && (
                <button
                  type="button"
                  className="home-modal-cancel-btn"
                  onClick={handleCancelSubmit}
                >
                  Hủy
                </button>
              )}

              {notice && (
                <div className="home-modal-alert" role="alert">
                  <span className="home-alert-icon"><GameIcon name="alert" size={14} /></span>
                  <span>{notice}</span>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Fallback Drawer */}
      {!onOpenRules && (
        <RulesAndRolesDrawer
          isOpen={fallbackDrawerOpen}
          onClose={() => setFallbackDrawerOpen(false)}
          initialTab="roles"
        />
      )}

      <ReleaseNotesModal
        isOpen={releaseNotesOpen}
        onClose={handleCloseReleaseNotes}
        releases={releaseCatalog}
        latestVersion={notificationState.latestVersion}
        seenVersion={notificationState.seenVersion}
        onOpenFeedback={handleOpenFeedback}
      />

      <FeedbackModal
        isOpen={feedbackOpen}
        onClose={handleCloseFeedback}
        initialSenderName={nickname}
      />
    </div>
  );
}
