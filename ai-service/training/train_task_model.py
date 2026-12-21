"""
Script huấn luyện (training) 3 mô hình Machine Learning nhẹ cho LifeOS Task Analyzer:
1. Priority Classifier (LOW / MEDIUM / HIGH)
2. Estimated Hours Regressor (dự đoán số giờ hoàn thành)
3. Category Classifier (BACKEND / FRONTEND / DESIGN / TESTING / DEVOPS / AI / GENERAL)

Cách chạy:
  cd ai-service
  python training/train_task_model.py
"""

import json
from pathlib import Path
import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.pipeline import Pipeline

BASE_DIR = Path(__file__).resolve().parent.parent
DATASET_PATH = BASE_DIR / "training" / "dataset_tasks.json"
ARTIFACTS_DIR = BASE_DIR / "artifacts"
MODEL_BUNDLE_PATH = ARTIFACTS_DIR / "task_analyzer_models.joblib"


def train_and_save() -> dict:
    if not DATASET_PATH.exists():
        raise FileNotFoundError(f"Dataset not found at {DATASET_PATH}")

    with open(DATASET_PATH, "r", encoding="utf-8") as f:
        rows = json.load(f)

    texts = [row["text"] for row in rows]
    priorities = [row["priority"] for row in rows]
    hours = [float(row["hours"]) for row in rows]
    categories = [row["category"] for row in rows]

    # 1. Priority classification pipeline (TF-IDF char+word n-grams handles both Vietnamese & English well)
    priority_pipeline = Pipeline([
        ("tfidf", TfidfVectorizer(ngram_range=(1, 2), lowercase=True)),
        ("clf", LogisticRegression(max_iter=1000, C=2.0))
    ])
    priority_pipeline.fit(texts, priorities)

    # 2. Estimated hours regression pipeline
    hours_pipeline = Pipeline([
        ("tfidf", TfidfVectorizer(ngram_range=(1, 2), lowercase=True)),
        ("reg", Ridge(alpha=1.0))
    ])
    hours_pipeline.fit(texts, hours)

    # 3. Category classification pipeline
    category_pipeline = Pipeline([
        ("tfidf", TfidfVectorizer(ngram_range=(1, 2), lowercase=True)),
        ("clf", LogisticRegression(max_iter=1000, C=2.0))
    ])
    category_pipeline.fit(texts, categories)

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    bundle = {
        "priority_model": priority_pipeline,
        "hours_model": hours_pipeline,
        "category_model": category_pipeline,
        "sample_count": len(rows)
    }
    joblib.dump(bundle, MODEL_BUNDLE_PATH)

    return {
        "samples": len(rows),
        "model_path": str(MODEL_BUNDLE_PATH)
    }


if __name__ == "__main__":
    stats = train_and_save()
    print(f"[LifeOS AI] Training completed on {stats['samples']} samples.")
    print(f"[LifeOS AI] Saved model bundle to: {stats['model_path']}")
