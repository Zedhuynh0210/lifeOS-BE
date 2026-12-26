"""
Phase 5: Lightweight AI Face Attendance Service (OpenCV Haar Cascade + Spatial Gradient Descriptor)
- Designed to run smoothly on Render Free Tier (512MB RAM, CPU-only, Python 3.11-3.14).
- Supports:
  1. Extracting a normalized 256-dim face descriptor for profile registration (/ai/face/extract)
  2. Verifying live meeting webcam frames for presence + identity matching (/ai/face/verify)
"""

import base64
import sys
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

cv2: Any = None
_CV2_IMPORT_ERROR: Optional[str] = None
try:
    import cv2 as _cv2  # type: ignore[import-not-found]
    cv2 = _cv2
except Exception as exc:
    cv2 = None
    _CV2_IMPORT_ERROR = f"{type(exc).__name__}: {exc}"

_FACE_CASCADE = None
_CASCADE_ERROR: Optional[str] = None


def _get_face_cascade():
    global _FACE_CASCADE, _CASCADE_ERROR
    if cv2 is None:
        _CASCADE_ERROR = _CV2_IMPORT_ERROR or "cv2 is not installed"
        return None
    if not hasattr(cv2, "CascadeClassifier") or not hasattr(cv2, "imdecode"):
        _CASCADE_ERROR = f"cv2 loaded from {getattr(cv2, '__file__', 'unknown')} but missing CascadeClassifier/imdecode"
        return None
    if _FACE_CASCADE is None:
        haarcascades_dir = getattr(getattr(cv2, "data", None), "haarcascades", "")
        if not haarcascades_dir:
            _CASCADE_ERROR = "cv2.data.haarcascades path is empty"
            return None
        cascade_path = haarcascades_dir + "haarcascade_frontalface_default.xml"
        cascade = cv2.CascadeClassifier(cascade_path)
        if cascade.empty():
            _CASCADE_ERROR = f"CascadeClassifier failed to load {cascade_path}"
            return None
        _FACE_CASCADE = cascade
        _CASCADE_ERROR = None
    return _FACE_CASCADE


def is_face_service_ready() -> bool:
    return _get_face_cascade() is not None


def get_face_service_diagnostics() -> Dict[str, Any]:
    ready = is_face_service_ready()
    return {
        "faceServiceReady": ready,
        "pythonVersion": sys.version.split()[0],
        "cv2Version": getattr(cv2, "__version__", None) if cv2 is not None else None,
        "faceServiceError": None if ready else _CASCADE_ERROR
    }


