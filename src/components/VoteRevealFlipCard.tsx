import { useEffect, useRef, useState } from 'react';
import { getRoleImage } from '../assets/roles';
import { ROLES_BY_ID } from '../engine/roles';
import type { VoteRevealCard } from '../server/types';
import { GameIcon, type GameIconName } from './GameIcons';
import './voteRevealFlipCard.css';

interface VoteRevealFlipCardProps {
  card: VoteRevealCard;
  /** Optional delay in ms before auto-flipping (useful when 2 cards flip in sequence). */
  flipDelayMs?: number;
  /** Optional callback invoked once when the card flips open. */
  onFlip?: (card: VoteRevealCard) => void;
}

const REVEAL_COPY: Record<
  VoteRevealCard['roleId'],
  {
    badgeText: string;
    subText: string;
    icon: GameIconName;
    tone: 'royal' | 'jester' | 'hunter' | 'tanner' | 'angel';
  }
> = {
  prince: {
    badgeText: 'Lật bài thoát chết',
    subText: 'Án treo cổ bị hủy — Giữ nguyên quyền bỏ phiếu.',
    icon: 'crown',
    tone: 'royal',
  },
  village_idiot: {
    badgeText: 'Lật bài thoát chết',
    subText: 'Thoát chết nhưng mất quyền bỏ phiếu vĩnh viễn.',
    icon: 'alert',
    tone: 'jester',
  },
  hunter: {
    badgeText: 'Lật bài Thợ săn',
    subText: 'Bị treo cổ — Bắn phát súng cuối cùng kéo theo 1 người!',
    icon: 'target',
    tone: 'hunter',
  },
  tanner: {
    badgeText: 'Lật bài Kẻ chán đời',
    subText: 'Bị treo cổ đúng như ý nguyện — Giành chiến thắng ngay!',
    icon: 'mask',
    tone: 'tanner',
  },
  angel: {
    badgeText: 'Lật bài Thiên sứ',
    subText: 'Bị treo cổ ngay Ngày 1 — Giành chiến thắng tuyệt đối!',
    icon: 'sun',
    tone: 'angel',
  },
};

export default function VoteRevealFlipCard({
  card,
  flipDelayMs = 320,
  onFlip,
}: VoteRevealFlipCardProps) {
  const [isFlipped, setIsFlipped] = useState(false);
  const onFlipRef = useRef(onFlip);
  onFlipRef.current = onFlip;
  const hasTriggeredFlipRef = useRef(false);

  useEffect(() => {
    setIsFlipped(false);
    hasTriggeredFlipRef.current = false;

    const triggerFlip = () => {
      setIsFlipped(true);
      if (!hasTriggeredFlipRef.current) {
        hasTriggeredFlipRef.current = true;
        onFlipRef.current?.(card);
      }
    };

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      triggerFlip();
      return;
    }

    const timer = window.setTimeout(triggerFlip, flipDelayMs);

    return () => window.clearTimeout(timer);
  }, [card.playerId, card.roleId, card.roundNumber, flipDelayMs]);

  const role = ROLES_BY_ID[card.roleId];
  const roleImage = getRoleImage(card.roleId);
  const copy = REVEAL_COPY[card.roleId];

  return (
    <div className={`vote-reveal-card-wrap tone-${copy.tone}`} aria-live="polite">
      <button
        type="button"
        className={`vote-reveal-flip-card ${isFlipped ? 'is-flipped' : ''}`}
        onClick={() => setIsFlipped((prev) => !prev)}
        aria-label={`${card.playerName} (${role?.nameVi ?? card.roleId}) — ${copy.badgeText}. Nhấn để lật lại thẻ.`}
        aria-pressed={isFlipped}
      >
        <span className="vote-reveal-card-inner">
          {/* Mặt lưng: Lá bài úp trước khoảnh khắc lật */}
          <span className="vote-reveal-face vote-reveal-back" aria-hidden={isFlipped}>
            <span className="vote-reveal-back-frame">
              <span className="vote-reveal-back-crest">
                <GameIcon name="scale" size={24} />
              </span>
              <span className="vote-reveal-back-seat">#{card.seatIndex}</span>
              <strong className="vote-reveal-back-name">{card.playerName}</strong>
              <span className="vote-reveal-back-hint">Đang lật bài...</span>
            </span>
          </span>

          {/* Mặt trước: Chân dung vai trò lộ diện */}
          <span className="vote-reveal-face vote-reveal-front" aria-hidden={!isFlipped}>
            {roleImage && (
              <img
                src={roleImage}
                alt={role?.nameVi ?? card.roleId}
                className="vote-reveal-art"
              />
            )}
            <span className="vote-reveal-scrim" aria-hidden="true" />
            <span className="vote-reveal-front-content">
              <span className="vote-reveal-pill">
                <GameIcon name={copy.icon} size={14} />
                <span>{copy.badgeText}</span>
              </span>
              <span className="vote-reveal-role-title">{role?.nameVi ?? card.roleId}</span>
              <span className="vote-reveal-player-meta">
                #{card.seatIndex} {card.playerName}
              </span>
              <span className="vote-reveal-subtext">{copy.subText}</span>
            </span>
          </span>
        </span>
      </button>
    </div>
  );
}
