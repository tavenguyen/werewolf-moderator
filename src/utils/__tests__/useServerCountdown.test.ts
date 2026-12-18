import { describe, expect, it } from 'bun:test';
import { computeServerCountdownSeconds } from '../useServerCountdown';

describe('computeServerCountdownSeconds', () => {
  it('bù trừ độ lệch đồng hồ khi client chậm hơn server 15 giây', () => {
    const serverNow = 1_000_000;
    const clientNow = serverNow - 15_000; // client chậm 15s
    const offsetMs = serverNow - clientNow; // +15_000
    const deadlineAt = serverNow + 7_000; // còn đúng 7s theo server

    expect(
      computeServerCountdownSeconds({
        deadlineAt,
        serverClockOffsetMs: offsetMs,
        nowMs: clientNow,
      })
    ).toBe(7);
  });

  it('bù trừ độ lệch đồng hồ khi client nhanh hơn server 15 giây (không bị kẹt 0s)', () => {
    const serverNow = 1_000_000;
    const clientNow = serverNow + 15_000; // client nhanh 15s
    const offsetMs = serverNow - clientNow; // -15_000
    const deadlineAt = serverNow + 30_000; // còn 30s theo server

    expect(
      computeServerCountdownSeconds({
        deadlineAt,
        serverClockOffsetMs: offsetMs,
        nowMs: clientNow,
      })
    ).toBe(30);
  });

  it('đóng băng đúng số giây khi isPaused = true và dùng fallback khi deadlineAt = null', () => {
    expect(
      computeServerCountdownSeconds({
        deadlineAt: 2_000_000,
        serverClockOffsetMs: 0,
        isPaused: true,
        pausedRemainingSeconds: 42,
        nowMs: 1_000_000,
      })
    ).toBe(42);

    expect(
      computeServerCountdownSeconds({
        deadlineAt: null,
        fallbackSeconds: 45,
      })
    ).toBe(45);
  });
});
