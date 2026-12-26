from contextlib import asynccontextmanager
import csv
import hmac
import io
import json
import logging
import math
import os
import re
import smtplib
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from email.mime.text import MIMEText
from typing import Dict, List, Optional
from fastapi import (
    BackgroundTasks,
    FastAPI,
    Depends,
    Header,
    HTTPException,
    Query,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from .auth import (
    DUMMY_PASSWORD_HASH,
    INVALID_CREDENTIALS_DETAIL,
    _resolve_user_from_token,
    create_access_token,
    get_current_user,
    get_current_user_or_query,
    get_jwt_expire_seconds,
    hash_password,
    require_admin,
    seed_default_users,
    verify_password,
    warn_if_default_jwt_secret,
)
from .database import Base, SessionLocal, engine, get_db
from .models import TelemetryLog, IncidentAlert, User
from .schemas import (
    TelemetryIn,
    TelemetryAck,
    TelemetryOut,
    AlertOut,
    RelayControlIn,
    SimulateIn,
    SimulateOut,
    LoginIn,
    RegisterIn,
    UserRoleUpdateIn,
    LoginOut,
    UserOut,
    UserAdminOut,
)
from .ml_service import PredictiveMaintenanceAI

logger = logging.getLogger(__name__)


def _seed_on_startup() -> None:
    db = SessionLocal()
    try:
        seed_default_users(db)
    finally:
        db.close()


def _init_db_with_retry(max_attempts: int = 3, delay_seconds: float = 1.0) -> None:
    for attempt in range(1, max_attempts + 1):
        try:
            Base.metadata.create_all(bind=engine)
            _seed_on_startup()
            return
        except OperationalError as exc:
            if attempt >= max_attempts:
                raise
            logger.warning(
                "Transient DB error during startup (attempt %d/%d): %s",
                attempt,
                max_attempts,
                exc,
            )
            time.sleep(delay_seconds)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    warn_if_default_jwt_secret()
    _init_db_with_retry()
    yield


app = FastAPI(
    title="AIoT Predictive Maintenance API",
    description="Dual-Model AI (XGBoost + Isolation Forest) + Explainable AI (SHAP) + PostgreSQL + JWT RBAC",
    version="1.1.0",
    lifespan=lifespan,
)


def _sanitize_validation_obj(obj):
    if isinstance(obj, float) and not math.isfinite(obj):
        return str(obj)
    if isinstance(obj, dict):
        return {k: _sanitize_validation_obj(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize_validation_obj(v) for v in obj]
    return obj


@app.exception_handler(RequestValidationError)
async def request_validation_exception_handler(_request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(_sanitize_validation_obj(exc.errors()))},
    )

# Mở CORS an toàn (không dùng allow_credentials=True với wildcard vì xác thực qua Bearer Header)
_raw_cors_origins = os.getenv("CORS_ALLOW_ORIGINS", "*").strip()
_cors_origins = [o.strip() for o in _raw_cors_origins.split(",") if o.strip()] or ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Khởi tạo bộ não AI
ai_engine = PredictiveMaintenanceAI()

# Trạng thái Relay & bộ đếm chống báo động giả (Debounce) theo từng thiết bị
relay_states: Dict[str, bool] = {}
danger_streak: Dict[str, int] = {}
alert_email_sent: Dict[str, bool] = {}
active_websockets: List[WebSocket] = []


def send_gmail_alert(device_id: str, temp: float, vib: float, score: int, rec: str):
    """Gửi email cảnh báo khẩn cấp qua HTTPS Webhook (Google Apps Script) hoặc Gmail SMTP."""
    webhook_url = os.getenv("GMAIL_WEBHOOK_URL", "").strip()
    gmail_user = os.getenv("GMAIL_USER", "").strip()
    gmail_pass = os.getenv("GMAIL_APP_PASSWORD", "").strip()
    raw_receivers = os.getenv("ALERT_RECEIVER_EMAIL", "").strip() or gmail_user
    receivers = [e.strip() for e in raw_receivers.split(",") if e.strip()]

    vn_time = datetime.now(timezone(timedelta(hours=7))).strftime("%d/%m/%Y %H:%M:%S (GMT+7)")
    subject = f"[AIoT DANGER] Ngắt Relay bảo vệ thiết bị {device_id}"
    body = (
        f"HỆ THỐNG GIÁM SÁT & BẢO TRÌ DỰ ĐOÁN AIoT\n"
        f"------------------------------\n"
        f"• Thiết bị: {device_id}\n"
        f"• Trạng thái: DANGER — ĐÃ TỰ ĐỘNG NGẮT RELAY BẢO VỆ\n"
        f"• Nhiệt độ: {temp:.1f} °C\n"
        f"• Độ rung RMS: {vib:.2f} g\n"
        f"• Health Score: {score}%\n"
        f"• Phân tích Explainable AI (TreeSHAP): {rec}\n"
        f"• Thời điểm: {vn_time}\n\n"
        f"Vui lòng kiểm tra thiết bị và xác nhận bảo trì trên ứng dụng AIoT Guard."
    )

    # Ưu tiên 1: Gửi qua HTTPS Port 443 (Google Apps Script) — Không bị Render Free chặn SMTP
    if webhook_url and receivers:
        if not webhook_url.startswith("https://"):
            logger.warning("Bỏ qua GMAIL_WEBHOOK_URL không sử dụng giao thức HTTPS.")
        else:
            try:
                payload = json.dumps({
                    "to": ", ".join(receivers),
                    "subject": subject,
                    "body": body,
                }).encode("utf-8")
                req = urllib.request.Request(
                    webhook_url,
                    data=payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=12) as resp:
                    print(f"✅ Đã gửi Gmail cảnh báo qua HTTPS Webhook ({resp.status}) tới: {receivers}")
                return
            except Exception as e:
                print(f"❌ Lỗi gửi Gmail Webhook: {e}")

    # Ưu tiên 2: Fallback Gmail SMTP (dùng khi chạy local trên máy tính cá nhân)
    if not gmail_user or not gmail_pass or not receivers:
        return

    msg = MIMEText(body, "plain", "utf-8")
    msg["Subject"] = subject
    msg["From"] = gmail_user
    msg["To"] = ", ".join(receivers)

    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=10) as server:
            server.login(gmail_user, gmail_pass)
            server.sendmail(gmail_user, receivers, msg.as_string())
            print(f"✅ Đã gửi Gmail SMTP tới: {receivers}")
    except Exception as e:
        print(f"❌ Lỗi gửi Gmail SMTP (Render Free chặn cổng 465/587): {e}")


