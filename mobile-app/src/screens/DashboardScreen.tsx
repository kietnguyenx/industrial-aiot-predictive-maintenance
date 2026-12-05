import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Polyline } from "react-native-svg";
import {
  controlRelay,
  getAlerts,
  getLatestTelemetry,
  getTelemetryHistory,
  simulatePrediction,
  USE_MOCK,
} from "../services/api";
import { DEFAULT_DEVICE_ID } from "../services/mockData";
import {
  AlertItem,
  HealthStatus,
  SimulateResult,
  TelemetryLatest,
  TelemetryPoint,
} from "../types/telemetry";

function statusColor(status: HealthStatus): string {
  if (status === "NORMAL") return "#16a34a";
  if (status === "WARNING") return "#d97706";
  return "#dc2626";
}

function buildPoints(values: number[], width: number, height: number): string {
  if (!values.length) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  return values
    .map((v, i) => {
      const x = values.length === 1 ? width / 2 : (i / (values.length - 1)) * width;
      const y = height - ((v - min) / range) * (height - 16) - 8;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export default function DashboardScreen() {
  const [latest, setLatest] = useState<TelemetryLatest | null>(null);
  const [history, setHistory] = useState<TelemetryPoint[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // State cho What-If AI Simulator
  const [simTemp, setSimTemp] = useState("58");
  const [simVib, setSimVib] = useState("1.4");
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<SimulateResult | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setErrorMsg(null);
      const [latestData, historyData, alertData] = await Promise.all([
        getLatestTelemetry(DEFAULT_DEVICE_ID),
        getTelemetryHistory(DEFAULT_DEVICE_ID, 30),
        getAlerts(DEFAULT_DEVICE_ID),
      ]);
      setLatest(latestData);
      setHistory(historyData);
      setAlerts(alertData);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không tải được dữ liệu thiết bị");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const timer = setInterval(loadAll, 2000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const handleRelayToggle = async (nextState: boolean) => {
    setSubmitting(true);
    try {
      await controlRelay({
        device_id: DEFAULT_DEVICE_ID,
        relay_state: nextState,
        note: note.trim() || undefined,
      });
      setNote("");
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Điều khiển Relay thất bại");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAckMaintenance = async () => {
    setSubmitting(true);
    try {
      await controlRelay({
        device_id: DEFAULT_DEVICE_ID,
        acknowledged: true,
        note: note.trim() || "Đã xác nhận bảo trì",
      });
      setNote("");
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Xác nhận bảo trì thất bại");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunSimulation = async (overrideTemp?: number, overrideVib?: number) => {
    const t = overrideTemp ?? parseFloat(simTemp.replace(",", "."));
    const v = overrideVib ?? parseFloat(simVib.replace(",", "."));
    if (Number.isNaN(t) || Number.isNaN(v) || v < 0) {
      setErrorMsg("Vui lòng nhập Nhiệt độ và Độ rung (>= 0) hợp lệ để giả lập AI.");
      return;
    }
    if (overrideTemp !== undefined) setSimTemp(String(overrideTemp));
    if (overrideVib !== undefined) setSimVib(String(overrideVib));
    setSimLoading(true);
    try {
      setErrorMsg(null);
      const res = await simulatePrediction(t, v);
      setSimResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Chạy giả lập AI thất bại");
    } finally {
      setSimLoading(false);
    }
  };

  if (loading && !latest) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
        <Text style={styles.muted}>Đang tải dữ liệu {DEFAULT_DEVICE_ID}...</Text>
      </SafeAreaView>
    );
  }

  const badgeColor = statusColor(latest?.status ?? "NORMAL");
  const temps = history.map((h) => h.temperature);
  const vibs = history.map((h) => h.vibration_rms);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadAll(); }} />}
      >
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.title}>Giám sát {latest?.device_id ?? DEFAULT_DEVICE_ID}</Text>
            <Text style={styles.subtitle}>{USE_MOCK ? "Chế độ dữ liệu mô phỏng (Mock)" : "Kết nối Backend API"}</Text>
          </View>
          <View style={[styles.badge, { backgroundColor: badgeColor }]}>
            <Text style={styles.badgeText}>{latest?.status ?? "NORMAL"}</Text>
          </View>
        </View>

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        <View style={styles.grid}>
          <View style={styles.card}>
            <Text style={styles.label}>Nhiệt độ</Text>
            <Text style={styles.value}>{latest?.temperature?.toFixed(1) ?? "--"} °C</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.label}>Độ rung RMS</Text>
            <Text style={styles.value}>{latest?.vibration_rms?.toFixed(2) ?? "--"}</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.label}>Health Score</Text>
            <Text style={[styles.value, { color: badgeColor }]}>{latest?.health_score ?? "--"}%</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.label}>Trạng thái Relay</Text>
            <Text style={styles.value}>{latest?.relay_state ? "ON (Bật)" : "OFF (Ngắt)"}</Text>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Phân tích AI & Dự đoán hư hỏng (Dual-Model + XAI)</Text>

          <View style={styles.aiRow}>
            <Text style={styles.smallLabel}>Nguy cơ hư hỏng (XGBoost)</Text>
            <Text style={[styles.aiMetricValue, { color: badgeColor }]}>
              {(latest?.failure_probability ?? 0).toFixed(1)}%
            </Text>
          </View>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${Math.min(100, Math.max(2, latest?.failure_probability ?? 0))}%`,
                  backgroundColor: badgeColor,
                },
              ]}
            />
          </View>

          <View style={styles.aiRow}>
            <Text style={styles.smallLabel}>Phát hiện bất thường (Isolation Forest)</Text>
            <View
              style={[
                styles.miniBadge,
                { backgroundColor: latest?.is_anomaly ? "#fee2e2" : "#dcfce7" },
              ]}
            >
              <Text
                style={[
                  styles.miniBadgeText,
                  { color: latest?.is_anomaly ? "#b91c1c" : "#15803d" },
                ]}
              >
                {latest?.is_anomaly ? "Phát hiện bất thường" : "Bình thường"} (
                {(latest?.anomaly_score ?? 0).toFixed(2)})
              </Text>
            </View>
          </View>

          <View style={styles.aiRow}>
            <Text style={styles.smallLabel}>Xu hướng chuỗi thời gian (Sliding Window)</Text>
            <Text style={styles.trendText}>{latest?.trend_status ?? "Ổn định"}</Text>
          </View>

          <Text style={styles.smallLabel}>
            Explainable AI (TreeSHAP) — Tỷ lệ nguyên nhân gây rủi ro:
          </Text>
          <View style={styles.shapBar}>
            <View
              style={[
                styles.shapVib,
                { flex: Math.max(1, latest?.vib_contribution_pct ?? 50) },
              ]}
            />
            <View
              style={[
                styles.shapTemp,
                { flex: Math.max(1, latest?.temp_contribution_pct ?? 50) },
              ]}
            />
          </View>
          <View style={styles.aiRow}>
            <Text style={[styles.legendText, { color: "#2563eb", fontWeight: "700" }]}>
              ● Rung động: {latest?.vib_contribution_pct ?? 50}%
            </Text>
            <Text style={[styles.legendText, { color: "#ea580c", fontWeight: "700" }]}>
              ● Nhiệt độ: {latest?.temp_contribution_pct ?? 50}%
            </Text>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Khuyến nghị vận hành (XAI)</Text>
          <Text style={styles.bodyText}>{latest?.recommendation ?? "Chưa có khuyến nghị."}</Text>
          <Text style={styles.legendText}>
            Ngưỡng Health Score: NORMAL (75–100%) · WARNING (40–74%) · DANGER (0–39%)
          </Text>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Biến thiên 30 điểm gần nhất</Text>
          <Text style={styles.smallLabel}>Nhiệt độ (°C)</Text>
          <Svg width={290} height={70}>
            <Polyline
              fill="none"
              stroke="#ef4444"
              strokeWidth="2.2"
              points={buildPoints(temps, 290, 70)}
            />
          </Svg>
          <Text style={styles.smallLabel}>Độ rung RMS</Text>
          <Svg width={290} height={70}>
            <Polyline
              fill="none"
              stroke="#2563eb"
              strokeWidth="2.2"
              points={buildPoints(vibs, 290, 70)}
            />
          </Svg>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Điều khiển Relay & Bảo trì</Text>
          <View style={styles.switchRow}>
            <Text style={styles.bodyText}>Cấp nguồn Relay ({latest?.relay_state ? "ON" : "OFF"})</Text>
            <Switch
              value={Boolean(latest?.relay_state)}
              disabled={submitting}
              onValueChange={handleRelayToggle}
            />
          </View>
          <TextInput
            style={styles.input}
            placeholder="Ghi chú bảo trì / lý do thao tác..."
            value={note}
            onChangeText={setNote}
          />
          <TouchableOpacity
            style={[styles.button, submitting && styles.buttonDisabled]}
            disabled={submitting}
            onPress={handleAckMaintenance}
          >
            <Text style={styles.buttonText}>
              {submitting ? "Đang gửi..." : "Xác nhận bảo trì & ghi nhận"}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Thử nghiệm dự đoán AI (What-If Simulator)</Text>
          <Text style={styles.legendText}>
            Nhập thử thông số bất kỳ để kiểm chứng mô hình ML mà không ảnh hưởng thiết bị thật.
          </Text>
          <View style={styles.presetRow}>
            <TouchableOpacity
              style={styles.presetChip}
              onPress={() => handleRunSimulation(32, 0.3)}
            >
              <Text style={styles.presetText}>Bình thường</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.presetChip}
              onPress={() => handleRunSimulation(40, 1.4)}
            >
              <Text style={styles.presetText}>Rung bất thường</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.presetChip}
              onPress={() => handleRunSimulation(76, 2.4)}
            >
              <Text style={styles.presetText}>Quá nhiệt + Rung</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.simInputRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.smallLabel}>Nhiệt độ (°C)</Text>
              <TextInput
                style={styles.input}
                keyboardType="decimal-pad"
                value={simTemp}
                onChangeText={setSimTemp}
                placeholder="VD: 58"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.smallLabel}>Độ rung (g)</Text>
              <TextInput
                style={styles.input}
                keyboardType="decimal-pad"
                value={simVib}
                onChangeText={setSimVib}
                placeholder="VD: 1.4"
              />
            </View>
          </View>
          <TouchableOpacity
            style={[styles.simButton, simLoading && styles.buttonDisabled]}
            disabled={simLoading}
            onPress={() => handleRunSimulation()}
          >
            <Text style={styles.buttonText}>
              {simLoading ? "Đang chạy Dual-Model AI..." : "Chạy thử dự đoán AI"}
            </Text>
          </TouchableOpacity>

          {simResult ? (
            <View
              style={[
                styles.simResultBox,
                { borderLeftColor: statusColor(simResult.status) },
              ]}
            >
              <Text style={[styles.alertTag, { color: statusColor(simResult.status) }]}>
                Kết quả AI: {simResult.status} · Health Score: {simResult.health_score}% · Nguy cơ:{" "}
                {simResult.failure_probability.toFixed(1)}%
              </Text>
              <Text style={styles.legendText}>
                Isolation Forest: {simResult.is_anomaly ? "Bất thường" : "Bình thường"} (
                {simResult.anomaly_score.toFixed(2)}) | TreeSHAP: Rung {simResult.vib_contribution_pct}% · Nhiệt{" "}
                {simResult.temp_contribution_pct}%
              </Text>
              <Text style={styles.bodyText}>{simResult.recommendation}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Cảnh báo gần đây ({alerts.length})</Text>
          {alerts.length === 0 ? (
            <Text style={styles.muted}>Không có cảnh báo nào.</Text>
          ) : (
            alerts.map((a) => (
              <View key={a.id} style={styles.alertItem}>
                <Text style={[styles.alertTag, { color: statusColor(a.status) }]}>
                  [{a.status}] {a.acknowledged ? "(Đã xác nhận)" : "(Chưa xử lý)"}
                </Text>
                <Text style={styles.bodyText}>{a.message}</Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f3f4f6" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16 },
  container: { padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 20, fontWeight: "700", color: "#111827" },
  subtitle: { fontSize: 12, color: "#4b5563", marginTop: 2 },
  badge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  badgeText: { color: "#ffffff", fontWeight: "700", fontSize: 12 },
  errorBox: { backgroundColor: "#fee2e2", padding: 10, borderRadius: 8 },
  errorText: { color: "#991b1b", fontSize: 13 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  card: {
    width: "48%",
    backgroundColor: "#ffffff",
    padding: 12,
    borderRadius: 10,
    elevation: 1,
  },
  label: { fontSize: 12, color: "#6b7280" },
  value: { fontSize: 18, fontWeight: "700", color: "#111827", marginTop: 4 },
  sectionCard: { backgroundColor: "#ffffff", padding: 14, borderRadius: 10, gap: 8, elevation: 1 },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: "#111827" },
  smallLabel: { fontSize: 12, color: "#4b5563", marginTop: 4 },
  bodyText: { fontSize: 13, color: "#1f2937", lineHeight: 19 },
  legendText: { fontSize: 11, color: "#6b7280", marginTop: 4 },
  muted: { fontSize: 13, color: "#6b7280" },
  switchRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  input: {
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    backgroundColor: "#f9fafb",
  },
  button: {
    backgroundColor: "#2563eb",
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: "#ffffff", fontWeight: "600", fontSize: 14 },
  alertItem: { borderTopWidth: 1, borderTopColor: "#e5e7eb", paddingTop: 8, gap: 2 },
  alertTag: { fontSize: 12, fontWeight: "700" },
  aiRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  aiMetricValue: { fontSize: 15, fontWeight: "700" },
  progressTrack: {
    height: 10,
    backgroundColor: "#e5e7eb",
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: { height: "100%", borderRadius: 999 },
  miniBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  miniBadgeText: { fontSize: 11, fontWeight: "700" },
  trendText: { fontSize: 12, fontWeight: "700", color: "#1f2937" },
  shapBar: {
    flexDirection: "row",
    height: 12,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "#e5e7eb",
  },
  shapVib: { backgroundColor: "#2563eb" },
  shapTemp: { backgroundColor: "#ea580c" },
  presetRow: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  presetChip: {
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#bfdbfe",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  presetText: { fontSize: 11, fontWeight: "600", color: "#1d4ed8" },
  simInputRow: { flexDirection: "row", gap: 10 },
  simButton: {
    backgroundColor: "#7c3aed",
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
  },
  simResultBox: {
    backgroundColor: "#f9fafb",
    borderLeftWidth: 4,
    padding: 10,
    borderRadius: 6,
    gap: 4,
  },
});