# Quy Trình Chuẩn 10 Bước Thêm Vai Trò Mới (Role Addition SOP)

Tài liệu này là quy trình kỹ thuật bắt buộc cho mọi thay đổi bổ sung hoặc mở rộng vai trò trong **Ma Sói Host**, nhằm đảm bảo:
1. **Nguồn sự thật duy nhất (Single-Source of Truth)**: mọi phân loại cấu trúc của vai trò nằm tập trung tại `src/engine/roles.ts`, không sao chép mảng ID cứng ở các tầng khác.
2. **An toàn kiểu & Bất biến Engine**: engine trong `src/engine/` giữ thuần TypeScript, không phụ thuộc React hay Socket.io.
3. **Bảo mật thông tin (Projection Secrecy)**: không rò rỉ vai trò ẩn, token, hoặc hiệu ứng ngầm (như `isDoused`, `shadow_wolf`, `drunkRealRoleId`) về client không có quyền.

---

## Phần I. Kiến Trúc Single-Source of Truth

Toàn bộ cờ phân loại cấu trúc được khai báo trực tiếp trên `RoleDefinition` trong `src/engine/roles.ts`:

### 1. Các cờ cấu trúc trên `RoleDefinition`

| Thuộc tính | Kiểu | Ý nghĩa & Quy ước |
| --- | --- | --- |
| `isNightHuntingWolf` | `boolean \| undefined` | Đánh dấu vai trò Ma Sói tham gia đi săn cùng bầy ban đêm (`werewolf`, `wolf_cub`, `dream_wolf`, `lone_wolf`, `big_bad_wolf`, `wolf_accursed`, `dire_wolf`, `white_wolf`, `shadow_wolf`). **Lưu ý:** `dream_wolf` vẫn có cờ này trong cấu trúc bộ bài, nhưng chỉ thức dậy đi cắn ở `src/engine/turnPlan.ts` sau khi `dreamWolfAwakened` hoặc có ít nhất một Sói khác đã chết (`hasAnyOtherWolfDied`). |
| `isWolfSpecies` | `boolean \| undefined` | Đánh dấu đúng **chủng tộc Ma Sói** (hiện tại gồm 9 vai trên). **Không** bật cho `minion`, `sorcerer`, hay `lycan`. Dùng cho kiểm tra loài sói trong logic game, điều kiện thắng và đếm sói thực thụ. |
| `apparentFaction` | `Faction \| undefined` | Phe biểu kiến khi bị các vai trò soi phe (như Tiên tri) kiểm tra, nếu khác với `faction` thật. Ví dụ: `lycan` (`faction: 'VILLAGER'`, `apparentFaction: 'WEREWOLF'`) và `shadow_wolf` (`faction: 'WEREWOLF'`, `apparentFaction: 'VILLAGER'`). |
| `isThirdPartyKiller` | `boolean \| undefined` | Đánh dấu vai trò Phe Thứ Ba có năng lực chủ động tiêu diệt người chơi độc lập (`white_wolf`, `arsonist`). Dùng để ngăn kết thúc ván sớm khi phe thứ ba vẫn còn khả năng hạ sát và tính áp lực nhịp độ trong `src/engine/balanceModel.ts`. |

### 2. Các hàm Helper Single-Source từ `src/engine/roles.ts`

Mọi module trong engine, server và UI **bắt buộc** gọi các helper sau thay vì tự định nghĩa lại danh sách vai trò:

- `getNightHuntingWolfRoleIds(): readonly string[]`
  Trích động từ `ROLES.filter((r) => r.isNightHuntingWolf).map((r) => r.id)`. Dùng tại `src/engine/turnPlan.ts`, `src/engine/presets.ts`, và `src/screens/lobby/lobbyValidation.ts`.
- `isWolfSpeciesRole(roleId: string): boolean`
  Kiểm tra một `roleId` có thuộc chủng tộc Ma Sói (`Boolean(ROLES_BY_ID[roleId]?.isWolfSpecies)`).
- `isWolfSpeciesPlayer(player: { roleId: string; drunkRealRoleId?: string | null }, roundNumber?: number): boolean`
  Xác định người chơi có thuộc chủng tộc Sói tại đêm `roundNumber`, tự động giải mã vai thật `drunkRealRoleId` nếu `player.roleId === 'drunk'` và `roundNumber >= 3`.
