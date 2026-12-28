import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { PlayerId } from '../engine/types';
import { GameIcon } from './GameIcons';
import {
  computeCircularSeatLayout,
  type CircularSeatPlayer,
} from './circularSeatLayout';
import { formatSeatBadge, getDisplaySeatNumber } from '../utils/formatSeat';
import './circularSeatMap.css';

export type { CircularSeatPlayer };

export type CircularSeatMapVariant =
  | 'default'
  | 'poison'
  | 'hoodlum'
  | 'piedpiper'
  | 'day-vote'
  | 'mayor';

export type SeatReactionBubble = {
  id: string;
  emoji?: string;
  label?: string;
  kind?: 'EMOJI' | 'MEME';
};

export type CircularSeatMapProps = {
  targets?: PlayerId[];
  players: CircularSeatPlayer[];
  selectedIds?: PlayerId[];
  myPlayerId?: PlayerId | null;
  dousedPlayerIds?: PlayerId[];
  seatReactions?: Record<PlayerId, SeatReactionBubble>;
  isSingleDevice?: boolean;
  selectable?: boolean;
  allowGridToggle?: boolean;
  showOrderBadge?: boolean;
  centerIcon: ReactNode;
  centerSubtext?: string;
  ariaLabel: string;
  disabled?: boolean;
  variant?: CircularSeatMapVariant;
  onSelect?: (targetId: PlayerId) => void;
};

/**
 * Sơ đồ ghế vòng tròn dùng chung cho cả pha Đêm và pha Ngày:
 * sắp xếp theo seatIndex, tự chia 2 vòng so le khi >= 12 ghế,
 * hiển thị rõ "(Bạn)" tại vị trí của người chơi, trạng thái sống/chết,
 * huy hiệu Trưởng làng, dấu hiệu dính dầu và các hiệu ứng trăng.
 */
