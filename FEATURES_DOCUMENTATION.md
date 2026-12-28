# TÀI LIỆU MÔ TẢ TÍNH NĂNG HỆ THỐNG - LIFEOS BACKEND

> **Dự án**: LifeOS — Nền tảng Quản trị Cuộc sống, Tài chính & Cộng tác Nhóm (Personal Dashboard & Team Workspace)  
> **Phiên bản API**: 2.0.0 (**117 API endpoints** trên Swagger OpenAPI 3.0)  
> **Công nghệ chủ đạo**: Node.js 24+, Express 4.22, MongoDB (Mongoose 9), Redis (`ioredis`), Socket.IO 4.8, LiveKit Cloud, PayOS VietQR, Cloudinary, Brevo API, Python FastAPI AI Microservice (`scikit-learn` + Gemini 3.5 Flash Lite + OpenCV 4.x).  
> **Swagger UI tương tác**: `http://localhost:5000/` (local) hoặc `https://lifeos-be-mmx9.onrender.com/` (production).  
> **Python AI Swagger**: `http://localhost:8000/docs` (local) hoặc `https://lifeos-ai-m2tg.onrender.com/docs` (production).

---

## MỤC LỤC
1. [Tổng Quan Kiến Trúc Hệ Thống](#1-tổng-quan-kiến-trúc-hệ-thống)
2. [Xác Thực, Bảo Mật & Hồ Sơ Khuôn Mặt (Auth, Users & Face Profile)](#2-xác-thực-bảo-mật--hồ-sơ-khuôn-mặt-auth-users--face-profile)
3. [Quản Lý Nhiệm Vụ, Kanban & AI Phân Tích Task (Tasks & Subtasks)](#3-quản-lý-nhiệm-vụ-kanban--ai-phân-tích-task-tasks--subtasks)
4. [Quản Lý Thói Quen Daily/Weekly & Heatmap (Habits & Habit Logs)](#4-quản-lý-thói-quen-dailyweekly--heatmap-habits--habit-logs)
5. [Quản Lý Tài Chính Cá Nhân & So Sánh Tháng (Expenses & Categories)](#5-quản-lý-tài-chính-cá-nhân--so-sánh-tháng-expenses--categories)
6. [Quản Lý Ghi Chú & Thư Mục (Notes & Note Folders)](#6-quản-lý-ghi-chú--thư-mục-notes--note-folders)
7. [Lịch Tổng Hợp (Calendar)](#7-lịch-tổng-hợp-calendar)
8. [Giai Đoạn 1: Kết Bạn, Chat Realtime & Gọi Audio/Video (Friends, Chat & Calls)](#8-giai-đoạn-1-kết-bạn-chat-realtime--gọi-audiovideo-friends-chat--calls)
9. [Giai Đoạn 2: Gói Dịch Vụ Free/Plus/Pro, Thanh Toán PayOS & Admin Plans](#9-giai-đoạn-2-gói-dịch-vụ-freepluspro-thanh-toán-payos--admin-plans)
10. [Giai Đoạn 3–5: Phòng Họp PRO, Host Controls, AI Task Analysis & AI Điểm Danh Khuôn Mặt](#10-giai-đoạn-35-phòng-họp-pro-host-controls-ai-task-analysis--ai-điểm-danh-khuôn-mặt)
11. [Thông Báo Realtime & Tác Vụ Chạy Ngầm (Notifications & Cron Scheduler)](#11-thông-báo-realtime--tác-vụ-chạy-ngầm-notifications--cron-scheduler)
12. [Cơ Chế Xóa Mềm 2 Cấp & Bộ Nhớ Đệm Redis](#12-cơ-chế-xóa-mềm-2-cấp--bộ-nhớ-đệm-redis)

---

## 1. TỔNG QUAN KIẾN TRÚC HỆ THỐNG

LifeOS gồm 2 dịch vụ phối hợp chặt chẽ:
- **Node.js Core Backend (`lifeOs/`)** — 117 REST endpoints + Socket.IO Server:
  - `/routes`: Định nghĩa endpoints, middleware xác thực (`authenticateToken`, `authorizeRoles`), kiểm tra gói (`requirePlanFeature`) và Swagger JSDoc.
  - `/controllers`: Xử lý nghiệp vụ, validate, cập nhật MongoDB, xóa Redis Cache và phát sự kiện Socket.IO.
  - `/models`: Mongoose Schemas (`User`, `Task`, `Habit`, `HabitLog`, `Note`, `NoteFolder`, `Category`, `Expense`, `Notification`, `Friendship`, `Conversation`, `Message`, `CallSession`, `Plan`, `Subscription`, `PaymentTransaction`, `Meeting`, `MeetingAttendance`).
  - `/utils`: Redis cache (`cache.js`), Socket.IO (`socket.js`), LiveKit JWT & RoomService (`livekit.js`), PayOS (`payos.js`), Python AI client (`aiService.js`), Brevo email (`email.js`), Cron scheduler (`scheduler.js`).
  - Múi giờ chuẩn hệ thống: `Asia/Ho_Chi_Minh` (`+07:00`) được thiết lập sẵn từ `bin/www` và `app.js`.
- **Python FastAPI AI Microservice (`ai-service/`)**:
  - Phân tích Task Hybrid (`scikit-learn` ML tự train + Google Gemini `gemini-3.5-flash-lite` với retry 503 & fallback đa model).
  - Điểm danh khuôn mặt bằng **OpenCV 4.x** (Haar Cascade + vector đặc trưng 256 chiều so khớp cosine similarity), chạy nhẹ trên CPU (Render Free Tier 512 MB RAM, Python `3.12.8`).

---

## 2. XÁC THỰC, BẢO MẬT & HỒ SƠ KHUÔN MẶT (AUTH, USERS & FACE PROFILE)

### 2.1. Đăng ký, OTP & Bảo vệ chống dò mã
- `POST /users/register`, `POST /users/verify-email`, `POST /users/resend-otp`, `POST /users/forgot-password`, `POST /users/reset-password`.
- Mã OTP 6 số được sinh bằng `crypto.randomInt(100000, 1000000)`, hiệu lực 10 phút, gửi qua **Brevo REST API**.
- **Chống brute-force OTP:** tối đa **5 lần nhập sai** (`MAX_OTP_ATTEMPTS = 5`); vượt quá 5 lần mã OTP tự động bị hủy và trả về `429 OTP_MAX_ATTEMPTS`. Lượt thử được trừ bằng lệnh atomic nên gửi song song cũng không vượt được giới hạn.
- **Giới hạn gửi mã:** mỗi tài khoản 1 mã/60 giây và tối đa 5 mã/giờ cho từng loại (xác thực, đặt lại mật khẩu); vượt quá trả về `429 OTP_RATE_LIMITED` kèm `retryAfterSeconds`.
- **Google login vào tài khoản chưa xác thực:** mật khẩu đặt trước đó bị xóa (chống chiếm tài khoản), người dùng đặt lại qua `PUT /users/set-password`.
- **Độ dài mật khẩu:** tối thiểu 6 ký tự khi đăng ký, đặt, đổi và đặt lại mật khẩu; ngắn hơn trả về `400 PASSWORD_TOO_SHORT`.

### 2.2. Đăng nhập & Refresh Token Rotation
- `POST /users/login`, `POST /users/google-login` (xác thực chặt chẽ qua `googleClient.verifyIdToken` + yêu cầu `email_verified === true`), `PUT /users/set-password`, `PUT /users/change-password`.
- **Access Token (15 phút) + Refresh Token (7 ngày, xoay vòng tự động):**
  - Refresh Token được băm SHA-256 lưu trong `User.refreshTokens` (tối đa 10 phiên) và gửi kèm HttpOnly Cookie.
  - Khi Access Token hết hạn, middleware trả về `401 TOKEN_EXPIRED` để FE gọi `POST /users/refresh-token` đổi cặp token mới.
  - `POST /users/logout` thu hồi token hiện tại hoặc toàn bộ thiết bị (`allDevices: true`).

### 2.3. Hồ sơ cá nhân & Hồ sơ Khuôn mặt Anti-Cheat (Phase 5)
- `GET /users/profile`, `PUT /users/profile` (upload avatar lên Cloudinary). Trả về `hasPassword` để FE chọn hiện "Đặt mật khẩu" hay "Đổi mật khẩu".
- **Đăng ký khuôn mặt chống gian lận:**
  - `GET /users/face-profile`: xem trạng thái (`NONE` / `PENDING` / `APPROVED` / `REJECTED`), `canChangeFace`.
  - `POST /users/face-profile`: chụp ảnh/upload ảnh chân dung → Python AI trích xuất vector 256 chiều → lưu ảnh Cloudinary → chờ Admin duyệt (`PENDING`). Khi đã `APPROVED`, hồ sơ mặt **khóa cứng** (`403 FACE_CHANGE_LOCKED`).
  - `POST /users/face-profile/request-change`: user gửi yêu cầu kèm lý do xin Admin mở khóa đổi mặt.
  - **Admin (`role: ADMIN`):**
    - `GET /users/admin/face-profiles` (lọc `PENDING`, `CHANGE_REQUESTED`, `APPROVED`, `REJECTED`, `ALL`).
    - `PATCH /users/admin/face-profiles/:userId/review` (`APPROVE` / `REJECT` + bắn thông báo & socket `face_profile:updated`).
    - `PATCH /users/admin/face-profiles/:userId/allow-change` (mở khóa / khóa lại quyền đổi mặt).

---

## 3. QUẢN LÝ NHIỆM VỤ, KANBAN & AI PHÂN TÍCH TASK (TASKS & SUBTASKS)

- **CRUD & Kanban:** `POST /tasks`, `GET /tasks` (lọc theo `status`, `priority`, `tags`, `search`, khoảng ngày theo `createdAt`), `GET /tasks/:id`, `PUT /tasks/:id`, `PATCH /tasks/:id/status` (`TODO`, `IN_PROGRESS`, `IN_REVIEW`, `DONE`), `DELETE /tasks/:id`, `PATCH /tasks/:id/restore`, `DELETE /tasks/:id/purge`.
- **Subtasks:** `POST /tasks/:id/subtasks`, `PUT /tasks/:id/subtasks/:subtaskId`, `DELETE /tasks/:id/subtasks/:subtaskId`.
- **Dashboard & Analytics:** `GET /tasks/analytics`, `GET /tasks/dashboard`.
- **AI Phân tích Task (`POST /tasks/:id/analyze` — PRO):** mọi user gói **PRO** có thể bấm phân tích AI ngay trên task cá nhân hoặc task cuộc họp được giao cho mình (tự sinh mô tả chi tiết, subtasks, mức ưu tiên, giờ ước lượng và lưu ý rủi ro).

---

## 4. QUẢN LÝ THÓI QUEN DAILY/WEEKLY & HEATMAP (HABITS & HABIT LOGS)

- **CRUD Habits:** `POST /habits` (kèm kiểm tra giới hạn gói `maxActiveHabits` và upload icon Cloudinary), `GET /habits`, `GET /habits/:id`, `PUT /habits/:id`, `DELETE /habits/:id`, `PATCH /habits/:id/restore`, `DELETE /habits/:id/purge`.
- **Check-in thông minh theo giờ Việt Nam (`POST /habits/:id/checkin`):**
  - **Daily Habit:** hỗ trợ check-in nhiều lần trong ngày theo `targetCount` (vd: 8 ly nước/ngày — `count` tăng dần đến `targetCount`).
  - **Weekly Habit:** giới hạn mục tiêu theo chu kỳ tuần (Thứ 2 – Chủ Nhật giờ VN), tối đa 7 lần/tuần vì mỗi ngày chỉ check-in được 1 lần.
- **Thống kê & Dashboard tách bạch Daily / Weekly:**
  - `GET /habits/dashboard`: tách rõ tiến độ `daily` và `weekly`, Best/Current Streak, nhịp độ 7 ngày, bản đồ nhiệt tháng (Heatmap Type B).
  - `GET /habits/:id/statistics`, `GET /habit-logs`.

---

## 5. QUẢN LÝ TÀI CHÍnh CÁ NHÂN & SO SÁNH THÁNG (EXPENSES & CATEGORIES)

- **Categories (`routes/categories.js`):** CRUD danh mục `INCOME` / `EXPENSE` (áp dụng giới hạn gói `maxCategories`, chặn xóa danh mục đang có giao dịch).
- **Expenses (`routes/expenses.js`):** CRUD giao dịch thu/chi, lọc theo loại, danh mục, từ khóa và khoảng ngày.
- **Dashboard & So sánh tháng:**
  - `GET /expenses/dashboard?month=&year=`: tổng thu, tổng chi, số dư tháng chọn, **`allTimeBalance`** (số dư tích lũy toàn thời gian), biểu đồ 7 ngày và **so sánh tăng/giảm so với tháng trước (`comparison`)**.
  - `GET /expenses/category-statistics?month=&year=`: phân bổ danh mục kèm chênh lệch so với tháng trước.

---

## 6. QUẢN LÝ GHI CHÚ & THƯ MỤC (NOTES & NOTE FOLDERS)

- **Note Folders (`routes/noteFolders.js`):** CRUD thư mục màu sắc (áp dụng giới hạn gói `maxNoteFolders`), xóa thư mục tự chuyển ghi chú về `folderId: null`.
- **Notes (`routes/notes.js`):** CRUD ghi chú, tìm kiếm, lọc theo thư mục/tags/ngày/ghim, `PATCH /notes/:id/pin`, `PATCH /notes/move-folder`, đính kèm tệp lên Cloudinary (`POST /notes/:id/attachments` — tự động xóa cache sau khi đính kèm).

---

## 7. LỊCH TỔNG HỢP (CALENDAR)

- `GET /calendar` & `GET /calendar/day`: tổng hợp dữ liệu theo tháng/ngày gồm **Tasks (lọc theo ngày tạo `createdAt`)**, **Habits heatmap** và tiến độ check-in từng ngày theo múi giờ Việt Nam.

---

## 8. GIAI ĐOẠN 1: KẾT BẠN, CHAT REALTIME & GỌI AUDIO/VIDEO (FRIENDS, CHAT & CALLS)

- **Friends (`routes/friends.js`):** tìm người dùng, gửi/chấp nhận/từ chối/hủy lời mời kết bạn, danh sách bạn bè kèm trạng thái online realtime (`presence:update`), chặn/bỏ chặn.
- **Chat (`routes/chat.js`):**
  - Chat 1-1 & Nhóm (áp dụng giới hạn `maxGroupChats`, `canCreateGroupChat` và `maxChatFilesPerMessage`: `FREE: 1 file/tin`, `PLUS/PRO: 5 file/tin`).
  - Gửi tin nhắn qua REST hoặc tức thì qua Socket.IO (`chat:message:send` hỗ trợ `clientTempId`), typing indicator, đã đọc, đính kèm nhiều ảnh/file, **Kho phương tiện Media / Files / Links** (`GET /chat/conversations/:id/media`).
  - Thu hồi tin nhắn, xóa tin nhắn phía bản thân (`DELETE /chat/messages/:messageId/for-me`), mời/kick thành viên, rời nhóm và chủ phòng giải tán nhóm.
- **Voice & Video Calls (`routes/calls.js`):**
  - Gọi Audio / Video qua LiveKit Cloud (`POST /calls/start`, `accept`, `reject`, `end`, `GET /calls/history`), tự động chặn gọi khi đối phương đang bận cuộc gọi khác (`409 USER_BUSY`).

---

## 9. GIAI ĐOẠN 2: GÓI DỊCH VỤ FREE/PLUS/PRO, THANH TOÁN PAYOS & ADMIN PLANS

- **3 gói dịch vụ quản lý động trong MongoDB (`routes/payments.js`, `models/Plan.js`):**
  - `FREE`: tối đa 5 habits/folders/categories, 1 file/tin nhắn, không tạo nhóm chat / Host meeting / AI.
  - `PLUS`: tối đa 50 habits/folders/categories, tạo nhóm chat (tối đa 5 nhóm), 5 file/tin nhắn.
  - `PRO`: không giới hạn + mở khóa **Host Meeting (`canHostMeeting`)**, **AI Task Analysis (`canUseAiTaskAnalysis`)**, **AI Face Attendance (`canUseFaceAttendance`)**.
- **PayOS VietQR:** `POST /payments/checkout` tạo link/QR, `POST /payments/webhook` xác thực chữ ký HMAC-SHA256 tự nâng cấp gói và bắn socket `payment:succeeded`, lịch sử giao dịch (`GET /payments/transactions`).
- **Admin Plans:** Admin chỉnh sửa trực tiếp giá, hạn mức và quyền lợi từng gói qua `/payments/admin/plans/*` (cache 60s tự làm mới).
- **Cảnh báo hết hạn gói:** tự động gửi thông báo Socket.IO (`subscription:expiring_soon` trước 2 ngày, `subscription:expired` khi hết hạn) + Email Brevo.

---

## 10. GIAI ĐOẠN 3–5: PHÒNG HỌP PRO, HOST CONTROLS, AI TASK ANALYSIS & AI ĐIỂM DANH KHUÔN MẶT

- **Vòng đời phòng họp & Video Room (`routes/meetings.js`):**
  - `POST /meetings` (PRO Host), `GET /meetings`, `GET /meetings/:id`, `PUT /meetings/:id`, `DELETE /meetings/:id`, `POST /meetings/:id/participants`, `PATCH /meetings/:id/rsvp`.
  - `POST /meetings/:id/start`, `join`, `leave`, `end` — tạo LiveKit token Video + Screen Share cho Host và mọi thành viên được mời.
- **Giao Task & AI Phân tích Task:**
  - `POST/GET/PUT/DELETE /meetings/:id/tasks` — giao việc trực tiếp vào bảng Task & Calendar của thành viên.
  - `POST /meetings/:id/tasks/:taskId/analyze` & `POST /meetings/:id/tasks/analyze-all` (PRO Host hoặc PRO Member cho task của mình) — gọi Python `ai-service` (Hybrid ML + Gemini 3.5 Flash Lite), đồng bộ realtime qua `meeting:task_analyzed`.
- **Host Controls (Phase 4):**
  - `POST /meetings/:id/controls/mute` (tắt mic/cam 1 người hoặc Mute All qua LiveKit `MutePublishedTrack`).
  - `POST /meetings/:id/controls/kick` (ngắt LiveKit `RemoveParticipant` + tùy chọn chặn vào lại).
  - `PATCH /meetings/:id/controls/settings` (khóa phòng `isLocked`, khóa/mở quyền mic/cam/share screen đồng bộ LiveKit `UpdateParticipant`).
  - `POST /meetings/:id/controls/pin` (Spotlight cả phòng) & `PATCH /meetings/:id/hand` (giơ tay / hạ tay).
- **AI Điểm danh Khuôn mặt Anti-Cheat (Phase 5):**
  - Khi Host `start` họp hoặc xem `GET /meetings/:id/attendance`, BE tự động gửi **`faceRoster`** (hồ sơ ảnh khuôn mặt đã được Admin duyệt) cho Host (`meeting:face_roster`).
  - `PATCH /meetings/:id/attendance/settings` (PRO Host): bật/tắt điểm danh, chỉnh ngưỡng phút vắng mặt (`1–60`, mặc định `10`), bật `requireApprovedFace`.
  - `POST /meetings/:id/attendance/heartbeat`: gửi ảnh webcam định kỳ / trạng thái tắt cam → kiểm tra quyền `canUseFaceAttendance` của Host → gọi OpenCV `/ai/face/verify` → nhắc nhẹ Member ở **80% ngưỡng (phút 8/10)** (`meeting:attendance_warning`), báo đỏ Host ở **100% ngưỡng (phút 10/10)** hoặc **2 lần sai người liên tiếp** (`meeting:attendance_alert` + DB Notification).
  - Tự chốt bảng tổng kết điểm danh (`attendanceSummary`) khi kết thúc cuộc họp (`POST /meetings/:id/end`).

---

## 11. THÔNG BÁO REALTIME & TÁC VỤ CHẠY NGẦM (NOTIFICATIONS & CRON SCHEDULER)

- **Notifications API (`routes/notifications.js`):** danh sách, đánh dấu đã đọc (`read`, `read-all`), xóa mềm/khôi phục/purge, cảnh báo task & habit chưa hoàn thành.
- **Cron Scheduler (`utils/scheduler.js`, múi giờ `Asia/Ho_Chi_Minh`):**
  - `00:05` hàng ngày: tính lại Habit Streak & gửi email động viên nếu đứt chuỗi.
  - `08:00` hàng ngày: quét Tasks quá hạn / sắp đến hạn (3 ngày) → DB Notification + Socket + Email.
  - `09:00` hàng ngày: quét gói Subscription sắp hết hạn (≤ 2 ngày) / đã hết hạn → Socket + Email.
  - `22:00` hàng ngày: nhắc nhở Daily Habits chưa check-in → DB Notification + Email.
  - Mỗi `10 phút`: keep-alive ping sang Python AI Service (`AI_SERVICE_URL/health`).
  - Mỗi `1 phút`: quét điểm danh các cuộc họp `ONGOING` để bắn cảnh báo vắng mặt 8 / 10 phút kể cả khi member mất kết nối.

---

## 12. CƠ CHẾ XÓA MỀM 2 CẤP & BỘ NHỚ ĐỆM REDIS

- **Xóa mềm 2 cấp (`DELETED` → `PURGED`):** áp dụng trên `Task`, `Habit`, `Note`, `Expense`, `Notification` (hỗ trợ xem thùng rác `?status=DELETED`, khôi phục `/restore`, ẩn vĩnh viễn `/purge` mà không mất dữ liệu DB).
- **Redis Caching (`utils/cache.js`):** cache thông minh (TTL 60s) cho các API Dashboard, Statistics và List; tự động `clearUserCache` mỗi khi ghi dữ liệu; graceful fallback về MongoDB khi Redis không khả dụng.
