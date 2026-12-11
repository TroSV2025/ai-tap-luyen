# AI tập luyện, bản alpha 0.2

Hệ thống chấm bài tập thể chất bằng camera cho giai đoạn 1 của đề xuất: 5 bài (gập bụng, chống đẩy, squat, lunge, plank), đếm số lần, chấm kỹ thuật theo tiêu chí do chuyên gia sở hữu, nhắc lỗi bằng giọng nói gọi đúng tên, và xác thực khuôn mặt cho bài kiểm tra.

Bản alpha dành để thử nội bộ với một vài lớp, chưa dùng để tính điểm chính thức.

## Có gì trong bản này

| Vai trò | Làm được gì |
|---|---|
| Sinh viên | Xem bài được giao, tự tập trước camera điện thoại hoặc laptop, nghe nhắc lỗi, nộp kết quả; đăng ký khuôn mặt (có đồng ý) để làm bài kiểm tra |
| Giảng viên | Tạo lớp, giao bài luyện tập hoặc kiểm tra (theo số lần hoặc thời gian), xem và duyệt kết quả bị gắn cờ, xuất CSV; chạy buổi tập cả lớp bằng một camera, chạm vào từng người để gán tên |
| Chuyên gia | Chỉnh ngưỡng và lời nhắc của từng bài, lưu thành phiên bản mới, phát hành; gán nhãn video và áp ngưỡng do máy chủ đề xuất |
| Quản trị | Tạo tài khoản, nhập danh sách từ CSV, khoá tài khoản, đặt lại mật khẩu |

Hệ thống gồm hai phần:

1. **Xử lý trực tiếp trên điện thoại huấn luyện viên.** Cài từ trình duyệt ("Thêm vào màn hình chính"), dùng được ở sân tập không có mạng: trước khi ra sân, bấm "Tải về để dùng không có mạng" trong trang Lớp để lưu danh sách lớp, tiêu chí và mô hình (khoảng 30 MB). Kết quả chấm được lưu trên máy và tự gửi khi có mạng lại; gửi lại nhiều lần cũng không bị lưu trùng.
2. **Máy chủ khi cần xử lý.** Gửi video lên để máy chủ chấm lại bằng mô hình tư thế nặng hơn (MediaPipe bản heavy) theo đúng bộ tiêu chí, rồi so với kết quả trên điện thoại; lệch nhiều thì lượt tập được gắn cờ. Chuyên gia gán nhãn từng lần trong video (lỗi nào thật sự có), máy chủ đề xuất ngưỡng mới cho tiêu chí. Máy chủ giữ khung xương của mọi video đã xử lý để sau này huấn luyện mô hình.

Cách hoạt động chính:

- **Nhận dạng tư thế chạy ngay trên thiết bị** (MediaPipe trong trình duyệt). Không gửi video lên máy chủ; máy chủ chỉ nhận nhật ký từng lần tập.
- **Máy chủ chấm lại điểm** từ nhật ký, không tin điểm do thiết bị gửi, và gắn cờ khi có dấu hiệu bất thường: tập quá nhanh, nhịp đều như máy, có người khác trong khung hình, rời khung hình, không thấy hoặc không khớp khuôn mặt.
- **Điểm** = 60% mức hoàn thành mục tiêu + 40% chất lượng kỹ thuật. Mọi kết quả ghi kèm số phiên bản tiêu chí đã dùng.
- **Khuôn mặt**: chỉ lưu vector số (mã hoá), không lưu ảnh. Sinh viên phải tự đồng ý; dưới 18 tuổi cần thêm đồng ý của phụ huynh; hồ sơ phải được giảng viên duyệt; rút đồng ý là xoá ngay.

## Chạy thử nhanh trên máy cá nhân

Cần Python 3.12 và Node 22.

```bash
# Máy chủ
cd backend
python -m venv ../.venv && source ../.venv/bin/activate
pip install -r requirements-dev.txt
python -m app.seed --admin-password 'MatKhauQuanTri!' --demo
uvicorn app.main:app --reload

# Tiến trình xử lý video (cửa sổ khác, chỉ khi dùng tính năng video)
pip install -r requirements-worker.txt   # Linux cần thêm: apt install libgles2 libegl1
python -m app.worker

# Giao diện (cửa sổ khác)
cd frontend
npm ci
npm run assets      # chép mô hình MediaPipe và khuôn mặt vào public/
npm run dev         # mở http://localhost:5173
```

`--demo` tạo sẵn giảng viên `gv01`, chuyên gia `cg01`, lớp `GDTC-01` và sinh viên `sv01` đến `sv05`, cùng mật khẩu `tapluyen123`. Chỉ dùng trên máy thử.

Camera chỉ mở được trên `localhost` hoặc qua HTTPS.

## Triển khai trên máy chủ của trường

```bash
cp .env.example .env     # điền POSTGRES_PASSWORD, SECRET_KEY, FACE_KEY
docker compose up -d --build
docker compose exec app python -m app.seed --admin-password 'MatKhauQuanTri!'
```

Lệnh trên chạy ba phần: CSDL, máy chủ web và tiến trình xử lý video (`worker`, cần khoảng 2 GB RAM). Chưa dùng tính năng video thì có thể chạy `docker compose up -d db app`. Ứng dụng chạy ở cổng 8000. Đặt sau một reverse proxy có HTTPS (nginx, Caddy) vì trình duyệt chỉ cho mở camera qua HTTPS.

