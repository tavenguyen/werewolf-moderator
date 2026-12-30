import { useEffect, useRef } from 'react';

export interface LeaveOrCloseRoomModalProps {
  isOpen: boolean;
  variant: 'player' | 'host-close';
  isInActiveMatch?: boolean;
  isBusy?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  onSwitchToEndGame?: () => void;
  onLeaveAndTransfer?: () => Promise<void> | void;
}

/**
 * Hộp thoại xác nhận rời phòng (Người chơi) hoặc đóng phòng toàn bộ (Quản trò)
 * trong chế độ Multi-Device. Mặc định focus vào nút an toàn để tránh bấm nhầm.
 */
export default function LeaveOrCloseRoomModal({
  isOpen,
  variant,
  isInActiveMatch = false,
  isBusy = false,
  onClose,
  onConfirm,
  onSwitchToEndGame,
  onLeaveAndTransfer,
}: LeaveOrCloseRoomModalProps) {
  const safeBtnRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    safeBtnRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        e.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      openerRef.current?.focus();
    };
  }, [isOpen, isBusy, onClose]);

  if (!isOpen) return null;

  const isHostClose = variant === 'host-close';
  const titleId = 'leave-or-close-room-title';
  const title = isHostClose
    ? 'Đóng phòng cho tất cả mọi người?'
    : 'Rời khỏi phòng đang chơi?';
  const description = isHostClose
    ? 'Toàn bộ người chơi trong phòng sẽ được đưa về Trang chủ và ván đấu hiện tại sẽ dừng ngay lập tức.'
    : 'Ghế của bạn vẫn được giữ nguyên trên bàn để không ảnh hưởng vị trí ngồi và nhật ký ván đấu. Nếu cần xử lý thêm, hãy báo Quản trò.';
  const safeButtonLabel = isHostClose ? 'Quay lại' : 'Ở lại ván đấu';
  const confirmButtonLabel = isHostClose ? 'Đóng phòng cho tất cả' : 'Xác nhận rời phòng';

  return (
    <div
      role="presentation"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 950,
        background: 'rgba(6, 8, 12, 0.82)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <button
        type="button"
        aria-label="Đóng hộp thoại"
        disabled={isBusy}
        onClick={() => {
          if (!isBusy) onClose();
        }}
        style={{
          position: 'fixed',
          inset: 0,
          border: 0,
          padding: 0,
          background: 'transparent',
          cursor: 'default',
        }}
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          maxWidth: '390px',
          background: '#131720',
          border: '1px solid rgba(239, 68, 68, 0.42)',
          borderRadius: '14px',
          padding: '20px',
          color: '#e2e8f0',
          boxShadow: '0 18px 48px rgba(0, 0, 0, 0.78)',
        }}
      >
        <h2
          id={titleId}
          style={{ margin: '0 0 10px', fontSize: '17px', color: '#f8fafc' }}
        >
          {title}
        </h2>
        <p style={{ margin: '0 0 18px', fontSize: '13.5px', lineHeight: 1.55, color: '#cbd5e1' }}>
          {description}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <button
            ref={safeBtnRef}
            type="button"
            disabled={isBusy}
            onClick={onClose}
            style={{
              minHeight: '44px',
              padding: '10px 14px',
              borderRadius: '8px',
              border: '1px solid rgba(212, 175, 55, 0.45)',
              background: 'rgba(212, 175, 55, 0.16)',
              color: '#f5d77f',
              fontWeight: 600,
              fontSize: '14px',
              cursor: isBusy ? 'not-allowed' : 'pointer',
              opacity: isBusy ? 0.6 : 1,
            }}
          >
            {safeButtonLabel}
          </button>

          {isHostClose && isInActiveMatch && onLeaveAndTransfer && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onLeaveAndTransfer()}
              style={{
                minHeight: '44px',
                padding: '10px 14px',
                borderRadius: '8px',
                border: '1px solid rgba(56, 189, 248, 0.45)',
                background: 'rgba(14, 165, 233, 0.16)',
                color: '#bae6fd',
                fontWeight: 600,
                fontSize: '14px',
                cursor: isBusy ? 'not-allowed' : 'pointer',
                opacity: isBusy ? 0.6 : 1,
              }}
            >
              Rời phòng & giao quyền Quản trò
            </button>
          )}

          {isHostClose && isInActiveMatch && onSwitchToEndGame && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onSwitchToEndGame}
              style={{
                minHeight: '44px',
                padding: '10px 14px',
                borderRadius: '8px',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                background: 'rgba(255, 255, 255, 0.05)',
                color: '#e2e8f0',
                fontWeight: 500,
                fontSize: '13.5px',
                cursor: isBusy ? 'not-allowed' : 'pointer',
                opacity: isBusy ? 0.6 : 1,
              }}
            >
              Kết thúc / Về Phòng chờ thay vì đóng
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onConfirm()}
            style={{
              minHeight: '44px',
              padding: '10px 14px',
              borderRadius: '8px',
              border: '1px solid rgba(239, 68, 68, 0.5)',
              background: 'rgba(220, 38, 38, 0.24)',
              color: '#fca5a5',
              fontWeight: 600,
              fontSize: '14px',
              cursor: isBusy ? 'not-allowed' : 'pointer',
              opacity: isBusy ? 0.6 : 1,
            }}
          >
            {confirmButtonLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
