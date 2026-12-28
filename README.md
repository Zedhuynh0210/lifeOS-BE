# LifeOS Backend API & Python AI Microservice

Hệ thống Backend toàn diện cho nền tảng **LifeOS (Personal Dashboard & Team Workspace)**, kết hợp **Node.js (Express + MongoDB + Redis + Socket.IO)** cùng microservice **Python AI (FastAPI + scikit-learn + Gemini + OpenCV)** và tích hợp **LiveKit**, **PayOS**, **Cloudinary**, **Brevo**.

- **Production Backend (Render):** `https://lifeos-be-mmx9.onrender.com`
- **Production Python AI (Render):** `https://lifeos-ai-m2tg.onrender.com`
- **Production Frontend (Vercel):** `https://lifeos-personaldashboard.vercel.app`
- **API Docs (Swagger UI):** 117 API endpoints ngay tại `/` của Backend (`http://localhost:5000/` hoặc `https://lifeos-be-mmx9.onrender.com/`).

---

## 🏗️ Kiến Trúc & Công Nghệ

| Thành phần | Công nghệ sử dụng |
| :--- | :--- |
| **Core Backend** | Node.js 24+, Express 4.22, Mongoose 9 (MongoDB Atlas) |
| **Realtime** | Socket.IO 4.8 (Chat, Call Signaling, Notifications, Meeting Controls, Attendance Alerts) |
| **Cache & Scheduler** | Redis (`ioredis` với graceful fallback), `node-cron` (Asia/Ho_Chi_Minh) |
| **Video / Audio / Screen Share** | LiveKit Cloud (HS256 Access Token & Twirp RoomService REST API) |
| **Thanh toán** | PayOS VietQR v2 REST API + HMAC-SHA256 Webhook verification |
| **Lưu trữ & Email** | Cloudinary (Avatars, Chat Media/Files, Face Profiles), Brevo API (OTP, Alerts) |
| **AI Microservice (`ai-service/`)** | Python 3.12, FastAPI, Uvicorn, `scikit-learn`, Google Gemini (`gemini-3.5-flash-lite`), `opencv-python-headless` 4.x |
| **Tài liệu & Kiểm thử** | Swagger OpenAPI 3.0 (`swagger-jsdoc` + `swagger-ui-express`), Node Test Runner (`npm test`) |

---

## 🚀 Toàn Bộ Tính Năng

### A. Nền Tảng Quản Lý Cá Nhân (Core Modules)

#### 1. Xác thực & Bảo mật (`routes/users.js`)
- Đăng ký, xác thực OTP email (Brevo), đăng nhập truyền thống & Google OAuth (`google-auth-library`), quên mật khẩu / đặt mật khẩu.
- **Access Token 15 phút + Refresh Token Rotation (`POST /users/refresh-token`):** lưu hash SHA-256 trong `User.refreshTokens`, trả về `401 TOKEN_EXPIRED` khi hết hạn, hỗ trợ đăng xuất 1 thiết bị hoặc toàn bộ thiết bị (`POST /users/logout`).
- Phân quyền `USER` / `ADMIN` (`authorizeRoles`).

#### 2. Nhiệm vụ — Tasks & Kanban (`routes/tasks.js`)
- CRUD Tasks, Subtasks checklist, trạng thái (`TODO`, `IN_PROGRESS`, `IN_REVIEW`, `DONE`), độ ưu tiên (`LOW`, `MEDIUM`, `HIGH`), deadline, tags, lọc theo ngày tạo (`createdAt`).
- Hỗ trợ cả **Task cá nhân** và **Task được giao từ cuộc họp (`meetingId`, `assignedBy`, `rawRequirement`, `aiAnalysis`)**.
- **Task Dashboard (`GET /tasks/dashboard`):** thống kê trạng thái, quá hạn, phân bổ ưu tiên, lịch sử hoàn thành theo tuần.
- **AI Phân tích Task cá nhân (`POST /tasks/:id/analyze`):** dành cho user gói **PRO**.

#### 3. Thói quen — Habits & Habit Logs (`routes/habits.js`, `routes/habitLogs.js`)
- Hỗ trợ cả thói quen **Daily** (nhiều lần/ngày với `targetCount`, `count`) và **Weekly** (giới hạn mục tiêu theo tuần Thứ 2 – Chủ Nhật).
- **Habit Dashboard (`GET /habits/dashboard`) & Statistics (`GET /habits/:id/statistics`):** tách bạch rõ chỉ số `daily` và `weekly`, tính Best Streak / Current Streak, bản đồ nhiệt tháng (Heatmap Type B).

