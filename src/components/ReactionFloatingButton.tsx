import { useEffect, useMemo, useState } from 'react';
import { useGameSession } from '../adapters/useGameSession';
import {
  CUSTOM_EMOJI_MANIFEST,
  searchCustomEmojis,
} from '../audio/customEmojiManifest';
import {
  MEME_SOUNDBOARD_ITEMS,
  resolveReactionEffect,
} from '../audio/memeSoundboard';
import { formatSeatBadge } from '../utils/formatSeat';
import ReactionFloatingOverlay from './ReactionFloatingOverlay';
import './reactionPicker.css';

const STICKER_PAGE_SIZE = 32;
const STICKER_COOLDOWN_FALLBACK_MS = 3000;
const MEME_COOLDOWN_FALLBACK_MS = 8000;

export default function ReactionFloatingButton() {
  const { state, actions, deviceMode, latestReactionToast, floatingReactions } = useGameSession();

  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'sticker' | 'meme'>('sticker');
  const [stickerQuery, setStickerQuery] = useState('');
  const [stickerVisibleCount, setStickerVisibleCount] = useState(STICKER_PAGE_SIZE);
  const [brokenStickerIds, setBrokenStickerIds] = useState<Set<string>>(() => new Set());
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isSending, setIsSending] = useState(false);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const publicView = state.publicView;
  const privateView = state.privateView;
  const phase = publicView?.phase;
  const players = publicView?.players ?? [];

  const isSingleDevice = deviceMode === 'SINGLE_DEVICE';
  const isHiddenPhase = phase === 'FIRST_NIGHT_SETUP' || phase === 'NIGHT';
  const isActiveDayPhase = Boolean(
    phase && phase !== 'LOBBY' && phase !== 'GAME_OVER' && !isHiddenPhase
  );
  const reactionsDisabled = Boolean(publicView?.reactionsDisabled);

  const myPlayerId =
    state.playerId ?? privateView?.playerId ?? state.hostView?.hostPlayerId ?? null;
  const myPublicPlayer = myPlayerId ? players.find((p) => p.id === myPlayerId) : undefined;
  const isCurrentPlayerAlive = privateView
    ? privateView.isAlive
    : (myPublicPlayer?.isAlive ?? true);
  const isCurrentPlayerMuted = Boolean(
    myPlayerId &&
      (publicView?.mutedPlayerId === myPlayerId ||
        publicView?.mutedPlayerIds?.includes(myPlayerId) ||
        publicView?.voodooSilencedPlayerId === myPlayerId)
  );

  const canShowPicker =
    !isSingleDevice &&
    !reactionsDisabled &&
    !isHiddenPhase &&
    !(isActiveDayPhase && (!isCurrentPlayerAlive || isCurrentPlayerMuted));

  const canShowToast =
    !isSingleDevice &&
    !isHiddenPhase &&
    latestReactionToast !== null &&
    latestReactionToast.kind === 'MEME';

  const canShowFloatingOverlay =
    !isSingleDevice && !isHiddenPhase && floatingReactions.length > 0;

  useEffect(() => {
    setCooldownUntil(0);
    setErrorNotice(null);
  }, [state.roomCode]);

  useEffect(() => {
    if (!canShowPicker && isOpen) {
      setIsOpen(false);
    }
  }, [canShowPicker, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    setNowMs(Date.now());
    const intervalId = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= cooldownUntil) {
        window.clearInterval(intervalId);
      }
    }, 250);
    return () => window.clearInterval(intervalId);
  }, [cooldownUntil]);

  const remainingCooldownSec =
    cooldownUntil > nowMs ? Math.ceil((cooldownUntil - nowMs) / 1000) : 0;
  const isCoolingDown = remainingCooldownSec > 0;

  const trimmedStickerQuery = stickerQuery.trim();
  const filteredStickers = useMemo(() => {
    if (CUSTOM_EMOJI_MANIFEST.length === 0) return [];
    if (!trimmedStickerQuery) return CUSTOM_EMOJI_MANIFEST;
    return searchCustomEmojis(trimmedStickerQuery);
  }, [trimmedStickerQuery]);

  const visibleStickers = useMemo(
    () => filteredStickers.slice(0, stickerVisibleCount),
    [filteredStickers, stickerVisibleCount]
  );
  const hasMoreStickers = filteredStickers.length > stickerVisibleCount;

  const markStickerBroken = (stickerId: string) => {
    setBrokenStickerIds((prev) => {
      if (prev.has(stickerId)) return prev;
      const next = new Set(prev);
      next.add(stickerId);
      return next;
    });
  };

  const handleSendCustomEmoji = async (customEmojiId: string) => {
    if (isSending || isCoolingDown || brokenStickerIds.has(customEmojiId)) return;
    setIsSending(true);
    setErrorNotice(null);
    try {
      const result = await actions.sendReaction({
        kind: 'CUSTOM_EMOJI',
        customEmojiId,
        effect: resolveReactionEffect('random'),
      });
      const nextUntil =
        result?.cooldownUntil && result.cooldownUntil > Date.now()
          ? result.cooldownUntil
          : Date.now() + STICKER_COOLDOWN_FALLBACK_MS;
      setNowMs(Date.now());
      setCooldownUntil(nextUntil);
      setIsOpen(false);
    } catch (err: unknown) {
      setErrorNotice(
        err instanceof Error && err.message ? err.message : 'Không thể gửi sticker lúc này.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSendMeme = async (memeId: string) => {
    if (isSending || isCoolingDown) return;
    setIsSending(true);
    setErrorNotice(null);
    try {
      const result = await actions.sendReaction({ kind: 'MEME', memeId });
      const nextUntil =
        result?.cooldownUntil && result.cooldownUntil > Date.now()
          ? result.cooldownUntil
          : Date.now() + MEME_COOLDOWN_FALLBACK_MS;
      setNowMs(Date.now());
      setCooldownUntil(nextUntil);
      setIsOpen(false);
    } catch (err: unknown) {
      setErrorNotice(
        err instanceof Error && err.message ? err.message : 'Không thể phát Sound Meme lúc này.'
      );
    } finally {
      setIsSending(false);
    }
  };

  if (!canShowPicker && !canShowToast && !canShowFloatingOverlay) {
    return null;
  }

  const toastSeatPrefix =
    latestReactionToast && latestReactionToast.seatIndex != null
      ? `${formatSeatBadge(latestReactionToast.seatIndex, players)} `
      : '';

  return (
    <>
      {canShowFloatingOverlay && (
        <ReactionFloatingOverlay bursts={floatingReactions} players={players} />
      )}

      {canShowToast && latestReactionToast && (
        <div className="reaction-toast-layer" aria-live="polite" aria-atomic="true">
          <div key={latestReactionToast.id} className="reaction-toast-pill">
            <span className="reaction-toast-sender">
              {toastSeatPrefix}
              {latestReactionToast.senderName}
            </span>
            <span className="reaction-toast-sep" aria-hidden="true">
              ·
            </span>
            <span className="reaction-toast-payload is-meme">
              <span aria-hidden="true">🔊</span>
              <span>
                {latestReactionToast.emoji ? `${latestReactionToast.emoji} ` : ''}
                {latestReactionToast.label ?? 'Sound Meme'}
              </span>
            </span>
          </div>
        </div>
      )}

      {canShowPicker && (
        <>
          {isOpen && (
            <button
              type="button"
              className="reaction-backdrop"
              aria-label="Đóng bảng sticker và sound meme"
              onClick={() => setIsOpen(false)}
            />
          )}

          <div className="reaction-fab-anchor">
            {isOpen && (
              <section
                className="reaction-popover"
                role="dialog"
                aria-label="Bảng sticker và sound meme"
              >
                <div className="reaction-popover-header">
                  <div className="reaction-tabs" role="tablist" aria-label="Loại phản ứng">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'sticker'}
                      className={`reaction-tab-btn ${activeTab === 'sticker' ? 'is-active' : ''}`}
                      onClick={() => {
                        setActiveTab('sticker');
                        setErrorNotice(null);
                      }}
                    >
                      Sticker
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'meme'}
                      className={`reaction-tab-btn ${activeTab === 'meme' ? 'is-active' : ''}`}
                      onClick={() => {
                        setActiveTab('meme');
                        setErrorNotice(null);
                      }}
                    >
                      Meme
                    </button>
                  </div>

                  <div className="reaction-header-right">
                    {isCoolingDown && (
                      <span className="reaction-cooldown-pill" aria-live="off">
                        {remainingCooldownSec}s
                      </span>
                    )}
                    <button
                      type="button"
                      className="reaction-close-btn"
                      aria-label="Đóng bảng sticker và sound meme"
                      onClick={() => setIsOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                </div>

                {errorNotice && (
                  <div className="reaction-error-banner" role="alert">
                    {errorNotice}
                  </div>
                )}

                {activeTab === 'sticker' ? (
                  <>
                    {CUSTOM_EMOJI_MANIFEST.length > 0 && (
                      <div className="reaction-search-row">
                        <input
                          type="text"
                          className="reaction-search-input"
                          value={stickerQuery}
                          onChange={(e) => {
                            setStickerQuery(e.target.value);
                            setStickerVisibleCount(STICKER_PAGE_SIZE);
                          }}
                          placeholder="Tìm sticker (VD: pepe, cat, sus...)"
                          aria-label="Tìm sticker"
                          autoComplete="off"
                          spellCheck={false}
                        />
                      </div>
                    )}

                    <div className="reaction-popover-body">
                      {CUSTOM_EMOJI_MANIFEST.length === 0 ? (
                        <div className="reaction-sticker-empty">
                          <p className="reaction-sticker-empty-title">Chưa có Sticker nào</p>
                          <p className="reaction-sticker-empty-desc">
                            Chạy lệnh sau để tải bộ sticker vào ứng dụng:
                          </p>
                          <code className="reaction-sticker-empty-cmd">
                            bun scripts/fetch-emojigg.mjs --from-json=./raw-emojis.json --category=3 --limit=90 --mode=local
                          </code>
                        </div>
                      ) : visibleStickers.length > 0 ? (
                        <>
                          <p className="reaction-section-label">
                            {trimmedStickerQuery
                              ? `Kết quả (${filteredStickers.length})`
                              : `Sticker (${CUSTOM_EMOJI_MANIFEST.length})`}
                          </p>
                          <div className="reaction-sticker-grid">
                            {visibleStickers.map((item) => {
                              const isBroken = brokenStickerIds.has(item.id);
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  className={`reaction-sticker-btn${isBroken ? ' is-broken' : ''}`}
                                  disabled={isSending || isCoolingDown || isBroken}
                                  title={isBroken ? `Không tải được ${item.title}` : item.title}
                                  aria-label={
                                    isBroken
                                      ? `Không tải được sticker ${item.title}`
                                      : `Thả sticker ${item.title}`
                                  }
                                  onClick={() => void handleSendCustomEmoji(item.id)}
                                >
                                  {isBroken ? (
                                    <span className="reaction-sticker-fallback" aria-hidden="true">
                                      —
                                    </span>
                                  ) : (
                                    <img
                                      className="reaction-sticker-img"
                                      src={item.url}
                                      alt={item.title}
                                      loading="lazy"
                                      decoding="async"
                                      draggable={false}
                                      onError={() => markStickerBroken(item.id)}
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                          {hasMoreStickers && (
                            <button
                              type="button"
                              className="reaction-sticker-loadmore"
                              onClick={() =>
                                setStickerVisibleCount((prev) => prev + STICKER_PAGE_SIZE)
                              }
                            >
                              Xem thêm ({filteredStickers.length - visibleStickers.length})
                            </button>
                          )}
                        </>
                      ) : (
                        <div className="reaction-empty-state">
                          Không tìm thấy sticker phù hợp. Thử từ khóa khác nhé!
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="reaction-popover-body">
                    {MEME_SOUNDBOARD_ITEMS.length > 0 ? (
                      <>
                        <p className="reaction-section-label">
                          Sound Meme {isCoolingDown ? `· Chờ ${remainingCooldownSec}s` : '· Hồi chiêu 8s'}
                        </p>
                        <div className="reaction-meme-grid">
                          {MEME_SOUNDBOARD_ITEMS.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              className="reaction-meme-btn"
                              disabled={isSending || isCoolingDown}
                              onClick={() => void handleSendMeme(item.id)}
                            >
                              <span className="reaction-meme-emoji" aria-hidden="true">
                                {item.emoji ?? '🔊'}
                              </span>
                              <span className="reaction-meme-label">{item.label}</span>
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="reaction-empty-state">
                        Chưa có Sound Meme nào. Thêm file .mp3 vào danh sách để mở khóa nút phát tiếng vui!
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            <button
              type="button"
              className={`reaction-fab-btn ${isOpen ? 'is-open' : ''} ${
                isCoolingDown ? 'is-cooling' : ''
              }`}
              aria-expanded={isOpen}
              aria-haspopup="dialog"
              aria-label={
                isOpen
                  ? 'Đóng bảng sticker và sound meme'
                  : 'Mở bảng sticker và sound meme'
              }
              title={
                isCoolingDown
                  ? `Sticker & Sound Meme (chờ ${remainingCooldownSec}s)`
                  : 'Thả sticker & Sound Meme'
              }
              onClick={() => {
                setErrorNotice(null);
                setIsOpen((prev) => !prev);
              }}
            >
              <span aria-hidden="true">{isOpen ? '×' : '😄'}</span>
              {isCoolingDown && !isOpen && (
                <span className="reaction-fab-cooldown-badge" aria-hidden="true">
                  {remainingCooldownSec}s
                </span>
              )}
            </button>
          </div>
        </>
      )}
    </>
  );
}
