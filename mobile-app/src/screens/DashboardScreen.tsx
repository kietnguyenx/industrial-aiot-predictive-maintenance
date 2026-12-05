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
import { controlRelay, getAlerts, getLatestTelemetry, getTelemetryHistory, USE_MOCK } from "../services/api";
import { DEFAULT_DEVICE_ID } from "../services/mockData";
import { AlertItem, HealthStatus, TelemetryLatest, TelemetryPoint } from "../types/telemetry";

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
    const timer = setInterval(loadAll, 5000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const handleRelayToggle = async (nextState: boolean) => {
    setSubmitting(true);
    try {
      const updated = await controlRelay({
        device_id: DEFAULT_DEVICE_ID,
        relay_state: nextState,
        note: note.trim() || undefined,
      });
      setLatest(updated);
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
      const updated = await controlRelay({
        device_id: DEFAULT_DEVICE_ID,
        acknowledged: true,
        note: note.trim() || "Đã xác nhận bảo trì",
      });
      setLatest(updated);
      setNote("");
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Xác nhận bảo trì thất bại");
    } finally {
      setSubmitting(false);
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
          <Text style={styles.sectionTitle}>Khuyến nghị vận hành</Text>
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
});