import { useEffect, useState } from 'react';
import { useGameSession } from '../adapters/useGameSession';
import type { ScreenName } from '../navigation';
import {
  audioController,
  type AudioAmplifierState,
  type AudioStatus,
  type VoicePlaybackState,
} from '../audio/audioController';
import { AMPLIFIER_PRESETS } from '../audio/audioAmplifierEffect';
import { generateQrSvgString } from '../utils/qrCodeSvg';
import { formatSeatBadge } from '../utils/formatSeat';
import { isPausablePhase } from '../effects/pauseMachine';
import { GameIcon } from './GameIcons';
import SpeakerAmplifierControl from './SpeakerAmplifierControl';
import QuickEndGameModal from './QuickEndGameModal';
import LeaveOrCloseRoomModal from './LeaveOrCloseRoomModal';
import ReclaimTicketModal from './ReclaimTicketModal';
import type { PlayerId } from '../engine/types';
import './compactHostControlBar.css';

interface CompactHostControlBarProps {
  onNavigate?: (screen: ScreenName) => void;
}

export default function CompactHostControlBar({ onNavigate }: CompactHostControlBarProps) {
  const { state, actions } = useGameSession();
  const [voiceState, setVoiceState] = useState<VoicePlaybackState>(() =>
    audioController.getVoicePlaybackState()
  );
  const [subtitle, setSubtitle] = useState(() => audioController.getCurrentSubtitle());
  const [audioStatus, setAudioStatus] = useState<AudioStatus>(() => audioController.getAudioStatus());
  const [ampState, setAmpState] = useState<AudioAmplifierState>(() =>
    audioController.getAmplifierState()
  );
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [confirmEliminateId, setConfirmEliminateId] = useState<PlayerId | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showEndModal, setShowEndModal] = useState(false);
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [reclaimPickerOpen, setReclaimPickerOpen] = useState(false);
  const [reclaimModalData, setReclaimModalData] = useState<{
    playerName: string;
    reclaimUrl: string;
  } | null>(null);
  const [issuingReclaimId, setIssuingReclaimId] = useState<PlayerId | null>(null);
  const [isLifecycleBusy, setIsLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);

  useEffect(() => {
    const unsubSub = audioController.subscribeSubtitle((sub) => {
      setSubtitle(sub);
    });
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
      unsubSub();
      unsubStatus();
      unsubVoice();
      unsubAmp();
    };
  }, []);

  useEffect(() => {
    if (!emergencyOpen && !moreMenuOpen && !reclaimPickerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmEliminateId(null);
        setEmergencyOpen(false);
        setMoreMenuOpen(false);
        setReclaimPickerOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [emergencyOpen, moreMenuOpen, reclaimPickerOpen]);

  const handleToggleVoiceMute = () => {
    audioController.toggleVoiceMute();
  };

  const isMultiDevice = state.deviceMode !== 'SINGLE_DEVICE';
  const isPaused = state.publicView?.isPaused ?? false;
  const phase = state.publicView?.phase;
  const isNightPhase = phase === 'NIGHT';
  const canPausePhase = isPausablePhase(phase);
  const isInActiveMatch = Boolean(phase && phase !== 'LOBBY' && phase !== 'GAME_OVER');
  const isTimedDayPhase =
    phase === 'DAY_DISCUSS' || phase === 'DAY_RUNOFF' || phase === 'DAY_MAYOR_ELECTION';
  const extensionsUsed = state.publicView?.extensionsUsed ?? 0;
  const publicViewWithHost = state.publicView as
    | (typeof state.publicView & { isHostPlayer?: boolean; hostPlayerId?: string | null })
    | null;
  const isHostPlayer =
    state.hostMode === 'PLAYER_HOST' ||
    Boolean(state.hostView?.isHostPlayer) ||
    Boolean(publicViewWithHost?.isHostPlayer);
  const myPlayerId = state.playerId || state.privateView?.playerId || null;
  const authoritativeHostPlayerId =
    publicViewWithHost?.hostPlayerId ?? state.hostView?.hostPlayerId ?? null;
  const livingPlayers = state.publicView?.players.filter((p) => p.isAlive) ?? [];
  const eliminatablePlayers = isHostPlayer
    ? livingPlayers.filter((p) =>
        authoritativeHostPlayerId ? p.id !== authoritativeHostPlayerId : p.id !== myPlayerId
      )
    : livingPlayers;
  const reclaimablePlayers = [...(state.publicView?.players ?? [])]
    .filter((p) =>
      isHostPlayer
        ? authoritativeHostPlayerId
          ? p.id !== authoritativeHostPlayerId
          : p.id !== myPlayerId
        : true
    )
    .sort((a, b) => {
      if (a.isConnected !== b.isConnected) {
        return a.isConnected ? 1 : -1;
      }
      return a.seatIndex - b.seatIndex;
    });

  const handleIssueReclaim = async (playerId: PlayerId, playerName: string) => {
    if (issuingReclaimId) return;
    setIssuingReclaimId(playerId);
    setLifecycleError(null);
    try {
      const result = await actions.issueReclaimTicket?.(playerId);
      if (!result?.ticket) {
        throw new Error('Không thể tạo link vào lại ghế lúc này.');
      }
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const code = state.roomCode || state.publicView?.roomCode || '';
      setReclaimPickerOpen(false);
      setReclaimModalData({
        playerName,
        reclaimUrl: `${origin}/?room=${code}&reclaim=${encodeURIComponent(result.ticket)}`,
      });
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể cấp link vào lại ghế lúc này.'));
    } finally {
      setIssuingReclaimId(null);
    }
  };

  const toErrorMessage = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;

  const handleTogglePause = async () => {
    if (isLifecycleBusy) return;
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      if (isPaused) {
        await actions.hostResume();
      } else {
        await actions.hostPause();
      }
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể thay đổi trạng thái tạm dừng.'));
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleExtendTime = async () => {
    if (isLifecycleBusy) return;
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      await actions.hostExtendTime();
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể gia hạn thời gian.'));
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleUnlockVote = async () => {
    if (isLifecycleBusy) return;
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      await actions.hostUnlockVote();
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể mở khóa bỏ phiếu.'));
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const reactionsDisabled = Boolean(state.publicView?.reactionsDisabled);

  const handleToggleReactionsEnabled = async () => {
    if (isLifecycleBusy) return;
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      await actions.hostSetReactionsEnabled?.(reactionsDisabled);
    } catch (err: unknown) {
      setLifecycleError(
        toErrorMessage(err, 'Không thể thay đổi trạng thái phản ứng vui lúc này.')
      );
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleEmergencyEliminate = async (targetId: PlayerId) => {
    if (confirmEliminateId !== targetId) {
      setConfirmEliminateId(targetId);
      return;
    }
    if (isLifecycleBusy) return;
    setConfirmEliminateId(null);
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      await actions.hostEmergencyEliminate(targetId);
      setEmergencyOpen(false);
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể trục xuất người chơi lúc này.'));
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleEndGameToSummary = async () => {
    if (isLifecycleBusy) return;
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      await actions.endGameToSummary();
      setShowEndModal(false);
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể kết thúc ván đấu. Vui lòng thử lại.'));
      setShowEndModal(false);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleAbortGameToLobby = async () => {
    if (isLifecycleBusy) return;
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      await actions.abortGameToLobby();
      setShowEndModal(false);
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể đưa bàn về Phòng chờ. Vui lòng thử lại.'));
      setShowEndModal(false);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleConfirmCloseRoom = async () => {
    if (isLifecycleBusy) return;
    setLifecycleError(null);
    setIsLifecycleBusy(true);
    try {
      await actions.hostCloseRoom();
      setShowCloseModal(false);
      onNavigate?.('home');
    } catch (err: unknown) {
      setLifecycleError(toErrorMessage(err, 'Không thể đóng phòng lúc này. Vui lòng thử lại.'));
      setShowCloseModal(false);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  return (
    <aside
      className={`compact-host-bar ${isNightPhase ? 'is-night-stealth' : ''}`}
      aria-label="Thanh điều khiển Quản trò"
    >
      <div className="compact-host-inner">
        {/* Tag Host Badge */}
        <div className="compact-host-badge" title={`Bạn là Quản trò kiêm Người chơi · Bàn #${state.roomCode}`}>
          <span className="compact-host-dot" aria-hidden="true" />
          <span>HOST</span>
          {state.roomCode && <span className="compact-host-room">#{state.roomCode}</span>}
        </div>

        {/* Dynamic Subtitle / Announcement Bar */}
        <div className="compact-host-subtitle" aria-live="polite">
          {subtitle ? (
            <span className="subtitle-text">
              <span className="subtitle-icon" aria-hidden="true"><GameIcon name="megaphone" size={14} /></span>
              {subtitle}
            </span>
          ) : (
            <span className="subtitle-placeholder">Bàn #{state.roomCode} · Quản trò sẵn sàng</span>
          )}
        </div>

        {/* Action Controls */}
        <div className="compact-host-actions">
          {/* Nút phục hồi khi Autoplay bị chặn */}
          {audioStatus !== 'unlocked' && (
            <button
              type="button"
              className="compact-btn compact-btn-unblock"
              onClick={() => {
                void audioController.unlockAudio();
              }}
              title="Trình duyệt đang chặn âm thanh · Bấm để kích hoạt loa"
              aria-label="Kích hoạt loa Quản trò"
            >
              <span className="unblock-pulse-dot" aria-hidden="true" />
              <span>Bật loa</span>
            </button>
          )}

          {/* Tắt riêng giọng đọc Quản trò (giữ BGM & chuông) */}
          <button
            type="button"
            className={`compact-btn compact-btn-voice ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
            onClick={handleToggleVoiceMute}
            aria-pressed={voiceState.isVoiceMuted}
            title={
              voiceState.isVoiceMuted
                ? 'Đang tắt giọng đọc Quản trò (giữ BGM & chuông) · Bấm để bật lại'
                : 'Tắt riêng giọng đọc Quản trò (giữ BGM & chuông)'
            }
            aria-label={voiceState.isVoiceMuted ? 'Bật giọng đọc Quản trò' : 'Tắt giọng đọc Quản trò'}
          >
            <span aria-hidden="true">
              <GameIcon name={voiceState.isVoiceMuted ? 'micOff' : 'mic'} size={14} />
            </span>
            <span className="compact-voice-label">
              {voiceState.isVoiceMuted ? 'Giọng: TẮT' : 'Giọng: BẬT'}
            </span>
          </button>

          {/* Loa & khuếch đại giọng Quản trò (Desktop) */}
          <div className="compact-desktop-only">
            <SpeakerAmplifierControl variant="compact" allowTestSample={!isNightPhase} />
          </div>

          {/* Pause / Resume (khả dụng ở mọi pha đang chơi) */}
          {canPausePhase && (
            <button
              type="button"
              className={`compact-btn compact-btn-pause ${isPaused ? 'is-paused' : ''}`}
              disabled={isLifecycleBusy}
              onClick={() => void handleTogglePause()}
              title={isPaused ? 'Tiếp tục ván đấu' : 'Tạm dừng ván đấu'}
              aria-label={isPaused ? 'Tiếp tục' : 'Tạm dừng'}
            >
              <span aria-hidden="true"><GameIcon name={isPaused ? 'play' : 'pause'} size={14} /></span>
            </button>
          )}

          {/* +30s Gia hạn (tối đa 2 lần ban ngày) */}
          {isTimedDayPhase && extensionsUsed < 2 && (
            <button
              type="button"
              className="compact-btn compact-btn-extend compact-desktop-only"
              disabled={isLifecycleBusy}
              onClick={() => void handleExtendTime()}
              title={`Gia hạn +30 giây (đã dùng ${extensionsUsed}/2 lần)`}
              aria-label="Gia hạn 30 giây"
            >
              <span>+30s</span>
            </button>
          )}

          {/* Mở khóa vote ngay (khi đang khóa 60s đầu) */}
          {phase === 'DAY_DISCUSS' && state.publicView?.voteLocked && (
            <button
              type="button"
              className="compact-btn compact-btn-extend compact-desktop-only"
              disabled={isLifecycleBusy}
              onClick={() => void handleUnlockVote()}
              title="Mở khóa hòm phiếu ngay lập tức"
              aria-label="Mở vote ngay"
            >
              <span><GameIcon name="unlock" size={14} /> Vote ngay</span>
            </button>
          )}

          {/* Mở nhanh mã QR (Multi-device) */}
          {isMultiDevice && (
            <button
              type="button"
              className="compact-btn compact-btn-qr compact-desktop-only"
              onClick={() => {
                setEmergencyOpen(false);
                setMoreMenuOpen(false);
                setQrOpen((prev) => !prev);
              }}
              title="Mở nhanh mã QR mời vào bàn"
              aria-label="Mở mã QR"
            >
              <span aria-hidden="true">▦</span>
            </button>
          )}

          {/* Trục xuất khẩn cấp (Desktop trigger; Mobile dùng trong bottom sheet ⋮) */}
          <div className="compact-emergency-wrapper">
            <button
              type="button"
              className="compact-btn compact-btn-emergency compact-desktop-only"
              onClick={() => {
                setConfirmEliminateId(null);
                setMoreMenuOpen(false);
                setQrOpen(false);
                setEmergencyOpen((prev) => !prev);
              }}
              title="Menu trục xuất người chơi rời bàn khẩn cấp"
              aria-label="Trục xuất khẩn cấp"
            >
              <span aria-hidden="true"><GameIcon name="alert" size={14} /></span>
            </button>

            {emergencyOpen && (
              <>
                <button
                  type="button"
                  className="compact-emergency-backdrop"
                  aria-label="Đóng bảng loại khẩn cấp"
                  onClick={() => {
                    setConfirmEliminateId(null);
                    setEmergencyOpen(false);
                  }}
                />
                <div className="compact-emergency-menu" role="dialog" aria-label="Chọn người trục xuất">
                  <div className="emergency-menu-head">
                    <span>Trục xuất khẩn cấp</span>
                    <button
                      type="button"
                      className="emergency-close"
                      onClick={() => {
                        setConfirmEliminateId(null);
                        setEmergencyOpen(false);
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <div className="emergency-player-list">
                    {eliminatablePlayers.map((p) => {
                      const isConfirming = confirmEliminateId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`emergency-player-item ${isConfirming ? 'is-confirming' : ''}`}
                          onClick={() => void handleEmergencyEliminate(p.id)}
                        >
                          <span>#{p.seatIndex} {p.name}</span>
                          <span className="danger-text">
                            {isConfirming ? 'Xác nhận loại?' : 'Loại'}
                          </span>
                        </button>
                      );
                    })}
                    {eliminatablePlayers.length === 0 && (
                      <span className="emergency-empty">Không có người chơi khác để loại</span>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Menu ⋮ Tùy chọn quản trò */}
          <div className="compact-more-wrapper">
            <button
              type="button"
              className="compact-btn compact-btn-more"
              aria-label={audioStatus !== 'unlocked' ? 'Tùy chọn quản trò (cần bật loa)' : 'Tùy chọn quản trò'}
              title="Tùy chọn quản trò"
              aria-expanded={moreMenuOpen}
              aria-haspopup="menu"
              onClick={() => {
                setEmergencyOpen(false);
                setConfirmEliminateId(null);
                setQrOpen(false);
                setMoreMenuOpen((prev) => !prev);
              }}
            >
              <span aria-hidden="true">⋮</span>
              {audioStatus !== 'unlocked' && (
                <span className="compact-more-attention-dot" aria-hidden="true" />
              )}
            </button>

            {moreMenuOpen && (
              <>
                <button
                  type="button"
                  className="compact-more-backdrop"
                  aria-label="Đóng tùy chọn quản trò"
                  onClick={() => setMoreMenuOpen(false)}
                />
                <div className="compact-more-menu" role="menu" aria-label="Tùy chọn quản trò">
                  <div className="compact-more-head">
                    <span>Tùy chọn quản trò · #{state.roomCode}</span>
                    <button
                      type="button"
                      className="compact-more-close"
                      aria-label="Đóng menu"
                      onClick={() => setMoreMenuOpen(false)}
                    >
                      ×
                    </button>
                  </div>

                  {/* Phụ đề / trạng thái hiện tại */}
                  <div className="compact-more-status" aria-live="polite">
                    <GameIcon name="megaphone" size={14} />
                    <span>{subtitle || `Bàn #${state.roomCode} · Quản trò sẵn sàng`}</span>
                  </div>

                  {/* Âm thanh & khuếch đại loa 100%-350% */}
                  <div className="compact-more-section">
                    {audioStatus !== 'unlocked' && (
                      <button
                        type="button"
                        role="menuitem"
                        className="compact-more-item is-attention"
                        onClick={() => {
                          void audioController.unlockAudio();
                        }}
                      >
                        <GameIcon name="volumeOn" size={14} /> Bật loa (Trình duyệt đang chặn)
                      </button>
                    )}

                    <div className="compact-more-amp-block">
                      <div className="compact-more-amp-head">
                        <span>Khuếch đại loa: {ampState.isMuted ? 'TẮT' : `${ampState.levelPercent}%`}</span>
                        <button
                          type="button"
                          className={`compact-more-amp-mute ${ampState.isMuted ? 'is-muted' : ''}`}
                          onClick={() => {
                            void audioController.unlockAudio();
                            audioController.toggleMute();
                          }}
                        >
                          {ampState.isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
                        </button>
                      </div>
                      <div className="compact-more-amp-presets" role="group" aria-label="Mức khuếch đại loa">
                        {AMPLIFIER_PRESETS.map((preset) => {
                          const isSelected = !ampState.isMuted && ampState.levelPercent === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              className={`compact-more-amp-btn ${isSelected ? 'is-selected' : ''}`}
                              aria-pressed={isSelected}
                              onClick={() => {
                                void audioController.unlockAudio();
                                audioController.setVoiceAmplifierLevel(preset);
                              }}
                            >
                              {preset}%
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Điều khiển ván đấu & QR */}
                  <div className="compact-more-section">
                    {canPausePhase && (
                      <button
                        type="button"
                        role="menuitem"
                        className="compact-more-item"
                        disabled={isLifecycleBusy}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          void handleTogglePause();
                        }}
                      >
                        {isPaused ? 'Tiếp tục ván đấu' : 'Tạm dừng ván đấu'}
                      </button>
                    )}
                    {isTimedDayPhase && extensionsUsed < 2 && (
                      <button
                        type="button"
                        role="menuitem"
                        className="compact-more-item"
                        disabled={isLifecycleBusy}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          void handleExtendTime();
                        }}
                      >
                        +30s Gia hạn thời gian ({extensionsUsed}/2)
                      </button>
                    )}
                    {phase === 'DAY_DISCUSS' && state.publicView?.voteLocked && (
                      <button
                        type="button"
                        role="menuitem"
                        className="compact-more-item"
                        disabled={isLifecycleBusy}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          void handleUnlockVote();
                        }}
                      >
                        <GameIcon name="unlock" size={14} /> Mở phiếu sớm
                      </button>
                    )}
                    {isMultiDevice && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          className="compact-more-item"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            setQrOpen(true);
                          }}
                        >
                          ▦ Mã QR mời vào bàn
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="compact-more-item"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            setLifecycleError(null);
                            setReclaimPickerOpen(true);
                          }}
                        >
                          <GameIcon name="link" size={14} /> Cấp link vào lại ghế...
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={`compact-more-item ${reactionsDisabled ? 'is-warning' : ''}`}
                          disabled={isLifecycleBusy}
                          onClick={() => {
                            setMoreMenuOpen(false);
                            void handleToggleReactionsEnabled();
                          }}
                        >
                          <span aria-hidden="true">{reactionsDisabled ? '😀' : '🔇'}</span>
                          <span>{reactionsDisabled ? 'Bật phản ứng vui' : 'Tắt phản ứng vui'}</span>
                        </button>
                      </>
                    )}
                  </div>

                  {/* Vùng cảnh báo riêng */}
                  <div className="compact-more-danger-section">
                    <div className="compact-more-danger-label">VÙNG CẢNH BÁO</div>
                    <button
                      type="button"
                      role="menuitem"
                      className="compact-more-item is-warning"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setConfirmEliminateId(null);
                        setEmergencyOpen(true);
                      }}
                    >
                      <GameIcon name="alert" size={14} /> Trục xuất khẩn cấp...
                    </button>
                    {isInActiveMatch && (
                      <button
                        type="button"
                        role="menuitem"
                        className="compact-more-item"
                        disabled={isLifecycleBusy}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setLifecycleError(null);
                          setShowEndModal(true);
                        }}
                      >
                        Kết thúc ván...
                      </button>
                    )}
                    {isMultiDevice && (
                      <button
                        type="button"
                        role="menuitem"
                        className="compact-more-item is-danger"
                        disabled={isLifecycleBusy}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setLifecycleError(null);
                          setShowCloseModal(true);
                        }}
                      >
                        Đóng phòng cho tất cả...
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      {lifecycleError && (
        <div className="compact-host-error" role="alert">
          <span>{lifecycleError}</span>
          <button
            type="button"
            className="compact-host-error-dismiss"
            aria-label="Đóng thông báo lỗi"
            onClick={() => setLifecycleError(null)}
          >
            ×
          </button>
        </div>
      )}
      {qrOpen && isMultiDevice && (
        <div
          className="compact-qr-popover"
          role="dialog"
          aria-label={`Mã QR phòng ${state.roomCode}`}
          style={{
            position: 'fixed',
            top: '52px',
            right: '12px',
            zIndex: 200,
            background: '#14171f',
            border: '1px solid rgba(212,175,55,0.45)',
            borderRadius: '10px',
            padding: '12px',
            textAlign: 'center',
            boxShadow: '0 12px 32px rgba(0,0,0,0.75)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <strong style={{ fontSize: '12px', color: '#f5d77f' }}>PHÒNG #{state.roomCode}</strong>
            <button
              type="button"
              onClick={() => setQrOpen(false)}
              aria-label="Đóng mã QR"
              style={{ background: 'none', border: 'none', color: '#e2e8f0', cursor: 'pointer', fontSize: '16px' }}
            >
              ×
            </button>
          </div>
          <div
            dangerouslySetInnerHTML={{
              __html: generateQrSvgString(
                typeof window !== 'undefined'
                  ? `${window.location.origin}/?room=${state.roomCode}`
                  : `http://localhost:5173/?room=${state.roomCode}`,
                150
              ),
            }}
          />
        </div>
      )}
      <QuickEndGameModal
        isOpen={showEndModal}
        isBusy={isLifecycleBusy}
        onClose={() => {
          if (!isLifecycleBusy) setShowEndModal(false);
        }}
        onRevealAndEnd={handleEndGameToSummary}
        onAbortToLobby={handleAbortGameToLobby}
        onCloseRoom={
          isMultiDevice
            ? () => {
                setShowEndModal(false);
                setShowCloseModal(true);
              }
            : undefined
        }
      />
      <LeaveOrCloseRoomModal
        isOpen={showCloseModal}
        variant="host-close"
        isInActiveMatch={isInActiveMatch}
        isBusy={isLifecycleBusy}
        onClose={() => {
          if (!isLifecycleBusy) setShowCloseModal(false);
        }}
        onSwitchToEndGame={() => {
          setShowCloseModal(false);
          setShowEndModal(true);
        }}
        onLeaveAndTransfer={async () => {
          setShowCloseModal(false);
          await actions.leaveRoom();
          onNavigate?.('home');
        }}
        onConfirm={handleConfirmCloseRoom}
      />
      {reclaimPickerOpen && isMultiDevice && (
        <>
          <button
            type="button"
            className="compact-emergency-backdrop"
            style={{ display: 'block', position: 'fixed', inset: 0, zIndex: 1040, border: 0, background: 'rgba(5, 7, 12, 0.72)' }}
            aria-label="Đóng danh sách cấp link vào lại ghế"
            onClick={() => setReclaimPickerOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Cấp link vào lại ghế"
            style={{
              position: 'fixed',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -50%)',
              zIndex: 1060,
              width: 'min(92vw, 380px)',
              maxHeight: 'min(75dvh, 460px)',
              overflowY: 'auto',
              background: '#1c1512',
              border: '1px solid rgba(212, 175, 55, 0.45)',
              borderRadius: '12px',
              padding: '14px',
              boxShadow: '0 14px 36px rgba(0,0,0,0.85)',
              color: '#f0e6d2',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div className="emergency-menu-head" style={{ marginBottom: 0 }}>
              <span>Cấp link vào lại ghế</span>
              <button
                type="button"
                className="emergency-close"
                aria-label="Đóng"
                onClick={() => setReclaimPickerOpen(false)}
              >
                ×
              </button>
            </div>
            <p style={{ margin: 0, fontSize: '12px', color: '#b8ad9d', lineHeight: 1.4 }}>
              Chọn người chơi cần cấp link dùng 1 lần (hiệu lực 10 phút, thu hồi token cũ).
            </p>
            <div className="emergency-player-list" style={{ maxHeight: '280px', gap: '6px' }}>
              {reclaimablePlayers.map((p) => {
                const isIssuing = issuingReclaimId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={Boolean(issuingReclaimId)}
                    onClick={() => void handleIssueReclaim(p.id, p.name)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      minHeight: '44px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: !p.isConnected
                        ? '1px solid rgba(245, 158, 11, 0.5)'
                        : '1px solid rgba(255, 255, 255, 0.1)',
                      background: !p.isConnected
                        ? 'rgba(245, 158, 11, 0.12)'
                        : 'rgba(255, 255, 255, 0.04)',
                      color: '#f0e6d2',
                      fontSize: '12.5px',
                      cursor: issuingReclaimId ? 'wait' : 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                      <span style={{ color: '#f5d77f', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {formatSeatBadge(p.seatIndex, state.publicView?.players)}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.name}
                      </span>
                    </span>
                    <span
                      style={{
                        flexShrink: 0,
                        fontSize: '11px',
                        fontWeight: 600,
                        padding: '2px 7px',
                        borderRadius: '999px',
                        background: !p.isConnected
                          ? 'rgba(245, 158, 11, 0.25)'
                          : 'rgba(148, 163, 184, 0.16)',
                        color: !p.isConnected ? '#fbbf24' : '#cbd5e1',
                      }}
                    >
                      {isIssuing
                        ? 'Đang tạo...'
                        : !p.isConnected
                        ? 'Offline'
                        : 'Đổi máy/trình duyệt'}
                    </span>
                  </button>
                );
              })}
              {reclaimablePlayers.length === 0 && (
                <span className="emergency-empty">Không có người chơi khác để cấp link</span>
              )}
            </div>
          </div>
        </>
      )}
      <ReclaimTicketModal
        isOpen={reclaimModalData !== null}
        playerName={reclaimModalData?.playerName ?? ''}
        reclaimUrl={reclaimModalData?.reclaimUrl ?? ''}
        onClose={() => setReclaimModalData(null)}
      />
    </aside>
  );
}
