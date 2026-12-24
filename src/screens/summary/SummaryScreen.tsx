import { useEffect, useRef, useState } from 'react';
import type { ScreenName } from '../../navigation';
import { useGameSession } from '../../adapters/useGameSession';
import { formatPostGameRoleLabel } from '../../engine/matchLog';
import { ROLES_BY_ID } from '../../engine/roles';
import { getRoleImage } from '../../assets/roles';
import { PROJECT_CREDIT } from '../../config/projectMeta';
import { GameIcon, type GameIconName } from '../../components/GameIcons';
import LeaveOrCloseRoomModal from '../../components/LeaveOrCloseRoomModal';
import { getRoleSymbol } from '../home/rolesData';
import type { WinOutcome } from '../../engine/types';
import MatchTimeline from './components/MatchTimeline';
import './summary.css';

interface WinnerBannerConfig {
  className: string;
  icon: GameIconName;
  eyebrow: string;
  title: string;
}

const WINNER_BANNER_MAP: Record<NonNullable<WinOutcome['winner']>, WinnerBannerConfig> = {
  WEREWOLF: {
    className: 'wolf-victory',
    icon: 'wolf',
    eyebrow: 'PHE THẮNG CUỘC',
    title: 'PHE MA SÓI CHIẾN THẮNG!',
  },
  VILLAGER: {
    className: 'village-victory',
    icon: 'sun',
    eyebrow: 'PHE THẮNG CUỘC',
    title: 'PHE DÂN LÀNG CHIẾN THẮNG!',
  },
  COUPLE: {
    className: 'couple-victory',
    icon: 'heart',
    eyebrow: 'PHE THẮNG CUỘC',
    title: 'CẶP ĐÔI CHIẾN THẮNG!',
  },
  TANNER: {
    className: 'third-victory',
    icon: 'mask',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'KẺ CHÁN ĐỜI CHIẾN THẮNG!',
  },
  PIED_PIPER: {
    className: 'third-victory',
    icon: 'music',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'NGƯỜI THỔI SÁO CHIẾN THẮNG!',
  },
  CULT_LEADER: {
    className: 'third-victory',
    icon: 'candle',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'CHỦ GIÁO PHÁI CHIẾN THẮNG!',
  },
  ANGEL: {
    className: 'third-victory',
    icon: 'sun',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'THIÊN THẦN CHIẾN THẮNG!',
  },
  WHITE_WOLF: {
    className: 'third-victory',
    icon: 'wolf',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'SÓI TRẮNG CHIẾN THẮNG!',
  },
  LONE_WOLF: {
    className: 'third-victory',
    icon: 'moon',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'SÓI CÔ ĐỘC CHIẾN THẮNG!',
  },
  HOODLUM: {
    className: 'third-victory',
    icon: 'swords',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'CÔN ĐỒ CHIẾN THẮNG!',
  },
  ARSONIST: {
    className: 'third-victory',
    icon: 'candle',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'KẺ PHÓNG HỎA CHIẾN THẮNG!',
  },
  PLAGUEBEARER: {
    className: 'third-victory',
    icon: 'skull',
    eyebrow: 'PHE THỨ 3 THẮNG CUỘC',
    title: 'THẦN CHẾT CHIẾN THẮNG!',
  },
  DRAW: {
    className: 'draw-victory',
    icon: 'scale',
    eyebrow: 'KẾT QUẢ VÁN ĐẤU',
    title: 'HÒA CẢ LÀNG!',
  },
};

const DEFAULT_WINNER_BANNER: WinnerBannerConfig = {
  className: 'draw-victory',
  icon: 'trophy',
  eyebrow: 'KẾT QUẢ VÁN ĐẤU',
  title: 'VÁN ĐẤU ĐÃ KẾT THÚC',
};

type SummaryScreenProps = {
  onNavigate?: (screen: ScreenName) => void;
  onOpenRules?: (tab?: 'rules' | 'roles') => void;
};

interface RoleDisplayItem {
  id: string;
  name: string;
  seatIndex: number;
  initialRoleId: string;
  initialRoleName: string;
  finalRoleName: string;
  finalRoleId: string;
  symbol: string;
  status: string;
  side: 'wolf' | 'village' | 'third';
  sideName: string;
  isAlive: boolean;
}

