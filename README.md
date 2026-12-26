# Hệ Thống Giám Sát & Bảo Trì Dự Đoán Thiết Bị Công Nghiệp AIoT (AIoT Guard)

Hệ thống **AIoT (Artificial Intelligence of Things)** hoàn chỉnh 4 tầng phục vụ giám sát thời gian thực, phát hiện bất thường và dự đoán sự cố thiết bị công nghiệp, kết hợp **ESP32 (Wokwi)**, **Dual-Model Machine Learning (`XGBoost Auto-Tuned + SMOTE` + `Isolation Forest` + native C++ `TreeSHAP`)**, **FastAPI + JWT RBAC**, **PostgreSQL (Neon Cloud)**, **React Native (Expo iOS & Android)**, **Docker** và **GitHub Actions CI/CD**.

- **Live API (Swagger UI):** https://industrial-aiot-predictive-maintenance.onrender.com/docs
- **Mô phỏng phần cứng Wokwi ESP32:** https://wokwi.com/projects/482437321793157121

---

## Kiến Trúc Hệ Thống (4 Tầng AIoT Khép Kín)

```mermaid
flowchart LR
    A["Tầng 1: Edge IoT (Wokwi ESP32)\nDS18B20 + Vib Slider (0-2.5g)\nOLED SSD1306 + Relay + Servo + Buzzer"] -->|"HTTPS POST /api/v1/telemetry (2s)\nTùy chọn X-Device-Key"| B["Tầng 2: FastAPI Backend\nRender Cloud / Docker"]
    B <--> G["Lớp Bảo Mật & Phân Quyền\nJWT HS256 + PBKDF2-HMAC-SHA256\nAdmin / Staff RBAC"]
    B --> C["Tầng 3: Dual-Model AI & XAI\nXGBoost + Isolation Forest\nNative TreeSHAP + 5-Sample Window\n2-Cycle Debounce"]
    B <--> D[("PostgreSQL\nNeon Serverless")]
    B -->|"DANGER x2 Debounce\nHTTPS Webhook (GMT+7)"| E["Cảnh Báo Gmail\nĐa người nhận"]
    G <-->|"REST API + WebSocket (?token=jwt)\nRelay Control + AI Simulator + CSV"| F["Tầng 4: Mobile App (AIoT Guard)\nReact Native Expo (C+ Clean UI)\niOS & Android"]
```

---

## Tính Năng Nổi Bật

- **Vòng lặp AIoT 4 tầng khép kín (Edge ↔ Cloud ↔ AI ↔ Mobile):**
  - **Edge Simulation (`wokwi-esp32/`):** ESP32 đọc nhiệt độ (`DS18B20`) và độ rung RMS mô phỏng (`0–2.5g`), hiển thị trực tiếp trên màn hình `OLED SSD1306`, điều khiển 3 đèn LED trạng thái, còi `Buzzer`, và đóng/ngắt nguồn động cơ mô phỏng (`Servo` + LED tải `MOTOR`) qua `Relay` (`COM–NO`) theo lệnh phản hồi từ Cloud.
- **Động cơ AI Kép & Explainable AI (`backend/app/ml_service.py`):**
  - **XGBoost Auto-Tuned + SMOTE:** Tự động tối ưu siêu tham số qua 5-Fold Stratified CV (60 tổ hợp = 300 fits) trên tập dữ liệu **AI4I 2020**, tối ưu ngưỡng quyết định Out-of-Fold (`best_threshold = 0.8077`) để hạn chế báo động giả.
  - **Isolation Forest (500 cây):** Phát hiện bất thường không giám sát cho các trạng thái vận hành lạ chưa từng xuất hiện trong tập lỗi.
  - **Explainable AI (Native C++ `TreeSHAP`):** Sử dụng `pred_contribs=True` tích hợp trực tiếp trong lõi C++ của XGBoost để tính `%` đóng góp nguyên nhân giữa **Rung động** và **Nhiệt độ** theo thời gian thực kèm khuyến nghị bảo trì cụ thể.
  - **Sliding Window (5 mẫu) & 2-Cycle Debounce:** Theo dõi xu hướng tăng nhanh bất thường trên cửa sổ trượt 5 mẫu liên tiếp; yêu cầu **2 chu kỳ `DANGER` liên tiếp** trước khi tự động ngắt Relay bảo vệ và kích hoạt cảnh báo Gmail (kèm chống spam bền vững qua bảng `incident_alerts`).
