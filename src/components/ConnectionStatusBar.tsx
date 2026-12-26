import { useEffect, useState } from 'react';
import { useGameSession } from '../adapters/useGameSession';
import type { ScreenName } from '../navigation';
import type { PlayerId } from '../engine/types';
import { GameIcon } from './GameIcons';
import { formatSeatBadge } from '../utils/formatSeat';
import './connectionStatusBar.css';

interface PendingReclaimRequest {
  requestId: string;
  playerId: PlayerId;
  name: string;
  seatIndex: number;
  expiresAt: number;
}

interface ConnectionStatusBarProps {
  screen: ScreenName;
}

const DISCONNECT_BANNER_DELAY_MS = 2000;

export default function ConnectionStatusBar({ screen }: ConnectionStatusBarProps) {
  const { state, actions, deviceMode } = useGameSession();
  const isActive = deviceMode === 'MULTI_DEVICE' && screen !== 'home' && Boolean(state.roomCode);

  const [showDisconnected, setShowDisconnected] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const [busyRequestIds, setBusyRequestIds] = useState<Record<string, boolean>>({});
  const [resolveErrors, setResolveErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isActive || state.isConnected) {
      setShowDisconnected(false);
      setIsReconnecting(false);
      setReconnectError(null);
      return;
    }

    const timer = window.setTimeout(() => {
      setShowDisconnected(true);
    }, DISCONNECT_BANNER_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isActive, state.isConnected]);

  if (!isActive) {
    return null;
  }

  const stateWithReclaim = state as typeof state & {
    pendingReclaimRequests?: PendingReclaimRequest[];
  };
  const actionsWithExtensions = actions as typeof actions & {
    forceReconnect?: () => Promise<{ ok: boolean; reason?: string; message?: string }>;
    resolveSeatReclaim?: (
      requestId: string,
      approve: boolean
    ) => Promise<{ resolved: boolean; approved: boolean }>;
  };

  const pendingRequests = state.isHost ? (stateWithReclaim.pendingReclaimRequests ?? []) : [];
  const hasDisconnectedBanner = showDisconnected && !state.isConnected;
  const hasReclaimBanners = pendingRequests.length > 0;

  if (!hasDisconnectedBanner && !hasReclaimBanners) {
    return null;
  }

  const handleForceReconnect = async () => {
    if (isReconnecting || !actionsWithExtensions.forceReconnect) return;
    setIsReconnecting(true);
    setReconnectError(null);
    try {
      const result = await actionsWithExtensions.forceReconnect();
      if (!result.ok) {
        setReconnectError(result.message || 'Chưa thể kết nối lại. Vui lòng thử lại.');
      }
    } catch (err) {
      setReconnectError(
        err instanceof Error && err.message
          ? err.message
          : 'Không thể kết nối lại máy chủ lúc này.'
      );
    } finally {
      setIsReconnecting(false);
    }
  };

  const handleResolveReclaim = async (requestId: string, approve: boolean) => {
    if (busyRequestIds[requestId] || !actionsWithExtensions.resolveSeatReclaim) return;
    setBusyRequestIds((prev) => ({ ...prev, [requestId]: true }));
    setResolveErrors((prev) => {
      if (!(requestId in prev)) return prev;
      const next = { ...prev };
      delete next[requestId];
      return next;
    });

    try {
      await actionsWithExtensions.resolveSeatReclaim(requestId, approve);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể xử lý yêu cầu lúc này. Vui lòng thử lại.';
      setResolveErrors((prev) => ({ ...prev, [requestId]: message }));
    } finally {
      setBusyRequestIds((prev) => {
        const next = { ...prev };
        delete next[requestId];
        return next;
      });
    }
  };

  return (
    <div className="conn-status-stack">
      {hasDisconnectedBanner && (
        <div className="conn-status-bar" role="status" aria-live="polite">
          <div className="conn-status-main">
            <span className="conn-status-dot" aria-hidden="true" />
            <span className="conn-status-text">
              Mất kết nối máy chủ — đang tự nối lại...
            </span>
          </div>
          <div className="conn-status-actions">
            {actionsWithExtensions.forceReconnect && (
              <button
                type="button"
                className="conn-status-btn"
                disabled={isReconnecting}
                onClick={() => void handleForceReconnect()}
              >
                {isReconnecting ? 'Đang nối lại...' : 'Thử kết nối lại ngay'}
              </button>
            )}
          </div>
          {reconnectError && (
            <div className="conn-status-error" role="alert">
              <GameIcon name="alert" size={13} />
              <span>{reconnectError}</span>
            </div>
          )}
        </div>
      )}

      {hasReclaimBanners && (
        <div className="reclaim-approval-list" aria-label="Yêu cầu vào lại ghế">
          {pendingRequests.map((req) => {
            const isBusy = Boolean(busyRequestIds[req.requestId]);
            const errText = resolveErrors[req.requestId];
            return (
              <div
                key={req.requestId}
                className="reclaim-approval-banner"
                role="alert"
                aria-live="assertive"
              >
                <div className="reclaim-approval-info">
                  <GameIcon name="link" size={15} className="reclaim-approval-icon" />
                  <span className="reclaim-approval-text">
                    <strong>
                      {formatSeatBadge(req.seatIndex, state.publicView?.players)} {req.name}
                    </strong>{' '}
                    xin vào lại ghế
                  </span>
                </div>
                <div className="reclaim-approval-actions">
                  <button
                    type="button"
                    className="reclaim-approval-btn is-approve"
                    disabled={isBusy || !actionsWithExtensions.resolveSeatReclaim}
                    onClick={() => void handleResolveReclaim(req.requestId, true)}
                  >
                    {isBusy ? 'Đang xử lý...' : 'Cho vào lại'}
                  </button>
                  <button
                    type="button"
                    className="reclaim-approval-btn is-reject"
                    disabled={isBusy || !actionsWithExtensions.resolveSeatReclaim}
                    onClick={() => void handleResolveReclaim(req.requestId, false)}
                  >
                    Từ chối
                  </button>
                </div>
                {errText && <div className="reclaim-approval-error">{errText}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
