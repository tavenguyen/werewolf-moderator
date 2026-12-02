---
name: state-machine-guards
description: Model explicit finite state machines, phase transitions, and invariant guards for Ma Sói Host. Use when adding or modifying game phases, turn steps, or room lifecycle transitions.
---

Read `IDEA.md` and inspect `src/engine/types.ts` and `src/engine/gameEngine.ts` before changing phase or turn flow.

- Define every phase (`LOBBY`, `REVEAL`, `NIGHT`, `DAY`, `SUMMARY`, etc.) and sub-step explicitly using discriminated unions rather than loose boolean flags.
- Enforce a single transition table or guard function per phase change. Reject out-of-phase or illegal transitions early without partially mutating state.
- Validate preconditions before applying side effects: alive status, role ownership, remaining charges (e.g., Witch potions), and target eligibility.
- Keep `roundNumber`, active sub-phase, and pending death/hunter resolution strictly synchronized; never advance the visible phase while unresolved cascades remain.
- Ensure lifecycle resets (`rematch`, abort to `LOBBY`, `leaveRoom`) restore initial invariants cleanly without stale timers, votes, or lingering role flags.
- Add unit tests for every allowed transition, rejected out-of-phase action, and boundary reset.
