import { describe, expect, it } from 'bun:test';
import { computeDayDiscussionSeconds, DEFAULT_ROOM_SETTINGS } from '../gameEngine';

describe('computeDayDiscussionSeconds', () => {
  it('defaults autoScaleDayDiscussion to true', () => {
    expect(DEFAULT_ROOM_SETTINGS.autoScaleDayDiscussion).toBe(true);
  });

  it('adds +30s per living player above 6 and caps at 600s', () => {
    expect(computeDayDiscussionSeconds(180, 4, true)).toBe(180);
    expect(computeDayDiscussionSeconds(180, 6, true)).toBe(180);
    expect(computeDayDiscussionSeconds(180, 8, true)).toBe(240);
    expect(computeDayDiscussionSeconds(180, 10, true)).toBe(300);
    expect(computeDayDiscussionSeconds(180, 12, true)).toBe(360);
    expect(computeDayDiscussionSeconds(180, 16, true)).toBe(480);
    expect(computeDayDiscussionSeconds(360, 16, true)).toBe(600);
  });

  it('keeps fixed baseSeconds when autoScale is false', () => {
    expect(computeDayDiscussionSeconds(180, 16, false)).toBe(180);
    expect(computeDayDiscussionSeconds(240, 12, false)).toBe(240);
  });

  it('halves effective duration on flash_trial with minimum 60s', () => {
    expect(computeDayDiscussionSeconds(180, 6, true, true)).toBe(90);
    expect(computeDayDiscussionSeconds(180, 10, true, true)).toBe(150);
    expect(computeDayDiscussionSeconds(180, 16, true, true)).toBe(240);
    expect(computeDayDiscussionSeconds(100, 6, false, true)).toBe(60);
  });
});
