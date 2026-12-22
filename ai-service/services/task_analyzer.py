"""
Hybrid Task Analyzer:
- Lớp 1 (Local ML Model tự train bằng scikit-learn): Dự đoán nhanh priority, estimatedHours, category.
- Lớp 2 (Gemini API nếu có GEMINI_API_KEY): Sinh mô tả chi tiết, danh sách subtasks từng bước và risksAndTips.
- Fallback thông minh: Nếu chưa có GEMINI_API_KEY, vẫn kết hợp dự đoán ML + template chi tiết theo category.
"""

import asyncio
import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
import joblib

from training.train_task_model import MODEL_BUNDLE_PATH, train_and_save

_MODEL_BUNDLE: Optional[Dict[str, Any]] = None

CATEGORY_SUBTASKS_VI = {
    "BACKEND": [
        "Rà soát yêu cầu nghiệp vụ, thiết kế schema dữ liệu và hợp đồng API",
        "Triển khai logic controller, validate đầu vào và xử lý lỗi biên",
        "Gắn middleware xác thực/phân quyền và cập nhật tài liệu Swagger",
        "Kiểm thử endpoint trên Swagger/Postman và chạy unit/smoke test"
    ],
    "FRONTEND": [
        "Phân tích luồng người dùng và dựng bố cục giao diện (UI components)",
        "Kết nối API từ backend, xử lý trạng thái loading và thông báo lỗi",
        "Cập nhật đồng bộ realtime (Socket.IO) và tối ưu hiển thị responsive",
        "Kiểm tra chéo các luồng thao tác thực tế trước khi bàn giao"
    ],
    "DESIGN": [
        "Thu thập yêu cầu từ cuộc họp và phác thảo luồng màn hình chính",
        "Thiết kế wireframe và bố cục chi tiết theo hệ thống màu hiện tại",
        "Review bản thiết kế cùng nhóm và tinh chỉnh các trạng thái tương tác",
        "Bàn giao thông số thiết kế và tài nguyên cho đội phát triển"
    ],
    "TESTING": [
        "Lập danh sách test case gồm luồng chính và các trường hợp ngoại lệ",
        "Thực hiện kiểm thử chức năng, phân quyền và dữ liệu đầu vào",
        "Ghi nhận bug (nếu có), phối hợp tái kiểm tra sau khi sửa lỗi",
        "Tổng hợp báo cáo kết quả kiểm thử gửi lại Host"
    ],
    "DEVOPS": [
        "Kiểm tra cấu hình môi trường, biến bảo mật và quyền truy cập dịch vụ",
        "Thiết lập quy trình build/deploy tự động và kiểm tra health check",
        "Theo dõi log sau khi triển khai và xác nhận dịch vụ hoạt động ổn định"
    ],
    "AI": [
        "Chuẩn bị và làm sạch dữ liệu đầu vào cho bài toán AI",
        "Xây dựng hoặc tinh chỉnh mô hình/prompt và kiểm thử độ chính xác",
        "Tích hợp API AI vào hệ thống chính kèm cơ chế xử lý lỗi/fallback",
        "Đánh giá tốc độ phản hồi và tài nguyên sử dụng thực tế"
    ],
    "GENERAL": [
        "Làm rõ phạm vi công việc và các đầu mục cần bàn giao",
        "Triển khai thực hiện từng phần theo thứ tự ưu tiên",
        "Tự rà soát chất lượng kết quả và cập nhật tiến độ trên Kanban",
        "Bàn giao kết quả và báo cáo tổng kết cho Host"
    ]
}

