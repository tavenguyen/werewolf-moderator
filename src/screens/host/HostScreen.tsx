import { useEffect, useRef, useState } from 'react';
import type { ScreenName } from '../../navigation';
import { useGameSession } from '../../adapters/useGameSession';
import {
  audioController,
  type AudioAmplifierState,
  type AudioStatus,
  type VoicePlaybackState,
} from '../../audio/audioController';
import { AMPLIFIER_PRESETS } from '../../audio/audioAmplifierEffect';
import { isPausablePhase } from '../../effects/pauseMachine';
import { formatTime } from '../../utils/formatTime';
import { getSpecialPhaseSkipTarget } from '../../utils/specialPhaseSkip';
import { useServerCountdown } from '../../utils/useServerCountdown';
import { generateQrSvgString } from '../../utils/qrCodeSvg';
import { getAfkMinutes } from '../../utils/mobileEnv';
import { GameIcon } from '../../components/GameIcons';
import { formatSeatBadge } from '../../utils/formatSeat';
import QuickEndGameModal from '../../components/QuickEndGameModal';
import LeaveOrCloseRoomModal from '../../components/LeaveOrCloseRoomModal';
import ReclaimTicketModal from '../../components/ReclaimTicketModal';
import type { PlayerId, PublicMatchLogItem } from '../../engine/types';
import './host.css';

type HostScreenProps = {
  onNavigate?: (screen: ScreenName) => void;
  onOpenRules?: (tab?: 'rules' | 'roles') => void;
};

