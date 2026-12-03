# SYSTEM ANALYSIS — Ma Sói Host (`werewolf-moderator`)

> Báo cáo tổng hợp từ 4 góc nhìn kiểm tra độc lập: `prr-reliability-auditor`, `gameplay-balance-analyst`, `mobile-ux-audio-reviewer`, và `architecture-debt-scanner`.
> Baseline kiểm thử đã chạy trong phiên: `bun test src/server/__tests__ src/adapters/__tests__` (**136 pass, 0 fail**); `bun test src/engine/__tests__/matchFuzz.test.ts` (**2 pass, 0 fail**, `N = 10,000` ván headless); `node ai-config/skills/unslop-anything/scripts/detect.js src --platform web --json`.

---

## 1. Điểm nghẽn chí mạng (`P0 - Blocker`)

Các lỗi làm gãy ván chơi, treo pha, hoặc tắt tiếng toàn bàn — **cần sửa ngay trước khi rủ bạn chơi**.

### 1.1. `host:extendTime` trong `DAY_MAYOR_ELECTION` hoặc `DAY_RUNOFF` gây softlock vĩnh viễn timer pha
- **Mức độ**: `P0` | **Vị trí**: `src/server/socketGateway.ts:774-793`, `src/server/socketGateway.ts:1113-1116`, `src/server/timerManager.ts:427-439`
- **Kịch bản tái hiện (Repro steps)**:
  1. Ván đấu vào pha `DAY_MAYOR_ELECTION` (Ngày 1) hoặc `DAY_RUNOFF` (hòa phiếu). Cả hai pha này đều có `room.gameState.dayState` khác `undefined`.
  2. Host gửi sự kiện `host:extendTime`.
  3. `socketGateway.ts:774-793` không kiểm tra `phase === 'DAY_DISCUSS'`, gọi `timerManager.extendDayTimer(room, () => this.finalizeDayVote(room, expectedGeneration))`.
  4. `timerManager.ts:433` chỉ kiểm tra `!gameState?.dayState || gameState.dayState.extensionsUsed >= 2`, nên trả về `true` và ghi đè `room.timers.timerId` bằng callback `finalizeDayVote`.
  5. Khi timer hết hạn, `executeFinalizeDayVote` (`socketGateway.ts:1116`) thấy `phase` không phải `DAY_DISCUSS` / `DAY_VOTE` nên `return` sớm. Timer bầu Trưởng làng / Runoff đã bị ghi đè nên pha không bao giờ tự kết thúc.
- **Hướng xử lý**: Chặn `room.gameState?.phase !== 'DAY_DISCUSS'` ở cả `host:extendTime` (`socketGateway.ts`) và `extendDayTimer` (`timerManager.ts`).

### 1.2. Mất tiếng toàn bộ lượt Đêm đầu khi `AudioContext` bị chặn lúc vừa chuyển pha
- **Mức độ**: `P0` | **Vị trí**: `src/audio/audioController.ts:1561-1593` (`playTurnNarration`), `src/audio/audioController.ts:673-704` (`unlockAudio`), `src/adapters/useGameSession.tsx:254`
- **Kịch bản tái hiện (Repro steps)**:
  1. Host mở phòng trên Safari iOS / Chrome Android nhưng chưa chạm màn hình sau khi reload, hoặc vừa chuyển tab về đúng lúc `useGameSession.tsx:254` gọi `playTurnNarration(currentTurn)`.
  2. `playTurnNarration` gán `this.lastPlayedTurnKey = turnKey` (`1582`) trước khi biết `ctx.state` đang `suspended`.
  3. Host bấm nút `Bật loa Quản trò` (`HostScreen.tsx:422` / `CompactHostControlBar.tsx:97`). `unlockAudio()` chỉ phát lại `pendingBgmKey` (`690-694`), **không phát lại lời gọi vai đang chờ**.
  4. Cả bàn nhắm mắt chờ trong im lặng ở lượt đầu tiên.
- **Hướng xử lý**: Lưu `pendingTurnKey` khi `ctx.state !== 'running'` (hoặc khi phát voice bị chặn) và tự động gọi `playTurnNarration(pendingTurnKey, undefined, true)` ngay trong `unlockAudio()`.

