from datetime import datetime, timezone
from typing import Dict, List
from fastapi import FastAPI, Depends, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from .database import Base, engine, get_db
from .models import TelemetryLog, IncidentAlert
from .schemas import TelemetryIn, TelemetryAck, TelemetryOut, AlertOut, RelayControlIn
from .ml_service import PredictiveMaintenanceAI

# Tự động tạo 2 bảng trên Neon PostgreSQL nếu chưa có
Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="AIoT Predictive Maintenance API",
    description="Dual-Model AI (XGBoost + Isolation Forest) + Explainable AI (SHAP) + PostgreSQL",
    version="1.0.0",
)

# Mở CORS để Mobile App (Expo) và Web gọi thoải mái
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Khởi tạo bộ não AI
ai_engine = PredictiveMaintenanceAI()

# Trạng thái Relay & bộ đếm chống báo động giả (Debounce) theo từng thiết bị
relay_states: Dict[str, bool] = {}
danger_streak: Dict[str, int] = {}
active_websockets: List[WebSocket] = []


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


# API 1: Wokwi ESP32 gửi dữ liệu cảm biến lên
@app.post("/api/v1/telemetry", response_model=TelemetryAck)
async def receive_telemetry(data: TelemetryIn, db: Session = Depends(get_db)):
    dev = data.device_id
    if dev not in relay_states:
        relay_states[dev] = True
        danger_streak[dev] = 0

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
    else:
        danger_streak[dev] = 0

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

    # Nếu là WARNING hoặc DANGER -> lưu thêm vào bảng incident_alerts
    if status in ("WARNING", "DANGER"):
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
    })

    return TelemetryAck(
        status=status,
        health_score=health_score,
        relay_command=current_relay,
    )


# API 2: Mobile App lấy thông số mới nhất
@app.get("/api/v1/telemetry/latest", response_model=TelemetryOut)
def get_latest_telemetry(device_id: str = "motor_01", db: Session = Depends(get_db)):
    log = (
        db.query(TelemetryLog)
        .filter(TelemetryLog.device_id == device_id)
        .order_by(TelemetryLog.created_at.desc())
        .first()
    )
    if not log:
        raise HTTPException(status_code=404, detail="Chưa có dữ liệu từ thiết bị này.")
    return TelemetryOut(
        device_id=log.device_id,
        temperature=log.temperature,
        vibration_rms=log.vibration_rms,
        status=log.status,
        health_score=log.health_score,
        relay_state=relay_states.get(device_id, log.relay_state),
        recommendation=log.recommendation,
        timestamp=log.created_at,
    )


# API 3: Mobile App lấy lịch sử vẽ biểu đồ (mặc định 30 điểm gần nhất)
@app.get("/api/v1/telemetry/history", response_model=List[TelemetryOut])
def get_telemetry_history(
    device_id: str = "motor_01", limit: int = 30, db: Session = Depends(get_db)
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
def get_alerts(device_id: str = "motor_01", limit: int = 30, db: Session = Depends(get_db)):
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


# API 5: Mobile App điều khiển bật/tắt Relay & Xác nhận bảo trì
@app.post("/api/v1/control/relay")
def control_relay(cmd: RelayControlIn, db: Session = Depends(get_db)):
    dev = cmd.device_id
    relay_states[dev] = cmd.relay_command
    if cmd.relay_command:
        danger_streak[dev] = 0
        # Đánh dấu các cảnh báo chưa xử lý thành đã bảo trì
        db.query(IncidentAlert).filter(
            IncidentAlert.device_id == dev, IncidentAlert.is_resolved == False
        ).update({"is_resolved": True, "resolved_note": cmd.note})
        db.commit()

    return {
        "device_id": dev,
        "relay_state": relay_states[dev],
        "message": "Đã cập nhật trạng thái Relay và ghi nhận bảo trì."
        if cmd.relay_command
        else "Đã ngắt Relay thủ công.",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


# WebSocket Real-time cho Mobile App
@app.websocket("/ws/telemetry")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    active_websockets.append(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        if websocket in active_websockets:
            active_websockets.remove(websocket)