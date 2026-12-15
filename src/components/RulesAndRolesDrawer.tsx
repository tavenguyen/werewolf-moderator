import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGameSession } from '../adapters/useGameSession';
import { PROJECT_CREDIT } from '../config/projectMeta';
import { LUNAR_EVENT_CATALOG, type LunarEventDefinition } from '../engine/lunarEvents';
import type { LunarEventCategory } from '../engine/types';
import { gameRoles, type GameRole, type RoleSide } from '../screens/home/rolesData';
import { removeVietnameseTones } from '../screens/lobby/lobbyValidation';
import { GameIcon } from './GameIcons';
import './rulesRolesDrawer.css';

type Props = {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'rules' | 'roles';
  onRecommendRole?: (roleId: string) => void;
};

type RoleSection = {
  side: RoleSide;
  title: string;
  roles: GameRole[];
};

const SIDE_SECTIONS: ReadonlyArray<{ side: RoleSide; title: string }> = [
  { side: 'village', title: 'PHE DÂN LÀNG' },
  { side: 'wolf', title: 'PHE MA SÓI' },
  { side: 'third', title: 'PHE THỨ BA' },
];

const LUNAR_CATEGORY_SECTIONS: ReadonlyArray<{
  category: LunarEventCategory;
  title: string;
  upperTitle: string;
  chipLabel: string;
}> = [
  { category: 'FULL_MOON', title: 'Trăng Tròn', upperTitle: 'TRĂNG TRÒN', chipLabel: 'Trăng Tròn' },
  { category: 'CRESCENT', title: 'Trăng Lưỡi Liềm', upperTitle: 'TRĂNG LƯỠI LIỀM', chipLabel: 'Trăng Lưỡi Liềm' },
  { category: 'NEW_MOON', title: 'Trăng Non', upperTitle: 'TRĂNG NON', chipLabel: 'Trăng Non' },
  { category: 'SPIRITISM', title: 'Thuật Chiêu Hồn', upperTitle: 'THUẬT CHIÊU HỒN', chipLabel: 'Chiêu Hồn' },
];

const LUNAR_CATEGORY_UPPER: Record<LunarEventCategory, string> = {
  FULL_MOON: 'TRĂNG TRÒN',
  CRESCENT: 'TRĂNG LƯỠI LIỀM',
  NEW_MOON: 'TRĂNG NON',
  SPIRITISM: 'THUẬT CHIÊU HỒN',
};

const LUNAR_CATEGORY_COUNTS: Record<LunarEventCategory, number> = {
  FULL_MOON: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'FULL_MOON').length,
  CRESCENT: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'CRESCENT').length,
  NEW_MOON: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'NEW_MOON').length,
  SPIRITISM: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === 'SPIRITISM').length,
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getBalanceClass(weight: number): 'pos' | 'neg' | 'neu' {
  if (weight > 0) return 'pos';
  if (weight < 0) return 'neg';
  return 'neu';
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed',
  );
}

