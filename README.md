# Vấn Đạo Trường Sinh – bản Online

Game chạy độc lập, không cần Claude. Người chơi chỉ cần mở đường dẫn, tạo tài khoản và đăng nhập.

## Cách nhanh nhất
- **Windows:** cài Node.js (nodejs.org), nhấp đúp `start.bat`, mở http://localhost:3000.
- **Cho bạn bè ở xa vào chơi miễn phí:** vừa chạy `start.bat`, vừa chạy `cloudflared tunnel --url http://localhost:3000` (tải cloudflared của Cloudflare). Nó cấp một đường dẫn HTTPS công khai, dữ liệu vẫn nằm trên máy bạn; tắt máy là game tắt.
- **Chạy 24/7:** đẩy thư mục này lên GitHub rồi tạo dịch vụ trên Render bằng `render.yaml` (ổ đĩa lưu dữ liệu cần gói trả phí của Render).

## Chạy thử trên máy
```
npm install
npm start          # mở http://localhost:3000
npm test           # kiểm thử server (26 kiểm tra)
```
Cần Node.js 18 trở lên. Muốn bạn bè trong cùng mạng Wi-Fi chơi chung: họ mở `http://<IP máy bạn>:3000`.

## Đưa lên Internet (để ai cũng chơi được)
Cần một nơi chạy Node.js 24/7 và có HTTPS (mật khẩu được gửi lên server, nên bắt buộc dùng HTTPS khi công khai):
- **Render / Railway / Fly.io**: tạo Web Service từ thư mục này, lệnh chạy `npm start`. Các nơi này tự cấp HTTPS.
- **VPS (Ubuntu)**: `npm install && npm start`, chạy nền bằng `pm2 start server.js`, đặt Nginx hoặc Caddy phía trước để có HTTPS và hỗ trợ WebSocket.

**Quan trọng – giữ dữ liệu tài khoản:** mọi dữ liệu nằm trong `data/db.json`. Trên Render/Railway phải gắn ổ đĩa lâu dài (Persistent Disk / Volume) và đặt biến môi trường `DATA_DIR` trỏ vào ổ đó, nếu không dữ liệu mất mỗi lần khởi động lại. Nhớ sao lưu file này định kỳ.

## Quy tắc tài khoản
- Tên 3–14 ký tự (chữ, số, `_`, `-`), không phân biệt hoa thường: mỗi tên chỉ có 1 tài khoản.
- Mỗi tài khoản chỉ có 1 phiên đăng nhập: đăng nhập nơi khác sẽ ngắt phiên cũ.
- Mật khẩu được băm bằng scrypt trên server; có giới hạn thử mật khẩu theo IP.

## Tính năng online
Bảng xếp hạng, danh sách đạo hữu online, chat thế giới / gia tộc / riêng tư (giữ 30 phút), gia tộc, Boss Thế Giới chung, luận võ. Tiến trình lưu trên server theo tài khoản, đăng nhập máy nào cũng chơi tiếp.

## Giới hạn cần biết
Game là idle chạy ở trình duyệt nên số liệu (linh thạch, sát thương Boss...) do máy người chơi tính; server đã chặn giả mạo danh tính, tin nhắn và ghi đè dữ liệu người khác, nhưng chưa chống được người dùng kỹ thuật sửa số liệu của chính mình. Muốn chống triệt để cần viết lại logic game chạy trên server.
