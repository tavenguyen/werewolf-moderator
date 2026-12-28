import { useEffect, useMemo, useState } from 'react';
import { useGameSession } from '../adapters/useGameSession';
import {
  CUSTOM_EMOJI_MANIFEST,
  searchCustomEmojis,
} from '../audio/customEmojiManifest';
import {
  DISCORD_EMOJI_CATEGORIES,
  MEME_SOUNDBOARD_ITEMS,
  REACTION_EFFECT_OPTIONS,
  extractSingleEmoji,
  isSingleValidEmoji,
  isValidReactionEffect,
  resolveReactionEffect,
  searchDiscordEmojis,
  type ReactionEffectPreference,
} from '../audio/memeSoundboard';
import { formatSeatBadge } from '../utils/formatSeat';
import ReactionFloatingOverlay from './ReactionFloatingOverlay';
import './reactionPicker.css';

const RECENT_EMOJIS_STORAGE_KEY = 'werewolf_recent_emojis_v1';
const EFFECT_PREF_STORAGE_KEY = 'werewolf_reaction_effect_v1';
const MAX_RECENT_EMOJIS = 10;
const STICKER_PAGE_SIZE = 32;
const EMOJI_COOLDOWN_FALLBACK_MS = 3000;
const MEME_COOLDOWN_FALLBACK_MS = 8000;
const RECENT_CATEGORY_ID = 'recent';

function loadEffectPreference(): ReactionEffectPreference {
  if (typeof window === 'undefined') return 'random';
  try {
    const raw = window.localStorage.getItem(EFFECT_PREF_STORAGE_KEY);
    if (!raw || raw === 'random') return 'random';
    return isValidReactionEffect(raw) ? raw : 'random';
  } catch {
    return 'random';
  }
}

