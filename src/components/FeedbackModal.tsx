import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { useGameSession } from '../adapters/useGameSession';
import { audioController } from '../audio/audioController';
import { APP_VERSION } from '../changelog/releases';
import { PROJECT_CREDIT } from '../config/projectMeta';
import { collectSafeDiagnostics } from '../feedback/diagnosticsBuffer';
import {
  buildGithubPrefilledIssueUrl,
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_META,
  MAX_ATTACHMENTS,
  sanitizePlainText,
  type FeedbackCategory,
  type FeedbackPayload,
} from '../feedback/feedbackSchema';
import {
  compressImageFileToAttachment,
  extractImageFilesFromClipboard,
  extractImageFilesFromFileList,
  type CompressedImageAttachment,
} from '../feedback/imagePasteCompressor';
import { GameIcon } from './GameIcons';
import './feedbackModal.css';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSenderName?: string;
}

type SubmitPhase = 'idle' | 'compressing' | 'submitting' | 'success' | 'error';

interface SubmitSuccessInfo {
  readonly issueNumber: number;
  readonly issueUrl: string;
}

function readInitialSenderName(propName?: string): string {
  const fromProp = sanitizePlainText(propName ?? '', 40);
  if (fromProp.length > 0) {
    return fromProp;
  }
  try {
    const saved = localStorage.getItem('werewolf_nickname') ?? '';
    if (saved === 'Minh Khang') {
      return '';
    }
    return sanitizePlainText(saved, 40);
  } catch {
    return '';
  }
}