### 1.3. Autoplay unlock listener (`{ once: true }`) không tự gắn lại sau khi iOS Safari khóa màn hình / ngắt âm thanh
- **Mức độ**: `P0` | **Vị trí**: `src/audio/audioController.ts:627-668`, `src/screens/night/NightScreen.tsx:1024-1055` (`handleTapToAct`)
- **Kịch bản tái hiện (Repro steps)**:
  1. Đang chơi Đêm 2 trên iPhone (`SINGLE_DEVICE` hoặc `MULTI_DEVICE` Host), có cuộc gọi đến hoặc màn hình tự tối rồi mở lại làm `AudioContext.state` chuyển sang `'interrupted'` / `'suspended'`.
  2. Vì `setupAutoplayUnlock()` dùng `{ once: true }` (`646-648`), listener đã bị gỡ từ đầu game.
  3. Các lần chạm tiếp theo — kể cả nút `Chạm để thực hiện lượt` (`NightScreen.tsx:1024`) — không gọi `audioController.unlockAudio()`, khiến loa tắt ngấm giữa chừng.
- **Hướng xử lý**: Trong `attachContextListener()` (`654-668`), mỗi khi `ctx.state` chuyển về `'suspended'` hoặc `'interrupted'`, gọi lại `setupAutoplayUnlock()`; đồng thời gọi `void audioController.unlockAudio()` trong `handleTapToAct` (`NightScreen.tsx:1024`).

### 1.4. Các lỗi `P1` hạ tầng có nguy cơ làm sập server hoặc kẹt phiên chơi
- **18+ socket handlers thiếu kiểm tra payload object (`P1`)** — `src/server/socketGateway.ts:241-881`: Truy cập thẳng `payload.roomCode` khi gọi `this.runInQueue(payload.roomCode, ...)` mà không có `isPlainObject(payload)` hay `try/catch`. Một gói tin `null`/`undefined` (vd `socket.emit('lobby:start', null)`) ném `TypeError` đồng bộ có thể làm crash toàn bộ tiến trình backend.
- **Host rời phòng trong `LOBBY` xóa phòng âm thầm (`P1`)** — `src/server/roomService.ts:229-234`, `src/server/socketGateway.ts:228-235`: `deleteRoom` chạy trước khi gateway kịp báo cho các socket còn lại, làm người chơi kẹt ở ghost lobby.
- **`SocketAdapter.resumeSession()` timeout cứng 5s (`P1`)** — `src/adapters/socketAdapter.ts:61, 474-487`, `src/adapters/useGameSession.tsx:148`: Khi server cold-start (>5s), F5 auto-resume fail với `RESUME_TIMEOUT` dù `emitWithAck` mặc định là 15s (`200`).
- **`TimerManager.voteUnlockTimers` có nguy cơ rò rỉ và chạy ngoài `CommandQueue` (`P1`)** — `src/server/timerManager.ts:24, 165-176`, `src/server/roomService.ts:510-587`: Không có guard `gameGeneration` / `phase === 'DAY_DISCUSS'` và không được dọn khi `deleteRoom`/`destroy`.

---

## 2. Ma sát trải nghiệm (`P1 - UX/Audio Friction`)

### Bảng đếm số lần chạm (Tap Count Breakdown — Viewport `390×844`)

| Vai trò / Chế độ | 1 lượt Đêm | 1 lượt Ngày (Bỏ phiếu) | Ghi chú luồng thao tác |
|---|---|---|---|
| **Host (`MULTI_DEVICE`)** | **0–1 chạm** | **2–3 chạm** | Đêm tự chạy qua `useGameSession.tsx:240-256` (+1 chạm nếu phải bấm `Bật loa Quản trò`). Ngày: `CHỐT KẾT QUẢ` → `Xác nhận` trong modal. |
| **Host (`SINGLE_DEVICE`)** | **0 chạm** | **$N + 3$ chạm** *(11–13 chạm bàn 8–10 người)* | Ngày phải bấm `＋` $N$ lần đếm phiếu giơ tay (`DayScreen.tsx:1581-1589`) + chốt + xác nhận + sang đêm. |
| **Player (`MULTI_DEVICE`)** | **2–3 chạm** | **1–2 chạm** | Đêm: chọn mục tiêu → `XÁC NHẬN HÀNH ĐỘNG` (3 chạm cho vai chọn 2 người). Ngày: chọn người → `BỎ PHIẾU TREO CỔ` (phiếu trắng chọn sẵn = 1 chạm). |
| **Player (`SINGLE_DEVICE`)** | **3–5 chạm** | *(Host điều khiển)* | Chạm `Sleep Overlay` → chọn trên `CircularSeatMap` → `XÁC NHẬN HÀNH ĐỘNG` (Phù thủy dùng bình = 4–5 chạm). |