Lưu ý khi vận hành:

- **Giữ `FACE_KEY` an toàn và sao lưu riêng.** Mất khoá thì mọi hồ sơ khuôn mặt phải đăng ký lại.
- Sao lưu cơ sở dữ liệu định kỳ (`docker compose exec db pg_dump -U tapluyen tapluyen > backup.sql`).
- Không mở cổng PostgreSQL ra ngoài.
- Video lưu trong volume `videos` và tự xoá sau `VIDEO_KEEP_DAYS` ngày (mặc định 30); khung xương và kết quả được giữ.
- Bản này chưa có công cụ nâng cấp CSDL (migration). Nếu đã chạy bản 0.1 với dữ liệu thật, cần thêm các cột và bảng mới trước khi nâng cấp; nếu chỉ là dữ liệu thử thì xoá CSDL và tạo lại.

## Kiểm thử

```bash
cd backend && pytest          # luồng đầy đủ, đồng bộ không mạng, xử lý video, gán nhãn, đề xuất ngưỡng
cd frontend && npm test       # bộ đếm và chấm điểm, tạo dữ liệu đối chiếu cho máy chủ
cd frontend && npm run build  # kiểm tra kiểu và build
```

Bộ đếm có hai bản (TypeScript trên điện thoại, Python trên máy chủ). Tệp `backend/tests/fixtures/engine_parity.json` giữ cho hai bản luôn cho cùng kết quả: sửa bộ đếm thì chạy `UPDATE_FIXTURE=1 npx vitest run parity` rồi `pytest`.

## Giới hạn của bản alpha

- **Ngưỡng tiêu chí là bản nháp** do nhóm phát triển đặt, chưa được chuyên gia giáo dục thể chất kiểm định. Cần gán nhãn video thật và hiệu chỉnh trong trang Tiêu chí trước khi dùng cho điểm chính thức.
- **Kiểm tra người thật (nháy mắt, quay đầu) chạy trên thiết bị**, nên người rành kỹ thuật có thể qua mặt. Máy chủ chỉ phát hiện được bất thường trong dữ liệu gửi lên. Với bài kiểm tra quan trọng, giảng viên vẫn nên có mặt.
- **Chưa có ứng dụng di động**; dùng trình duyệt trên điện thoại. Máy yếu hoặc trình duyệt không có WebGL sẽ chậm, và không chạy được nhận dạng khuôn mặt.
- **Chấm lại trên máy chủ dùng MediaPipe bản heavy**, chưa dùng RTMPose. Có thể thêm mô hình khác trong `backend/app/pose.py`. Video chấm lại cần quay một người; nếu có nhiều người, máy chủ chọn người lớn nhất trong khung.
- **"Huấn luyện" hiện là hiệu chỉnh ngưỡng** từ dữ liệu gán nhãn. Huấn luyện lại chính mô hình tư thế cần nhiều dữ liệu hơn; khung xương đã được lưu sẵn cho việc đó.
- Tập không có mạng: chỉ bài luyện tập và buổi tập trên lớp. Bài kiểm tra vẫn cần mạng để xác thực khuôn mặt. Lần đăng nhập đầu tiên trên một máy cần mạng.
- Ở chế độ không mạng, dữ liệu lớp là bản đã tải về lần cuối: thêm sinh viên mới thì phải bấm tải lại.
- Chế độ buổi tập cả lớp là bán tự động: giảng viên phải chạm để gán tên; kết quả ở trạng thái "chờ duyệt".
- Độ chính xác trên người thật, góc quay và ánh sáng thực tế của trường chưa được đo.

## Dữ liệu cá nhân

Khuôn mặt là dữ liệu cá nhân nhạy cảm theo Nghị định 13/2023/NĐ-CP và Luật Bảo vệ dữ liệu cá nhân 2025 (Luật 91/2025/QH15, cùng Nghị định 356/2025). Trước khi dùng với sinh viên thật, nhà trường cần:

- văn bản thông báo mục đích, thời hạn lưu và quyền của sinh viên;
- đánh giá tác động xử lý dữ liệu cá nhân;
- quy định ai được xem nhật ký kiểm toán (bảng `audit_log`).

Hệ thống đã có sẵn: đồng ý tách riêng, đồng ý của phụ huynh, rút đồng ý thì xoá ngay, không lưu ảnh, vector được mã hoá, ghi nhật ký mọi thao tác với khuôn mặt.

## Giấy phép mô hình

- MediaPipe Pose Landmarker: Apache 2.0.
- `@vladmandic/face-api` (mã MIT) dùng trọng số mô hình từ dự án face-api.js. **Cần kiểm tra lại giấy phép và nguồn dữ liệu huấn luyện của trọng số nhận dạng khuôn mặt** trước khi dùng chính thức, và cân nhắc đo độ chính xác trên khuôn mặt người Việt.

## Cấu trúc

```
backend/   FastAPI, SQLAlchemy, chấm điểm và gắn cờ (app/scoring.py), khuôn mặt (app/faces.py)
frontend/  React + Vite; bộ đếm và chấm điểm ở src/engine, camera và mô hình ở src/lib/vision.ts
criteria/  tiêu chí mặc định phiên bản 1 cho 5 bài
```
