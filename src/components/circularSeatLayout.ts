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

export interface CircularSeatLayoutMetrics {
  containerSizePx: number;
  useTwoRings: boolean;
  outerRadiusPct: number;
  innerRadiusPct: number;
  centerSizePx: number;
  nodeWidthPx: number;
  nodeHeightPx: number;
  fontSizePx: number;
  nameMaxWidthPx: number;
  verticalPadPx: number;
}

export type ComputeCircularSeatLayoutParams = {
  players: CircularSeatPlayer[];
  targets?: PlayerId[];
  selectedIds?: PlayerId[];
  myPlayerId?: PlayerId | null;
  dousedPlayerIds?: PlayerId[];
  isSingleDevice?: boolean;
  selectable?: boolean;
  isRotated?: boolean;
  containerSizePx?: number;
};

const DEFAULT_CONTAINER_SIZE_PX = 356;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function computeCircularSeatLayout({
  players,
  targets = [],
  selectedIds = [],
  myPlayerId = null,
  dousedPlayerIds = [],
  isSingleDevice = false,
  selectable = true,
  isRotated = false,
  containerSizePx = DEFAULT_CONTAINER_SIZE_PX,
}: ComputeCircularSeatLayoutParams): {
  items: CircularSeatLayoutItem[];
  isDense: boolean;
  metrics: CircularSeatLayoutMetrics;
} {
  const sortedPlayers = [...players].sort((a, b) => a.seatIndex - b.seatIndex);
  const validTargetSet = new Set(targets);
  const dousedSet = new Set(dousedPlayerIds);
  const n = sortedPlayers.length;
  const useTwoRings = n >= 11;
  const isDense = n >= 12;

  const size = Math.max(200, containerSizePx);
  const sizeScale = size / DEFAULT_CONTAINER_SIZE_PX;

  // Node height scales smoothly with player count and container diameter
  const rawNodeHeight = useTwoRings
    ? (34 - (clamp(n, 11, 20) - 14) * 0.35) * sizeScale
    : (39 + (10 - clamp(n, 4, 10)) * 0.6) * sizeScale;
  const nodeHeightPx = clamp(rawNodeHeight, 30, useTwoRings ? 42 : 44);

  // Outer radius keeps node edges at least 4px inside the container boundary
  const maxOuterPct = Math.max(20, ((size / 2 - nodeHeightPx / 2 - 4) / size) * 100);
  const desiredOuterPct = useTwoRings ? 44 : 37 + Math.max(0, n - 6) * 0.75;
  const outerRadiusPct = Math.min(desiredOuterPct, maxOuterPct);
  const outerRadiusPx = (outerRadiusPct / 100) * size;

  // Inner radius stays clear of both the outer ring and the center circle
  const minCenterSizePx = 58;
  const minInnerRadiusPct = ((minCenterSizePx / 2 + nodeHeightPx / 2 + 6) / size) * 100;
  const innerRadiusPct = useTwoRings
    ? clamp(31, minInnerRadiusPct, outerRadiusPct)
    : outerRadiusPct;
  const innerRadiusPx = (innerRadiusPct / 100) * size;

  // Center circle scales smoothly while maintaining >= 6px clearance from inner ring
  const rawCenterSize =
    (useTwoRings ? 70 - Math.max(0, n - 12) * 1.2 : 80 - Math.max(0, n - 6) * 1.2) * sizeScale;
  const maxSafeCenterPx = Math.max(0, (innerRadiusPx - nodeHeightPx / 2 - 6) * 2);
  const centerSizePx = clamp(Math.min(rawCenterSize, maxSafeCenterPx), minCenterSizePx, 86);

  // Node width derived from outer-ring chord spacing and container scale
  const outerCount = useTwoRings ? Math.ceil(n / 2) : Math.max(1, n);
  const outerChordPx = 2 * outerRadiusPx * Math.sin(Math.PI / Math.max(2, outerCount));
  const rawNodeWidth = Math.min(outerChordPx * 0.86, (useTwoRings ? 70 : 78) * sizeScale);
  const nodeWidthPx = clamp(rawNodeWidth, 48, 84);

  const nameMaxWidthPx = Math.max(40, nodeWidthPx - 10);
  const fontSizePx = clamp(9.5 + ((nodeWidthPx - 48) / (84 - 48)) * 2, 9.5, 11.5);
  const verticalPadPx = Math.round(
    clamp((15 + (clamp(n, 6, 16) - 6) * 0.7) * clamp(sizeScale, 0.92, 1.12), 14, 26),
  );

  const metrics: CircularSeatLayoutMetrics = {
    containerSizePx: size,
    useTwoRings,
    outerRadiusPct,
    innerRadiusPct,
    centerSizePx,
    nodeWidthPx,
    nodeHeightPx,
    fontSizePx,
    nameMaxWidthPx,
    verticalPadPx,
  };

  const items: CircularSeatLayoutItem[] = sortedPlayers.map((player, index) => {
    const isDead = player.isAlive === false;
    const isAvailable = selectable ? validTargetSet.has(player.id) : !isDead;
    const isSelf = Boolean(!isSingleDevice && myPlayerId && player.id === myPlayerId);
    const isDoused = dousedSet.has(player.id);
    const orderIdx = selectable ? selectedIds.indexOf(player.id) : -1;
    const isSelected = orderIdx !== -1;

    const baseAngle = (index / Math.max(1, n)) * 2 * Math.PI - Math.PI / 2;
    const angle = isRotated ? baseAngle + Math.PI : baseAngle;
    const radiusPct = useTwoRings
      ? index % 2 === 0
        ? outerRadiusPct
        : innerRadiusPct
      : outerRadiusPct;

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

  return { items, isDense, metrics };
}
