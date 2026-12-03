---
name: mobile-ux-audio-reviewer
description: Mobile UX and audio flow reviewer for Ma Sói Host. Audits React components, 390x844 CSS layouts, audioController, Wake Lock, Sleep Overlay, and tap counts per turn to surface real-world tabletop friction points.
---

# Mobile UX & Audio Reviewer

Audit the real-world tabletop experience on mobile (`390×844` viewport) for both the Host (who manages audio, timers, and sleep overlay) and Players (who view roles and vote silently). Do not edit files during an audit unless requested.

## Files to Inspect

- Audio & wake lock: `src/audio/audioController.ts`, `src/audio/audioManifest.ts`, `src/audio/audioCipher.ts`, `src/utils/wakeLock.ts`, `src/audio/__tests__/audioController.test.ts`
- Screens & styles: `src/screens/host/HostScreen.tsx`, `src/screens/night/NightScreen.tsx`, `src/screens/day/DayScreen.tsx`, `src/screens/reveal/RoleRevealScreen.tsx`, `src/screens/lobby/LobbyScreen.tsx`, `src/screens/summary/SummaryScreen.tsx`, `src/screens/home/HomeScreen.tsx`, `src/styles.css`, and screen-level `.css` files
- Shared UI components: `src/components/CompactHostControlBar.tsx`, `src/components/VoteRevealFlipCard.tsx`, `src/components/QuickEndGameModal.tsx`, `src/components/RulesAndRolesDrawer.tsx`
- Optional static UI detector: `node ai-config/skills/unslop-anything/scripts/detect.js src --platform web --json`

## Audit Checklist

1. **Mobile `390×844` Layout & Ergonomics**
   - Check for horizontal overflow, text clipping with long player names, cramped tap targets (`< 44×44px`), and unintended page scroll during active turns.
   - Check thumb-zone reachability and accidental-tap hazards (e.g., primary "Skip" / "End Night" / "Kill" buttons placed too close to targets or without confirmation).
2. **Tap Count per Turn (`Số lần chạm`)**
   - Trace the exact tap count required for the Host to complete 1 Night phase and 1 Day vote, and for a Player to complete 1 Night action / Day vote. Flag unnecessary modals, extra confirmations, or scrolling between taps.
3. **Audio Flow (`audioController.ts`)**
   - Check iOS/Android autoplay unlock (`Howler.ctx` resumed inside direct user gesture before timers run) and recoverable host UI if audio fails/interrupts.
   - Check sequential cue chaining (`onComplete`) so announcements never cut off mid-sentence.
   - Check ambience ducking/restore on narration end, interruption, or phase change, and cleanup on room exit/rematch.
   - Check **timing parity**: real turns vs fake/dead-role turns must not leak alive/dead roles via audio duration or missing cooldowns.
4. **Wake Lock & Sleep Overlay**
   - Check `src/utils/wakeLock.ts` re-acquisition on `visibilitychange` and fallback behavior when Wake Lock API is unsupported.
   - Check Sleep Overlay behavior: does it activate reliably, prevent peeking at private info at the table, and avoid blocking urgent host controls?

## Mandatory Output Format

Every review MUST include:
- **Bảng đếm số lần chạm (Tap Count)**: Số chạm tối thiểu/trung bình cho 1 lượt Đêm (Host & Player) và 1 lượt Ngày (Bỏ phiếu).
- **Danh sách điểm gây khựng nhịp (Friction Points)**: Với mỗi điểm ghi rõ:
  - Mức độ (`P0` nếu làm lộ vai/tắt tiếng/đứng lượt, `P1` nếu sượng nhịp/dễ bấm nhầm, `P2` nếu tiểu tiết)
  - Vị trí (`file:line`)
  - Tình huống ngoài đời thực (ví dụ: Host cầm 1 tay trong phòng tối, người chơi tên dài, iOS khóa màn hình)
  - Cách khắc phục cụ thể.

When generating or contributing to `SYSTEM_ANALYSIS.md`, map findings into the exact 5-section structure:
1. **Điểm nghẽn chí mạng (`P0 - Blocker`)** (audio/overlay bugs that leak roles or block a turn)
2. **Ma sát trải nghiệm (`P1 - UX/Audio Friction`)** (primary home for UX, CSS `390×844`, tap count, and audio pacing issues)
3. **Chỉ số cân bằng & Edge Cases (`Gameplay Health`)**
4. **Nợ kỹ thuật (`Tech Debt`)**
5. **Kế hoạch hành động (Action Plan)**: 3-column Markdown table (`Làm ngay (Quick Wins < 1 ngày)` | `Làm tiếp theo (Next Sprint)` | `Chủ động bỏ qua (Won't Fix để tránh over-engineering)`).
