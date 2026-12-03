# GOLD QUEST

Nền tảng trò chơi trắc nghiệm tương tác thời gian thực (kiểu **Blooket Gold Quest**), thiết kế đa năng để tái sử dụng cho **mọi môn học, lớp học, buổi thuyết trình hoặc sự kiện** chỉ bằng cách kéo-thả file câu hỏi `.txt`.

## Tính năng nổi bật
- **Đa phòng (Multi-room) + Mã QR động + Chủ đề tùy chọn**: Tạo phòng 6 số PIN, đặt tên chủ đề buổi chơi trực tiếp trên `/host`, quét mã QR vào chơi ngay trên điện thoại.
- **Nạp câu hỏi động từ file `.txt` (không hardcode dữ liệu)**: Kéo-thả file `.txt` ngay tại sảnh `/host` (hỗ trợ cả Bảng đáp án cuối file lẫn `Đáp án: A` / `*A.` dưới mỗi câu; có nút tải file mẫu `/api/sample-txt`).
- **Random kép cho từng người chơi**: Tự động xáo trộn thứ tự câu hỏi và xáo trộn độc lập 4 đáp án A/B/C/D cho từng người.
- **Giao diện Phiêu Lưu Kho Báu 3D & Tương tác trực tiếp**:
  - Nút 3D nhấn lún thật tay, rương gỗ hoạt hình rung lắc bật mở, chuỗi lửa Streak `🔥`, hiệu ứng nhảy số Vàng / chữ bay nổi / rung màn hình.
  - **Thả cảm xúc sảnh chờ (`🔥 😂 ⚡ 👀 👑 🎉`)** từ điện thoại bay trực tiếp lên màn chiếu `/host`.
  - **19 ảnh Meme phản ứng cục bộ** hiển thị trên câu hỏi, sau khi trả lời và lúc mở rương (có công tắc Bật/Tắt trên `/host`).
- **Luật chơi kịch tính**:
  - **Trả lời sai → Phạt `-100 Vàng`** (sàn tối thiểu `0 Vàng`, không âm điểm) kèm hồi chiêu 2,2 giây xem đáp án & giải thích.
  - **Trả lời đúng → Mở 1 trong 3 Rương Kho Báu bí ẩn**: Túi Vàng (`+120`–`+450`), Nhân Đôi `x2` / Đại Kho Báu `x3`, Khiên Bảo Hộ `🛡️`, Kho Báu Sẻ Chia `🤝`, Đột Kích `25%` `🥷`, Hoán Đổi Vận Mệnh `🔄` (mở sau 15 giây, đổi với bất kỳ đối thủ nào) và 3 cấp Rương Bẫy (`-120 Vàng`, `-25%`, `-50%`).
  - **🌟 Mưa Vàng Chung Sức**: Toàn phòng trả lời đúng tích lũy đủ mốc sẽ đồng loạt nhận `+150 Vàng`!
  - **Cuối trận**: Bục Vinh Danh Top 3, xuất bảng điểm `.csv` và Tab Chốt Kiến Thức ưu tiên các câu lớp hay sai.

---

## 1. Triển khai siêu nhanh bằng Docker Compose (Đa nền tảng `amd64` + `arm64`)

Image được tự động build đa nền tảng (`linux/amd64`, `linux/arm64`) và xuất bản lên **GitHub Container Registry**:
`ghcr.io/phuocntme/gold-quest:latest`

Chỉ cần tải file `docker-compose.yml` (hoặc dán thẳng vào **Dockge** / chạy trên bất kỳ máy nào có Docker):

```bash
docker compose up -d
```

Hoặc tự tùy chỉnh cổng / domain qua file `.env` (xem `.env.example`):

```env
HOST_PORT=5002
PUBLIC_URL=https://domain-cua-ban.com
HOST_KEY=
DEFAULT_QUESTIONS_FILE=
```

Sau khi khởi chạy:
- **Màn hình Máy chiếu (Chủ phòng)**: `http://localhost:5002/host`
- **Màn hình Điện thoại (Người chơi)**: `http://localhost:5002`
- **Health check**: `http://localhost:5002/health`

*(Nếu muốn tự build từ mã nguồn local: `docker compose -f docker-compose.build.yml up -d --build`.)*

---

## 2. Chạy thử trên máy cá nhân (Node.js >= 18)

```bash
npm install
npm start
```

## 3. Kiểm thử tự động (E2E Test)

```bash
npm test
```
