---
name: empirical-perf-gates
description: Áp dụng các chốt chặn hiệu năng, bảo mật và toàn vẹn tài nguyên từ kết quả audit thực nghiệm cho Ma Sói Host (typecheck, async scrypt, payload guard, dọn timer/map, magic bytes media, hot-path clone & bundle split).
---

Skill này ghi lại các lỗi đã đo được thực tế và quy tắc bắt buộc khi sửa engine, server, media hoặc CI của Ma Sói Host.

## 1. Typecheck thật với `tsc -b --noEmit`

Không bao giờ tin `tsc --noEmit` trần trên solution `tsconfig.json` có `"files": []` — lệnh đó thoát `0` dù code lỗi.

```bash
# SAI — bỏ qua toàn bộ project references
bunx tsc --noEmit

# ĐÚNG — kiểm tra toàn bộ project references
bun run typecheck # tsc -b --noEmit
```

- Bắt buộc chạy `bun run typecheck` trong cả `Dockerfile` (trước `vite build`) lẫn `.github/workflows/ci.yml` để TypeScript lỗi không thể lọt lên production.

## 2. Không dùng `crypto.scryptSync` trên request/socket path

Hàm đồng bộ `crypto.scryptSync` chặn toàn bộ event loop đơn luồng của Bun/Node (đo được **459.9 ms** đứng hình khi 15 client join phòng đồng thời).

```ts
// SAI — block event loop
const hash = crypto.scryptSync(secret, salt, 32);

// ĐÚNG — kiểm tra độ dài trước, sau đó hash bất đồng bộ
if (typeof secret !== 'string' || secret.length > 128) {
  throw new Error('Token/mật khẩu vượt quá giới hạn 128 ký tự.');
}
const hash = await scryptAsync(secret, salt, 32);
```

- Luôn validate độ dài token/password (`<= 128`) **trước** khi đưa vào `scrypt` để chặn DoS CPU/RAM.

## 3. Whitelist và giới hạn mọi payload socket / HTTP

Không tin cấu trúc dữ liệu từ client kể cả khi TypeScript đã khai báo type.

- Kiểm tra `isPlainObject(payload)` trước khi đọc field.
- Xử lý an toàn `null`, `undefined`, mảng, số, `NaN`, `{ __proto__: { polluted: true } }` và thiếu ack callback.
- Giới hạn kích thước và số phần tử theo đúng luật: ví dụ `settings: null`, `action: null`, blob chèn 200 KB, và `pied_piper` tối đa `<= 2` mục tiêu mỗi đêm.
- Từ chối bằng `{ ok: false, error: ... }` sạch sẽ; không ném lỗi chưa bắt và không log secret/token.

## 4. Ghép cặp Timer & dọn Map bị giới hạn bộ nhớ

Mọi timer hoặc Map tích lũy theo phòng/socket đều là nguồn rò rỉ bộ nhớ tiềm ẩn.

- Mọi `TimerManager.start*` phải có `clear*` tương ứng gọi trong `registerCleanupHook` của `SocketGateway`.
- Gọi `.unref?.()` trên handle nền (sweep, interval dọn dẹp) để không giữ process treo khi shutdown hoặc chạy test.
- Mọi Map lưu rate-limit / dedupe / request theo phòng hoặc socket phải được prune trong chu kỳ idle sweep và `clear()` trong `destroy()`.

## 5. Kiểm tra magic bytes, dung lượng và cache header cho media

Đuôi file `.webp` không đảm bảo ruột là WebP (audit thực tế từng phát hiện `mason.webp` **830 KB** và `dream_wolf.webp` **699 KB** thực chất là JPEG đổi đuôi).

```ts
// Header WebP thật: bytes 0-3 = "RIFF", bytes 8-11 = "WEBP"
const isWebp =
  buf.length >= 12 &&
  buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
  buf.subarray(8, 12).toString('ascii') === 'WEBP';
```

- Giữ cổng kiểm tra tự động trong `src/audio/__tests__/assetParity.test.ts` (parity `MEME_SOUNDBOARD_ITEMS` ↔ `AUDIO_MANIFEST` ↔ `public/`, `CUSTOM_EMOJI_MANIFEST` `<= 100 KB` không có file mồ côi, `public/images/roles/*.webp` magic bytes thật và `<= 150 KB`).
- Đảm bảo static server trả đúng MIME type (bao gồm `.gif`) và gắn `Cache-Control` phù hợp cho `/images/*`.

## 6. Tránh clone nặng trên hot path, duplicate snapshot và kéo engine dư vào bundle

- Không gọi `structuredClone(state)` toàn cục ở nhịp 1 Hz hoặc mỗi lần vote — chỉ clone/tạo projection tối thiểu mà client được phép thấy.
- Không nhân đôi `publicRoom` bên trong `hostSnapshot` làm phình payload broadcast.
- Không import eager engine single-device vào entry bundle online (giữ code-splitting sạch qua dynamic import).
- Tách bạch kiểm thử PR nhanh (`FUZZ_GAMES=300`, `bun run test:fast`) khỏi fuzz nặng ban đêm (`FUZZ_GAMES=5000`, `bun run test:fuzz` và `bun run audit:presets`).
