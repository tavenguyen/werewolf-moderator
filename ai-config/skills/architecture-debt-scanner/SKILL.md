---
name: architecture-debt-scanner
description: Architecture and technical debt scanner for Ma Sói Host. Audits layer boundaries across engine/, server/, adapters/, and screens/, detects code duplication and over-engineering, and prioritizes refactors by a High-Impact / Low-Effort matrix.
---

# Architecture Debt Scanner

Evaluate code cleanliness, module boundaries, duplication, and extensibility across `src/engine/`, `src/server/`, `src/adapters/`, and `src/screens/`. Focus on practical maintainability (especially ease of adding new roles, lunar events, or phases) without recommending speculative rewrites.

## Files to Inspect

- Pure game engine: `src/engine/` (`gameEngine.ts`, `roles.ts`, `presets.ts`, `lunarEvents.ts`, `turnPlan.ts`, `nightResolution.ts`, `deathCascade.ts`, `voting.ts`, `winConditions.ts`)
- Authoritative server: `src/server/` (`roomService.ts`, `socketGateway.ts`, `projections.ts`, `commandQueue.ts`, `timerManager.ts`)
- Client adapters: `src/adapters/` (`localEngineAdapter.ts`, `socketAdapter.ts`, `useGameSession.tsx`, `types.ts`)
- UI layer: `src/screens/` (notably `src/screens/home/roles.ts`, `src/screens/home/rolesData.ts`, `LobbyScreen.tsx`, `NightScreen.tsx`, `DayScreen.tsx`, `HostScreen.tsx`) and `src/components/`

## Audit Checklist

1. **Layer Boundary Purity**
   - Verify `src/engine/` remains pure TypeScript with zero imports from `socket.io`, `react`, `audio/`, or browser globals.
   - Check whether `src/adapters/` or `src/screens/` duplicate game rules, role metadata, or win/turn validation that belong in `src/engine/` or `src/server/`.
   - Check whether `localEngineAdapter.ts` and `socketAdapter.ts` diverge in behavior or duplicate orchestration logic.
2. **Code Duplication**
   - Scan for duplicated role definitions/metadata (e.g., `src/engine/roles.ts` vs `src/screens/home/roles.ts` / `rolesData.ts`), repeated projection/filtering logic, duplicated timer/format helpers, or copy-pasted UI state handlers across screens.
3. **Extensibility for New Roles & Rules**
   - Trace how many files must be touched to add 1 new role or 1 new lunar event. Flag switch/if-else chains scattered across `engine/`, `audioManifest.ts`, and `screens/` that could be data-driven.
4. **Over-Engineering & Dead Code**
   - Identify premature abstractions, unused exports/options, pass-through wrappers, or complex indirection that adds cognitive load without clear benefit. Explicitly mark things that should be left alone (`Won't Fix`).

## Mandatory Output Format

Every scan MUST include:
- **Danh sách module cần refactor theo ma trận Tác động / Công sức**:
  1. **Tác động cao / Công sức thấp (High Impact / Low Effort)** — ưu tiên làm ngay
  2. **Tác động cao / Công sức cao (High Impact / High Effort)** — đưa vào Next Sprint
  3. **Tác động thấp / Công sức thấp (Low Impact / Low Effort)** — làm khi tiện
  4. **Tác động thấp / Công sức cao (Low Impact / High Effort)** — xếp vào **Won't Fix** để tránh over-engineering
- Mỗi mục ghi rõ: Module/Vị trí (`file:line`), vấn đề (duplication / boundary leak / over-engineering), và hướng refactor tối giản nhất.

When generating or contributing to `SYSTEM_ANALYSIS.md`, map findings into the exact 5-section structure:
1. **Điểm nghẽn chí mạng (`P0 - Blocker`)**
2. **Ma sát trải nghiệm (`P1 - UX/Audio Friction`)**
3. **Chỉ số cân bằng & Edge Cases (`Gameplay Health`)**
4. **Nợ kỹ thuật (`Tech Debt`)** (primary home for boundary violations, duplication, and extensibility bottlenecks)
5. **Kế hoạch hành động (Action Plan)**: 3-column Markdown table (`Làm ngay (Quick Wins < 1 ngày)` | `Làm tiếp theo (Next Sprint)` | `Chủ động bỏ qua (Won't Fix để tránh over-engineering)`).