### Danh sách điểm gây khựng nhịp ngoài đời thực

1. **`P1` — `CompactHostControlBar` bị ép tràn ở `390px` & nút chỉ cao `28px`** (`src/components/compactHostControlBar.css:22-29, 97-111`, `src/components/CompactHostControlBar.tsx:70-214`): Khi `PLAYER_HOST` cầm 1 tay lúc `voteLocked` và chưa bật loa, hàng ngang chứa `HOST` + subtitle + 6–7 nút ép subtitle gần như `0px`, nút `.compact-btn` cao `28px` (< `44×44px`) nằm sát nút Trục xuất khẩn cấp.
2. **`P1` — Trục xuất khẩn cấp (`hostEmergencyEliminate`) không có bước xác nhận** (`src/components/CompactHostControlBar.tsx:195-205`, `src/components/compactHostControlBar.css:186-197`, `src/screens/host/HostScreen.tsx:296-303`): Các dòng `.emergency-player-item` chỉ cao ~`24px`; chạm nhầm 1 lần là loại thẳng người chơi khỏi ván.
3. **`P1` — Nút cộng/trừ phiếu giơ tay (`hand-vote-step-btn`) chỉ `38×38px`** (`src/screens/day/day.css:1104-1119`, `src/screens/day/DayScreen.tsx:1568-1590`): Bấm nhanh cho 10–12 người trên `SINGLE_DEVICE` dễ chạm nhầm giữa `−` và `＋` (`gap: 8px`).
4. **`P1` — `CircularSeatMap` chật chội khi ≥ 12 người & Phù thủy `SINGLE_DEVICE` phải cuộn dọc trong đêm** (`src/screens/night/NightScreen.tsx:56, 88-96, 2128-2140`, `src/screens/night/night.css:1371-1456`): Bản đồ tròn `358×358px` cắt ngắn tên tiếng Việt (`max-width: 66px`); Phù thủy 1 máy hiển thị đồng thời Victim Card và cả sơ đồ Bình Độc dài hơn `844px`.
5. **`P1` — `HostScreen` đẩy đồng hồ, banner bật loa và nút chốt vote xuống dưới danh sách người chơi** (`src/screens/host/HostScreen.tsx:253-318`, `src/screens/host/host.css:723-727`): Ở `< 960px`, `aside.host-roster` nằm trên `.host-main-panel`, buộc Host cuộn xuống dưới mỗi lần điều khiển.
6. **`P1` — Nút giữ xem vai thiếu `touch-action: none` và `-webkit-touch-callout: none`** (`src/screens/night/night.css:1495-1527`, `src/screens/day/day.css:1213-1245`): Giữ ngón tay trên mobile dễ bị long-press menu hệ thống hoặc rung tay kích hoạt `onPointerLeave` làm chớp tắt thẻ vai.
7. **`P2` — `WakeLock` thất bại âm thầm** (`src/utils/wakeLock.ts:10-29`, `src/adapters/useGameSession.tsx:166-176`): Chế độ Tiết kiệm pin iOS làm `requestWakeLock()` trả về `false` nhưng không báo Host, dẫn tới tắt màn hình ngắt âm thanh giữa đêm.
8. **`P2` — Nút header ở `LobbyScreen` nhỏ hơn `44px`** (`src/screens/lobby/lobby.css:49-62, 96-107, 120-131`): `.lobby-back-btn` (`32×32px`) và `.header-link-btn` (~`24px` cao ở `≤ 420px`).

---

## 3. Chỉ số cân bằng & Edge Cases (`Gameplay Health`)

### Bảng thống kê tỉ lệ thắng (`N = 10,000` ván fuzzing, seeds `1..10000`)

> Lưu ý phương pháp: `generator.ts` mô phỏng vote/target ngẫu nhiên (14% timeout đêm, 20% bỏ phiếu trắng ngày), nên tỉ lệ thắng Dân tuyệt đối thấp hơn người chơi thật biết suy luận; giá trị so sánh nằm ở **độ lệch tương đối (`vDelta`)** giữa các nhóm, vai và công tắc luật.

