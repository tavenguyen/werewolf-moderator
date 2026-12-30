import { Fragment, useEffect, useMemo, useState } from 'react';
import { getInfoScoreBand } from '../../../engine/balanceModel';
import { recommendDecks, type RecommendedDeck } from '../../../engine/deckRecommender';
import {
  ROLE_PRESETS,
  type PresetTheme,
  type RolePreset,
} from '../../../engine/presets';
import { searchRoles } from '../../../engine/roleSearch';
import { ROLES, ROLES_BY_ID } from '../../../engine/roles';
import './presetSelectorModal.css';

export interface PresetSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectPreset: (roles: string[]) => void;
  playerCount: number;
  realPlayersCount?: number;
  isSingleDevice: boolean;
  initialSeedRoles?: string[];
}

const QUICK_SEED_ROLES = [
  'priest',
  'shadow_wolf',
  'arsonist',
  'medium',
  'vigilante',
  'transporter',
] as const;

const PICKABLE_ROLES = ROLES.filter(
  (role) => role.playableInUI && role.id !== 'villager' && role.id !== 'werewolf'
);

function getThemeNameVi(theme: PresetTheme): string {
  switch (theme) {
    case 'CLASSIC':
      return 'Cổ điển';
    case 'DEDUCTION':
      return 'Trinh thám';
    case 'CHAOS':
      return 'Hỗn loạn';
    case 'WOLVES':
      return 'Bầy sói';
    case 'THIRD_PARTY':
      return 'Phe thứ 3';
  }
}

function formatRoleEntries(roles: readonly string[]): Array<{
  roleId: string;
  label: string;
}> {
  const counts: Record<string, number> = {};
  const order: string[] = [];
  for (const rId of roles) {
    if (!counts[rId]) {
      order.push(rId);
      counts[rId] = 0;
    }
    counts[rId] += 1;
  }
  return order.map((rId) => {
    const def = ROLES_BY_ID[rId];
    const name = def?.nameVi || rId;
    const count = counts[rId];
    return {
      roleId: rId,
      label: count > 1 ? `${count} ${name}` : name,
    };
  });
}

