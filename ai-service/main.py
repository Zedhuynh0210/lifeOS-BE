"""
LifeOS Python AI Service (FastAPI)
- Flow 3.4: Hybrid Task Analysis (Trained scikit-learn ML + Gemini API)
- Ready for Phase 5: AI Face Attendance (/ai/face/*)
"""

import os
from contextlib import asynccontextmanager
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from services.task_analyzer import analyze_meeting_task, load_or_train_models, reload_models

load_dotenv()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Ensure trained ML model bundle is loaded (auto-trains on first boot if missing)
    load_or_train_models()
    yield


app = FastAPI(
    title="LifeOS AI Service",
    version="1.0.0",
    description="Python FastAPI AI microservice for LifeOS (Task Analysis ML + future Face Attendance)",
    lifespan=lifespan
)


def verify_service_key(x_ai_service_key: Optional[str]) -> None:
    expected = os.getenv("AI_SERVICE_KEY", "").strip()
    if expected and x_ai_service_key != expected:
        raise HTTPException(status_code=401, detail="Invalid x-ai-service-key")


class AnalyzeTaskRequest(BaseModel):
    meetingTitle: str = Field(..., min_length=1)
    meetingAgenda: Optional[str] = ""
    taskTitle: str = Field(..., min_length=1)
    rawRequirement: Optional[str] = ""
    assigneeName: Optional[str] = ""
    deadline: Optional[str] = None
    language: Optional[str] = "vi"


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "lifeos-ai-service",
        "geminiConfigured": bool(os.getenv("GEMINI_API_KEY", "").strip())
    }


@app.post("/ai/analyze-task")
async def analyze_task_endpoint(
    body: AnalyzeTaskRequest,
    x_ai_service_key: Optional[str] = Header(default=None)
):
    verify_service_key(x_ai_service_key)
    result = await analyze_meeting_task(body.model_dump())
    return {
        "success": True,
        "data": result
    }


@app.post("/ai/retrain")
def retrain_endpoint(x_ai_service_key: Optional[str] = Header(default=None)):
    verify_service_key(x_ai_service_key)
    stats = reload_models()
    return {
        "success": True,
        "message": "ML task models retrained successfully.",
        "data": stats
    }
