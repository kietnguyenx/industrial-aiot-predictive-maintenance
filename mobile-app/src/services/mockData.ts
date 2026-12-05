import { AlertItem, TelemetryLatest, TelemetryPoint } from "../types/telemetry";

export const DEFAULT_DEVICE_ID = "motor_01";

export const MOCK_LATEST: TelemetryLatest = {
  device_id: DEFAULT_DEVICE_ID,
  temperature: 36.5,
  vibration_rms: 0.42,
  health_score: 91,
  status: "NORMAL",
  relay_state: true,
  recommendation: "Thiết bị vận hành ổn định. Tiếp tục theo dõi định kỳ.",
  timestamp: new Date().toISOString(),
};

export const MOCK_HISTORY: TelemetryPoint[] = Array.from({ length: 30 }, (_, idx) => {
  const offsetSeconds = (idx - 29) * 2;
  const temperature = Number((35 + Math.sin(idx * 0.4) * 3 + (idx > 24 ? 15 : 0)).toFixed(1));
  const vibration_rms = Number((0.4 + Math.cos(idx * 0.35) * 0.15 + (idx > 25 ? 0.6 : 0)).toFixed(2));
  const health_score = temperature > 50 || vibration_rms > 0.9 ? 58 : 90;
  const status = health_score >= 75 ? "NORMAL" : health_score >= 40 ? "WARNING" : "DANGER";

  return {
    timestamp: new Date(Date.now() + offsetSeconds * 1000).toISOString(),
    temperature,
    vibration_rms,
    health_score,
    status,
  };
});

export const MOCK_ALERTS: AlertItem[] = [
  {
    id: "alert-01",
    device_id: DEFAULT_DEVICE_ID,
    status: "WARNING",
    message: "Nhiệt độ hoặc độ rung vượt ngưỡng cảnh báo tạm thời.",
    created_at: new Date(Date.now() - 120000).toISOString(),
    acknowledged: false,
  },
];