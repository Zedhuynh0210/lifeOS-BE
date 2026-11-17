# TÀI LIỆU MÔ TẢ TÍNH NĂNG HỆ THỐNG - LIFEOS BACKEND

> **Dự án**: LifeOS - Nền tảng Quản trị Cuộc sống & Năng suất Cá nhân (Personal Dashboard)  
> **Phiên bản API**: 1.0.0  
> **Công nghệ chủ đạo**: Node.js, Express, MongoDB (Mongoose), Redis (Render Key Value), Swagger OpenAPI 3.0, Brevo API, Cloudinary.  
> **Swagger UI tương tác**: `http://localhost:5000/api-docs` (hoặc domain production trên Render).

---

## MỤC LỤC
1. [Tổng Quan Kiến Trúc Hệ Thống](#1-tổng-quan-kiến-trúc-hệ-thống)
2. [Hệ Thống Xác Thực & Quản Lý Người Dùng (Auth & Users)](#2-hệ-thống-xác-thực--quản-lý-người-dùng-auth--users)
3. [Quản Lý Nhiệm Vụ & Công Việc (Tasks & Subtasks)](#3-quản-lý-nhiệm-vụ--công-việc-tasks--subtasks)
4. [Quản Lý Thói Quen & Điểm Danh (Habits & Habit Logs)](#4-quản-lý-thói-quen--điểm-danh-habits--habit-logs)
5. [Quản Lý Tài Chính Cá Nhân (Expenses & Categories)](#5-quản-lý-tài-chính-cá-nhân-expenses--categories)
6. [Quản Lý Ghi Chú & Thư Mục (Notes & Note Folders)](#6-quản-lý-ghi-chú--thư-mục-notes--note-folders)
7. [Hệ Thống Thông Báo & Tự Động Hóa (Notifications & Cron Scheduler)](#7-hệ-thống-thông-báo--tự-động-hóa-notifications--cron-scheduler)
8. [Cơ Chế Xóa Mềm, Khôi Phục & Xóa Vĩnh Viễn (Soft Delete Lifecycle)](#8-cơ-chế-xóa-mềm-khôi-phục--xóa-vĩnh-viễn-soft-delete-lifecycle)
9. [Cơ Chế Bộ Nhớ Đệm Tốc Độ Cao (Redis Caching Strategy)](#9-cơ-chế-bộ-nhớ-đệm-tốc-độ-cao-redis-caching-strategy)
10. [Danh Mục Mã Phản Hồi & Chuẩn Hóa API (API Standards)](#10-danh-mục-mã-phản-hồi--chuẩn-hóa-api-api-standards)

---

## 1. TỔNG QUAN KIẾN TRÚC HỆ THỐNG

LifeOS Backend được xây dựng theo kiến trúc phân tầng RESTful tiêu chuẩn với 58 endpoints:
- **Routing Layer (`/routes`)**: Định nghĩa endpoints, middleware xác thực, phân quyền và tài liệu OpenAPI / Swagger JSDoc.
- **Controller Layer (`/controllers`)**: Tiếp nhận yêu cầu, kiểm tra tính hợp lệ dữ liệu (Validation), điều phối logic nghiệp vụ, xử lý Cache Invalidation.
- **Data Access Layer (`/models`)**: Các Mongoose Schemas với kiểu dữ liệu chặt chẽ, ràng buộc duy nhất (Unique Compound Indexes), và hỗ trợ trạng thái dữ liệu (Lifecycle States).
- **Service & Utility Layer (`/utils`, `/config`)**: Xử lý gửi email qua Brevo REST API, lưu trữ đám mây Cloudinary, kết nối bộ nhớ đệm Redis, lập lịch tiến trình ngầm Cron.

---

## 2. HỆ THỐNG XÁC THỰC & QUẢN LÝ NGƯỜI DÙNG (AUTH & USERS)

### 2.1. Đăng ký & Kích hoạt qua OTP
- **Đăng ký tài khoản (`POST /users/register`)**: Nhận họ tên, email, mật khẩu (mã hóa bcrypt). Sinh mã OTP 6 chữ số ngẫu nhiên có hiệu lực trong 10 phút.
- **Gửi email xác thực**: Tự động kích hoạt Brevo API gửi mã OTP trực tiếp vào hòm thư người dùng.
- **Xác thực email (`POST /users/verify-email`)**: Người dùng nhập mã OTP để kích hoạt tài khoản (`isVerified = true`). Tự động gửi thư chào mừng (Welcome Email).
- **Gửi lại mã OTP (`POST /users/resend-otp`)**: Hỗ trợ xin cấp lại mã OTP mới nếu mã cũ hết hạn.

### 2.2. Đăng nhập & Phân quyền bảo mật
- **Đăng nhập truyền thống (`POST /users/login`)**: Kiểm tra email/mật khẩu, xác nhận tài khoản đã verify. Cấp mã **JWT Bearer Token** với thời hạn 7 ngày.
- **Đăng nhập một chạm Google OAuth (`POST /users/google-login`)**: Tiếp nhận Google ID Token từ phía Frontend, giải mã qua Google OAuth2Client, tự động liên kết hoặc tạo tài khoản mới ngay lập tức.
- **Đăng xuất (`POST /users/logout`)**: Hỗ trợ client xóa phiên đăng nhập.

### 2.3. Khôi phục mật khẩu & Hồ sơ cá nhân
- **Quên mật khẩu (`POST /users/forgot-password`)**: Gửi mã OTP xác nhận đặt lại mật khẩu về email.
- **Đặt lại mật khẩu (`POST /users/reset-password`)**: Xác thực OTP và cập nhật mật khẩu mới được băm bảo mật.
- **Đổi mật khẩu (`PUT /users/change-password`)**: Đổi mật khẩu cho người dùng đang đăng nhập (yêu cầu mật khẩu cũ).
- **Hồ sơ cá nhân (`GET /users/profile`, `PUT /users/profile`)**:
  - Xem thông tin tài khoản, ngày tham gia, vai trò.
  - Cập nhật Bio, họ tên, và ảnh đại diện Avatar (tự động upload lên Cloudinary với fallback lưu server cục bộ).

---

## 3. QUẢN LÝ NHIỆM VỤ & CÔNG VIỆC (TASKS & SUBTASKS)

### 3.1. CRUD Nhiệm vụ
- **Tạo nhiệm vụ (`POST /tasks`)**:
  - Thuộc tính: `title`, `description`, `priority` (`LOW`, `MEDIUM`, `HIGH`), `deadline`, `tags` (mảng nhãn).
  - Khởi tạo mặc định ở trạng thái `TODO`.
- **Danh sách nhiệm vụ (`GET /tasks`)**:
  - Bộ lọc đa năng: Theo trạng thái (`status=TODO,IN_PROGRESS,DONE`), độ ưu tiên (`priority`), thẻ nhãn (`tags`).
  - Tìm kiếm toàn văn (`search`) theo tiêu đề hoặc mô tả.
  - Sắp xếp linh hoạt (`sortBy`, `order=asc/desc`) và phân trang (`page`, `limit`).
- **Chi tiết nhiệm vụ (`GET /tasks/:id`)**: Trả về đầy đủ thông tin nhiệm vụ và danh sách subtasks.
- **Cập nhật nội dung (`PUT /tasks/:id`)**: Chỉnh sửa toàn bộ thông tin công việc (chặn chỉnh sửa nếu task đã ở trạng thái xóa mềm).
- **Chuyển trạng thái nhanh (`PATCH /tasks/:id/status`)**: Đổi nhanh giữa `TODO`, `IN_PROGRESS`, `DONE`. Tự động đánh dấu `completedAt` khi chuyển thành `DONE`.

### 3.2. Quản lý Nhiệm vụ con (Subtasks)
- Cho phép chia nhỏ một nhiệm vụ phức tạp thành các bước nhỏ:
  - `POST /tasks/:id/subtasks`: Thêm subtask mới vào task cha.
  - `PUT /tasks/:id/subtasks/:subtaskId`: Sửa tiêu đề hoặc đánh dấu hoàn thành/chưa hoàn thành subtask.
  - `DELETE /tasks/:id/subtasks/:subtaskId`: Xóa một subtask khỏi task cha.

### 3.3. Task Dashboard & Phân tích chuyên sâu
- **Task Analytics (`GET /tasks/analytics`)**: Thống kê số lượng task theo từng trạng thái và tỷ lệ hoàn thành (`completionRate`).
- **Task Dashboard (`GET /tasks/dashboard`)**:
  - Tổng số công việc, tỷ lệ hoàn thành, thống kê công việc quá hạn (`overdue`).
  - Phân bố theo độ ưu tiên (High, Medium, Low).
  - 5 nhiệm vụ khẩn cấp sắp tới hạn nhất (sắp xếp theo hạn chót).
  - 5 nhiệm vụ vừa được cập nhật gần nhất.
  - Biểu đồ hoàn thành công việc theo từng ngày trong 7 ngày qua (Thứ Hai đến Chủ Nhật).

---

## 4. QUẢN LÝ THÓI QUEN & ĐIỂM DANH (HABITS & HABIT LOGS)

### 4.1. Khởi tạo & Cấu hình Thói quen
- **Tạo thói quen (`POST /habits`)**:
  - Tên thói quen, mô tả, màu sắc nhận diện (`color`), tần suất (`frequency`: `DAILY`, `WEEKLY`), mục tiêu số lần (`targetCount`).
  - **Upload Icon**: Bắt buộc đính kèm file ảnh biểu tượng đại diện (upload lên Cloudinary / lưu trữ local).
- **Danh sách & Chi tiết (`GET /habits`, `GET /habits/:id`)**: Hỗ trợ lọc theo `isActive` (đang bật/tắt theo dõi), tần suất, phân trang.
- **Cập nhật (`PUT /habits/:id`)**: Sửa thông tin thói quen hoặc thay đổi icon mới (tự động xóa icon cũ để giải phóng dung lượng).

### 4.2. Điểm danh (Check-in) & Thuật toán tính Streak
- **Chấm công thói quen (`POST /habits/:id/checkin`)**:
  - Ghi nhận hoàn thành cho ngày chỉ định hoặc ngày hiện tại.
  - Tự động chặn trùng lặp: Mỗi thói quen chỉ được check-in 1 lần/ngày.
  - **Thuật toán tự động tính chuỗi Streak**:
    - **Current Streak**: Tự động tính số ngày liên tiếp người dùng hoàn thành thói quen lùi từ hôm nay hoặc hôm qua.
    - **Longest / Best Streak**: Tự động so sánh và lưu lại chuỗi kỷ lục dài nhất mà người dùng từng đạt được.
- **Lịch sử check-in (`GET /habit-logs`)**: Truy vấn nhật ký điểm danh theo khoảng ngày hoặc theo ID thói quen.

### 4.3. Thống kê & Dashboard Thói quen
- **Habit Statistics (`GET /habits/:id/statistics`)**: Tính toán tỷ lệ hoàn thành, số ngày đạt/bỏ lỡ trong 30 ngày gần nhất của một thói quen.
- **Habit Dashboard (`GET /habits/dashboard`)**:
  - Tiến độ thực hiện các thói quen hàng ngày của hôm nay (`todayProgress`).
  - Bảng xếp hạng chuỗi Streak (chuỗi hiện tại và chuỗi kỷ lục).
  - Lịch sử hoàn thành thói quen trong 7 ngày qua.
  - 5 lượt check-in gần nhất kèm thông tin thói quen liên quan.

---

## 5. QUẢN LÝ TÀI CHÍNH CÁ NHÂN (EXPENSES & CATEGORIES)

### 5.1. Danh mục Thu / Chi (Categories)
- **Tạo danh mục (`POST /categories`)**:
  - Tên danh mục, icon, mã màu và loại danh mục (`INCOME` - Thu nhập hoặc `EXPENSE` - Chi tiêu).
  - **Ràng buộc duy nhất**: Kiểm tra chống trùng tên danh mục cùng loại của từng người dùng.
- **Danh sách & Chi tiết (`GET /categories`, `GET /categories/:id`)**: Hỗ trợ lọc danh mục theo loại `INCOME` hoặc `EXPENSE`.
- **Cập nhật danh mục (`PUT /categories/:id`)**: Đổi tên, màu, icon với cơ chế kiểm tra chống trùng tên.
- **Ràng buộc toàn vẹn khi xóa**: Hệ thống **ngăn chặn xóa** danh mục (cả xóa mềm lẫn xóa vĩnh viễn) nếu đang có các khoản chi tiêu/thu nhập hoạt động liên kết với danh mục đó.

### 5.2. Quản lý Giao dịch Thu / Chi (Expenses)
- **Ghi nhận thu chi (`POST /expenses`)**:
  - Số tiền (`amount`), loại (`INCOME` / `EXPENSE`), liên kết `categoryId`, ghi chú, phương thức thanh toán (`paymentMethod`: `CASH`, `BANK`, `CARD`, `E_WALLET`), ngày giao dịch (`transactionDate`).
  - Xác thực danh mục phải tồn tại và đúng loại thu/chi.
- **Truy vấn giao dịch (`GET /expenses`, `GET /expenses/:id`)**:
  - Lọc theo loại giao dịch, theo danh mục, theo phương thức thanh toán.
  - Lọc theo khoảng thời gian (`startDate` đến `endDate`).
  - Tìm kiếm theo nội dung ghi chú (`search`).
  - Tự động populate thông tin chi tiết của danh mục (tên, màu, icon).
- **Cập nhật giao dịch (`PUT /expenses/:id`)**: Chỉnh sửa số tiền, ngày giao dịch hoặc chuyển danh mục.

### 5.3. Báo cáo & Phân tích Tài chính
- **Financial Dashboard (`GET /expenses/dashboard`)**:
  - Tổng thu nhập trong tháng (`totalIncome`).
  - Tổng chi tiêu trong tháng (`totalExpense`).
  - Số dư chênh lệch (`balance = Income - Expense`).
  - 5 giao dịch thu chi mới nhất.
  - Lịch sử thu/chi chi tiết từng ngày trong 7 ngày gần nhất để vẽ biểu đồ so sánh.
- **Category Breakdown Statistics (`GET /expenses/category-statistics`)**:
  - Tổng hợp số tiền chi tiêu theo từng danh mục trong tháng (hoặc khoảng ngày tùy chọn).
  - Tự động tính phần trăm tỷ trọng (`percentage`) của từng danh mục để vẽ biểu đồ tròn (Pie Chart / Donut Chart).

---

## 6. QUẢN LÝ GHI CHÚ & THƯ MỤC (NOTES & NOTE FOLDERS)

### 6.1. Thư mục Ghi chú (Note Folders)
- **CRUD Thư mục (`POST`, `GET`, `PUT /note-folders`)**: Phân nhóm ghi chú theo chuyên mục kèm mã màu nhận diện; chống trùng lặp tên thư mục của cùng một user.
- **Cơ chế xóa thư mục an toàn**: Khi thư mục bị xóa vĩnh viễn, tất cả các ghi chú bên trong thư mục đó **không bị xóa mất** mà được hệ thống tự động chuyển về trạng thái Chưa phân loại (`folderId: null`).

### 6.2. Ghi chú Đa phương tiện (Notes)
- **Tạo & Cập nhật (`POST`, `PUT /notes`)**:
  - Tiêu đề, nội dung ghi chú, gắn thẻ nhãn (`tags`), liên kết thư mục (`folderId`).
  - Ghim lên đầu trang (`isPinned`).
  - Lưu trữ mềm (`isArchived`).
- **Đính kèm Tệp tin (`POST /notes/upload-attachment`)**:
  - Cho phép tải lên hình ảnh, tài liệu (PDF, Word, TXT, ZIP, ...).
  - Tự động tải lên đám mây Cloudinary hoặc lưu trữ ổ đĩa cục bộ.
  - Dọn dẹp tệp tin trên ổ đĩa khi ghi chú bị xóa vĩnh viễn.
- **Truy vấn & Lọc thông minh (`GET /notes`, `GET /notes/:id`)**:
  - Tìm kiếm toàn văn theo tiêu đề hoặc nội dung.
  - Lọc theo thư mục, theo tags, lọc ghi chú đã lưu trữ.
  - **Quy tắc sắp xếp ưu tiên**: Ghi chú được ghim (`isPinned = true`) luôn nằm trên cùng, sau đó sắp xếp theo thời gian cập nhật mới nhất.
- **Thao tác nhanh**:
  - `PATCH /notes/:id/pin`: Ghim hoặc bỏ ghim ghi chú.
  - `PATCH /notes/:id/archive`: Đưa vào kho lưu trữ (Archive) để làm gọn giao diện chính mà không xóa nội dung.

---

## 7. HỆ THỐNG THÔNG BÁO & TỰ ĐỘNG HÓA (NOTIFICATIONS & CRON SCHEDULER)

### 7.1. API Thông báo درون Ứng dụng
- `GET /notifications`: Xem danh sách thông báo của tài khoản (phân trang, lọc theo trạng thái đã đọc/chưa đọc `isRead`).
- `PATCH /notifications/:id/read`: Đánh dấu một thông báo cụ thể là đã đọc.
- `PATCH /notifications/mark-all-read`: Đánh dấu toàn bộ thông báo của người dùng là đã đọc chỉ với 1 click.

### 7.2. Lập lịch Tiến trình Ngầm (Automated Cron Jobs)
Hệ thống sử dụng `node-cron` chạy nền đồng bộ theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`):
1. **Nhắc nhở Nhiệm vụ sắp hết hạn (08:00 sáng mỗi ngày)**:
   - Tự động rà soát tất cả các nhiệm vụ chưa hoàn thành có deadline trong vòng 3 ngày tới.
   - Tạo thông báo đẩy trong ứng dụng và gửi email cảnh báo về hòm thư người dùng qua Brevo.
2. **Nhắc nhở Thói quen chưa hoàn thành (22:00 đêm mỗi ngày)**:
   - Tự động kiểm tra các thói quen hàng ngày chưa được check-in trong ngày.
   - Gửi thông báo trong App và gửi email nhắc nhở kịp thời trước khi hết ngày.
3. **Cảnh báo đứt chuỗi Streak (00:05 rạng sáng mỗi ngày)**:
   - Quét các thói quen bị bỏ lỡ ngày hôm trước dẫn đến việc chuỗi Streak bị gián đoạn.
   - Gửi email động viên khích lệ người dùng khởi động lại chuỗi mới.

---

## 8. CƠ CHẾ XÓA MỀM, KHÔI PHỤC & XÓA VĨNH VIỄN (SOFT DELETE LIFECYCLE)

Toàn bộ 7 mô hình tài nguyên chính (`Task`, `Category`, `Expense`, `Habit`, `Note`, `NoteFolder`, `Notification`) tuân thủ nghiêm ngặt quy trình quản lý vòng đời dữ liệu 3 giai đoạn:

```
[HOẠT ĐỘNG (ACTIVE/TODO)]
       │
       ▼ (DELETE /:id)
[THÙNG RÁC (XÓA MỀM - DELETED)] ───(PATCH /:id/restore)───► [HOẠT ĐỘNG TRỞ LẠI]
       │
       ▼ (DELETE /:id/permanent)
[XÓA VĨNH VIỄN KHỎI DATABASE]
```

1. **Xóa mềm (Soft Delete - `DELETE /:id`)**:
   - Cập nhật `status = 'DELETED'` và lưu dấu thời gian `deletedAt = new Date()`.
   - Dữ liệu bị xóa mềm sẽ **tự động bị loại trừ** khỏi tất cả các truy vấn thông thường, dashboards, tính toán thống kê và thông báo cron.
   - Người dùng có thể xem danh sách "Thùng rác" bằng cách truyền query `?status=DELETED`.
2. **Khôi phục dữ liệu (Restore - `PATCH /:id/restore`)**:
   - Đưa dữ liệu trở lại trạng thái hoạt động bình thường (`ACTIVE` hoặc `TODO`), đặt `deletedAt = null`.
   - Riêng với Category: Kiểm tra tự động để tránh conflict nếu trong thời gian xóa đã có một danh mục khác trùng tên được tạo.
   - Riêng với Habit: Tự động kích hoạt lại `isActive = true`.
3. **Xóa vĩnh viễn (Permanent Delete - `DELETE /:id/permanent`)**:
   - **Chặn xóa trực tiếp**: Chỉ cho phép xóa vĩnh viễn khi bản ghi **đã nằm trong trạng thái xóa mềm**. Nếu cố tình xóa bản ghi đang hoạt động, hệ thống sẽ trả về mã lỗi `400 Bad Request`.
   - Xóa hoàn toàn bản ghi khỏi MongoDB và giải phóng tài nguyên liên quan (xóa file icon, tệp đính kèm, xóa habit logs, gỡ liên kết thư mục).

---

## 9. CƠ CHẾ BỘ NHỚ ĐỆM TỐC ĐỘ CAO (REDIS CACHING STRATEGY)

Hệ thống tích hợp **Redis (Render Key Value)** qua `ioredis` tại tầng điều khiển (`utils/cache.js`):

### 9.1. Danh mục Endpoint được Cache
- **Dashboards & Thống kê nặng**:
  - `GET /tasks/dashboard`, `GET /tasks/analytics` (TTL: 60 giây).
  - `GET /habits/dashboard` (TTL: 60 giây), `GET /habits/:id/statistics` (TTL: 120 giây).
  - `GET /expenses/dashboard` (TTL: 120 giây), `GET /expenses/category-statistics` (TTL: 120 giây).
- **Danh sách & Chi tiết**:
  - `GET /tasks`, `GET /tasks/:id` (TTL: 60 giây).
  - `GET /habits`, `GET /habits/:id` (TTL: 60 giây).
  - `GET /expenses`, `GET /expenses/:id` (TTL: 60 giây).
  - `GET /categories`, `GET /categories/:id` (TTL: 300 giây - 5 phút).
  - `GET /notes`, `GET /notes/:id` (TTL: 60 giây).
  - `GET /note-folders`, `GET /note-folders/:id` (TTL: 120 giây).
  - `GET /notifications` (TTL: 30 giây).

### 9.2. Cache Invalidation (Tự động xóa Cache khi có thay đổi)
- Mỗi khi người dùng thực hiện thao tác làm thay đổi dữ liệu (`POST`, `PUT`, `PATCH`, `DELETE`, `restore`, `checkin`, `pin`, `archive`):
- Hệ thống tự động quét và xóa sạch toàn bộ các key cache liên quan của user đó theo pattern (ví dụ: `tasks:<userId>:*`, `expenses:<userId>:*`).
- Đảm bảo dữ liệu phản hồi luôn chính xác tuyệt đối (Zero Stale Data).

### 9.3. Graceful Fallback (Không phụ thuộc cứng)
- Khi chạy ở môi trường phát triển cục bộ hoặc khi Redis tạm thời mất kết nối, hệ thống sẽ tự động bypass cache và truy vấn trực tiếp vào MongoDB. Ứng dụng không bao giờ bị dừng hoặc báo lỗi 500 do sự cố bộ nhớ đệm.

---

## 10. DANH MỤC MÃ PHẢN HỒI & CHUẨN HÓA API (API STANDARDS)

Hệ thống trả về định dạng JSON chuẩn mực đồng nhất cho tất cả các endpoints:

### Cấu trúc phản hồi thành công:
```json
{
  "success": true,
  "message": "Mô tả kết quả thực hiện thành công.",
  "data": { ... },
  "pagination": {
    "total": 100,
    "page": 1,
    "limit": 20,
    "pages": 5
  }
}
```

### Cấu trúc phản hồi lỗi:
```json
{
  "success": false,
  "message": "Mô tả chi tiết nguyên nhân lỗi xảy ra.",
  "error": "Chi tiết lỗi kỹ thuật nếu có"
}
```

### Quy ước HTTP Status Codes:
- `200 OK`: Truy vấn, cập nhật hoặc xóa dữ liệu thành công.
- `201 Created`: Khởi tạo tài nguyên mới thành công.
- `400 Bad Request`: Thiếu thông tin đầu vào, sai định dạng dữ liệu, hoặc vi phạm điều kiện logic nghiệp vụ (ví dụ: chưa xóa mềm mà đòi xóa vĩnh viễn).
- `401 Unauthorized`: Chưa truyền JWT Token hoặc Token không hợp lệ / hết hạn.
- `404 Not Found`: Không tìm thấy tài nguyên tương ứng hoặc tài nguyên thuộc sở hữu của người dùng khác.
- `409 Conflict`: Xung đột dữ liệu (ví dụ: tạo danh mục / thư mục bị trùng tên đã có).
- `500 Internal Server Error`: Lỗi phát sinh từ phía máy chủ.

---
*Tài liệu được cập nhật tự động đồng bộ với mã nguồn LifeOS Backend.*
