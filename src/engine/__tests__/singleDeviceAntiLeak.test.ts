import { describe, expect, it } from 'bun:test';
import {
  computeSingleDeviceAdvanceDelayMs,
  createSingleDeviceNightTurnSchedule,
  MIN_SILENCE_AFTER_VOICE_MS,
  SINGLE_DEVICE_HURRY_POST_VOICE_MS,
} from '../nightTurnPolicy';

describe('singleDeviceAntiLeak', () => {
  it('đồng nhất sàn thời gian và mốc nhắc night_hurry_up giữa lượt thật và lượt giả', () => {
    const schedule = createSingleDeviceNightTurnSchedule({
      audioDurationMs: 9000,
      isInvestigationTurn: false,
      introLeadMs: 0,
      randomFn: () => 0.1,
    });

    // 9000 + (9000 + floor(0.1 * 4001) = 9400) = 18400
    expect(schedule.totalFloorMs).toBe(18400);
    // Mốc hurry giống nhau cho cả thật & giả khi random < 0.18
    expect(schedule.realHurryAtMs).toBe(9000 + SINGLE_DEVICE_HURRY_POST_VOICE_MS);
    expect(schedule.fakeHurryAtMs).toBe(schedule.realHurryAtMs);
    expect(schedule.fakeTurnTotalMs).toBeGreaterThan(schedule.totalFloorMs);
  });

  it('không bao giờ cắt ngang giọng Quản trò khi người chơi bấm xác nhận sớm', () => {
    const schedule = createSingleDeviceNightTurnSchedule({
      audioDurationMs: 11000,
      isInvestigationTurn: false,
      randomFn: () => 0,
    });

    // Người chơi bấm xác nhận ở giây thứ 2, giọng Quản trò còn 9000ms chưa đọc xong
    const delayMs = computeSingleDeviceAdvanceDelayMs({
      schedule,
      isRealSubmittedTurn: true,
      elapsedSinceTurnStartMs: 2000,
      elapsedSinceActionMs: 0,
      activeVoiceRemainingMs: 9000,
    });

    expect(delayMs).toBeGreaterThanOrEqual(9000 + MIN_SILENCE_AFTER_VOICE_MS);
    expect(delayMs).toBe(18000);
  });

  it('vẫn đợi đọc hết nếu giọng thực tế dài hơn ước lượng (hoặc câu night_hurry_up đang đọc dở)', () => {
    const schedule = createSingleDeviceNightTurnSchedule({
      audioDurationMs: 5000,
      isInvestigationTurn: false,
      randomFn: () => 0,
    });

    const delayMs = computeSingleDeviceAdvanceDelayMs({
      schedule,
      isRealSubmittedTurn: true,
      elapsedSinceTurnStartMs: 25000,
      elapsedSinceActionMs: 7000,
      activeVoiceRemainingMs: 3200,
    });

    expect(delayMs).toBe(3200 + MIN_SILENCE_AFTER_VOICE_MS);
  });

  it('trừ đúng elapsedSinceTurnStartMs ở lượt giả để Pause/Resume không nhân đôi thời gian', () => {
    const schedule = createSingleDeviceNightTurnSchedule({
      audioDurationMs: 7000,
      isInvestigationTurn: true,
      randomFn: () => 0.5, // không fake hurry (>= 0.18)
    });

    const delayMs = computeSingleDeviceAdvanceDelayMs({
      schedule,
      isRealSubmittedTurn: false,
      elapsedSinceTurnStartMs: 12000,
      elapsedSinceActionMs: 0,
      activeVoiceRemainingMs: 0,
    });

    expect(delayMs).toBe(schedule.fakeTurnTotalMs - 12000);
  });
});
