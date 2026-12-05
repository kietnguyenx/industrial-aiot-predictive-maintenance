from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Float, Boolean, Text, DateTime
from .database import Base


class TelemetryLog(Base):
    __tablename__ = "telemetry_logs"

    id = Column(Integer, primary_key=True, index=True)
    device_id = Column(String(50), index=True, nullable=False)
    temperature = Column(Float, nullable=False)
    vibration_rms = Column(Float, nullable=False)
    health_score = Column(Integer, nullable=False)
    status = Column(String(20), nullable=False)  # NORMAL / WARNING / DANGER
    relay_state = Column(Boolean, default=True, nullable=False)
    recommendation = Column(Text, default="", nullable=False)
    created_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )


class IncidentAlert(Base):
    __tablename__ = "incident_alerts"

    id = Column(Integer, primary_key=True, index=True)
    device_id = Column(String(50), index=True, nullable=False)
    status = Column(String(20), nullable=False)  # WARNING / DANGER
    temperature = Column(Float, nullable=False)
    vibration_rms = Column(Float, nullable=False)
    recommendation = Column(Text, nullable=False)
    is_resolved = Column(Boolean, default=False, nullable=False)
    resolved_note = Column(Text, nullable=True)
    created_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )