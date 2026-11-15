# LifeOS Backend API

Hệ thống Backend API cho ứng dụng quản lý cá nhân LifeOS (Personal Dashboard), được xây dựng trên nền tảng **Node.js**, **Express**, và **MongoDB (Mongoose)**. Dự án được cấu hình đầy đủ tài liệu API trực quan với **Swagger / OpenAPI**.

---

## 🚀 Các Tính Năng Hiện Tại

### 1. Xác thực & Người dùng (Authentication)
- Đăng ký (`POST /users/register`) và Đăng nhập (`POST /users/login`).
- Middleware xác thực Token (`authenticateToken`) bảo mật toàn bộ các tài nguyên cá nhân.

### 2. Quản lý Thói quen (Habits) & Đồng bộ
- **CRUD Habits & Habit Logs**: Khởi tạo, cập nhật, xóa thói quen và chấm công thói quen hàng ngày.
- **Habit Dashboard (`GET /habits/dashboard`)**:
  - Tính toán số liệu thống kê trong ngày, chuỗi hoàn thành tốt nhất (Best Streak) và chuỗi hiện tại (Current Streak).
  - Lịch sử tiến trình tuần qua và các lượt kiểm tra gần nhất.
- **Tự động hóa thông báo lúc 22h**:
  - Cron scheduler quét lúc 22:00 hàng ngày (giờ Việt Nam) tìm các habits chưa hoàn thành.
  - Gửi thông báo đẩy lên ứng dụng và đồng thời gửi email tóm tắt tiến trình qua **Gmail SMTP (Nodemailer)**.
- **Cảnh báo mất Streak**:
  - Cron scheduler chạy lúc 00:05 hàng ngày. Nếu phát hiện người dùng bị đứt chuỗi (Streak về 0), hệ thống sẽ gửi email khuyến khích động viên.

### 3. Quản lý Nhiệm vụ (Tasks)
- **CRUD Tasks**: Tạo, xem, cập nhật, xóa nhiệm vụ kèm độ ưu tiên, hạn chót (deadline).
- **Task Dashboard (`GET /tasks/dashboard`)**:
  - Thống kê trạng thái (To-Do, In Progress, Completed) và kiểm tra quá hạn (Overdue).
  - Thống kê theo mức độ ưu tiên (Priority Breakdown).
  - Danh sách nhiệm vụ sắp tới và lịch sử hoàn thành trong tuần.
- **Tự động nhắc nhở 3 ngày trước deadline**:
  - Cron scheduler quét lúc **8:00 sáng hàng ngày** (giờ Việt Nam) tìm các tasks chưa hoàn thành có hạn chót trong vòng 3 ngày tới.
  - Tự động gửi thông báo đẩy (Web) lưu trong CSDL và gửi email cảnh báo sớm qua **Gmail SMTP (Nodemailer)**.

### 4. Ghi chú (Notes) & Thư mục (NoteFolders)
- **Quản lý Thư mục (NoteFolders)**:
  - CRUD Thư mục ghi chú kèm mã màu sắc.
  - Kiểm tra tránh trùng tên thư mục đối với từng người dùng (không phân biệt chữ hoa/thường).
  - **Cơ chế xóa an toàn**: Khi xóa thư mục, tất cả ghi chú thuộc thư mục đó được tự động chuyển về trạng thái chưa phân loại (`folderId: null`) thay vì bị xóa mất.
- **Quản lý Ghi chú (Notes)**:
  - CRUD Ghi chú hỗ trợ phân trang (Pagination), tìm kiếm từ khóa (`search`), lọc theo nhãn (`tags`), lọc theo thư mục (`folderId`), và lọc ghi chú đã lưu trữ.
  - Sắp xếp thông minh: Ghi chú được ghim (`isPinned`) hiển thị trước, tiếp theo là thời gian cập nhật mới nhất.
  - **Đính kèm Tệp tin (Attachments)**: Tải lên đa định dạng tệp tin (ảnh, tài liệu, PDF, ZIP...), tự động lưu trữ đám mây qua **Cloudinary** (hoặc fallback lưu cục bộ trên server). Dọn dẹp tệp tin trên ổ đĩa khi ghi chú bị xóa.
  - **Ghim nhanh (`PATCH /notes/:id/pin`)**: Đảo trạng thái hoặc ghim/bỏ ghim ghi chú.
  - **Lưu trữ mềm (`PATCH /notes/:id/archive`)**: Lưu trữ ghi chú để ẩn khỏi danh sách chính mà không xóa dữ liệu.

### 5. Quản lý Tài chính (Expenses & Categories)
- **Danh mục tài chính (Categories)**:
  - CRUD danh mục thu nhập/chi tiêu (`INCOME`/`EXPENSE`) của người dùng kèm biểu tượng (icon) và màu sắc.
  - Đảm bảo tính duy nhất: Kiểm tra chống trùng tên danh mục cùng loại của từng người dùng.
  - **Ràng buộc an toàn**: Ngăn chặn xóa danh mục nếu đang có khoản giao dịch thu chi tham chiếu đến danh mục đó.
- **Thu chi tài chính (Expenses)**:
  - CRUD các khoản giao dịch thu chi, liên kết khóa ngoại chặt chẽ qua `categoryId`.
  - API lấy danh sách (`GET /expenses`) hỗ trợ phân trang, tìm kiếm theo ghi chú, lọc theo loại, lọc theo danh mục và lọc theo khoảng thời gian giao dịch (`startDate` & `endDate`).
