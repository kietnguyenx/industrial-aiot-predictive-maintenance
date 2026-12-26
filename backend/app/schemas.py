from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field


# API 1: Request từ Wokwi ESP32 gửi lên
class TelemetryIn(BaseModel):
    device_id: str = Field(default="motor_01", min_length=1, max_length=50)
    temperature: float = Field(
        ..., ge=-50.0, le=500.0, allow_inf_nan=False, description="Nhiệt độ (°C)"
    )
    vibration_rms: float = Field(
        ..., ge=0.0, le=50.0, allow_inf_nan=False, description="Độ rung RMS (g)"
    )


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
    # Thông số AI & Explainable AI (XAI) hiển thị trực quan trên App
    failure_probability: float = 0.0
    xgb_probability: float = 0.0
    anomaly_score: float = 0.0
    is_anomaly: bool = False
    vib_contribution_pct: int = 50
    temp_contribution_pct: int = 50
    trend_status: str = "Ổn định"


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
    device_id: str = Field(default="motor_01", min_length=1, max_length=50)
    relay_command: bool
    note: Optional[str] = Field(
        default="Đã kiểm tra và bảo trì thiết bị", max_length=500
    )


# API 6: AI Simulator (Dự đoán thử không ảnh hưởng thiết bị thật)
class SimulateIn(BaseModel):
    temperature: float = Field(
        ..., ge=-50.0, le=500.0, allow_inf_nan=False, description="Nhiệt độ giả định (°C)"
    )
    vibration_rms: float = Field(
        ..., ge=0.0, le=50.0, allow_inf_nan=False, description="Độ rung giả định (g)"
    )


class SimulateOut(BaseModel):
    status: str
    health_score: int
    failure_probability: float
    xgb_probability: float
    anomaly_score: float
    is_anomaly: bool
    vib_contribution_pct: int
    temp_contribution_pct: int
    recommendation: str


# AUTH & RBAC Schemas
class LoginIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=50)
    password: str = Field(..., min_length=1, max_length=128)


class RegisterIn(BaseModel):
    username: str
    password: str
    full_name: str


class UserRoleUpdateIn(BaseModel):
    role: Literal["admin", "staff"]


class UserOut(BaseModel):
    id: int
    username: str
    full_name: str
    role: str


class LoginOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class UserAdminOut(BaseModel):
    id: int
    username: str
    full_name: str
    role: str
    is_active: bool
    created_at: datetime