- `getApparentFaction(player: { roleId: string; faction: Faction; drunkRealRoleId?: string | null }, roundNumber?: number): Faction`
  Trả về phe biểu kiến của người chơi khi bị soi (`apparentFaction ?? def.faction ?? player.faction`), có xử lý chuyển vai của `drunk` từ Đêm 3 (`roundNumber >= 3`).
- `isThirdPartyKillerRole(roleId: string): boolean`
  Kiểm tra một `roleId` có phải sát thủ Phe Thứ Ba (`Boolean(ROLES_BY_ID[roleId]?.isThirdPartyKiller)`).

---

## Phần II. Checklist Bắt Buộc 10 Bước Khi Thêm Vai Trò Mới

Mỗi khi thêm một vai trò mới (hoặc nâng cấp vai trò từ thiết kế sang playable), cần hoàn thành đầy đủ cả 10 bước theo đúng thứ tự phụ thuộc:

### Bước 1. Registry, Cân Bằng & Tìm Kiếm
- **`src/engine/roles.ts`**:
  - Thêm định nghĩa vào `RAW_ROLES` với đầy đủ `id`, `nameVi`, `nameEn`, `pack`, `faction`, `seerResult`, `balanceWeight`, `infoScore`, `wakeFrequency`, `wakePriority`, `audioKey`, `shortDesc`, `edgeCases`, `implementedInEngine`, `playableInUI`, `multiDeviceOnly`, và các cờ Single-Source (`isNightHuntingWolf`, `isWolfSpecies`, `apparentFaction`, `isThirdPartyKiller`).
  - Bảo đảm vai mới tự động nằm trong `ROLES`, `ROLES_BY_ID`, và `IMPLEMENTED_ROLE_IDS`.
- **`src/engine/balanceModel.ts`**:
  - Gắn `RoleMechanismTag` vào `ROLE_MECHANISM_TAGS` (`INFO_DIRECT`, `INFO_RELATIONAL`, `CAUSE_AMBIGUITY`, `DECEPTION`, `SKILL_DISRUPTION`, `REACTIVE_REVEAL`).
  - Cập nhật các tập `ZERO_DEATH_AMBIGUITY_ROLES`, `MULTI_DEATH_AMBIGUITY_ROLES`, `ACCUMULATING_THIRD_PARTY_ROLES`, `PACE_PRESSURE_ROLES`, cặp `crossCheckPairs` trong `computeBranchingMetrics`, và ràng buộc trong `validateAntiLinearConstraints`.
- **`src/engine/roleSearch.ts`**:
  - Bổ sung từ khóa tìm kiếm tiếng Việt/Anh thực tế vào `ROLE_SEMANTIC_ALIASES`.

### Bước 2. Kiểu Dữ Liệu & Trạng Thái
- **`src/engine/types.ts`**:
  - Bổ sung `WinOutcome['winner']` / `WinFaction` nếu có điều kiện thắng mới (vd: `'ARSONIST'`).
  - Bổ sung `DeathCause` cho nguyên nhân chết mới (vd: `'ARSONIST_BURN'`, `'VIGILANTE_SHOT'`, `'VIGILANTE_GUILT'`, `'PRIEST_HOLY_WATER'`, `'PRIEST_BACKFIRE'`).
  - Bổ sung `MatchActionType` cho nhật ký trận đấu (vd: `'SWAP'`, `'DOUSE'`, `'IGNITE'`, `'HOLY_WATER'`).
  - Thêm trường trạng thái trên `PlayerState` (vd: `isDoused`, `vigilanteBulletsLeft`, `vigilanteGuiltPending`), `GameState` (vd: `priestUsed`), `NightActions`, `NightInfoResults`, và `NightResolutionEvent['type']`.

### Bước 3. Kế Hoạch Lượt Đêm & Chính Sách Bỏ Qua
- **`src/engine/turnPlan.ts`**:
  - Đăng ký lượt trong `generateNightTurnPlan()` đúng `wakePriority`, giữ nguyên lượt giả (`isFake: true`) khi vai đã chết hoặc hết lượt dùng để không lộ thông tin.
  - Đảm bảo kiểm tra `villagePowerStripped` cho các vai thuộc phe Dân và giữ nguyên guard đánh thức của `dream_wolf`.
- **`src/engine/nightTurnPolicy.ts`**:
  - Phân loại `turnKey` mới vào `OPTIONAL_SKIP_TURN_KEYS`, `DEDICATED_SKIP_UI_TURN_KEYS`, hoặc `MANDATORY_NO_SKIP_TURN_KEYS` để nút Bỏ qua hoạt động nhất quán trên mọi màn hình.

### Bước 4. Kiểm Định Hành Động, `resolveTransportedTarget` & Phân Giải Ban Đêm
- **`src/engine/nightActionValidator.ts`**:
  - Xác thực payload đầu vào của vai mới (mục tiêu còn sống/đã chết tùy cơ chế, cấm tự chọn nếu bị cấm, hết đạn/hết lượt, chế độ `DOUSE` vs `IGNITE`, v.v.).
  - Tính kết quả điều tra ngay khi hành động (đối với vai điều tra như `medium`) và lưu đúng chuẩn `NightActions` / `NightInvestigationResults`.
- **`src/engine/nightResolution.ts`**:
  - Cài đặt hàm `resolveTransportedTarget(targetId, transportPair)` tại đầu pha phân giải đêm (sau `transporter` ở priority 19) để chuyển hướng mục tiêu cho toàn bộ kỹ năng đêm nhắm vào người bị tráo (`wolf_pack`, `bodyguard`, `witch`, `seer`, `sorcerer`, `aura_seer`, `big_bad_wolf`, `white_wolf`, `vigilante`, `arsonist`...).
  - Phân giải thứ tự ưu tiên giữa bảo vệ, hóa giải, tráo chỗ, bắn đạn, cắn bầy, tẩm xăng/đốt lửa, tội lỗi (`vigilanteGuiltPending`) và ghi sự kiện vào `NightResolutionEvent` + `MatchEvent`.

### Bước 5. Dây Chuyền Tử Vong, Hành Động Ngày & Điều Kiện Thắng
- **`src/engine/deathCascade.ts`**:
  - Xử lý hệ quả khi vai mới chết hoặc gây chết (cặp đôi Cupid, bạn đồng hành Sói tuyết, Thợ săn bắn kéo theo, Kế nhiệm Trưởng làng, Già làng mất phép nếu chết oan, v.v.).
- **`src/engine/gameEngine.ts` & `src/engine/voting.ts`**:
  - Xử lý năng lực ban ngày (ví dụ: Thánh thủy của `priest` ban ngày — nếu ném trúng Sói thì Sói chết ngay, nếu ném trượt Dân/Phe 3 thì `priest` chết ngược `PRIEST_BACKFIRE`).
- **`src/engine/winConditions.ts`**:
  - Cập nhật `checkWinCondition()` sử dụng helper `isWolfSpeciesPlayer()` / `isThirdPartyKillerRole()`, thêm kiểm tra thắng cho phe thứ ba mới (vd: `'ARSONIST'`) và không xử thắng sớm phe Dân/Sói khi sát thủ Phe Thứ Ba vẫn còn sống.

### Bước 6. Projections, Bảo Mật & Nhật Ký Trận Đấu
- **`src/server/projections.ts` & `src/server/types.ts`**:
  - Chỉ chiếu kết quả điều tra (`mediumResult`), số đạn còn lại (`vigilanteBulletsLeft`), hoặc trạng thái bí mật (`isDoused` chỉ hiển thị cho `arsonist` hoặc tuyệt đối ẩn theo luật phòng) cho đúng chủ sở hữu.
  - Không bao giờ để lộ `shadow_wolf`, `isDoused`, hoặc hành động đêm của người chơi khác trong `PublicGameView` hay `PlayerPrivateView` của người khác.
- **`src/engine/matchLog.ts` & `src/engine/matchLogFormatter.ts`**:
  - Bổ sung nhãn tiếng Việt cho mọi `DeathCause` mới (`getCauseLabelVi`) và định dạng văn bản cho `MatchActionType` mới ở cả chế độ `PUBLIC` lẫn `POST_GAME`.

