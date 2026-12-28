"""
LifeOS Python AI Service (FastAPI)
- Flow 3.4: Hybrid Task Analysis (Trained scikit-learn ML + Gemini API)
- Ready for Phase 5: AI Face Attendance (/ai/face/*)
"""

import hmac
import os
from contextlib import asynccontextmanager
from typing import List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from services.task_analyzer import analyze_meeting_task, load_or_train_models, reload_models
from services.face_attendance import (
    extract_face_descriptor,
    get_face_service_diagnostics,
    verify_face_frame
)

load_dotenv()

# Former sample value. It is public in the git history, so it must never be accepted.
LEAKED_SAMPLE_KEY = "lifeos_ai_secret_2026"


def get_service_key() -> str:
    key = os.getenv("AI_SERVICE_KEY", "").strip()
    if not key:
        raise RuntimeError("AI_SERVICE_KEY environment variable is required. Refusing to start without it.")
    if key == LEAKED_SAMPLE_KEY:
        raise RuntimeError("AI_SERVICE_KEY is set to the old public sample value. Please generate a new random key.")
    return key


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_service_key()  # Fail at startup if the key is missing or unsafe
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
    provided = (x_ai_service_key or "").encode("utf-8")
    if not hmac.compare_digest(provided, get_service_key().encode("utf-8")):
        raise HTTPException(status_code=401, detail="Invalid x-ai-service-key")


class AnalyzeTaskRequest(BaseModel):
    meetingTitle: Optional[str] = ""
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
        "geminiConfigured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        **get_face_service_diagnostics()
    }


class ExtractFaceRequest(BaseModel):
    imageBase64: str = Field(..., min_length=20)


class VerifyFaceRequest(BaseModel):
    imageBase64: str = Field(..., min_length=20)
    referenceDescriptor: Optional[List[float]] = None
    threshold: Optional[float] = 0.78


@app.post("/ai/face/extract")
async def extract_face_endpoint(
    body: ExtractFaceRequest,
    x_ai_service_key: Optional[str] = Header(default=None)
):
    verify_service_key(x_ai_service_key)
    result = extract_face_descriptor(body.imageBase64)
    return {
        "success": True,
        "data": result
    }


@app.post("/ai/face/verify")
async def verify_face_endpoint(
    body: VerifyFaceRequest,
    x_ai_service_key: Optional[str] = Header(default=None)
):
    verify_service_key(x_ai_service_key)
    result = verify_face_frame(
        image_base64=body.imageBase64,
        reference_descriptor=body.referenceDescriptor,
        threshold=float(body.threshold or 0.78)
    )
    return {
        "success": True,
        "data": result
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