function persistEffectPreference(pref: ReactionEffectPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(EFFECT_PREF_STORAGE_KEY, pref);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function loadRecentEmojis(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJIS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && isSingleValidEmoji(item) && !valid.includes(item)) {
        valid.push(item);
        if (valid.length >= MAX_RECENT_EMOJIS) break;
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function persistRecentEmojis(emojis: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      RECENT_EMOJIS_STORAGE_KEY,
      JSON.stringify(emojis.slice(0, MAX_RECENT_EMOJIS))
    );
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export default function ReactionFloatingButton() {
  const { state, actions, deviceMode, latestReactionToast, floatingReactions } = useGameSession();

  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'sticker' | 'emoji' | 'meme'>(() =>
    CUSTOM_EMOJI_MANIFEST.length > 0 ? 'sticker' : 'emoji'
  );
  const [activeCategoryId, setActiveCategoryId] = useState<string>(
    DISCORD_EMOJI_CATEGORIES[0]?.id ?? 'werewolf'
  );
  const [effectPref, setEffectPref] = useState<ReactionEffectPreference>(() =>
    loadEffectPreference()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [stickerQuery, setStickerQuery] = useState('');
  const [stickerVisibleCount, setStickerVisibleCount] = useState(STICKER_PAGE_SIZE);
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());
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

  const trimmedSearch = searchQuery.trim();
  const directSingleEmoji = useMemo(() => {
    if (!trimmedSearch) return null;
    if (isSingleValidEmoji(trimmedSearch)) {
      return extractSingleEmoji(trimmedSearch) || trimmedSearch;
    }
    return null;
  }, [trimmedSearch]);

  const searchResults = useMemo(() => {
    if (!trimmedSearch) return [];
    return searchDiscordEmojis(trimmedSearch);
  }, [trimmedSearch]);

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

  const activeCategory = useMemo(
    () =>
      DISCORD_EMOJI_CATEGORIES.find((cat) => cat.id === activeCategoryId) ??
      DISCORD_EMOJI_CATEGORIES[0],
    [activeCategoryId]
  );

  const pushRecentEmoji = (emoji: string) => {
    setRecentEmojis((prev) => {
      const next = [emoji, ...prev.filter((item) => item !== emoji)].slice(0, MAX_RECENT_EMOJIS);
      persistRecentEmojis(next);
      return next;
    });
  };

  const handleSelectEffect = (nextPref: ReactionEffectPreference) => {
    setEffectPref(nextPref);
    persistEffectPreference(nextPref);
  };

  const handleSendEmoji = async (emoji: string) => {
    if (isSending || isCoolingDown) return;
    setIsSending(true);
    setErrorNotice(null);
    try {
      const resolvedEffect = resolveReactionEffect(effectPref);
      const result = await actions.sendReaction({
        kind: 'EMOJI',
        emoji,
        effect: resolvedEffect,
      });
      pushRecentEmoji(emoji);
      const nextUntil =
        result?.cooldownUntil && result.cooldownUntil > Date.now()
          ? result.cooldownUntil
          : Date.now() + EMOJI_COOLDOWN_FALLBACK_MS;
      setNowMs(Date.now());
      setCooldownUntil(nextUntil);
      setSearchQuery('');
      setIsOpen(false);
    } catch (err: unknown) {
      setErrorNotice(
        err instanceof Error && err.message ? err.message : 'Không thể gửi phản ứng lúc này.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSendCustomEmoji = async (customEmojiId: string) => {
    if (isSending || isCoolingDown) return;
    setIsSending(true);
    setErrorNotice(null);
    try {
      const resolvedEffect = resolveReactionEffect(effectPref);
      const result = await actions.sendReaction({
        kind: 'CUSTOM_EMOJI',
        customEmojiId,
        effect: resolvedEffect,
      });
      const nextUntil =
        result?.cooldownUntil && result.cooldownUntil > Date.now()
          ? result.cooldownUntil
          : Date.now() + EMOJI_COOLDOWN_FALLBACK_MS;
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
              aria-label="Đóng bảng phản ứng"
              onClick={() => setIsOpen(false)}
            />
          )}

          <div className="reaction-fab-anchor">
            {isOpen && (
              <section
                className="reaction-popover"
                role="dialog"
                aria-label="Bảng phản ứng vui"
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
                      aria-selected={activeTab === 'emoji'}
                      className={`reaction-tab-btn ${activeTab === 'emoji' ? 'is-active' : ''}`}
                      onClick={() => {
                        setActiveTab('emoji');
                        setErrorNotice(null);
                      }}
                    >
                      Emoji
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
                      aria-label="Đóng bảng phản ứng"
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
                      <>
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

                        <div
                          className="reaction-effect-strip"
                          role="radiogroup"
                          aria-label="Kiểu hiệu ứng sticker"
                        >
                          {REACTION_EFFECT_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={effectPref === opt.id}
                              title={`Hiệu ứng: ${opt.label}`}
                              className={`reaction-effect-chip ${
                                effectPref === opt.id ? 'is-active' : ''
                              }`}
                              onClick={() => handleSelectEffect(opt.id)}
                            >
                              <span aria-hidden="true">{opt.icon}</span>
                              <span>{opt.label}</span>
                            </button>
                          ))}
                        </div>
                      </>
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
                            {visibleStickers.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className="reaction-sticker-btn"
                                disabled={isSending || isCoolingDown}
                                title={item.title}
                                aria-label={`Thả sticker ${item.title}`}
                                onClick={() => void handleSendCustomEmoji(item.id)}
                              >
                                <img
                                  className="reaction-sticker-img"
                                  src={item.url}
                                  alt={item.title}
                                  loading="lazy"
                                  decoding="async"
                                  draggable={false}
                                />
                              </button>
                            ))}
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
                ) : activeTab === 'emoji' ? (
                  <>
                    <div className="reaction-search-row">
                      <input
                        type="text"
                        className="reaction-search-input"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Tìm emoji (VD: soi, cuoi, clown) hoặc gõ 1 emoji..."
                        aria-label="Tìm emoji hoặc gõ 1 emoji"
                        autoComplete="off"
                        spellCheck={false}
                      />
                      {directSingleEmoji && (
                        <button
                          type="button"
                          className="reaction-quick-send-btn"
                          disabled={isSending || isCoolingDown}
                          onClick={() => void handleSendEmoji(directSingleEmoji)}
                        >
                          Thả {directSingleEmoji}
                        </button>
                      )}
                    </div>

                    <div
                      className="reaction-effect-strip"
                      role="radiogroup"
                      aria-label="Kiểu hiệu ứng emoji"
                    >
                      {REACTION_EFFECT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={effectPref === opt.id}
                          title={`Hiệu ứng: ${opt.label}`}
                          className={`reaction-effect-chip ${
                            effectPref === opt.id ? 'is-active' : ''
                          }`}
                          onClick={() => handleSelectEffect(opt.id)}
                        >
                          <span aria-hidden="true">{opt.icon}</span>
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>

                    <div className="reaction-cat-strip" role="tablist" aria-label="Nhóm emoji">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={!trimmedSearch && activeCategoryId === RECENT_CATEGORY_ID}
                        aria-label="Gần đây"
                        title="Gần đây"
                        className={`reaction-cat-btn ${
                          !trimmedSearch && activeCategoryId === RECENT_CATEGORY_ID
                            ? 'is-active'
                            : ''
                        }`}
                        onClick={() => {
                          setSearchQuery('');
                          setActiveCategoryId(RECENT_CATEGORY_ID);
                        }}
                      >
                        🕒
                      </button>
                      {DISCORD_EMOJI_CATEGORIES.map((category) => (
                        <button
                          key={category.id}
                          type="button"
                          role="tab"
                          aria-selected={!trimmedSearch && activeCategoryId === category.id}
                          aria-label={category.label}
                          title={category.label}
                          className={`reaction-cat-btn ${
                            !trimmedSearch && activeCategoryId === category.id ? 'is-active' : ''
                          }`}
                          onClick={() => {
                            setSearchQuery('');
                            setActiveCategoryId(category.id);
                          }}
                        >
                          {category.icon}
                        </button>
                      ))}
                    </div>

                    <div className="reaction-popover-body">
                      {trimmedSearch ? (
                        searchResults.length > 0 ? (
                          <>
                            <p className="reaction-section-label">
                              Kết quả tìm kiếm ({searchResults.length})
                            </p>
                            <div className="reaction-emoji-grid">
                              {searchResults.map((item) => (
                                <button
                                  key={`${item.emoji}-${item.label}`}
                                  type="button"
                                  className="reaction-emoji-btn"
                                  disabled={isSending || isCoolingDown}
                                  title={item.label}
                                  aria-label={`Thả ${item.label} ${item.emoji}`}
                                  onClick={() => void handleSendEmoji(item.emoji)}
                                >
                                  {item.emoji}
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <div className="reaction-empty-state">
                            {directSingleEmoji
                              ? `Bấm nút "Thả ${directSingleEmoji}" ở trên để gửi ngay emoji này!`
                              : 'Không tìm thấy emoji phù hợp. Thử từ khóa khác hoặc dán trực tiếp 1 emoji.'}
                          </div>
                        )
                      ) : activeCategoryId === RECENT_CATEGORY_ID ? (
                        recentEmojis.length > 0 ? (
                          <>
                            <p className="reaction-section-label">Gần đây</p>
                            <div className="reaction-emoji-grid">
                              {recentEmojis.map((emoji) => (
                                <button
                                  key={`recent-${emoji}`}
                                  type="button"
                                  className="reaction-emoji-btn"
                                  disabled={isSending || isCoolingDown}
                                  aria-label={`Thả ${emoji}`}
                                  onClick={() => void handleSendEmoji(emoji)}
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <div className="reaction-empty-state">
                            Chưa có emoji gần đây. Hãy thả 1 emoji bất kỳ để lưu nhanh tại đây!
                          </div>
                        )
                      ) : activeCategory ? (
                        <>
                          <p className="reaction-section-label">{activeCategory.label}</p>
                          <div className="reaction-emoji-grid">
                            {activeCategory.items.map((item) => (
                              <button
                                key={`${activeCategory.id}-${item.emoji}`}
                                type="button"
                                className="reaction-emoji-btn"
                                disabled={isSending || isCoolingDown}
                                title={item.label}
                                aria-label={`Thả ${item.label} ${item.emoji}`}
                                onClick={() => void handleSendEmoji(item.emoji)}
                              >
                                {item.emoji}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : null}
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
              aria-label={isOpen ? 'Đóng bảng phản ứng vui' : 'Mở bảng phản ứng vui'}
              title={
                isCoolingDown
                  ? `Phản ứng vui (chờ ${remainingCooldownSec}s)`
                  : 'Thả sticker, emoji & Sound Meme'
              }
              onClick={() => {
                setErrorNotice(null);
                setIsOpen((prev) => !prev);
              }}
            >
              <span aria-hidden="true">{isOpen ? '×' : '😀'}</span>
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