- **Xác thực, Bảo mật & Phân quyền RBAC (`backend/app/auth.py`):**
  - **JWT chuẩn RFC 7519 (`HS256`)** & băm mật khẩu **`PBKDF2-HMAC-SHA256`** (260.000 vòng lặp + salt ngẫu nhiên 16 byte, so sánh constant-time).
  - **Đăng ký tài khoản công khai** (`POST /api/v1/auth/register`) luôn gán mặc định `role="staff"`, tự động cấp phiên JWT.
  - **Phân quyền Admin / Staff (RBAC):** Nhân viên (`staff`) được giám sát real-time, xem lịch sử sự cố, mô phỏng AI và xuất CSV; chỉ Quản trị viên (`admin`) mới có quyền điều khiển bật/tắt Relay, xác nhận bảo trì (lưu chữ ký người thao tác vào nhật ký sự cố) và quản trị người dùng (`PATCH /api/v1/auth/users/{user_id}/role`, chặn tự hạ quyền chính mình).
  - Hỗ trợ bảo vệ luồng telemetry từ ESP32 bằng khóa tùy chọn `X-Device-Key` và xác thực JWT cho kết nối WebSocket `/ws/telemetry`.
- **Ứng dụng Mobile C+ Clean Senior UI (`mobile-app/` — *AIoT Guard*):**
  - Thiết kế tối giản 2 tab (`Giám sát` & `AI & Sự cố`) chuẩn iOS & Android với chuyển cảnh mượt mà (**smooth transitions**).
  - Thẻ trung tâm **`HEALTH INDEX`** hiển thị trực quan sức khỏe thiết bị (0–100%), trạng thái kết nối và trạng thái Relay.
  - **Mini-Sparklines động 10 điểm** cho từng thông số Nhiệt độ & Độ rung RMS.
  - Biểu đồ trục kép **60fps Monotone Cubic Spline** (`RealtimeDualChart.tsx`) mượt mà với đường ngưỡng nguy hiểm và điểm dữ liệu trực tiếp.
  - Danh sách **4 sự cố mới nhất (4-Alert inline)** kèm modal **`Xem tất cả`** và Bottom Sheet chi tiết sự cố.
  - **Account Bottom Sheet** xem hồ sơ phiên đăng nhập, quản lý & nâng/hạ quyền người dùng (dành cho Admin), và đăng xuất an toàn.
  - Tích hợp **AI Simulator** (mô phỏng dự đoán sự cố độc lập) và **Xuất báo cáo CSV** một chạm.
- **Cảnh báo Gmail qua HTTPS Webhook (`GMT+7`):** Gửi email cảnh báo khẩn cấp tới nhiều người nhận thông qua Google Apps Script HTTPS (cổng 443, không bị Render Free chặn SMTP, tự động fallback SMTP khi chạy local), hiển thị thời gian theo múi giờ Việt Nam **`GMT+7`**.
- **Xuất báo cáo CSV chuẩn UTF-8 BOM:** Hỗ trợ hiển thị tiếng Việt có dấu chính xác trên Microsoft Excel và bảo vệ chống CSV Formula Injection.
- **Production DevOps:** Đóng gói Docker hoàn chỉnh (`Dockerfile` tích hợp `HEALTHCHECK`, `docker-compose.yml` hỗ trợ cấu hình đầy đủ biến môi trường bảo mật & cảnh báo) và pipeline **GitHub Actions CI/CD** tự động kiểm tra cú pháp, chạy unit test Auth/RBAC, smoke test AI, kiểm tra TypeScript Mobile App và build Docker image.

---

## Đánh Giá Mô Hình Machine Learning (`ml-model/train-model-aiot.ipynb`)