async def broadcast_telemetry(payload: dict):
    """Đẩy dữ liệu real-time tới tất cả Mobile App đang mở WebSocket."""
    disconnected = []
    for ws in active_websockets:
        try:
            await ws.send_json(payload)
        except Exception:
            disconnected.append(ws)
    for ws in disconnected:
        if ws in active_websockets:
            active_websockets.remove(ws)


@app.get("/")
def root():
    return {"message": "AIoT Predictive Maintenance Backend is running!"}


@app.get("/health")
def health_check():
    return {"status": "ok"}


USERNAME_PATTERN = re.compile(r"^[a-z0-9_.-]+$")


# AUTH API 1: Đăng nhập nhận JWT (public)
@app.post("/api/v1/auth/login", response_model=LoginOut)
def login(credentials: LoginIn, db: Session = Depends(get_db)):
    username = credentials.username.strip().lower()
    user = db.query(User).filter(func.lower(User.username) == username).first()
    if not user:
        # Chạy dummy PBKDF2 để thời gian phản hồi đồng nhất, tránh timing user enumeration
        verify_password(credentials.password, DUMMY_PASSWORD_HASH)
        raise HTTPException(status_code=401, detail=INVALID_CREDENTIALS_DETAIL)
    if not verify_password(credentials.password, user.password_hash) or not user.is_active:
        raise HTTPException(status_code=401, detail=INVALID_CREDENTIALS_DETAIL)

    expires_in = get_jwt_expire_seconds()
    access_token = create_access_token(user, expires_in=expires_in)
    return LoginOut(
        access_token=access_token,
        token_type="bearer",
        expires_in=expires_in,
        user=UserOut(
            id=user.id,
            username=user.username,
            full_name=user.full_name,
            role=user.role,
        ),
    )


