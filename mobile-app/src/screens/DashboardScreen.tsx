import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Linking,
  Modal,
  Platform,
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
import Svg, {
  Circle,
  Defs,
  LinearGradient as SvgLinearGradient,
  Path,
  Polygon,
  Rect,
  Stop,
} from "react-native-svg";
import RealtimeDualChart from "../components/RealtimeDualChart";
import {
  ApiError,
  controlRelay,
  getAlerts,
  getExportCsvUrl,
  getLatestTelemetry,
  getTelemetryHistory,
  isAuthExpiredError,
  isForbiddenError,
  simulatePrediction,
} from "../services/api";
import { DEFAULT_DEVICE_ID } from "../services/mockData";
import {
  AlertItem,
  AuthUser,
  HealthStatus,
  SimulateResult,
  TelemetryLatest,
  TelemetryPoint,
} from "../types/telemetry";

interface DashboardScreenProps {
  user: AuthUser;
  onLogout: () => void;
}

type ActiveTab = "monitor" | "ai";

function statusPalette(status: HealthStatus) {
  if (status === "NORMAL") {
    return {
      fg: "#059669",
      bg: "#ecfdf5",
      border: "#a7f3d0",
      label: "Bình thường",
    };
  }
  if (status === "WARNING") {
    return {
      fg: "#d97706",
      bg: "#fffbeb",
      border: "#fcd34d",
      label: "Cảnh báo",
    };
  }
  return {
    fg: "#dc2626",
    bg: "#fef2f2",
    border: "#fca5a5",
    label: "Nguy hiểm",
  };
}

function sensorBadge(value: number | undefined, warnAt: number, dangerAt: number) {
  if (value === undefined) {
    return { label: "Đang đo", fg: "#64748b", bg: "#f1f5f9", border: "#e2e8f0" };
  }
  if (value > dangerAt) {
    return { label: "Nguy hiểm", fg: "#dc2626", bg: "#fef2f2", border: "#fca5a5" };
  }
  if (value > warnAt) {
    return { label: "Cảnh báo", fg: "#d97706", bg: "#fffbeb", border: "#fcd34d" };
  }
  return { label: "Ổn định", fg: "#059669", bg: "#ecfdf5", border: "#a7f3d0" };
}

function formatTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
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

function AIoTGuardLogo() {
  return (
    <Svg width={38} height={38} viewBox="0 0 44 44">
      <Defs>
        <SvgLinearGradient id="logoGrad8" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0%" stopColor="#1d4ed8" />
          <Stop offset="100%" stopColor="#0ea5e9" />
        </SvgLinearGradient>
      </Defs>
      <Rect width="44" height="44" rx="12" fill="url(#logoGrad8)" />
      <Polygon
        points="22,7 35,14.5 35,29.5 22,37 9,29.5 9,14.5"
        fill="rgba(255,255,255,0.14)"
        stroke="#ffffff"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <Path
        d="M13 24 Q17.5 16 22 22 T31 19"
        fill="none"
        stroke="#fca5a5"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <Path
        d="M13 27.5 Q18 22 22 26 T31 24"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
    </Svg>
  );
}

function HealthScoreRing({
  score,
  color,
}: {
  score: number;
  color: string;
}) {
  const size = 94;
  const strokeWidth = 8;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = Math.max(0, Math.min(100, score));
  const strokeDashoffset = circumference * (1 - pct / 100);

  return (
    <View style={styles.ringBox}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="#e2e8f0"
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeDasharray={[circumference, circumference]}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          fill="none"
          rotation={-90}
          originX={size / 2}
          originY={size / 2}
        />
      </Svg>
      <View style={styles.ringCenter}>
        <Text style={[styles.ringScore, { color }]}>{score}%</Text>
        <Text style={styles.ringLabel}>HEALTH</Text>
      </View>
    </View>
  );
}