> **Ghi chú:** Notebook `ml-model/train-model-aiot.ipynb` (huấn luyện trên Kaggle với bộ dữ liệu **AI4I 2020 Predictive Maintenance Dataset** — 10.000 mẫu, tỷ lệ lỗi ~3.4%, chia Train/Test phân tầng 80/20) là nguồn huấn luyện chính tạo ra `ml-model/models/dual_model_bundle.joblib` và các biểu đồ đánh giá dưới đây.

### So Sánh Hiệu Năng Trên Tập Kiểm Thử Độc Lập (AI4I 2020 Test Set)

| Thuật toán | Accuracy | Precision | Recall | F1-Score | ROC-AUC | PR-AUC |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `Logistic Regression (+ SMOTE)` | 0.7330 | 0.0883 | 0.7353 | 0.1577 | 0.7920 | 0.3269 |
| `Random Forest (500 + SMOTE)` | 0.9540 | 0.3929 | 0.6471 | 0.4889 | 0.8845 | 0.5638 |
| **`XGBoost (Auto-Tuned, th=0.8077)`** | **0.9770** | **0.7895** | **0.4412** | **0.5660** | **0.8877** | **0.6150** |

> `XGBoost (Auto-Tuned)` đạt **PR-AUC (`0.6150`)**, **ROC-AUC (`0.8877`)**, **F1-Score (`0.5660`)** và **Precision (`78.95%`)** cao nhất trong 3 thuật toán — rất phù hợp với bài toán công nghiệp mất cân bằng lớp nhằm tối ưu độ tin cậy cảnh báo và hạn chế dừng máy nhầm, đồng thời được bổ trợ bởi **Isolation Forest (500 cây)** cho các bất thường ngoài phân phối.

| So sánh ROC-AUC & PR-AUC | Ma trận nhầm lẫn (XGBoost) | Mức độ quan trọng đặc trưng (SHAP) |
| :---: | :---: | :---: |
| ![ROC & PR](ml-model/plots/model_comparison_roc_pr.png) | ![Confusion Matrix](ml-model/plots/confusion_matrix_xgb.png) | ![SHAP Feature Importance](ml-model/plots/shap_feature_importance.png) |

---

## Danh Sách REST & WebSocket API

| Phương thức | Endpoint | Xác thực / Quyền | Mô tả |
| :---: | :--- | :--- | :--- |
| `GET` | `/health` | Công khai (Public) | Kiểm tra trạng thái hoạt động của dịch vụ (Healthcheck Docker / Render) |
| `POST` | `/api/v1/auth/login` | Công khai (Public) | Đăng nhập bằng tài khoản/mật khẩu, nhận JWT `HS256` và thông tin người dùng |
| `POST` | `/api/v1/auth/register` | Công khai (Public) | Đăng ký tài khoản mới (luôn gán `role="staff"`), trả về JWT phiên đăng nhập |
| `GET` | `/api/v1/auth/me` | `Bearer JWT` (Admin / Staff) | Lấy thông tin người dùng hiện tại từ access token |
| `GET` | `/api/v1/auth/users` | `Bearer JWT` (**Chỉ Admin**) | Lấy danh sách toàn bộ tài khoản trong hệ thống |
| `PATCH` | `/api/v1/auth/users/{user_id}/role` | `Bearer JWT` (**Chỉ Admin**) | Cập nhật quyền `admin` / `staff` cho tài khoản (chặn tự hạ quyền) |
| `POST` | `/api/v1/telemetry` | Tùy chọn `X-Device-Key` | Nhận dữ liệu cảm biến ESP32, chạy Dual-Model AI + Debounce, trả lệnh Relay |
| `GET` | `/api/v1/telemetry/latest` | `Bearer JWT` (Admin / Staff) | Lấy thông số mới nhất kèm xác suất XGBoost, Isolation Forest & TreeSHAP `%` |
| `GET` | `/api/v1/telemetry/history` | `Bearer JWT` (Admin / Staff) | Lấy lịch sử telemetry (mặc định 30 điểm, tối đa 500) vẽ biểu đồ real-time |
| `GET` | `/api/v1/alerts` | `Bearer JWT` (Admin / Staff) | Lấy nhật ký sự cố (`WARNING` / `DANGER`) kèm trạng thái xử lý & ghi chú |
| `POST` | `/api/v1/control/relay` | `Bearer JWT` (**Chỉ Admin**) | Điều khiển bật/tắt Relay thủ công & xác nhận bảo trì (lưu chữ ký audit trail) |
| `POST` | `/api/v1/predict/simulate` | `Bearer JWT` (Admin / Staff) | Mô phỏng dự đoán sự cố AI độc lập (stateless — không lưu DB / không ngắt Relay) |
| `GET` | `/api/v1/export/csv` | `Bearer JWT` hoặc `?token=<jwt>` (Admin / Staff) | Xuất lịch sử vận hành & khuyến nghị XAI ra file CSV chuẩn UTF-8 BOM |
| `WS` | `/ws/telemetry?token=<jwt>` | `?token=<jwt>` hoặc `Bearer JWT` (Admin / Staff) | Kênh WebSocket đẩy dữ liệu cảm biến & cảnh báo real-time tới Mobile App |

