---
name: release-versioning
description: Quy trình chuẩn hóa phiên bản SemVer 2.0.0 (vMAJOR.MINOR.PATCH), cập nhật nhật ký phát hành (src/changelog/releases.ts), đồng bộ package.json và kiểm định release:check / release:bump cho Ma Sói Host. Dùng khi chuẩn bị phát hành bản vá, cập nhật lớn, đổi phiên bản hoặc gắn Git tag.
---

Chuẩn hóa phát hành cho Ma Sói Host dựa trên Effect-TS policy engine (`src/changelog/semverPolicyEffect.ts`), CLI tự động hóa (`scripts/release-check.ts`, `scripts/release-bump.ts`) và nhật ký cập nhật (`src/changelog/releases.ts`).

## 1. Quy tắc SemVer 2.0.0 (`vMAJOR.MINOR.PATCH`)

- **`PATCH` (`+0.0.1`, VD `v3.1.1 -> v3.1.2`)**: Sửa lỗi (`fix`), vá bảo mật nhỏ (`security`), tinh chỉnh UX/audio/cân bằng nhỏ (`ux`, `audio`, `balance`). **Không** được chứa item `tag: 'update'` hoặc `breaking: true`.
- **`MINOR` (`+0.1.0`, reset `PATCH = 0`, VD `v3.1.2 -> v3.2.0`)**: Tính năng mới hoặc bản cập nhật lớn tương thích ngược (`feat:`, item `tag: 'update'`).
- **`MAJOR` (`+1.0.0`, reset `MINOR = 0, PATCH = 0`, VD `v3.2.0 -> v4.0.0`)**: Thay đổi phá vỡ tương thích (`feat!:`, `BREAKING CHANGE:`, `breaking: true`).
- Luôn giữ đủ 3 chữ số không có số 0 đứng đầu (`v3.2.0`, không viết `v03.2` hay `v3.2`), tăng liền mạch từng bước (không nhảy cóc).

## 2. Một nguồn sự thật (Single Source of Truth)

- `package.json` (`"version": "X.Y.Z"`) === `APP_VERSION` (`'vX.Y.Z'`) === `RAW_RELEASE_NOTES[0].version`.
- Ngày phát hành ISO `YYYY-MM-DD` không lùi so với phiên bản trước; `item.id` duy nhất toàn cục trên toàn bộ catalog.

## 3. Quy trình 5 bước phát hành chuẩn

1. Tách nhánh feature/fix từ `origin/main` (theo `github-workflow`).
2. Hoàn tất code và unit tests.
3. Chạy xem trước rồi chạy bản thật để tự động đồng bộ `package.json` và `src/changelog/releases.ts`:
   - Xem trước: `bun run release:bump -- <patch|minor|major> --title "..." --dry-run` (hoặc `bun scripts/release-bump.ts ...`).
   - Áp dụng: bỏ `--dry-run` để ghi vào `package.json` và `src/changelog/releases.ts`.
4. Điền đầy đủ các mục thay đổi thực tế (ngắn gọn, đúng `tag`) trong `src/changelog/releases.ts`.
5. Chạy `bun run release:check` (hoặc `bun scripts/release-check.ts`) + `bun test src/changelog/__tests__/semverPolicy.test.ts` + `quality-gate` trước khi commit/PR. Sau khi PR merge vào `main`, tạo annotated Git tag:
   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin vX.Y.Z
   ```
