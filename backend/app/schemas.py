from datetime import datetime
from typing import Optional
from pydantic import BaseModel, Field


# API 1: Request từ Wokwi ESP32 gửi lên
class TelemetryIn(BaseModel):
    device_id: str = Field(default="motor_01")
    temperature: float = Field(..., description="Nhiệt độ (°C)")
    vibration_rms: float = Field(..., ge=0.0, description="Độ rung RMS (g)")


# API 1: Response trả ngay về cho ESP32
class TelemetryAck(BaseModel):
    status: str
    health_score: int
    relay_command: bool


# API 2 & 3: Response trả về cho Mobile App (Latest & History)
class TelemetryOut(BaseModel):
    device_id: str
    temperature: float
    vibration_rms: float
    status: str
    health_score: int
    relay_state: bool
    recommendation: str
    timestamp: datetime


# API 4: Response danh sách sự cố
class AlertOut(BaseModel):
    id: int
    device_id: str
    status: str
    temperature: float
    vibration_rms: float
    recommendation: str
    is_resolved: bool
    resolved_note: Optional[str] = None
    timestamp: datetime


# API 5: Request điều khiển Relay / Xác nhận bảo trì từ App
class RelayControlIn(BaseModel):
    device_id: str = Field(default="motor_01")
    relay_command: bool
    note: Optional[str] = "Đã kiểm tra và bảo trì thiết bị"