CATEGORY_TIPS_VI = {
    "BACKEND": [
        "Luôn validate dữ liệu đầu vào và xử lý đầy đủ mã lỗi 400/401/403/404.",
        "Nhớ xóa cache liên quan sau khi thay đổi dữ liệu trong MongoDB."
    ],
    "FRONTEND": [
        "Xử lý đầy đủ trạng thái loading, empty state và lỗi mạng để tránh vỡ giao diện.",
        "Tránh gọi trùng API khi component re-render hoặc khi nhiều request chạy song song."
    ],
    "AI": [
        "Luôn ép định dạng output JSON rõ ràng và có cơ chế fallback nếu model phản hồi chậm.",
        "Theo dõi giới hạn rate-limit và thời gian timeout khi gọi API AI."
    ],
    "GENERAL": [
        "Chia nhỏ công việc thành các bước dưới 2 giờ để dễ theo dõi tiến độ.",
        "Cập nhật trạng thái task trên Kanban ngay khi có vướng mắc để Host hỗ trợ kịp thời."
    ]
}


def load_or_train_models() -> Dict[str, Any]:
    global _MODEL_BUNDLE
    if _MODEL_BUNDLE is not None:
        return _MODEL_BUNDLE

    if not Path(MODEL_BUNDLE_PATH).exists():
        train_and_save()

    _MODEL_BUNDLE = joblib.load(MODEL_BUNDLE_PATH)
    return _MODEL_BUNDLE


def reload_models() -> Dict[str, Any]:
    global _MODEL_BUNDLE
    stats = train_and_save()
    _MODEL_BUNDLE = joblib.load(MODEL_BUNDLE_PATH)
    return stats


def predict_with_local_ml(text: str) -> Dict[str, Any]:
    bundle = load_or_train_models()
    priority = str(bundle["priority_model"].predict([text])[0]).upper()
    raw_hours = float(bundle["hours_model"].predict([text])[0])
    estimated_hours = round(max(1.0, min(40.0, raw_hours)), 1)
    category = str(bundle["category_model"].predict([text])[0]).upper()

    return {
        "suggestedPriority": priority if priority in ("LOW", "MEDIUM", "HIGH") else "MEDIUM",
        "estimatedHours": estimated_hours,
        "category": category
    }


async def call_gemini_for_breakdown(
    meeting_title: str,
    meeting_agenda: str,
    task_title: str,
    raw_requirement: str,
    assignee_name: str,
    deadline: Optional[str],
    ml_prediction: Dict[str, Any],
    language: str = "vi"
) -> Optional[Dict[str, Any]]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None

    primary_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    candidate_models = list(dict.fromkeys([
        primary_model,
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-2.5-flash-lite"
    ]))
    lang_instruction = "Vietnamese (Tiếng Việt)" if language == "vi" else "English"

    context_label = f'Meeting Title: {meeting_title}' if meeting_title else 'Context: Personal Task (Standalone)'
    prompt = f"""
You are a senior technical project manager assisting a user in LifeOS.
Analyze the following task and return a strict JSON object in {lang_instruction}.

{context_label}
Meeting Agenda: {meeting_agenda or "N/A"}
Assignee: {assignee_name or "User"}
Task Title: {task_title}
Task Requirement / Notes: {raw_requirement or task_title}
Deadline: {deadline or "Not specified"}
Local ML Estimate Hint: priority={ml_prediction['suggestedPriority']}, estimatedHours={ml_prediction['estimatedHours']}, category={ml_prediction['category']}

Return ONLY valid JSON with this exact schema:
{{
  "summary": "1-2 sentence concise goal summary",
  "detailedDescription": "Clear, actionable description with acceptance criteria",
  "suggestedPriority": "LOW" | "MEDIUM" | "HIGH",
  "estimatedHours": <positive number>,
  "subtasks": [
    {{ "title": "Concrete actionable step 1" }},
    {{ "title": "Concrete actionable step 2" }}
  ],
  "risksAndTips": [
    "Practical tip or pitfall to watch out for"
  ]
}}
Generate between 4 and 6 concrete subtasks and 2 to 3 risksAndTips.
""".strip()

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.3,
            "responseMimeType": "application/json"
        }
    }

    async with httpx.AsyncClient(timeout=20.0) as client:
        for model_name in candidate_models:
            endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
            for attempt in range(2):
                try:
                    resp = await client.post(endpoint, json=payload)
                    if resp.status_code == 200:
                        data = resp.json()
                        text_out = data["candidates"][0]["content"]["parts"][0]["text"]
                        parsed = json.loads(text_out)
                        parsed["model"] = f"hybrid-ml+{model_name}"
                        return parsed

                    print(f"[LifeOS AI] Gemini API returned {resp.status_code} (model={model_name}, attempt={attempt + 1}): {resp.text[:250]}")
                    if resp.status_code in (429, 503) and attempt == 0:
                        await asyncio.sleep(1.2)
                        continue
                    break
                except Exception as exc:
                    print(f"[LifeOS AI] Gemini API exception (model={model_name}, attempt={attempt + 1}): {exc}")
                    break

    return None