---

## Tài Khoản Mặc Định (Auto-Seed)

Khi khởi động lần đầu, hệ thống tự động khởi tạo 2 tài khoản mẫu phục vụ kiểm thử và trình diễn:

| Tài khoản (`username`) | Mật khẩu mặc định | Vai trò (`role`) | Quyền hạn |
| :--- | :--- | :---: | :--- |
| `admin` | `Admin@123` | `admin` | Toàn quyền: giám sát, điều khiển Relay, xác nhận bảo trì, quản lý phân quyền tài khoản |
| `nhanvien` | `Staff@123` | `staff` | Xem giám sát real-time, biểu đồ, nhật ký sự cố, mô phỏng AI và xuất CSV |

> **Lưu ý bảo mật khi triển khai Production:** Bắt buộc cấu hình lại `JWT_SECRET_KEY` (chuỗi bí mật ngẫu nhiên độ dài ≥ 32 ký tự), `SEED_ADMIN_PASSWORD`, `SEED_STAFF_PASSWORD` và tùy chọn `DEVICE_API_KEY` thông qua biến môi trường (trên Render hoặc file `.env` cục bộ) — tuyệt đối không dùng giá trị mặc định trong môi trường thực tế.

---

## Cấu Trúc Thư Mục Dự Án

```text
Industrial-IoT-Predictive-Maintenance/
├── .github/workflows/ci-cd.yml            # GitHub Actions CI/CD (Unit tests, AI smoke test, TS check, Docker build)
├── Dockerfile                             # Production image (Python 3.11 + libgomp1 + FastAPI + HEALTHCHECK)
├── docker-compose.yml                     # Local stack (FastAPI Backend + PostgreSQL 16 + env passthrough)
├── .dockerignore                          # Loại trừ file dev, mobile, dữ liệu thô và backend/tests khỏi image
├── ml-model/
│   ├── data/ai4i2020.csv                  # Bộ dữ liệu AI4I 2020 Predictive Maintenance
│   ├── models/dual_model_bundle.joblib    # Bundle Dual-Model (Scaler + XGBoost + Isolation Forest + threshold)
│   ├── plots/                             # Biểu đồ ROC-AUC/PR-AUC, Confusion Matrix, SHAP Feature Importance
│   ├── requirements.txt
│   └── train-model-aiot.ipynb             # Notebook Kaggle Auto-Tuning & đánh giá mô hình
├── backend/
│   ├── app/
│   │   ├── main.py                        # FastAPI endpoints, WebSocket, Debounce, Gmail Webhook & CSV Export
│   │   ├── auth.py                        # JWT HS256, PBKDF2-HMAC-SHA256, RBAC dependencies & user seeding
│   │   ├── ml_service.py                  # Dual-Model AI inference, Native TreeSHAP & 5-sample Sliding Window
│   │   ├── database.py                    # SQLAlchemy engine & Neon PostgreSQL session pooling
│   │   ├── models.py                      # ORM models (TelemetryLog, IncidentAlert, User)
│   │   └── schemas.py                     # Pydantic schemas & input validation bounds
│   ├── tests/
│   │   └── test_auth_rbac.py              # Bộ kiểm thử đơn vị Auth, RBAC, WebSocket, CSV & bảo mật
│   ├── .env.example
│   └── requirements.txt
├── wokwi-esp32/                           # sketch.ino, diagram.json, libraries.txt
└── mobile-app/                            # Ứng dụng React Native (Expo iOS & Android — AIoT Guard)
    ├── App.tsx
    ├── app.json
    └── src/
        ├── screens/
        │   ├── LoginScreen.tsx            # Màn hình Đăng nhập / Đăng ký tài khoản
        │   └── DashboardScreen.tsx        # Màn hình chính 2 tab (C+ Clean UI, Health Index, Modals, RBAC)
        ├── components/
        │   └── RealtimeDualChart.tsx      # Biểu đồ trục kép 60fps Monotone Cubic Spline (SVG)
        ├── services/api.ts                # REST client, JWT Bearer auth & xử lý lỗi phiên đăng nhập
        └── types/telemetry.ts             # Định nghĩa kiểu TypeScript cho Telemetry, Alerts & Auth
```

