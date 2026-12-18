import { describe, expect, it } from 'bun:test';
import {
  computeMultiDevicePostActionFloorSec,
  getMinNightTurnFloorSec,
} from '../nightTurnPolicy';
import { DEFAULT_NIGHT_INTRO_MS, TimerManager } from '../../server/timerManager';
import type { RoomState } from '../../server/types';

describe('multiDeviceAudioFloor', () => {
  it('DEFAULT_NIGHT_INTRO_MS đủ dài cho mọi biến thể night_start (tối đa 8000ms)', () => {
    expect(DEFAULT_NIGHT_INTRO_MS).toBeGreaterThanOrEqual(9000);
  });

  it('nâng sàn tối thiểu theo độ dài câu gọi vai khi baseMinSec >= 7', () => {
    // night_wild_child 11000ms + 1500ms = 12.5s -> 13s
    expect(getMinNightTurnFloorSec('night_wild_child', 7)).toBe(13);
    expect(getMinNightTurnFloorSec('fox', 7)).toBe(11);
    expect(getMinNightTurnFloorSec('bodyguard', 7)).toBe(11);
    expect(getMinNightTurnFloorSec('seer', 7)).toBe(11);
    expect(getMinNightTurnFloorSec('witch', 7)).toBe(11);
    // wolf_pack 6300ms + 1500ms = 7.8s -> 8s
    expect(getMinNightTurnFloorSec('wolf_pack', 7)).toBe(8);
  });

  it('giữ nguyên baseMinSec khi chạy test với minNightDelaySec < 7', () => {
    expect(getMinNightTurnFloorSec('night_wild_child', 0)).toBe(0);
    expect(getMinNightTurnFloorSec('fox', 1)).toBe(1);
    expect(getMinNightTurnFloorSec('seer', 5)).toBe(5);
  });

  it('TimerManager đặt Fake Delay lượt giả >= sàn câu thoại trên máy Host', () => {
    let now = 100_000;
    const manager = new TimerManager({ nowFn: () => now });
    const fakeRoom = {
      roomCode: '1234',
      gameGeneration: 1,
      currentNightTurnIndex: 0,
      timers: {
        phase: 'NIGHT',
        isPaused: false,
      },
    } as unknown as RoomState;

    const { deadlineAt } = manager.startNightTurnTimer(
      fakeRoom,
      () => {},
      undefined,
      'night_wild_child'
    );
    clearTimeout(fakeRoom.timers.timerId as NodeJS.Timeout);

    expect(deadlineAt - now).toBeGreaterThanOrEqual(13_000);
  });

  it('computeMultiDevicePostActionFloorSec cộng jitter 0..3s khi baseMinSec >= 7 và giữ nguyên khi < 7', () => {
    expect(computeMultiDevicePostActionFloorSec('seer', 7, () => 0)).toBe(11);
    expect(computeMultiDevicePostActionFloorSec('seer', 7, () => 0.99)).toBe(14);
    expect(computeMultiDevicePostActionFloorSec('night_wild_child', 7, () => 0.5)).toBe(15);
    expect(computeMultiDevicePostActionFloorSec('seer', 2, () => 0.99)).toBe(2);
  });
});
