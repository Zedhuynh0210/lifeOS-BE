# LifeOS Python AI Service (`ai-service/`)

Dịch vụ AI tách riêng bằng **Python 3.12 + FastAPI**, phục vụ cho LifeOS Backend:
- **Giai đoạn 3.4 — Phân tích Task (Hybrid ML + LLM):** kết hợp model Machine Learning tự train bằng `scikit-learn` (dự đoán `priority`, `estimatedHours`, `category`) + **Google Gemini (`gemini-3.5-flash-lite`, có retry 503 & fallback đa model)** để sinh mô tả chi tiết, checklist `subtasks` và `risksAndTips`.
- **Giai đoạn 5 — AI Điểm danh khuôn mặt (`OpenCV` 4.x):** phát hiện khuôn mặt bằng Haar Cascade + trích xuất vector đặc trưng 256 chiều (so khớp cosine similarity) chạy siêu nhẹ trên CPU / Render Free Tier (512 MB RAM).

## 1. Cấu trúc thư mục
- `main.py`: Ứng dụng FastAPI chính với các endpoint:
  - `GET /health` (trả về trạng thái server, `pythonVersion`, `cv2Version`, `geminiConfigured`, `faceServiceReady`)
  - `POST /ai/analyze-task` (phân tích chi tiết task cuộc họp hoặc task cá nhân)
  - `POST /ai/retrain` (huấn luyện lại model ML từ `dataset_tasks.json`)
  - `POST /ai/face/extract` (phát hiện mặt & trích xuất vector 256 chiều khi đăng ký hồ sơ)
  - `POST /ai/face/verify` (kiểm tra có mặt & đối chiếu chính chủ trong phòng họp)
- `requirements.txt`: Danh sách thư viện Python (`fastapi`, `uvicorn`, `scikit-learn`, `httpx`, `numpy`, `opencv-python-headless<5.0.0`).
- `.python-version`: Chốt phiên bản Python `3.12.8`.
- `training/dataset_tasks.json`: Tập dữ liệu mẫu huấn luyện model phân tích task.
- `training/train_task_model.py`: Script huấn luyện 3 model ML (`priority`, `hours`, `category`) lưu ra `artifacts/task_analyzer_models.joblib`.
- `services/task_analyzer.py`: Logic chạy Hybrid ML + Gemini API (có fallback offline khi chưa có `GEMINI_API_KEY`).
- `services/face_attendance.py`: Logic xử lý ảnh OpenCV, phát hiện khuôn mặt và so khớp vector khuôn mặt.

## 2. Cách chạy ở máy cá nhân (Windows PowerShell)
1. Cài **Python 3.12** từ https://www.python.org/downloads/ *(tick **Add Python to PATH** lúc cài)*.
2. Mở terminal tại thư mục `ai-service/`:
```powershell
cd "d:\Personal Dashboard\lifeOs\ai-service"
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```
   Tạo `AI_SERVICE_KEY` bằng lệnh dưới đây rồi điền vào `.env` (bắt buộc, thiếu thì service không khởi động):
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
3. Chạy huấn luyện model ML (mất ~2 giây):
```powershell
python training/train_task_model.py
```
4. Khởi động Python AI Server (cổng `8000`):
```powershell
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```
5. Kiểm tra Swagger riêng của Python AI Service tại: `http://localhost:8000/docs` và `http://localhost:8000/health`.

## 3. Kết nối từ Node.js BE (`.env` ở thư mục gốc)
```env
AI_SERVICE_URL=http://localhost:8000
AI_SERVICE_KEY=<cùng giá trị với ai-service/.env>
```

## 4. Deploy lên Render (Web Service Python riêng)
- **Root Directory:** `ai-service`
- **Build Command:** `pip install -r requirements.txt && python training/train_task_model.py`
- **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
- **Environment Variables:**
  - `PYTHON_VERSION` = `3.12.8`
  - `AI_SERVICE_KEY` = *(bắt buộc: chuỗi ngẫu nhiên, phải trùng với biến cùng tên trên service Node.js BE)*
  - `GEMINI_API_KEY` = *(key miễn phí từ Google AI Studio — tùy chọn)*
  - `GEMINI_MODEL` = `gemini-3.5-flash-lite`
- Copy URL Render của Python AI Service dán vào biến `AI_SERVICE_URL` trên service Node.js BE.