### Bước 7. Server & Adapters
- **`src/server/roomManager.ts` & `src/server/socketGateway.ts`**:
  - Nối socket event cho hành động đêm/ngày mới (vd: `HOLY_WATER`, `SWAP`, `DOUSE`, `IGNITE`), đảm bảo idempotency, kiểm tra phase/turn hiện tại và phát lại state projection.
- **`src/adapters/localEngineAdapter.ts` & `src/adapters/useGameSession.tsx`**:
  - Đồng bộ chế độ 1 máy (`localEngineAdapter`) với toàn bộ hành động và âm thanh kết thúc ván (`getGameOverAudioKey`).

### Bước 8. Tài Nguyên Hình Ảnh & Âm Thanh
- **`public/images/roles/<role_id>.webp` & `src/assets/roles/index.ts`**:
  - Bổ sung ảnh `.webp` cho vai trò mới và đăng ký vào `DIRECT_ROLE_IMAGES` (cùng alias `night_<role_id>` trong `ROLE_IMAGE_FALLBACKS` nếu cần).
- **`src/audio/audioController.ts` & `src/audio/audioManifest.ts`**:
  - Đăng ký `NARRATION_PROMPTS` cho `night_<role_id>` (tiếng Việt + phụ đề) và map file âm thanh trong `AUDIO_MANIFEST`.
- **`src/components/GameIcons.tsx`**:
  - Bổ sung biểu tượng SVG nếu cần cho màn hình tổng kết / hành động mới.

### Bước 9. Giao Diện Người Chơi, Luật Chơi & Bộ Bài Mẫu
- **`src/screens/home/rolesData.ts`**:
  - Thêm `ROLE_VISUALS` và `HUMANIZED_ROLE_DATA` cho vai trò mới để hiển thị đẹp trong Bách Khoa Vai Trò (`RulesAndRolesDrawer`).
- **`src/screens/lobby/lobbyValidation.ts` & `src/engine/presets.ts`**:
  - Cập nhật `ROLE_PRESETS` hoặc `themeRolePools` khi muốn đưa vai trò mới vào bộ bài gợi ý / sinh tự động (mọi kiểm tra Sói săn đêm dùng `getNightHuntingWolfRoleIds()`).
- **`src/screens/night/NightScreen.tsx`, `src/screens/day/DayScreen.tsx`, `src/screens/summary/SummaryScreen.tsx`**:
  - Thêm UI chọn 2 mục tiêu (`transporter`), chọn chế độ `DOUSE`/`IGNITE` (`arsonist`), chọn người chết (`medium`), bắn/bỏ qua kèm số đạn (`vigilante`), nút Thánh thủy ban ngày (`priest`), và `WINNER_BANNER_MAP` trong `SummaryScreen.tsx`.

### Bước 10. Kiểm Thử Đơn Vị, Bảo Mật & Fuzzing
- **Unit & Integration tests (`src/engine/__tests__/`)**:
  - Cập nhật tổng số vai trò trong `balanceModel.test.ts`, `lobbyValidation.test.ts`, `matchLog.test.ts`, `rolesImages.test.ts`.
  - Viết test chuyên biệt cho: helper Single-Source (`roles.test.ts`), cơ chế từng vai mới, tương tác với `transporter` (`resolveTransportedTarget`), `drunk` hóa vai mới ở Đêm 3, và thắng thua biên.
- **Secrecy tests (`src/server/__tests__/projectionSecrecy.test.ts`)**:
  - Xác minh không rò `shadow_wolf` (khi Tiên tri soi và khi projection gửi xuống client), không rò `isDoused`, không rò kết quả `medium` hay `vigilanteBulletsLeft` sang người chơi khác.
- **Fuzzing (`src/engine/__tests__/fuzz/` & `matchFuzz.test.ts`)**:
  - Hỗ trợ sinh hành động hợp lệ trong `generator.ts` cho toàn bộ vai mới và chạy 10.000 ván headless không deadlock/invariant violation.
- **Cổng kiểm tra cuối**:
  - Chạy `bun test` cho các file liên quan và `bun --bun ./node_modules/typescript/bin/tsc --noEmit` (và `bun run build` khi hoàn tất tích hợp UI).
