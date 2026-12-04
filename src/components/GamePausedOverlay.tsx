import { useState } from 'react';
import { audioController } from '../audio/audioController';
import { formatTime } from '../utils/formatTime';
import { GameIcon } from './GameIcons';
import './gamePausedOverlay.css';

interface GamePausedOverlayProps {
  isPaused: boolean;
  isHost: boolean;
  remainingSeconds?: number | null;
  onResume: () => Promise<void> | void;
  phaseLabel?: string;
}

export default function GamePausedOverlay({
  isPaused,
  isHost,
  remainingSeconds,
  onResume,
  phaseLabel,
}: GamePausedOverlayProps) {
  const [isResuming, setIsResuming] = useState(false);

  if (!isPaused) return null;

  const handleResume = async () => {
    if (!isHost || isResuming) return;
    void audioController.unlockAudio();
    setIsResuming(true);
    try {
      await onResume();
    } finally {
      setIsResuming(false);
    }
  };

  return (
    <div
      className="game-paused-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-paused-overlay-title"
    >
      <div className="game-paused-card">
        <div className="game-paused-icon" aria-hidden="true">
          <GameIcon name="pause" size={24} />
        </div>

        <h2 id="game-paused-overlay-title" className="game-paused-title">
          VÁN ĐẤU ĐANG TẠM DỪNG
        </h2>

        <div className="game-paused-meta">
          {phaseLabel && <span className="game-paused-phase-pill">{phaseLabel}</span>}
          {remainingSeconds != null && Number.isFinite(remainingSeconds) && (
            <span className="game-paused-time-badge">
              <GameIcon name="clock" size={13} />
              <span>{formatTime(Math.max(0, remainingSeconds))}</span>
            </span>
          )}
        </div>

        <p className="game-paused-desc">
          Mọi đồng hồ và lượt thao tác đang được đóng băng an toàn.
        </p>

        {isHost ? (
          <button
            type="button"
            className="game-paused-resume-btn"
            disabled={isResuming}
            onClick={() => void handleResume()}
          >
            <GameIcon name="play" size={16} />
            <span>{isResuming ? 'Đang tiếp tục...' : 'Tiếp tục ván đấu'}</span>
          </button>
        ) : (
          <p className="game-paused-waiting" role="status">
            Đang chờ Quản trò tiếp tục...
          </p>
        )}
      </div>
    </div>
  );
}
