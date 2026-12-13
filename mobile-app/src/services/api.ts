import { AlertItem, ControlRelayRequest, SimulateResult, TelemetryLatest, TelemetryPoint } from "../types/telemetry";
import { DEFAULT_DEVICE_ID, MOCK_ALERTS, MOCK_HISTORY, MOCK_LATEST } from "./mockData";

export const API_BASE_URL = "https://industrial-aiot-predictive-maintenance.onrender.com/api/v1";
export const USE_MOCK = false;

let mockState: TelemetryLatest = { ...MOCK_LATEST };
let mockAlerts: AlertItem[] = [...MOCK_ALERTS];

function deriveStatus(score: number): "NORMAL" | "WARNING" | "DANGER" {
  if (score >= 75) return "NORMAL";
  if (score >= 40) return "WARNING";
  return "DANGER";
}

export async function getLatestTelemetry(deviceId = DEFAULT_DEVICE_ID): Promise<TelemetryLatest> {
  if (USE_MOCK) {
    return { ...mockState, device_id: deviceId, timestamp: new Date().toISOString() };
  }

  const res = await fetch(`${API_BASE_URL}/telemetry/latest?device_id=${encodeURIComponent(deviceId)}`);
  if (!res.ok) throw new Error(`GET /telemetry/latest failed (${res.status})`);
  return res.json();
}

export async function getTelemetryHistory(
  deviceId = DEFAULT_DEVICE_ID,
  limit = 30
): Promise<TelemetryPoint[]> {
  if (USE_MOCK) {
    return MOCK_HISTORY.slice(-limit);
  }

  const res = await fetch(
    `${API_BASE_URL}/telemetry/history?device_id=${encodeURIComponent(deviceId)}&limit=${limit}`
  );
  if (!res.ok) throw new Error(`GET /telemetry/history failed (${res.status})`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.items ?? [];
}

export async function getAlerts(deviceId = DEFAULT_DEVICE_ID): Promise<AlertItem[]> {
  if (USE_MOCK) {
    return [...mockAlerts];
  }

  const res = await fetch(`${API_BASE_URL}/alerts?device_id=${encodeURIComponent(deviceId)}`);
  if (!res.ok) throw new Error(`GET /alerts failed (${res.status})`);
  const data = await res.json();
  const list = Array.isArray(data) ? data : data.items ?? [];
  return list.map((item: any) => ({
    id: String(item.id),
    device_id: item.device_id,
    status: item.status,
    message: item.recommendation ?? item.message ?? "",
    created_at: item.timestamp ?? item.created_at ?? "",
    acknowledged: Boolean(item.is_resolved ?? item.acknowledged),
    temperature: typeof item.temperature === "number" ? item.temperature : undefined,
    vibration_rms: typeof item.vibration_rms === "number" ? item.vibration_rms : undefined,
    resolved_note: item.resolved_note ?? null,
  }));
}

export async function controlRelay(payload: ControlRelayRequest): Promise<TelemetryLatest> {
  if (USE_MOCK) {
    const nextRelay = payload.relay_state ?? mockState.relay_state;
    const nextScore = nextRelay ? 90 : 30;
    const nextStatus = deriveStatus(nextScore);

    mockState = {
      ...mockState,
      device_id: payload.device_id || DEFAULT_DEVICE_ID,
      relay_state: nextRelay,
      health_score: nextScore,
      status: nextStatus,
      recommendation: nextRelay
        ? "Relay đang bật — thiết bị cấp nguồn bình thường."
        : `Relay đã ngắt${payload.note ? ` (${payload.note})` : " để bảo trì/an toàn"}.`,
      timestamp: new Date().toISOString(),
    };

    if (payload.acknowledged) {
      mockAlerts = mockAlerts.map((item) => ({ ...item, acknowledged: true }));
    }

    return { ...mockState };
  }

  const res = await fetch(`${API_BASE_URL}/control/relay`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      device_id: payload.device_id || DEFAULT_DEVICE_ID,
      relay_command: payload.relay_state ?? true,
      note: payload.note ?? "Đã kiểm tra và bảo trì thiết bị",
    }),
  });
  if (!res.ok) throw new Error(`POST /control/relay failed (${res.status})`);
  return res.json();
}

export async function simulatePrediction(
  temperature: number,
  vibrationRms: number
): Promise<SimulateResult> {
  const res = await fetch(`${API_BASE_URL}/predict/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      temperature,
      vibration_rms: vibrationRms,
    }),
  });
  if (!res.ok) throw new Error(`POST /predict/simulate failed (${res.status})`);
  return res.json();
}