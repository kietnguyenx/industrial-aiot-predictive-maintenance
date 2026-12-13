# Industrial AIoT Predictive Maintenance System

End-to-end **AIoT (Artificial Intelligence of Things)** system for real-time industrial equipment monitoring, anomaly detection, and predictive maintenance using **ESP32 (Wokwi)**, **Dual-Model Machine Learning (XGBoost + Isolation Forest + TreeSHAP)**, **FastAPI**, **PostgreSQL (Neon Cloud)**, **React Native (Expo)**, **Docker**, and **GitHub Actions CI/CD**.

- **Live API (Swagger UI):** https://industrial-aiot-predictive-maintenance.onrender.com/docs
- **Wokwi Simulation:** https://wokwi.com/projects/482437321793157121

---

## System Architecture

```mermaid
flowchart LR
    A[Wokwi ESP32\nDS18B20 + Vib Slider\nOLED + Relay + Servo] -->|HTTPS POST /api/v1/telemetry\nevery 2s| B[FastAPI Backend\nRender Cloud]
    B --> C[Dual-Model AI Engine\nXGBoost + Isolation Forest\nTreeSHAP + Sliding Window]
    B <--> D[(PostgreSQL\nNeon Serverless)]
    B -->|DANGER x2 Debounce\nHTTPS Webhook| E[Gmail Alert\nMulti-recipient]
    B <-->|REST API / WebSocket\n+ What-If + CSV Export| F[Mobile App\nReact Native Expo\niOS & Android]
```

## Key Features

- **Edge Simulation (Wokwi ESP32):** Reads temperature (`DS18B20`) and simulated vibration RMS (`0–2.5g`), displays live metrics on `OLED SSD1306`, controls 3 status LEDs, `Buzzer`, and cuts power to a simulated motor (`Servo` + blue `MOTOR` load LED) via `Relay` (`COM–NO`).
- **Hybrid Dual-Model AI + Explainable AI (`backend/app/ml_service.py`):**
  - **XGBoost (Auto-Tuned 5-Fold Stratified CV + SMOTE):** Predicts failure probability calibrated against `best_threshold`.
  - **Isolation Forest (500 trees):** Unsupervised anomaly detection for unseen operating patterns.
  - **Explainable AI (Native XGBoost TreeSHAP):** Computes real-time Vibration vs. Temperature risk contribution percentages and actionable maintenance recommendations.
  - **Sliding Window & Debounce:** Detects rapid rising trends and requires 2 consecutive `DANGER` readings before auto-cutting the Relay and sending Gmail alerts (with anti-spam deduplication in `incident_alerts`).
- **Cross-Platform Mobile App (`mobile-app/`):** Clean 2-tab iOS/Android UI (`Giám sát` & `AI & Sự cố`) with real-time charts, Relay control, **What-If AI Simulator**, Tap-to-view Alert Detail Bottom Sheet, and **CSV Report Export**.
- **Production DevOps:** Containerized with `Dockerfile` & `docker-compose.yml`, automated testing via `.github/workflows/ci-cd.yml`.

---

## Machine Learning Evaluation (`ml-model/train-model-aiot.ipynb`)

> **Note:** `ml-model/train-model-aiot.ipynb` (trained on Kaggle using the **AI4I 2020 Predictive Maintenance Dataset**) is the primary training source that produces `ml-model/models/dual_model_bundle.joblib` and the evaluation plots below.

| ROC-AUC & PR-AUC Comparison | Confusion Matrix (XGBoost) | SHAP Feature Importance |
| :---: | :---: | :---: |
| ![ROC & PR](ml-model/plots/model_comparison_roc_pr.png) | ![CM](ml-model/plots/confusion_matrix_xgb.png) | ![SHAP](ml-model/plots/shap_feature_importance.png) |

---

## REST API Endpoints

| Method | Endpoint | Description |
| :---: | :--- | :--- |
| `POST` | `/api/v1/telemetry` | Receive ESP32 telemetry, run Dual-Model AI, return status & Relay command |
| `GET` | `/api/v1/telemetry/latest` | Latest telemetry + XGBoost risk, Isolation Forest score, TreeSHAP % |
| `GET` | `/api/v1/telemetry/history` | Last 30 telemetry points for real-time charts |
| `GET` | `/api/v1/alerts` | Incident alert history (`WARNING` / `DANGER`) |
| `POST` | `/api/v1/control/relay` | Manual Relay toggle & maintenance acknowledgement |
| `POST` | `/api/v1/predict/simulate` | Stateless What-If AI Simulator (does not affect DB or Relay) |
| `GET` | `/api/v1/export/csv` | Export telemetry & XAI logs as UTF-8 BOM CSV for Excel |

---

## Project Structure

```text
industrial-aiot-predictive-maintenance/
├── .github/workflows/ci-cd.yml   # GitHub Actions CI/CD (AI test, TS check, Docker build)
├── Dockerfile                    # Production container (Python 3.11 + FastAPI + AI model)
├── docker-compose.yml            # Local stack (Backend API + PostgreSQL 16)
├── ml-model/
│   ├── data/ai4i2020.csv         # AI4I 2020 dataset
│   ├── models/dual_model_bundle.joblib
│   ├── plots/                    # ROC-AUC, Confusion Matrix, SHAP plots
│   ├── requirements.txt
│   └── train-model-aiot.ipynb    # Primary Kaggle Auto-Tuning notebook
├── backend/
│   ├── app/                      # main.py, ml_service.py, database.py, models.py, schemas.py
│   ├── .env.example
│   └── requirements.txt
├── wokwi-esp32/                  # sketch.ino, diagram.json, libraries.txt
└── mobile-app/                   # React Native (Expo) 2-tab app
```

---

## Quick Start

### 1. Run Backend + PostgreSQL via Docker Compose
```bash
docker compose up --build
# Swagger UI: http://localhost:8000/docs
```

### 2. Run Backend Locally (Python 3.11)
```bash
cd backend
cp .env.example .env   # Fill DATABASE_URL (Neon PostgreSQL)
pip install -r requirements.txt
uvicorn app.main:app --reload
```

### 3. Run Mobile App (iOS & Android via Expo Go)
```bash
cd mobile-app
npm install
npx expo start --tunnel
```

---

## Scope & Limitations (Academic Prototype)
- **Simulated Edge Hardware:** Vibration RMS is simulated via a slide potentiometer on Wokwi (`0–2.5g`) and mapped to the AI4I 2020 torque/load feature space via baseline scaling.
- **Hybrid Scoring:** The Health Score combines Dual-Model ML outputs (`XGBoost` + `Isolation Forest`) with physical safety thresholds and Sliding Window trend detection.
- **Future Work:** Collect real accelerometer data on physical industrial motors, add API-key authentication & Alembic DB migrations, and scale to multi-device factory dashboards.
