import { useEffect, useMemo, useRef, useState } from 'react';
import {
  RELEASE_TAG_META,
  RELEASE_TYPE_META,
  type ReleaseFilterTag,
  type ReleaseNote,
} from '../changelog/releaseSchema';
import { compareSemver, filterReleasesByTag } from '../changelog/releaseService';
import { PROJECT_CREDIT } from '../config/projectMeta';
import { GameIcon } from './GameIcons';
import './releaseNotesModal.css';

interface ReleaseNotesModalProps {
  isOpen: boolean;
  onClose: () => void;
  releases: ReadonlyArray<ReleaseNote>;
  latestVersion: string;
  seenVersion: string | null;
  onOpenFeedback?: () => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ readonly value: ReleaseFilterTag; readonly label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'update', label: 'Cập nhật' },
  { value: 'fix', label: 'Sửa lỗi' },
  { value: 'audio', label: 'Âm thanh' },
  { value: 'ux', label: 'Trải nghiệm' },
  { value: 'security', label: 'Bảo mật' },
];

export default function ReleaseNotesModal({
  isOpen,
  onClose,
  releases,
  latestVersion,
  seenVersion,
  onOpenFeedback,
}: ReleaseNotesModalProps) {
  const [activeFilter, setActiveFilter] = useState<ReleaseFilterTag>('all');
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    setActiveFilter('all');
    const frame = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const filteredReleases = useMemo(
    () => filterReleasesByTag(releases, activeFilter),
    [releases, activeFilter]
  );

  if (!isOpen) return null;

  return (
    <div
      className="release-modal-backdrop"
      onPointerMove={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="release-modal-backdrop-btn"
        tabIndex={-1}
        aria-label="Đóng nhật ký cập nhật"
        onClick={onClose}
      />
      <div
        className="release-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="release-notes-modal-title"
      >
        <div className="release-modal-head">
          <div className="release-modal-title-group">
            <h2 id="release-notes-modal-title">Nhật ký cập nhật</h2>
            <span className="release-current-pill">{latestVersion}</span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="release-modal-close"
            onClick={onClose}
            aria-label="Đóng nhật ký cập nhật"
          >
            ×
          </button>
        </div>

        <div className="release-filter-row" role="tablist" aria-label="Lọc theo nhóm thay đổi">
          {FILTER_OPTIONS.map((option) => {
            const isActive = activeFilter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`release-filter-chip ${isActive ? 'is-active' : ''}`}
                onClick={() => setActiveFilter(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <div className="release-modal-body">
          {filteredReleases.length === 0 ? (
            <div className="release-empty-state" role="status">
              <p>Chưa có ghi chú nào thuộc nhóm này.</p>
            </div>
          ) : (
            filteredReleases.map((release) => {
              const isLatest = release.version === latestVersion;
              const isUnread =
                seenVersion === null || compareSemver(release.version, seenVersion) > 0;
              const typeMeta = RELEASE_TYPE_META[release.releaseType];
              return (
                <article
                  key={release.version}
                  className={`release-card ${isLatest ? 'is-latest' : ''} ${isUnread ? 'is-unread' : ''}`}
                >
                  <header className="release-card-head">
                    <div className="release-card-badges">
                      <span className="release-version-pill">{release.version}</span>
                      <span className={`release-type-pill tone-${typeMeta.tone}`}>
                        {typeMeta.labelVi}
                      </span>
                      {isLatest && <span className="release-latest-badge">MỚI NHẤT</span>}
                    </div>
                    <time className="release-date" dateTime={release.date}>
                      {release.date}
                    </time>
                  </header>
                  <h3 className="release-card-title">{release.title}</h3>
                  <ul className="release-entry-list">
                    {release.items.map((item) => {
                      const meta = RELEASE_TAG_META[item.tag];
                      return (
                        <li key={item.id} className="release-entry-item">
                          <span className={`release-tag-badge tone-${meta.tone}`}>
                            {meta.shortLabel}
                          </span>
                          <div className="release-entry-copy">
                            <span className="release-entry-summary">{item.summary}</span>
                            {item.detail && (
                              <span className="release-entry-detail">{item.detail}</span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </article>
              );
            })
          )}
        </div>

        <div className="release-modal-footer">
          {onOpenFeedback && (
            <div className="release-footer-feedback">
              <span className="release-footer-prompt">Phát hiện lỗi hoặc có ý tưởng mới?</span>
              <button
                type="button"
                className="release-footer-feedback-btn"
                onClick={() => {
                  onClose();
                  onOpenFeedback();
                }}
              >
                Gửi góp ý
              </button>
            </div>
          )}
          <div className="release-footer-credit">
            <a
              href={PROJECT_CREDIT.repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="release-credit-link"
            >
              <GameIcon name="github" size={13} />
              <span>
                {PROJECT_CREDIT.repoSlug} · {PROJECT_CREDIT.authorName} &amp; {PROJECT_CREDIT.coAuthorName}
              </span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