| Phân khúc | Số ván | Dân thắng | Sói thắng | Phe 3 thắng | Hòa | Số vòng TB |
|---|---:|---:|---:|---:|---:|---:|
| **Tổng thể** | **10,000** | **16.68%** | **62.45%** | **19.71%** | **1.16%** | **4.92** |
| Bàn nhỏ (6–8 người) | 2,721 | 19.59% | 64.79% | 14.63% | 0.99% | 2.89 |
| Bàn vừa (9–12 người) | 3,644 | 18.17% | 61.25% | 19.37% | 1.21% | 4.67 |
| Bàn lớn (13–16 người) | 3,635 | 13.01% | 61.90% | 23.85% | 1.24% | 6.69 |
| Bật Tuần Trăng (`Lunar`) | 4,543 | 17.46% | 61.41% | 20.05% | 1.08% | 4.87 |
| Tắt Tuần Trăng | 5,457 | 16.03% | 63.31% | 19.42% | 1.23% | 4.96 |

**Chi tiết Phe 3 (tỉ lệ tự thắng khi vai xuất hiện):** `PIED_PIPER` **29.49%** (660/2,238 ván) | `WHITE_WOLF` **24.33%** (483/1,985) | `TANNER` **14.72%** (390/2,650) | `ANGEL` **9.52%** (176/1,849) | `CULT_LEADER` **9.05%** (194/2,143) | `LONE_WOLF` **3.28%** (58/1,769) | `COUPLE` **0.58%** (10/1,726 ván có Cupid).

**Vai trò lệch kèo mạnh nhất (so với baseline Dân 16.68%):**
- `wolf_accursed` (`balanceWeight: -8`, 2,683 ván): Dân **7.57%** (`-9.11%`), Sói **77.12%**.
- `big_bad_wolf` (`-9`, 2,661 ván): Dân **10.79%** (`-5.89%`), Sói **74.56%**.
- `wolf_cub` (`-8`, 2,762 ván): Dân **10.39%** (`-6.29%`), Sói **69.88%**.
- `white_wolf` (`-9`, 1,985 ván): Sói tụt xuống **37.68%**, Phe 3 **39.40%**, tỷ lệ Hòa vọt lên **4.53%** (gấp ~4x mức chung).
- `elder` (`+4`, 3,106 ván): Dân chỉ còn **15.16%** (`-1.52%`) do dễ kích hoạt mất toàn bộ năng lực làng.

**Công tắc luật ảnh hưởng mạnh nhất:** `lynchThreshold: 'MAJORITY'` kéo tỉ lệ thắng Dân giảm **-8.17%** so với `PLURALITY` (`12.59%` vs `20.76%`); `tieVoteMode: 'RUNOFF'` tăng tỉ lệ thắng Dân **+3.65%** so với `ESCAPE` (`18.54%` vs `14.90%`).

### Đề xuất chỉnh `balanceWeight` & `ROLE_PRESETS`

| Đối tượng (`id`) | Hiện tại (`file:line`) | Đề xuất mới | Lý do từ dữ liệu 10k ván |
|---|---|---|---|
| `wolf_accursed` | `-8` (`src/engine/roles.ts:770`) | **`-10`** | Vai kéo Sói mạnh nhất (77.12% thắng) nhờ biến nạn nhân thành Sói (+2 chênh lệch quân số). |
| `white_wolf` | `-9` (`src/engine/roles.ts:604`) | **`-7`** | Tự ăn thịt bầy Sói (kéo Sói xuống 37.68%), mức `-9` đánh giá quá cao áp lực lên Dân. |
| `pied_piper` | `-7` (`src/engine/roles.ts:706`) | **`-8`** | Tỉ lệ tự thắng 29.49% (cao gấp 3.26 lần `cult_leader` 9.05%) do thôi miên 2 người/đêm. |
| `cult_leader` | `-7` (`src/engine/roles.ts:856`) | **`-5`** | Chỉ đạt 9.05% tự thắng (1 người/đêm, chết là tan rã), không nên ngang trọng số với `pied_piper`. |
| `elder` | `4` (`src/engine/roles.ts:624`) | **`2` hoặc `3`** | Tỉ lệ thắng Dân thấp hơn baseline (-1.52%) vì chết do nguyên nhân ngoài Sói sẽ khóa sạch skill làng. |
| `8_chaos` | Có `pied_piper` (`src/engine/presets.ts:144-150`) | Đổi sang `cult_leader` hoặc `tanner` | Bàn 8 người kết thúc thôi miên trong 3–4 đêm, lấn át cả Dân lẫn Sói. |
| `10_wolves` | `big_bad_wolf` + `wolf_accursed` + `werewolf` (`src/engine/presets.ts:220-226`) | Đổi `werewolf` sang `dream_wolf` hoặc `lycan` | Ghép cả #1 (`wolf_accursed`) và #2 (`big_bad_wolf`) trong bàn 10 người quá áp đảo. |