- **Dashboard & Báo cáo thống kê tài chính**:
  - **Finance Dashboard (`GET /expenses/dashboard`)**: Tổng thu nhập, tổng chi tiêu, số dư trong tháng hiện tại; danh sách 5 giao dịch gần nhất; biểu đồ tiến trình thu chi 7 ngày qua.
  - **Thống kê danh mục (`GET /expenses/category-statistics`)**: Nhóm chi tiêu/thu nhập theo danh mục, tính tổng số tiền và tỷ lệ phần trăm phân bổ (`percentage`) phục vụ hiển thị biểu đồ tròn.

### 6. Thông báo (Notifications)
- **Notifications API**:
  - Lấy danh sách thông báo của người dùng (`GET /notifications`), đánh dấu đã đọc (`PUT /notifications/:id/read`, `PUT /notifications/read-all`).
  - **Cảnh báo công việc chưa hoàn thành (`GET /notifications/uncompleted-tasks`)**: Lấy danh sách nhiệm vụ (`status != DONE`) hoặc các công việc con (subtasks) chưa hoàn thành, kèm tổng hợp số liệu (tổng uncompleted, overdue, phân trang, flat list subtasks).
  - **Cảnh báo thói quen chưa hoàn thành (`GET /notifications/uncompleted-habits`)**: Lấy danh sách thói quen hàng ngày chưa được check-in trong ngày.

---

## 🛠️ Yêu cầu Hệ thống & Cài đặt

1. **Yêu cầu**:
   - Node.js (v16 trở lên)
   - MongoDB (Local hoặc Atlas)

2. **Cài đặt dependencies**:
   ```bash
   npm install
   ```

3. **Cấu hình môi trường (`.env`)**:
   Tạo file `.env` tại thư mục gốc với các tham số:
   ```env
   PORT=5000
   MONGODB_URI=mongodb://127.0.0.1:27017/lifeos
   JWT_SECRET=your_jwt_secret_key
   BREVO_API_KEY=your_brevo_api_key
   BREVO_SENDER_EMAIL=your_brevo_sender_email
   BREVO_SENDER_NAME=LifeOS
   CLOUDINARY_CLOUD_NAME=your_cloud_name
   CLOUDINARY_API_KEY=your_cloudinary_api_key
   CLOUDINARY_API_SECRET=your_cloudinary_secret
   ```

4. **Khởi chạy ứng dụng**:
   - Chạy ở chế độ phát triển:
     ```bash
     npm start
     ```
   - Chạy môi trường Production:
     ```bash
     npm start
     ```

### 7. Cơ Chế Xóa Mềm & Xóa Vĩnh Viễn (Soft Delete & Permanent Delete)
Toàn bộ các model trong hệ thống (`Task`, `Category`, `Expense`, `Habit`, `Note`, `NoteFolder`, `Notification`) đều hỗ trợ cơ chế xóa mềm và xóa vĩnh viễn chuẩn mực:
- **Xóa mềm (Soft Delete) qua `DELETE /<resources>/:id`**:
  - Chuyển `status` sang `'DELETED'` và lưu thời điểm xóa vào `deletedAt`.
  - Dữ liệu bị xóa mềm sẽ tự động được ẩn khỏi các API danh sách `GET` thông thường, dashboards, thống kê, và scheduler thông báo.
  - Người dùng có thể xem lại dữ liệu đã xóa mềm bằng cách truyền query `?status=DELETED`.
- **Khôi phục dữ liệu (Restore) qua `PATCH /<resources>/:id/restore`**:
  - Khôi phục dữ liệu đã xóa mềm trở lại trạng thái hoạt động (`ACTIVE` hoặc `TODO`).
- **Xóa vĩnh viễn (Permanent / Hard Delete) qua `DELETE /<resources>/:id/permanent`** (hoặc `DELETE /<resources>/:id?permanent=true`):
  - Chỉ cho phép xóa vĩnh viễn khi item đã ở trạng thái xóa mềm (`status: 'DELETED'`). Nếu item chưa ở trạng thái xóa mềm, hệ thống sẽ trả về lỗi `400 Bad Request`.
  - Xóa hoàn toàn bản ghi khỏi MongoDB và tự động thu hồi tài nguyên liên quan (dọn dẹp file ảnh icon/đính kèm trên server, dọn dẹp habit logs, gỡ liên kết note folders).

### 8. Tăng Tốc Độ API Bằng Bộ Nhớ Đệm Redis (Redis Caching)
Hệ thống tích hợp **Redis (Render Key Value)** qua thư viện `ioredis`:
- **Cache Hit / Miss thông minh**: Tự động lưu cache cho các endpoint đọc nặng như Dashboard (`/tasks/dashboard`, `/habits/dashboard`, `/expenses/dashboard`), thống kê danh mục, danh sách item có phân trang và bộ lọc.
- **Tự động làm mới (Cache Invalidation)**: Khi có bất kỳ thao tác ghi nào (`POST`, `PUT`, `PATCH`, `DELETE`, `restore`), toàn bộ cache liên quan của người dùng đó sẽ tự động bị xóa để dữ liệu luôn nhất quán (consistent).
- **Graceful Fallback**: Nếu Redis không khả dụng hoặc chạy ở môi trường phát triển cục bộ mà không có Redis, hệ thống tự động bypass cache và truy vấn trực tiếp vào MongoDB mà không gián đoạn dịch vụ.

---

## 📘 Tài liệu API (Swagger UI)
Sau khi khởi chạy ứng dụng, bạn có thể truy cập tài liệu API trực quan tại:
```
http://localhost:5000/api-docs
```
Tài liệu cung cấp đầy đủ thông số đầu vào, đầu ra, Swagger Schemas và cho phép chạy thử nghiệm trực tiếp các API.
