import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Modal,
  Pressable,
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

const CHART_WIDTH = Math.max(240, Dimensions.get("window").width - 64);

function statusColor(status: HealthStatus): string {
  if (status === "NORMAL") return "#16a34a";
  if (status === "WARNING") return "#d97706";
  return "#dc2626";
}

function formatTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatDateTime(iso?: string): string {
  if (!iso) return "--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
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
  const [selectedAlert, setSelectedAlert] = useState<AlertItem | null>(null);

  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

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
      setNotice(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setNotice(
        msg.includes("404")
          ? "Đang chờ tín hiệu đầu tiên từ Wokwi ESP32..."
          : "Đang kết nối lại máy chủ AI..."
      );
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
      setNotice("Không gửi được lệnh Relay. Vui lòng thử lại.");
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
      setNotice("Xác nhận bảo trì thất bại.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunSimulation = async (overrideTemp?: number, overrideVib?: number) => {
    const t = overrideTemp ?? parseFloat(simTemp.replace(",", "."));
    const v = overrideVib ?? parseFloat(simVib.replace(",", "."));
    if (Number.isNaN(t) || Number.isNaN(v) || v < 0) {
      setNotice("Vui lòng nhập Nhiệt độ và Độ rung (>= 0) hợp lệ.");
      return;
    }
    if (overrideTemp !== undefined) setSimTemp(String(overrideTemp));
    if (overrideVib !== undefined) setSimVib(String(overrideVib));

    setSimLoading(true);
    try {
      setNotice(null);
      setSimResult(await simulatePrediction(t, v));
    } catch {
      setNotice("Server đang khởi động lại, vui lòng thử lại sau vài giây.");
    } finally {
      setSimLoading(false);
    }
  };

  if (loading && !latest && !notice) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
        <Text style={styles.muted}>Đang kết nối hệ thống AIoT...</Text>
      </SafeAreaView>
    );
  }

  const status: HealthStatus = latest?.status ?? "NORMAL";
  const accent = statusColor(status);
  const chartValues =
    chartMetric === "vib"
      ? history.map((h) => h.vibration_rms)
      : history.map((h) => h.temperature);
  const unresolvedCount = alerts.filter((a) => !a.acknowledged).length;

  return (
    <SafeAreaView style={styles.safe}>
      {/* HEADER */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>AIoT Guard · {latest?.device_id ?? DEFAULT_DEVICE_ID}</Text>
          <View style={styles.liveRow}>
            <View style={[styles.liveDot, { backgroundColor: notice ? "#f59e0b" : "#16a34a" }]} />
            <Text style={styles.headerSub}>
              {notice ? "Đang đồng bộ" : "Trực tuyến"} · Dual-Model + TreeSHAP
            </Text>
          </View>
        </View>
        <View style={[styles.badge, { backgroundColor: accent }]}>
          <Text style={styles.badgeText}>{status}</Text>
        </View>
      </View>

      {notice ? (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {/* MAIN CONTENT */}
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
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
            {/* HERO: HEALTH SCORE + DUAL-MODEL AI */}
            <View style={styles.heroCard}>
              <View style={styles.heroLeft}>
                <Text style={styles.microLabel}>HEALTH SCORE</Text>
                <Text style={[styles.heroScore, { color: accent }]}>
                  {latest?.health_score ?? "--"}%
                </Text>
                <Text style={styles.caption}>{latest?.trend_status ?? "Ổn định"}</Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.heroRight}>
                <View style={styles.rowBetween}>
                  <Text style={styles.caption}>XGBoost Risk</Text>
                  <Text style={[styles.boldSmall, { color: accent }]}>
                    {(latest?.failure_probability ?? 0).toFixed(1)}%
                  </Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${Math.min(100, Math.max(3, latest?.failure_probability ?? 0))}%`,
                        backgroundColor: accent,
                      },
                    ]}
                  />
                </View>
                <View style={styles.rowBetween}>
                  <Text style={styles.caption}>Isolation Forest</Text>
                  <Text
                    style={[
                      styles.boldSmall,
                      { color: latest?.is_anomaly ? "#dc2626" : "#16a34a" },
                    ]}
                  >
                    {latest?.is_anomaly ? "Bất thường" : "Ổn định"} (
                    {(latest?.anomaly_score ?? 0).toFixed(2)})
                  </Text>
                </View>
              </View>
            </View>

            {/* SENSORS & RELAY */}
            <View style={styles.tripleRow}>
              <View style={styles.statCard}>
                <Text style={styles.caption}>Nhiệt độ</Text>
                <Text style={styles.statValue}>
                  {latest ? `${latest.temperature.toFixed(1)}°C` : "--"}
                </Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.caption}>Độ rung</Text>
                <Text style={styles.statValue}>
                  {latest ? `${latest.vibration_rms.toFixed(2)}g` : "--"}
                </Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.caption}>Relay</Text>
                <Switch
                  value={Boolean(latest?.relay_state)}
                  disabled={submitting}
                  onValueChange={handleRelayToggle}
                />
              </View>
            </View>

            {/* EXPLAINABLE AI (TREESHAP) */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Explainable AI (TreeSHAP)</Text>
                <Text style={styles.caption}>Đóng góp rủi ro</Text>
              </View>
              <View style={styles.shapBar}>
                <View
                  style={[styles.shapVib, { flex: Math.max(1, latest?.vib_contribution_pct ?? 50) }]}
                />
                <View
                  style={[styles.shapTemp, { flex: Math.max(1, latest?.temp_contribution_pct ?? 50) }]}
                />
              </View>
              <View style={styles.rowBetween}>
                <Text style={[styles.boldSmall, { color: "#2563eb" }]}>
                  Rung động {latest?.vib_contribution_pct ?? 50}%
                </Text>
                <Text style={[styles.boldSmall, { color: "#ea580c" }]}>
                  Nhiệt độ {latest?.temp_contribution_pct ?? 50}%
                </Text>
              </View>
              <Text style={styles.bodyText}>
                {latest?.recommendation ?? "Thiết bị đang vận hành ổn định."}
              </Text>
            </View>

            {/* REAL-TIME CHART */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Biểu đồ thời gian thực</Text>
                <View style={styles.segment}>
                  <TouchableOpacity
                    style={[styles.segBtn, chartMetric === "vib" && styles.segActive]}
                    onPress={() => setChartMetric("vib")}
                  >
                    <Text style={[styles.segText, chartMetric === "vib" && styles.segTextActive]}>
                      Rung
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.segBtn, chartMetric === "temp" && styles.segActive]}
                    onPress={() => setChartMetric("temp")}
                  >
                    <Text style={[styles.segText, chartMetric === "temp" && styles.segTextActive]}>
                      Nhiệt
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
              <Svg width={CHART_WIDTH} height={80}>
                <Polyline
                  fill="none"
                  stroke={chartMetric === "vib" ? "#2563eb" : "#ef4444"}
                  strokeWidth="2.5"
                  points={buildPoints(chartValues, CHART_WIDTH, 80)}
                />
              </Svg>
            </View>
          </>
        ) : (
          <>
            {/* WHAT-IF AI SIMULATOR */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Giả lập dự đoán AI (What-If)</Text>
              <View style={styles.presetRow}>
                <TouchableOpacity
                  style={styles.chip}
                  onPress={() => handleRunSimulation(32, 0.3)}
                >
                  <Text style={styles.chipText}>Bình thường</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.chip}
                  onPress={() => handleRunSimulation(40, 1.4)}
                >
                  <Text style={styles.chipText}>Rung mạnh</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.chip}
                  onPress={() => handleRunSimulation(76, 2.4)}
                >
                  <Text style={styles.chipText}>Quá nhiệt</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.inputRow}>
                <View style={styles.flex}>
                  <Text style={styles.caption}>Nhiệt độ (°C)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={simTemp}
                    onChangeText={setSimTemp}
                  />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.caption}>Độ rung (g)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={simVib}
                    onChangeText={setSimVib}
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.btnPurple, simLoading && styles.disabled]}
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
                    styles.resultBox,
                    { borderLeftColor: statusColor(simResult.status) },
                  ]}
                >
                  <Text style={[styles.boldSmall, { color: statusColor(simResult.status) }]}>
                    {simResult.status} · Health {simResult.health_score}% · Risk{" "}
                    {simResult.failure_probability.toFixed(1)}%
                  </Text>
                  <Text style={styles.caption}>
                    TreeSHAP: Rung {simResult.vib_contribution_pct}% · Nhiệt{" "}
                    {simResult.temp_contribution_pct}% | IF:{" "}
                    {simResult.is_anomaly ? "Bất thường" : "Ổn định"}
                  </Text>
                  <Text style={styles.bodyText}>{simResult.recommendation}</Text>
                </View>
              ) : null}
            </View>

            {/* MAINTENANCE */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Bảo trì & Khôi phục Relay</Text>
              <TextInput
                style={styles.input}
                placeholder="Ghi chú bảo trì..."
                value={note}
                onChangeText={setNote}
              />
              <TouchableOpacity
                style={[styles.btnBlue, submitting && styles.disabled]}
                disabled={submitting}
                onPress={handleAckMaintenance}
              >
                <Text style={styles.btnText}>
                  {submitting ? "Đang gửi..." : "Xác nhận bảo trì & Bật Relay"}
                </Text>
              </TouchableOpacity>
            </View>

            {/* ALERTS LOG WITH TAP-TO-VIEW FULL DETAIL */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Nhật ký sự cố ({alerts.length})</Text>
                <Text style={styles.caption}>Chạm để xem chi tiết</Text>
              </View>
              {alerts.length === 0 ? (
                <Text style={styles.caption}>Chưa ghi nhận sự cố nào.</Text>
              ) : (
                alerts.slice(0, 15).map((a) => (
                  <TouchableOpacity
                    key={a.id}
                    style={styles.alertItem}
                    activeOpacity={0.7}
                    onPress={() => setSelectedAlert(a)}
                  >
                    <View style={styles.rowBetween}>
                      <View style={styles.alertMetaRow}>
                        <View
                          style={[
                            styles.alertDot,
                            { backgroundColor: statusColor(a.status) },
                          ]}
                        />
                        <Text style={[styles.boldSmall, { color: statusColor(a.status) }]}>
                          {a.status}
                        </Text>
                        <Text style={styles.caption}>· {formatTime(a.created_at)}</Text>
                      </View>
                      <Text
                        style={[
                          styles.statusTag,
                          { color: a.acknowledged ? "#16a34a" : "#dc2626" },
                        ]}
                      >
                        {a.acknowledged ? "Đã xử lý" : "Chưa xử lý"} ›
                      </Text>
                    </View>
                    <Text style={styles.bodyText} numberOfLines={2}>
                      {a.message}
                    </Text>
                  </TouchableOpacity>
                ))
              )}
            </View>
          </>
        )}
      </ScrollView>

      {/* BOTTOM TAB BAR */}
      <View style={styles.tabBar}>
        <TouchableOpacity
          style={[styles.tabItem, activeTab === "monitor" && styles.tabActive]}
          onPress={() => setActiveTab("monitor")}
        >
          <Text style={[styles.tabLabel, activeTab === "monitor" && styles.tabLabelActive]}>
            Giám sát
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabItem, activeTab === "ai" && styles.tabActive]}
          onPress={() => setActiveTab("ai")}
        >
          <View style={styles.tabTitleRow}>
            <Text style={[styles.tabLabel, activeTab === "ai" && styles.tabLabelActive]}>
              AI & Sự cố
            </Text>
            {unresolvedCount > 0 ? (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>
                  {unresolvedCount > 9 ? "9+" : unresolvedCount}
                </Text>
              </View>
            ) : null}
          </View>
        </TouchableOpacity>
      </View>

      {/* ALERT FULL DETAIL MODAL */}
      <Modal
        visible={Boolean(selectedAlert)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedAlert(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSelectedAlert(null)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            {selectedAlert ? (
              <>
                <View style={styles.rowBetween}>
                  <View
                    style={[
                      styles.badge,
                      { backgroundColor: statusColor(selectedAlert.status) },
                    ]}
                  >
                    <Text style={styles.badgeText}>{selectedAlert.status}</Text>
                  </View>
                  <Text style={styles.caption}>
                    {formatDateTime(selectedAlert.created_at)}
                  </Text>
                </View>

                <Text style={styles.modalTitle}>Chi tiết cảnh báo & Khuyến nghị XAI</Text>
                <ScrollView style={styles.modalBodyScroll}>
                  <Text style={styles.modalBodyText}>{selectedAlert.message}</Text>
                </ScrollView>

                <View style={styles.rowBetween}>
                  <Text style={styles.caption}>Thiết bị: {selectedAlert.device_id}</Text>
                  <Text
                    style={[
                      styles.boldSmall,
                      { color: selectedAlert.acknowledged ? "#16a34a" : "#dc2626" },
                    ]}
                  >
                    {selectedAlert.acknowledged ? "Đã xử lý bảo trì" : "Chưa xử lý"}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.btnBlue}
                  onPress={() => setSelectedAlert(null)}
                >
                  <Text style={styles.btnText}>Đóng</Text>
                </TouchableOpacity>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f1f5f9" },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
  muted: { fontSize: 13, color: "#64748b" },

  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  headerTitle: { fontSize: 16, fontWeight: "800", color: "#0f172a" },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  liveDot: { width: 7, height: 7, borderRadius: 999 },
  headerSub: { fontSize: 11, color: "#64748b", fontWeight: "600" },
  badge: { paddingHorizontal: 11, paddingVertical: 4, borderRadius: 999 },
  badgeText: { color: "#ffffff", fontWeight: "800", fontSize: 11 },

  noticeBar: {
    backgroundColor: "#eff6ff",
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: "#bfdbfe",
  },
  noticeText: { fontSize: 12, color: "#1d4ed8", fontWeight: "500" },
  content: { padding: 14, gap: 12, paddingBottom: 20 },

  heroCard: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 14,
    alignItems: "center",
    elevation: 1,
  },
  heroLeft: { width: "38%", alignItems: "center" },
  microLabel: { fontSize: 10, fontWeight: "700", color: "#64748b", letterSpacing: 0.6 },
  heroScore: { fontSize: 32, fontWeight: "800", marginVertical: 2 },
  divider: { width: 1, height: "85%", backgroundColor: "#e2e8f0", marginHorizontal: 12 },
  heroRight: { flex: 1, gap: 6 },
  track: { height: 7, backgroundColor: "#e2e8f0", borderRadius: 999, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 999 },

  tripleRow: { flexDirection: "row", gap: 8 },
  statCard: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    elevation: 1,
  },
  statValue: { fontSize: 16, fontWeight: "800", color: "#0f172a" },

  card: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 14,
    gap: 8,
    elevation: 1,
  },
  cardTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  caption: { fontSize: 11, color: "#64748b" },
  boldSmall: { fontSize: 12, fontWeight: "700" },
  bodyText: { fontSize: 12.5, color: "#334155", lineHeight: 18 },

  shapBar: {
    flexDirection: "row",
    height: 9,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "#e2e8f0",
  },
  shapVib: { backgroundColor: "#2563eb" },
  shapTemp: { backgroundColor: "#ea580c" },

  segment: { flexDirection: "row", backgroundColor: "#f1f5f9", borderRadius: 8, padding: 2 },
  segBtn: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 6 },
  segActive: { backgroundColor: "#ffffff" },
  segText: { fontSize: 11, color: "#64748b", fontWeight: "600" },
  segTextActive: { color: "#0f172a" },

  presetRow: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  chip: {
    backgroundColor: "#f5f3ff",
    borderWidth: 1,
    borderColor: "#ddd6fe",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  chipText: { fontSize: 11, fontWeight: "700", color: "#6d28d9" },
  inputRow: { flexDirection: "row", gap: 10 },
  input: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    backgroundColor: "#f8fafc",
    marginTop: 4,
  },
  btnPurple: {
    backgroundColor: "#7c3aed",
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
  btnBlue: {
    backgroundColor: "#2563eb",
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
  },
  disabled: { opacity: 0.6 },
  btnText: { color: "#ffffff", fontWeight: "700", fontSize: 13 },
  resultBox: {
    backgroundColor: "#f8fafc",
    borderLeftWidth: 4,
    padding: 10,
    borderRadius: 8,
    gap: 4,
  },

  alertItem: {
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
    paddingTop: 10,
    paddingBottom: 2,
    gap: 4,
  },
  alertMetaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  alertDot: { width: 7, height: 7, borderRadius: 999 },
  statusTag: { fontSize: 11, fontWeight: "700" },

  tabBar: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingVertical: 10,
    paddingHorizontal: 16,
    gap: 10,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    borderRadius: 10,
  },
  tabActive: { backgroundColor: "#eff6ff" },
  tabTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  tabLabel: { fontSize: 13, fontWeight: "700", color: "#64748b" },
  tabLabelActive: { color: "#2563eb", fontWeight: "800" },
  tabBadge: {
    backgroundColor: "#dc2626",
    borderRadius: 999,
    minWidth: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  tabBadgeText: { color: "#ffffff", fontSize: 10, fontWeight: "800" },

  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 12,
    maxHeight: "75%",
  },
  modalTitle: { fontSize: 15, fontWeight: "800", color: "#0f172a" },
  modalBodyScroll: { maxHeight: 240 },
  modalBodyText: { fontSize: 14, color: "#1e293b", lineHeight: 22 },
});
