import { useState, useRef, useEffect } from 'react';
import type { ScreenName } from '../../navigation';
import { useGameSession } from '../../adapters/useGameSession';
import {
  audioController,
  type AudioStatus,
  type VoicePlaybackState,
} from '../../audio/audioController';
import QuickEndGameModal from '../../components/QuickEndGameModal';
import LeaveOrCloseRoomModal from '../../components/LeaveOrCloseRoomModal';
import CompactHostControlBar from '../../components/CompactHostControlBar';
import SpeakerAmplifierControl from '../../components/SpeakerAmplifierControl';
import { ROLES_BY_ID } from '../../engine/roles';
import { getRoleImage } from '../../assets/roles';
import { GameIcon } from '../../components/GameIcons';
import GamePausedOverlay from '../../components/GamePausedOverlay';
import { getRoleSymbol } from '../home/rolesData';
import './reveal.css';

type Props = {
  onNavigate?: (screen: ScreenName) => void;
  onOpenRules?: (tab?: 'rules' | 'roles') => void;
};

type HandoffStage = 'idle' | 'sealing' | 'emerging';

export default function RoleRevealScreen({ onNavigate }: Props) {
  const { state, actions, deviceMode } = useGameSession();
  const isSingleDevice = deviceMode === 'SINGLE_DEVICE';
  const isCenterBoardHost = !isSingleDevice && state.isHost && state.hostMode === 'CENTER_BOARD';
  const isPlayerHost = !isSingleDevice && state.isHost && state.hostMode === 'PLAYER_HOST';

  const publicView = state.publicView;
  const privateView = state.privateView;
  const players = [...(publicView?.players ?? [])].sort((a, b) => a.seatIndex - b.seatIndex);
  const totalCount = players.length;
  const revealStorageKey =
    isSingleDevice && publicView?.roomCode
      ? `werewolf_reveal_idx_${publicView.roomCode}_${publicView.gameGeneration ?? 0}`
      : null;

  // Tiến trình chuyền máy một chiều (0 .. totalCount - 1) - chỉ dùng cho Single-Device
  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    if (!revealStorageKey || players.length === 0) return 0;
    try {
      const saved = localStorage.getItem(revealStorageKey);
      if (saved !== null) {
        const idx = Number.parseInt(saved, 10);
        if (Number.isInteger(idx) && idx >= 0 && idx < players.length) {
          return idx;
        }
      }
    } catch {
      // ignore storage errors
    }
    return 0;
  });
  const [restoredKey, setRestoredKey] = useState<string | null>(() =>
    revealStorageKey && players.length > 0 ? revealStorageKey : null
  );

  // Khôi phục currentIndex nếu publicView / players tải sau khi mount (Single-Device)
  useEffect(() => {
    if (!isSingleDevice || !revealStorageKey || players.length === 0) return;
    if (restoredKey === revealStorageKey) return;
    try {
      const saved = localStorage.getItem(revealStorageKey);
      if (saved !== null) {
        const idx = Number.parseInt(saved, 10);
        if (Number.isInteger(idx) && idx >= 0 && idx < players.length) {
          setCurrentIndex(idx);
        } else {
          setCurrentIndex(0);
          setIsConfirmedReady(false);
          setHasViewed(false);
          setIsHolding(false);
        }
      } else {
        setCurrentIndex(0);
        setIsConfirmedReady(false);
        setHasViewed(false);
        setIsHolding(false);
      }
    } catch {
      // ignore storage errors
    }
    setRestoredKey(revealStorageKey);
  }, [revealStorageKey, players.length, restoredKey]);

  // Lưu currentIndex vào localStorage khi thay đổi (Single-Device)
  useEffect(() => {
    if (!isSingleDevice || !revealStorageKey || restoredKey !== revealStorageKey) return;
    try {
      localStorage.setItem(revealStorageKey, String(currentIndex));
    } catch {
      // ignore storage errors
    }
  }, [isSingleDevice, revealStorageKey, currentIndex, restoredKey]);

  // Trạng thái nhấn giữ lá bài để xem vai (Press & Hold)
  const [isHolding, setIsHolding] = useState(false);

  // Bước đệm xác nhận danh tính trước khi mở khóa vùng nhấn giữ (Single-Device)
  const [isConfirmedReady, setIsConfirmedReady] = useState(false);

  // Đã xem vai ít nhất 1 lần trong lượt này -> mở khóa nút chuyền máy / sẵn sàng
  const [hasViewed, setHasViewed] = useState(false);

  // Modal xác nhận kết thúc/huỷ ván sớm & đóng/rời phòng
  const [endGameModalOpen, setEndGameModalOpen] = useState(false);
  const [isEndingGame, setIsEndingGame] = useState(false);
  const [closeRoomModalOpen, setCloseRoomModalOpen] = useState(false);
  const [leaveRoomModalOpen, setLeaveRoomModalOpen] = useState(false);
  const [isRoomActionBusy, setIsRoomActionBusy] = useState(false);
  const [isConfirmingReady, setIsConfirmingReady] = useState(false);
  const [isStartingNight, setIsStartingNight] = useState(false);
  const [multiMenuOpen, setMultiMenuOpen] = useState(false);

  // Âm thanh (Multi-Device)
  const [voiceState, setVoiceState] = useState<VoicePlaybackState>(() =>
    audioController.getVoicePlaybackState()
  );
  const [audioStatus, setAudioStatus] = useState<AudioStatus>(() => audioController.getAudioStatus());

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

  useEffect(() => {
    if (!multiMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMultiMenuOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [multiMenuOpen]);

  // Fallback hiển thị icon nếu ảnh bị lỗi tải
  const [imgLoadError, setImgLoadError] = useState(false);

  // Trạng thái chuyển giao khi bấm nút "Đã nhớ · Chuyền cho..."
  const [handoffStage, setHandoffStage] = useState<HandoffStage>('idle');
  const [actionError, setActionError] = useState<string | null>(null);

  const currentPlayer = players[currentIndex] ?? null;

  const isLastPlayer = totalCount > 0 && currentIndex >= totalCount - 1;
  const nextPlayer = !isLastPlayer ? players[currentIndex + 1] ?? null : null;

  const setLocalActivePlayer = actions.setLocalActivePlayer;

  // Chỉ đồng bộ người chơi active với engine sau khi người chơi xác nhận danh tính (Single-Device)
  useEffect(() => {
    if (!isSingleDevice || !currentPlayer || !isConfirmedReady || handoffStage === 'sealing') return;
    setLocalActivePlayer?.(currentPlayer.id);
  }, [isSingleDevice, currentPlayer?.id, isConfirmedReady, handoffStage, setLocalActivePlayer]);

  // Timers tham chiếu để dọn dẹp khi unmount hoặc huỷ ván
  const timerSealingRef = useRef<number | null>(null);
  const timerEmergingRef = useRef<number | null>(null);
  const holdDelayTimerRef = useRef<number | null>(null);

  const clearHoldDelayTimer = () => {
    if (holdDelayTimerRef.current !== null) {
      window.clearTimeout(holdDelayTimerRef.current);
      holdDelayTimerRef.current = null;
    }
  };

  const clearHandoffTimers = () => {
    if (timerSealingRef.current !== null) {
      window.clearTimeout(timerSealingRef.current);
      timerSealingRef.current = null;
    }
    if (timerEmergingRef.current !== null) {
      window.clearTimeout(timerEmergingRef.current);
      timerEmergingRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearHoldDelayTimer();
      clearHandoffTimers();
    };
  }, []);

  // Tự động úp bài khi cửa sổ mất focus hoặc chuyển tab/ẩn màn hình
  useEffect(() => {
    const handleWindowBlur = () => {
      clearHoldDelayTimer();
      setIsHolding(false);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearHoldDelayTimer();
        setIsHolding(false);
      }
    };

    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Thông tin vai trò của người chơi đang cầm máy (không fallback sang vai khác khi chưa tải xong)
  const rawRoleId = privateView?.roleId?.trim() ?? '';
  const isRoleReady = rawRoleId.length > 0;
  const myRoleId = isRoleReady ? rawRoleId : null;
  const roleImage = myRoleId ? getRoleImage(myRoleId) : undefined;

  useEffect(() => {
    setImgLoadError(false);
  }, [myRoleId, currentIndex]);

  const isPaused = Boolean(publicView?.isPaused);

  // Úp lá bài ngay lập tức khi Host tạm dừng ván đấu
  useEffect(() => {
    if (isPaused) {
      clearHoldDelayTimer();
      setIsHolding(false);
    }
  }, [isPaused]);

  const roleDef = myRoleId
    ? (ROLES_BY_ID[myRoleId] ?? {
        id: myRoleId,
        nameVi: myRoleId,
        nameEn: myRoleId,
        faction: 'VILLAGER' as const,
        shortDesc: 'Vai trò bí mật.',
      })
    : null;

  // Lấy câu mô tả kỹ năng ngắn gọn (1 dòng)
  const conciseDesc = roleDef ? roleDef.shortDesc.split('.')[0] + '.' : '';
  const isCardLocked = isSingleDevice
    ? handoffStage !== 'idle' || !isConfirmedReady || !isRoleReady
    : !isRoleReady || isPaused;

  // =========================================================================
  // THAO TÁC NHẤN GIỮ (PRESS & HOLD TO REVEAL — TỐI THIỂU 250ms)
  // Giữ >= 250ms -> Lật lên xem vai; Thả tay -> Tự động úp bài lại
  // =========================================================================
  const startHoldWithDelay = () => {
    if (isCardLocked) return;
    clearHoldDelayTimer();
    holdDelayTimerRef.current = window.setTimeout(() => {
      holdDelayTimerRef.current = null;
      setIsHolding(true);
      setHasViewed(true);
    }, 250);
  };

  const stopHold = () => {
    clearHoldDelayTimer();
    setIsHolding(false);
  };

  const handleHoldStart = (e: React.PointerEvent) => {
    // Chỉ nhận chuột trái hoặc cảm ứng
    if (e.button !== undefined && e.button !== 0) return;
    startHoldWithDelay();
  };

  const handleHoldEnd = () => {
    stopHold();
  };

  const handleConfirmReady = () => {
    if (handoffStage !== 'idle') return;
    setActionError(null);
    setIsConfirmedReady(true);
  };

  // =========================================================================
  // NÚT DUY NHẤT ĐỂ CHUYỂN NGƯỜI ("Đã nhớ · Chuyền cho..." / "Bắt đầu Đêm 1")
  // =========================================================================
  const handlePassOrStartNight = () => {
    if (
      publicView?.phase !== 'FIRST_NIGHT_SETUP' ||
      handoffStage !== 'idle' ||
      !hasViewed ||
      isHolding
    ) {
      return;
    }

    setActionError(null);

    if (isLastPlayer) {
      // Mở khóa Web Audio ngay trong user gesture cuối cùng trước khi vào Đêm 1
      void audioController.unlockAudio();
    }

    // Úp bài và chìm mờ vào bóng tối (350ms)
    stopHold();
    clearHandoffTimers();
    setHandoffStage('sealing');

    timerSealingRef.current = window.setTimeout(async () => {
      timerSealingRef.current = null;
      if (isLastPlayer) {
        // Tất cả đã xem xong -> Bắt đầu Đêm 1
        try {
          if (actions.startFirstNight) {
            await actions.startFirstNight();
          }
          if (revealStorageKey) {
            try {
              localStorage.removeItem(revealStorageKey);
            } catch {
              // ignore storage errors
            }
          }
        } catch (err: unknown) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Không thể bắt đầu Đêm 1. Vui lòng thử lại.';
          setActionError(message);
          setHandoffStage('idle');
        }
      } else {
        // Chuyển sang người tiếp theo một chiều (chưa gọi setLocalActivePlayer cho tới khi người mới xác nhận)
        const nextIdx = currentIndex + 1;
        setCurrentIndex(nextIdx);
        setIsConfirmedReady(false);
        setHasViewed(false); // Reset để người tiếp theo bắt buộc phải xác nhận & nhấn giữ xem vai
        setHandoffStage('emerging');

        timerEmergingRef.current = window.setTimeout(() => {
          timerEmergingRef.current = null;
          setHandoffStage('idle');
        }, 320);
      }
    }, 350);
  };

  const errorMessage = actionError ?? state.error?.message ?? null;
  const canMountRole = isSingleDevice
    ? isConfirmedReady && handoffStage !== 'sealing'
    : isRoleReady;

  const roleRevealProgress = publicView?.roleRevealProgress;
  const confirmedIds = new Set(roleRevealProgress?.confirmedPlayerIds ?? []);
  const confirmedCount = roleRevealProgress?.confirmedCount ?? confirmedIds.size;
  const progressTotalCount = roleRevealProgress?.totalCount ?? totalCount;
  const isMeConfirmed = Boolean(state.playerId && confirmedIds.has(state.playerId));
  const myPlayer = players.find((p) => p.id === state.playerId) ?? null;

  const handleConfirmMultiRoleReveal = async () => {
    if (isConfirmingReady || isMeConfirmed) return;
    void audioController.unlockAudio();
    setActionError(null);
    setIsConfirmingReady(true);
    try {
      await actions.confirmRoleReveal();
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể xác nhận sẵn sàng. Vui lòng thử lại.';
      setActionError(message);
    } finally {
      setIsConfirmingReady(false);
    }
  };

  const handleMultiStartFirstNight = async () => {
    if (isStartingNight) return;
    void audioController.unlockAudio();
    setActionError(null);
    setIsStartingNight(true);
    try {
      await actions.startFirstNight();
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể bắt đầu Đêm 1 ngay lúc này. Vui lòng thử lại.';
      setActionError(message);
    } finally {
      setIsStartingNight(false);
    }
  };

  const handleHostCloseRoom = async () => {
    if (isRoomActionBusy) return;
    setActionError(null);
    setIsRoomActionBusy(true);
    try {
      await actions.hostCloseRoom();
      setCloseRoomModalOpen(false);
      onNavigate?.('home');
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể đóng phòng lúc này. Vui lòng thử lại.';
      setActionError(message);
      setCloseRoomModalOpen(false);
    } finally {
      setIsRoomActionBusy(false);
    }
  };

  const handlePlayerLeaveRoom = async () => {
    if (isRoomActionBusy) return;
    setActionError(null);
    setIsRoomActionBusy(true);
    try {
      await actions.leaveRoom();
      setLeaveRoomModalOpen(false);
      onNavigate?.('home');
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể rời phòng lúc này. Vui lòng thử lại.';
      setActionError(message);
      setLeaveRoomModalOpen(false);
    } finally {
      setIsRoomActionBusy(false);
    }
  };

  const openEndGameModal = () => {
    stopHold();
    clearHandoffTimers();
    setHandoffStage('idle');
    setEndGameModalOpen(true);
  };

  const renderEndGameModal = () => (
    <QuickEndGameModal
      isOpen={endGameModalOpen}
      onClose={() => {
        if (!isEndingGame) setEndGameModalOpen(false);
      }}
      isBusy={isEndingGame}
      onCloseRoom={
        !isSingleDevice && state.isHost
          ? () => {
              setEndGameModalOpen(false);
              setCloseRoomModalOpen(true);
            }
          : undefined
      }
      onRevealAndEnd={async () => {
        if (isEndingGame || !actions.endGameToSummary) return;
        clearHandoffTimers();
        setActionError(null);
        setIsEndingGame(true);
        try {
          await actions.endGameToSummary();
          setEndGameModalOpen(false);
        } catch (err: unknown) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Không thể kết thúc ván chơi. Vui lòng thử lại.';
          setActionError(message);
          setHandoffStage('idle');
          setEndGameModalOpen(false);
        } finally {
          setIsEndingGame(false);
        }
      }}
      onAbortToLobby={async () => {
        if (isEndingGame || !actions.abortGameToLobby) return;
        clearHandoffTimers();
        setActionError(null);
        setIsEndingGame(true);
        try {
          await actions.abortGameToLobby();
          setEndGameModalOpen(false);
        } catch (err: unknown) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Không thể huỷ ván về sảnh. Vui lòng thử lại.';
          setActionError(message);
          setHandoffStage('idle');
          setEndGameModalOpen(false);
        } finally {
          setIsEndingGame(false);
        }
      }}
    />
  );

  if (!publicView || totalCount === 0 || (isSingleDevice && !currentPlayer)) {
    return (
      <main
        className="ritual-screen"
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Xem vai bí mật"
      >
        <div className="ritual-ambient-glow" aria-hidden="true" />
        <header className="ritual-top-bar">
          <span aria-hidden="true" />
          <div className="ritual-progress" aria-hidden="true">
            0 / 0
          </div>
          {publicView && state.isHost ? (
            <button
              type="button"
              className="ritual-abort-btn"
              onClick={openEndGameModal}
            >
              Huỷ ván
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
        </header>

        <div className="ritual-center-container">
          <div className="ritual-empty-state" role="status">
            <p className="ritual-empty-title">
              {!publicView ? 'Đang tải thông tin phòng chơi...' : 'Chưa có người chơi trong ván này.'}
            </p>
            {errorMessage && (
              <p className="ritual-error-banner" role="alert">
                {errorMessage}
              </p>
            )}
            {onNavigate && (
              <button
                type="button"
                className="ritual-pass-btn"
                onClick={() => onNavigate('lobby')}
              >
                Quay lại sảnh
              </button>
            )}
          </div>
        </div>

        <div className="ritual-bottom-area" />
        {renderEndGameModal()}
      </main>
    );
  }

  // =========================================================================
  // MULTI-DEVICE: CENTER_BOARD HOST VIEW (Bảo mật tuyệt đối, không hiển thị vai trò)
  // =========================================================================
  if (isCenterBoardHost) {
    const remainingToReady = Math.max(0, progressTotalCount - confirmedCount);
    return (
      <main
        className="ritual-screen ritual-multi-screen"
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Bảng điều phối phát vai"
      >
        <div className="ritual-ambient-glow" aria-hidden="true" />

        <header className="ritual-multi-topbar">
          <div className="ritual-multi-topbar-left">
            <button
              type="button"
              className={`ritual-pause-btn ${isPaused ? 'is-paused' : ''}`}
              aria-pressed={isPaused}
              aria-label={isPaused ? 'Tiếp tục ván đấu' : 'Tạm dừng ván đấu'}
              onClick={() => {
                setActionError(null);
                const op = isPaused ? actions.hostResume() : actions.hostPause();
                void op.catch((err: unknown) => {
                  setActionError(
                    err instanceof Error && err.message
                      ? err.message
                      : 'Không thể tạm dừng hoặc tiếp tục lúc này.'
                  );
                });
              }}
            >
              <GameIcon name={isPaused ? 'play' : 'pause'} size={13} />
              <span>{isPaused ? 'Tiếp tục' : 'Tạm dừng'}</span>
            </button>

            <button
              type="button"
              className={`ritual-voice-btn ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
              aria-pressed={voiceState.isVoiceMuted}
              onClick={() => {
                void audioController.unlockAudio();
                audioController.toggleVoiceMute();
              }}
            >
              <GameIcon name={voiceState.isVoiceMuted ? 'micOff' : 'mic'} size={13} />
              <span>{voiceState.isVoiceMuted ? 'Giọng: TẮT' : 'Giọng: BẬT'}</span>
            </button>

            <SpeakerAmplifierControl variant="compact" />
          </div>

          <div className="ritual-menu-wrapper">
            <button
              type="button"
              className="ritual-menu-trigger"
              aria-label="Tùy chọn quản trò"
              aria-expanded={multiMenuOpen}
              aria-haspopup="menu"
              onClick={() => setMultiMenuOpen((prev) => !prev)}
            >
              ⋮
            </button>
            {multiMenuOpen && (
              <>
                <button
                  type="button"
                  className="ritual-menu-backdrop"
                  aria-label="Đóng tùy chọn"
                  onClick={() => setMultiMenuOpen(false)}
                />
                <div className="ritual-menu-popover" role="menu" aria-label="Tùy chọn quản trò">
                  <div className="ritual-menu-head">
                    <span>Tùy chọn quản trò</span>
                    <button
                      type="button"
                      className="ritual-menu-close"
                      aria-label="Đóng"
                      onClick={() => setMultiMenuOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className="ritual-menu-item"
                    onClick={() => {
                      setMultiMenuOpen(false);
                      openEndGameModal();
                    }}
                  >
                    Kết thúc ván...
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="ritual-menu-item is-danger"
                    onClick={() => {
                      setMultiMenuOpen(false);
                      setCloseRoomModalOpen(true);
                    }}
                  >
                    Đóng phòng cho tất cả...
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        <div className="ritual-center-container">
          <section className="ritual-center-board-card" aria-label="Tiến độ xem vai của người chơi">
            <div className="ritual-board-eyebrow">BẢNG TRUNG TÂM · PHÒNG #{publicView.roomCode}</div>
            <h1 className="ritual-board-title">
              {confirmedCount} / {progressTotalCount} người chơi đã sẵn sàng
            </h1>
            <p className="ritual-board-subtitle">
              Người chơi tự xem vai trên thiết bị riêng. Khi đủ người hoặc sẵn sàng, bấm bắt đầu Đêm 1.
            </p>

            <ul className="ritual-readiness-list">
              {players.map((p) => {
                const statusInfo = p.leftRoom
                  ? { label: 'Đã rời phòng', className: 'is-left' }
                  : !p.isConnected
                  ? { label: 'Mất kết nối', className: 'is-offline' }
                  : confirmedIds.has(p.id)
                  ? { label: 'Đã sẵn sàng', className: 'is-ready' }
                  : { label: 'Đang xem vai', className: 'is-pending' };
                return (
                  <li key={p.id} className="ritual-readiness-row">
                    <span className="ritual-readiness-name">
                      <span className="ritual-readiness-seat">#{String(p.seatIndex).padStart(2, '0')}</span>
                      <span>{p.name}</span>
                    </span>
                    <span className={`ritual-status-pill ${statusInfo.className}`}>
                      {statusInfo.label}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <div className="ritual-bottom-area">
          {errorMessage && (
            <div className="ritual-error-banner" role="alert">
              {errorMessage}
            </div>
          )}
          <button
            type="button"
            className="ritual-pass-btn is-final"
            disabled={isStartingNight || remainingToReady > 0}
            onClick={() => void handleMultiStartFirstNight()}
          >
            {isStartingNight
              ? 'Đang bắt đầu Đêm 1...'
              : remainingToReady > 0
                ? `Chờ đủ người xác nhận (${confirmedCount}/${progressTotalCount})`
                : 'Bắt đầu Đêm 1 ngay'}
          </button>
          {remainingToReady > 0 && (
            <div className="ritual-bottom-hint">
              Còn {remainingToReady} người chơi chưa xác nhận đã xem vai. Đêm 1 sẽ tự bắt đầu khi đủ 100%.
            </div>
          )}
        </div>

        {renderEndGameModal()}
        <LeaveOrCloseRoomModal
          isOpen={closeRoomModalOpen}
          variant="host-close"
          isInActiveMatch={true}
          isBusy={isRoomActionBusy}
          onClose={() => {
            if (!isRoomActionBusy) setCloseRoomModalOpen(false);
          }}
          onSwitchToEndGame={() => {
            setCloseRoomModalOpen(false);
            openEndGameModal();
          }}
          onConfirm={handleHostCloseRoom}
        />
        <GamePausedOverlay
          isPaused={isPaused}
          isHost={state.isHost}
          onResume={actions.hostResume}
          phaseLabel="Phát vai"
        />
      </main>
    );
  }

  // =========================================================================
  // MULTI-DEVICE: PLAYER & PLAYER_HOST VIEW
  // =========================================================================
  if (!isSingleDevice) {
    const remainingToReady = Math.max(0, progressTotalCount - confirmedCount);
    const displayName = myPlayer?.name ?? 'Bạn';

    return (
      <main
        className="ritual-screen ritual-multi-screen"
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Xem vai bí mật"
      >
        <div className="ritual-ambient-glow" aria-hidden="true" />

        {isPlayerHost && <CompactHostControlBar onNavigate={onNavigate} />}

        <header className="ritual-multi-topbar">
          {!isPlayerHost ? (
            <div className="ritual-multi-topbar-left">
              <button
                type="button"
                className={`ritual-voice-btn ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
                aria-pressed={voiceState.isVoiceMuted}
                onClick={() => {
                  void audioController.unlockAudio();
                  audioController.toggleVoiceMute();
                }}
              >
                <GameIcon name={voiceState.isVoiceMuted ? 'micOff' : 'mic'} size={13} />
                <span>{voiceState.isVoiceMuted ? 'Giọng: TẮT' : 'Giọng: BẬT'}</span>
              </button>

              {!voiceState.isVoiceMuted && audioStatus !== 'unlocked' && (
                <button
                  type="button"
                  className="ritual-unblock-btn"
                  onClick={() => {
                    void audioController.unlockAudio();
                  }}
                >
                  Bật loa
                </button>
              )}
            </div>
          ) : (
            <span aria-hidden="true" />
          )}

          <div className="ritual-progress-pill" role="status">
            {confirmedCount} / {progressTotalCount} sẵn sàng
          </div>

          {!isPlayerHost ? (
            <div className="ritual-menu-wrapper">
              <button
                type="button"
                className="ritual-menu-trigger"
                aria-label="Tùy chọn người chơi"
                aria-expanded={multiMenuOpen}
                aria-haspopup="menu"
                onClick={() => setMultiMenuOpen((prev) => !prev)}
              >
                ⋮
              </button>
              {multiMenuOpen && (
                <>
                  <button
                    type="button"
                    className="ritual-menu-backdrop"
                    aria-label="Đóng tùy chọn"
                    onClick={() => setMultiMenuOpen(false)}
                  />
                  <div className="ritual-menu-popover" role="menu" aria-label="Tùy chọn người chơi">
                    <div className="ritual-menu-head">
                      <span>Tùy chọn</span>
                      <button
                        type="button"
                        className="ritual-menu-close"
                        aria-label="Đóng"
                        onClick={() => setMultiMenuOpen(false)}
                      >
                        ×
                      </button>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      className="ritual-menu-item is-danger"
                      onClick={() => {
                        setMultiMenuOpen(false);
                        setLeaveRoomModalOpen(true);
                      }}
                    >
                      Rời phòng...
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <span aria-hidden="true" />
          )}
        </header>

        <div className="ritual-center-container">
          <div className="ritual-recipient-name">{displayName}</div>

          <button
            type="button"
            className={`ritual-card-stage ${isHolding ? 'is-holding' : ''} ${isCardLocked ? 'is-locked' : ''}`}
            disabled={isCardLocked}
            onPointerDown={handleHoldStart}
            onPointerUp={handleHoldEnd}
            onPointerLeave={handleHoldEnd}
            onPointerCancel={handleHoldEnd}
            onBlur={handleHoldEnd}
            onKeyDown={(e) => {
              if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !isCardLocked) {
                e.preventDefault();
                if (isHolding) {
                  stopHold();
                } else {
                  clearHoldDelayTimer();
                  setIsHolding(true);
                  setHasViewed(true);
                }
              } else if (e.key === 'Escape' && isHolding) {
                e.preventDefault();
                stopHold();
              }
            }}
            onContextMenu={(e) => e.preventDefault()}
            aria-pressed={isHolding}
            aria-label={
              !isRoleReady
                ? 'Đang chia lá bài'
                : isHolding
                ? `Đang xem vai của ${displayName}. Thả tay hoặc nhấn Enter/Space để úp bài lại.`
                : `Nhấn giữ 250ms hoặc nhấn Enter/Space để xem vai của ${displayName}`
            }
          >
            {canMountRole && roleDef && (
              <span className={`ritual-mist-burst faction-${roleDef.faction} side-${roleDef.faction}`} aria-hidden="true" />
            )}

            <span className="ritual-card-body">
              <span className="ritual-card-face ritual-card-back" aria-hidden={isHolding}>
                <span className="ritual-back-pattern">
                  <span className="ritual-back-corner-top" aria-hidden="true">✦</span>
                  <span className="ritual-back-crest">
                    <span className="ritual-back-emblem" aria-hidden="true">☾</span>
                  </span>
                  <span className="ritual-back-corner-bottom" aria-hidden="true">✦</span>
                </span>
              </span>

              {canMountRole && roleDef && myRoleId && (
                <span
                  className={`ritual-card-face ritual-card-front faction-${roleDef.faction} side-${roleDef.faction} ${roleImage && !imgLoadError ? 'has-art' : ''}`}
                  aria-hidden={!isHolding}
                >
                  <span className="ritual-card-header">
                    <span className="ritual-faction-label">
                      {roleDef.faction === 'WEREWOLF'
                        ? 'PHE MA SÓI'
                        : roleDef.faction === 'THIRD_PARTY'
                        ? 'PHE THỨ BA'
                        : 'PHE DÂN LÀNG'}
                    </span>
                  </span>

                  <span className="ritual-card-art-zone" aria-hidden="true">
                    {roleImage && !imgLoadError ? (
                      <span className="ritual-portrait-frame">
                        <img
                          src={roleImage}
                          alt=""
                          className="ritual-portrait-img"
                          decoding="async"
                          draggable={false}
                          onError={() => setImgLoadError(true)}
                        />
                        <span className="ritual-portrait-fade" />
                      </span>
                    ) : (
                      <span className="ritual-role-icon">
                        <span>{getRoleSymbol(myRoleId, roleDef.faction)}</span>
                      </span>
                    )}
                  </span>

                  <span className="ritual-role-info">
                    <span className="ritual-role-name">{roleDef.nameVi}</span>
                    <span className="ritual-role-desc">{conciseDesc}</span>
                  </span>
                </span>
              )}
            </span>
          </button>
        </div>

        <div className="ritual-bottom-area">
          {errorMessage && (
            <div className="ritual-error-banner" role="alert">
              {errorMessage}
            </div>
          )}

          {!isRoleReady ? (
            <div className="ritual-bottom-hint" role="status">
              Đang chia lá bài...
            </div>
          ) : !isMeConfirmed ? (
            !hasViewed ? (
              <div className="ritual-bottom-hint">
                {isHolding ? 'Thả tay để úp bài lại' : 'Nhấn giữ lá bài để xem vai bí mật của bạn'}
              </div>
            ) : (
              <button
                type="button"
                className="ritual-pass-btn is-final"
                disabled={isConfirmingReady || isHolding}
                onClick={() => void handleConfirmMultiRoleReveal()}
              >
                {isConfirmingReady ? 'Đang xác nhận...' : 'Đã nhớ vai · Sẵn sàng đi ngủ'}
              </button>
            )
          ) : (
            <div className="ritual-confirmed-panel" role="status">
              <div className="ritual-confirmed-badge">
                ✓ Bạn đã sẵn sàng · Đang chờ mọi người...
              </div>
              <div className="ritual-compact-readiness">
                <span className="ritual-compact-count">
                  Tiến độ cả bàn: {confirmedCount} / {progressTotalCount}
                </span>
                <div className="ritual-compact-chips">
                  {players.map((p) => {
                    const chipState = p.leftRoom
                      ? 'is-left'
                      : !p.isConnected
                      ? 'is-offline'
                      : confirmedIds.has(p.id)
                      ? 'is-ready'
                      : 'is-pending';
                    return (
                      <span key={p.id} className={`ritual-player-chip ${chipState}`}>
                        {p.name}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {isPlayerHost && (
            <div className="ritual-host-fallback-wrap">
              <button
                type="button"
                className="ritual-host-fallback-btn"
                disabled={isStartingNight || remainingToReady > 0}
                onClick={() => void handleMultiStartFirstNight()}
              >
                {isStartingNight
                  ? 'Đang bắt đầu Đêm 1...'
                  : remainingToReady > 0
                    ? `Chờ đủ xác nhận (${confirmedCount}/${progressTotalCount})`
                    : 'Bắt đầu Đêm 1 ngay'}
              </button>
              {remainingToReady > 0 && (
                <span className="ritual-host-fallback-note">
                  (Còn {remainingToReady} người chưa xác nhận đã xem vai)
                </span>
              )}
            </div>
          )}
        </div>

        {!isPlayerHost && (
          <LeaveOrCloseRoomModal
            isOpen={leaveRoomModalOpen}
            variant="player"
            isBusy={isRoomActionBusy}
            onClose={() => {
              if (!isRoomActionBusy) setLeaveRoomModalOpen(false);
            }}
            onConfirm={handlePlayerLeaveRoom}
          />
        )}

        <GamePausedOverlay
          isPaused={isPaused}
          isHost={state.isHost}
          onResume={actions.hostResume}
          phaseLabel="Phát vai"
        />
      </main>
    );
  }

  const handoffAnnouncement = isConfirmedReady
    ? `${currentPlayer.name} đã xác nhận sẵn sàng xem vai.`
    : `Lượt ${currentIndex + 1} trên ${totalCount}: Chuyền máy cho ${currentPlayer.name}.`;

  return (
    <main
      className="ritual-screen"
      onContextMenu={(e) => e.preventDefault()}
      aria-label="Xem vai bí mật"
    >
      {/* Quầng sáng mờ ảo ở tâm như ánh trăng/nến */}
      <div className="ritual-ambient-glow" aria-hidden="true" />

      <div className="ritual-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {handoffAnnouncement}
      </div>

      {/* 1. Thanh trên: Nút Tạm dừng góc trái (Host), Tiến độ ở giữa, nút Huỷ ván góc phải */}
      <header className="ritual-top-bar">
        {state.isHost ? (
          <button
            type="button"
            className={`ritual-pause-btn ${isPaused ? 'is-paused' : ''}`}
            aria-pressed={isPaused}
            aria-label={isPaused ? 'Tiếp tục ván đấu' : 'Tạm dừng ván đấu'}
            onClick={() => {
              if (isPaused) {
                void actions.hostResume();
              } else {
                void actions.hostPause();
              }
            }}
          >
            <GameIcon name={isPaused ? 'play' : 'pause'} size={13} />
            <span>{isPaused ? 'Tiếp tục' : 'Tạm dừng'}</span>
          </button>
        ) : (
          <span aria-hidden="true" />
        )}
        <div className="ritual-progress" aria-hidden="true">
          {currentIndex + 1} / {totalCount}
        </div>
        <button
          type="button"
          className="ritual-abort-btn"
          onClick={openEndGameModal}
        >
          Huỷ ván
        </button>
      </header>

      {/* 2. Trung tâm: Tên người nhận + Lá bài 2:3 */}
      <div className="ritual-center-container">
        <div className="ritual-recipient-name">
          {currentPlayer.name}
        </div>

        <button
          type="button"
          className={`ritual-card-stage ${isHolding ? 'is-holding' : ''} ${isCardLocked ? 'is-locked' : ''} handoff-${handoffStage}`}
          disabled={isCardLocked}
          onPointerDown={handleHoldStart}
          onPointerUp={handleHoldEnd}
          onPointerLeave={handleHoldEnd}
          onPointerCancel={handleHoldEnd}
          onBlur={handleHoldEnd}
          onKeyDown={(e) => {
            if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !isCardLocked) {
              e.preventDefault();
              if (isHolding) {
                stopHold();
              } else {
                clearHoldDelayTimer();
                setIsHolding(true);
                setHasViewed(true);
              }
            } else if (e.key === 'Escape' && isHolding) {
              e.preventDefault();
              stopHold();
            }
          }}
          onContextMenu={(e) => e.preventDefault()}
          aria-pressed={isHolding}
          aria-label={
            !isConfirmedReady
              ? `Vui lòng xác nhận bạn là ${currentPlayer.name} trước khi xem vai`
              : !isRoleReady
              ? 'Đang chia lá bài'
              : isHolding
              ? `Đang xem vai của ${currentPlayer.name}. Thả tay hoặc nhấn Enter/Space để úp bài lại.`
              : `Nhấn giữ 250ms hoặc nhấn Enter/Space để xem vai của ${currentPlayer.name}`
          }
        >
          {/* Sương mỏng & bụi sáng bùng lên phía sau thẻ khi đang giữ mở bài */}
          {canMountRole && roleDef && (
            <span className={`ritual-mist-burst faction-${roleDef.faction} side-${roleDef.faction}`} aria-hidden="true" />
          )}

          <span className="ritual-card-body">
            {/* Mặt lưng: Nhung đen huyền bí, viền vàng đồng mảnh (Hiện khi buông tay) */}
            <span className="ritual-card-face ritual-card-back" aria-hidden={isHolding}>
              <span className="ritual-back-pattern">
                <span className="ritual-back-corner-top" aria-hidden="true">✦</span>
                <span className="ritual-back-crest">
                  <span className="ritual-back-emblem" aria-hidden="true">☾</span>
                </span>
                <span className="ritual-back-corner-bottom" aria-hidden="true">✦</span>
              </span>
            </span>

            {/* Mặt trước: Lật mở hiển thị vai trò (Chỉ render khi đã xác nhận danh tính và có roleId thực) */}
            {canMountRole && roleDef && myRoleId && (
              <span
                className={`ritual-card-face ritual-card-front faction-${roleDef.faction} side-${roleDef.faction} ${roleImage && !imgLoadError ? 'has-art' : ''}`}
                aria-hidden={!isHolding}
              >
                {/* 1. Vùng trên (15% chiều cao): Badge phe độc lập, thoáng đãng */}
                <span className="ritual-card-header">
                  <span className="ritual-faction-label">
                    {roleDef.faction === 'WEREWOLF'
                      ? 'PHE MA SÓI'
                      : roleDef.faction === 'THIRD_PARTY'
                      ? 'PHE THỨ BA'
                      : 'PHE DÂN LÀNG'}
                  </span>
                </span>

                {/* 2. Vùng giữa (50%–55% chiều cao): Chân dung nhân vật 75%–80% chiều rộng, đáy mờ dần */}
                <span className="ritual-card-art-zone" aria-hidden="true">
                  {roleImage && !imgLoadError ? (
                    <span className="ritual-portrait-frame">
                      <img
                        src={roleImage}
                        alt=""
                        className="ritual-portrait-img"
                        decoding="async"
                        draggable={false}
                        onError={() => setImgLoadError(true)}
                      />
                      <span className="ritual-portrait-fade" />
                    </span>
                  ) : (
                    <span className="ritual-role-icon">
                      <span>{getRoleSymbol(myRoleId, roleDef.faction)}</span>
                    </span>
                  )}
                </span>

                {/* 3. Vùng dưới (30% chiều cao): Tên vai và mô tả trên nền tối sạch sẽ */}
                <span className="ritual-role-info">
                  <span className="ritual-role-name">{roleDef.nameVi}</span>
                  <span className="ritual-role-desc">{conciseDesc}</span>
                </span>
              </span>
            )}
          </span>
        </button>
      </div>

      {/* 3. Mép dưới: Bước xác nhận / Gợi ý giữ bài / Nút chuyền máy */}
      <div className="ritual-bottom-area">
        {errorMessage && (
          <div className="ritual-error-banner" role="alert">
            {errorMessage}
          </div>
        )}
        {!isConfirmedReady ? (
          <button
            type="button"
            className="ritual-pass-btn"
            onClick={handleConfirmReady}
            disabled={handoffStage !== 'idle'}
          >
            Tôi là {currentPlayer.name} · Sẵn sàng xem vai
          </button>
        ) : !isRoleReady ? (
          <div className="ritual-bottom-hint" role="status">
            Đang chia lá bài...
          </div>
        ) : !hasViewed ? (
          <div className="ritual-bottom-hint">
            {isHolding ? 'Thả tay để úp bài lại' : 'Nhấn giữ lá bài để xem vai'}
          </div>
        ) : (
          <button
            type="button"
            className={`ritual-pass-btn ${isLastPlayer ? 'is-final' : ''}`}
            disabled={!hasViewed || isHolding || handoffStage !== 'idle'}
            onClick={handlePassOrStartNight}
          >
            {isLastPlayer
              ? <>Tất cả đã nhớ vai · Bắt đầu Đêm 1 <GameIcon name="moon" size={14} /></>
              : `Đã nhớ · Chuyền cho ${nextPlayer?.name}`}
          </button>
        )}
      </div>

      {renderEndGameModal()}

      <GamePausedOverlay
        isPaused={isPaused}
        isHost={state.isHost}
        onResume={actions.hostResume}
        phaseLabel="Phát vai"
      />
    </main>
  );
}
