# Hướng dẫn thiết kế & kiểm thử Mobile UI — Ma Sói Host

Tài liệu này dành cho lập trình viên và người review giao diện web (`src/screens/`, `src/components/`, `src/styles.css`) trên thiết bị di động. Mục tiêu là giữ toàn bộ luồng chơi ổn định trên các màn hình nhỏ và in-app browser (Messenger, Zalo, iOS Safari), không cắt nội dung, không tràn ngang và không che danh sách khi cuộn.

**Phạm vi:** Quy chuẩn CSS layout, viewport, popover/action sheet, touch target và checklist kiểm thử mobile. Tài liệu này không quy định logic game engine hay giao thức Socket.io.

---

## 1. Viewport & In-App Browser (Messenger, Zalo, iOS Safari)

Các trình duyệt nhúng (WebView của Messenger, Zalo) và iOS Safari có thanh địa chỉ co giãn động và vùng khuyết màn hình (notch/home indicator). Áp dụng các quy tắc sau để giữ khung hình ổn định:

- **Khai báo `viewport-fit=cover` trong `index.html`:** Cho phép ứng dụng đọc các biến `env(safe-area-inset-*)` để chừa khoảng trống an toàn cho tai thỏ và thanh Home.
- **Chỉ đặt `100dvh` ở tầng gốc (`html`, `body`, `#root`):** Dùng `height: 100vh; height: 100dvh; overflow: hidden;` làm fallback + dynamic viewport cho khung gốc trong `src/styles.css`.
- **Chặn pull-to-refresh ngoài ý muốn:** Đặt `overscroll-behavior-y: none;` trên `body` để thao tác vuốt cuộn danh sách không kéo tụt trang hoặc kích hoạt tải lại trang trên WebView.
- **Màn hình con dùng `height: 100%; flex: 1; min-height: 0;`:** Tuyệt đối **không** đặt `height: 100dvh` hoặc `min-height: 100dvh` lên `.screen-container` hoặc các screen con. Nếu đặt `100dvh` lên màn hình con khi phần tử cha đã có `padding-top` (ví dụ `.has-dev-nav`), tổng chiều cao sẽ vượt `100dvh` và đẩy footer ra khỏi màn hình.
- **Chỉ gắn `.has-dev-nav` khi `?dev=1` đang bật:** Lớp đệm `padding-top: 52px` dành cho thanh điều hướng dev chỉ được áp dụng khi chế độ dev kích hoạt, tránh tạo khoảng trống thừa trên bản production.

```css
/* Khung gốc trong src/styles.css */
html,
body,
#root {
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}

body {
  overscroll-behavior-y: none;
}

/* Màn hình con */
.screen-container {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
```

---

## 2. Kiến trúc Flex App-Shell & Cuộn không che đáy

Mọi màn hình có danh sách dài (Lobby, Night, Day, Summary, Host) phải tổ chức theo mô hình 3 tầng Flex App-Shell thay vì dùng `position: fixed; bottom: 0` cho footer:

1. **Header (`flex: none`):** Cố định chiều cao theo nội dung, không bị co lại khi danh sách dài.
2. **Vùng nội dung cuộn (`flex: 1; min-height: 0`):** Chiếm toàn bộ phần không gian còn lại và tự cuộn bên trong. Bắt buộc có `min-height: 0` để Flex item không phình quá khung cha.
3. **Footer (`flex: none`):** Nằm tự nhiên ở đáy App-Shell và cộng thêm đệm an toàn `env(safe-area-inset-bottom)` để không bị thanh Home che khuất.

**Tránh dùng `position: fixed; bottom: 0` cho footer:** Footer dạng `fixed` nổi đè lên vùng cuộn, dễ che mất dòng cuối cùng của danh sách người chơi hoặc nút thao tác ở đáy trang.

```css
.screen-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.screen-header {
  flex: none;
}

.screen-scroll-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-y: contain;
}

.screen-footer {
  flex: none;
  padding-bottom: max(12px, env(safe-area-inset-bottom));
}
```

---

## 3. Menu tràn / Popover trên mobile (`<= 600px`)

Trên màn hình hẹp, các nút trong header thường xuống dòng hoặc nằm sát mép. Nếu neo dropdown bằng `position: absolute; right: 0` vào nút vừa xuống dòng, menu có thể vươn quá mép trái viewport và bị cắt mất chữ.

Khi `@media (max-width: 600px)`, chuyển toàn bộ popover/menu thao tác (như menu khẩn cấp hoặc menu điều phối loa) sang dạng **Bottom Action Sheet**:

- **Định vị cố định ở đáy màn hình:**
  `position: fixed; left: 12px; right: 12px; top: auto; bottom: max(12px, env(safe-area-inset-bottom));`
- **Giới hạn chiều cao & cho phép cuộn nội bộ:**
  Đặt `max-height: min(65dvh, 420px); overflow-y: auto;` để sheet không che toàn bộ màn hình và vẫn cuộn được nếu có nhiều mục.
- **Backdrop có khả năng tương tác chuẩn a11y:**
  Dùng `<button type="button">` phủ toàn màn hình (`position: fixed; inset: 0;`) làm lớp nền mờ để người dùng chạm ra ngoài là đóng được menu và hỗ trợ focus/screen reader.
- **Đầy đủ lối thoát:**
  Bắt buộc có nút đóng rõ ràng trong tiêu đề sheet và xử lý phím `Escape` để đóng sheet.

---

## 4. Touch Targets & Header Budget

Thiết bị di động thao tác bằng ngón tay và dễ kích hoạt zoom tự động trên iOS nếu cỡ chữ ô nhập liệu quá nhỏ:

- **Vùng chạm tối thiểu `44×44px`:** Mọi nút bấm, công tắc, mục chọn trong action sheet và nút đóng phải đạt tối thiểu `44×44px` (hoặc mở rộng vùng chạm bằng padding/min-height).
- **Chống iOS auto-zoom cho input:** Đặt `font-size: 16px` trở lên cho `<input>`, `<select>`, `<textarea>` trên mobile để iOS Safari không tự phóng to màn hình khi người dùng chạm để nhập tên hoặc mã phòng.
- **Ngân sách không gian Header (`<= 520px`):** Trên màn hình siêu hẹp (`<= 520px`), thu gọn `padding` và `gap` của cụm nút điều khiển host để các nút chính nằm gọn trên 1 hàng, không đẩy header cao bất thường hoặc tràn ngang.

---

## 5. Checklist kiểm thử trước khi merge

Trước khi yêu cầu review hoặc merge thay đổi liên quan đến UI, xác nhận toàn bộ các hạng mục sau trên DevTools hoặc thiết bị thật:

| Hạng mục | Điều kiện đạt |
|---|---|
| **360×780** (Android WebView) | Không vỡ layout, các nút header chính nằm gọn, không bị cắt chữ |
| **375×667** (iPhone SE) | Vùng cuộn hiển thị đủ thông tin, footer không đẩy nội dung ra ngoài |
| **390×844** (iPhone 14) | Tôn trọng `env(safe-area-inset-bottom)`, không đè lên home indicator |
| **Không tràn ngang** | `document.documentElement.scrollWidth <= document.documentElement.clientWidth` ở mọi màn hình |
| **Cuộn tới mục cuối** | Cuộn danh sách tới phần tử cuối cùng; footer không che khuất tên hoặc nút của dòng cuối |
| **Đóng Bottom Sheet** | Nhấn phím `Escape`, bấm nút đóng và chạm vào backdrop `<button>` đều đóng được menu |
