import type { PlayerId } from '../engine/types';

export type CircularSeatPlayer = {
  id: PlayerId;
  name: string;
  seatIndex: number;
  isAlive?: boolean;
  isMayor?: boolean;
  voteWeight?: number;
  isFury?: boolean;
  penaltyVotes?: number;
};

export type CircularSeatLayoutItem = {
  player: CircularSeatPlayer;
  index: number;
  leftPct: number;
  topPct: number;
  isDead: boolean;
  isAvailable: boolean;
  isSelf: boolean;
  isDoused: boolean;
  orderIdx: number;
  isSelected: boolean;
};

export type ComputeCircularSeatLayoutParams = {
  players: CircularSeatPlayer[];
  targets?: PlayerId[];
  selectedIds?: PlayerId[];
  myPlayerId?: PlayerId | null;
  dousedPlayerIds?: PlayerId[];
  isSingleDevice?: boolean;
  selectable?: boolean;
  isRotated?: boolean;
};

export function computeCircularSeatLayout({
  players,
  targets = [],
  selectedIds = [],
  myPlayerId = null,
  dousedPlayerIds = [],
  isSingleDevice = false,
  selectable = true,
  isRotated = false,
}: ComputeCircularSeatLayoutParams): {
  items: CircularSeatLayoutItem[];
  isDense: boolean;
} {
  const sortedPlayers = [...players].sort((a, b) => a.seatIndex - b.seatIndex);
  const validTargetSet = new Set(targets);
  const dousedSet = new Set(dousedPlayerIds);
  const isDense = sortedPlayers.length >= 12;

  const items: CircularSeatLayoutItem[] = sortedPlayers.map((player, index) => {
    const isDead = player.isAlive === false;
    const isAvailable = selectable ? validTargetSet.has(player.id) : !isDead;
    const isSelf = Boolean(!isSingleDevice && myPlayerId && player.id === myPlayerId);
    const isDoused = dousedSet.has(player.id);
    const orderIdx = selectable ? selectedIds.indexOf(player.id) : -1;
    const isSelected = orderIdx !== -1;

    const baseAngle = (index / Math.max(1, sortedPlayers.length)) * 2 * Math.PI - Math.PI / 2;
    const angle = isRotated ? baseAngle + Math.PI : baseAngle;
    const radiusPct = isDense
      ? index % 2 === 0
        ? 44
        : 31
      : sortedPlayers.length > 10
      ? 40
      : 37;

    const leftPct = 50 + Math.cos(angle) * radiusPct;
    const topPct = 50 + Math.sin(angle) * radiusPct;

    return {
      player,
      index,
      leftPct,
      topPct,
      isDead,
      isAvailable,
      isSelf,
      isDoused,
      orderIdx,
      isSelected,
    };
  });

  return { items, isDense };
}