#### 4. Ghi chú & Thư mục (`routes/notes.js`, `routes/noteFolders.js`)
- CRUD Thư mục có màu sắc, chống trùng tên, xóa thư mục an toàn (`folderId: null`).
- CRUD Ghi chú hỗ trợ phân trang, tìm kiếm, tags, ghim (`isPinned`), lưu trữ (`archive`), đính kèm đa tệp tin qua Cloudinary.

#### 5. Tài chính — Expenses & Categories (`routes/expenses.js`, `routes/categories.js`)
- CRUD Danh mục `INCOME` / `EXPENSE` kèm icon & màu sắc (chống xóa danh mục đang có giao dịch).
- **Finance Dashboard (`GET /expenses/dashboard`) & Category Statistics (`GET /expenses/category-statistics`):** lọc theo `?month=&year=`, hiển thị `allTimeBalance`, biểu đồ 7 ngày và **so sánh biến động tháng này vs tháng trước (`comparison`)**.

#### 6. Lịch Tổng Hợp (`routes/calendar.js`)
- Tổng hợp dữ liệu Tasks (theo `createdAt`), Habits heatmap và lịch họp theo tháng/ngày (`GET /calendar`, `GET /calendar/day`).

#### 7. Thông báo, Xóa Mềm 2 Cấp & Redis Cache
- **Notifications (`routes/notifications.js`):** đẩy realtime qua Socket.IO (`notification:new`, `notification:unread_count`), hỗ trợ đánh dấu đã đọc, cảnh báo task/habit chưa hoàn thành.
- **2-Stage Soft Delete (`DELETED` → `PURGED`):** bảo toàn dữ liệu trong MongoDB, hỗ trợ xem thùng rác (`?status=DELETED`) và khôi phục (`PATCH /<resource>/:id/restore`).
- **Redis Caching (`utils/cache.js`):** tự động cache các API Dashboard/List và invalidate theo user khi có thay đổi; tự bypass mượt mà khi Redis offline.

---

### B. 5 Giai Đoạn Nâng Cao (Social, Payment, Team Meeting & AI)

#### Giai đoạn 1: Kết bạn, Chat Realtime & Call Audio/Video (`routes/friends.js`, `routes/chat.js`, `routes/calls.js`)
- **Bạn bè:** tìm kiếm người dùng, gửi/chấp nhận/từ chối/hủy lời mời kết bạn, hủy kết bạn, theo dõi trạng thái online realtime.
- **Chat 1-1 & Nhóm:** gửi tin nhắn tức thì qua Socket.IO (`chat:message:send` hỗ trợ `clientTempId`), typing indicator, đã xem, đính kèm nhiều ảnh/file, **Kho phương tiện Media / Files / Links**, thu hồi tin nhắn, xóa tin nhắn phía bản thân (`delete-for-me`), mời/kick thành viên & chủ phòng giải tán nhóm.
- **Voice & Video Call (LiveKit):** gọi 1-1 / nhóm, kiểm tra trạng thái đang bận (`BUSY`), log lịch sử cuộc gọi.

#### Giai đoạn 2: Gói Dịch Vụ (Free / Plus / Pro), Thanh Toán PayOS & Admin Plans (`routes/payments.js`)
- **3 gói dịch vụ quản lý động trong MongoDB (`models/Plan.js`):**
  - `FREE`: giới hạn 5 mục/module (không mở Meeting Host & AI).
  - `PLUS`: giới hạn 50 mục/module.
  - `PRO`: không giới hạn + mở khóa **Host Meeting** & **AI Task Analysis**.
- **Admin Plan Management:** Admin chỉnh sửa giá, giới hạn, mô tả và quyền lợi của từng gói ngay trên API (`/payments/admin/plans/*`) không cần sửa code.
- **Thanh toán PayOS VietQR:** tạo link/mã QR thanh toán, xác thực webhook HMAC-SHA256 tự kích hoạt gói, đồng bộ realtime (`payment:succeeded`), tự động nhắc nhở sắp hết hạn (trước 2 ngày) & đã hết hạn qua Socket.IO + Email.

