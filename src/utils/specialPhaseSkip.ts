import type { GamePhase, PlayerId } from '../engine/types';
import type { PublicRoomView } from '../server/types';

export interface SpecialPhaseSkipTarget {
  expectedPhase: GamePhase;
  expectedActorId: PlayerId | null;
  label: string;
  confirmLabel: string;
}

/**
 * Xác định thông tin pha sáng đặc biệt hiện tại để Host có thể bỏ qua khi người giữ lượt AFK.
 */
export function getSpecialPhaseSkipTarget(
  publicView: PublicRoomView | null | undefined
): SpecialPhaseSkipTarget | null {
  if (!publicView) return null;
  const phase = publicView.phase;

  if (phase === 'HUNTER_SHOT') {
    return {
      expectedPhase: 'HUNTER_SHOT',
      expectedActorId: publicView.activeHunterPlayerId ?? null,
      label: 'Bỏ qua lượt (AFK)',
      confirmLabel: 'Xác nhận bỏ qua lượt Thợ săn?',
    };
  }

  if (phase === 'MAYOR_SUCCESSION') {
    return {
      expectedPhase: 'MAYOR_SUCCESSION',
      expectedActorId: publicView.activeMayorSuccessionPlayerId ?? null,
      label: 'Bỏ qua lượt (AFK)',
      confirmLabel: 'Xác nhận bỏ qua kế vị Trưởng làng?',
    };
  }

  if (phase === 'LUNAR_SEANCE') {
    const seance = publicView.lunarView?.seance;
    if (!seance || seance.stage === 'RESOLVED') return null;
    return {
      expectedPhase: 'LUNAR_SEANCE',
      expectedActorId:
        seance.stage === 'PICK_QUESTION' ? seance.mediumPlayerId : seance.targetDeadPlayerId,
      label: 'Bỏ qua lượt (AFK)',
      confirmLabel: 'Xác nhận bỏ qua lượt Cầu Hồn?',
    };
  }

  if (phase === 'LAST_ECHO_MARK') {
    const executorId = publicView.lunarView?.activeLastEchoExecutorId ?? null;
    if (!executorId) return null;
    return {
      expectedPhase: 'LAST_ECHO_MARK',
      expectedActorId: executorId,
      label: 'Bỏ qua lượt (AFK)',
      confirmLabel: 'Xác nhận bỏ qua Lời Trăng Trối?',
    };
  }

  if (phase === 'DAY_VOTE') {
    const ret = publicView.lunarView?.retribution;
    if (ret && (ret.stage === 'PICK_TARGET' || ret.stage === 'GUARANTEE')) {
      if (ret.stage === 'PICK_TARGET') {
        return {
          expectedPhase: 'DAY_VOTE',
          expectedActorId: ret.accuserId,
          label: 'Chốt thay (ngẫu nhiên)',
          confirmLabel: 'Xác nhận chọn ngẫu nhiên thay?',
        };
      }
      return {
        expectedPhase: 'DAY_VOTE',
        expectedActorId: ret.targetId ?? null,
        label: 'Chốt treo cổ (thiếu bảo lãnh)',
        confirmLabel: 'Xác nhận chốt treo cổ?',
      };
    }

    const nm = publicView.lunarView?.nightmare;
    if (nm?.activeVoterId) {
      return {
        expectedPhase: 'DAY_VOTE',
        expectedActorId: nm.activeVoterId,
        label: 'Bỏ qua lượt (AFK)',
        confirmLabel: 'Xác nhận bỏ qua lượt Ác Mộng?',
      };
    }
  }

  return null;
}
