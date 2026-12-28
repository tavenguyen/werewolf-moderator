import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useGameSession } from '../adapters/useGameSession';
import {
  CUSTOM_EMOJI_MANIFEST,
  getCustomEmojiById,
  searchCustomEmojis,
  type CustomEmojiItem,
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
const SAVED_STICKERS_STORAGE_KEY = 'werewolf_saved_stickers_v1';
const RECENT_STICKERS_STORAGE_KEY = 'werewolf_recent_stickers_v1';
const MAX_SAVED_STICKERS = 24;
const MAX_RECENT_STICKERS = 8;

function loadStickerIds(storageKey: string, maxCount: number): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const valid: string[] = [];
    for (const id of parsed) {
      if (typeof id === 'string' && !seen.has(id) && getCustomEmojiById(id)) {
        seen.add(id);
        valid.push(id);
        if (valid.length >= maxCount) break;
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function persistStickerIds(storageKey: string, ids: readonly string[], maxCount: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(ids.slice(0, maxCount)));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export default function ReactionFloatingButton() {
  const { state, actions, deviceMode, latestReactionToast, floatingReactions } = useGameSession();

  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'sticker' | 'gif' | 'meme'>('sticker');
  const [stickerQuery, setStickerQuery] = useState('');
  const [stickerVisibleCount, setStickerVisibleCount] = useState(STICKER_PAGE_SIZE);
  const [brokenStickerIds, setBrokenStickerIds] = useState<Set<string>>(() => new Set());
  const [savedStickerIds, setSavedStickerIds] = useState<string[]>(() =>
    loadStickerIds(SAVED_STICKERS_STORAGE_KEY, MAX_SAVED_STICKERS)
  );
  const [recentStickerIds, setRecentStickerIds] = useState<string[]>(() =>
    loadStickerIds(RECENT_STICKERS_STORAGE_KEY, MAX_RECENT_STICKERS)
  );
  const [isEditingFavorites, setIsEditingFavorites] = useState(false);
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
    if (!isOpen && isEditingFavorites) {
      setIsEditingFavorites(false);
    }
  }, [isOpen, isEditingFavorites]);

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

  const isVisualTab = activeTab === 'sticker' || activeTab === 'gif';
  const showAnimatedOnly = activeTab === 'gif';

  const savedStickerIdSet = useMemo(() => new Set(savedStickerIds), [savedStickerIds]);

  const tabCatalog = useMemo(
    () => CUSTOM_EMOJI_MANIFEST.filter((item) => item.isAnimated === showAnimatedOnly),
    [showAnimatedOnly]
  );

  const savedStickers = useMemo(() => {
    const items: CustomEmojiItem[] = [];
    for (const id of savedStickerIds) {
      const found = getCustomEmojiById(id);
      if (found && found.isAnimated === showAnimatedOnly) items.push(found);
    }
    return items;
  }, [savedStickerIds, showAnimatedOnly]);

  const recentStickers = useMemo(() => {
    const items: CustomEmojiItem[] = [];
    for (const id of recentStickerIds) {
      if (savedStickerIdSet.has(id)) continue;
      const found = getCustomEmojiById(id);
      if (found && found.isAnimated === showAnimatedOnly) items.push(found);
    }
    return items;
  }, [recentStickerIds, savedStickerIdSet, showAnimatedOnly]);

  const trimmedStickerQuery = stickerQuery.trim();
  const filteredStickers = useMemo(() => {
    if (tabCatalog.length === 0) return [];
    if (!trimmedStickerQuery) return tabCatalog;
    return searchCustomEmojis(trimmedStickerQuery).filter(
      (item) => item.isAnimated === showAnimatedOnly
    );
  }, [tabCatalog, trimmedStickerQuery, showAnimatedOnly]);

  const visibleStickers = useMemo(
    () => filteredStickers.slice(0, stickerVisibleCount),
    [filteredStickers, stickerVisibleCount]
  );
  const hasMoreStickers = filteredStickers.length > stickerVisibleCount;

  const pushRecentSticker = (stickerId: string) => {
    setRecentStickerIds((prev) => {
      const next = [stickerId, ...prev.filter((id) => id !== stickerId)].slice(
        0,
        MAX_RECENT_STICKERS
      );
      persistStickerIds(RECENT_STICKERS_STORAGE_KEY, next, MAX_RECENT_STICKERS);
      return next;
    });
  };

  const toggleSavedSticker = (stickerId: string) => {
    setErrorNotice(null);
    setSavedStickerIds((prev) => {
      if (prev.includes(stickerId)) {
        const next = prev.filter((id) => id !== stickerId);
        persistStickerIds(SAVED_STICKERS_STORAGE_KEY, next, MAX_SAVED_STICKERS);
        return next;
      }
      if (prev.length >= MAX_SAVED_STICKERS) {
        setErrorNotice(
          `Tối đa ${MAX_SAVED_STICKERS} sticker đã lưu — chạm cái đã lưu để bỏ bớt.`
        );
        return prev;
      }
      const next = [stickerId, ...prev];
      persistStickerIds(SAVED_STICKERS_STORAGE_KEY, next, MAX_SAVED_STICKERS);
      return next;
    });
  };

  const markStickerBroken = (stickerId: string) => {
    setBrokenStickerIds((prev) => {
      if (prev.has(stickerId)) return prev;
      const next = new Set(prev);
      next.add(stickerId);
      return next;
    });
  };

  const handleSendCustomEmoji = async (customEmojiId: string) => {
    if (isEditingFavorites) {
      toggleSavedSticker(customEmojiId);
      return;
    }
    if (isSending || isCoolingDown || brokenStickerIds.has(customEmojiId)) return;
    setIsSending(true);
    setErrorNotice(null);
    try {
      const result = await actions.sendReaction({
        kind: 'CUSTOM_EMOJI',
        customEmojiId,
        effect: resolveReactionEffect('random'),
      });
      pushRecentSticker(customEmojiId);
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

      {canShowToast &&
        latestReactionToast &&
        (typeof document !== 'undefined'
          ? createPortal(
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
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                    </svg>
                    <span>
                      {latestReactionToast.emoji ? `${latestReactionToast.emoji} ` : ''}
                      {latestReactionToast.label ?? 'Sound Meme'}
                    </span>
                  </span>
                </div>
              </div>,
              document.body
            )
          : null)}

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
                        setStickerVisibleCount(STICKER_PAGE_SIZE);
                        setErrorNotice(null);
                      }}
                    >
                      Sticker
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'gif'}
                      className={`reaction-tab-btn ${activeTab === 'gif' ? 'is-active' : ''}`}
                      onClick={() => {
                        setActiveTab('gif');
                        setStickerVisibleCount(STICKER_PAGE_SIZE);
                        setErrorNotice(null);
                      }}
                    >
                      GIF
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'meme'}
                      className={`reaction-tab-btn ${activeTab === 'meme' ? 'is-active' : ''}`}
                      onClick={() => {
                        setActiveTab('meme');
                        setIsEditingFavorites(false);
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

                {isVisualTab ? (
                  <>
                    {tabCatalog.length > 0 && (
                      <div className="reaction-search-row">
                        <input
                          type="text"
                          className="reaction-search-input"
                          value={stickerQuery}
                          onChange={(e) => {
                            setStickerQuery(e.target.value);
                            setStickerVisibleCount(STICKER_PAGE_SIZE);
                          }}
                          placeholder={
                            showAnimatedOnly
                              ? 'Tìm GIF (VD: cat, dance, fire...)'
                              : 'Tìm sticker (VD: pepe, ping, sus...)'
                          }
                          aria-label={showAnimatedOnly ? 'Tìm GIF' : 'Tìm sticker'}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          className={`reaction-fav-toggle-btn${isEditingFavorites ? ' is-editing' : ''}`}
                          aria-pressed={isEditingFavorites}
                          onClick={() => {
                            setErrorNotice(null);
                            setIsEditingFavorites((prev) => !prev);
                          }}
                        >
                          {isEditingFavorites ? 'Xong' : 'Lưu tủ'}
                        </button>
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
                      ) : (
                        <>
                          {isEditingFavorites && (
                            <p className="reaction-fav-hint">
                              Chạm sticker để lưu hoặc bỏ lưu vào tủ riêng ({savedStickers.length}/{MAX_SAVED_STICKERS})
                            </p>
                          )}

                          {!trimmedStickerQuery && savedStickers.length > 0 && (
                            <div className="reaction-sticker-section">
                              <p className="reaction-section-label">
                                Đã lưu ({savedStickers.length})
                              </p>
                              <div className="reaction-sticker-grid">
                                {savedStickers.map((item) => {
                                  const isBroken = brokenStickerIds.has(item.id);
                                  const isDisabled = isEditingFavorites
                                    ? false
                                    : isSending || isCoolingDown || isBroken;
                                  return (
                                    <button
                                      key={`saved-${item.id}`}
                                      type="button"
                                      className={`reaction-sticker-btn${
                                        isBroken ? ' is-broken' : ''
                                      }${isEditingFavorites ? ' is-editing is-saved' : ''}`}
                                      disabled={isDisabled}
                                      title={
                                        isEditingFavorites
                                          ? `Bỏ lưu ${item.title}`
                                          : isBroken
                                            ? `Không tải được ${item.title}`
                                            : item.title
                                      }
                                      aria-label={
                                        isEditingFavorites
                                          ? `Bỏ lưu sticker ${item.title}`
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
                            </div>
                          )}

                          {!trimmedStickerQuery && recentStickers.length > 0 && (
                            <div className="reaction-sticker-section">
                              <p className="reaction-section-label">Gần đây</p>
                              <div className="reaction-sticker-grid">
                                {recentStickers.map((item) => {
                                  const isBroken = brokenStickerIds.has(item.id);
                                  const isSaved = savedStickerIdSet.has(item.id);
                                  const isDisabled = isEditingFavorites
                                    ? false
                                    : isSending || isCoolingDown || isBroken;
                                  return (
                                    <button
                                      key={`recent-${item.id}`}
                                      type="button"
                                      className={`reaction-sticker-btn${
                                        isBroken ? ' is-broken' : ''
                                      }${
                                        isEditingFavorites
                                          ? ` is-editing${isSaved ? ' is-saved' : ''}`
                                          : ''
                                      }`}
                                      disabled={isDisabled}
                                      title={
                                        isEditingFavorites
                                          ? isSaved
                                            ? `Bỏ lưu ${item.title}`
                                            : `Lưu ${item.title}`
                                          : isBroken
                                            ? `Không tải được ${item.title}`
                                            : item.title
                                      }
                                      aria-label={
                                        isEditingFavorites
                                          ? isSaved
                                            ? `Bỏ lưu sticker ${item.title}`
                                            : `Lưu sticker ${item.title}`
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
                            </div>
                          )}

                          {visibleStickers.length > 0 ? (
                            <div className="reaction-sticker-section">
                              <p className="reaction-section-label">
                                {trimmedStickerQuery
                                  ? `Kết quả (${filteredStickers.length})`
                                  : `Tất cả (${tabCatalog.length})`}
                              </p>
                              <div className="reaction-sticker-grid">
                                {visibleStickers.map((item) => {
                                  const isBroken = brokenStickerIds.has(item.id);
                                  const isSaved = savedStickerIdSet.has(item.id);
                                  const isDisabled = isEditingFavorites
                                    ? !isSaved && isBroken
                                    : isSending || isCoolingDown || isBroken;
                                  return (
                                    <button
                                      key={item.id}
                                      type="button"
                                      className={`reaction-sticker-btn${
                                        isBroken ? ' is-broken' : ''
                                      }${
                                        isEditingFavorites
                                          ? ` is-editing${isSaved ? ' is-saved' : ''}`
                                          : ''
                                      }`}
                                      disabled={isDisabled}
                                      title={
                                        isEditingFavorites
                                          ? isSaved
                                            ? `Bỏ lưu ${item.title}`
                                            : `Lưu ${item.title}`
                                          : isBroken
                                            ? `Không tải được ${item.title}`
                                            : item.title
                                      }
                                      aria-label={
                                        isEditingFavorites
                                          ? isSaved
                                            ? `Bỏ lưu sticker ${item.title}`
                                            : `Lưu sticker ${item.title}`
                                          : isBroken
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
                            </div>
                          ) : (
                            <div className="reaction-empty-state">
                              Không tìm thấy sticker phù hợp. Thử từ khóa khác nhé!
                            </div>
                          )}
                        </>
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
                              <span className="reaction-meme-icon" aria-hidden="true">
                                <svg
                                  width="15"
                                  height="15"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                </svg>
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
              <span aria-hidden="true" className="reaction-fab-icon">
                {isOpen ? (
                  '×'
                ) : (
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="12" r="9.5" />
                    <path d="M8.5 14.5c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2" />
                    <line x1="9" y1="9.5" x2="9.01" y2="9.5" />
                    <line x1="15" y1="9.5" x2="15.01" y2="9.5" />
                  </svg>
                )}
              </span>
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