export default function RulesAndRolesDrawer({
  isOpen,
  onClose,
  initialTab = 'roles',
  onRecommendRole,
}: Props) {
  const { state } = useGameSession();
  const hasActiveRoom = Boolean(state.roomCode && state.publicView);
  const canRecommendInLobby =
    Boolean(onRecommendRole) &&
    state.isHost &&
    (!state.publicView || state.publicView.phase === 'LOBBY');
  const roomSettings = hasActiveRoom ? state.publicView?.settings : undefined;
  const knownRoleIds = useMemo(() => new Set(gameRoles.map((r) => r.id)), []);
  const inGameRoleIds = useMemo(() => {
    if (!hasActiveRoom) return new Set<string>();
    const deck = roomSettings?.customDeck;
    if (!deck) return new Set<string>();
    return new Set(
      Object.entries(deck)
        .filter(([roleId, count]) => knownRoleIds.has(roleId) && Number.isFinite(count) && count > 0)
        .map(([roleId]) => roleId),
    );
  }, [hasActiveRoom, knownRoleIds, roomSettings?.customDeck]);
  const hasInGameDeck = hasActiveRoom && inGameRoleIds.size > 0;

  const [activeTab, setActiveTab] = useState<'rules' | 'roles'>(initialTab);
  const [filterSide, setFilterSide] = useState<RoleSide | 'all' | 'in_game'>('all');

  useEffect(() => {
    if (filterSide === 'in_game' && !hasInGameDeck) {
      setFilterSide('all');
    }
  }, [filterSide, hasInGameDeck]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRole, setSelectedRole] = useState<GameRole | null>(null);
  const [lunarCategoryFilter, setLunarCategoryFilter] = useState<'ALL' | LunarEventCategory>('ALL');
  const [lunarSearchQuery, setLunarSearchQuery] = useState('');
  const [selectedLunarEvent, setSelectedLunarEvent] = useState<LunarEventDefinition | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const galleryShellRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const lightboxDialogRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const lastLightboxRoleIdRef = useRef<string | null>(null);
  const activeLunarRowRef = useRef<HTMLButtonElement | null>(null);
  const lunarRowRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const lastLightboxLunarIdRef = useRef<string | null>(null);
  const lastLunarOpenerSourceRef = useRef<'active' | 'list'>('list');

  const markImageFailed = useCallback((roleId: string) => {
    setFailedImages((prev) => (prev[roleId] ? prev : { ...prev, [roleId]: true }));
  }, []);

  // Lock body scroll while drawer is open and restore previous overflow & opener focus on close
  useEffect(() => {
    if (!isOpen) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
      openerRef.current?.focus();
    };
  }, [isOpen]);

  // Sync initial tab and focus drawer close button when opening
  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSelectedRole(null);
      setSelectedLunarEvent(null);
      lastLightboxRoleIdRef.current = null;
      lastLightboxLunarIdRef.current = null;
      closeButtonRef.current?.focus();
    } else {
      lastLightboxRoleIdRef.current = null;
      lastLightboxLunarIdRef.current = null;
    }
  }, [isOpen, initialTab]);

  // Manage Lightbox focus on open and restore focus to the originating role card on close
  useEffect(() => {
    if (!isOpen) return;

    if (selectedRole) {
      const wasClosed = lastLightboxRoleIdRef.current === null;
      lastLightboxRoleIdRef.current = selectedRole.id;
      if (wasClosed) {
        lightboxCloseRef.current?.focus();
      }
      return;
    }

    const lastRoleId = lastLightboxRoleIdRef.current;
    if (lastRoleId) {
      lastLightboxRoleIdRef.current = null;
      cardRefs.current[lastRoleId]?.focus();
    }
  }, [isOpen, selectedRole]);

  // Manage Lunar Lightbox focus on open and restore focus to the originating lunar row on close
  useEffect(() => {
    if (!isOpen) return;

    if (selectedLunarEvent) {
      const wasClosed = lastLightboxLunarIdRef.current === null;
      lastLightboxLunarIdRef.current = selectedLunarEvent.id;
      if (wasClosed) {
        lightboxCloseRef.current?.focus();
      }
      return;
    }

    const lastLunarId = lastLightboxLunarIdRef.current;
    if (lastLunarId) {
      lastLightboxLunarIdRef.current = null;
      if (lastLunarOpenerSourceRef.current === 'active' && activeLunarRowRef.current) {
        activeLunarRowRef.current.focus();
      } else {
        (lunarRowRefs.current[lastLunarId] ?? activeLunarRowRef.current)?.focus();
      }
    }
  }, [isOpen, selectedLunarEvent]);

  const trimmedQuery = searchQuery.trim();
  const isSegmented = filterSide === 'all' && trimmedQuery === '';

  const filteredRoles = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    return gameRoles.filter((role) => {
      const matchSide =
        filterSide === 'all'
          ? true
          : filterSide === 'in_game'
          ? inGameRoleIds.has(role.id)
          : role.side === filterSide;
      const matchSearch =
        !q ||
        role.name.toLowerCase().includes(q) ||
        role.nameEn.toLowerCase().includes(q) ||
        role.description.toLowerCase().includes(q) ||
        role.seerResult.toLowerCase().includes(q) ||
        role.roomRuleNote.toLowerCase().includes(q);
      return matchSide && matchSearch;
    });
  }, [filterSide, inGameRoleIds, trimmedQuery]);

  const segmentedSections = useMemo<RoleSection[]>(() => {
    if (!isSegmented) return [];
    return SIDE_SECTIONS.map(({ side, title }) => ({
      side,
      title,
      roles: gameRoles.filter((role) => role.side === side),
    }));
  }, [isSegmented]);

  const navigableRoles = useMemo(() => {
    if (isSegmented) {
      return segmentedSections.flatMap((section) => section.roles);
    }
    return filteredRoles;
  }, [isSegmented, segmentedSections, filteredRoles]);

  const canNavigate = navigableRoles.length > 1;

  const { prevRole, nextRole, selectedRoleIndex } = useMemo(() => {
    if (!selectedRole || navigableRoles.length === 0) {
      return { prevRole: null, nextRole: null, selectedRoleIndex: -1 };
    }
    const idx = navigableRoles.findIndex((r) => r.id === selectedRole.id);
    if (idx === -1) {
      return { prevRole: null, nextRole: null, selectedRoleIndex: -1 };
    }
    if (navigableRoles.length <= 1) {
      return { prevRole: null, nextRole: null, selectedRoleIndex: idx };
    }
    const prev = navigableRoles[(idx - 1 + navigableRoles.length) % navigableRoles.length];
    const next = navigableRoles[(idx + 1) % navigableRoles.length];
    return { prevRole: prev, nextRole: next, selectedRoleIndex: idx };
  }, [selectedRole, navigableRoles]);

  const activeLunarEventId = hasActiveRoom
    ? state.publicView?.lunarView?.currentDayEvent?.eventId
    : undefined;

  const activeLunarEvent = useMemo(() => {
    if (!activeLunarEventId) return null;
    return LUNAR_EVENT_CATALOG.find((ev) => ev.id === activeLunarEventId) ?? null;
  }, [activeLunarEventId]);

  const normalizedLunarQuery = useMemo(
    () => removeVietnameseTones(lunarSearchQuery),
    [lunarSearchQuery],
  );
  const isLunarSegmented = lunarCategoryFilter === 'ALL' && normalizedLunarQuery === '';

  const filteredLunarEvents = useMemo(() => {
    return LUNAR_EVENT_CATALOG.filter((ev) => {
      const matchCategory = lunarCategoryFilter === 'ALL' || ev.category === lunarCategoryFilter;
      if (!matchCategory) return false;
      if (!normalizedLunarQuery) return true;
      return (
        removeVietnameseTones(ev.titleVi).includes(normalizedLunarQuery) ||
        removeVietnameseTones(ev.ruleGuideVi).includes(normalizedLunarQuery) ||
        removeVietnameseTones(ev.conditionBadgeVi).includes(normalizedLunarQuery)
      );
    });
  }, [lunarCategoryFilter, normalizedLunarQuery]);

  const groupedLunarSections = useMemo(() => {
    if (!isLunarSegmented) return [];
    return LUNAR_CATEGORY_SECTIONS.map(({ category, title }) => ({
      category,
      title,
      events: LUNAR_EVENT_CATALOG.filter((ev) => ev.category === category),
    }));
  }, [isLunarSegmented]);

  const navigableLunarEvents = useMemo(() => {
    if (isLunarSegmented) {
      return groupedLunarSections.flatMap((section) => section.events);
    }
    return filteredLunarEvents;
  }, [isLunarSegmented, groupedLunarSections, filteredLunarEvents]);

  const canNavigateLunar = navigableLunarEvents.length > 1;

  const { prevLunarEvent, nextLunarEvent, selectedLunarIndex } = useMemo(() => {
    if (!selectedLunarEvent || navigableLunarEvents.length === 0) {
      return { prevLunarEvent: null, nextLunarEvent: null, selectedLunarIndex: -1 };
    }
    const idx = navigableLunarEvents.findIndex((ev) => ev.id === selectedLunarEvent.id);
    if (idx === -1) {
      return { prevLunarEvent: null, nextLunarEvent: null, selectedLunarIndex: -1 };
    }
    if (navigableLunarEvents.length <= 1) {
      return { prevLunarEvent: null, nextLunarEvent: null, selectedLunarIndex: idx };
    }
    const prev = navigableLunarEvents[(idx - 1 + navigableLunarEvents.length) % navigableLunarEvents.length];
    const next = navigableLunarEvents[(idx + 1) % navigableLunarEvents.length];
    return { prevLunarEvent: prev, nextLunarEvent: next, selectedLunarIndex: idx };
  }, [selectedLunarEvent, navigableLunarEvents]);

  const displayLunarIndex = useMemo(() => {
    if (!selectedLunarEvent) return -1;
    if (selectedLunarIndex >= 0) return selectedLunarIndex;
    return LUNAR_EVENT_CATALOG.findIndex((ev) => ev.id === selectedLunarEvent.id);
  }, [selectedLunarEvent, selectedLunarIndex]);

  // Keyboard handling: Escape, ArrowLeft/ArrowRight in Lightbox, Tab focus trap inside .lightbox-dialog
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (selectedLunarEvent) {
          setSelectedLunarEvent(null);
        } else if (selectedRole) {
          setSelectedRole(null);
        } else {
          onClose();
        }
        return;
      }

      if (event.key === 'Tab') {
        const hasAnyLightbox = selectedRole !== null || selectedLunarEvent !== null;
        const trapContainer = hasAnyLightbox ? lightboxDialogRef.current : galleryShellRef.current;
        if (!trapContainer) return;
        const focusables = getFocusableElements(trapContainer);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const activeEl = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!activeEl || !trapContainer.contains(activeEl) || activeEl === first) {
            event.preventDefault();
            last.focus();
          }
        } else if (!activeEl || !trapContainer.contains(activeEl) || activeEl === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }

      if (!selectedRole && !selectedLunarEvent) return;

      if (
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        if (
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement
        ) {
          return;
        }
        if (selectedLunarEvent) {
          if (!canNavigateLunar || selectedLunarIndex < 0) return;
          event.preventDefault();
          if (event.key === 'ArrowLeft' && prevLunarEvent) {
            setSelectedLunarEvent(prevLunarEvent);
          } else if (event.key === 'ArrowRight' && nextLunarEvent) {
            setSelectedLunarEvent(nextLunarEvent);
          }
          return;
        }
        if (!canNavigate) return;
        event.preventDefault();
        if (event.key === 'ArrowLeft' && prevRole) {
          setSelectedRole(prevRole);
        } else if (event.key === 'ArrowRight' && nextRole) {
          setSelectedRole(nextRole);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isOpen,
    selectedRole,
    selectedLunarEvent,
    onClose,
    canNavigate,
    prevRole,
    nextRole,
    canNavigateLunar,
    selectedLunarIndex,
    prevLunarEvent,
    nextLunarEvent,
  ]);

  if (!isOpen) return null;

  const isLightboxOpen = selectedRole !== null || selectedLunarEvent !== null;

  const renderRoleCard = (role: GameRole) => {
    const showImage = Boolean(role.image && !failedImages[role.id]);

    return (
      <button
        key={role.id}
        ref={(el) => {
          cardRefs.current[role.id] = el;
        }}
        type="button"
        className={`gallery-card side-${role.side}`}
        onClick={() => setSelectedRole(role)}
      >
        <div className="gallery-card-art">
          {showImage ? (
            <img
              src={role.image}
              alt=""
              className="gallery-card-img"
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => markImageFailed(role.id)}
            />
          ) : (
            <span className="gallery-card-symbol" aria-hidden="true">
              {role.symbol}
            </span>
          )}
        </div>
        <div className="gallery-card-caption">
          <span className="gallery-card-name">{role.name}</span>
          <span className="gallery-card-meta">{role.wakeFrequency}</span>
        </div>
      </button>
    );
  };

  const renderLunarRow = (ev: LunarEventDefinition) => (
    <button
      key={ev.id}
      ref={(el) => {
        lunarRowRefs.current[ev.id] = el;
      }}
      type="button"
      className="masa-lunar-row"
      onClick={() => {
        lastLunarOpenerSourceRef.current = 'list';
        setSelectedLunarEvent(ev);
      }}
    >
      <span className="masa-lunar-dot" data-category={ev.category} aria-hidden="true" />
      <span className="masa-lunar-row-title">{ev.titleVi}</span>
      {ev.multiDeviceOnly && <span className="masa-lunar-multi-badge">Nhiều máy</span>}
      <span className="masa-lunar-chevron" aria-hidden="true">›</span>
    </button>
  );

  return (
    <div
      className="roles-gallery-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          if (selectedLunarEvent) {
            setSelectedLunarEvent(null);
          } else if (selectedRole) {
            setSelectedRole(null);
          } else {
            onClose();
          }
        }
      }}
    >
      <aside
        ref={galleryShellRef}
        className="roles-gallery-shell"
        role="dialog"
        aria-modal="true"
        aria-label="Sổ tay luật làng và danh sách vai trò"
      >
        <header className="gallery-header" aria-hidden={isLightboxOpen ? true : undefined}>
          <div className="gallery-header-inner">
            <span className="gallery-eyebrow">HỒ SƠ QUẢN TRÒ</span>
            <div className="gallery-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'roles'}
                className={`gallery-tab-btn ${activeTab === 'roles' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('roles');
                  setSelectedLunarEvent(null);
                }}
              >
                VAI TRÒ ({gameRoles.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'rules'}
                className={`gallery-tab-btn ${activeTab === 'rules' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('rules');
                  setSelectedRole(null);
                }}
              >
                LUẬT LÀNG
              </button>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              className="gallery-close-btn"
              aria-label="Đóng bảng tra cứu"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        <div className="gallery-scroll-body" aria-hidden={isLightboxOpen ? true : undefined}>
          <div className="gallery-container">
            {activeTab === 'rules' ? (
              <div className="gallery-rules-wrap">
                <div className="masa-rules-intro">
                  <h2 className="masa-editorial-title">Cách chơi một ván Ma Sói</h2>
                  <p className="masa-editorial-lede">
                    Quản trò tự động gọi từng vai qua loa. Cả bàn nói chuyện trực tiếp với nhau, còn vai trò và thao tác bí mật thì giữ kín trên màn hình.
                  </p>
                </div>

                <div className="masa-rules-list">
                  <article className="masa-rule-step">
                    <div className="masa-step-index">HỒI I</div>
                    <div className="masa-step-content">
                      <h3>Đêm xuống</h3>
                      <p>
                        Cả làng nhắm mắt. Nếu chơi nhiều máy, bạn úp điện thoại xuống bàn và chỉ cầm lên khi loa gọi đúng vai của mình. Nếu chơi một máy chung, đặt điện thoại ngửa giữa bàn để người đến lượt chạm màn hình rồi đặt lại ngay.
                      </p>
                    </div>
                  </article>

                  <article className="masa-rule-step">
                    <div className="masa-step-index">HỒI II</div>
                    <div className="masa-step-content">
                      <h3>Trời sáng</h3>
                      <p>
                        Loa báo tin đêm qua và mở giờ thảo luận. Hòm phiếu khóa trong phút đầu (tùy cài đặt phòng) để cả bàn kịp tranh luận trước khi treo cổ.
                      </p>
                    </div>
                  </article>

                  <article className="masa-rule-step">
                    <div className="masa-step-index">HỒI III</div>
                    <div className="masa-step-content">
                      <h3>Lật bài</h3>
                      <p>
                        Khi một phe đạt điều kiện thắng, ván đấu khép lại. Toàn bộ vai trò thật và diễn biến từng đêm được mở ra để cả bàn xem lại.
                      </p>
                    </div>
                  </article>
                </div>

                <div className="masa-rules-footnote">
                  <span className="masa-footnote-mark">§</span>
                  <p>
                    Không cần tạo tài khoản. Vai trò và phiếu bầu của từng người được giữ kín hoàn toàn trên máy cá nhân.
                  </p>
                </div>

                <section className="masa-lunar-section" aria-labelledby="rules-lunar-title">
                  <div className="masa-rules-intro">
                    <h3 id="rules-lunar-title" className="masa-editorial-title">
                      Sự kiện Tuần Trăng
                    </h3>
                    <p className="masa-editorial-lede">
                      Khi phòng bật Sự kiện Tuần Trăng, hệ thống tự rút một lá ngẫu nhiên vào mỗi sáng từ Ngày 2 (hoặc cách ngày, tùy cài đặt phòng). Mỗi lá chỉ xuất hiện một lần cho đến khi hết vòng.
                    </p>
                  </div>

                  <div className="masa-rules-list">
                    <article className="masa-rule-step">
                      <div className="masa-step-index" aria-hidden="true"><GameIcon name="moon" size={16} /></div>
                      <div className="masa-step-content">
                        <h3>Trăng Tròn ({LUNAR_CATEGORY_COUNTS.FULL_MOON} lá)</h3>
                        <p>
                          Tác dụng ngay trong ngày hôm đó và hết hiệu lực khi trời tối.
                        </p>
                      </div>
                    </article>

                    <article className="masa-rule-step">
                      <div className="masa-step-index" aria-hidden="true"><GameIcon name="moon" size={16} /></div>
                      <div className="masa-step-content">
                        <h3>Trăng Lưỡi Liềm ({LUNAR_CATEGORY_COUNTS.CRESCENT} lá)</h3>
                        <p>
                          Chưa đổi luật thảo luận ngay lúc sáng. Hiệu ứng sẽ chạy lúc chốt phiếu cuối ngày hoặc trong đêm kế tiếp, dùng đúng một lần.
                        </p>
                      </div>
                    </article>

                    <article className="masa-rule-step">
                      <div className="masa-step-index" aria-hidden="true"><GameIcon name="moon" size={16} /></div>
                      <div className="masa-step-content">
                        <h3>Trăng Non ({LUNAR_CATEGORY_COUNTS.NEW_MOON} lá)</h3>
                        <p>
                          Đổi một quy tắc chung từ lúc rút cho đến hết ván đấu.
                        </p>
                      </div>
                    </article>

                    <article className="masa-rule-step">
                      <div className="masa-step-index" aria-hidden="true"><GameIcon name="candle" size={16} /></div>
                      <div className="masa-step-content">
                        <h3>Thuật Chiêu Hồn ({LUNAR_CATEGORY_COUNTS.SPIRITISM} lá)</h3>
                        <p>
                          Gọi hồn người vừa chết lên trả lời một câu hỏi Có hoặc Không trong 20 giây. Chủ phòng có thể tắt nhóm này ở cài đặt.
                        </p>
                      </div>
                    </article>
                  </div>

                  {activeLunarEvent && (
                    <button
                      ref={activeLunarRowRef}
                      type="button"
                      className="masa-lunar-active-row"
                      onClick={() => {
                        lastLunarOpenerSourceRef.current = 'active';
                        setSelectedLunarEvent(activeLunarEvent);
                      }}
                    >
                      <span className="masa-lunar-dot" data-category={activeLunarEvent.category} aria-hidden="true" />
                      <span className="masa-lunar-active-text">
                        Hôm nay đang bật: <strong>{activeLunarEvent.titleVi}</strong>
                      </span>
                      <span className="masa-lunar-chevron" aria-hidden="true">›</span>
                    </button>
                  )}

                  <div className="masa-lunar-toolbar">
                    <div
                      className="masa-lunar-filter-pills"
                      role="group"
                      aria-label="Lọc sự kiện Tuần Trăng theo nhóm"
                    >
                      <button
                        type="button"
                        className={`gallery-filter-btn ${lunarCategoryFilter === 'ALL' ? 'active' : ''}`}
                        onClick={() => setLunarCategoryFilter('ALL')}
                      >
                        Tất cả ({LUNAR_EVENT_CATALOG.length})
                      </button>
                      {LUNAR_CATEGORY_SECTIONS.map(({ category, chipLabel }) => (
                        <button
                          key={category}
                          type="button"
                          className={`gallery-filter-btn ${lunarCategoryFilter === category ? 'active' : ''}`}
                          onClick={() => setLunarCategoryFilter(category)}
                        >
                          {chipLabel} ({LUNAR_CATEGORY_COUNTS[category]})
                        </button>
                      ))}
                    </div>

                    <div className="masa-lunar-search">
                      <input
                        type="text"
                        placeholder="Tìm sự kiện Tuần Trăng..."
                        value={lunarSearchQuery}
                        onChange={(e) => setLunarSearchQuery(e.target.value)}
                        className="gallery-search-input"
                        aria-label="Tìm kiếm sự kiện Tuần Trăng"
                      />
                      {lunarSearchQuery && (
                        <button
                          type="button"
                          className="gallery-search-clear"
                          onClick={() => setLunarSearchQuery('')}
                          aria-label="Xóa tìm kiếm sự kiện Tuần Trăng"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>

                  {navigableLunarEvents.length === 0 ? (
                    <div className="gallery-empty masa-lunar-empty">
                      <p>Không có sự kiện Tuần Trăng nào khớp với từ khóa &ldquo;{lunarSearchQuery}&rdquo;.</p>
                      <button
                        type="button"
                        className="gallery-reset-btn"
                        onClick={() => {
                          setLunarSearchQuery('');
                          setLunarCategoryFilter('ALL');
                        }}
                      >
                        Đặt lại tìm kiếm
                      </button>
                    </div>
                  ) : isLunarSegmented ? (
                    groupedLunarSections.map((section) => (
                      <div key={section.category} className="masa-lunar-group">
                        <h4 className="masa-lunar-group-label">{section.title}</h4>
                        <div className="masa-lunar-list">
                          {section.events.map(renderLunarRow)}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="masa-lunar-list">
                      {filteredLunarEvents.map(renderLunarRow)}
                    </div>
                  )}
                </section>

                {roomSettings && (
                  <div className="masa-rules-footnote" style={{ marginTop: '16px', flexDirection: 'column', gap: '8px' }}>
                    <strong>Luật phòng #{state.roomCode} đang bật:</strong>
                    <p style={{ margin: 0 }}>
                      Bầu Trưởng làng: {roomSettings.hasMayor ? 'Có' : 'Không'} ·
                      Lộ vai khi chết: {roomSettings.revealOnDeath ? 'Có' : 'Ẩn'} ·
                      Bảo vệ tự cứu: {roomSettings.allowBodyguardSelfProtect ? 'Được' : 'Không'} ·
                      Phù thủy 2 bình/đêm: {roomSettings.allowWitchBothPotionsSameNight ? 'Được' : 'Không'} ·
                      Sói bỏ qua cắn: {roomSettings.allowWolfSkip ? 'Được' : 'Không'} ·
                      Hòa phiếu: {roomSettings.tieVoteMode === 'RUNOFF' ? 'Bỏ phiếu lại' : 'Thoát nạn'} ·
                      Sự kiện Tuần Trăng:{' '}
                      {roomSettings.lunarEventsEnabled
                        ? `Bật (${
                            roomSettings.lunarEventCadence === 'EVERY_DAY'
                              ? 'Mỗi ngày từ Ngày 2'
                              : 'Cách ngày (Ngày 2, 4, 6...)'
                          }, ${
                            roomSettings.lunarAllowSpiritism === false
                              ? 'Tắt Thuật Chiêu Hồn'
                              : 'Có Thuật Chiêu Hồn'
                          })`
                        : 'Tắt'}
                    </p>
                  </div>
                )}

                <div className="masa-rules-credit">
                  <GameIcon name="github" size={14} />
                  <span>
                    Mã nguồn mở:{' '}
                    <a href={PROJECT_CREDIT.repoUrl} target="_blank" rel="noopener noreferrer">
                      {PROJECT_CREDIT.repoSlug}
                    </a>{' '}
                    · {PROJECT_CREDIT.authorName} &amp; {PROJECT_CREDIT.coAuthorName}
                  </span>
                </div>
              </div>
            ) : (
              <>
                <div className="gallery-toolbar">
                  <div className="gallery-filter-group" role="group" aria-label="Lọc vai trò theo phe">
                    <button
                      type="button"
                      className={`gallery-filter-btn ${filterSide === 'all' ? 'active' : ''}`}
                      onClick={() => setFilterSide('all')}
                    >
                      TẤT CẢ ({gameRoles.length})
                    </button>
                    {hasInGameDeck && (
                      <button
                        type="button"
                        className={`gallery-filter-btn ${filterSide === 'in_game' ? 'active' : ''}`}
                        onClick={() => setFilterSide('in_game')}
                      >
                        TRONG VÁN NÀY ({inGameRoleIds.size})
                      </button>
                    )}
                    <button
                      type="button"
                      className={`gallery-filter-btn ${filterSide === 'village' ? 'active' : ''}`}
                      onClick={() => setFilterSide('village')}
                    >
                      DÂN LÀNG
                    </button>
                    <button
                      type="button"
                      className={`gallery-filter-btn ${filterSide === 'wolf' ? 'active' : ''}`}
                      onClick={() => setFilterSide('wolf')}
                    >
                      MA SÓI
                    </button>
                    <button
                      type="button"
                      className={`gallery-filter-btn ${filterSide === 'third' ? 'active' : ''}`}
                      onClick={() => setFilterSide('third')}
                    >
                      PHE THỨ 3
                    </button>
                  </div>

                  <div className="gallery-search-wrap">
                    <input
                      type="text"
                      placeholder="Tìm tên vai trò, kỹ năng, luật..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="gallery-search-input"
                      aria-label="Tìm kiếm vai trò"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="gallery-search-clear"
                        onClick={() => setSearchQuery('')}
                        aria-label="Xóa nội dung tìm kiếm"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>

                {navigableRoles.length === 0 ? (
                  <div className="gallery-empty">
                    <p>Không có vai trò nào khớp với từ khóa &ldquo;{searchQuery}&rdquo;.</p>
                    <button
                      type="button"
                      className="gallery-reset-btn"
                      onClick={() => {
                        setSearchQuery('');
                        setFilterSide('all');
                      }}
                    >
                      Đặt lại tìm kiếm
                    </button>
                  </div>
                ) : isSegmented ? (
                  segmentedSections.map((section) => (
                    <section key={section.side} className="gallery-section">
                      <header className="gallery-section-header">
                        <h2 className="gallery-section-title">{section.title}</h2>
                        <span className="gallery-section-count">{section.roles.length}</span>
                        <span className="gallery-section-line" aria-hidden="true" />
                      </header>
                      <div className="gallery-grid">{section.roles.map(renderRoleCard)}</div>
                    </section>
                  ))
                ) : (
                  <div className="gallery-grid">{filteredRoles.map(renderRoleCard)}</div>
                )}
              </>
            )}
          </div>
        </div>

        {selectedRole && (
          <div
            className="lightbox-backdrop"
            role="presentation"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setSelectedRole(null);
              }
            }}
          >
            {canNavigate && prevRole && (
              <button
                type="button"
                className="lightbox-nav-btn prev"
                onClick={() => setSelectedRole(prevRole)}
                aria-label={`Vai trò trước: ${prevRole.name}`}
              >
                ←
              </button>
            )}

            <div
              ref={lightboxDialogRef}
              className="lightbox-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={`Chi tiết vai trò ${selectedRole.name}`}
            >
              <button
                ref={lightboxCloseRef}
                type="button"
                className="lightbox-close-btn"
                aria-label="Đóng chi tiết vai trò"
                onClick={() => setSelectedRole(null)}
              >
                ×
              </button>

              <div className="lightbox-layout">
                <div className="lightbox-left">
                  <div className={`lightbox-portrait-card side-${selectedRole.side}`}>
                    <div className="lightbox-portrait-art">
                      {selectedRole.image && !failedImages[selectedRole.id] ? (
                        <img
                          src={selectedRole.image}
                          alt={selectedRole.name}
                          className="lightbox-portrait-img"
                          decoding="async"
                          draggable={false}
                          onError={() => markImageFailed(selectedRole.id)}
                        />
                      ) : (
                        <span className="lightbox-portrait-symbol" aria-hidden="true">
                          {selectedRole.symbol}
                        </span>
                      )}
                    </div>
                    <div className="lightbox-portrait-meta">
                      <span className={`lightbox-side-pill side-${selectedRole.side}`}>
                        {selectedRole.sideLabel}
                      </span>
                      <span className={`lightbox-balance-pill ${getBalanceClass(selectedRole.balanceWeight)}`}>
                        {selectedRole.balanceWeight > 0
                          ? `+${selectedRole.balanceWeight}`
                          : selectedRole.balanceWeight}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="lightbox-right">
                  <span className="lightbox-eyebrow">
                    {selectedRoleIndex >= 0
                      ? `NO. ${String(selectedRoleIndex + 1).padStart(2, '0')} · ${selectedRole.packLabel}`
                      : selectedRole.packLabel}
                  </span>
                  <h2 className="lightbox-title">{selectedRole.name}</h2>
                  <p className="lightbox-subtitle">{selectedRole.nameEn}</p>
                  <p className="lightbox-desc">{selectedRole.description}</p>

                  <dl className="lightbox-specs">
                    <div className="lightbox-spec-row">
                      <dt>Kết quả Tiên tri</dt>
                      <dd>{selectedRole.seerResult}</dd>
                    </div>
                    <div className="lightbox-spec-row">
                      <dt>Điều kiện thắng</dt>
                      <dd>{selectedRole.winCondition}</dd>
                    </div>
                    <div className="lightbox-spec-row">
                      <dt>Nhịp thức dậy</dt>
                      <dd>{selectedRole.wakeFrequency}</dd>
                    </div>
                  </dl>

                  {selectedRole.edgeCases.length > 0 && (
                    <div className="lightbox-edges">
                      <h3>Tình huống tranh chấp &amp; Engine rule</h3>
                      <ul>
                        {selectedRole.edgeCases.map((edgeCase, idx) => (
                          <li key={idx}>{edgeCase}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <p className="lightbox-note">{selectedRole.roomRuleNote}</p>

                  {canRecommendInLobby &&
                    selectedRole.id !== 'villager' &&
                    selectedRole.id !== 'werewolf' && (
                      <div className="lightbox-recommend-row">
                        <button
                          type="button"
                          className="lightbox-recommend-btn"
                          onClick={() => {
                            const targetId = selectedRole.id;
                            setSelectedRole(null);
                            onClose();
                            onRecommendRole?.(targetId);
                          }}
                        >
                          Gợi ý bộ bài có vai này
                        </button>
                      </div>
                    )}

                  {canNavigate && prevRole && nextRole && (
                    <div className="lightbox-mobile-pager">
                      <button
                        type="button"
                        className="lightbox-mobile-btn"
                        onClick={() => setSelectedRole(prevRole)}
                      >
                        ← Trước
                      </button>
                      <button
                        type="button"
                        className="lightbox-mobile-btn"
                        onClick={() => setSelectedRole(nextRole)}
                      >
                        Tiếp →
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {canNavigate && nextRole && (
              <button
                type="button"
                className="lightbox-nav-btn next"
                onClick={() => setSelectedRole(nextRole)}
                aria-label={`Vai trò tiếp theo: ${nextRole.name}`}
              >
                →
              </button>
            )}
          </div>
        )}

        {selectedLunarEvent && (
          <div
            className="lightbox-backdrop"
            role="presentation"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setSelectedLunarEvent(null);
              }
            }}
          >
            {canNavigateLunar && selectedLunarIndex >= 0 && prevLunarEvent && (
              <button
                type="button"
                className="lightbox-nav-btn prev"
                onClick={() => setSelectedLunarEvent(prevLunarEvent)}
                aria-label={`Sự kiện trước: ${prevLunarEvent.titleVi}`}
              >
                ←
              </button>
            )}

            <div
              ref={lightboxDialogRef}
              className="lightbox-dialog is-lunar-compact"
              role="dialog"
              aria-modal="true"
              aria-label={`Chi tiết sự kiện ${selectedLunarEvent.titleVi}`}
            >
              <button
                ref={lightboxCloseRef}
                type="button"
                className="lightbox-close-btn"
                aria-label="Đóng chi tiết sự kiện Tuần Trăng"
                onClick={() => setSelectedLunarEvent(null)}
              >
                ×
              </button>

              <div className="lightbox-lunar-content">
                <span className="lightbox-eyebrow">
                  {displayLunarIndex >= 0
                    ? `NO. ${String(displayLunarIndex + 1).padStart(2, '0')} · ${LUNAR_CATEGORY_UPPER[selectedLunarEvent.category]}`
                    : LUNAR_CATEGORY_UPPER[selectedLunarEvent.category]}
                </span>
                <h2 className="lightbox-title">{selectedLunarEvent.titleVi}</h2>
                <p className="lightbox-desc">{selectedLunarEvent.ruleGuideVi}</p>

                <dl className="lightbox-specs">
                  <div className="lightbox-spec-row">
                    <dt>Hiệu lực</dt>
                    <dd>{selectedLunarEvent.durationBadgeVi}</dd>
                  </div>
                  <div className="lightbox-spec-row">
                    <dt>Điều kiện</dt>
                    <dd>{selectedLunarEvent.conditionBadgeVi}</dd>
                  </div>
                  <div className="lightbox-spec-row">
                    <dt>Chế độ</dt>
                    <dd>{selectedLunarEvent.multiDeviceOnly ? 'Chỉ Nhiều máy' : '1 máy & Nhiều máy'}</dd>
                  </div>
                </dl>

                {canNavigateLunar && selectedLunarIndex >= 0 && prevLunarEvent && nextLunarEvent && (
                  <div className="lightbox-mobile-pager">
                    <button
                      type="button"
                      className="lightbox-mobile-btn"
                      onClick={() => setSelectedLunarEvent(prevLunarEvent)}
                    >
                      ← Trước
                    </button>
                    <button
                      type="button"
                      className="lightbox-mobile-btn"
                      onClick={() => setSelectedLunarEvent(nextLunarEvent)}
                    >
                      Tiếp →
                    </button>
                  </div>
                )}
              </div>
            </div>

            {canNavigateLunar && selectedLunarIndex >= 0 && nextLunarEvent && (
              <button
                type="button"
                className="lightbox-nav-btn next"
                onClick={() => setSelectedLunarEvent(nextLunarEvent)}
                aria-label={`Sự kiện tiếp theo: ${nextLunarEvent.titleVi}`}
              >
                →
              </button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
