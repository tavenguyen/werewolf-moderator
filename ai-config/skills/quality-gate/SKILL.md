---
name: quality-gate
description: Run pre-PR verification gates for Ma Sói Host across TypeScript, unit/secrecy/fuzz tests, and UI static slop checks. Use before committing, pushing, or requesting review.
---

Run all relevant checks after your final edit and report exact commands and observed results. Never claim a check passed without running it.

- **Typecheck & Build**: Run `bun run build` (`tsc -b && vite build`) to verify zero TypeScript or Vite bundling errors.
- **Engine & Server Tests**: Run `bun test` (or targeted suites under `src/engine/__tests__/`, `src/server/__tests__/`, `src/adapters/__tests__/`) — especially `projectionSecrecy.test.ts`, `secretVoting.test.ts`, `commandQueueAndIdempotency.test.ts`, and `serverFuzz.test.ts` when touching engine or server code.
- **Release & SemVer Integrity**: Khi có thay đổi tính năng, sửa lỗi người dùng thấy được, hoặc chỉnh `package.json` / `src/changelog/`, chạy `bun run release:check` (hoặc `bun scripts/release-check.ts`) và `bun test src/changelog/__tests__/semverPolicy.test.ts` để bảo đảm chuỗi SemVer liền mạch và đồng bộ `package.json`.
- **UI Static Slop Check**: When touching `src/screens/` or `src/components/`, run `node ai-config/skills/unslop-anything/scripts/detect.js src --platform web --json` and triage any new findings against `.unslop-anything/chart.md`.
- **Secrecy & Error Hygiene**: Confirm no `console.log` of player tokens or hidden roles and no unhandled promise rejections in server handlers.
- **Git Hygiene**: Verify `git status` and `git diff` contain only intentional changes for the current feature branch.