---

## Hướng Dẫn Chạy Nhanh (Quick Start)

### 1. Chạy Backend + PostgreSQL bằng Docker Compose
```bash
# (Tùy chọn) Xuất các biến môi trường bảo mật & cảnh báo trước khi chạy:
# JWT_SECRET_KEY, JWT_EXPIRE_SECONDS, SEED_ADMIN_PASSWORD, SEED_STAFF_PASSWORD,
# DEVICE_API_KEY, GMAIL_WEBHOOK_URL, ALERT_RECEIVER_EMAIL
docker compose up --build
# Swagger UI: http://localhost:8000/docs
# Healthcheck: http://localhost:8000/health
```

### 2. Chạy Backend Cục Bộ (Python 3.11) & Kiểm Thử Đơn Vị
```bash
cd backend
cp .env.example .env   # Điền DATABASE_URL (PostgreSQL / Neon) và JWT_SECRET_KEY
pip install -r requirements.txt
uvicorn app.main:app --reload
```
Chạy bộ unit test Auth, RBAC & bảo mật (từ thư mục gốc dự án, sử dụng SQLite tạm cô lập hoàn toàn khỏi DB production):
```bash
pip install httpx
python -m unittest discover -s backend/tests -p "test_*.py" -v
```

### 3. Chạy Ứng Dụng Mobile (iOS & Android qua Expo Go)
```bash
cd mobile-app
npm install
npx expo start --tunnel
```

---

## Phạm Vi & Hướng Phát Triển (Academic Prototype)

- **Mô phỏng phần cứng Edge:** Độ rung RMS được mô phỏng bằng biến trở trượt trên Wokwi (`0–2.5g`) và ánh xạ sang không gian đặc trưng mô-men/tải của tập AI4I 2020 thông qua chuẩn hóa theo phân phối nền (Baseline Scaling).
- **Chấm điểm kết hợp (Hybrid Scoring):** Chỉ số **Health Index** kết hợp đầu ra Dual-Model AI (`XGBoost` + `Isolation Forest`) với ngưỡng an toàn vật lý và bộ phát hiện xu hướng trượt 5 mẫu (Sliding Window).
- **Hướng phát triển tiếp theo:**
  - Thu thập dữ liệu cảm biến gia tốc kế (MPU6050/ADXL345) và cảm biến nhiệt công nghiệp thực tế để tinh chỉnh (fine-tune) mô hình trên động cơ vật lý.
  - Tích hợp **Alembic** quản lý DB migrations chuyên nghiệp và **MQTT over TLS** cho kiến trúc mạng công nghiệp quy mô lớn.
  - Mở rộng bảng điều khiển giám sát đa thiết bị (**Multi-Device Factory Dashboard**) và thông báo đẩy (**Expo Push Notifications**) theo thời gian thực.
