import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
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
} from "../services/api";
import { DEFAULT_DEVICE_ID } from "../services/mockData";
import {
  AlertItem,
  HealthStatus,
  SimulateResult,
  TelemetryLatest,
  TelemetryPoint,
} from "../types/telemetry";

type ActiveTab = "monitor" | "ai";
type ChartMetric = "vib" | "temp";

const CHART_WIDTH = Math.max(240, Dimensions.get("window").width - 68);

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
  const [activeTab, setActiveTab] = useState<ActiveTab>("monitor");
  const [chartMetric, setChartMetric] = useState<ChartMetric>("vib");

  const [latest, setLatest] = useState<TelemetryLatest | null>(null);
  const [history, setHistory] = useState<TelemetryPoint[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // What-If AI Simulator
  const [simTemp, setSimTemp] = useState("58");
  const [simVib, setSimVib] = useState("1.4");
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<SimulateResult | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [latestData, historyData, alertData] = await Promise.all([
        getLatestTelemetry(DEFAULT_DEVICE_ID),
        getTelemetryHistory(DEFAULT_DEVICE_ID, 30),
        getAlerts(DEFAULT_DEVICE_ID),
      ]);
      setLatest(latestData);
      setHistory(historyData);
      setAlerts(alertData);
      setStatusNotice(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("404")) {
        setStatusNotice("Đang chờ tín hiệu đầu tiên từ Wokwi ESP32...");
      } else {
        setStatusNotice("Đang kết nối lại máy chủ AI Render...");
      }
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
        note: note.trim() || (nextState ? "Bật nguồn thiết bị" : "Ngắt nguồn khẩn cấp"),
      });
      await loadAll();
    } catch {
      setStatusNotice("Không gửi được lệnh Relay. Thử lại sau vài giây.");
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
        relay_state: true,
        note: note.trim() || "Đã kiểm tra & bảo trì thiết bị",
      });
      setNote("");
      await loadAll();
    } catch {
      setStatusNotice("Xác nhận bảo trì thất bại.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunSimulation = async (overrideTemp?: number, overrideVib?: number) => {
    const t = overrideTemp ?? parseFloat(simTemp.replace(",", "."));
    const v = overrideVib ?? parseFloat(simVib.replace(",", "."));
    if (Number.isNaN(t) || Number.isNaN(v) || v < 0) {
      setStatusNotice("Nhập Nhiệt độ và Độ rung (>= 0) hợp lệ.");
      return;
    }
    if (overrideTemp !== undefined) setSimTemp(String(overrideTemp));
    if (overrideVib !== undefined) setSimVib(String(overrideVib));

    setSimLoading(true);
    try {
      setStatusNotice(null);
      const res = await simulatePrediction(t, v);
      setSimResult(res);
    } catch {
      setStatusNotice("API giả lập đang khởi động trên Render, thử bấm lại sau 10 giây.");
    } finally {
      setSimLoading(false);
    }
  };

  if (loading && !latest && !statusNotice) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
        <Text style={styles.muted}>Đang kết nối hệ thống AIoT...</Text>
      </SafeAreaView>
    );
  }

  const currentStatus: HealthStatus = latest?.status ?? "NORMAL";
  const badgeColor = statusColor(currentStatus);
  const chartValues =
    chartMetric === "vib"
      ? history.map((h) => h.vibration_rms)
      : history.map((h) => h.temperature);
  const unresolvedCount = alerts.filter((a) => !a.acknowledged).length;

  return (
    <SafeAreaView style={styles.safe}>
      {/* TOP BAR */}
      <View style={styles.topBar}>
        <View>
          <Text style={styles.appTitle}>AIoT Guard · {latest?.device_id ?? DEFAULT_DEVICE_ID}</Text>
          <Text style={styles.liveSub}>● LIVE · Dual-Model + TreeSHAP</Text>
        </View>
        <View style={[styles.statusPill, { backgroundColor: badgeColor }]}>
          <Text style={styles.statusPillText}>{currentStatus}</Text>
        </View>
      </View>

      {statusNotice ? (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText}>{statusNotice}</Text>
        </View>
      ) : null}

      {/* BODY CONTENT */}
      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadAll();
            }}
          />
        }
      >
        {activeTab === "monitor" ? (
          <>
            {/* HERO HEALTH & AI RISK CARD */}
            <View style={styles.heroCard}>
              <View style={styles.heroLeft}>
                <Text style={styles.heroLabel}>HEALTH SCORE</Text>
                <Text style={[styles.heroScore, { color: badgeColor }]}>
                  {latest?.health_score ?? "--"}%
                </Text>
                <Text style={styles.heroSub}>Xu hướng: {latest?.trend_status ?? "Ổn định"}</Text>
              </View>
              <View style={styles.heroDivider} />
              <View style={styles.heroRight}>
                <Text style={styles.metricLine}>
                  XGBoost Risk:{" "}
                  <Text style={{ fontWeight: "700", color: badgeColor }}>
                    {(latest?.failure_probability ?? 0).toFixed(1)}%
                  </Text>
                </Text>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.min(100, Math.max(3, latest?.failure_probability ?? 0))}%`,
                        backgroundColor: badgeColor,
                      },
                    ]}
                  />
                </View>
                <Text style={styles.metricLine}>
                  Isolation Forest:{" "}
                  <Text
                    style={{
                      fontWeight: "700",
                      color: latest?.is_anomaly ? "#dc2626" : "#16a34a",
                    }}
                  >
                    {latest?.is_anomaly ? "Bất thường" : "Ổn định"} (
                    {(latest?.anomaly_score ?? 0).toFixed(2)})
                  </Text>
                </Text>
              </View>
            </View>

            {/* 3 COMPACT SENSOR & RELAY CARDS */}
            <View style={styles.tripleRow}>
              <View style={styles.miniCard}>
                <Text style={styles.miniLabel}>Nhiệt độ</Text>
                <Text style={styles.miniValue}>
                  {latest ? `${latest.temperature.toFixed(1)}°C` : "--"}
                </Text>
              </View>
              <View style={styles.miniCard}>
                <Text style={styles.miniLabel}>Độ rung</Text>
                <Text style={styles.miniValue}>
                  {latest ? `${latest.vibration_rms.toFixed(2)}g` : "--"}
                </Text>
              </View>
              <View style={styles.miniCard}>
                <Text style={styles.miniLabel}>Relay</Text>
                <View style={styles.relayCompact}>
                  <Switch
                    value={Boolean(latest?.relay_state)}
                    disabled={submitting}
                    onValueChange={handleRelayToggle}
                  />
                </View>
              </View>
            </View>

            {/* EXPLAINABLE AI (SHAP) CARD */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Explainable AI (TreeSHAP)</Text>
                <Text style={styles.smallMuted}>Tỷ lệ nguyên nhân</Text>
              </View>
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
              <View style={styles.rowBetween}>
                <Text style={[styles.chipLabel, { color: "#2563eb" }]}>
                  ● Rung động {latest?.vib_contribution_pct ?? 50}%
                </Text>
                <Text style={[styles.chipLabel, { color: "#ea580c" }]}>
                  ● Nhiệt độ {latest?.temp_contribution_pct ?? 50}%
                </Text>
              </View>
              <Text style={styles.recText} numberOfLines={3}>
                {latest?.recommendation ?? "Thiết bị đang vận hành ổn định."}
              </Text>
            </View>

            {/* SINGLE SWITCHABLE REALTIME CHART */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Biểu đồ Real-time</Text>
                <View style={styles.segmentWrap}>
                  <TouchableOpacity
                    style={[
                      styles.segmentBtn,
                      chartMetric === "vib" && styles.segmentActive,
                    ]}
                    onPress={() => setChartMetric("vib")}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        chartMetric === "vib" && styles.segmentTextActive,
                      ]}
                    >
                      Rung (g)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.segmentBtn,
                      chartMetric === "temp" && styles.segmentActive,
                    ]}
                    onPress={() => setChartMetric("temp")}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        chartMetric === "temp" && styles.segmentTextActive,
                      ]}
                    >
                      Nhiệt (°C)
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
              <Svg width={CHART_WIDTH} height={82}>
                <Polyline
                  fill="none"
                  stroke={chartMetric === "vib" ? "#2563eb" : "#ef4444"}
                  strokeWidth="2.5"
                  points={buildPoints(chartValues, CHART_WIDTH, 82)}
                />
              </Svg>
            </View>
          </>
        ) : (
          <>
            {/* TAB 2: WHAT-IF AI SIMULATOR */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Giả lập dự đoán AI (What-If)</Text>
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
                  <Text style={styles.presetText}>Rung mạnh</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.presetChip}
                  onPress={() => handleRunSimulation(76, 2.4)}
                >
                  <Text style={styles.presetText}>Quá nhiệt</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.simRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.miniLabel}>Nhiệt độ (°C)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={simTemp}
                    onChangeText={setSimTemp}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.miniLabel}>Độ rung (g)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={simVib}
                    onChangeText={setSimVib}
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.purpleBtn, simLoading && styles.btnDisabled]}
                disabled={simLoading}
                onPress={() => handleRunSimulation()}
              >
                <Text style={styles.btnText}>
                  {simLoading ? "Đang dự đoán..." : "Chạy thử mô hình AI"}
                </Text>
              </TouchableOpacity>

              {simResult ? (
                <View
                  style={[
                    styles.simResult,
                    { borderLeftColor: statusColor(simResult.status) },
                  ]}
                >
                  <Text
                    style={[
                      styles.alertTitle,
                      { color: statusColor(simResult.status) },
                    ]}
                  >
                    {simResult.status} · Health {simResult.health_score}% · Risk{" "}
                    {simResult.failure_probability.toFixed(1)}%
                  </Text>
                  <Text style={styles.smallMuted}>
                    TreeSHAP: Rung {simResult.vib_contribution_pct}% · Nhiệt{" "}
                    {simResult.temp_contribution_pct}% | IF:{" "}
                    {simResult.is_anomaly ? "Bất thường" : "Ổn định"}
                  </Text>
                  <Text style={styles.recText}>{simResult.recommendation}</Text>
                </View>
              ) : null}
            </View>

            {/* MAINTENANCE ACTION */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Bảo trì & Khôi phục Relay</Text>
              <TextInput
                style={styles.input}
                placeholder="Ghi chú kiểm tra / bảo trì..."
                value={note}
                onChangeText={setNote}
              />
              <TouchableOpacity
                style={[styles.primaryBtn, submitting && styles.btnDisabled]}
                disabled={submitting}
                onPress={handleAckMaintenance}
              >
                <Text style={styles.btnText}>
                  {submitting ? "Đang gửi..." : "Xác nhận bảo trì & Bật Relay"}
                </Text>
              </TouchableOpacity>
            </View>

            {/* RECENT ALERTS */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Nhật ký sự cố ({alerts.length})</Text>
              {alerts.length === 0 ? (
                <Text style={styles.smallMuted}>Chưa ghi nhận sự cố nào.</Text>
              ) : (
                alerts.slice(0, 10).map((a) => (
                  <View key={a.id} style={styles.alertRow}>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.alertTitle, { color: statusColor(a.status) }]}>
                        {a.status}
                      </Text>
                      <Text style={styles.smallMuted}>
                        {a.acknowledged ? "Đã xử lý" : "Chưa xử lý"}
                      </Text>
                    </View>
                    <Text style={styles.recText} numberOfLines={2}>
                      {a.message}
                    </Text>
                  </View>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>

      {/* BOTTOM TAB BAR */}
      <View style={styles.tabBar}>
        <TouchableOpacity
          style={[styles.tabItem, activeTab === "monitor" && styles.tabItemActive]}
          onPress={() => setActiveTab("monitor")}
        >
          <Text style={[styles.tabIcon, activeTab === "monitor" && styles.tabTextActive]}>
            📊
          </Text>
          <Text style={[styles.tabLabel, activeTab === "monitor" && styles.tabTextActive]}>
            Giám sát
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabItem, activeTab === "ai" && styles.tabItemActive]}
          onPress={() => setActiveTab("ai")}
        >
          <View style={styles.tabIconWrap}>
            <Text style={[styles.tabIcon, activeTab === "ai" && styles.tabTextActive]}>
              🤖
            </Text>
            {unresolvedCount > 0 ? (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>
                  {unresolvedCount > 9 ? "9+" : unresolvedCount}
                </Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.tabLabel, activeTab === "ai" && styles.tabTextActive]}>
            AI & Sự cố
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f1f5f9" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  muted: { fontSize: 13, color: "#64748b" },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  appTitle: { fontSize: 17, fontWeight: "800", color: "#0f172a" },
  liveSub: { fontSize: 11, color: "#16a34a", fontWeight: "600", marginTop: 2 },
  statusPill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  statusPillText: { color: "#ffffff", fontWeight: "800", fontSize: 11 },
  noticeBar: {
    backgroundColor: "#eff6ff",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#bfdbfe",
  },
  noticeText: { fontSize: 12, color: "#1d4ed8", fontWeight: "500" },
  body: { flex: 1 },
  container: { padding: 14, gap: 12, paddingBottom: 20 },

  heroCard: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 14,
    alignItems: "center",
    elevation: 1,
  },
  heroLeft: { width: "40%", alignItems: "center" },
  heroLabel: { fontSize: 10, fontWeight: "700", color: "#64748b", letterSpacing: 0.6 },
  heroScore: { fontSize: 32, fontWeight: "800", marginVertical: 2 },
  heroSub: { fontSize: 11, color: "#475569", textAlign: "center" },
  heroDivider: { width: 1, height: "85%", backgroundColor: "#e2e8f0", marginHorizontal: 10 },
  heroRight: { flex: 1, gap: 6 },
  metricLine: { fontSize: 12, color: "#334155" },
  progressTrack: { height: 8, backgroundColor: "#e2e8f0", borderRadius: 999, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 999 },

  tripleRow: { flexDirection: "row", gap: 8 },
  miniCard: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 12,
    padding: 10,
    alignItems: "center",
    justifyContent: "center",
    elevation: 1,
  },
  miniLabel: { fontSize: 11, color: "#64748b", marginBottom: 4 },
  miniValue: { fontSize: 16, fontWeight: "800", color: "#0f172a" },
  relayCompact: { height: 26, justifyContent: "center" },

  card: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 14,
    gap: 8,
    elevation: 1,
  },
  cardTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  smallMuted: { fontSize: 11, color: "#64748b" },
  shapBar: {
    flexDirection: "row",
    height: 10,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "#e2e8f0",
  },
  shapVib: { backgroundColor: "#2563eb" },
  shapTemp: { backgroundColor: "#ea580c" },
  chipLabel: { fontSize: 11, fontWeight: "700" },
  recText: { fontSize: 12, color: "#334155", lineHeight: 17 },

  segmentWrap: {
    flexDirection: "row",
    backgroundColor: "#f1f5f9",
    borderRadius: 8,
    padding: 2,
  },
  segmentBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  segmentActive: { backgroundColor: "#ffffff" },
  segmentText: { fontSize: 11, color: "#64748b", fontWeight: "600" },
  segmentTextActive: { color: "#0f172a" },

  presetRow: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  presetChip: {
    backgroundColor: "#f5f3ff",
    borderWidth: 1,
    borderColor: "#ddd6fe",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  presetText: { fontSize: 11, fontWeight: "700", color: "#6d28d9" },
  simRow: { flexDirection: "row", gap: 10 },
  input: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    backgroundColor: "#f8fafc",
  },
  purpleBtn: {
    backgroundColor: "#7c3aed",
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
  primaryBtn: {
    backgroundColor: "#2563eb",
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: "#ffffff", fontWeight: "700", fontSize: 13 },
  simResult: {
    backgroundColor: "#f8fafc",
    borderLeftWidth: 4,
    padding: 10,
    borderRadius: 8,
    gap: 4,
  },
  alertRow: {
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
    paddingTop: 8,
    gap: 2,
  },
  alertTitle: { fontSize: 12, fontWeight: "800" },

  tabBar: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 4,
    borderRadius: 10,
  },
  tabItemActive: { backgroundColor: "#eff6ff" },
  tabIconWrap: { position: "relative" },
  tabIcon: { fontSize: 18 },
  tabLabel: { fontSize: 11, fontWeight: "600", color: "#64748b", marginTop: 2 },
  tabTextActive: { color: "#2563eb", fontWeight: "800" },
  tabBadge: {
    position: "absolute",
    top: -4,
    right: -12,
    backgroundColor: "#dc2626",
    borderRadius: 999,
    minWidth: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  tabBadgeText: { color: "#ffffff", fontSize: 9, fontWeight: "800" },
});