async def analyze_meeting_task(req_data: Dict[str, Any]) -> Dict[str, Any]:
    meeting_title = req_data.get("meetingTitle", "")
    meeting_agenda = req_data.get("meetingAgenda", "")
    task_title = req_data.get("taskTitle", "")
    raw_requirement = req_data.get("rawRequirement", "")
    assignee_name = req_data.get("assigneeName", "")
    deadline = req_data.get("deadline")
    language = (req_data.get("language") or "vi").lower()

    combined_text = f"{task_title}. {raw_requirement}. {meeting_title}".strip()
    ml_pred = predict_with_local_ml(combined_text)

    # Try Gemini enhancement first (Hybrid ML + LLM)
    gemini_result = await call_gemini_for_breakdown(
        meeting_title=meeting_title,
        meeting_agenda=meeting_agenda,
        task_title=task_title,
        raw_requirement=raw_requirement,
        assignee_name=assignee_name,
        deadline=deadline,
        ml_prediction=ml_pred,
        language=language
    )

    if gemini_result:
        priority = str(gemini_result.get("suggestedPriority", ml_pred["suggestedPriority"])).upper()
        if priority not in ("LOW", "MEDIUM", "HIGH"):
            priority = ml_pred["suggestedPriority"]

        subtasks_raw = gemini_result.get("subtasks") or []
        subtasks: List[Dict[str, str]] = [
            {"title": str(s.get("title", "")).strip()}
            for s in subtasks_raw
            if isinstance(s, dict) and str(s.get("title", "")).strip()
        ]

        return {
            "summary": str(gemini_result.get("summary", "")).strip(),
            "detailedDescription": str(gemini_result.get("detailedDescription", "")).strip(),
            "suggestedPriority": priority,
            "estimatedHours": float(gemini_result.get("estimatedHours") or ml_pred["estimatedHours"]),
            "category": ml_pred["category"],
            "subtasks": subtasks,
            "risksAndTips": [str(t).strip() for t in (gemini_result.get("risksAndTips") or []) if str(t).strip()],
            "model": gemini_result.get("model", "hybrid-ml+gemini")
        }

    # Offline / No-Gemini fallback powered by trained scikit-learn ML model
    category = ml_pred["category"]
    default_steps = CATEGORY_SUBTASKS_VI.get(category, CATEGORY_SUBTASKS_VI["GENERAL"])
    default_tips = CATEGORY_TIPS_VI.get(category, CATEGORY_TIPS_VI["GENERAL"])

    req_note = raw_requirement or task_title
    if meeting_title:
        summary = f"Hoàn thành đầu việc \"{task_title}\" (nhóm {category}) thuộc cuộc họp \"{meeting_title}\"."
    else:
        summary = f"Hoàn thành đầu việc cá nhân \"{task_title}\" (nhóm {category})."
    detailed_desc = (
        f"Mục tiêu: {req_note}\n"
        f"- Người phụ trách: {assignee_name or 'Thành viên'}\n"
        f"- Nhóm công việc (ML phân loại): {category}\n"
        f"- Thời lượng dự kiến (ML ước lượng): ~{ml_pred['estimatedHours']} giờ"
    )

    return {
        "summary": summary,
        "detailedDescription": detailed_desc,
        "suggestedPriority": ml_pred["suggestedPriority"],
        "estimatedHours": ml_pred["estimatedHours"],
        "category": category,
        "subtasks": [{"title": step} for step in default_steps],
        "risksAndTips": default_tips,
        "model": "scikit-learn-local-ml"
    }