def _decode_base64_image(image_base64: str) -> Optional[np.ndarray]:
    if cv2 is None or not image_base64 or not isinstance(image_base64, str):
        return None

    raw = image_base64.strip()
    if "," in raw and raw.lower().startswith("data:"):
        raw = raw.split(",", 1)[1]

    try:
        img_bytes = base64.b64decode(raw, validate=False)
        arr = np.frombuffer(img_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        return img
    except Exception:
        return None


def _detect_largest_face(img: np.ndarray) -> Tuple[int, Optional[Tuple[int, int, int, int]], np.ndarray]:
    if cv2 is None:
        return 0, None, img

    # Resize large frames to max width 640 for speed and low memory usage
    h, w = img.shape[:2]
    if w > 640:
        scale = 640.0 / float(w)
        img = cv2.resize(img, (640, int(h * scale)), interpolation=cv2.INTER_AREA)

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    norm_gray = clahe.apply(gray)

    cascade = _get_face_cascade()
    if cascade is None:
        return 0, None, norm_gray

    faces = cascade.detectMultiScale(
        norm_gray,
        scaleFactor=1.1,
        minNeighbors=5,
        minSize=(48, 48)
    )

    if len(faces) == 0:
        # Relaxed second pass for slightly angled or dimmer webcams
        faces = cascade.detectMultiScale(
            norm_gray,
            scaleFactor=1.08,
            minNeighbors=3,
            minSize=(40, 40)
        )

    if len(faces) == 0:
        return 0, None, norm_gray

    # Pick the largest face bounding box
    largest = max(faces, key=lambda rect: int(rect[2]) * int(rect[3]))
    x, y, fw, fh = (int(largest[0]), int(largest[1]), int(largest[2]), int(largest[3]))
    return len(faces), (x, y, fw, fh), norm_gray


def _compute_face_descriptor(norm_gray: np.ndarray, box: Tuple[int, int, int, int]) -> List[float]:
    if cv2 is None:
        return []
    x, y, fw, fh = box
    crop = norm_gray[y : y + fh, x : x + fw]
    face_64 = cv2.resize(crop, (64, 64), interpolation=cv2.INTER_AREA)
    face_64 = cv2.equalizeHist(face_64)

    # 1. 8x8 spatial intensity mean (64 dims)
    grid_intensity = face_64.reshape(8, 8, 8, 8).mean(axis=(1, 3)).astype(np.float32).flatten()

    # 2. 8x8 Sobel gradient magnitude (64 dims)
    gx = cv2.Sobel(face_64, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(face_64, cv2.CV_32F, 0, 1, ksize=3)
    mag = np.sqrt(gx * gx + gy * gy)
    grid_mag = mag.reshape(8, 8, 8, 8).mean(axis=(1, 3)).astype(np.float32).flatten()

    # 3. 4x4 block 8-bin intensity histograms (16 * 8 = 128 dims)
    hist_parts: List[np.ndarray] = []
    for r in range(4):
        for c in range(4):
            patch = face_64[r * 16 : (r + 1) * 16, c * 16 : (c + 1) * 16]
            h_vals, _ = np.histogram(patch, bins=8, range=(0, 256))
            h_f = h_vals.astype(np.float32)
            h_sum = float(h_f.sum())
            if h_sum > 0:
                h_f /= h_sum
            hist_parts.append(h_f)
    hist_vec = np.concatenate(hist_parts)

    # Normalize each block so no single feature family dominates
    def _l2(v: np.ndarray) -> np.ndarray:
        n = float(np.linalg.norm(v))
        return v / n if n > 1e-8 else v

    combined = np.concatenate([
        _l2(grid_intensity) * 0.35,
        _l2(grid_mag) * 0.40,
        _l2(hist_vec) * 0.25
    ])
    final_vec = _l2(combined)
    return [round(float(val), 6) for val in final_vec.tolist()]


def _cosine_similarity(vec_a: List[float], vec_b: List[float]) -> float:
    a = np.array(vec_a, dtype=np.float32)
    b = np.array(vec_b, dtype=np.float32)
    if a.shape != b.shape or a.size == 0:
        return 0.0
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    if denom <= 1e-8:
        return 0.0
    sim = float(np.dot(a, b) / denom)
    return max(0.0, min(1.0, sim))


def extract_face_descriptor(image_base64: str) -> Dict[str, Any]:
    if not is_face_service_ready():
        return {
            "faceDetected": False,
            "faceCount": 0,
            "descriptor": [],
            "error": "OpenCV Haar Cascade is not available on this server.",
            "model": "opencv-haar-descriptor-v1"
        }

    img = _decode_base64_image(image_base64)
    if img is None:
        return {
            "faceDetected": False,
            "faceCount": 0,
            "descriptor": [],
            "error": "Invalid image data. Expected base64-encoded JPEG or PNG.",
            "model": "opencv-haar-descriptor-v1"
        }

    face_count, box, norm_gray = _detect_largest_face(img)
    if face_count == 0 or box is None:
        return {
            "faceDetected": False,
            "faceCount": 0,
            "descriptor": [],
            "error": "No frontal face detected. Please face the camera in good lighting.",
            "model": "opencv-haar-descriptor-v1"
        }

    descriptor = _compute_face_descriptor(norm_gray, box)
    x, y, fw, fh = box
    return {
        "faceDetected": True,
        "faceCount": face_count,
        "descriptor": descriptor,
        "boundingBox": {"x": x, "y": y, "width": fw, "height": fh},
        "model": "opencv-haar-descriptor-v1"
    }


def verify_face_frame(
    image_base64: str,
    reference_descriptor: Optional[List[float]] = None,
    threshold: float = 0.78
) -> Dict[str, Any]:
    extracted = extract_face_descriptor(image_base64)
    if not extracted.get("faceDetected"):
        return {
            "faceDetected": False,
            "faceCount": 0,
            "identityMatched": None,
            "similarity": 0.0,
            "status": "ABSENT",
            "model": extracted.get("model", "opencv-haar-descriptor-v1")
        }

    if reference_descriptor and len(reference_descriptor) == len(extracted["descriptor"]):
        similarity = round(_cosine_similarity(extracted["descriptor"], reference_descriptor), 4)
        matched = similarity >= threshold
        return {
            "faceDetected": True,
            "faceCount": extracted["faceCount"],
            "identityMatched": matched,
            "similarity": similarity,
            "status": "PRESENT" if matched else "WRONG_PERSON",
            "model": extracted.get("model", "opencv-haar-descriptor-v1")
        }

    return {
        "faceDetected": True,
        "faceCount": extracted["faceCount"],
        "identityMatched": None,
        "similarity": 1.0,
        "status": "PRESENT",
        "model": extracted.get("model", "opencv-haar-descriptor-v1")
    }