export default function SummaryScreen({ onNavigate, onOpenRules }: SummaryScreenProps) {
  const { state, actions, deviceMode } = useGameSession();
  const isMultiDeviceHost = state.isHost && deviceMode === 'MULTI_DEVICE';

  const postGame = state.postGameView;
  const publicView = state.publicView;
  const roomCode = state.roomCode || '7290';
  const gameKey = `${roomCode}:${publicView?.gameGeneration ?? 0}`;

  const enteredAtRef = useRef(Date.now());
  const [tab, setTab] = useState<'roles' | 'timeline'>('roles');
  const [notice, setNotice] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [showEarlyRematchConfirm, setShowEarlyRematchConfirm] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [showHostCloseConfirm, setShowHostCloseConfirm] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [isRematching, setIsRematching] = useState(false);

  useEffect(() => {
    setTab('roles');
    setShowEarlyRematchConfirm(false);
    setShowExitConfirm(false);
    setShowHostCloseConfirm(false);
    setIsExiting(false);
    setIsRematching(false);
    setNotice('');
    enteredAtRef.current = Date.now();
  }, [gameKey]);

  useEffect(() => {
    if (!showEarlyRematchConfirm && !showExitConfirm) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isRematching) {
        setShowEarlyRematchConfirm(false);
        setShowExitConfirm(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showEarlyRematchConfirm, showExitConfirm, isRematching]);

  const deathsByPlayerId = new Map(
    (postGame?.deaths ?? publicView?.deaths ?? []).map((d) => [d.playerId, d] as const)
  );

  const formatPlayerStatus = (playerId: string, isAlive: boolean): string => {
    if (isAlive) return 'Sống';
    const d = deathsByPlayerId.get(playerId);
    if (!d) return 'Đã chết';
    if (d.cause === 'VILLAGE_VOTE') return `Treo cổ Ngày ${d.roundNumber}`;
    if (d.phase === 'NIGHT') return `Chết Đêm ${d.roundNumber}`;
    return `Chết Ngày ${d.roundNumber}`;
  };

  // Chuẩn bị danh sách vai trò người chơi (mở sẵn 100%)
  const rolesList: RoleDisplayItem[] = (() => {
    if (postGame && postGame.allRoles && postGame.allRoles.length > 0) {
      return postGame.allRoles.map((p) => {
        const initDef = ROLES_BY_ID[p.initialRoleId];
        const baseFormattedName = formatPostGameRoleLabel(
          p.initialRoleId,
          p.finalRoleId,
          p.drunkRealRoleId
        );
        const madmanFakeRoleId =
          'madmanFakeRoleId' in p && typeof p.madmanFakeRoleId === 'string'
            ? p.madmanFakeRoleId
            : undefined;
        const formattedFinalName =
          p.finalRoleId === 'madman' &&
          madmanFakeRoleId &&
          !baseFormattedName.includes('tưởng mình là')
            ? `${baseFormattedName} (tưởng mình là ${ROLES_BY_ID[madmanFakeRoleId]?.nameVi ?? madmanFakeRoleId})`
            : baseFormattedName;
        const side =
          p.faction === 'WEREWOLF' ? 'wolf' : p.faction === 'THIRD_PARTY' ? 'third' : 'village';
        const sideName = side === 'wolf' ? 'Phe Ma Sói' : side === 'third' ? 'Phe Thứ 3' : 'Phe Dân làng';
        const symbol = getRoleSymbol(p.finalRoleId, p.faction);
        return {
          id: p.id,
          name: p.name,
          seatIndex: p.seatIndex,
          initialRoleId: p.initialRoleId,
          initialRoleName: initDef?.nameVi ?? p.initialRoleId,
          finalRoleName: formattedFinalName,
          finalRoleId: p.finalRoleId,
          symbol,
          status: formatPlayerStatus(p.id, p.isAlive),
          side,
          sideName,
          isAlive: p.isAlive,
        };
      });
    }

    // Fallback nếu chưa kết thúc ván
    const currentPlayers = publicView?.players ?? [];
    return currentPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      seatIndex: p.seatIndex,
      initialRoleId: '',
      initialRoleName: 'Chưa công bố',
      finalRoleName: 'Chưa công bố',
      finalRoleId: '',
      symbol: '❓',
      status: formatPlayerStatus(p.id, p.isAlive),
      side: 'village' as const,
      sideName: 'Bí mật',
      isAlive: p.isAlive,
    }));
  })();

  const winner = postGame?.winOutcome?.winner;
  const winnerBanner = winner ? WINNER_BANNER_MAP[winner] : DEFAULT_WINNER_BANNER;

  const executeRematch = async () => {
    if (isRematching) return;
    setIsRematching(true);
    setNotice('');
    try {
      await actions.hostRematch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể bắt đầu ván mới lúc này';
      setNotice(msg);
    } finally {
      setIsRematching(false);
      setShowEarlyRematchConfirm(false);
    }
  };

  const handleRematch = async () => {
    if (!state.isHost) {
      setNotice('Chỉ quản trò mới có thể bắt đầu ván mới.');
      return;
    }

    if (Date.now() - enteredAtRef.current < 5000) {
      setShowEarlyRematchConfirm(true);
      return;
    }

    await executeRematch();
  };

  const handleExit = async () => {
    if (isExiting) return;
    setIsExiting(true);
    setNotice('');
    try {
      await actions.leaveRoom();
      setShowExitConfirm(false);
      onNavigate?.('home');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể rời phòng lúc này.';
      setNotice(msg);
      setShowExitConfirm(false);
    } finally {
      setIsExiting(false);
    }
  };

  const handleHostCloseRoom = async () => {
    if (isExiting) return;
    setIsExiting(true);
    setNotice('');
    try {
      await actions.hostCloseRoom();
      setShowHostCloseConfirm(false);
      onNavigate?.('home');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đóng phòng lúc này.';
      setNotice(msg);
      setShowHostCloseConfirm(false);
    } finally {
      setIsExiting(false);
    }
  };

  return (
    <main className="summary-screen">
      <header className="summary-header">
        <div className="summary-header-title">
          <i aria-hidden="true" />
          <strong>KẾT QUẢ VÁN ĐẤU <span>• PHÒNG #{roomCode}</span></strong>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {onOpenRules && (
            <button
              type="button"
              onClick={() => onOpenRules('roles')}
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.16)',
                color: '#e2e8f0',
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              <GameIcon name="scroll" size={14} /> Luật &amp; Vai trò
            </button>
          )}
        </div>
      </header>

      <div className="summary-content">
        {/* Victory Banner */}
        <section className={`summary-winner ${winnerBanner.className}`}>
          <div className="summary-trophy-wrap" aria-hidden="true">
            <span className="summary-trophy"><GameIcon name={winnerBanner.icon} size={28} /></span>
          </div>
          <div className="summary-winner-copy">
            <h1>{winnerBanner.title}</h1>
            <p>
              {postGame?.winOutcome?.reason ||
                'Toàn bộ vai trò trong ván đấu đã được mở.'}
            </p>
          </div>
        </section>

        {notice && <p className="screen-notice" role="status" style={{ margin: '12px auto' }}>{notice}</p>}

        {/* Tabs */}
        <div className="summary-tabs" role="tablist" aria-label="Nội dung tổng kết">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'roles'}
            className={tab === 'roles' ? 'active' : ''}
            onClick={() => setTab('roles')}
          >
            <span>VAI TRÒ TOÀN BÀN ({rolesList.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'timeline'}
            className={tab === 'timeline' ? 'active' : ''}
            onClick={() => setTab('timeline')}
          >
            <span>DIỄN BIẾN VÁN ĐẤU</span>
          </button>
        </div>

        {tab === 'roles' ? (
          <section className="summary-roles-grid" aria-label="Vai trò người chơi">
            {rolesList.map((player) => {
              const roleImage = player.finalRoleId ? getRoleImage(player.finalRoleId) : undefined;
              const imgErrorKey = `${player.id}:${player.finalRoleId}`;
              return (
                <article
                  key={player.id}
                  className={`summary-role-row side-${player.side} ${player.isAlive ? 'is-alive' : 'is-dead'}`}
                >
                  <div className="summary-role-art" aria-hidden="true">
                    {roleImage && !failedImages[imgErrorKey] ? (
                      <img
                        src={roleImage}
                        alt=""
                        className="summary-role-img"
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        onError={() =>
                          setFailedImages((prev) =>
                            prev[imgErrorKey] ? prev : { ...prev, [imgErrorKey]: true }
                          )
                        }
                      />
                    ) : (
                      <span>{player.symbol}</span>
                    )}
                  </div>
                  <div className="summary-role-meta">
                    <div className="summary-role-top">
                      <span className="summary-seat">#{String(player.seatIndex).padStart(2, '0')}</span>
                      <strong className="summary-player-name">{player.name}</strong>
                    </div>
                    <div className="summary-role-bottom">
                      <span className="summary-role-name">{player.finalRoleName}</span>
                      {player.initialRoleId && player.initialRoleId !== player.finalRoleId && (
                        <small className="summary-role-origin">(ban đầu: {player.initialRoleName})</small>
                      )}
                    </div>
                  </div>
                  <span className={`status-pill ${player.isAlive ? 'status-alive' : 'status-dead'}`}>
                    {player.status}
                  </span>
                </article>
              );
            })}
          </section>
        ) : (
          <MatchTimeline
            postGame={postGame}
            publicView={publicView}
            gameKey={gameKey}
          />
        )}

        <p className="summary-credit">
          <GameIcon name="github" size={12} />
          <span>
            Ma Sói Host · Mã nguồn mở bởi{' '}
            <a href={PROJECT_CREDIT.repoUrl} target="_blank" rel="noopener noreferrer">
              {PROJECT_CREDIT.repoSlug}
            </a>
          </span>
        </p>
      </div>

      <footer className="summary-footer">
        {state.isHost ? (
          <button
            type="button"
            className="summary-rematch"
            disabled={isRematching}
            onClick={() => void handleRematch()}
          >
            <span className="rematch-icon" aria-hidden="true"><GameIcon name="dice" size={16} /></span>
            <span>{isRematching ? 'ĐANG QUAY LẠI PHÒNG CHỜ...' : 'Chơi ván mới'}</span>
          </button>
        ) : (
          <span className="summary-waiting-rematch">Đang đợi quản trò đưa cả bàn về phòng chờ...</span>
        )}
        <button
          type="button"
          className="summary-exit-btn"
          onClick={() => {
            if (isMultiDeviceHost) {
              setShowHostCloseConfirm(true);
            } else {
              setShowExitConfirm(true);
            }
          }}
        >
          Thoát phòng
        </button>
      </footer>

      {showEarlyRematchConfirm && (
        <div
          role="presentation"
          onClick={() => {
            if (!isRematching) setShowEarlyRematchConfirm(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 900,
            background: 'rgba(6, 8, 12, 0.82)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="early-rematch-title"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '360px',
              background: '#131720',
              border: '1px solid rgba(212, 175, 55, 0.35)',
              borderRadius: '14px',
              padding: '20px',
              color: '#e2e8f0',
              boxShadow: '0 18px 48px rgba(0, 0, 0, 0.75)',
            }}
          >
            <h2 id="early-rematch-title" style={{ margin: '0 0 10px', fontSize: '16px', color: '#f8fafc' }}>
              Quay lại Phòng chờ ngay?
            </h2>
            <p style={{ margin: '0 0 18px', fontSize: '13.5px', lineHeight: 1.5, color: '#cbd5e1' }}>
              Bạn vừa xem bảng tổng kết chưa đầy 5 giây. Quay lại Phòng chờ ngay?
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                disabled={isRematching}
                onClick={() => setShowEarlyRematchConfirm(false)}
                style={{
                  minHeight: '40px',
                  padding: '0 14px',
                  borderRadius: '8px',
                  border: '1px solid rgba(255, 255, 255, 0.18)',
                  background: 'transparent',
                  color: '#cbd5e1',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Ở lại xem tiếp
              </button>
              <button
                type="button"
                disabled={isRematching}
                onClick={() => void executeRematch()}
                style={{
                  minHeight: '40px',
                  padding: '0 16px',
                  borderRadius: '8px',
                  border: '1px solid rgba(212, 175, 55, 0.55)',
                  background: 'linear-gradient(135deg, #b8732a, #d69343)',
                  color: '#0d0f13',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {isRematching ? 'Đang chuyển...' : 'Về Phòng chờ'}
              </button>
            </div>
          </section>
        </div>
      )}
      {showExitConfirm && (
        <div
          role="presentation"
          onClick={() => setShowExitConfirm(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 900,
            background: 'rgba(6, 8, 12, 0.82)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="summary-exit-title"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '360px',
              background: '#131720',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              borderRadius: '14px',
              padding: '20px',
              color: '#e2e8f0',
              boxShadow: '0 18px 48px rgba(0, 0, 0, 0.75)',
            }}
          >
            <h2 id="summary-exit-title" style={{ margin: '0 0 10px', fontSize: '16px', color: '#f8fafc' }}>
              Thoát phòng hiện tại?
            </h2>
            <p style={{ margin: '0 0 18px', fontSize: '13.5px', lineHeight: 1.5, color: '#cbd5e1' }}>
              Bạn sẽ rời khỏi phòng và quay về màn hình chính.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                style={{
                  minHeight: '40px',
                  padding: '0 14px',
                  borderRadius: '8px',
                  border: '1px solid rgba(255, 255, 255, 0.18)',
                  background: 'transparent',
                  color: '#cbd5e1',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Ở lại
              </button>
              <button
                type="button"
                disabled={isExiting}
                onClick={() => void handleExit()}
                style={{
                  minHeight: '40px',
                  padding: '0 16px',
                  borderRadius: '8px',
                  border: '1px solid rgba(239, 68, 68, 0.5)',
                  background: 'rgba(220, 38, 38, 0.22)',
                  color: '#fca5a5',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {isExiting ? 'Đang thoát...' : 'Thoát phòng'}
              </button>
            </div>
          </section>
        </div>
      )}

      <LeaveOrCloseRoomModal
        isOpen={showHostCloseConfirm}
        variant="host-close"
        isInActiveMatch={false}
        isBusy={isExiting}
        onClose={() => {
          if (!isExiting) setShowHostCloseConfirm(false);
        }}
        onConfirm={handleHostCloseRoom}
      />
    </main>
  );
}
