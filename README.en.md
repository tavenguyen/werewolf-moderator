# Werewolf Moderator (`werewolf-moderator`)

**English** | [Tiếng Việt](README.md)

A web app for playing **Werewolf in person** without sacrificing a player to moderate the game, and without paper cards or accounts. It handles voice narration, timers, night actions, and win-condition checks automatically, with no chat box so everyone stays focused on face-to-face discussion.

**Tech Stack:** React · TypeScript · Vite · Socket.io · Bun

![Werewolf Moderator home screen](docs/images/home.png)

<details>
<summary>View more in-game screenshots</summary>

| Lobby | Night Phase |
| :---: | :---: |
| ![Lobby screen showing player list, balance meter, and role setup](docs/images/lobby.png)<br><sub>Arrange players, pick roles, and balance factions</sub> | ![Night screen with dark minimal background to prevent screen glare](docs/images/night.png)<br><sub>Minimal dark screen to keep night turns hidden</sub> |

| Day Phase | Match Summary |
| :---: | :---: |
| ![Day screen with discussion timer and live voting board](docs/images/day.png)<br><sub>Discussion countdown and live voting board</sub> | ![Summary screen revealing all roles and rematch button](docs/images/summary.png)<br><sub>Full role reveal and instant rematch</sub> |

</details>

## Features & Gameplay

- **Single-device or multi-device play:** Pass one phone around at setup and leave it on the table, or let players scan a QR code or enter a 4-digit room code on their own phones. The host can act as a **Center Board** or play alongside everyone else.
- **39 roles & smart deck presets:** Suggests balanced decks for 6 or more players with a Village–Werewolf balance meter and customizable room rules.
- **Discreet night phase:** Background rain audio ducks when the narrator speaks, phones never vibrate, and **Smart Fake Delay** calls even eliminated roles so players can't guess who's still alive.
- **Face-to-face day phase:** Discussion timer supports pausing and `+30s` extensions, hand-raise or secret voting, and automatic handling for Hunter shots, Mayor succession, Lovers, and ties.
- **Post-game reveal & instant rematch:** Reveals every player's true role alongside a night-by-night timeline, then lets you shuffle and start a new round with the same group.

## Getting Started with Bun

Requires [Bun](https://bun.sh/). Open your terminal and run:

```bash
git clone https://github.com/tavenguyen/werewolf-moderator.git
cd werewolf-moderator
bun install
bun run dev
```

Open the URL printed in your terminal (default `http://localhost:5173`). Run `bun test` for the test suite and `bun run build` to create a production build.

## Credits & Attribution

- **Voice Audio:** The narrator voice in this app was cloned from Vietnamese voice actor **Đặng Hoàng Khuyết** using **VoiceStudio**, for non-commercial entertainment only.
- **Repository Credit:** If you use, fork, modify, or deploy this repository, keep the original author information and credit **Nguyen Nam ([tavenguyen](https://github.com/tavenguyen))** and **nguyenvohoangnam2006** with a link back to this repository.

## Contributing

If you want to fix role logic, improve the UI, or add a feature:

1. Fork the repository and create a new branch from `main`:

   ```bash
   git checkout -b feat/your-feature-name
   ```

2. Make your changes, then run tests and build:

   ```bash
   bun test
   bun run build
   ```

3. Open a Pull Request describing your changes and how you verified them.
