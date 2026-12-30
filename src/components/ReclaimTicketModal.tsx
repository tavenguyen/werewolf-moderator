import { useMemo, useState } from 'react';
import { generateQrSvgString } from '../utils/qrCodeSvg';

export interface ReclaimTicketModalProps {
  isOpen: boolean;
  playerName: string;
  reclaimUrl: string;
  onClose: () => void;
}

export default function ReclaimTicketModal({
  isOpen,
  playerName,
  reclaimUrl,
  onClose,
}: ReclaimTicketModalProps) {
  const [copied, setCopied] = useState(false);

  const qrSvg = useMemo(() => {
    if (!isOpen || !reclaimUrl) return '';
    return generateQrSvgString(reclaimUrl);
  }, [isOpen, reclaimUrl]);

  if (!isOpen || !reclaimUrl) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(reclaimUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard error
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(5, 7, 12, 0.82)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      role="presentation"
    >
      <button
        type="button"
        aria-label="Đóng hộp thoại"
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
        role="dialog"
        aria-modal="true"
        aria-labelledby="reclaim-modal-title"
        style={{
          position: 'relative',
          zIndex: 1,
          width: 'min(100%, 400px)',
          background: '#141721',
          border: '1.5px solid rgba(56, 189, 248, 0.45)',
          borderRadius: '14px',
          padding: '18px',
          color: '#f1f5f9',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          textAlign: 'center',
        }}
      >
        <h3 id="reclaim-modal-title" style={{ margin: 0, fontSize: '16px', color: '#bae6fd' }}>
          Link vào lại ghế: {playerName}
        </h3>
        <p style={{ margin: 0, fontSize: '12.5px', color: '#94a3b8' }}>
          Hiệu lực 10 phút · Dùng 1 lần duy nhất (thu hồi token cũ)
        </p>

        {qrSvg && (
          <div
            style={{
              background: '#ffffff',
              padding: '10px',
              borderRadius: '10px',
              width: '180px',
              height: '180px',
              margin: '0 auto',
            }}
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
        )}

        <input
          type="text"
          readOnly
          value={reclaimUrl}
          onFocus={(e) => e.currentTarget.select()}
          style={{
            width: '100%',
            padding: '8px 10px',
            borderRadius: '8px',
            border: '1px solid rgba(148, 163, 184, 0.35)',
            background: '#0f172a',
            color: '#e2e8f0',
            fontSize: '12px',
          }}
        />

        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
          <button
            type="button"
            onClick={() => void handleCopy()}
            style={{
              flex: 1,
              padding: '9px 12px',
              borderRadius: '8px',
              border: '1px solid rgba(56, 189, 248, 0.6)',
              background: 'rgba(14, 165, 233, 0.2)',
              color: '#e0f2fe',
              fontWeight: 600,
              cursor: 'pointer',
              touchAction: 'manipulation',
            }}
          >
            {copied ? 'Đã chép link!' : 'Chép link'}
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '9px 14px',
              borderRadius: '8px',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              background: 'rgba(30, 41, 59, 0.8)',
              color: '#cbd5e1',
              fontWeight: 600,
              cursor: 'pointer',
              touchAction: 'manipulation',
            }}
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