### Edge cases hiếm gặp chưa xử lý đẹp

1. **Doppelganger kế thừa `pied_piper` xóa sạch tiến trình của `cult_leader` (và ngược lại)** (`src/engine/deathCascade.ts:417-422`): Khi kế thừa 1 trong 2 vai này, code reset cả `isEnchanted = false` lẫn `isCultMember = false` trên toàn bàn, vô tình xóa tiến trình của Phe 3 còn lại nếu cả hai cùng xuất hiện (`14_chaos`, `16_chaos`).
2. **Già làng chết do `COUPLE_HEARTBREAK` làm mất hết phép toàn làng** (`src/engine/deathCascade.ts:197-202`): Nếu Già làng được Cupid ghép đôi với người bị Sói cắn, nguyên nhân chết là `COUPLE_HEARTBREAK` nên vẫn kích hoạt `villagePowerStripped = true`.
3. **Sói Trắng còn sống gây kẹt endgame & tăng tỷ lệ Hòa lên 4.53%** (`src/engine/winConditions.ts:214`): `if (whiteWolfAlive) return null;` chặn thắng của cả Dân lẫn Sói khi Sói Trắng còn sống, đẩy số vòng TB lên `5.98`.

---

## 4. Nợ kỹ thuật (`Tech Debt`)

`src/engine/` hiện hoàn toàn sạch sẽ về ranh giới (không import `socket.io`, `react`, `audio/`, hay browser globals). Nợ kỹ thuật tập trung ở tầng phối hợp (`server/`, `adapters/`, `screens/`) sắp xếp theo **Ma trận Tác động / Công sức**:

### Tác động cao / Công sức thấp (High Impact / Low Effort)
1. **Nhân bản luật chọn Sói cắn & kiểm tra bộ bài** (`src/screens/lobby/lobbyValidation.ts:19-32`, `src/engine/turnPlan.ts:21-29`, `src/engine/roles.ts:932`): `NIGHT_HUNTING_WOLF_IDS` và `BITING_WOLF_ROLES` lặp lại `isBitingWolf()`. -> Export trực tiếp từ `engine/roles.ts`.
2. **Nhân bản `VOTE_REVEAL_AUDIO_KEYS` & hardcode timer UI** (`src/screens/day/DayScreen.tsx:17,124,472`, `src/adapters/useGameSession.tsx:16`): Copy-paste danh sách audio key và hardcode `45`/`30`/`180`s. -> Gom vào `audioController.ts` và đọc `timers.totalSec`.
3. **Barrel thừa `src/screens/home/roles.ts` & coupling ngược vào `rolesData.ts`** (`src/screens/home/roles.ts:1-32`, `src/screens/home/rolesData.ts:518-544`, `src/components/RulesAndRolesDrawer.tsx:3`, `RoleRevealScreen.tsx:9`, `SummaryScreen.tsx:8`): Shared component và nhiều screen import metadata vai từ `screens/home/`. -> Xóa `screens/home/roles.ts`, chuyển `rolesData` sang `src/data/roleUiData.ts`.
4. **Alias `night_*` chết rải rác 4 tầng** (`src/engine/turnPlan.ts:90-508`, `localEngineAdapter.ts:780-890`, `socketGateway.ts:1821-1963`, `NightScreen.tsx:185-205`): `turnPlan` luôn phát `roleId` trần, nhưng 4 file phía dưới vẫn giữ nhánh `night_<role>`. -> Dọn bỏ các case `night_*` dư thừa.

### Tác động cao / Công sức cao (High Impact / High Effort)
1. **Tách validation & tính toán soi đêm dùng chung vào `src/engine/`** (`src/adapters/localEngineAdapter.ts:690-897` vs `src/server/socketGateway.ts:1633-1964`): Hai file lặp lại ~250 dòng `switch (turnKey)` và đã bắt đầu lệch luật (`socketGateway` validate `white_wolf`/`seer`/`aura_seer`/`sorcerer` kỹ hơn `localEngineAdapter`).
2. **Hợp nhất điều phối pha giữa `LocalEngineAdapter` (2,332 dòng) và `SocketGateway` (2,181 dòng)** (`src/adapters/localEngineAdapter.ts:919-2332` vs `src/server/socketGateway.ts:976-1600`): Thêm 1 pha hoặc sự kiện Tuần Trăng mới hiện phải sửa song song cả 2 file; đồng thời `LocalEngineAdapter` đang gọi trực tiếp `audioController` thay vì qua `useGameSession.tsx`.
3. **Data-drive `generateNightTurnPlan` và `NightScreen`** (`src/engine/turnPlan.ts:60-520`, `src/screens/night/NightScreen.tsx:177-206`): Thêm 1 vai đêm mới hiện phải chạm tới ~9 file.

