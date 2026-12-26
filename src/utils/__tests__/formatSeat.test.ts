import { describe, expect, it } from 'bun:test';
import { formatSeatBadge, getDisplaySeatNumber, hasZeroBasedSeats } from '../formatSeat';

describe('formatSeat', () => {
  it('displays 0-based multi-device seats starting from #01', () => {
    const players = [{ seatIndex: 0 }, { seatIndex: 1 }, { seatIndex: 11 }];
    expect(hasZeroBasedSeats(players)).toBe(true);
    expect(getDisplaySeatNumber(0, players)).toBe(1);
    expect(formatSeatBadge(0, players)).toBe('#01');
    expect(formatSeatBadge(1, players)).toBe('#02');
    expect(formatSeatBadge(11, players)).toBe('#12');
  });

  it('keeps 1-based single-device seats starting from #01', () => {
    const players = [{ seatIndex: 1 }, { seatIndex: 2 }, { seatIndex: 9 }];
    expect(hasZeroBasedSeats(players)).toBe(false);
    expect(getDisplaySeatNumber(1, players)).toBe(1);
    expect(formatSeatBadge(1, players)).toBe('#01');
    expect(formatSeatBadge(9, players)).toBe('#09');
  });
});
