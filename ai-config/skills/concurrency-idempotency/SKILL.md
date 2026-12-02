---
name: concurrency-idempotency
description: Handle concurrent socket commands, duplicate submissions, race conditions, and reconnects in Ma Sói Host. Use when editing `src/server/commandQueue.ts`, `socketGateway.ts`, or `roomService.ts`.
---

Inspect `src/server/commandQueue.ts`, `src/server/roomService.ts`, and `src/server/socketGateway.ts` before changing realtime command handling.

- Serialize all room-mutating commands through the per-room `commandQueue` so concurrent socket events cannot interleave or race on shared state.
- Treat client submissions as potentially duplicated or retried after a brief disconnect. Make repeated identical actions within the same step idempotent or return a deterministic non-mutating error.
- Bind action validity to the current room version / phase / turn token so late packets arriving after a phase timer fires are safely rejected.
- Clear or supersede phase timers and grace-period timers atomically inside the same state transition that ends the phase.
- On reconnect, reauthenticate the player token, cancel pending disconnect grace timers, and emit an authorized recipient-filtered snapshot (`projections.ts`) without re-applying buffered client actions.
- Cover concurrent votes, double-submit, late-after-timeout packets, and disconnect/reconnect races in `src/server/__tests__/`.
