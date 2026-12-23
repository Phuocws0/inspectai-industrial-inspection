# InspectAI v2.0 — FastAPI + Ultralytics YOLOv11 GPU/CPU Inference Microservice
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000 \
    INSPECTAI_DB_PATH=/app/data/inspectai_db.json

# OpenCV headless runtime libs & curl for container healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    curl fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt /app/requirements.txt
RUN pip install --upgrade pip && pip install -r /app/requirements.txt

COPY main.py trained_vision.py patchcore_vision.py workspace.py enterprise.py product.py pdf_report.py push_delivery.py scope.py worker.py migration_runner.py observability.py migrate.py /app/
COPY migrations /app/migrations
ENV INSPECTAI_WEIGHTS_DIR=/app/weights
RUN mkdir -p /app/data /app/weights && useradd -m -u 10001 inspectai && chown -R inspectai:inspectai /app
USER inspectai

EXPOSE 8000

HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/api/v1/health || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