#### Giai đoạn 3: Phòng Họp PRO, Giao Task & AI Phân Tích Task (`routes/meetings.js`, `ai-service/`)
- **Vòng đời phòng họp:** Host gói PRO tạo lịch họp, mời bạn bè, tự động tạo/gắn Group Chat, RSVP (`ACCEPTED`/`DECLINED`), phòng Video + Share Screen (LiveKit), mọi thành viên được mời (Free/Plus/Pro) đều tham gia được.
- **Giao Task trong cuộc họp:** Host giao việc trực tiếp vào bảng Kanban & Calendar của thành viên, theo dõi tiến độ hoàn thành realtime.
- **AI Phân tích Task (`POST /meetings/:id/tasks/:taskId/analyze`, `analyze-all`, `POST /tasks/:id/analyze`):**
  - Microservice Python `ai-service/` chạy mô hình **Hybrid**: model ML tự train bằng `scikit-learn` (dự đoán `priority`, `estimatedHours`, `category`) kết hợp **Gemini 3.5 Flash Lite** (có retry 503 + fallback đa model) sinh mô tả chi tiết, checklist `subtasks` và `risksAndTips`.
  - Mọi user gói **PRO** (Host, Assignee hoặc Task cá nhân) đều sử dụng được.

#### Giai đoạn 4: Quyền Host Điều Khiển Phòng Họp (`routes/meetings.js`, `utils/livekit.js`)
- **Tắt Mic/Cam (`POST /meetings/:id/controls/mute`):** tắt 1 thành viên hoặc **Mute All** cả phòng qua LiveKit RoomService `MutePublishedTrack`.
- **Kick thành viên (`POST /meetings/:id/controls/kick`):** ngắt kết nối LiveKit ngay lập tức (`RemoveParticipant`) kèm tùy chọn chặn vào lại (`banFromRejoin`).
- **Khóa phòng & Phân quyền Media (`PATCH /meetings/:id/controls/settings`):** khóa phòng (`isLocked`), bật/tắt quyền mic, camera, share screen của thành viên đồng bộ trực tiếp lên LiveKit (`UpdateParticipant`).
- **Spotlight (`POST /meetings/:id/controls/pin`):** ghim / bỏ ghim 1 người lên màn hình chính cho cả phòng.
- **Giơ tay phát biểu (`PATCH /meetings/:id/hand`):** thành viên giơ/hạ tay, Host có thể hạ tay thành viên.

#### Giai đoạn 5: AI Điểm Danh Khuôn Mặt Anti-Cheat & Cảnh Báo Vắng Mặt 10 Phút (`routes/users.js`, `routes/meetings.js`, `ai-service/`)
- **Đăng ký & Duyệt khuôn mặt chống gian lận:**
  - User nộp ảnh chân dung trong Profile (`POST /users/face-profile`) → OpenCV trích xuất vector đặc trưng 256 chiều + lưu ảnh Cloudinary → vào trạng thái `PENDING`.
  - Admin duyệt (`APPROVE` / `REJECT`) qua `/users/admin/face-profiles/*`. Sau khi `APPROVED`, hồ sơ mặt bị **khóa cứng** (`403 FACE_CHANGE_LOCKED`) — user chỉ đổi được khi gửi yêu cầu (`POST /users/face-profile/request-change`) và được **Admin mở khóa (`allow-change`)**.
- **Tự động gửi Hồ sơ mặt cho Host:** khi bắt đầu họp (`POST /meetings/:id/start`) hoặc xem bảng điểm danh (`GET /meetings/:id/attendance`), hệ thống tự gửi `faceRoster` (ảnh đã được Admin duyệt) cho Host và bắn socket `meeting:face_roster`. Host có thể bật `requireApprovedFace: true` để chặn user chưa duyệt mặt.
- **Điểm danh Realtime & Cảnh báo 8 / 10 phút:**
  - `POST /meetings/:id/attendance/heartbeat`: kiểm tra có mặt (`PRESENT`/`ABSENT`/`CAMERA_OFF`) và đối chiếu chính chủ (`WRONG_PERSON`) qua Python `ai-service` (`/ai/face/verify`).
  - Nhắc nhẹ riêng cho Member ở **80% ngưỡng (phút 8/10)** qua `meeting:attendance_warning`.
  - Báo đỏ lên Host ở **100% ngưỡng (phút 10/10)** hoặc **2 lần sai khuôn mặt liên tiếp** qua `meeting:attendance_alert` + DB Notification.
  - Cron nền quét **mỗi 1 phút** phát hiện cả trường hợp tắt tab/mất mạng; tự chốt tỉ lệ có mặt `%` & tổng kết khi kết thúc cuộc họp (`POST /meetings/:id/end`).

---

## ⏰ Các Tác Vụ Chạy Ngầm (Cron Scheduler — `utils/scheduler.js`)

