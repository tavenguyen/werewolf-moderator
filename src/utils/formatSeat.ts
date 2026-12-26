export function hasZeroBasedSeats(
  players?: readonly { seatIndex: number }[] | null
): boolean {
  if (!players || players.length === 0) return false;
  return players.some((p) => p.seatIndex === 0);
}

export function getDisplaySeatNumber(
  seatIndex: number,
  players?: readonly { seatIndex: number }[] | null
): number {
  return hasZeroBasedSeats(players) ? seatIndex + 1 : seatIndex;
}

export function formatSeatBadge(
  seatIndex: number,
  players?: readonly { seatIndex: number }[] | null
): string {
  return `#${String(getDisplaySeatNumber(seatIndex, players)).padStart(2, '0')}`;
}
