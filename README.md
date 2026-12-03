# Ma Sói Host (`werewolf-moderator`)

**Tiếng Việt** | [English](README.en.md)

Ứng dụng web giúp nhóm bạn chơi **Ma Sói trực tiếp** mà không ai phải ngồi ngoài làm quản trò, cũng không cần bài giấy hay tài khoản. Web lo trọn việc đọc lệnh, đếm giờ, ghi nhận thao tác ban đêm, tính thắng thua và cố ý bỏ khung chat để cả bàn tranh luận mặt đối mặt.

**Tech Stack:** React · TypeScript · Vite · Socket.io · Bun

![Màn hình Trang chủ Ma Sói Host](docs/images/home.png)

<details>
<summary>Xem thêm ảnh các màn hình trong ván</summary>

| Phòng chờ | Pha Đêm |
| :---: | :---: |
| ![Màn hình Phòng chờ với danh sách người chơi và bộ vai trò](docs/images/lobby.png)<br><sub>Sắp xếp người chơi, chọn vai trò và cân bằng phe</sub> | ![Màn hình Pha Đêm nền đen tối giản chống lộ thông tin](docs/images/night.png)<br><sub>Nền đen tối giản chống lộ thông tin ban đêm</sub> |

| Pha Ngày | Tổng kết |
| :---: | :---: |
| ![Màn hình Pha Ngày với đồng hồ đếm ngược và bảng bỏ phiếu](docs/images/day.png)<br><sub>Đồng hồ thảo luận và bảng bỏ phiếu trực tiếp</sub> | ![Màn hình Tổng kết giải mã vai trò cuối ván](docs/images/summary.png)<br><sub>Giải mã vai trò toàn bàn và chơi ván mới</sub> |

</details>

## Tính năng & Gameplay

- **Chơi 1 máy hoặc nhiều máy:** Dùng chung 1 điện thoại đặt giữa bàn hoặc quét mã QR vào phòng bằng máy riêng; Host có thể chọn làm bảng trung tâm hoặc vừa mở loa vừa chơi.
- **39 vai trò & gợi ý bộ bài:** Tự đề xuất bộ bài cân bằng từ 6 người chơi trở lên kèm thước đo Dân – Sói và tùy chỉnh chi tiết luật bàn.
- **Pha Đêm kín tiếng:** Nhạc nền tự nhỏ lại khi giọng quản trò đọc lệnh, không rung điện thoại và dùng độ trễ giả (**Smart Fake Delay**) cho cả vai đã chết để tránh lộ lượt.
- **Pha Ngày giữ nhịp tranh luận:** Đồng hồ thảo luận hỗ trợ tạm dừng, gia hạn `+30s`, vote giơ tay hoặc vote kín và tự xử lý các tình huống đặc biệt (Thợ săn, Trưởng làng, Cặp đôi).
- **Giải mã cuối ván:** Lật toàn bộ vai trò thật kèm diễn biến từng đêm để cả bàn soi lại và bấm **Chơi ván mới** ngay.

## Cài đặt và chạy với Bun

Yêu cầu đã cài đặt [Bun](https://bun.sh/). Mở terminal và chạy:

```bash
git clone https://github.com/tavenguyen/werewolf-moderator.git
cd werewolf-moderator
bun install
bun run dev
```

Mở trình duyệt tại địa chỉ hiển thị trên terminal (mặc định `http://localhost:5173`). Dùng `bun test` để chạy kiểm thử và `bun run build` để đóng gói.

## Ghi nhận & Bản quyền

- **Âm thanh:** Giọng đọc quản trò trong web được clone từ diễn viên lồng tiếng **Đặng Hoàng Khuyết** bằng **VoiceStudio**, chỉ dùng cho mục đích giải trí và phi thương mại.
- **Credit:** Nếu bạn sử dụng, fork hoặc triển khai lại repository này, vui lòng giữ nguyên thông tin tác giả và ghi rõ **Credit** cho **Nguyen Nam ([tavenguyen](https://github.com/tavenguyen))** cùng **nguyenvohoangnam2006** kèm liên kết về repository gốc.

## Đóng góp

Nếu bạn muốn sửa lỗi vai trò, chỉnh giao diện hay thêm tính năng mới:

1. Fork repository và tạo nhánh mới từ `main`:

   ```bash
   git checkout -b feat/ten-tinh-nang
   ```

2. Sửa code hoặc tài liệu rồi chạy kiểm thử và build:

   ```bash
   bun test
   bun run build
   ```

3. Tạo Pull Request mô tả rõ thay đổi và cách kiểm tra.