| Lịch chạy (UTC+7) | Tác vụ |
| :--- | :--- |
| `00:05` mỗi ngày | Tính lại Habit Streak & gửi email động viên nếu đứt chuỗi |
| `08:00` mỗi ngày | Quét Tasks quá hạn / sắp đến hạn (trong 3 ngày) → Notification + Email |
| `09:00` mỗi ngày | Quét gói Subscription sắp hết hạn (≤ 2 ngày) hoặc đã hết hạn → Socket + Email |
| `22:00` mỗi ngày | Nhắc nhở các Daily Habits chưa hoàn thành trong ngày → Notification + Email |
| Mỗi `10 phút` | Keep-alive ping sang `AI_SERVICE_URL/health` trên Render |
| Mỗi `1 phút` | Quét điểm danh các cuộc họp `ONGOING` để bắn cảnh báo vắng mặt 8 / 10 phút |

---

## 🛠️ Cài Đặt & Chạy Local

### 1. Chạy Node.js Backend
```powershell
npm install
# Tạo file .env ở thư mục gốc (xem danh sách biến bên dưới)
npm start
```

### 2. Chạy Python AI Microservice (`ai-service/`)
Chi tiết xem thêm tại [ai-service/README.md](./ai-service/README.md):
```powershell
cd ai-service
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
python training/train_task_model.py
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

### 3. Biến Môi Trường (`.env` của Node.js BE)
```env
PORT=5000
MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>/lifeos
# Bắt buộc: chuỗi ngẫu nhiên >= 32 ký tự, thiếu thì server không khởi động
# Tạo bằng: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
JWT_SECRET=your_jwt_secret
JWT_REFRESH_SECRET=your_jwt_refresh_secret
GOOGLE_CLIENT_ID=your_google_client_id
FRONTEND_URL=http://localhost:5173
CORS_ORIGINS=http://localhost:5173

# Redis (tùy chọn - bỏ trống sẽ chạy fallback trực tiếp MongoDB)
REDIS_URL=

# Email (Brevo)
BREVO_API_KEY=your_brevo_api_key
BREVO_SENDER_EMAIL=noreply@yourdomain.com
BREVO_SENDER_NAME=LifeOS

# Cloudinary
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_cloudinary_key
CLOUDINARY_API_SECRET=your_cloudinary_secret

# LiveKit Cloud (Calls & Meetings)
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your_livekit_key
LIVEKIT_API_SECRET=your_livekit_secret

# PayOS (VietQR Payment)
PAYOS_CLIENT_ID=your_payos_client_id
PAYOS_API_KEY=your_payos_api_key
PAYOS_CHECKSUM_KEY=your_payos_checksum_key

# Python AI Microservice
AI_SERVICE_URL=http://localhost:8000
# Bắt buộc nếu dùng AI service: chuỗi ngẫu nhiên, phải trùng với AI_SERVICE_KEY trong ai-service/.env
AI_SERVICE_KEY=your_random_ai_service_key
```

---

## ✅ Kiểm Thử & Kiểm Tra Chất Lượng

```powershell
# Kiểm tra cú pháp toàn bộ 71 file JS + validate Swagger OpenAPI (117 paths)
npm run check

# Chạy bộ smoke test (models, controllers, cache, Socket.IO, auth middleware)
npm test

# Chạy thêm test bảo mật cần MongoDB (dùng database tạm, tự xóa sau khi chạy)
$env:TEST_MONGODB_URI="mongodb://127.0.0.1:27017"; npm test

# Chuyển checkinDate cũ (00:00 UTC) sang 00:00 giờ Việt Nam: mặc định chỉ chạy thử
node scripts/migrateHabitLogDates.js
node scripts/migrateHabitLogDates.js --apply   # sao lưu vào logs/ rồi ghi vào DB
```

---

## ☁️ Deploy Production Trên Render

Dự án chạy 2 Web Service tách biệt từ cùng 1 repo GitHub:

1. **Node.js Backend (`lifeos-be`):**
   - **Root Directory:** *(để trống)*
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check:** `GET /health`
2. **Python AI Service (`lifeos-ai`):**
   - **Root Directory:** `ai-service`
   - **Environment:** `PYTHON_VERSION=3.12.8`, `AI_SERVICE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`
   - **Build Command:** `pip install -r requirements.txt && python training/train_task_model.py`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
   - **Health Check:** `GET /health` (trả về `geminiConfigured: true` và `faceServiceReady: true`)