# AUTH API 1B: Đăng ký tài khoản mới (public — luôn mặc định role="staff")
@app.post("/api/v1/auth/register", response_model=LoginOut, status_code=201)
def register(payload: RegisterIn, db: Session = Depends(get_db)):
    username = payload.username.strip().lower()
    full_name = payload.full_name.strip()
    password = payload.password

    if len(username) < 3 or len(username) > 30 or not USERNAME_PATTERN.match(username):
        raise HTTPException(
            status_code=400,
            detail="Tên đăng nhập phải từ 3–30 ký tự, chỉ gồm chữ thường, số và _, ., -.",
        )
    if len(password) < 6:
        raise HTTPException(
            status_code=400,
            detail="Mật khẩu phải có ít nhất 6 ký tự.",
        )
    if len(password) > 128:
        raise HTTPException(
            status_code=400,
            detail="Mật khẩu không được vượt quá 128 ký tự.",
        )
    if len(full_name) < 2 or len(full_name) > 80:
        raise HTTPException(
            status_code=400,
            detail="Họ và tên phải từ 2–80 ký tự.",
        )

    existing = db.query(User).filter(func.lower(User.username) == username).first()
    if existing:
        raise HTTPException(
            status_code=409,
            detail="Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác.",
        )

    new_user = User(
        username=username,
        password_hash=hash_password(password),
        full_name=full_name,
        role="staff",
        is_active=True,
    )
    db.add(new_user)
    try:
        db.commit()
        db.refresh(new_user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác.",
        )

    expires_in = get_jwt_expire_seconds()
    access_token = create_access_token(new_user, expires_in=expires_in)
    return LoginOut(
        access_token=access_token,
        token_type="bearer",
        expires_in=expires_in,
        user=UserOut(
            id=new_user.id,
            username=new_user.username,
            full_name=new_user.full_name,
            role=new_user.role,
        ),
    )


