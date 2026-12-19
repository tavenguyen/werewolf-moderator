import { describe, expect, it } from 'bun:test';
import {
  buildAndroidChromeIntentUrl,
  detectAndroidInAppBrowser,
  extractRoomCodeFromInput,
  getAfkMinutes,
  isLocalStorageAvailable,
  sanitizeNickname,
} from '../mobileEnv';

describe('mobileEnv utilities', () => {
  it('detectAndroidInAppBrowser nhận diện đúng Messenger/FB/Instagram/Zalo trên Android', () => {
    expect(
      detectAndroidInAppBrowser(
        'Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 [FBAN/MessengerForiOS;FBAV/420.0]'
      )
    ).toBe(true);
    expect(
      detectAndroidInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Zalo/24.04.01'
      )
    ).toBe(true);
    expect(
      detectAndroidInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
      )
    ).toBe(false);
    expect(
      detectAndroidInAppBrowser(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) FBAN/FBIOS'
      )
    ).toBe(false);
  });

  it('buildAndroidChromeIntentUrl dựng intent:// đúng chuẩn và an toàn với URL lỗi', () => {
    expect(buildAndroidChromeIntentUrl('https://masoi.example.com/?room=1234&reclaim=abc')).toBe(
      'intent://masoi.example.com/?room=1234&reclaim=abc#Intent;scheme=https;package=com.android.chrome;end'
    );
    expect(buildAndroidChromeIntentUrl('http://192.168.1.10:5173/')).toBe(
      'intent://192.168.1.10:5173/#Intent;scheme=http;package=com.android.chrome;end'
    );
    expect(buildAndroidChromeIntentUrl('not-a-valid-url')).toBe('');
  });

  it('extractRoomCodeFromInput trích xuất đúng từ URL, #1234, khoảng trắng và text rác (J4)', () => {
    expect(extractRoomCodeFromInput('https://example.com/?room=4829')).toBe('4829');
    expect(extractRoomCodeFromInput('https://example.com/?foo=1&room=4829&reclaim=xyz')).toBe('4829');
    expect(extractRoomCodeFromInput('#4829')).toBe('4829');
    expect(extractRoomCodeFromInput('  4829  ')).toBe('4829');
    expect(extractRoomCodeFromInput('Phòng #48-29 nè')).toBe('4829');
    expect(extractRoomCodeFromInput('123456')).toBe('1234');
  });

  it('sanitizeNickname chuẩn hóa NFC, loại zero-width/control chars và giới hạn 24 ký tự (J8, J12)', () => {
    const nfd = 'Hoa\u0300ng\u200B\uFEFF  ';
    expect(sanitizeNickname(nfd)).toBe('Hoàng');
    expect(sanitizeNickname('\u200B\u200D   \u0007')).toBe('');
    expect(sanitizeNickname('123456789012345678901234567890')).toBe('123456789012345678901234');
  });

  it('getAfkMinutes chỉ trả về số phút khi offline >= 10 phút', () => {
    const now = 1_700_000_000_000;
    expect(getAfkMinutes(null, now)).toBeNull();
    expect(getAfkMinutes(now - 9 * 60 * 1000, now)).toBeNull();
    expect(getAfkMinutes(now - 10 * 60 * 1000, now)).toBe(10);
    expect(getAfkMinutes(now - 14 * 60 * 1000 - 30_000, now)).toBe(14);
  });

  it('isLocalStorageAvailable xử lý an toàn khi localStorage bị chặn hoặc vắng mặt (J11)', () => {
    const original = globalThis.localStorage;
    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() {
          throw new Error('SecurityError');
        },
      });
      expect(isLocalStorageAvailable()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: original,
      });
    }
  });
});