export default function CircularSeatMap({
  targets = [],
  players,
  selectedIds = [],
  myPlayerId = null,
  dousedPlayerIds = [],
  seatReactions,
  isSingleDevice = false,
  selectable = true,
  allowGridToggle,
  showOrderBadge = false,
  centerIcon,
  centerSubtext,
  ariaLabel,
  disabled = false,
  variant = 'default',
  onSelect,
}: CircularSeatMapProps) {
  const [isRotated, setIsRotated] = useState(false);
  const [preferGrid, setPreferGrid] = useState(false);
  const [containerSizePx, setContainerSizePx] = useState(340);
  const mapRef = useRef<HTMLDivElement | null>(null);

  const { items, isDense, metrics } = computeCircularSeatLayout({
    players,
    targets,
    selectedIds,
    myPlayerId,
    dousedPlayerIds,
    isSingleDevice,
    selectable,
    isRotated,
    containerSizePx,
  });

  const canToggleGrid = allowGridToggle ?? isDense;
  const showGrid = canToggleGrid && preferGrid;

  useEffect(() => {
    if (showGrid) return;
    const node = mapRef.current;
    if (!node) return;

    const updateSize = (width: number) => {
      if (width > 0) {
        setContainerSizePx(Math.round(width));
      }
    };

    const initialWidth = node.getBoundingClientRect().width;
    if (initialWidth > 0) {
      updateSize(initialWidth);
    }

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? node.getBoundingClientRect().width;
      updateSize(width);
    });
    observer.observe(node);

    return () => {
      observer.disconnect();
    };
  }, [showGrid]);

  const mapStyle = {
    '--seat-center-size': `${metrics.centerSizePx.toFixed(1)}px`,
    '--seat-node-w': `${metrics.nodeWidthPx.toFixed(1)}px`,
    '--seat-node-h': `${metrics.nodeHeightPx.toFixed(1)}px`,
    '--seat-name-max-w': `${metrics.nameMaxWidthPx.toFixed(1)}px`,
    '--seat-font-size': `${metrics.fontSizePx.toFixed(2)}px`,
    '--seat-pad-y': `${metrics.verticalPadPx}px`,
  } as CSSProperties;
  const resolvedCenterSubtext =
    centerSubtext ??
    (selectable
      ? `${targets.length} hợp lệ`
      : `${items.filter((item) => !item.isDead).length}/${items.length} sống`);

  return (
    <div className="circular-seat-map-wrap">
      <div className="circular-seat-toolbar">
        {!showGrid && (
          <button
            type="button"
            className={`circular-rotate-btn ${isRotated ? 'is-rotated' : ''}`}
            aria-pressed={isRotated}
            onClick={() => setIsRotated((prev) => !prev)}
          >
            ↻ Xoay 180°
          </button>
        )}
        {canToggleGrid && (
          <button
            type="button"
            className={`circular-rotate-btn ${showGrid ? 'is-rotated' : ''}`}
            aria-pressed={showGrid}
            onClick={() => setPreferGrid((prev) => !prev)}
          >
            {showGrid ? '◎ Sơ đồ tròn' : '⊞ Dạng lưới'}
          </button>
        )}
      </div>

      {showGrid ? (
        <div
          className="circular-seat-grid"
          role={selectable ? 'group' : 'list'}
          aria-label={ariaLabel}
        >
          {items.map((item) => {
            const { player, isDead, isAvailable, isSelf, isDoused, orderIdx, isSelected } = item;
            const seatReaction = seatReactions?.[player.id];
            const variantClass =
              isSelected && variant !== 'default' ? `${variant}-selected` : '';
            const orderLabel = showOrderBadge && isSelected ? `, đã chọn #${orderIdx + 1}` : '';
            const mayorLabel = player.isMayor ? ', Trưởng làng' : '';
            const seatAriaLabel = `Ghế #${getDisplaySeatNumber(player.seatIndex, players)} ${player.name}${isSelf ? ' (Bạn)' : ''}${mayorLabel}${isDead ? ' (Đã chết)' : ''}${orderLabel}`;

            const cardContent = (
              <>
                {seatReaction && (
                  <span
                    key={seatReaction.id}
                    className={`seat-reaction-bubble ${seatReaction.kind === 'MEME' ? 'is-meme' : 'is-emoji'}`}
                    aria-hidden="true"
                  >
                    {seatReaction.kind === 'MEME' ? (
                      <>
                        <span className="seat-reaction-bubble-sound">🔊</span>
                        <span className="seat-reaction-bubble-text">
                          {seatReaction.emoji ? `${seatReaction.emoji} ` : ''}
                          {seatReaction.label ?? 'Meme'}
                        </span>
                      </>
                    ) : (
                      <span className="seat-reaction-bubble-emoji">
                        {seatReaction.emoji ?? seatReaction.label ?? '✨'}
                      </span>
                    )}
                  </span>
                )}
                <div className="circular-seat-grid-meta">
                  <div className="circular-seat-grid-header">
                    <span className="circular-seat-grid-num">
                      {formatSeatBadge(player.seatIndex, players)}
                    </span>
                    <span className="circular-seat-grid-name">{player.name}</span>
                    {isSelf && <span className="circular-seat-self-tag">(Bạn)</span>}
                  </div>
                  {(isDead ||
                    player.isMayor ||
                    player.voteWeight === 0 ||
                    player.isFury ||
                    (player.penaltyVotes ?? 0) > 0 ||
                    isDoused) && (
                    <div className="circular-seat-grid-sub">
                      {player.isMayor && (
                        <span className="circular-seat-grid-pill is-mayor">
                          <GameIcon name="crown" size={11} /> Trưởng làng
                        </span>
                      )}
                      {!isDead && player.voteWeight === 0 && (
                        <span className="circular-seat-grid-pill is-novote">Mất quyền</span>
                      )}
                      {!isDead && player.isFury && (
                        <span className="circular-seat-grid-pill is-fury">2 phiếu</span>
                      )}
                      {!isDead && (player.penaltyVotes ?? 0) > 0 && (
                        <span className="circular-seat-grid-pill is-penalty">
                          +{player.penaltyVotes} bất lợi
                        </span>
                      )}
                      {isDoused && (
                        <span className="circular-seat-grid-pill is-doused">🔥 Dính dầu</span>
                      )}
                      {isDead && (
                        <span className="circular-seat-grid-pill is-dead">Đã chết</span>
                      )}
                    </div>
                  )}
                </div>
                <span className="circular-seat-grid-marker" aria-hidden="true">
                  {isDead
                    ? '✕'
                    : !selectable
                    ? '●'
                    : !isAvailable
                    ? '—'
                    : showOrderBadge && isSelected
                    ? `#${orderIdx + 1}`
                    : isSelected
                    ? '✓'
                    : '○'}
                </span>
              </>
            );

            const cardClasses = [
              'circular-seat-grid-card',
              isSelected ? 'selected' : '',
              variantClass,
              isDead ? 'is-dead' : '',
              selectable && !isAvailable ? 'is-unavailable' : '',
              !selectable ? 'is-readonly' : '',
              isSelf ? 'is-self' : '',
            ]
              .filter(Boolean)
              .join(' ');

            if (!selectable) {
              return (
                <div
                  key={`${variant}-grid-${player.id}`}
                  role="listitem"
                  aria-label={seatAriaLabel}
                  className={cardClasses}
                >
                  {cardContent}
                </div>
              );
            }

            return (
              <button
                type="button"
                key={`${variant}-grid-${player.id}`}
                disabled={disabled || !isAvailable}
                aria-pressed={isSelected}
                aria-label={seatAriaLabel}
                onClick={() => {
                  if (isAvailable && onSelect) onSelect(player.id);
                }}
                className={cardClasses}
              >
                {cardContent}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          ref={mapRef}
          className={`circular-seat-map ${isDense ? 'is-dense' : ''}`}
          style={mapStyle}
          data-count={items.length}
          role={selectable ? 'group' : 'list'}
          aria-label={ariaLabel}
        >
          <div className="circular-seat-center" aria-hidden="true">
            <span>{centerIcon}</span>
            <small>{resolvedCenterSubtext}</small>
          </div>

          {items.map((item) => {
            const {
              player,
              leftPct,
              topPct,
              isDead,
              isAvailable,
              isSelf,
              isDoused,
              orderIdx,
              isSelected,
            } = item;
            const seatReaction = seatReactions?.[player.id];
            const variantClass =
              isSelected && variant !== 'default' ? `${variant}-selected` : '';
            const orderLabel = showOrderBadge && isSelected ? `, đã chọn #${orderIdx + 1}` : '';
            const mayorLabel = player.isMayor ? ', Trưởng làng' : '';
            const seatAriaLabel = `Ghế #${getDisplaySeatNumber(player.seatIndex, players)} ${player.name}${isSelf ? ' (Bạn)' : ''}${mayorLabel}${isDead ? ' (Đã chết)' : ''}${orderLabel}`;

            const nodeClasses = [
              'circular-seat-node',
              isSelected ? 'selected' : '',
              variantClass,
              isDead ? 'is-dead' : '',
              selectable && !isAvailable ? 'is-unavailable' : '',
              !selectable ? 'is-readonly' : '',
              isSelf ? 'is-self' : '',
            ]
              .filter(Boolean)
              .join(' ');

            const nodeStyle = {
              left: `${leftPct.toFixed(2)}%`,
              top: `${topPct.toFixed(2)}%`,
            };

            const nodeContent = (
              <>
                {seatReaction && (
                  <span
                    key={seatReaction.id}
                    className={`seat-reaction-bubble ${seatReaction.kind === 'MEME' ? 'is-meme' : 'is-emoji'}`}
                    aria-hidden="true"
                  >
                    {seatReaction.kind === 'MEME' ? (
                      <>
                        <span className="seat-reaction-bubble-sound">🔊</span>
                        <span className="seat-reaction-bubble-text">
                          {seatReaction.emoji ? `${seatReaction.emoji} ` : ''}
                          {seatReaction.label ?? 'Meme'}
                        </span>
                      </>
                    ) : (
                      <span className="seat-reaction-bubble-emoji">
                        {seatReaction.emoji ?? seatReaction.label ?? '✨'}
                      </span>
                    )}
                  </span>
                )}
                {isSelf && (
                  <span className="circular-seat-self-badge" aria-hidden="true">
                    (Bạn)
                  </span>
                )}
                {showOrderBadge && isSelected ? (
                  <span className="circular-seat-order-badge" aria-hidden="true">
                    #{orderIdx + 1}
                  </span>
                ) : isDead ? (
                  <span className="circular-seat-dead-badge" aria-hidden="true">
                    ✕
                  </span>
                ) : player.isMayor ? (
                  <span
                    className="circular-seat-mayor-badge"
                    aria-hidden="true"
                    title="Trưởng làng"
                  >
                    <GameIcon name="crown" size={11} />
                  </span>
                ) : null}
                {isDoused ? (
                  <span className="circular-seat-doused-tag" aria-hidden="true" title="Bị tẩm dầu">
                    🔥
                  </span>
                ) : !isDead && (player.penaltyVotes ?? 0) > 0 ? (
                  <span
                    className="circular-seat-penalty-badge"
                    aria-hidden="true"
                    title={`+${player.penaltyVotes} phiếu bất lợi`}
                  >
                    +{player.penaltyVotes}
                  </span>
                ) : null}
                {!isDead && player.voteWeight === 0 ? (
                  <span
                    className="circular-seat-novote-badge"
                    aria-hidden="true"
                    title="Đã mất quyền vote"
                  >
                    0p
                  </span>
                ) : !isDead && player.isFury ? (
                  <span
                    className="circular-seat-fury-badge"
                    aria-hidden="true"
                    title="2 phiếu biểu quyết"
                  >
                    2p
                  </span>
                ) : null}
                <span className="circular-seat-num">
                  {formatSeatBadge(player.seatIndex, players)}
                </span>
                <span className="circular-seat-name">{player.name}</span>
              </>
            );

            if (!selectable) {
              return (
                <div
                  key={`${variant}-${player.id}`}
                  role="listitem"
                  aria-label={seatAriaLabel}
                  style={nodeStyle}
                  className={nodeClasses}
                >
                  {nodeContent}
                </div>
              );
            }

            return (
              <button
                type="button"
                key={`${variant}-${player.id}`}
                disabled={disabled || !isAvailable}
                aria-pressed={isSelected}
                aria-label={seatAriaLabel}
                onClick={() => {
                  if (isAvailable && onSelect) onSelect(player.id);
                }}
                style={nodeStyle}
                className={nodeClasses}
              >
                {nodeContent}
              </button>
            );
          })}
        </div>
      )}

      {!showGrid && (
        <div className="circular-seat-orientation" aria-hidden="true">
          <span>▲ Cạnh dưới / Cổng sạc</span>
        </div>
      )}
    </div>
  );
}
