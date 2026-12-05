FROM python:3.11-slim

WORKDIR /app

# Cài libgomp1 cho XGBoost (OpenMP) trên Debian slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Cài đặt thư viện Backend (tận dụng Docker layer cache)
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r backend/requirements.txt

# Copy source Backend và Dual-Model AI bundle
COPY backend/ ./backend/
COPY ml-model/models/dual_model_bundle.joblib ./ml-model/models/dual_model_bundle.joblib

ENV PYTHONUNBUFFERED=1
ENV MODEL_PATH=../ml-model/models/dual_model_bundle.joblib
ENV PORT=8000

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-8000}"]
