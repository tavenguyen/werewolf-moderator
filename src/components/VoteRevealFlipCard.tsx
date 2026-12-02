import { useEffect, useState } from 'react';
import { getRoleImage } from '../assets/roles';
import { ROLES_BY_ID } from '../engine/roles';
import type { VoteRevealCard } from '../server/types';
import { GameIcon } from './GameIcons';
import './voteRevealFlipCard.css';

interface VoteRevealFlipCardProps {
  card: VoteRevealCard;
  /** Optional delay in ms before auto-flipping (useful when 2 cards flip in sequence). */
  flipDelayMs?: number;
}

const REVEAL_COPY: Record<
  VoteRevealCard['roleId'],
  { badgeText: string; subText: string; icon: 'crown' | 'alert'; tone: 'royal' | 'jester' }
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
};

export default function VoteRevealFlipCard({
  card,
  flipDelayMs = 320,
}: VoteRevealFlipCardProps) {
  const [isFlipped, setIsFlipped] = useState(false);

  useEffect(() => {
    setIsFlipped(false);
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setIsFlipped(true);
      return;
    }

    const timer = window.setTimeout(() => {
      setIsFlipped(true);
    }, flipDelayMs);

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