export default function HostScreen({ onNavigate, onOpenRules }: HostScreenProps) {
  const { state, actions, wakeLockBlocked } = useGameSession();
  const [reclaimModalData, setReclaimModalData] = useState<{
    playerName: string;
    reclaimUrl: string;
  } | null>(null);

  const publicView = state.publicView;
  const hostView = state.hostView;
  const roomCode = state.roomCode || '7290';
  const players = publicView?.players ?? [];
  const isPaused = publicView?.isPaused ?? false;
  const voteLocked = publicView?.voteLocked ?? false;
  const serverClockOffsetMs = state.serverClockOffsetMs ?? 0;

  const [qrOpen, setQrOpen] = useState(false);
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [confirmEliminateId, setConfirmEliminateId] = useState<PlayerId | null>(null);
  const [wakeLockDismissed, setWakeLockDismissed] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [subtitle, setSubtitle] = useState(() => audioController.getCurrentSubtitle());
  const [isMuted, setIsMuted] = useState(() => audioController.getIsMuted());
  const [voiceState, setVoiceState] = useState<VoicePlaybackState>(() =>
    audioController.getVoicePlaybackState()
  );
  const [bgmVolume, setBgmVolume] = useState(() => Math.round(audioController.getBgmVolume() * 100));
  const [ampState, setAmpState] = useState<AudioAmplifierState>(() =>
    audioController.getAmplifierState()
  );
  const [audioStatus, setAudioStatus] = useState<AudioStatus>(() => audioController.getAudioStatus());
  const [copiedLink, setCopiedLink] = useState(false);
  const [endGameModalOpen, setEndGameModalOpen] = useState(false);
  const [closeRoomModalOpen, setCloseRoomModalOpen] = useState(false);
  const [isLifecycleBusy, setIsLifecycleBusy] = useState(false);
  const [isProceedingNextNight, setIsProceedingNextNight] = useState(false);
  const [mobileTab, setMobileTab] = useState<'controls' | 'players' | 'audio'>('controls');
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);

  const qrTrigger = useRef<HTMLButtonElement>(null);
  const qrClose = useRef<HTMLButtonElement>(null);

  const phase = publicView?.phase ?? 'DAY_DISCUSS';
  const dayVerdict = publicView?.dayVerdict;
  const isVerdictPendingNextNight = Boolean(dayVerdict?.isPendingNextNight);
  const isNightPhase = phase === 'NIGHT';
  const isMayorElectionPhase = phase === 'DAY_MAYOR_ELECTION';
  const isRunoffPhase = phase === 'DAY_RUNOFF';
  const isHunterShotPhase = phase === 'HUNTER_SHOT';
  const isMayorSuccessionPhase = phase === 'MAYOR_SUCCESSION';
  const isLunarSeancePhase = phase === 'LUNAR_SEANCE';
  const isLastEchoMarkPhase = phase === 'LAST_ECHO_MARK';
  const isDayVoteLunarPhase = phase === 'DAY_VOTE';
  const isGameOverPhase = phase === 'GAME_OVER';
  const isInActiveMatch = phase !== 'LOBBY' && phase !== 'GAME_OVER';
  const hasNightIntro =
    isNightPhase &&
    (publicView?.nightIntroUntil != null || publicView?.nightIntroPausedRemainingMs != null);
  const canPausePhase = isPausablePhase(phase);
  const isTimedDayPhase =
    !isVerdictPendingNextNight &&
    (phase === 'DAY_DISCUSS' || isMayorElectionPhase || isRunoffPhase);
  const effectiveVoteLocked =
    isMayorElectionPhase || isRunoffPhase ? false : voteLocked;

  const fallbackRemainingSec = isNightPhase
    ? 0
    : isVerdictPendingNextNight
    ? 5
    : isMayorElectionPhase
    ? 45
    : isRunoffPhase
    ? 30
    : isHunterShotPhase ||
      isMayorSuccessionPhase ||
      isLunarSeancePhase ||
      isLastEchoMarkPhase ||
      isDayVoteLunarPhase
    ? 0
    : (publicView?.settings?.dayDiscussionSeconds ?? 180);

  const [isConfirmingSpecialSkip, setIsConfirmingSpecialSkip] = useState(false);
  const specialSkipTarget = getSpecialPhaseSkipTarget(publicView);

  const remainingTime = useServerCountdown({
    deadlineAt: publicView?.deadlineAt,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds: publicView?.pausedRemainingSeconds,
    fallbackSeconds: fallbackRemainingSec,
  });

  const nightIntroSecondsLeft = useServerCountdown({
    deadlineAt: isNightPhase ? publicView?.nightIntroUntil : null,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds:
      publicView?.nightIntroPausedRemainingMs != null
        ? Math.ceil(publicView.nightIntroPausedRemainingMs / 1000)
        : null,
    fallbackSeconds: 0,
  });

  const syncedVoteLockSeconds = useServerCountdown({
    deadlineAt: effectiveVoteLocked ? publicView?.voteLockDeadlineAt : null,
    serverClockOffsetMs,
    isPaused,
    pausedRemainingSeconds: publicView?.voteLockRemainingSeconds ?? 0,
    fallbackSeconds: publicView?.voteLockRemainingSeconds ?? 0,
  });
  const voteLockRemaining =
    publicView?.voteLockDeadlineAt != null
      ? syncedVoteLockSeconds
      : (publicView?.voteLockRemainingSeconds ?? 0);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinDeepLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const unsubSubtitle = audioController.subscribeSubtitle((sub) => {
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
      unsubSubtitle();
      unsubStatus();
      unsubVoice();
      unsubAmp();
    };
  }, []);

  useEffect(() => {
    setEmergencyOpen(false);
    setIsProceedingNextNight(false);
    setIsConfirmingSpecialSkip(false);
  }, [
    publicView?.phase,
    publicView?.roundNumber,
    isVerdictPendingNextNight,
    specialSkipTarget?.expectedActorId,
    specialSkipTarget?.label,
  ]);

  useEffect(() => {
    if (!qrOpen && !emergencyOpen) return;
    if (qrOpen) qrClose.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (qrOpen) {
          setQrOpen(false);
          qrTrigger.current?.focus();
        }
        if (emergencyOpen) setEmergencyOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [qrOpen, emergencyOpen]);

  const toggleFullscreen = () => {
    if (!document.fullscreenEnabled) return;
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => undefined);
    } else {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  };

  const voiceMuteBadgeLabel =
    voiceState.muteReason === 'MASTER_MUTED'
      ? 'TẮT LOA TỔNG'
      : voiceState.muteReason === 'MANUAL'
      ? 'TẮT GIỌNG ĐỌC'
      : voiceState.muteReason === 'PAUSED'
      ? 'TẠM IM (PAUSE)'
      : voiceState.muteReason === 'DAY_MUTED'
      ? 'IM BAN NGÀY'
      : null;

  const isReplayBlocked = voiceState.isEffectiveVoiceMuted;
  const replayBlockedTooltip =
    voiceState.muteReason === 'MASTER_MUTED'
      ? 'Đang tắt toàn bộ loa — Bật lại loa để phát'
      : voiceState.muteReason === 'PAUSED'
      ? 'Đang bật Tự im khi tạm dừng — Tiếp tục đồng hồ để phát'
      : voiceState.muteReason === 'DAY_MUTED'
      ? 'Đang bật Tắt đọc ban ngày — Bỏ chọn để phát lại lời thoại ban ngày'
      : 'Đang tắt giọng đọc Quản trò — Bật lại giọng đọc để phát';

  const handleToggleMute = () => {
    const muted = audioController.toggleMute();
    setIsMuted(muted);
  };

  const handleToggleVoiceMute = () => {
    audioController.toggleVoiceMute();
  };

  const handleEmergencyEliminate = async (playerId: PlayerId, name: string) => {
    if (confirmEliminateId !== playerId) {
      setConfirmEliminateId(playerId);
      return;
    }
    setConfirmEliminateId(null);
    await actions.hostEmergencyEliminate(playerId);
    setAnnouncement(`${name} đã được Quản trò trục xuất khỏi bàn.`);
    setEmergencyOpen(false);
  };

  const handleTogglePause = async () => {
    void audioController.unlockAudio();
    if (isPaused) {
      await actions.hostResume();
    } else {
      await actions.hostPause();
    }
  };

  const handleSkipNightTurn = async () => {
    if (isLifecycleBusy) return;
    setIsLifecycleBusy(true);
    try {
      await actions.hostSkipNightTurn();
      setAnnouncement('Đã bỏ qua lượt đêm hiện tại.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể bỏ qua lượt đêm lúc này.';
      setAnnouncement(msg);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleSkipSpecialPhase = async () => {
    if (isLifecycleBusy || !specialSkipTarget) return;
    setIsLifecycleBusy(true);
    try {
      await actions.hostSkipSpecialPhase({
        expectedPhase: specialSkipTarget.expectedPhase,
        expectedActorId: specialSkipTarget.expectedActorId,
      });
      setIsConfirmingSpecialSkip(false);
      setAnnouncement('Đã bỏ qua lượt pha đặc biệt.');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Không thể bỏ qua lượt pha đặc biệt lúc này.';
      setAnnouncement(msg);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleExtendTime = async () => {
    await actions.hostExtendTime();
  };

  const handleEndGameToSummary = async () => {
    if (isLifecycleBusy) return;
    setIsLifecycleBusy(true);
    try {
      await actions.endGameToSummary();
      setEndGameModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể kết thúc ván đấu lúc này.';
      setAnnouncement(msg);
      setEndGameModalOpen(false);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleAbortGameToLobby = async () => {
    if (isLifecycleBusy) return;
    setIsLifecycleBusy(true);
    try {
      await actions.abortGameToLobby();
      setEndGameModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đưa bàn về Phòng chờ lúc này.';
      setAnnouncement(msg);
      setEndGameModalOpen(false);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const handleHostCloseRoom = async () => {
    if (isLifecycleBusy) return;
    setIsLifecycleBusy(true);
    try {
      await actions.hostCloseRoom();
      setCloseRoomModalOpen(false);
      onNavigate?.('home');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đóng phòng lúc này.';
      setAnnouncement(msg);
      setCloseRoomModalOpen(false);
    } finally {
      setIsLifecycleBusy(false);
    }
  };

  const publicViewWithHost = publicView as
    | (typeof publicView & { isHostPlayer?: boolean; hostPlayerId?: string | null })
    | null;
  const isHostPlayer = Boolean(hostView?.isHostPlayer ?? publicViewWithHost?.isHostPlayer);
  const myPlayerId = state.playerId || state.privateView?.playerId || null;
  const authoritativeHostPlayerId =
    publicViewWithHost?.hostPlayerId ?? hostView?.hostPlayerId ?? null;
  const livingPlayers = players.filter((p) => p.isAlive);
  const eliminatablePlayers = isHostPlayer
    ? livingPlayers.filter((p) =>
        authoritativeHostPlayerId ? p.id !== authoritativeHostPlayerId : p.id !== myPlayerId
      )
    : livingPlayers;
  const deadPlayers = players.filter((p) => !p.isAlive);
  const isUrgent = remainingTime <= 30;

  const joinDeepLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?room=${roomCode}`
      : `http://localhost:5173/?room=${roomCode}`;

  return (
    <main className="host-screen">
      <header className="host-header">
        <div className="host-brand">
          <span className="host-candle-flame" aria-hidden="true"><GameIcon name="candle" size={16} /></span>
          <div>
            <h1>
              <span className="host-title-full">BÀN ĐIỀU PHỐI QUẢN TRÒ </span>
              <span className="host-title-room">PHÒNG #{roomCode}</span>
            </h1>
            <p className="host-brand-sub">Màn hình trung tâm đặt giữa bàn hoặc chiếu Smart TV / iPad (Bảo mật vai trò)</p>
          </div>
        </div>
        <div className="host-header-actions">
          <button
            className="host-button host-desktop-only"
            onClick={() => onOpenRules?.('roles')}
            title="Tra cứu luật làng và 10 vai trò thực chiến"
          >
            <span aria-hidden="true"><GameIcon name="scroll" size={14} /></span>
            <span>Luật &amp; Vai trò</span>
          </button>
          <button ref={qrTrigger} className="host-button host-qr-btn" onClick={() => setQrOpen(true)} aria-haspopup="dialog">
            <span aria-hidden="true">▦</span>
            <span className="host-qr-label-full">Mật Mã QR</span>
            <span className="host-qr-label-short">QR</span>
          </button>
          <button className="host-button host-desktop-only" onClick={toggleFullscreen} title="Bật/Tắt toàn màn hình">
            <span aria-hidden="true"><GameIcon name="expand" size={14} /></span>
            <span>Toàn màn hình</span>
          </button>
          {isHostPlayer && (
            <button className="host-mobile-nav host-desktop-only" onClick={() => onNavigate?.('day')}>
              Xem màn ngày ➔
            </button>
          )}
          {isInActiveMatch && (
            <button
              type="button"
              className="host-button host-button-warn host-desktop-only"
              onClick={() => setEndGameModalOpen(true)}
            >
              <span>Kết thúc ván...</span>
            </button>
          )}
          <button
            type="button"
            className="host-button host-button-danger host-desktop-only"
            onClick={() => setCloseRoomModalOpen(true)}
          >
            <span>Đóng phòng</span>
          </button>

          {/* Menu ⋮ trên mobile */}
          <div className="host-more-wrapper">
            <button
              type="button"
              className="host-button host-more-btn"
              aria-label="Tùy chọn quản trò"
              aria-expanded={headerMenuOpen}
              aria-haspopup="menu"
              onClick={() => setHeaderMenuOpen((prev) => !prev)}
            >
              <span aria-hidden="true">⋮</span>
            </button>
            {headerMenuOpen && (
              <>
                <button
                  type="button"
                  className="host-more-backdrop"
                  aria-label="Đóng tùy chọn"
                  onClick={() => setHeaderMenuOpen(false)}
                />
                <div className="host-more-menu" role="menu" aria-label="Tùy chọn quản trò">
                  <div className="host-more-head">
                    <span>Phòng #{roomCode}</span>
                    <button
                      type="button"
                      className="host-more-close"
                      aria-label="Đóng"
                      onClick={() => setHeaderMenuOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className="host-more-item"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      onOpenRules?.('roles');
                    }}
                  >
                    <GameIcon name="scroll" size={14} /> Luật &amp; Vai trò
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="host-more-item"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      toggleFullscreen();
                    }}
                  >
                    <GameIcon name="expand" size={14} /> Toàn màn hình
                  </button>
                  {isHostPlayer && (
                    <button
                      type="button"
                      role="menuitem"
                      className="host-more-item"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        onNavigate?.('day');
                      }}
                    >
                      Xem màn ngày ➔
                    </button>
                  )}
                  {isInActiveMatch && (
                    <button
                      type="button"
                      role="menuitem"
                      className="host-more-item"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        setEndGameModalOpen(true);
                      }}
                    >
                      Kết thúc ván...
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="host-more-item is-danger"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      setCloseRoomModalOpen(true);
                    }}
                  >
                    Đóng phòng
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* 3 Tab gọn trên mobile <= 768px */}
      <nav className="host-mobile-tabs" aria-label="Phân khu điều phối">
        <button
          type="button"
          className={`host-mobile-tab ${mobileTab === 'controls' ? 'is-active' : ''}`}
          aria-pressed={mobileTab === 'controls'}
          onClick={() => setMobileTab('controls')}
        >
          Điều khiển
        </button>
        <button
          type="button"
          className={`host-mobile-tab ${mobileTab === 'players' ? 'is-active' : ''}`}
          aria-pressed={mobileTab === 'players'}
          onClick={() => setMobileTab('players')}
        >
          Người chơi ({livingPlayers.length})
        </button>
        <button
          type="button"
          className={`host-mobile-tab ${mobileTab === 'audio' ? 'is-active' : ''}`}
          aria-pressed={mobileTab === 'audio'}
          onClick={() => setMobileTab('audio')}
        >
          Âm thanh &amp; Log
        </button>
      </nav>

      <div className="host-layout">
        {/* Left Column: Player Roster */}
        <aside className={`host-panel host-roster ${mobileTab === 'players' ? 'is-mobile-active' : ''}`}>
          <div className="host-panel-title">
            <strong>CHIẾU BÀN DÂN LÀNG</strong>
            <span className="host-alive-tag">{livingPlayers.length} SỐNG · {deadPlayers.length} CHẾT</span>
          </div>

          <div className="host-player-list">
            {players.map((player) => {
              const afkMinutes = !player.isConnected ? getAfkMinutes(player.disconnectedAt) : null;
              return (
              <div
                className={`host-player ${!player.isAlive ? 'is-dead' : ''} ${player.isMayor ? 'is-mayor' : ''}`}
                key={player.id}
              >
                <div className="host-player-name">
                  <span className="host-seat">{formatSeatBadge(player.seatIndex, players)}</span>
                  <i
                    className={`host-connect-dot ${player.isConnected ? 'is-online' : 'is-offline'}`}
                    title={
                      player.leftRoom && !player.isConnected
                        ? 'Người chơi đã rời phòng'
                        : player.isConnected
                        ? 'Đang kết nối'
                        : 'Mất kết nối'
                    }
                    aria-hidden="true"
                  />
                  <span className="host-name-txt">{player.name}</span>
                  {player.leftRoom && !player.isConnected && (
                    <span className="host-left-tag" title="Người chơi đã rời phòng">
                      (Đã rời phòng)
                    </span>
                  )}
                  {afkMinutes !== null && (
                    <span
                      className="host-left-tag"
                      style={{ color: '#fbbf24' }}
                      title={`Mất kết nối ${afkMinutes} phút`}
                    >
                      AFK ({afkMinutes}p+)
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {!player.isConnected && state.deviceMode === 'MULTI_DEVICE' && (
                    <button
                      type="button"
                      className="host-header-btn"
                      style={{ padding: '3px 8px', fontSize: '11px' }}
                      onClick={async () => {
                        try {
                          const { ticket } = await actions.issueReclaimTicket(player.id);
                          const origin =
                            typeof window !== 'undefined' ? window.location.origin : '';
                          const code = state.roomCode || publicView?.roomCode || '';
                          setReclaimModalData({
                            playerName: player.name,
                            reclaimUrl: `${origin}/?room=${code}&reclaim=${encodeURIComponent(ticket)}`,
                          });
                        } catch {
                          // ignore if player reconnected or eliminated
                        }
                      }}
                      title="Cấp link vào lại ghế (10 phút)"
                    >
                      Cấp link vào lại
                    </button>
                  )}
                  {player.isMayor ? (
                    <span className="host-mayor-tag"><GameIcon name="crown" size={13} /> TRƯỞNG LÀNG</span>
                  ) : (
                    <span className={player.isAlive ? 'host-alive' : 'host-dead'}>
                      {player.isAlive ? 'SỐNG' : <><GameIcon name="skull" size={13} /> TỬ VONG</>}
                    </span>
                  )}
                </div>
              </div>
              );
            })}
          </div>

          <div className="host-emergency-wrap">
            {!emergencyOpen ? (
              <button
                className="host-emergency"
                onClick={() => {
                  setConfirmEliminateId(null);
                  setEmergencyOpen(true);
                }}
              >
                <span>TRỤC XUẤT KHẨN CẤP (RỜI BÀN)</span>
                <span aria-hidden="true"><GameIcon name="alert" size={14} /></span>
              </button>
            ) : (
              <div className="host-emergency-picker">
                <strong>Chọn người chơi rời bàn khẩn cấp:</strong>
                {eliminatablePlayers.map((p) => {
                  const isConfirming = confirmEliminateId === p.id;
                  return (
                    <button
                      key={p.id}
                      style={{ minHeight: 44 }}
                      onClick={() => void handleEmergencyEliminate(p.id, p.name)}
                    >
                      #{p.seatIndex} {p.name} {isConfirming ? '— Xác nhận loại?' : ''}
                    </button>
                  );
                })}
                {eliminatablePlayers.length === 0 && (
                  <p style={{ fontSize: '12px', color: '#717885', margin: '4px 0' }}>
                    Không có người chơi khác để trục xuất
                  </p>
                )}
                <button
                  className="host-cancel"
                  onClick={() => {
                    setConfirmEliminateId(null);
                    setEmergencyOpen(false);
                  }}
                >
                  Hủy bỏ
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Center Column: Phase-Aware Big Clock & Controls */}
        <section className={`host-panel host-main-panel ${isUrgent && isTimedDayPhase ? 'host-urgent' : ''} ${mobileTab === 'controls' ? 'is-mobile-active' : ''}`}>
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
          <div className="host-panel-title host-center-title">
            <div className="host-title-left">
              <span className="phase-badge">
                {isNightPhase
                  ? `TRỜI TỐI · ĐÊM THỨ ${publicView?.roundNumber || 1}`
                  : isGameOverPhase
                  ? 'KẾT THÚC VÁN ĐẤU'
                  : `TRỜI SÁNG · NGÀY THỨ ${publicView?.roundNumber || 1}`}
              </span>
              <strong>
                {isNightPhase
                  ? 'TIẾN ĐỘ BAN ĐÊM'
                  : isMayorElectionPhase
                  ? 'BẦU TRƯỞNG LÀNG'
                  : isRunoffPhase
                  ? 'VÒNG BỎ PHIẾU LẠI'
                  : isHunterShotPhase
                  ? 'PHÁT SÚNG THỢ SĂN'
                  : isMayorSuccessionPhase
                  ? 'TRUYỀN HUY HIỆU TRƯỞNG LÀNG'
                  : isLunarSeancePhase
                  ? 'THUẬT CHIÊU HỒN'
                  : isLastEchoMarkPhase
                  ? 'LỜI TRĂNG TRỐI'
                  : isDayVoteLunarPhase
                  ? 'SỰ KIỆN TUẦN TRĂNG'
                  : isGameOverPhase
                  ? 'VÁN ĐẤU ĐÃ KẾT THÚC'
                  : 'ĐỒNG HỒ BIỂU QUYẾT TOÀN BÀN'}
              </strong>
            </div>
            <span className="host-stable">
              <i aria-hidden="true" />
              <span>LOA TRUNG TÂM HOẠT ĐỘNG</span>
            </span>
          </div>

          {isNightPhase ? (
            <div className="host-clock-block">
              <div
                className="host-clock"
                aria-live="polite"
              >
                {hasNightIntro
                  ? nightIntroSecondsLeft > 0
                    ? `${nightIntroSecondsLeft}s`
                    : 'Đang vào...'
                  : `${publicView?.currentTurnInfo?.turnIndex ?? 0}/${publicView?.currentTurnInfo?.totalTurns ?? 0}`}
              </div>
              <div className="host-lock locked">
                <span aria-hidden="true"><GameIcon name="moon" size={14} /></span>
                <span>
                  {hasNightIntro
                    ? 'CẢ LÀNG ĐANG NHẮM MẮT ĐI NGỦ'
                    : publicView?.currentTurnInfo?.titleVi
                    ? `LƯỢT ${publicView.currentTurnInfo.turnIndex}/${publicView.currentTurnInfo.totalTurns}: ${publicView.currentTurnInfo.titleVi.toUpperCase()}`
                    : 'ĐANG GỌI CÁC VAI TRÒ BAN ĐÊM'}
                </span>
              </div>
            </div>
          ) : isGameOverPhase ? (
            <div className="host-clock-block">
              <div className="host-clock" aria-live="off">KẾT THÚC</div>
              <div className="host-lock unlocked">
                <span aria-hidden="true"><GameIcon name="trophy" size={14} /></span>
                <span>VÁN ĐẤU ĐÃ KẾT THÚC · MỜI XEM BẢNG TỔNG KẾT</span>
              </div>
            </div>
          ) : isVerdictPendingNextNight && dayVerdict ? (
            <div className="host-clock-block">
              <div className="host-clock" aria-live="off">
                {isPaused ? 'TẠM DỪNG' : remainingTime > 0 ? formatTime(remainingTime) : 'ĐÃ CHỐT'}
              </div>
              <div className="host-lock unlocked">
                <span aria-hidden="true"><GameIcon name="scale" size={14} /></span>
                <span>
                  <b className="unlocked-highlight">{dayVerdict.headline}</b>
                  {dayVerdict.detail ? ` · ${dayVerdict.detail}` : ''}
                </span>
              </div>
              <div style={{ marginTop: '10px', fontSize: '13px', color: '#cbd5e1' }}>
                {isPaused
                  ? 'Đồng hồ đang tạm dừng trước khi vào Đêm.'
                  : remainingTime > 0
                    ? `Tự động vào Đêm ${(publicView?.roundNumber || 1) + 1} sau ${remainingTime}s`
                    : `Đang chuyển sang Đêm ${(publicView?.roundNumber || 1) + 1}...`}
              </div>
            </div>
          ) : isHunterShotPhase ||
            isMayorSuccessionPhase ||
            isLunarSeancePhase ||
            isLastEchoMarkPhase ||
            isDayVoteLunarPhase ? (
            <div className="host-clock-block">
              <div className="host-clock" aria-live="off">
                {publicView?.deadlineAt != null
                  ? formatTime(remainingTime)
                  : isHunterShotPhase
                    ? 'KHÔNG GIỚI HẠN'
                    : 'ĐANG CHỜ'}
              </div>
              <div className="host-lock locked">
                <span aria-hidden="true">
                  <GameIcon
                    name={
                      isHunterShotPhase
                        ? 'target'
                        : isMayorSuccessionPhase
                        ? 'crown'
                        : isLunarSeancePhase
                        ? 'candle'
                        : 'moon'
                    }
                    size={14}
                  />
                </span>
                <span>
                  {isHunterShotPhase
                    ? 'ĐANG CHỜ THỢ SĂN CHỌN MỤC TIÊU BẮN KÈO'
                    : isMayorSuccessionPhase
                    ? 'ĐANG CHỜ TRƯỞNG LÀNG CHỌN NGƯỜI KẾ NHIỆM'
                    : isLunarSeancePhase
                    ? 'ĐANG THỰC HIỆN THUẬT CHIÊU HỒN'
                    : isLastEchoMarkPhase
                    ? 'ĐANG CHỜ NGƯỜI NGÃ XUỐNG CHỌN LỜI TRĂNG TRỐI'
                    : 'ĐANG XỬ LÝ SỰ KIỆN TUẦN TRĂNG'}
                </span>
              </div>
              {specialSkipTarget && (
                <div style={{ marginTop: '12px', display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  {!isConfirmingSpecialSkip ? (
                    <button
                      type="button"
                      className="host-button host-control"
                      disabled={isLifecycleBusy || isPaused}
                      onClick={() => setIsConfirmingSpecialSkip(true)}
                    >
                      <span>{specialSkipTarget.label}</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="host-button host-control host-extend"
                        disabled={isLifecycleBusy || isPaused}
                        onClick={() => void handleSkipSpecialPhase()}
                      >
                        <span>{specialSkipTarget.confirmLabel}</span>
                      </button>
                      <button
                        type="button"
                        className="host-button host-control"
                        disabled={isLifecycleBusy}
                        onClick={() => setIsConfirmingSpecialSkip(false)}
                      >
                        <span>Hủy</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="host-clock-block">
              <div className="host-clock" aria-live="off">{formatTime(remainingTime)}</div>
              <div className={`host-lock ${!effectiveVoteLocked ? 'unlocked' : 'locked'}`}>
                <span aria-hidden="true"><GameIcon name={!effectiveVoteLocked ? 'unlock' : 'lock'} size={14} /></span>
                <span>
                  {effectiveVoteLocked ? (
                    <>CHƯA ĐẾN GIỜ BỎ PHIẾU: CÒN <b>{voteLockRemaining}S THẢO LUẬN</b></>
                  ) : isMayorElectionPhase ? (
                    <b className="unlocked-highlight">HÒM PHIẾU ĐÃ MỞ · ĐANG BẦU TRƯỞNG LÀNG</b>
                  ) : isRunoffPhase ? (
                    <b className="unlocked-highlight">
                      VÒNG BỎ PHIẾU LẠI
                      {publicView?.runoffCandidates?.length
                        ? ` (${publicView.runoffCandidates
                            .map((id) => players.find((p) => p.id === id)?.name)
                            .filter(Boolean)
                            .join(' vs ')})`
                        : ''}
                    </b>
                  ) : (
                    <b className="unlocked-highlight">HÒM PHIẾU ĐÃ MỞ · CẢ LÀNG BẮT ĐẦU BỎ PHIẾU</b>
                  )}
                </span>
              </div>
              {publicView?.voteProgress && state.deviceMode !== 'SINGLE_DEVICE' && (
                <div className="host-vote-progress" role="status" style={{ marginTop: '8px', fontSize: '13px', color: '#d4af37' }}>
                  <GameIcon name="chart" size={14} /> Đã bỏ phiếu: <strong>{publicView.voteProgress.submitted}/{publicView.voteProgress.total}</strong> người
                </div>
              )}
            </div>
          )}

          {/* Nhắc nhở cố định khi ván có Sói nguyền */}
          {publicView?.hasAccursedWolfInGame === true &&
            (phase === 'DAY_DISCUSS' || phase === 'DAY_MAYOR_ELECTION') && (
              <div className="host-lock" role="status" style={{ marginTop: '8px', justifyContent: 'center' }}>
                <span>Xem lại vai của bạn mỗi sáng nhé.</span>
              </div>
            )}

          {/* Banner nổi bật sự kiện Nước Thánh (Mục sư) */}
          {(publicView?.publicTimeline ?? [])
            .filter((ev) => ev.actionType === 'HOLY_WATER')
            .map((ev) => (
              <div
                key={`holy-water-${ev.id}`}
                className="host-lock unlocked"
                role="status"
                style={{ marginTop: '8px', justifyContent: 'center', borderColor: '#f59e0b' }}
              >
                <span>
                  <b className="unlocked-highlight">Nước Thánh:</b> {ev.text}
                </span>
              </div>
            ))}

          {/* Cảnh báo âm thanh bị chặn bởi Autoplay chính sách trình duyệt di động */}
          {audioStatus !== 'unlocked' && (
            <button
              type="button"
              className="host-audio-unblock-banner"
              onClick={() => {
                void audioController.unlockAudio();
              }}
              title="Nhấn để kích hoạt phát loa Quản trò"
            >
              <span className="unblock-icon" aria-hidden="true"><GameIcon name="alert" size={14} /></span>
              <span className="unblock-text">
                Trình duyệt đang chặn âm thanh tự động · <strong>Nhấn vào đây để bật loa Quản trò</strong>
              </span>
            </button>
          )}

          {/* Script / Subtitle từ AudioController */}
          <div className="host-script">
            <div className="host-script-icon-wrap" aria-hidden="true">
              <span className="host-script-icon"><GameIcon name="scroll" size={16} /></span>
            </div>
            <div className="host-script-text">
              <div className="host-script-header">
                <strong>CÂU LỆNH QUẢN TRÒ (PHÁT LOA TRUNG TÂM):</strong>
                <div
                  className={`host-script-ember ${voiceMuteBadgeLabel ? 'is-silenced' : ''}`}
                  title={voiceMuteBadgeLabel ? replayBlockedTooltip : 'Loa đang phát giọng nói'}
                >
                  <span className="ember-dot" />
                  <small>{voiceMuteBadgeLabel ?? 'ĐANG PHÁT'}</small>
                </div>
              </div>
              <p>
                {subtitle ||
                  (publicView?.phase === 'NIGHT'
                    ? 'Đêm đã buông xuống, cả làng nhắm mắt đi ngủ và lắng nghe lời quản trò.'
                    : 'Trời đã sáng, dân làng cùng nhau thảo luận và bỏ phiếu tìm ra Ma Sói.')}
              </p>
            </div>
            <button
              type="button"
              className="host-button host-speaker"
              disabled={isReplayBlocked}
              title={isReplayBlocked ? replayBlockedTooltip : 'Phát lại lời thoại'}
              onClick={() => {
                if (publicView?.currentTurnInfo?.turnKey) {
                  audioController.playTurnNarration(publicView.currentTurnInfo.turnKey, undefined, true);
                }
              }}
              aria-label="Phát lại lời thoại"
            >
              <span>Phát lại</span>
            </button>
          </div>

          {announcement && <p className="host-notice" role="status">{announcement}</p>}

          {isPaused && (
            <div className="host-paused-card" role="status" aria-live="polite">
              <div className="host-paused-card-copy">
                <span className="host-paused-badge">
                  <GameIcon name="pause" size={14} />
                  <span>VÁN ĐẤU ĐANG TẠM DỪNG</span>
                </span>
                <p>
                  Đồng hồ và thao tác người chơi đang được đóng băng an toàn.
                </p>
              </div>
              <button
                type="button"
                className="host-button host-paused-resume-btn"
                onClick={handleTogglePause}
              >
                <span aria-hidden="true"><GameIcon name="play" size={14} /></span>
                <span>Tiếp tục ván đấu</span>
              </button>
            </div>
          )}

          {canPausePhase && !isTimedDayPhase && !isPaused && (
            <div className="host-controls">
              <div className="host-control-row">
                <button
                  type="button"
                  className="host-button host-control"
                  onClick={handleTogglePause}
                >
                  <span aria-hidden="true"><GameIcon name="pause" size={14} /></span>
                  <span>TẠM DỪNG VÁN ĐẤU</span>
                </button>
                {isVerdictPendingNextNight && (
                  <button
                    type="button"
                    className="host-finalize"
                    disabled={isProceedingNextNight}
                    onClick={() => {
                      if (isProceedingNextNight) return;
                      setIsProceedingNextNight(true);
                      void actions.proceedToNextNight?.().catch(() => {
                        setIsProceedingNextNight(false);
                      });
                    }}
                  >
                    <span>
                      {isProceedingNextNight
                        ? 'ĐANG CHUYỂN...'
                        : `SANG ĐÊM ${(publicView?.roundNumber || 1) + 1}`}
                    </span>
                  </button>
                )}
                {isNightPhase && !hasNightIntro && (
                  <button
                    type="button"
                    className="host-button host-control"
                    disabled={isLifecycleBusy}
                    onClick={() => void handleSkipNightTurn()}
                  >
                    <span aria-hidden="true">⏭</span>
                    <span>BỎ QUA LƯỢT ĐÊM</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {isTimedDayPhase && (
            <div className="host-controls">
              <div className="host-control-row">
                <button
                  className="host-button host-control"
                  onClick={handleTogglePause}
                >
                  <span aria-hidden="true"><GameIcon name={isPaused ? 'play' : 'pause'} size={14} /></span>
                  <span>{isPaused ? 'TIẾP TỤC ĐẾM GIỜ' : 'TẠM DỪNG ĐẾM GIỜ'}</span>
                </button>
                {(publicView?.extensionsUsed ?? 0) < 2 && (
                  <button
                    className="host-button host-control host-extend"
                    onClick={handleExtendTime}
                  >
                    <span aria-hidden="true">＋</span>
                    <span>+30 GIÂY THẢO LUẬN</span>
                  </button>
                )}
                {effectiveVoteLocked && (
                  <button
                    type="button"
                    className="host-button host-control host-extend"
                    onClick={() => actions.hostUnlockVote()}
                  >
                    <span aria-hidden="true"><GameIcon name="unlock" size={14} /></span>
                    <span>MỞ VOTE NGAY</span>
                  </button>
                )}
              </div>

              <div className="host-lock unlocked" style={{ justifyContent: 'center' }}>
                <span>
                  Tự động chốt kết quả ngay khi mọi người bỏ phiếu xong hoặc hết giờ.
                </span>
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Audio & Privacy Guard & Timeline Logs */}
        <aside className={`host-panel host-audio-panel ${mobileTab === 'audio' ? 'is-mobile-active' : ''}`}>
          <div className="host-panel-title">
            <strong>ÂM HƯỞNG &amp; NHẬT KÝ LÀNG</strong>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`audio-badge ${voiceState.isVoiceMuted ? 'is-muted' : ''}`}
                onClick={handleToggleVoiceMute}
                aria-pressed={voiceState.isVoiceMuted}
                title="Tắt/bật riêng giọng đọc Quản trò (vẫn giữ BGM & chuông)"
                style={{ cursor: 'pointer' }}
              >
                <GameIcon name={voiceState.isVoiceMuted ? 'micOff' : 'mic'} size={14} />{' '}
                {voiceState.isVoiceMuted ? 'TẮT GIỌNG ĐỌC' : 'ĐANG ĐỌC'}
              </button>
              <button
                type="button"
                className={`audio-badge ${isMuted ? 'is-muted' : ''}`}
                onClick={handleToggleMute}
                aria-pressed={isMuted}
                style={{ cursor: 'pointer' }}
              >
                <GameIcon name={isMuted ? 'volumeOff' : 'volumeOn'} size={14} />{' '}
                {isMuted ? 'ĐANG TẮT TIẾNG' : 'ĐANG BẬT LOA'}
              </button>
            </div>
          </div>

          <div className="host-slider-group">
            <label className="host-slider">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                <span>Nhạc nền (BGM)</span>
                <strong>{bgmVolume}%</strong>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={bgmVolume}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setBgmVolume(val);
                  audioController.setBgmVolume(val / 100);
                }}
                aria-label="Âm lượng nhạc nền"
              />
            </label>
            <label className="host-slider">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', gap: '8px' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span>Giọng Quản trò</span>
                  {ampState.levelPercent > 100 && !voiceState.isVoiceMuted && (
                    <span className="host-amp-limiter-badge">Chống rè</span>
                  )}
                </span>
                <strong>{voiceState.isVoiceMuted ? 'Tắt' : `${ampState.levelPercent}%`}</strong>
              </div>
              <input
                type="range"
                min={0}
                max={350}
                step={5}
                value={ampState.levelPercent}
                disabled={voiceState.isVoiceMuted}
                onChange={(e) => {
                  void audioController.unlockAudio();
                  audioController.setVoiceAmplifierLevel(Number(e.target.value));
                }}
                aria-label="Khuếch đại giọng Quản trò"
              />
              <div className="host-amp-presets" role="group" aria-label="Mức khuếch đại nhanh">
                {AMPLIFIER_PRESETS.map((preset) => {
                  const isSelected = ampState.levelPercent === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      disabled={voiceState.isVoiceMuted}
                      aria-pressed={isSelected}
                      className={`host-amp-preset-btn ${isSelected ? 'is-selected' : ''}`}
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
            </label>

            <div className="host-voice-toggles">
              <label className="host-voice-toggle-row">
                <span>Tắt đọc ban ngày (chỉ gọi vai đêm)</span>
                <input
                  type="checkbox"
                  checked={voiceState.muteDayVoice}
                  onChange={(e) => audioController.setMuteDayVoice(e.target.checked)}
                />
              </label>
              <label className="host-voice-toggle-row">
                <span>Tự im khi tạm dừng (Pause)</span>
                <input
                  type="checkbox"
                  checked={voiceState.muteWhenPaused}
                  onChange={(e) => audioController.setMuteWhenPaused(e.target.checked)}
                />
              </label>
            </div>
          </div>

          <div className="host-logs-scroll">
            <strong className="logs-title">BIÊN NIÊN SỬ CÔNG KHAI:</strong>
            <div className="logs-list">
              {publicView?.publicTimeline && publicView.publicTimeline.length > 0 ? (
                (() => {
                  const sortedItems = [...publicView.publicTimeline].sort((a, b) => a.seq - b.seq);
                  const grouped = new Map<string, { label: string; items: PublicMatchLogItem[] }>();
                  for (const item of sortedItems) {
                    const key =
                      item.roundNumber === 0
                        ? 'setup-0'
                        : item.stage === 'DAY_ANNOUNCEMENT'
                        ? `night-${item.roundNumber}`
                        : `day-${item.roundNumber}`;
                    const label =
                      item.roundNumber === 0
                        ? 'KHỞI ĐẦU'
                        : item.stage === 'DAY_ANNOUNCEMENT'
                        ? `ĐÊM ${item.roundNumber}`
                        : `NGÀY ${item.roundNumber}`;
                    const existing = grouped.get(key);
                    if (existing) {
                      existing.items.push(item);
                    } else {
                      grouped.set(key, { label, items: [item] });
                    }
                  }
                  return Array.from(grouped.entries()).map(([groupKey, group]) => (
                    <div key={groupKey} className="host-log-round-group">
                      <span className="host-log-round-label">{group.label}</span>
                      {group.items.map((item) => (
                        <div
                          key={item.id}
                          className={`log-entry${item.actionType === 'HOLY_WATER' ? ' log-entry-holy-water' : ''}`}
                          style={
                            item.actionType === 'HOLY_WATER'
                              ? { color: '#fde68a', fontWeight: 600 }
                              : undefined
                          }
                        >
                          <span className="log-bullet">•</span>
                          <span>{item.text}</span>
                        </div>
                      ))}
                    </div>
                  ));
                })()
              ) : (
                (publicView?.publicLogs ?? []).map((log, index) => (
                  <div key={index} className="log-entry">
                    <span className="log-bullet">•</span>
                    <span>{log}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="host-public-note">
            <div className="note-title">
              <span aria-hidden="true"><GameIcon name="lock" size={14} /></span>
              <strong>BẢO MẬT TUYỆT ĐỐI BẢNG TRUNG TÂM</strong>
            </div>
            <p>
              Bảng trung tâm không chứa thông tin vai trò của người chơi còn sống. An toàn 100% khi trình chiếu lên TV hoặc iPad.
            </p>
          </div>

          {publicView?.phase === 'GAME_OVER' && (
            <button
              className="host-summary-btn"
              onClick={() => onNavigate?.('summary')}
            >
              Xem giải mã toàn bộ ván đấu ➔
            </button>
          )}
        </aside>
      </div>

      {/* QR Modal */}
      {qrOpen && (
        <div
          className="host-modal-backdrop"
          role="presentation"
          onClick={() => {
            setQrOpen(false);
            qrTrigger.current?.focus();
          }}
        >
          <section
            className="host-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="host-qr-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="host-modal-heading">
              <h2 id="host-qr-title">MẬT MÃ KẾT NỐI BÀN #{roomCode}</h2>
              <button
                ref={qrClose}
                onClick={() => {
                  setQrOpen(false);
                  qrTrigger.current?.focus();
                }}
                aria-label="Đóng"
              >
                ×
              </button>
            </div>

            <div className="host-qr-wrap">
              <div
                dangerouslySetInnerHTML={{ __html: generateQrSvgString(joinDeepLink, 190) }}
                className="host-qr-svg-wrap"
              />
            </div>

            <strong className="host-room-code">#{roomCode}</strong>
            <p className="host-qr-desc">
              Quét mã QR bằng camera điện thoại để kết nối trực tiếp vào bàn đấu.
            </p>

            <div className="host-qr-copy-box">
              <button
                type="button"
                className="host-copy-btn"
                onClick={handleCopyLink}
              >
                <span>
                  {copiedLink ? (
                    <>
                      <GameIcon name="check" size={14} /> Đã sao chép liên kết
                    </>
                  ) : (
                    <>
                      <GameIcon name="link" size={14} /> Sao chép link mời
                    </>
                  )}
                </span>
              </button>
            </div>
          </section>
        </div>
      )}

      <QuickEndGameModal
        isOpen={endGameModalOpen}
        isBusy={isLifecycleBusy}
        onClose={() => {
          if (!isLifecycleBusy) setEndGameModalOpen(false);
        }}
        onRevealAndEnd={handleEndGameToSummary}
        onAbortToLobby={handleAbortGameToLobby}
        onCloseRoom={() => {
          setEndGameModalOpen(false);
          setCloseRoomModalOpen(true);
        }}
      />

      <LeaveOrCloseRoomModal
        isOpen={closeRoomModalOpen}
        variant="host-close"
        isInActiveMatch={isInActiveMatch}
        isBusy={isLifecycleBusy}
        onClose={() => {
          if (!isLifecycleBusy) setCloseRoomModalOpen(false);
        }}
        onSwitchToEndGame={() => {
          setCloseRoomModalOpen(false);
          setEndGameModalOpen(true);
        }}
        onLeaveAndTransfer={async () => {
          setCloseRoomModalOpen(false);
          await actions.leaveRoom();
          onNavigate?.('home');
        }}
        onConfirm={handleHostCloseRoom}
      />

      <ReclaimTicketModal
        isOpen={reclaimModalData !== null}
        playerName={reclaimModalData?.playerName ?? ''}
        reclaimUrl={reclaimModalData?.reclaimUrl ?? ''}
        onClose={() => setReclaimModalData(null)}
      />
    </main>
  );
}
