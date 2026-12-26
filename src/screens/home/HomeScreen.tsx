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
import { audioController, type SpeakerTestFeedback } from '../../audio/audioController';
import { GameIcon } from '../../components/GameIcons';
import { PROJECT_CREDIT } from '../../config/projectMeta';
import {
  buildAndroidChromeIntentUrl,
  detectAndroidInAppBrowser,
  extractRoomCodeFromInput,
  isLocalStorageAvailable,
  MAX_NICKNAME_LENGTH,
  sanitizeNickname,
} from '../../utils/mobileEnv';
import './home.css';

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
  const releaseTriggerRef = useRef<HTMLButtonElement>(null);
  const feedbackTriggerRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const attemptIdRef = useRef(0);
  const [roomCode, setRoomCode] = useState('');
  const [notice, setNotice] = useState('');
  const [canRequestReclaim, setCanRequestReclaim] = useState(false);
  const [reclaimRequestMessage, setReclaimRequestMessage] = useState<string | null>(null);
  const [isRequestingReclaim, setIsRequestingReclaim] = useState(false);
  const [deviceSelection, setDeviceSelection] = useState<'multi' | 'shared'>('multi');
  const [hostRoleSelection, setHostRoleSelection] = useState<'player' | 'board'>('player');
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

  // Auto-fill mã phòng từ URL Query (?room=xxxx hoặc ?room=xxxx&reclaim=ticket) & Dọn sạch URL
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const queryRoom = params.get('room');
      const queryReclaim = params.get('reclaim')?.trim() ?? '';
      const cleanCode = queryRoom ? extractRoomCodeFromInput(queryRoom) : '';
      if (cleanCode.length === 4 && queryReclaim.length > 0) {
        setPendingReclaim({ roomCode: cleanCode, ticket: queryReclaim });
        window.history.replaceState({}, document.title, window.location.pathname);
        return;
      }
      if (cleanCode.length === 4) {
        setRoomCode(cleanCode);
        setActiveModal('join');
        // Dọn sạch query param khỏi thanh URL để tránh F5/rời phòng bị bật lại modal
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {
      // ignore
    }
  }, []);

  // Quản lý focus khi mở modal Vào bàn (tránh xung đột autoFocus trên mobile)
  useEffect(() => {
    if (activeModal !== 'join') return;
    const timer = window.setTimeout(() => {
      if (roomCode.length === 4) {
        nameInputRef.current?.focus();
      } else {
        roomCodeInputRef.current?.focus();
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [activeModal]);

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
  const enterLobby = async (action: 'join' | 'create') => {
    if (submittingRef.current) return;
    triggerHaptic();
    const cleanCode = extractRoomCodeFromInput(roomCode);
    if (action === 'join' && cleanCode.length !== 4) {
      setNotice('Vui lòng nhập đủ 4 chữ số mã bàn.');
      return;
    }
    const cleanName = sanitizeNickname(nickname);
    if (cleanName.length === 0 && (action === 'join' || hostRoleSelection === 'player')) {
      setNotice('Vui lòng nhập tên của bạn.');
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
    setCanRequestReclaim(false);
    setReclaimRequestMessage(null);

    try {
      if (action === 'join') {
        await actions.joinRoom(cleanCode, cleanName);
      } else {
        const isSingle = deviceSelection === 'shared';
        const isPlayer = hostRoleSelection === 'player';
        const chosenMode = isSingle ? 'SINGLE_DEVICE' : 'MULTI_DEVICE';

        await actions.createRoom({
          isPlayer,
          username: isPlayer ? cleanName : undefined,
          deviceMode: chosenMode,
          hostMode: isPlayer ? 'PLAYER_HOST' : 'CENTER_BOARD',
        });
      }

      if (attemptIdRef.current !== myAttemptId) return;
      onPlayerJoined?.(cleanName);
      setActiveModal(null);
      setIsDollyIn(true);
    } catch (err) {
      if (attemptIdRef.current !== myAttemptId) return;
      const msg = err instanceof Error ? err.message : 'Không thể thực hiện thao tác';
      setNotice(msg);
      if (action === 'join' && msg.toLowerCase().includes('đã bắt đầu')) {
        setCanRequestReclaim(true);
      }
    } finally {
      if (attemptIdRef.current === myAttemptId) {
        submittingRef.current = false;
        setIsLoading(false);
      }
    }
  };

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

      {/* MODAL 1: Vào bàn (Join Room) */}
      {activeModal === 'join' && (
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
            aria-labelledby="modal-join-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2 id="modal-join-title">Vào bàn</h2>
              <button
                ref={modalCloseBtn}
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
                void enterLobby('join');
              }}
            >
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
                      setNotice('');
                      setCanRequestReclaim(false);
                      setReclaimRequestMessage(null);
                      setRoomCode(extractRoomCodeFromInput(pasted));
                    }}
                    onChange={(event) => {
                      setNotice('');
                      setCanRequestReclaim(false);
                      setReclaimRequestMessage(null);
                      setRoomCode(extractRoomCodeFromInput(event.target.value));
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

              {/* Khu vực Tên hiển thị */}
              <div className="join-name-section">
                <label className="home-label" htmlFor="modal-nickname">Tên hiển thị</label>
                <input
                  ref={nameInputRef}
                  id="modal-nickname"
                  className="home-text-input"
                  value={nickname}
                  maxLength={MAX_NICKNAME_LENGTH}
                  enterKeyHint="go"
                  onChange={(event) => {
                    setNotice('');
                    setCanRequestReclaim(false);
                    setReclaimRequestMessage(null);
                    setNickname(event.target.value);
                  }}
                  placeholder="Tên của bạn"
                />
              </div>

              <button
                type="submit"
                className={`home-button home-button-primary join-submit-btn ${
                  roomCode.length === 4 && sanitizeNickname(nickname).length > 0 && !isLoading
                    ? 'is-ready'
                    : 'is-disabled'
                }`}
                disabled={roomCode.length !== 4 || sanitizeNickname(nickname).length === 0 || isLoading}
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