### Tác động thấp / Công sức thấp (Low Impact / Low Effort)
- Gỡ 2 cờ chết `implementedInEngine` / `playableInUI` (toàn bộ 39 vai đều `true`) ở `src/engine/roles.ts:31-33`.
- Tách component `<RoomQrShareBox />` cho 3 chỗ lặp QR + Copy Link (`LobbyScreen.tsx:1236`, `HostScreen.tsx:744`, `CompactHostControlBar.tsx:246`).
- Bỏ unsafe cast `audioController as unknown as ...` ở `src/screens/night/NightScreen.tsx:654-662`.
- Gỡ circular import nội bộ giữa `src/engine/lunarEvents.ts:14` và `src/engine/gameEngine.ts:2-7`.

---

## 5. Kế hoạch hành động (Action Plan)

| Làm ngay (Quick Wins < 1 ngày) | Làm tiếp theo (Next Sprint) | Chủ động bỏ qua (Won't Fix để tránh over-engineering) |
|---|---|---|
| **Fix `P0` softlock `host:extendTime`**: Thêm guard `phase === 'DAY_DISCUSS'` ở `socketGateway.ts` & `timerManager.ts`. | **Hợp nhất Night-Action Validator vào `src/engine/`**: Loại bỏ lệch luật online vs offline giữa `SocketGateway` và `LocalEngineAdapter`. | **Không viết lại `DayScreen.tsx` & `matchLogFormatter.ts` thành generic schema renderer**: Đang gánh nhiều edge-case tiếng Việt, tách trừu tượng sớm sẽ tăng rủi ro regression. |
| **Fix `P0` mất tiếng đêm đầu & iOS unlock**: Lưu `pendingTurnKey` trong `audioController.ts` và gắn lại listener khi `ctx.state` thành `'interrupted'`/`'suspended'`. | **Tách `RoomOrchestrator` dùng chung**: Gom luồng chuyển pha/runoff/lunar khỏi `SocketGateway` & `LocalEngineAdapter`; chuyển toàn bộ audio về `useGameSession.tsx`. | **Không thay `CommandQueue` hay `audioCipher.ts`**: Cả hai đều < 60 dòng, không dependency, đã có test ổn định. |
| **Chặn crash `TypeError` & ghost lobby (`P1`)**: Validate `isPlainObject(payload)` cho 18+ socket handlers; emit `room:closed` trước khi `deleteRoom`. | **Data-drive `turnPlan.ts` & `NightScreen.tsx`**: Giảm số file phải sửa khi thêm vai đêm mới từ ~9 file xuống 2–3 file. | **Không ép thêm database hay state-management library mới**: Mô hình in-memory + `localStorage` hiện tại đã đủ cho quy mô bàn chơi trực tiếp. |
| **Fix `P1` timeout resume & rò rỉ timer**: Tăng `resumeTimeoutMs` lên `15000ms`; guard `gameGeneration` + dọn `voteUnlockTimers`, `seanceTimer`, `lastEchoTimer`; giảm tần suất ghi `localStorage` 1s/lần. | **Chuẩn hóa `CircularSeatMap` cho bàn ≥ 12 người & tab Phù thủy `SINGLE_DEVICE`**: Chuyển dạng lưới khi đông người để không cắt tên/cuộn màn hình trong đêm. | |
| **Fix `P1` mobile UX `390×844`**: Đưa `.host-main-panel` lên trên ở `< 960px`; wrap `CompactHostControlBar`; tăng nút chạm lên `44px`; thêm xác nhận Trục xuất khẩn cấp; thêm `touch-action: none` cho nút giữ xem vai. | **Tinh chỉnh `balanceWeight` & Preset theo dữ liệu 10k ván**: Cập nhật `wolf_accursed` (`-10`), `white_wolf` (`-7`), `pied_piper` (`-8`), `cult_leader` (`-5`), `elder` (`2–3`), và preset `8_chaos`/`10_wolves`; sửa `deathCascade.ts:417-422`. | |
| **Dọn duplication nhẹ**: Gom `BITING_WOLF_ROLE_IDS`, `VOTE_REVEAL_AUDIO_KEYS`, xóa `screens/home/roles.ts` và các alias `night_*` chết. | | |
