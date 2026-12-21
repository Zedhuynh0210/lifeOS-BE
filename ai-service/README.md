# LifeOS Python AI Service (`ai-service/`)

Dịch vụ AI tách riêng bằng **Python + FastAPI**, phục vụ:
- **Giai đoạn 3.4:** Phân tích chi tiết Task họp nhóm theo mô hình **Hybrid** (tự train ML bằng `scikit-learn` dự đoán `priority` / `estimatedHours` / `category` + kết hợp **Gemini API** sinh mô tả & `subtasks`).
- **Giai đoạn 5 (sắp tới):** Điểm danh quét mặt AI qua camera (`/ai/face/*`).

## 1. Giải thích cấu trúc thư mục (dành cho người mới làm quen Python)
- `main.py`: File chạy chính (giống `app.js` bên Node.js), khai báo các route `/health`, `/ai/analyze-task`, `/ai/retrain`.
- `requirements.txt`: Danh sách thư viện cần cài (giống `package.json`).
- `training/dataset_tasks.json`: Tập dữ liệu mẫu dùng để huấn luyện AI (bạn có thể thêm dòng mới vào đây rồi chạy train lại).
- `training/train_task_model.py`: Script huấn luyện 3 model ML (`priority`, `hours`, `category`) và lưu ra `artifacts/task_analyzer_models.joblib`.
- `services/task_analyzer.py`: Logic gọi model đã train + gọi Gemini API (có sẵn fallback nếu chưa có `GEMINI_API_KEY`).

## 2. Cách chạy ở máy cá nhân (Windows PowerShell)
1. Cài **Python 3.11+** từ https://www.python.org/downloads/ *(nhớ tick ô **Add Python to PATH** lúc cài)*.
2. Mở terminal tại thư mục `ai-service/`:
```powershell
cd "d:\Personal Dashboard\lifeOs\ai-service"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```
3. Chạy huấn luyện model ML (mất ~2 giây):
```powershell
python training/train_task_model.py
```
4. Khởi động Python AI Server (cổng `8000`):
```powershell
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```
5. Kiểm tra Swagger của Python AI Service tại: `http://localhost:8000/docs`.

## 3. Kết nối từ Node.js BE (`.env` ở thư mục gốc)
```env
AI_SERVICE_URL=http://localhost:8000
AI_SERVICE_KEY=lifeos_ai_secret_2026
```

## 4. Deploy lên Render (Web Service Python riêng)
- **Root Directory:** `ai-service`
- **Build Command:** `pip install -r requirements.txt && python training/train_task_model.py`
- **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
- Gắn biến môi trường `AI_SERVICE_KEY` và `GEMINI_API_KEY` (tùy chọn), sau đó copy URL Render của Python AI Service dán vào `AI_SERVICE_URL` trên Node.js BE.
