export const MAX_NICKNAME_LENGTH = 24;

const ANDROID_UA_REGEX = /android/i;
const IN_APP_BROWSER_UA_REGEX = /FBAN|FBAV|Messenger|Instagram|Zalo/i;

/**
 * Nhận diện trình duyệt nhúng (In-App Browser / WebView) trên Android
 * như Facebook, Messenger, Instagram hoặc Zalo.
 */
export function detectAndroidInAppBrowser(ua?: string): boolean {
  const userAgent =
    ua ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (!userAgent) return false;
  return ANDROID_UA_REGEX.test(userAgent) && IN_APP_BROWSER_UA_REGEX.test(userAgent);
}

/**
 * Dựng URL Android Intent để mở trang hiện tại bằng Google Chrome.
 */
export function buildAndroidChromeIntentUrl(url: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const scheme = parsed.protocol === 'http:' ? 'http' : 'https';
    return `intent://${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}#Intent;scheme=${scheme};package=com.android.chrome;end`;
  } catch {
    return '';
  }
}

/**
 * Kiểm tra `localStorage` có khả dụng (không bị chặn bởi WebView / Private Mode).
 */
export function isLocalStorageAvailable(): boolean {
  const testKey = '__mw_storage_test__';
  try {
    if (typeof localStorage === 'undefined') {
      return false;
    }
    localStorage.setItem(testKey, '1');
    const value = localStorage.getItem(testKey);
    localStorage.removeItem(testKey);
    return value === '1';
  } catch {
    return false;
  }
}

/**
 * Trích xuất mã phòng 4 chữ số từ chuỗi người dùng nhập hoặc dán
 * (hỗ trợ full URL `?room=1234`, `#1234`, `" 1234 "`, hoặc text lẫn ký tự).
 */
export function extractRoomCodeFromInput(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const roomQueryMatch = trimmed.match(/[?&]room=(\d{4})(?:\D|$)/);
  if (roomQueryMatch?.[1]) {
    return roomQueryMatch[1];
  }

  const hashMatch = trimmed.match(/#(\d{4})(?:\D|$)/);
  if (hashMatch?.[1]) {
    return hashMatch[1];
  }

  return trimmed.replace(/\D/g, '').slice(0, 4);
}

/**
 * Sinh mã PIN ngẫu nhiên 4 chữ số cho phòng online, tránh 4 chữ số trùng nhau
 * (ví dụ: 0000, 1111, ..., 9999). Ưu tiên `crypto.getRandomValues` khi khả dụng.
 */
export function generateRandomRoomPin(): string {
  const randomDigit = (): number => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % 10;
    }
    return Math.floor(Math.random() * 10);
  };

  for (let attempt = 0; attempt < 16; attempt += 1) {
    const pin = `${randomDigit()}${randomDigit()}${randomDigit()}${randomDigit()}`;
    if (!/^(\d)\1{3}$/.test(pin)) {
      return pin;
    }
  }
  return '4829';
}

/**
 * Chỉ giữ lại tối đa 4 chữ số từ chuỗi người dùng nhập hoặc dán
 * (ví dụ: "Mật khẩu: 7392" -> "7392").
 */
export function extractDigitsPin(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\D/g, '').slice(0, 4);
}

/**
 * Trích xuất query param `invite` nếu người dùng dán URL hoặc chuỗi query.
 * Trả về chuỗi rỗng nếu không tìm thấy.
 */
export function extractInviteTokenFromInput(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  try {
    const url = new URL(trimmed);
    const invite = url.searchParams.get('invite')?.trim() ?? '';
    if (invite) return invite;
  } catch {
    // Không phải full URL, thử parse như query string
  }

  const queryStart = trimmed.indexOf('?');
  const candidate = queryStart >= 0 ? trimmed.slice(queryStart + 1) : trimmed;
  if (candidate.includes('invite=')) {
    const params = new URLSearchParams(candidate);
    const invite = params.get('invite')?.trim() ?? '';
    if (invite) return invite;
  }

  return '';
}

/**
 * Chuẩn hóa tên người chơi:
 * - Chuẩn hóa Unicode NFC (tránh lệch NFD/NFC khi kiểm tra trùng tên)
 * - Loại bỏ ký tự điều khiển & ký tự zero-width
 * - Trim khoảng trắng đầu/cuối và giới hạn tối đa 24 ký tự
 */
export function sanitizeNickname(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .slice(0, MAX_NICKNAME_LENGTH)
    .trim();
}

export const AFK_THRESHOLD_MS = 10 * 60 * 1000; // 10 phút

/**
 * Tính số phút AFK nếu người chơi đã mất kết nối từ 10 phút trở lên.
 */
export function getAfkMinutes(
  disconnectedAt?: number | null,
  now: number = Date.now()
): number | null {
  if (typeof disconnectedAt !== 'number' || !Number.isFinite(disconnectedAt)) {
    return null;
  }
  const elapsedMs = Math.max(0, now - disconnectedAt);
  if (elapsedMs < AFK_THRESHOLD_MS) {
    return null;
  }
  return Math.floor(elapsedMs / 60000);
}
