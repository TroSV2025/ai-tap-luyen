# Bước 1: build giao diện React
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run assets && npm run build

# Bước 2: máy chủ FastAPI phục vụ cả API lẫn giao diện
FROM python:3.12-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 VIDEO_DIR=/data/videos
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY criteria/ /app/criteria/
COPY --from=web /web/dist /app/frontend/dist
RUN useradd -r -u 10001 app && mkdir -p /data/videos && chown -R app /app /data
USER app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]

# Bước 3 (tuỳ chọn): tiến trình xử lý video, có thêm MediaPipe và mô hình tư thế bản heavy
FROM app AS worker
USER root
RUN apt-get update && apt-get install -y --no-install-recommends libgles2 libegl1 libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements-worker.txt ./
RUN pip install --no-cache-dir -r requirements-worker.txt
ENV MODEL_DIR=/models POSE_MODEL=heavy
RUN mkdir -p /models && python -c "from app.pose import model_path; model_path('heavy')" && chown -R app /models
USER app
CMD ["python", "-m", "app.worker"]
