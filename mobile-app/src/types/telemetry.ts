export type HealthStatus = "NORMAL" | "WARNING" | "DANGER";

export interface TelemetryLatest {
  device_id: string;
  temperature: number;
  vibration_rms: number;
  health_score: number;
  status: HealthStatus;
  relay_state: boolean;
  recommendation: string;
  timestamp: string;
  // Chỉ số AI & Explainable AI (XAI)
  failure_probability?: number;
  xgb_probability?: number;
  anomaly_score?: number;
  is_anomaly?: boolean;
  vib_contribution_pct?: number;
  temp_contribution_pct?: number;
  trend_status?: string;
}

export interface SimulateResult {
  status: HealthStatus;
  health_score: number;
  failure_probability: number;
  xgb_probability: number;
  anomaly_score: number;
  is_anomaly: boolean;
  vib_contribution_pct: number;
  temp_contribution_pct: number;
  recommendation: string;
}

export interface TelemetryPoint {
  timestamp: string;
  temperature: number;
  vibration_rms: number;
  health_score: number;
  status: HealthStatus;
}

export interface AlertItem {
  id: string;
  device_id: string;
  status: Exclude<HealthStatus, "NORMAL">;
  message: string;
  created_at: string;
  acknowledged?: boolean;
  temperature?: number;
  vibration_rms?: number;
  resolved_note?: string | null;
}

export interface ControlRelayRequest {
  device_id: string;
  relay_state?: boolean;
  acknowledged?: boolean;
  note?: string;
}