function formatSigned(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

export default function PresetSelectorModal({
  isOpen,
  onClose,
  onSelectPreset,
  playerCount,
  realPlayersCount,
  isSingleDevice,
  initialSeedRoles,
}: PresetSelectorModalProps) {
  const normalizedCount = Math.max(6, Math.min(16, playerCount));
  const [selectedCount, setSelectedCount] = useState<number>(normalizedCount);
  const [seedRoles, setSeedRoles] = useState<string[]>(initialSeedRoles ?? []);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [variationSeed, setVariationSeed] = useState(1);

  // Sync playerCount and seedRoles cleanly whenever modal opens (prevents stale seeds)
  useEffect(() => {
    if (isOpen) {
      setSelectedCount(Math.max(6, Math.min(16, playerCount)));
      setSeedRoles(
        (initialSeedRoles ?? []).filter((id) => Boolean(ROLES_BY_ID[id]))
      );
      setPickerOpen(false);
      setPickerQuery('');
      setVariationSeed(1);
    }
  }, [isOpen, playerCount, initialSeedRoles]);

  // Lock body scroll and close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pickerOpen) {
          setPickerOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, pickerOpen]);

  const pickerResults = useMemo(() => {
    return searchRoles(PICKABLE_ROLES, pickerQuery, {
      faction: 'ALL',
      onlyImplemented: true,
    }).filter(({ role }) => !seedRoles.includes(role.id));
  }, [pickerQuery, seedRoles]);

  const recommendationResult = useMemo(() => {
    if (!isOpen || seedRoles.length === 0) return null;
    return recommendDecks({
      seedRoles,
      playerCount: selectedCount,
      deviceMode: isSingleDevice ? 'SINGLE_DEVICE' : 'MULTI_DEVICE',
      maxResults: 3,
      variationSeed,
    });
  }, [isOpen, seedRoles, selectedCount, isSingleDevice, variationSeed]);

  if (!isOpen) return null;

  const presetsForCount: RolePreset[] = ROLE_PRESETS.filter(
    (preset) => preset.playerCount === selectedCount
  );

  const showApplyCountSuffix =
    typeof realPlayersCount === 'number' &&
    realPlayersCount >= 6 &&
    realPlayersCount !== selectedCount;
  const applyButtonLabel = showApplyCountSuffix
    ? `Áp dụng (${selectedCount} lá)`
    : 'Áp dụng';

  const handleAddSeedRole = (roleId: string) => {
    if (seedRoles.includes(roleId) || seedRoles.length >= selectedCount) return;
    const nextSeeds = [...seedRoles, roleId];
    setSeedRoles(nextSeeds);
    setPickerQuery('');
    setVariationSeed(1);
    if (nextSeeds.length >= selectedCount) {
      setPickerOpen(false);
    }
  };

  const handleRemoveSeedRole = (roleId: string) => {
    setSeedRoles((prev) => prev.filter((id) => id !== roleId));
    setVariationSeed(1);
  };

  const renderMetricBadges = (
    balanceScore: number,
    infoScore: number,
    infoStatus: 'LOW_INFO' | 'BALANCED_INFO' | 'HIGH_INFO',
    count: number
  ) => {
    const balanceText =
      balanceScore === 0
        ? 'Cân bằng (0)'
        : `Cân bằng (${formatSigned(balanceScore)})`;
    const balanceStatusClass =
      balanceScore === 0
        ? 'balanced'
        : balanceScore > 0
          ? 'lean-village'
          : 'lean-wolf';

    const formattedInfoScore = formatSigned(infoScore);
    const infoBand = getInfoScoreBand(count);
    const infoStatusClass =
      infoStatus === 'LOW_INFO'
        ? 'low-info'
        : infoStatus === 'HIGH_INFO'
          ? 'high-info'
          : 'balanced-info';

    return (
      <>
        <span className="preset-sep">·</span>
        <span className={`preset-balance-text ${balanceStatusClass}`}>{balanceText}</span>
        <span className="preset-sep">·</span>
        <span
          className={`preset-info-badge ${infoStatusClass}`}
          title={`Chỉ số thông tin ${formattedInfoScore} (chuẩn ${formatSigned(infoBand.min)}..${formatSigned(infoBand.max)})`}
        >
          Thông tin ({formattedInfoScore})
        </span>
      </>
    );
  };

  const renderRecommendedCard = (deck: RecommendedDeck) => (
    <button
      key={deck.id}
      type="button"
      className="preset-card preset-card-button"
      onClick={() => {
        onSelectPreset([...deck.roles]);
        onClose();
      }}
      title={`Áp dụng ${deck.badgeVi}`}
    >
      <div className="preset-card-row1">
        <div className="preset-card-info">
          <span
            className={`preset-rec-badge ${deck.source === 'PRESET' ? 'verified' : 'generated'}`}
          >
            {deck.badgeVi}
          </span>
          {deck.presetNameVi && (
            <>
              <span className="preset-sep">·</span>
              <strong className="preset-theme-name">{deck.presetNameVi}</strong>
            </>
          )}
          {renderMetricBadges(deck.balanceScore, deck.infoScore, deck.infoStatus, deck.playerCount)}
        </div>
        <span className="preset-select-btn">{applyButtonLabel}</span>
      </div>

      <div className="preset-card-row2">
        {formatRoleEntries(deck.roles).map((entry, idx) => (
          <Fragment key={entry.roleId}>
            {idx > 0 && ' · '}
            <span className={seedRoles.includes(entry.roleId) ? 'preset-seed-highlight' : undefined}>
              {entry.label}
            </span>
          </Fragment>
        ))}
      </div>

      <div className="preset-card-notes">{deck.explanationVi}</div>
    </button>
  );

  return (
    <div
      className="preset-modal-backdrop"
      role="presentation"
    >
      <button
        type="button"
        aria-label="Đóng mẫu bộ bài"
        onClick={onClose}
        style={{
          position: 'fixed',
          inset: 0,
          border: 0,
          padding: 0,
          background: 'transparent',
          cursor: 'default',
        }}
      />
      <div
        className="preset-modal-container"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preset-modal-title"
        style={{ position: 'relative', zIndex: 1 }}
      >
        {/* Header 1 dòng phẳng */}
        <div className="preset-modal-header">
          <h2 id="preset-modal-title" className="preset-modal-title">
            {seedRoles.length > 0 ? 'Gợi ý bộ bài theo vai' : 'Mẫu bộ bài'}
          </h2>

          <div className="preset-header-controls">
            <div className="preset-counter-box" aria-label="Chọn số người chơi">
              <button
                type="button"
                className="preset-counter-btn"
                disabled={selectedCount <= 6}
                onClick={() => setSelectedCount((c) => Math.max(6, c - 1))}
                aria-label="Giảm số người"
                title="Giảm 1 người"
              >
                −
              </button>
              <span className="preset-counter-value">{selectedCount} người</span>
              <button
                type="button"
                className="preset-counter-btn"
                disabled={selectedCount >= 16}
                onClick={() => setSelectedCount((c) => Math.min(16, c + 1))}
                aria-label="Tăng số người"
                title="Tăng 1 người"
              >
                +
              </button>
            </div>

            <button
              type="button"
              className="preset-modal-close-btn"
              onClick={onClose}
              aria-label="Đóng"
              title="Đóng"
            >
              ×
            </button>
          </div>
        </div>

        {/* Thanh gọn: Phải có vai... (hỗ trợ chọn nhiều vai) */}
        <div className="preset-seed-bar">
          <span className="preset-seed-label">
            {seedRoles.length > 0
              ? `Phải có vai (${seedRoles.length}/${selectedCount}):`
              : 'Phải có vai:'}
          </span>
          <div className="preset-seed-chips">
            {seedRoles.map((roleId) => {
              const name = ROLES_BY_ID[roleId]?.nameVi ?? roleId;
              return (
                <span key={roleId} className="preset-seed-chip">
                  <span>{name}</span>
                  <button
                    type="button"
                    className="preset-seed-chip-remove"
                    onClick={() => handleRemoveSeedRole(roleId)}
                    aria-label={`Bỏ vai ${name}`}
                    title={`Bỏ vai ${name}`}
                  >
                    ×
                  </button>
                </span>
              );
            })}
            {seedRoles.length < selectedCount && (
              <button
                type="button"
                className={`preset-seed-add-btn ${pickerOpen ? 'active' : ''}`}
                onClick={() => setPickerOpen((prev) => !prev)}
              >
                {pickerOpen ? 'Xong' : '+ Chọn vai'}
              </button>
            )}
          </div>
          {seedRoles.length > 0 && (
            <div className="preset-seed-actions">
              {seedRoles.length >= 2 && (
                <button
                  type="button"
                  className="preset-seed-clear-btn"
                  onClick={() => {
                    setSeedRoles([]);
                    setPickerOpen(false);
                    setVariationSeed(1);
                  }}
                  title="Bỏ toàn bộ vai đang chọn"
                >
                  Xóa hết
                </button>
              )}
              <button
                type="button"
                className="preset-reroll-btn"
                onClick={() => setVariationSeed((v) => v + 1)}
                title="Sinh phương án khác giữ nguyên vai đã chọn"
              >
                Đổi gợi ý
              </button>
            </div>
          )}
        </div>

        {/* Khay chọn vai gọn (chỉ bung khi bấm + Chọn vai) */}
        {pickerOpen && (
          <div className="preset-seed-picker">
            <div className="preset-seed-search-wrap">
              <input
                type="text"
                className="preset-seed-search"
                aria-label="Tìm nhanh vai muốn thêm"
                placeholder="Tìm vai (vd: muc su, soi an minh, phong hoa)..."
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
              />
              {pickerQuery && (
                <button
                  type="button"
                  className="preset-seed-search-clear"
                  onClick={() => setPickerQuery('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  title="Xóa từ khóa"
                >
                  ×
                </button>
              )}
            </div>
            {!pickerQuery.trim() && (
              <div className="preset-quick-picks">
                {QUICK_SEED_ROLES.filter((id) => !seedRoles.includes(id)).map((id) => {
                  const roleDef = ROLES_BY_ID[id];
                  if (!roleDef) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      className="preset-quick-pick-chip"
                      onClick={() => handleAddSeedRole(id)}
                    >
                      {roleDef.nameVi}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="preset-picker-list">
              {pickerResults.length === 0 ? (
                <p className="preset-picker-empty">Không tìm thấy vai phù hợp.</p>
              ) : (
                pickerResults.map(({ role }) => (
                  <button
                    key={role.id}
                    type="button"
                    className="preset-picker-item"
                    onClick={() => handleAddSeedRole(role.id)}
                    title={role.shortDesc}
                  >
                    <span>{role.nameVi}</span>
                    {role.multiDeviceOnly && isSingleDevice && (
                      <span className="preset-picker-multi-tag">Nhiều máy</span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Nội dung chính: Gợi ý theo vai HOẶC Danh sách Mẫu bộ bài chuẩn */}
        <div className="preset-cards-list">
          {recommendationResult ? (
            recommendationResult.status === 'OK' ? (
              recommendationResult.decks.map(renderRecommendedCard)
            ) : (
              <div className="preset-rec-alert" role="status">
                <p className="preset-rec-alert-msg">{recommendationResult.messageVi}</p>
                <div className="preset-rec-alert-actions">
                  {recommendationResult.status === 'INFEASIBLE_FOR_PLAYER_COUNT' &&
                    recommendationResult.suggestedMinPlayers !== null && (
                      <button
                        type="button"
                        className="preset-rec-action-primary"
                        onClick={() =>
                          setSelectedCount(recommendationResult.suggestedMinPlayers!)
                        }
                      >
                        Chuyển sang {recommendationResult.suggestedMinPlayers} người
                      </button>
                    )}
                  <button
                    type="button"
                    className="preset-rec-action-secondary"
                    onClick={() => {
                      if (
                        recommendationResult.status === 'UNSUPPORTED_IN_SINGLE_DEVICE' &&
                        recommendationResult.blockedRoleIds.length > 0
                      ) {
                        const blockedSet = new Set(recommendationResult.blockedRoleIds);
                        setSeedRoles((prev) => prev.filter((id) => !blockedSet.has(id)));
                      } else {
                        setSeedRoles([]);
                      }
                    }}
                  >
                    Gỡ vai này
                  </button>
                </div>
              </div>
            )
          ) : (
            presetsForCount.map((preset) => {
              const isMultiOnly = Boolean(preset.isMultiDeviceOnly);
              const isBlocked = isSingleDevice && isMultiOnly;
              const isThirdPartyTheme = preset.theme === 'THIRD_PARTY';

              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={isBlocked}
                  className={`preset-card preset-card-button ${isBlocked ? 'disabled' : ''}`}
                  onClick={() => {
                    if (isBlocked) return;
                    onSelectPreset(preset.roles);
                    onClose();
                  }}
                  title={
                    isBlocked
                      ? 'Chế độ 1 máy không hỗ trợ vai đặc biệt trong bộ bài này'
                      : `Áp dụng mẫu ${preset.nameVi}`
                  }
                >
                  <div className="preset-card-row1">
                    <div className="preset-card-info">
                      <strong
                        className={`preset-theme-name ${isThirdPartyTheme ? 'is-third-party' : ''}`}
                      >
                        {getThemeNameVi(preset.theme)}
                      </strong>
                      {isThirdPartyTheme && (
                        <>
                          <span className="preset-sep">·</span>
                          <span className="preset-sub-name">{preset.nameVi}</span>
                        </>
                      )}
                      {renderMetricBadges(
                        preset.balanceScore,
                        preset.infoScore,
                        preset.infoStatus,
                        preset.playerCount
                      )}
                      {isMultiOnly && (
                        <>
                          <span className="preset-sep">·</span>
                          <span
                            className={`preset-device-badge ${isBlocked ? 'blocked' : ''}`}
                            title={
                              isSingleDevice
                                ? 'Bộ bài chứa vai ẩn bí mật, không hỗ trợ 1 máy'
                                : 'Yêu cầu màn hình riêng'
                            }
                          >
                            {isSingleDevice ? 'Chỉ nhiều máy' : 'Nhiều máy'}
                          </span>
                        </>
                      )}
                    </div>

                    <span className="preset-select-btn">
                      {isBlocked ? 'Không khả dụng' : 'Chọn'}
                    </span>
                  </div>

                  <div className="preset-card-row2">
                    {formatRoleEntries(preset.roles).map((entry, idx) => (
                      <Fragment key={entry.roleId}>
                        {idx > 0 && ' · '}
                        {entry.label}
                      </Fragment>
                    ))}
                  </div>

                  {preset.branchingNotesVi && (
                    <div className="preset-card-notes">{preset.branchingNotesVi}</div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
