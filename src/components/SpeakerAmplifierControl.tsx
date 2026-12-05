import { useEffect, useRef, useState } from 'react';
import {
  audioController,
  type AudioAmplifierState,
  type SpeakerTestFeedback,
} from '../audio/audioController';
import {
  AMPLIFIER_PRESETS,
  MAX_AMPLIFIER_PERCENT,
  MIN_AMPLIFIER_PERCENT,
  type AmplifierZone,
} from '../audio/audioAmplifierEffect';
import { GameIcon } from './GameIcons';
import './speakerAmplifierControl.css';

interface SpeakerAmplifierControlProps {
  variant?: 'compact' | 'header' | 'inline';
  allowTestSample?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

const AMPLIFIER_STEP_PERCENT = 25;

const ZONE_LABELS: Readonly<Record<AmplifierZone, string>> = {
  muted: 'Tắt',
  normal: 'Chuẩn',
  boost: 'Rõ giọng',
  max: 'Phòng ồn · Chống rè',
};

export default function SpeakerAmplifierControl({
  variant = 'header',
  allowTestSample = false,
  align = 'right',
  className = '',
}: SpeakerAmplifierControlProps) {
  const [ampState, setAmpState] = useState<AudioAmplifierState>(() =>
    audioController.getAmplifierState()
  );
  const [isOpen, setIsOpen] = useState(false);
  const [isTestingSample, setIsTestingSample] = useState(false);
  const [sampleFeedback, setSampleFeedback] = useState<SpeakerTestFeedback | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isTestingRef = useRef(false);

  useEffect(() => {
    return audioController.subscribeAmplifierState((next) => {
      setAmpState(next);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (isTestingRef.current) {
        audioController.stopVoice();
        isTestingRef.current = false;
      }
    };
  }, []);

  useEffect(() => {
    if (isOpen) return;
    if (isTestingRef.current) {
      audioController.stopVoice();
      isTestingRef.current = false;
      setIsTestingSample(false);
    }
    setSampleFeedback(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const isSilenced = ampState.isMuted || ampState.levelPercent === 0;
  const showReadout = variant === 'inline' || ampState.levelPercent > 100;

  const handleTogglePopover = () => {
    void audioController.unlockAudio();
    setIsOpen((prev) => !prev);
  };

  const handleStep = (delta: number) => {
    void audioController.unlockAudio();
    const next = Math.max(
      MIN_AMPLIFIER_PERCENT,
      Math.min(MAX_AMPLIFIER_PERCENT, ampState.levelPercent + delta)
    );
    audioController.setVoiceAmplifierLevel(next);
  };

  const handleRangeChange = (rawValue: number) => {
    void audioController.unlockAudio();
    audioController.setVoiceAmplifierLevel(rawValue);
  };

  const handleToggleMasterMute = () => {
    void audioController.unlockAudio();
    audioController.toggleMute();
  };

  const handleToggleSample = () => {
    if (isTestingSample) {
      audioController.stopVoice();
      isTestingRef.current = false;
      setIsTestingSample(false);
      setSampleFeedback(null);
      return;
    }
    isTestingRef.current = true;
    setIsTestingSample(true);
    setSampleFeedback({
      tone: 'playing',
      message: 'Đang kích hoạt loa và tải giọng mẫu...',
      hint: null,
      canRetry: false,
    });
    audioController.playSpeakerTestSample('day_prince_reveal_v2', {
      durationMs: 4500,
      autoRecoverVolume: true,
      onOutcome: (outcome) => {
        setSampleFeedback(outcome.feedback);
        if (!outcome.ok) {
          isTestingRef.current = false;
          setIsTestingSample(false);
        }
      },
      onComplete: () => {
        isTestingRef.current = false;
        setIsTestingSample(false);
        setSampleFeedback((prev) => (prev?.tone === 'playing' ? null : prev));
      },
    });
  };

  return (
    <div
      ref={containerRef}
      className={`speaker-amp-control variant-${variant} ${className}`.trim()}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`speaker-amp-trigger ${isSilenced ? 'is-muted' : ''} ${
          ampState.levelPercent > 100 && !ampState.isMuted ? 'is-boosted' : ''
        }`}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={`Khuếch đại loa Quản trò (${isSilenced ? 'Đang tắt' : `${ampState.levelPercent}%`})`}
        title="Khuếch đại loa Quản trò"
        onClick={handleTogglePopover}
      >
        <GameIcon name={isSilenced ? 'volumeOff' : 'volumeOn'} size={15} />
        {showReadout && (
          <span className="speaker-amp-trigger-readout">
            {isSilenced ? 'Tắt' : `${ampState.levelPercent}%`}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          className={`speaker-amp-popover align-${align}`}
          role="dialog"
          aria-label="Khuếch đại loa Quản trò"
        >
          <div className="speaker-amp-pop-head">
            <span className="speaker-amp-pop-title">Khuếch đại loa</span>
            <div className="speaker-amp-pop-metrics">
              <strong className="speaker-amp-pop-value">{ampState.levelPercent}%</strong>
              <span className={`speaker-amp-zone-badge zone-${ampState.zone}`}>
                {ZONE_LABELS[ampState.zone]}
              </span>
            </div>
          </div>

          <div className="speaker-amp-slider-row">
            <button
              type="button"
              className="speaker-amp-step-btn"
              onClick={() => handleStep(-AMPLIFIER_STEP_PERCENT)}
              disabled={ampState.levelPercent <= MIN_AMPLIFIER_PERCENT}
              aria-label={`Giảm ${AMPLIFIER_STEP_PERCENT}%`}
            >
              {`−${AMPLIFIER_STEP_PERCENT}%`}
            </button>
            <input
              type="range"
              className="speaker-amp-range"
              min={MIN_AMPLIFIER_PERCENT}
              max={MAX_AMPLIFIER_PERCENT}
              step={5}
              value={ampState.levelPercent}
              onChange={(e) => handleRangeChange(Number(e.target.value))}
              aria-label="Mức khuếch đại giọng Quản trò"
            />
            <button
              type="button"
              className="speaker-amp-step-btn"
              onClick={() => handleStep(AMPLIFIER_STEP_PERCENT)}
              disabled={ampState.levelPercent >= MAX_AMPLIFIER_PERCENT}
              aria-label={`Tăng ${AMPLIFIER_STEP_PERCENT}%`}
            >
              {`+${AMPLIFIER_STEP_PERCENT}%`}
            </button>
          </div>

          <div className="speaker-amp-presets" role="group" aria-label="Mức đặt nhanh">
            {AMPLIFIER_PRESETS.map((preset) => {
              const isSelected = ampState.levelPercent === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`speaker-amp-preset-btn ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => handleRangeChange(preset)}
                >
                  {preset}%
                </button>
              );
            })}
          </div>

          <div className="speaker-amp-actions">
            <button
              type="button"
              className={`speaker-amp-action-btn ${ampState.isMuted ? 'is-muted' : ''}`}
              aria-pressed={ampState.isMuted}
              onClick={handleToggleMasterMute}
            >
              <GameIcon name={ampState.isMuted ? 'volumeOff' : 'volumeOn'} size={14} />
              <span>{ampState.isMuted ? 'Đang tắt tiếng' : 'Tắt tiếng tổng'}</span>
            </button>

            {allowTestSample && (
              <button
                type="button"
                className={`speaker-amp-action-btn is-sample ${isTestingSample ? 'is-testing' : ''}`}
                aria-pressed={isTestingSample}
                onClick={handleToggleSample}
              >
                <GameIcon name={isTestingSample ? 'pause' : 'play'} size={14} />
                <span>{isTestingSample ? 'Dừng thử' : 'Thử loa'}</span>
              </button>
            )}
          </div>

          {sampleFeedback && (
            <div
              className={`speaker-amp-feedback tone-${sampleFeedback.tone}`}
              role={sampleFeedback.tone === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              <p className="speaker-amp-feedback-msg">{sampleFeedback.message}</p>
              {sampleFeedback.hint && (
                <p className="speaker-amp-feedback-hint">{sampleFeedback.hint}</p>
              )}
            </div>
          )}

          <p className="speaker-amp-caption">
            Tối ưu rõ lời NELE/SSDRC cho loa điện thoại: cắt ù trầm, nâng dải giọng nói &amp; chống rè tự động.
          </p>
        </div>
      )}
    </div>
  );
}