export default function FeedbackModal({
  isOpen,
  onClose,
  initialSenderName,
}: FeedbackModalProps) {
  const { state } = useGameSession();

  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [message, setMessage] = useState('');
  const [senderName, setSenderName] = useState(() => readInitialSenderName(initialSenderName));
  const [attachments, setAttachments] = useState<CompressedImageAttachment[]>([]);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [showDiagnosticsPreview, setShowDiagnosticsPreview] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [submitPhase, setSubmitPhase] = useState<SubmitPhase>('idle');
  const [feedbackError, setFeedbackError] = useState('');
  const [attachmentNotice, setAttachmentNotice] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [successInfo, setSuccessInfo] = useState<SubmitSuccessInfo | null>(null);

  const messageRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Reset only transient submission error/drag banner when reopened; preserve unsent draft if reopened accidentally
  useEffect(() => {
    if (!isOpen) return;

    setSenderName((prev) => (prev.trim().length > 0 ? prev : readInitialSenderName(initialSenderName)));
    setIsDragOver(false);

    const frame = window.requestAnimationFrame(() => {
      messageRef.current?.focus();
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
  }, [isOpen, initialSenderName]);

  const diagnosticsSnapshot = useMemo(() => {
    if (!isOpen) return undefined;
    const amp = audioController.getAmplifierState();
    return collectSafeDiagnostics({
      appVersion: APP_VERSION,
      deviceMode: state.deviceMode,
      hostMode: state.hostMode,
      phase: state.publicView?.phase ?? null,
      roundNumber: state.publicView?.roundNumber,
      isPaused: state.timerSnapshot?.isPaused ?? state.publicView?.isPaused,
      isConnected: state.isConnected,
      audioStatus: audioController.getAudioStatus(),
      amplifierPercent: amp.levelPercent,
      isMuted: amp.isMuted,
      isVoiceMuted: amp.isVoiceMuted,
    });
  }, [
    isOpen,
    state.deviceMode,
    state.hostMode,
    state.publicView?.phase,
    state.publicView?.roundNumber,
    state.publicView?.isPaused,
    state.timerSnapshot?.isPaused,
    state.isConnected,
  ]);

  const githubFallbackUrl = useMemo(
    () =>
      buildGithubPrefilledIssueUrl({
        category,
        message: message.trim() || 'Mô tả góp ý...',
        senderName: senderName.trim() || undefined,
        diagnostics: includeDiagnostics ? diagnosticsSnapshot : undefined,
      }),
    [category, message, senderName, includeDiagnostics, diagnosticsSnapshot]
  );

  if (!isOpen) return null;

  const processIncomingImageFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setAttachmentNotice('');

    const availableSlots = MAX_ATTACHMENTS - attachments.length;
    if (availableSlots <= 0) {
      setAttachmentNotice(`Đã đạt giới hạn tối đa ${MAX_ATTACHMENTS} ảnh đính kèm.`);
      return;
    }

    const filesToProcess = files.slice(0, availableSlots);
    const skippedCount = files.length - filesToProcess.length;

    const previousPhase = submitPhase === 'error' ? 'error' : 'idle';
    setSubmitPhase('compressing');

    const nextAttachments: CompressedImageAttachment[] = [];
    const errors: string[] = [];

    for (const file of filesToProcess) {
      try {
        const compressed = await compressImageFileToAttachment(file);
        nextAttachments.push(compressed);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : 'Không thể xử lý tệp ảnh.');
      }
    }

    if (nextAttachments.length > 0) {
      setAttachments((prev) => [...prev, ...nextAttachments].slice(0, MAX_ATTACHMENTS));
    }

    if (errors.length > 0) {
      setAttachmentNotice(errors[0] ?? 'Không thể xử lý ảnh đính kèm.');
    } else if (skippedCount > 0) {
      setAttachmentNotice(`Chỉ thêm được ${filesToProcess.length} ảnh (tối đa ${MAX_ATTACHMENTS} ảnh).`);
    }

    setSubmitPhase(previousPhase);
  };

  const handlePaste = (event: ClipboardEvent<HTMLElement>) => {
    const pastedImages = extractImageFilesFromClipboard(event.clipboardData);
    if (pastedImages.length === 0) return;
    event.preventDefault();
    void processIncomingImageFiles(pastedImages);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    const droppedImages = extractImageFilesFromClipboard(event.dataTransfer);
    if (droppedImages.length > 0) {
      void processIncomingImageFiles(droppedImages);
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
    setAttachmentNotice('');
  };

  const handleResetForAnother = () => {
    setMessage('');
    setAttachments([]);
    setAttachmentNotice('');
    setFeedbackError('');
    setSuccessInfo(null);
    setSubmitPhase('idle');
    window.requestAnimationFrame(() => {
      messageRef.current?.focus();
    });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitPhase === 'compressing' || submitPhase === 'submitting') {
      return;
    }

    const trimmedMessage = sanitizePlainText(message, 2000);
    if (trimmedMessage.length < 5) {
      setFeedbackError('Vui lòng nhập ít nhất 5 ký tự để tụi mình hiểu rõ góp ý của bạn.');
      setSubmitPhase('error');
      return;
    }

    setFeedbackError('');
    setSubmitPhase('submitting');

    const payload: FeedbackPayload = {
      category,
      message: trimmedMessage,
      ...(senderName.trim().length > 0 ? { senderName: sanitizePlainText(senderName, 40) } : {}),
      ...(attachments.length > 0
        ? {
            attachments: attachments.map((item) => ({
              mimeType: item.mimeType,
              dataBase64: item.dataBase64,
            })),
          }
        : {}),
      ...(includeDiagnostics && diagnosticsSnapshot ? { diagnostics: diagnosticsSnapshot } : {}),
      ...(honeypot.length > 0 ? { website: honeypot } : {}),
    };

    try {
      const serverBase =
        (import.meta as unknown as { env?: { VITE_SERVER_URL?: string } }).env?.VITE_SERVER_URL ??
        '';
      const normalizedBase = serverBase.replace(/\/+$/, '');
      const response = await fetch(`${normalizedBase}/api/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const data = (await response.json().catch(() => null)) as {
        readonly ok?: boolean;
        readonly issueNumber?: number;
        readonly issueUrl?: string;
        readonly message?: string;
      } | null;

      if (!response.ok || !data?.ok) {
        throw new Error(
          data?.message ||
            'Không thể gửi góp ý trực tiếp lúc này. Bạn có thể mở biểu mẫu trên GitHub để gửi nhanh.'
        );
      }

      setSuccessInfo({
        issueNumber: typeof data.issueNumber === 'number' ? data.issueNumber : 0,
        issueUrl: typeof data.issueUrl === 'string' ? data.issueUrl : '',
      });
      setSubmitPhase('success');
    } catch (err) {
      setFeedbackError(
        err instanceof Error
          ? err.message
          : 'Không thể kết nối máy chủ gửi góp ý. Bạn có thể dùng nút mở GitHub bên dưới.'
      );
      setSubmitPhase('error');
    }
  };

  const isBusy = submitPhase === 'compressing' || submitPhase === 'submitting';

  return (
    <div
      className="feedback-modal-backdrop"
      onPointerMove={(e) => e.stopPropagation()}
      onPaste={handlePaste}
    >
      <button
        type="button"
        className="feedback-modal-backdrop-btn"
        tabIndex={-1}
        aria-label="Đóng hộp thoại góp ý"
        onClick={onClose}
      />

      <div
        className="feedback-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-modal-title"
      >
        <div className="feedback-modal-head">
          <div className="feedback-modal-title-group">
            <span className="feedback-modal-icon" aria-hidden="true">
              <GameIcon name="megaphone" size={16} />
            </span>
            <div>
              <h2 id="feedback-modal-title">Góp ý &amp; Báo lỗi</h2>
              <p className="feedback-modal-sub">Gửi trực tiếp cho đội ngũ Ma Sói Host trong vài giây</p>
            </div>
          </div>
          <button
            type="button"
            className="feedback-modal-close"
            onClick={onClose}
            aria-label="Đóng hộp thoại góp ý"
          >
            ×
          </button>
        </div>

        {submitPhase === 'success' && successInfo ? (
          <div className="feedback-success-panel" role="status">
            <div className="feedback-success-badge">
              <GameIcon name="check" size={18} />
              <span>Đã gửi góp ý thành công</span>
            </div>
            <p className="feedback-success-copy">
              Cảm ơn bạn đã giúp Ma Sói Host tốt hơn! Góp ý của bạn đã được ghi nhận lên hệ thống theo dõi.
            </p>
            {successInfo.issueUrl && (
              <a
                href={successInfo.issueUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="feedback-issue-link"
              >
                <GameIcon name="link" size={14} />
                <span>
                  {successInfo.issueNumber > 0
                    ? `Xem phiếu góp ý #${successInfo.issueNumber} trên GitHub`
                    : 'Xem phiếu góp ý trên GitHub'}
                </span>
              </a>
            )}
            <div className="feedback-success-actions">
              <button
                type="button"
                className="feedback-btn-secondary"
                onClick={handleResetForAnother}
              >
                Gửi góp ý khác
              </button>
              <button
                type="button"
                className="feedback-btn-primary"
                onClick={onClose}
              >
                Đóng
              </button>
            </div>
          </div>
        ) : (
          <form className="feedback-modal-form" onSubmit={handleSubmit}>
            {/* Honeypot anti-spam field */}
            <input
              type="text"
              name="website"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="feedback-honeypot-field"
            />

            {/* 1. 1-tap category chips */}
            <div className="feedback-category-row" role="group" aria-label="Loại góp ý">
              {FEEDBACK_CATEGORIES.map((cat) => {
                const isSelected = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={isSelected}
                    className={`feedback-category-chip ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setCategory(cat)}
                    disabled={isBusy}
                  >
                    {FEEDBACK_CATEGORY_META[cat].labelVi}
                  </button>
                );
              })}
            </div>

            {/* 2. Single main textarea */}
            <div className="feedback-field-group">
              <div className="feedback-label-row">
                <label className="feedback-label" htmlFor="feedback-message-input">
                  Nội dung
                </label>
                <span className="feedback-char-count">{message.length}/2000</span>
              </div>
              <textarea
                ref={messageRef}
                id="feedback-message-input"
                className="feedback-textarea"
                rows={4}
                maxLength={2000}
                value={message}
                disabled={isBusy}
                onChange={(e) => {
                  setMessage(e.target.value);
                  if (submitPhase === 'error') {
                    setSubmitPhase('idle');
                    setFeedbackError('');
                  }
                }}
                placeholder="Bạn gặp lỗi gì hoặc muốn góp ý điều gì? Có thể Ctrl+V dán ảnh chụp trực tiếp..."
              />
            </div>

            {/* 3. Compact image attachment strip */}
            <div
              className={`feedback-dropzone ${isDragOver ? 'is-drag-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
            >
              <div className="feedback-attach-bar">
                <button
                  type="button"
                  className="feedback-add-image-btn"
                  disabled={isBusy || attachments.length >= MAX_ATTACHMENTS}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <span>+ Thêm ảnh</span>
                  <span className="feedback-attach-count">
                    {attachments.length}/{MAX_ATTACHMENTS}
                  </span>
                </button>
                <span className="feedback-attach-hint">
                  {submitPhase === 'compressing'
                    ? 'Đang nén ảnh...'
                    : 'Dán Ctrl+V, kéo thả hoặc chọn ảnh từ máy'}
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="feedback-hidden-file-input"
                  onChange={(e) => {
                    const picked = extractImageFilesFromFileList(e.target.files);
                    e.target.value = '';
                    void processIncomingImageFiles(picked);
                  }}
                />
              </div>

              {attachments.length > 0 && (
                <div className="feedback-thumb-strip">
                  {attachments.map((item) => (
                    <div key={item.id} className="feedback-thumb-card">
                      <img
                        src={item.previewUrl}
                        alt="Ảnh đính kèm góp ý"
                        className="feedback-thumb-img"
                      />
                      <span className="feedback-thumb-size">
                        {Math.max(1, Math.round(item.sizeBytes / 1024))} KB
                      </span>
                      <button
                        type="button"
                        className="feedback-thumb-remove"
                        aria-label="Gỡ ảnh đính kèm"
                        onClick={() => handleRemoveAttachment(item.id)}
                        disabled={isBusy}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <p className="feedback-privacy-note">
                Tối đa 3 ảnh · Đã tự gỡ EXIF/GPS · Lưu trên GitHub (
                <a
                  href={PROJECT_CREDIT.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="feedback-credit-link"
                >
                  {PROJECT_CREDIT.repoSlug}
                </a>
                )
              </p>

              {attachmentNotice && (
                <p className="feedback-attach-notice" role="status">
                  {attachmentNotice}
                </p>
              )}
            </div>

            {/* 4. Optional Sender Name */}
            <div className="feedback-field-group">
              <label className="feedback-label" htmlFor="feedback-sender-input">
                Tên của bạn (tùy chọn)
              </label>
              <input
                id="feedback-sender-input"
                type="text"
                className="feedback-text-input"
                maxLength={40}
                value={senderName}
                disabled={isBusy}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Để trống nếu muốn gửi Ẩn danh"
              />
            </div>

            {/* 5. 1-line Diagnostics checkbox + preview */}
            <div className="feedback-diag-box">
              <div className="feedback-diag-row">
                <label className="feedback-diag-check-label">
                  <input
                    type="checkbox"
                    checked={includeDiagnostics}
                    disabled={isBusy}
                    onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                  />
                  <span>Đính kèm thông tin kỹ thuật giúp sửa lỗi nhanh hơn</span>
                </label>
                <button
                  type="button"
                  className="feedback-diag-toggle-btn"
                  aria-expanded={showDiagnosticsPreview}
                  onClick={() => setShowDiagnosticsPreview((prev) => !prev)}
                >
                  {showDiagnosticsPreview ? 'Ẩn' : 'Xem'}
                </button>
              </div>
              {showDiagnosticsPreview && diagnosticsSnapshot && (
                <pre className="feedback-diag-preview">
                  {JSON.stringify(diagnosticsSnapshot, null, 2)}
                </pre>
              )}
            </div>

            {/* Error state + GitHub prefilled fallback */}
            {submitPhase === 'error' && feedbackError && (
              <div className="feedback-error-box" role="alert">
                <div className="feedback-error-copy">
                  <GameIcon name="alert" size={15} />
                  <span>{feedbackError}</span>
                </div>
                <a
                  href={githubFallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="feedback-github-fallback-btn"
                >
                  <GameIcon name="link" size={14} />
                  <span>Mở biểu mẫu trên GitHub</span>
                </a>
              </div>
            )}

            <div className="feedback-submit-row">
              <button
                type="button"
                className="feedback-btn-secondary"
                onClick={onClose}
                disabled={submitPhase === 'submitting'}
              >
                Đóng
              </button>
              <button
                type="submit"
                className="feedback-btn-primary"
                disabled={isBusy}
              >
                {submitPhase === 'submitting'
                  ? 'Đang gửi...'
                  : submitPhase === 'compressing'
                    ? 'Đang nén ảnh...'
                    : 'Gửi góp ý'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
