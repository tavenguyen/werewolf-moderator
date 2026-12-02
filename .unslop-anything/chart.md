# Chart

Stack: React 19, Vite 6, TypeScript 5.8, Tailwind CSS v4, Socket.io, Howler.js
Platforms: web (mobile-first player screens + desktop/tablet host moderator)
Visits: on

## Top tasks
1. Create or join a Werewolf room via room code / QR code (`HomeScreen` -> `LobbyScreen`).
2. Host moderates night/day phases, timers, audio cues, and death reveals (`HostScreen`, `NightScreen`, `DayScreen`).
3. Players view secret role, perform night actions, and vote during the day (`RoleRevealScreen`, `NightScreen`, `DayScreen`).

## Users and context
Players and a host sitting together in person or over voice chat, primarily using phones one-handed in a dimly lit room.

## Brand
- Color: Dark Folk Horror palette from `src/styles.css` (`--bg: #0d0f13`, `--surface: #15181f`, `--parchment: #ede7dc`, `--lantern: #c98638`, `--blood: #8e1e24`, `--forest: #2b583e`, `--twilight: #4d476f`).
- Type: `"Be Vietnam Pro", Inter, system-ui, sans-serif` (native Vietnamese diacritics support).
- Keep: Dark folk-horror atmosphere, lantern/blood/twilight accents, role artwork cards (`src/assets/roles/`), and `DayNightAtmosphereCanvas`.
- Style: none

## Accepted
- glow-shadow: Subtle lantern/blood glow on active night/phase controls is part of the dark folk-horror atmosphere, not generic SaaS neon. Keep usage restrained to primary phase/action cues.

## Off limits
- `src/engine/` and `src/server/`: Pure game logic and authoritative socket protocol; UI treatments must not alter game rules or leak hidden role state.