export default function DashboardScreen({ user, onLogout }: DashboardScreenProps) {
  const isAdmin = user.role === "admin";
  const [activeTab, setActiveTab] = useState<ActiveTab>("monitor");
  const logoutTriggeredRef = useRef(false);

  const triggerAutoLogout = useCallback(() => {
    if (logoutTriggeredRef.current) return;
    logoutTriggeredRef.current = true;
    onLogout();
  }, [onLogout]);

  const confirmLogout = useCallback(() => {
    Alert.alert(
      "Đăng xuất",
      "Bạn có chắc chắn muốn đăng xuất khỏi hệ thống AIoT Guard?",
      [
        { text: "Hủy", style: "cancel" },
        {
          text: "Đăng xuất",
          style: "destructive",
          onPress: () => {
            logoutTriggeredRef.current = true;
            onLogout();
          },
        },
      ]
    );
  }, [onLogout]);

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
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Tick every second so live/stale detection stays accurate
  useEffect(() => {
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);

  // Header live pulse animation
  const headerPulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(headerPulse, {
        toValue: 1,
        duration: 1600,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [headerPulse]);

  const loadAll = useCallback(async () => {
    try {
      const [latestData, historyData, alertData] = await Promise.all([
        getLatestTelemetry(DEFAULT_DEVICE_ID),
        getTelemetryHistory(DEFAULT_DEVICE_ID, 25),
        getAlerts(DEFAULT_DEVICE_ID),
      ]);
      setLatest(latestData);
      setHistory(historyData);
      setAlerts(alertData);
      setNotice(null);
    } catch (err) {
      if (isAuthExpiredError(err)) {
        triggerAutoLogout();
        return;
      }
      const isNotFound =
        (err instanceof ApiError && err.status === 404) ||
        (err instanceof Error && err.message.includes("404"));
      setNotice(
        isNotFound
          ? "Đang chờ tín hiệu đầu tiên từ Wokwi ESP32..."
          : "Đang kết nối lại máy chủ AI..."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [triggerAutoLogout]);

  useEffect(() => {
    loadAll();
    const timer = setInterval(loadAll, 2000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const handleRelayToggle = async (nextState: boolean) => {
    if (!isAdmin) return;
    setSubmitting(true);
    try {
      await controlRelay({
        device_id: DEFAULT_DEVICE_ID,
        relay_state: nextState,
        note: note.trim() || (nextState ? "Bật nguồn thiết bị" : "Ngắt nguồn khẩn cấp"),
      });
      await loadAll();
    } catch (err) {
      if (isAuthExpiredError(err)) {
        triggerAutoLogout();
        return;
      }
      if (isForbiddenError(err)) {
        setNotice("Chỉ tài khoản Admin mới có quyền đóng/ngắt Relay.");
      } else {
        setNotice("Không gửi được lệnh Relay. Vui lòng thử lại.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAckMaintenance = async () => {
    if (!isAdmin) return;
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
    } catch (err) {
      if (isAuthExpiredError(err)) {
        triggerAutoLogout();
        return;
      }
      if (isForbiddenError(err)) {
        setNotice("Chỉ tài khoản Admin mới có quyền xác nhận bảo trì & bật Relay.");
      } else {
        setNotice("Xác nhận bảo trì thất bại.");
      }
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
    } catch (err) {
      if (isAuthExpiredError(err)) {
        triggerAutoLogout();
        return;
      }
      setNotice("Server đang khởi động lại, vui lòng thử lại sau vài giây.");
    } finally {
      setSimLoading(false);
    }
  };

  if (loading && !latest && !notice) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#0284c7" />
        <Text style={styles.muted}>Đang kết nối hệ thống AIoT...</Text>
      </SafeAreaView>
    );
  }

  const status: HealthStatus = latest?.status ?? "NORMAL";
  const palette = statusPalette(status);
  const relayOn = Boolean(latest?.relay_state);
  const unresolvedCount = alerts.filter((a) => !a.acknowledged).length;

  const tempTag = sensorBadge(latest?.temperature, 50, 70);
  const vibTag = sensorBadge(latest?.vibration_rms, 0.9, 1.8);

  const pulseScale = headerPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.9, 2.4],
  });
  const pulseOpacity = headerPulse.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.6, 0.15, 0],
  });

  const latestMs = latest?.timestamp ? new Date(latest.timestamp).getTime() : NaN;
  const isDataFresh =
    !notice && !Number.isNaN(latestMs) && Math.abs(nowMs - latestMs) <= 15000;

  return (
    <SafeAreaView style={styles.safe}>
      {/* HEADER */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <AIoTGuardLogo />
          <View>
            <Text style={styles.headerTitle}>
              AIoT Guard · {latest?.device_id ?? DEFAULT_DEVICE_ID}
            </Text>
            <View style={styles.liveRow}>
              <View style={styles.pulseWrap}>
                {isDataFresh ? (
                  <Animated.View
                    style={[
                      styles.pulseRing,
                      {
                        backgroundColor: "#10b981",
                        transform: [{ scale: pulseScale }],
                        opacity: pulseOpacity,
                      },
                    ]}
                  />
                ) : null}
                <View
                  style={[
                    styles.liveDot,
                    { backgroundColor: isDataFresh ? "#10b981" : "#f59e0b" },
                  ]}
                />
              </View>
              <Text style={styles.headerSub}>
                {notice
                  ? "Đang đồng bộ..."
                  : isDataFresh
                  ? `Trực tuyến · ${formatTime(latest?.timestamp)}`
                  : latest?.timestamp
                  ? `Tạm dừng · Cuối ${formatTime(latest.timestamp)}`
                  : "Chờ tín hiệu..."}
              </Text>
            </View>
          </View>
        </View>

        <View
          style={[
            styles.statusPill,
            {
              backgroundColor: palette.bg,
              borderColor: palette.border,
            },
          ]}
        >
          <Text style={[styles.statusPillText, { color: palette.fg }]}>
            {status}
          </Text>
        </View>
      </View>

      {/* USER & ROLE BAR */}
      <View style={styles.userBar}>
        <View style={styles.userBarLeft}>
          <Text style={styles.userName} numberOfLines={1}>
            {user.full_name}
          </Text>
          <View
            style={[
              styles.roleBadge,
              isAdmin ? styles.roleBadgeAdmin : styles.roleBadgeStaff,
            ]}
          >
            <Text
              style={[
                styles.roleBadgeText,
                isAdmin ? styles.roleBadgeTextAdmin : styles.roleBadgeTextStaff,
              ]}
            >
              {isAdmin ? "QUẢN TRỊ VIÊN" : "NHÂN VIÊN"}
            </Text>
          </View>
        </View>
        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={confirmLogout}
          activeOpacity={0.75}
        >
          <Text style={styles.logoutBtnText}>Đăng xuất</Text>
        </TouchableOpacity>
      </View>

      {notice ? (
        <View style={styles.noticeBar}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {/* BODY */}
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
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
            {/* SECTION 1: THÔNG SỐ VẬN HÀNH THỜI GIAN THỰC */}
            <Text style={styles.sectionTitle}>1. Thông số vận hành thời gian thực</Text>

            {/* 2 TINTED-BORDER SENSOR CARDS (MATCHING REFERENCE STYLE) */}
            <View style={styles.pairRow}>
              <View
                style={[
                  styles.sensorCard,
                  {
                    borderColor:
                      (latest?.temperature ?? 0) > 70
                        ? "#fca5a5"
                        : (latest?.temperature ?? 0) > 50
                        ? "#fcd34d"
                        : "#fecaca",
                  },
                ]}
              >
                <View style={styles.rowBetween}>
                  <Text style={styles.sensorLabel}>Nhiệt độ</Text>
                  <View
                    style={[
                      styles.miniPill,
                      { backgroundColor: tempTag.bg, borderColor: tempTag.border },
                    ]}
                  >
                    <Text style={[styles.miniPillText, { color: tempTag.fg }]}>
                      {tempTag.label}
                    </Text>
                  </View>
                </View>
                <View style={styles.valueRow}>
                  <Text style={styles.sensorValue}>
                    {latest ? latest.temperature.toFixed(1) : "--"}
                  </Text>
                  <Text style={styles.sensorUnit}>°C</Text>
                </View>
                <Text style={styles.sensorHint}>Ngưỡng: 50°C / 70°C</Text>
              </View>

              <View
                style={[
                  styles.sensorCard,
                  {
                    borderColor:
                      (latest?.vibration_rms ?? 0) > 1.8
                        ? "#fca5a5"
                        : (latest?.vibration_rms ?? 0) > 0.9
                        ? "#fcd34d"
                        : "#bfdbfe",
                  },
                ]}
              >
                <View style={styles.rowBetween}>
                  <Text style={styles.sensorLabel}>Độ rung RMS</Text>
                  <View
                    style={[
                      styles.miniPill,
                      { backgroundColor: vibTag.bg, borderColor: vibTag.border },
                    ]}
                  >
                    <Text style={[styles.miniPillText, { color: vibTag.fg }]}>
                      {vibTag.label}
                    </Text>
                  </View>
                </View>
                <View style={styles.valueRow}>
                  <Text style={styles.sensorValue}>
                    {latest ? latest.vibration_rms.toFixed(2) : "--"}
                  </Text>
                  <Text style={styles.sensorUnit}>g</Text>
                </View>
                <Text style={styles.sensorHint}>Ngưỡng: 0.9g / 1.8g</Text>
              </View>
            </View>

            {/* HERO: HEALTH SCORE RING + DUAL-MODEL AI */}
            <View
              style={[
                styles.card,
                styles.heroCard,
                { borderColor: palette.border },
              ]}
            >
              <HealthScoreRing
                score={latest?.health_score ?? 100}
                color={palette.fg}
              />
              <View style={styles.heroRight}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>Dual-Model AI</Text>
                  <View
                    style={[
                      styles.miniPill,
                      { backgroundColor: palette.bg, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.miniPillText, { color: palette.fg }]}>
                      {latest?.trend_status ?? "Ổn định"}
                    </Text>
                  </View>
                </View>

                <View style={styles.metricBlock}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.caption}>XGBoost Failure Risk</Text>
                    <Text style={[styles.boldSmall, { color: palette.fg }]}>
                      {(latest?.failure_probability ?? 0).toFixed(1)}%
                    </Text>
                  </View>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.fill,
                        {
                          width: `${Math.min(100, Math.max(3, latest?.failure_probability ?? 0))}%`,
                          backgroundColor: palette.fg,
                        },
                      ]}
                    />
                  </View>
                </View>

                <View style={styles.rowBetween}>
                  <Text style={styles.caption}>Isolation Forest</Text>
                  <Text
                    style={[
                      styles.boldSmall,
                      { color: latest?.is_anomaly ? "#dc2626" : "#059669" },
                    ]}
                  >
                    {latest?.is_anomaly ? "Bất thường" : "Ổn định"} (
                    {(latest?.anomaly_score ?? 0).toFixed(2)})
                  </Text>
                </View>
              </View>
            </View>

            {/* SECTION 2: BIỂU ĐỒ BIẾN THIÊN THỜI GIAN THỰC */}
            <Text style={styles.sectionTitle}>2. Biểu đồ biến thiên thời gian thực</Text>
            <View style={styles.card}>
              <RealtimeDualChart
                data={history}
                latestTemp={latest?.temperature}
                latestVib={latest?.vibration_rms}
              />
            </View>

            {/* SECTION 3: ĐIỀU KHIỂN & GIẢI THÍCH AI */}
            <Text style={styles.sectionTitle}>3. Điều khiển thiết bị & Explainable AI</Text>

            {/* RELAY CONTROL CARD (INNER PANEL MATCHING REFERENCE) */}
            <View style={styles.card}>
              <View style={styles.relayInnerBox}>
                <View style={styles.relayInfo}>
                  <Text style={styles.cardTitle}>Nguồn động cơ (Relay 2 chiều)</Text>
                  <View style={styles.liveRow}>
                    <View
                      style={[
                        styles.liveDot,
                        { backgroundColor: relayOn ? "#059669" : "#dc2626" },
                      ]}
                    />
                    <Text style={styles.caption}>
                      {relayOn
                        ? "Đang cấp nguồn vận hành (ON)"
                        : "Đã ngắt nguồn bảo vệ (OFF)"}
                    </Text>
                  </View>
                </View>
                <Switch
                  value={relayOn}
                  disabled={!isAdmin || submitting}
                  onValueChange={handleRelayToggle}
                  trackColor={{ false: "#cbd5e1", true: "#2563eb" }}
                  thumbColor="#ffffff"
                />
              </View>
              {!isAdmin ? (
                <View style={styles.lockNoticeBox}>
                  <Text style={styles.lockNoticeText}>
                    Chỉ tài khoản Admin mới có quyền đóng/ngắt Relay
                  </Text>
                </View>
              ) : null}
            </View>

            {/* EXPLAINABLE AI (TREESHAP) */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Phân tích nguyên nhân (TreeSHAP)</Text>
                <Text style={styles.caption}>Tỷ lệ đóng góp</Text>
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
                <View style={styles.legendInline}>
                  <View style={[styles.dotTiny, { backgroundColor: "#2563eb" }]} />
                  <Text style={[styles.boldSmall, { color: "#2563eb" }]}>
                    Độ rung {latest?.vib_contribution_pct ?? 50}%
                  </Text>
                </View>
                <View style={styles.legendInline}>
                  <View style={[styles.dotTiny, { backgroundColor: "#ef4444" }]} />
                  <Text style={[styles.boldSmall, { color: "#ef4444" }]}>
                    Nhiệt độ {latest?.temp_contribution_pct ?? 50}%
                  </Text>
                </View>
              </View>
              <View
                style={[
                  styles.recoBox,
                  { backgroundColor: palette.bg, borderColor: palette.border },
                ]}
              >
                <Text style={styles.bodyText}>
                  {latest?.recommendation ?? "Thiết bị đang vận hành ổn định."}
                </Text>
              </View>
            </View>
          </>
        ) : (
          <>
            {/* SECTION 1 (TAB 2): GIẢ LẬP WHAT-IF AI */}
            <Text style={styles.sectionTitle}>1. Giả lập dự đoán AI (What-If)</Text>
            <View style={styles.card}>
              <View style={styles.presetRow}>
                <TouchableOpacity
                  style={[styles.chip, styles.chipGreen]}
                  onPress={() => handleRunSimulation(32, 0.3)}
                >
                  <Text style={[styles.chipText, { color: "#059669" }]}>
                    Bình thường
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chip, styles.chipAmber]}
                  onPress={() => handleRunSimulation(45, 1.4)}
                >
                  <Text style={[styles.chipText, { color: "#d97706" }]}>
                    Rung mạnh
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chip, styles.chipRed]}
                  onPress={() => handleRunSimulation(76, 2.4)}
                >
                  <Text style={[styles.chipText, { color: "#dc2626" }]}>
                    Quá nhiệt
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.inputRow}>
                <View style={styles.flex}>
                  <Text style={styles.inputLabel}>Nhiệt độ (°C)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={simTemp}
                    onChangeText={setSimTemp}
                  />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.inputLabel}>Độ rung RMS (g)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="decimal-pad"
                    value={simVib}
                    onChangeText={setSimVib}
                  />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.btnPrimary, simLoading && styles.disabled]}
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
                    {
                      backgroundColor: statusPalette(simResult.status).bg,
                      borderColor: statusPalette(simResult.status).border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.boldSmall,
                      { color: statusPalette(simResult.status).fg },
                    ]}
                  >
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

            {/* SECTION 2 (TAB 2): BẢO TRÌ & KHÔI PHỤC RELAY */}
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>2. Xác nhận bảo trì & Khôi phục Relay</Text>
              {!isAdmin ? (
                <View style={styles.adminOnlyBadge}>
                  <Text style={styles.adminOnlyBadgeText}>Chỉ quyền Admin</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.card}>
              {!isAdmin ? (
                <View style={styles.lockNoticeBox}>
                  <Text style={styles.lockNoticeText}>
                    Tài khoản Nhân viên chỉ có quyền xem. Chỉ tài khoản Admin mới có quyền xác nhận bảo trì và đóng/ngắt Relay.
                  </Text>
                </View>
              ) : null}
              <TextInput
                style={[styles.input, !isAdmin && styles.inputDisabled]}
                placeholder={
                  isAdmin
                    ? "Nhập ghi chú kiểm tra / bảo trì thiết bị..."
                    : "Bị khóa đối với tài khoản Nhân viên"
                }
                placeholderTextColor="#94a3b8"
                value={note}
                onChangeText={setNote}
                editable={isAdmin}
              />
              <TouchableOpacity
                style={[
                  styles.btnPrimary,
                  (!isAdmin || submitting) && styles.disabled,
                ]}
                disabled={!isAdmin || submitting}
                onPress={handleAckMaintenance}
              >
                <Text style={styles.btnText}>
                  {submitting ? "Đang gửi lệnh..." : "Xác nhận bảo trì & Bật Relay"}
                </Text>
              </TouchableOpacity>
            </View>

            {/* SECTION 3 (TAB 2): NHẬT KÝ SỰ CỐ */}
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>
                3. Nhật ký sự cố ({alerts.length})
              </Text>
              <TouchableOpacity
                style={styles.csvBtn}
                onPress={() => Linking.openURL(getExportCsvUrl(DEFAULT_DEVICE_ID))}
              >
                <Text style={styles.csvBtnText}>Xuất CSV</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.card}>
              {alerts.length === 0 ? (
                <Text style={styles.caption}>Chưa ghi nhận sự cố nào.</Text>
              ) : (
                alerts.slice(0, 15).map((a, idx) => {
                  const ap = statusPalette(a.status);
                  return (
                    <TouchableOpacity
                      key={a.id}
                      style={[
                        styles.alertItem,
                        idx === 0 && { borderTopWidth: 0, paddingTop: 2 },
                      ]}
                      activeOpacity={0.7}
                      onPress={() => setSelectedAlert(a)}
                    >
                      <View style={styles.rowBetween}>
                        <View style={styles.alertMetaRow}>
                          <View
                            style={[
                              styles.miniPill,
                              { backgroundColor: ap.bg, borderColor: ap.border },
                            ]}
                          >
                            <Text style={[styles.miniPillText, { color: ap.fg }]}>
                              {a.status}
                            </Text>
                          </View>
                          <Text style={styles.caption}>
                            {formatTime(a.created_at)}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.statusTag,
                            { color: a.acknowledged ? "#059669" : "#dc2626" },
                          ]}
                        >
                          {a.acknowledged ? "Đã xử lý" : "Chưa xử lý"} ›
                        </Text>
                      </View>
                      <Text style={styles.bodyText} numberOfLines={2}>
                        {a.message}
                      </Text>
                    </TouchableOpacity>
                  );
                })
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
          <Text
            style={[
              styles.tabLabel,
              activeTab === "monitor" && styles.tabLabelActive,
            ]}
          >
            Giám sát
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabItem, activeTab === "ai" && styles.tabActive]}
          onPress={() => setActiveTab("ai")}
        >
          <View style={styles.tabTitleRow}>
            <Text
              style={[styles.tabLabel, activeTab === "ai" && styles.tabLabelActive]}
            >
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

      {/* ALERT DETAIL BOTTOM SHEET MODAL */}
      <Modal
        visible={Boolean(selectedAlert)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedAlert(null)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setSelectedAlert(null)}
        >
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            {selectedAlert ? (
              <>
                <View style={styles.rowBetween}>
                  <View
                    style={[
                      styles.statusPill,
                      {
                        backgroundColor: statusPalette(selectedAlert.status).bg,
                        borderColor: statusPalette(selectedAlert.status).border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        { color: statusPalette(selectedAlert.status).fg },
                      ]}
                    >
                      {selectedAlert.status}
                    </Text>
                  </View>
                  <Text style={styles.caption}>
                    {formatDateTime(selectedAlert.created_at)}
                  </Text>
                </View>

                <Text style={styles.modalTitle}>
                  Chi tiết cảnh báo & Khuyến nghị XAI
                </Text>
                <ScrollView style={styles.modalBodyScroll}>
                  <Text style={styles.modalBodyText}>{selectedAlert.message}</Text>
                </ScrollView>

                <View style={styles.modalMetaBox}>
                  <View style={{ gap: 3, flex: 1 }}>
                    <Text style={styles.caption}>
                      Thiết bị: {selectedAlert.device_id}
                    </Text>
                    {selectedAlert.temperature !== undefined &&
                    selectedAlert.vibration_rms !== undefined ? (
                      <Text style={styles.boldSmall}>
                        Thông số lúc lỗi: {selectedAlert.temperature.toFixed(1)} °C ·{" "}
                        {selectedAlert.vibration_rms.toFixed(2)} g
                      </Text>
                    ) : null}
                    {selectedAlert.resolved_note ? (
                      <Text style={styles.caption}>
                        Ghi chú bảo trì: {selectedAlert.resolved_note}
                      </Text>
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.boldSmall,
                      {
                        color: selectedAlert.acknowledged ? "#059669" : "#dc2626",
                      },
                    ]}
                  >
                    {selectedAlert.acknowledged ? "Đã xử lý" : "Chưa xử lý"}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.btnPrimary}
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

const cardShadow = Platform.select({
  ios: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
  },
  android: {
    elevation: 2,
  },
});

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f8fafc" },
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
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  headerTitle: { fontSize: 15.5, fontWeight: "800", color: "#0f172a" },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  pulseWrap: {
    width: 10,
    height: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  pulseRing: {
    position: "absolute",
    width: 9,
    height: 9,
    borderRadius: 999,
  },
  liveDot: { width: 7, height: 7, borderRadius: 999 },
  headerSub: { fontSize: 11.5, color: "#64748b", fontWeight: "600" },

  statusPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusPillText: { fontWeight: "800", fontSize: 11 },

  userBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: "#f8fafc",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    gap: 10,
  },
  userBarLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  userName: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#0f172a",
    flexShrink: 1,
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  roleBadgeAdmin: {
    backgroundColor: "#1d4ed8",
    borderColor: "#1d4ed8",
  },
  roleBadgeStaff: {
    backgroundColor: "#fffbeb",
    borderColor: "#fcd34d",
  },
  roleBadgeText: {
    fontSize: 9.5,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  roleBadgeTextAdmin: {
    color: "#ffffff",
  },
  roleBadgeTextStaff: {
    color: "#b45309",
  },
  logoutBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 999,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },
  logoutBtnText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#475569",
  },

  lockNoticeBox: {
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  lockNoticeText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: "#92400e",
    lineHeight: 16.5,
  },
  adminOnlyBadge: {
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fcd34d",
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  adminOnlyBadgeText: {
    fontSize: 10.5,
    fontWeight: "700",
    color: "#b45309",
  },
  inputDisabled: {
    backgroundColor: "#f1f5f9",
    color: "#94a3b8",
    borderColor: "#e2e8f0",
  },

  noticeBar: {
    backgroundColor: "#eff6ff",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#bfdbfe",
  },
  noticeText: { fontSize: 12, color: "#1d4ed8", fontWeight: "500" },

  content: { padding: 14, gap: 11, paddingBottom: 26 },
  sectionTitle: {
    fontSize: 13.5,
    fontWeight: "800",
    color: "#0f172a",
    marginTop: 4,
    marginBottom: -2,
  },

  card: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    ...cardShadow,
  },
  cardTitle: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  caption: { fontSize: 11.5, color: "#64748b" },
  boldSmall: { fontSize: 12, fontWeight: "700" },
  bodyText: { fontSize: 12.5, color: "#334155", lineHeight: 18 },

  // Sensor Cards (Reference Form)
  pairRow: { flexDirection: "row", gap: 10 },
  sensorCard: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 13,
    borderWidth: 1.5,
    gap: 6,
    ...cardShadow,
  },
  sensorLabel: { fontSize: 12, fontWeight: "600", color: "#475569" },
  miniPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  miniPillText: { fontSize: 10, fontWeight: "700" },
  valueRow: { flexDirection: "row", alignItems: "baseline", gap: 4, marginTop: 2 },
  sensorValue: { fontSize: 26, fontWeight: "800", color: "#0f172a" },
  sensorUnit: { fontSize: 13, fontWeight: "600", color: "#64748b" },
  sensorHint: { fontSize: 10.5, color: "#64748b" },

  // Hero Ring Card
  heroCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    borderWidth: 1.5,
  },
  ringBox: {
    width: 94,
    height: 94,
    alignItems: "center",
    justifyContent: "center",
  },
  ringCenter: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  ringScore: { fontSize: 22, fontWeight: "800" },
  ringLabel: { fontSize: 9, fontWeight: "700", color: "#64748b", letterSpacing: 0.6 },
  heroRight: { flex: 1, gap: 8 },
  metricBlock: { gap: 5 },
  track: {
    height: 7,
    backgroundColor: "#e2e8f0",
    borderRadius: 999,
    overflow: "hidden",
  },
  fill: { height: "100%", borderRadius: 999 },

  // Relay Box (Reference Form)
  relayInnerBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 12,
  },
  relayInfo: { flex: 1 },

  // SHAP
  shapBar: {
    flexDirection: "row",
    height: 10,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "#e2e8f0",
  },
  shapVib: { backgroundColor: "#2563eb" },
  shapTemp: { backgroundColor: "#ef4444" },
  legendInline: { flexDirection: "row", alignItems: "center", gap: 5 },
  dotTiny: { width: 8, height: 8, borderRadius: 999 },
  recoBox: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },

  // Tab 2 Controls
  presetRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  chipGreen: { backgroundColor: "#ecfdf5", borderColor: "#a7f3d0" },
  chipAmber: { backgroundColor: "#fffbeb", borderColor: "#fcd34d" },
  chipRed: { backgroundColor: "#fef2f2", borderColor: "#fca5a5" },
  chipText: { fontSize: 11.5, fontWeight: "700" },

  inputRow: { flexDirection: "row", gap: 10 },
  inputLabel: { fontSize: 11.5, fontWeight: "600", color: "#475569" },
  input: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    color: "#0f172a",
    backgroundColor: "#f8fafc",
    marginTop: 4,
  },
  btnPrimary: {
    backgroundColor: "#1d4ed8",
    paddingVertical: 12,
    borderRadius: 11,
    alignItems: "center",
  },
  disabled: { opacity: 0.6 },
  btnText: { color: "#ffffff", fontWeight: "700", fontSize: 13.5 },
  resultBox: {
    borderWidth: 1,
    padding: 12,
    borderRadius: 12,
    gap: 4,
  },

  alertItem: {
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
    paddingTop: 10,
    paddingBottom: 2,
    gap: 5,
  },
  alertMetaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusTag: { fontSize: 11.5, fontWeight: "700" },
  csvBtn: {
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#bfdbfe",
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
  },
  csvBtnText: { fontSize: 11.5, fontWeight: "700", color: "#1d4ed8" },

  tabBar: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    paddingTop: 10,
    paddingBottom: Platform.OS === "ios" ? 12 : 10,
    paddingHorizontal: 16,
    gap: 10,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    borderRadius: 11,
  },
  tabActive: { backgroundColor: "#eff6ff" },
  tabTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  tabLabel: { fontSize: 13.5, fontWeight: "700", color: "#64748b" },
  tabLabelActive: { color: "#1d4ed8", fontWeight: "800" },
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
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === "ios" ? 28 : 20,
    gap: 12,
    maxHeight: "75%",
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 999,
    backgroundColor: "#cbd5e1",
    alignSelf: "center",
    marginBottom: 4,
  },
  modalTitle: { fontSize: 15.5, fontWeight: "800", color: "#0f172a" },
  modalBodyScroll: { maxHeight: 240 },
  modalBodyText: { fontSize: 14, color: "#1e293b", lineHeight: 22 },
  modalMetaBox: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    gap: 10,
  },
});