# AUTH API 2: Lấy thông tin người dùng hiện tại từ Bearer token
@app.get("/api/v1/auth/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)):
    return UserOut(
        id=current_user.id,
        username=current_user.username,
        full_name=current_user.full_name,
        role=current_user.role,
    )


# AUTH API 3: Danh sách tài khoản hệ thống (chỉ Admin)
@app.get("/api/v1/auth/users", response_model=List[UserAdminOut])
def list_users(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    users = db.query(User).order_by(User.id.asc()).all()
    return [
        UserAdminOut(
            id=u.id,
            username=u.username,
            full_name=u.full_name,
            role=u.role,
            is_active=u.is_active,
            created_at=u.created_at,
        )
        for u in users
    ]


# AUTH API 4: Cập nhật quyền tài khoản (chỉ Admin, chặn tự hạ quyền)
@app.patch("/api/v1/auth/users/{user_id}/role", response_model=UserAdminOut)
def update_user_role(
    user_id: int,
    payload: UserRoleUpdateIn,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if user_id == current_user.id and payload.role != "admin":
        raise HTTPException(
            status_code=400,
            detail="Không thể tự hạ quyền tài khoản đang đăng nhập.",
        )

    target_user = db.query(User).filter(User.id == user_id).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản.")

    target_user.role = payload.role
    db.commit()
    db.refresh(target_user)
    return UserAdminOut(
        id=target_user.id,
        username=target_user.username,
        full_name=target_user.full_name,
        role=target_user.role,
        is_active=target_user.is_active,
        created_at=target_user.created_at,
    )


# API 1: Wokwi ESP32 gửi dữ liệu cảm biến lên
@app.post("/api/v1/telemetry", response_model=TelemetryAck)
async def receive_telemetry(
    data: TelemetryIn,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    x_device_key: Optional[str] = Header(default=None, alias="X-Device-Key"),
):
    device_api_key = os.getenv("DEVICE_API_KEY", "").strip()
    if device_api_key:
        if not x_device_key or not hmac.compare_digest(
            x_device_key.encode("utf-8"), device_api_key.encode("utf-8")
        ):
            raise HTTPException(status_code=401, detail="Invalid device API key.")
    dev = data.device_id
    if dev not in relay_states:
        last_log = (
            db.query(TelemetryLog)
            .filter(TelemetryLog.device_id == dev)
            .order_by(TelemetryLog.created_at.desc(), TelemetryLog.id.desc())
            .first()
        )
        relay_states[dev] = last_log.relay_state if last_log is not None else True
        danger_streak[dev] = 0
        alert_email_sent[dev] = False

    # Chạy dự đoán Dual-Model AI + SHAP
    result = ai_engine.predict(dev, data.temperature, data.vibration_rms)
    status = result["status"]
    health_score = result["health_score"]
    recommendation = result["recommendation"]

    # Cơ chế chống báo động giả (Debounce): 2 lần DANGER liên tiếp mới tự động ngắt Relay
    if status == "DANGER":
        danger_streak[dev] += 1
        if danger_streak[dev] >= 2:
            relay_states[dev] = False
            if not alert_email_sent.get(dev, False):
                alert_email_sent[dev] = True
                background_tasks.add_task(
                    send_gmail_alert,
                    dev,
                    data.temperature,
                    data.vibration_rms,
                    health_score,
                    recommendation,
                )
    else:
        danger_streak[dev] = 0
        alert_email_sent[dev] = False

    current_relay = relay_states[dev]

    # Lưu vào bảng telemetry_logs trên Neon PostgreSQL
    log = TelemetryLog(
        device_id=dev,
        temperature=data.temperature,
        vibration_rms=data.vibration_rms,
        health_score=health_score,
        status=status,
        relay_state=current_relay,
        recommendation=recommendation,
    )
    db.add(log)

    # B1: Chống spam cảnh báo bền vững qua DB — chỉ ghi nhận khi chưa có cảnh báo
    # cùng mức (WARNING / DANGER) đang chờ xử lý (is_resolved == False)
    if status in ("WARNING", "DANGER"):
        existing_unresolved = (
            db.query(IncidentAlert)
            .filter(
                IncidentAlert.device_id == dev,
                IncidentAlert.status == status,
                IncidentAlert.is_resolved == False,
            )
            .first()
        )
        if not existing_unresolved:
            alert = IncidentAlert(
                device_id=dev,
                status=status,
                temperature=data.temperature,
                vibration_rms=data.vibration_rms,
                recommendation=recommendation,
                is_resolved=False,
            )
            db.add(alert)

    db.commit()
    db.refresh(log)

    # Bắn real-time tới Mobile App qua WebSocket (nếu có kết nối)
    await broadcast_telemetry({
        "device_id": log.device_id,
        "temperature": log.temperature,
        "vibration_rms": log.vibration_rms,
        "status": log.status,
        "health_score": log.health_score,
        "relay_state": log.relay_state,
        "recommendation": log.recommendation,
        "timestamp": log.created_at.isoformat(),
        "failure_probability": result["failure_probability"],
        "xgb_probability": result["xgb_probability"],
        "anomaly_score": result["anomaly_score"],
        "is_anomaly": result["is_anomaly"],
        "vib_contribution_pct": result["vib_contribution_pct"],
        "temp_contribution_pct": result["temp_contribution_pct"],
        "trend_status": result["trend_status"],
    })

    return TelemetryAck(
        status=status,
        health_score=health_score,
        relay_command=current_relay,
    )


# API 2: Mobile App lấy thông số mới nhất (kèm phân tích Dual-Model AI & XAI)
@app.get("/api/v1/telemetry/latest", response_model=TelemetryOut)
def get_latest_telemetry(
    device_id: str = Query(default="motor_01", min_length=1, max_length=50),
    db: Session = Depends(get_db),
    _current_user: User = Depends(get_current_user),
):
    log = (
        db.query(TelemetryLog)
        .filter(TelemetryLog.device_id == device_id)
        .order_by(TelemetryLog.created_at.desc())
        .first()
    )
    if not log:
        raise HTTPException(status_code=404, detail="Chưa có dữ liệu từ thiết bị này.")

    # Tính thông số AI chi tiết (không ghi đè Sliding Window)
    ai_detail = ai_engine.predict(
        device_id, log.temperature, log.vibration_rms, update_window=False
    )
    return TelemetryOut(
        device_id=log.device_id,
        temperature=log.temperature,
        vibration_rms=log.vibration_rms,
        status=log.status,
        health_score=log.health_score,
        relay_state=relay_states.get(device_id, log.relay_state),
        recommendation=log.recommendation,
        timestamp=log.created_at,
        failure_probability=ai_detail["failure_probability"],
        xgb_probability=ai_detail["xgb_probability"],
        anomaly_score=ai_detail["anomaly_score"],
        is_anomaly=ai_detail["is_anomaly"],
        vib_contribution_pct=ai_detail["vib_contribution_pct"],
        temp_contribution_pct=ai_detail["temp_contribution_pct"],
        trend_status=ai_detail["trend_status"],
    )


# API 3: Mobile App lấy lịch sử vẽ biểu đồ (mặc định 30 điểm gần nhất)
@app.get("/api/v1/telemetry/history", response_model=List[TelemetryOut])
def get_telemetry_history(
    device_id: str = Query(default="motor_01", min_length=1, max_length=50),
    limit: int = Query(default=30, ge=1, le=500),
    db: Session = Depends(get_db),
    _current_user: User = Depends(get_current_user),
):
    logs = (
        db.query(TelemetryLog)
        .filter(TelemetryLog.device_id == device_id)
        .order_by(TelemetryLog.created_at.desc())
        .limit(limit)
        .all()
    )
    logs.reverse()  # Sắp xếp từ cũ -> mới để vẽ biểu đồ đường từ trái sang phải
    return [
        TelemetryOut(
            device_id=l.device_id,
            temperature=l.temperature,
            vibration_rms=l.vibration_rms,
            status=l.status,
            health_score=l.health_score,
            relay_state=l.relay_state,
            recommendation=l.recommendation,
            timestamp=l.created_at,
        )
        for l in logs
    ]


# API 4: Mobile App xem nhật ký sự cố
@app.get("/api/v1/alerts", response_model=List[AlertOut])
def get_alerts(
    device_id: str = Query(default="motor_01", min_length=1, max_length=50),
    limit: int = Query(default=50, ge=1, le=500),
    db: Session = Depends(get_db),
    _current_user: User = Depends(get_current_user),
):
    alerts = (
        db.query(IncidentAlert)
        .filter(IncidentAlert.device_id == device_id)
        .order_by(IncidentAlert.created_at.desc())
        .limit(limit)
        .all()
    )
    return [
        AlertOut(
            id=a.id,
            device_id=a.device_id,
            status=a.status,
            temperature=a.temperature,
            vibration_rms=a.vibration_rms,
            recommendation=a.recommendation,
            is_resolved=a.is_resolved,
            resolved_note=a.resolved_note,
            timestamp=a.created_at,
        )
        for a in alerts
    ]


# API 5: Mobile App điều khiển bật/tắt Relay & Xác nhận bảo trì (chỉ Admin)
@app.post("/api/v1/control/relay")
def control_relay(
    cmd: RelayControlIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    dev = cmd.device_id
    base_note = (cmd.note or "Đã kiểm tra và bảo trì thiết bị").strip()
    audit_note = f"[{current_user.username}] {base_note}"

    relay_states[dev] = cmd.relay_command
    if cmd.relay_command:
        danger_streak[dev] = 0
        alert_email_sent[dev] = False
        # Đánh dấu các cảnh báo chưa xử lý thành đã bảo trì kèm chữ ký người thao tác
        db.query(IncidentAlert).filter(
            IncidentAlert.device_id == dev, IncidentAlert.is_resolved == False
        ).update({"is_resolved": True, "resolved_note": audit_note})
        db.commit()

    return {
        "device_id": dev,
        "relay_state": relay_states[dev],
        "message": "Đã cập nhật trạng thái Relay và ghi nhận bảo trì."
        if cmd.relay_command
        else "Đã ngắt Relay thủ công.",
        "operated_by": current_user.username,
        "note": audit_note,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# API 6: What-If AI Simulator (Giả lập dự đoán sự cố ngay trên App, không lưu DB / không ngắt Relay)
@app.post("/api/v1/predict/simulate", response_model=SimulateOut)
def simulate_prediction(
    req: SimulateIn,
    _current_user: User = Depends(get_current_user),
):
    res = ai_engine.predict(
        "__simulator__", req.temperature, req.vibration_rms, update_window=False
    )
    return SimulateOut(
        status=res["status"],
        health_score=res["health_score"],
        failure_probability=res["failure_probability"],
        xgb_probability=res["xgb_probability"],
        anomaly_score=res["anomaly_score"],
        is_anomaly=res["is_anomaly"],
        vib_contribution_pct=res["vib_contribution_pct"],
        temp_contribution_pct=res["temp_contribution_pct"],
        recommendation=res["recommendation"],
    )


def _sanitize_csv_cell(value: Optional[str]) -> str:
    """Chống CSV Formula Injection trong Excel khi chuỗi bắt đầu bằng =, +, -, @, tab, CR."""
    if not value:
        return ""
    if value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


# API 7: Xuất báo cáo lịch sử vận hành ra file CSV (mở chuẩn tiếng Việt trên Excel)
@app.get("/api/v1/export/csv")
def export_telemetry_csv(
    device_id: str = Query(default="motor_01", min_length=1, max_length=50),
    limit: int = Query(default=1000, ge=1, le=5000),
    db: Session = Depends(get_db),
    _current_user: User = Depends(get_current_user_or_query),
):
    logs = (
        db.query(TelemetryLog)
        .filter(TelemetryLog.device_id == device_id)
        .order_by(TelemetryLog.created_at.desc())
        .limit(limit)
        .all()
    )
    output = io.StringIO()
    output.write("\ufeff")  # UTF-8 BOM để Excel hiển thị tiếng Việt có dấu không bị lỗi font
    writer = csv.writer(output)
    writer.writerow([
        "ID", "Device ID", "Temperature (C)", "Vibration RMS (g)",
        "Health Score (%)", "Status", "Relay State", "XAI Recommendation", "Timestamp (UTC)"
    ])
    for l in logs:
        writer.writerow([
            l.id,
            _sanitize_csv_cell(l.device_id),
            l.temperature,
            l.vibration_rms,
            l.health_score,
            _sanitize_csv_cell(l.status),
            "ON" if l.relay_state else "OFF",
            _sanitize_csv_cell(l.recommendation),
            l.created_at.isoformat() if l.created_at else "",
        ])
    output.seek(0)
    safe_device_id = re.sub(r"[^a-zA-Z0-9_.-]", "_", device_id).strip("._") or "device"
    filename = f"{safe_device_id}_telemetry_report.csv"
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# WebSocket Real-time cho Mobile App (bắt buộc xác thực JWT qua ?token= hoặc Authorization header)
@app.websocket("/ws/telemetry")
async def websocket_endpoint(
    websocket: WebSocket,
    token: Optional[str] = Query(default=None),
):
    raw_token = token
    if not raw_token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            raw_token = auth_header[7:].strip()

    db_provider = app.dependency_overrides.get(get_db, get_db)
    db_gen = db_provider()
    try:
        db = next(db_gen)
        _resolve_user_from_token(raw_token, db)
    except HTTPException:
        await websocket.close(code=1008)
        return
    finally:
        try:
            db_gen.close()
        except Exception:
            pass

    await websocket.accept()
    active_websockets.append(websocket)
    try:
        while True:
            await websocket.receive_text()
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        if websocket in active_websockets:
            active_websockets.remove(websocket)