import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Easing,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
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
  fetchCurrentUser,
  getAlerts,
  getExportCsvUrl,
  getLatestTelemetry,
  getTelemetryHistory,
  getUsers,
  isAuthExpiredError,
  isForbiddenError,
  parseApiDate,
  simulatePrediction,
  updateUserRole,
} from "../services/api";
import { DEFAULT_DEVICE_ID } from "../services/mockData";
import {
  AdminUserItem,
  AlertItem,
  AuthUser,
  HealthStatus,
  SimulateResult,
  TelemetryLatest,
  TelemetryPoint,
  UserRole,
} from "../types/telemetry";

interface DashboardScreenProps {
  user: AuthUser;
  onLogout: (reason?: string) => void;
  needsUserSync?: boolean;
  onSyncUser?: (freshUser: AuthUser) => void;
}

type ActiveTab = "monitor" | "ai";

function statusPalette(status: HealthStatus) {
  if (status === "NORMAL") {
    return {
      fg: "#059669",
      lightFg: "#34d399",
      bg: "#ecfdf5",
      heroBg: "rgba(16, 185, 129, 0.20)",
      label: "Bình thường",
    };
  }
  if (status === "WARNING") {
    return {
      fg: "#d97706",
      lightFg: "#fbbf24",
      bg: "#fffbeb",
      heroBg: "rgba(245, 158, 11, 0.22)",
      label: "Cảnh báo",
    };
  }
  return {
    fg: "#dc2626",
    lightFg: "#f87171",
    bg: "#fef2f2",
    heroBg: "rgba(239, 68, 68, 0.24)",
    label: "Nguy hiểm",
  };
}

function sensorStatus(value: number | undefined, warnAt: number, dangerAt: number) {
  if (value === undefined) {
    return { label: "Đang đo", fg: "#64748b", bg: "#F3F5F9" };
  }
  if (value > dangerAt) {
    return { label: "Nguy hiểm", fg: "#dc2626", bg: "#FEF2F2" };
  }
  if (value > warnAt) {
    return { label: "Cảnh báo", fg: "#d97706", bg: "#FFFBEB" };
  }
  return { label: "Ổn định", fg: "#059669", bg: "#ECFDF5" };
}

function formatTime(iso?: string): string {
  const d = parseApiDate(iso);
  if (!d) return "";
  return d.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatDateTime(iso?: string): string {
  if (!iso) return "--";
  const d = parseApiDate(iso);
  if (!d) return iso;
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function AIoTGuardLogo({ size = 34 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 44 44">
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
  const size = 56;
  const strokeWidth = 5.5;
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
          stroke="rgba(255, 255, 255, 0.18)"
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
        <Text style={styles.ringScore}>{Math.round(pct)}%</Text>
      </View>
    </View>
  );
}

function MiniSparkline({
  values,
  color,
  gradId,
  minBound,
  maxBound,
}: {
  values: number[];
  color: string;
  gradId: string;
  minBound: number;
  maxBound: number;
}) {
  const [sparkWidth, setSparkWidth] = useState(120);
  const height = 28;
  const padY = 4;
  const innerH = height - padY * 2;

  const handleSparkLayout = (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    if (w > 20 && Math.abs(w - sparkWidth) > 1) {
      setSparkWidth(w);
    }
  };

  const { linePath, areaPath } = useMemo(() => {
    const width = sparkWidth;
    const pts = values.slice(-10);
    if (pts.length === 0) {
      const midY = height / 2;
      return {
        linePath: `M 0 ${midY} L ${width} ${midY}`,
        areaPath: "",
      };
    }

    const dataMin = Math.min(...pts);
    const dataMax = Math.max(...pts);
    const span = Math.max(dataMax - dataMin, (maxBound - minBound) * 0.12);
    const lo = Math.max(minBound, dataMin - span * 0.25);
    const hi = lo + span * 1.5;

    const coords =
      pts.length === 1
        ? [
            { x: 0, y: padY + innerH * (1 - Math.max(0, Math.min(1, (pts[0] - lo) / (hi - lo)))) },
            { x: width, y: padY + innerH * (1 - Math.max(0, Math.min(1, (pts[0] - lo) / (hi - lo)))) },
          ]
        : pts.map((v, idx) => {
            const x = (idx / (pts.length - 1)) * width;
            const norm = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
            const y = padY + innerH * (1 - norm);
            return { x, y };
          });

    let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const midX = ((prev.x + curr.x) / 2).toFixed(1);
      d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)}, ${midX} ${((prev.y + curr.y) / 2).toFixed(1)}`;
    }
    const last = coords[coords.length - 1];
    d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

    const area = `${d} L ${width} ${height} L 0 ${height} Z`;
    return { linePath: d, areaPath: area };
  }, [values, minBound, maxBound, innerH, sparkWidth]);

  return (
    <View style={styles.sparkWrap} onLayout={handleSparkLayout}>
      <Svg
        width={sparkWidth}
        height={height}
        viewBox={`0 0 ${sparkWidth} ${height}`}
        preserveAspectRatio="none"
        pointerEvents="none"
      >
        <Defs>
          <SvgLinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <Stop offset="100%" stopColor={color} stopOpacity="0.0" />
          </SvgLinearGradient>
        </Defs>
        {areaPath ? <Path d={areaPath} fill={`url(#${gradId})`} /> : null}
        <Path
          d={linePath}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

export default function DashboardScreen({
  user,
  onLogout,
  needsUserSync = false,
  onSyncUser,
}: DashboardScreenProps) {
  const isAdmin = user.role === "admin";
  const [activeTab, setActiveTab] = useState<ActiveTab>("monitor");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [allAlertsOpen, setAllAlertsOpen] = useState(false);
  const [usersModalOpen, setUsersModalOpen] = useState(false);
  const [usersList, setUsersList] = useState<AdminUserItem[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [updatingUserId, setUpdatingUserId] = useState<number | null>(null);

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const hasSyncedUserRef = useRef(false);
  const pendingAfterAccountCloseRef = useRef<"users" | "logout" | null>(null);
  const pendingAlertRef = useRef<AlertItem | null>(null);
  const modalFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (modalFallbackTimerRef.current) {
        clearTimeout(modalFallbackTimerRef.current);
        modalFallbackTimerRef.current = null;
      }
    };
  }, []);

  const [monitorHeroSize, setMonitorHeroSize] = useState(() => ({
    width: Math.ceil(Dimensions.get("window").width),
    height: 180,
  }));
  const [aiHeaderSize, setAiHeaderSize] = useState(() => ({
    width: Math.ceil(Dimensions.get("window").width),
    height: 112,
  }));

  const handleMonitorHeroLayout = (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    const h = Math.ceil(e.nativeEvent.layout.height);
    if (w > 0 && h > 0 && (w !== monitorHeroSize.width || h !== monitorHeroSize.height)) {
      setMonitorHeroSize({ width: w, height: h });
    }
  };

  const handleAiHeaderLayout = (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    const h = Math.ceil(e.nativeEvent.layout.height);
    if (w > 0 && h > 0 && (w !== aiHeaderSize.width || h !== aiHeaderSize.height)) {
      setAiHeaderSize({ width: w, height: h });
    }
  };

  const logoutTriggeredRef = useRef(false);

  const tabOpacity = useRef(new Animated.Value(1)).current;
  const tabSlideY = useRef(new Animated.Value(0)).current;
  const isFirstTabRender = useRef(true);

  useEffect(() => {
    if (isFirstTabRender.current) {
      isFirstTabRender.current = false;
      return;
    }
    tabOpacity.setValue(0);
    tabSlideY.setValue(12);
    Animated.parallel([
      Animated.timing(tabOpacity, {
        toValue: 1,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(tabSlideY, {
        toValue: 0,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [activeTab, tabOpacity, tabSlideY]);

  const triggerAutoLogout = useCallback(() => {
    if (logoutTriggeredRef.current) return;
    logoutTriggeredRef.current = true;
    onLogout("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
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

  useEffect(() => {
    const clock = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);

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

  const loadAll = useCallback(
    async (force = false) => {
      if (inFlightRef.current && !force) return;
      inFlightRef.current = true;
      try {
        const [latestData, historyData, alertData] = await Promise.all([
          getLatestTelemetry(DEFAULT_DEVICE_ID),
          getTelemetryHistory(DEFAULT_DEVICE_ID, 25),
          getAlerts(DEFAULT_DEVICE_ID),
        ]);
        if (!mountedRef.current) return;
        setLatest(latestData);
        setHistory(historyData);
        setAlerts(alertData);
        setNotice(null);

        if (needsUserSync && !hasSyncedUserRef.current && onSyncUser) {
          hasSyncedUserRef.current = true;
          fetchCurrentUser()
            .then((freshUser) => {
              if (mountedRef.current) {
                onSyncUser(freshUser);
              }
            })
            .catch((syncErr) => {
              if (isAuthExpiredError(syncErr)) {
                triggerAutoLogout();
              } else {
                hasSyncedUserRef.current = false;
              }
            });
        }
      } catch (err) {
        if (!mountedRef.current) return;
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
        inFlightRef.current = false;
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [needsUserSync, onSyncUser, triggerAutoLogout]
  );

  useEffect(() => {
    loadAll(true);
    const timer = setInterval(() => {
      loadAll(false);
    }, 2000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setUsersLoading(true);
    setUsersError(null);
    try {
      const data = await getUsers();
      setUsersList(data);
    } catch (err) {
      if (isAuthExpiredError(err)) {
        setUsersModalOpen(false);
        triggerAutoLogout();
        return;
      }
      setUsersError(
        err instanceof Error && err.message
          ? err.message
          : "Không tải được danh sách tài khoản."
      );
    } finally {
      setUsersLoading(false);
    }
  }, [isAdmin, triggerAutoLogout]);

  const handleToggleUserRole = async (target: AdminUserItem) => {
    if (!isAdmin || target.id === user.id || updatingUserId !== null) return;
    const nextRole: UserRole = target.role === "admin" ? "staff" : "admin";
    setUpdatingUserId(target.id);
    setUsersError(null);
    try {
      const updated = await updateUserRole(target.id, nextRole);
      setUsersList((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
    } catch (err) {
      if (isAuthExpiredError(err)) {
        setUsersModalOpen(false);
        triggerAutoLogout();
        return;
      }
      setUsersError(
        err instanceof Error && err.message
          ? err.message
          : "Không thể cập nhật quyền tài khoản."
      );
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleRelayToggle = async (nextState: boolean) => {
    if (!isAdmin) return;
    setSubmitting(true);
    try {
      await controlRelay({
        device_id: DEFAULT_DEVICE_ID,
        relay_state: nextState,
        note: note.trim() || (nextState ? "Bật nguồn thiết bị" : "Ngắt nguồn khẩn cấp"),
      });
      await loadAll(true);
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
      await loadAll(true);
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

  const tempSparkValues = useMemo(
    () => history.slice(-10).map((p) => p.temperature),
    [history]
  );
  const vibSparkValues = useMemo(
    () => history.slice(-10).map((p) => p.vibration_rms),
    [history]
  );

  const flushAccountCloseAction = useCallback(() => {
    const action = pendingAfterAccountCloseRef.current;
    if (!action || !mountedRef.current) return;
    pendingAfterAccountCloseRef.current = null;
    if (action === "users") {
      setUsersModalOpen(true);
      loadUsers();
    } else if (action === "logout") {
      confirmLogout();
    }
  }, [confirmLogout, loadUsers]);

  const flushAllAlertsCloseAction = useCallback(() => {
    const nextAlert = pendingAlertRef.current;
    if (!nextAlert || !mountedRef.current) return;
    pendingAlertRef.current = null;
    setSelectedAlert(nextAlert);
  }, []);

  const scheduleAndroidModalFlush = useCallback((fn: () => void) => {
    if (Platform.OS === "ios") return;
    if (modalFallbackTimerRef.current) {
      clearTimeout(modalFallbackTimerRef.current);
    }
    modalFallbackTimerRef.current = setTimeout(() => {
      modalFallbackTimerRef.current = null;
      fn();
    }, 60);
  }, []);

  const openAlertFromAllModal = (item: AlertItem) => {
    pendingAlertRef.current = item;
    setAllAlertsOpen(false);
    scheduleAndroidModalFlush(flushAllAlertsCloseAction);
  };

  const openUsersFromAccountSheet = () => {
    pendingAfterAccountCloseRef.current = "users";
    setAccountMenuOpen(false);
    scheduleAndroidModalFlush(flushAccountCloseAction);
  };

  const requestLogoutFromAccountSheet = () => {
    pendingAfterAccountCloseRef.current = "logout";
    setAccountMenuOpen(false);
    scheduleAndroidModalFlush(flushAccountCloseAction);
  };

  if (loading && !latest && !notice) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#1D4ED8" />
        <Text style={styles.muted}>Đang kết nối hệ thống AIoT...</Text>
      </SafeAreaView>
    );
  }

  const status: HealthStatus = latest?.status ?? "NORMAL";
  const palette = statusPalette(status);
  const relayOn = Boolean(latest?.relay_state);
  const unresolvedCount = alerts.filter((a) => !a.acknowledged).length;

  const tempTag = sensorStatus(latest?.temperature, 50, 70);
  const vibTag = sensorStatus(latest?.vibration_rms, 0.9, 1.8);

  const pulseScale = headerPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.9, 2.4],
  });
  const pulseOpacity = headerPulse.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.6, 0.15, 0],
  });

  const parsedLatestDate = parseApiDate(latest?.timestamp);
  const latestMs = parsedLatestDate ? parsedLatestDate.getTime() : NaN;
  const isDataFresh =
    !notice && !Number.isNaN(latestMs) && Math.abs(nowMs - latestMs) <= 15000;

  const deviceId = latest?.device_id ?? DEFAULT_DEVICE_ID;
  const visibleAlerts = alerts.slice(0, 4);

  return (
    <View style={styles.root}>
      {/* STICKY NAVY TOP BAR */}
      <View
        style={[
          styles.topBarSafe,
          activeTab === "ai" && styles.topBarSafeAi,
        ]}
        onLayout={activeTab === "ai" ? handleAiHeaderLayout : undefined}
      >
        {activeTab === "ai" ? (
          <Svg
            width={aiHeaderSize.width}
            height={aiHeaderSize.height}
            viewBox={`0 0 ${aiHeaderSize.width} ${aiHeaderSize.height}`}
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            <Defs>
              <SvgLinearGradient id="aiTopGrad" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor="#0B1630" />
                <Stop offset="100%" stopColor="#132859" />
              </SvgLinearGradient>
            </Defs>
            <Rect
              x={0}
              y={0}
              width={aiHeaderSize.width}
              height={aiHeaderSize.height}
              fill="url(#aiTopGrad)"
            />
          </Svg>
        ) : null}

        <SafeAreaView>
          <View
            style={[
              styles.topBar,
              activeTab === "ai" && styles.topBarTransparent,
            ]}
          >
          {activeTab === "monitor" ? (
            <View style={styles.topBarLeft}>
              <AIoTGuardLogo size={34} />
              <View style={styles.topTitleWrap}>
                <Text style={styles.topTitle} numberOfLines={1}>
                  AIoT Guard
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
                  <Text
                    style={[
                      styles.topSub,
                      !isDataFresh && !notice && styles.topSubStale,
                    ]}
                    numberOfLines={1}
                  >
                    {notice
                      ? "Đang đồng bộ..."
                      : isDataFresh
                      ? `${deviceId} · ${formatTime(latest?.timestamp)}`
                      : latest?.timestamp
                      ? `Tạm dừng · Cuối ${formatTime(latest.timestamp)}`
                      : `${deviceId} · Chờ tín hiệu`}
                  </Text>
                </View>
              </View>
            </View>
          ) : (
            <View style={styles.topBarLeft}>
              <AIoTGuardLogo size={34} />
              <View style={styles.topTitleWrap}>
                <Text style={styles.topTitle} numberOfLines={1}>
                  AI &amp; Sự cố
                </Text>
              </View>
            </View>
          )}

          <TouchableOpacity
            style={[
              styles.avatarBtn,
              isAdmin ? styles.avatarBtnAdmin : styles.avatarBtnStaff,
            ]}
            onPress={() => setAccountMenuOpen(true)}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Mở thông tin tài khoản"
          >
            <Text
              style={[
                styles.avatarBtnText,
                isAdmin ? styles.avatarBtnTextAdmin : styles.avatarBtnTextStaff,
              ]}
            >
              {isAdmin ? "AD" : "NV"}
            </Text>
          </TouchableOpacity>
          </View>
        </SafeAreaView>
      </View>

      {/* BODY WITH KEYBOARD AVOIDANCE & SMOOTH TAB TRANSITION */}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Animated.View
          style={[
            styles.flex,
            {
              opacity: tabOpacity,
              transform: [{ translateY: tabSlideY }],
            },
          ]}
        >
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.scrollBody}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                tintColor="#ffffff"
                onRefresh={() => {
                  setRefreshing(true);
                  loadAll(true);
                }}
              />
            }
          >
          {activeTab === "monitor" ? (
            <>
              {/* SEAMLESS CURVED NAVY HERO PANEL */}
              <View style={styles.heroPanel} onLayout={handleMonitorHeroLayout}>
                <Svg
                  width={monitorHeroSize.width}
                  height={monitorHeroSize.height}
                  viewBox={`0 0 ${monitorHeroSize.width} ${monitorHeroSize.height}`}
                  preserveAspectRatio="none"
                  style={StyleSheet.absoluteFill}
                  pointerEvents="none"
                >
                  <Defs>
                    <SvgLinearGradient id="dashHeroGrad" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0%" stopColor="#0B1630" />
                      <Stop offset="22%" stopColor="#0B1630" />
                      <Stop offset="62%" stopColor="#132859" />
                      <Stop offset="100%" stopColor="#1D4ED8" />
                    </SvgLinearGradient>
                  </Defs>
                  <Rect
                    x={0}
                    y={0}
                    width={monitorHeroSize.width}
                    height={monitorHeroSize.height}
                    fill="url(#dashHeroGrad)"
                  />
                </Svg>

                <View style={styles.glassHeroCard}>
                  <HealthScoreRing
                    score={latest?.health_score ?? 100}
                    color={palette.lightFg}
                  />
                  <View style={styles.heroMetaCol}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.heroCardTitle} numberOfLines={1}>
                        HEALTH INDEX
                      </Text>
                      <View
                        style={[
                          styles.heroStatusPill,
                          { backgroundColor: palette.heroBg },
                        ]}
                      >
                        <Text
                          style={[
                            styles.heroStatusText,
                            { color: palette.lightFg },
                          ]}
                        >
                          {status}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.heroMetricRow}>
                      <Text style={styles.heroMetricLabel}>XGBoost</Text>
                      <Text style={styles.heroMetricVal}>
                        {(latest?.failure_probability ?? 0).toFixed(1)}%
                      </Text>
                    </View>
                    <View style={styles.heroTrack}>
                      <View
                        style={[
                          styles.heroFill,
                          {
                            width: `${Math.min(
                              100,
                              Math.max(4, latest?.failure_probability ?? 0)
                            )}%`,
                            backgroundColor: palette.lightFg,
                          },
                        ]}
                      />
                    </View>

                    <View style={styles.heroMetricRow}>
                      <Text style={styles.heroMetricLabel}>Isolation Forest</Text>
                      <Text
                        style={[
                          styles.heroMetricVal,
                          {
                            color: latest?.is_anomaly ? "#fca5a5" : "#6ee7b7",
                          },
                        ]}
                      >
                        {latest?.is_anomaly ? "Bất thường" : "Ổn định"} (
                        {(latest?.anomaly_score ?? 0).toFixed(2)})
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* FLOATING BENTO CONTENT */}
              <View style={styles.bentoBody}>
                {notice ? (
                  <View style={styles.noticePill}>
                    <Text style={styles.noticeText}>{notice}</Text>
                  </View>
                ) : null}

                {/* 2 FLOATING BORDERLESS BENTO SENSOR CARDS */}
                <View style={styles.sensorRow}>
                  <View style={styles.sensorCard}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.sensorLabel}>Nhiệt độ</Text>
                      <View
                        style={[
                          styles.statusTagPill,
                          { backgroundColor: tempTag.bg },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusTagText,
                            { color: tempTag.fg },
                          ]}
                        >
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
                    <MiniSparkline
                      values={tempSparkValues}
                      color="#ef4444"
                      gradId="sparkTemp"
                      minBound={20}
                      maxBound={90}
                    />
                  </View>

                  <View style={styles.sensorCard}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.sensorLabel}>Độ rung RMS</Text>
                      <View
                        style={[
                          styles.statusTagPill,
                          { backgroundColor: vibTag.bg },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusTagText,
                            { color: vibTag.fg },
                          ]}
                        >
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
                    <MiniSparkline
                      values={vibSparkValues}
                      color="#2563eb"
                      gradId="sparkVib"
                      minBound={0}
                      maxBound={2.5}
                    />
                  </View>
                </View>

                {/* BORDERLESS BENTO REAL-TIME DUAL-AXIS CHART */}
                <View style={styles.bentoCard}>
                  <RealtimeDualChart
                    data={history}
                    latestTemp={latest?.temperature}
                    latestVib={latest?.vibration_rms}
                  />
                </View>

                {/* BORDERLESS BENTO RELAY + TREESHAP CARD */}
                <View style={styles.bentoCard}>
                  <View style={styles.relayRow}>
                    <View style={styles.relayTextWrap}>
                      <View style={styles.relayTitleRow}>
                        <Text style={styles.cardTitle}>Nguồn động cơ (Relay)</Text>
                        {!isAdmin ? (
                          <View style={styles.adminPill}>
                            <Text style={styles.adminPillText}>Admin</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.caption}>
                        {relayOn
                          ? "Đang cấp nguồn vận hành (ON)"
                          : "Đã ngắt nguồn bảo vệ (OFF)"}
                      </Text>
                    </View>
                    <Switch
                      value={relayOn}
                      disabled={!isAdmin || submitting}
                      onValueChange={handleRelayToggle}
                      trackColor={{ false: "#cbd5e1", true: "#1D4ED8" }}
                      thumbColor="#ffffff"
                    />
                  </View>

                  {!isAdmin ? (
                    <Text style={styles.lockHintText}>
                      Chỉ tài khoản Admin mới có quyền đóng/ngắt Relay
                    </Text>
                  ) : null}

                  <View style={styles.divider} />

                  <View style={styles.shapSection}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.cardTitle}>TreeSHAP</Text>
                      <Text style={styles.shapRatioText}>
                        <Text style={{ color: "#2563eb" }}>
                          Rung {latest?.vib_contribution_pct ?? 50}%
                        </Text>
                        {" · "}
                        <Text style={{ color: "#ef4444" }}>
                          Nhiệt {latest?.temp_contribution_pct ?? 50}%
                        </Text>
                      </Text>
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
                    <View style={styles.recoBox}>
                      <Text style={styles.bodyText}>
                        {latest?.recommendation ?? "Thiết bị đang vận hành ổn định."}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </>
          ) : (
            <View style={styles.aiBentoBody}>
                {notice ? (
                  <View style={styles.noticePill}>
                    <Text style={styles.noticeText}>{notice}</Text>
                  </View>
                ) : null}

                {/* 1. GIẢ LẬP DỰ ĐOÁN AI */}
                <View style={styles.bentoCard}>
                  <Text style={styles.cardTitle}>Giả lập dự đoán AI</Text>

                  <View style={styles.presetRow}>
                    <TouchableOpacity
                      style={[styles.chip, styles.chipGreen]}
                      onPress={() => handleRunSimulation(32, 0.3)}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.chipText, { color: "#059669" }]}>
                        Bình thường
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.chip, styles.chipAmber]}
                      onPress={() => handleRunSimulation(45, 1.4)}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.chipText, { color: "#d97706" }]}>
                        Rung mạnh
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.chip, styles.chipRed]}
                      onPress={() => handleRunSimulation(76, 2.4)}
                      activeOpacity={0.75}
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
                        style={styles.softInput}
                        keyboardType="decimal-pad"
                        value={simTemp}
                        onChangeText={setSimTemp}
                      />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.inputLabel}>Độ rung RMS (g)</Text>
                      <TextInput
                        style={styles.softInput}
                        keyboardType="decimal-pad"
                        value={simVib}
                        onChangeText={setSimVib}
                      />
                    </View>
                  </View>

                  <TouchableOpacity
                    style={[styles.btnDark, simLoading && styles.disabled]}
                    disabled={simLoading}
                    onPress={() => handleRunSimulation()}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.btnText}>
                      {simLoading ? "Đang dự đoán..." : "Chạy thử mô hình AI"}
                    </Text>
                  </TouchableOpacity>

                  {simResult ? (
                    <View
                      style={[
                        styles.resultBox,
                        { backgroundColor: statusPalette(simResult.status).bg },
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

                {/* 2. XÁC NHẬN BẢO TRÌ */}
                <View style={styles.bentoCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>Xác nhận bảo trì</Text>
                    {!isAdmin ? (
                      <View style={styles.adminPill}>
                        <Text style={styles.adminPillText}>Chỉ Admin</Text>
                      </View>
                    ) : null}
                  </View>

                  {!isAdmin ? (
                    <Text style={styles.lockHintText}>
                      Tài khoản Nhân viên chỉ có quyền xem. Chỉ Admin mới có thể xác nhận bảo trì và khôi phục Relay.
                    </Text>
                  ) : null}

                  <TextInput
                    style={[styles.softInput, !isAdmin && styles.inputDisabled]}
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
                      styles.btnDark,
                      (!isAdmin || submitting) && styles.disabled,
                    ]}
                    disabled={!isAdmin || submitting}
                    onPress={handleAckMaintenance}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.btnText}>
                      {submitting
                        ? "Đang gửi lệnh..."
                        : "Xác nhận bảo trì & Bật Relay"}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* 3. NHẬT KÝ SỰ CỐ (MAX 4 INLINE + XEM TẤT CẢ MODAL) */}
                <View style={styles.bentoCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>
                      Nhật ký sự cố ({alerts.length})
                    </Text>
                    <TouchableOpacity
                      style={styles.csvPill}
                      onPress={() => Linking.openURL(getExportCsvUrl(DEFAULT_DEVICE_ID))}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.csvPillText}>Xuất CSV</Text>
                    </TouchableOpacity>
                  </View>

                  {alerts.length === 0 ? (
                    <Text style={styles.caption}>Chưa ghi nhận sự cố nào.</Text>
                  ) : (
                    <>
                      {visibleAlerts.map((a, idx) => {
                        const ap = statusPalette(a.status);
                        return (
                          <TouchableOpacity
                            key={a.id}
                            style={[
                              styles.alertRow,
                              idx === 0 && styles.alertRowFirst,
                            ]}
                            activeOpacity={0.7}
                            onPress={() => setSelectedAlert(a)}
                          >
                            <View style={styles.rowBetween}>
                              <View style={styles.alertMetaRow}>
                                <View
                                  style={[
                                    styles.statusTagPill,
                                    { backgroundColor: ap.bg },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.statusTagText,
                                      { color: ap.fg },
                                    ]}
                                  >
                                    {a.status}
                                  </Text>
                                </View>
                                <Text style={styles.caption}>
                                  {formatTime(a.created_at)}
                                </Text>
                              </View>
                              <Text
                                style={[
                                  styles.alertStateText,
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
                      })}

                      {alerts.length > 4 ? (
                        <TouchableOpacity
                          style={styles.viewAllBtn}
                          onPress={() => setAllAlertsOpen(true)}
                          activeOpacity={0.75}
                        >
                          <Text style={styles.viewAllText}>
                            Xem tất cả ({alerts.length})
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </>
                  )}
                </View>
            </View>
          )}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>

      {/* FLOATING PILL BOTTOM BAR */}
      <SafeAreaView style={styles.floatingBarSafe}>
        <View style={styles.floatingBarWrap}>
          <View style={styles.floatingPill}>
            <TouchableOpacity
              style={[
                styles.pillTab,
                activeTab === "monitor" && styles.pillTabActive,
              ]}
              onPress={() => setActiveTab("monitor")}
              activeOpacity={0.85}
            >
              <Text
                style={[
                  styles.pillTabLabel,
                  activeTab === "monitor" && styles.pillTabLabelActive,
                ]}
              >
                Giám sát
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.pillTab,
                activeTab === "ai" && styles.pillTabActive,
              ]}
              onPress={() => setActiveTab("ai")}
              activeOpacity={0.85}
            >
              <View style={styles.tabTitleRow}>
                <Text
                  style={[
                    styles.pillTabLabel,
                    activeTab === "ai" && styles.pillTabLabelActive,
                  ]}
                >
                  AI &amp; Sự cố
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
        </View>
      </SafeAreaView>

      {/* CLEAN ACCOUNT BOTTOM SHEET */}
      <Modal
        visible={accountMenuOpen}
        transparent
        statusBarTranslucent
        animationType="slide"
        onRequestClose={() => setAccountMenuOpen(false)}
        onDismiss={flushAccountCloseAction}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setAccountMenuOpen(false)}
        >
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />

            <View style={styles.accountHeaderRow}>
              <View
                style={[
                  styles.sheetAvatar,
                  isAdmin ? styles.sheetAvatarAdmin : styles.sheetAvatarStaff,
                ]}
              >
                <Text
                  style={[
                    styles.sheetAvatarText,
                    isAdmin
                      ? styles.sheetAvatarTextAdmin
                      : styles.sheetAvatarTextStaff,
                  ]}
                >
                  {isAdmin ? "AD" : "NV"}
                </Text>
              </View>

              <View style={styles.accountIdentity}>
                <Text style={styles.accountName} numberOfLines={1}>
                  {user.full_name}
                </Text>
                <Text style={styles.accountHandle} numberOfLines={1}>
                  @{user.username}
                </Text>
              </View>

              <View
                style={[
                  styles.rolePill,
                  isAdmin ? styles.rolePillAdmin : styles.rolePillStaff,
                ]}
              >
                <Text
                  style={[
                    styles.rolePillText,
                    isAdmin
                      ? styles.rolePillTextAdmin
                      : styles.rolePillTextStaff,
                  ]}
                >
                  {isAdmin ? "ADMIN" : "STAFF"}
                </Text>
              </View>
            </View>

            <View style={styles.permCard}>
              <View style={styles.permRow}>
                <Text style={styles.permLabel}>Giám sát, AI &amp; Xuất CSV</Text>
                <Text style={[styles.permVal, { color: "#059669" }]}>
                  Cho phép
                </Text>
              </View>
              <View style={styles.permDivider} />
              <View style={styles.permRow}>
                <Text style={styles.permLabel}>Đóng/ngắt Relay &amp; Bảo trì</Text>
                <Text
                  style={[
                    styles.permVal,
                    { color: isAdmin ? "#059669" : "#d97706" },
                  ]}
                >
                  {isAdmin ? "Cho phép" : "Bị khóa"}
                </Text>
              </View>
            </View>

            {isAdmin ? (
              <TouchableOpacity
                style={styles.manageUsersBtn}
                onPress={openUsersFromAccountSheet}
                activeOpacity={0.8}
              >
                <Text style={styles.manageUsersText}>Quản lý tài khoản</Text>
              </TouchableOpacity>
            ) : null}

            <View style={styles.sheetBtnRow}>
              <TouchableOpacity
                style={styles.sheetSecondaryBtn}
                onPress={() => setAccountMenuOpen(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.sheetSecondaryText}>Đóng</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.sheetDangerBtn}
                onPress={requestLogoutFromAccountSheet}
                activeOpacity={0.8}
              >
                <Text style={styles.sheetDangerText}>Đăng xuất</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ADMIN USERS MANAGEMENT MODAL */}
      <Modal
        visible={usersModalOpen}
        transparent
        statusBarTranslucent
        animationType="slide"
        onRequestClose={() => setUsersModalOpen(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setUsersModalOpen(false)}
        >
          <Pressable style={styles.fullSheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <View style={styles.rowBetween}>
              <View>
                <Text style={styles.modalTitle}>Quản lý tài khoản</Text>
                <Text style={styles.caption}>
                  Phân quyền Admin / Nhân viên ({usersList.length})
                </Text>
              </View>
              <TouchableOpacity
                style={styles.closeChip}
                onPress={() => setUsersModalOpen(false)}
              >
                <Text style={styles.closeChipText}>Đóng</Text>
              </TouchableOpacity>
            </View>

            {usersError ? (
              <View style={styles.modalErrorBox}>
                <Text style={styles.modalErrorText}>{usersError}</Text>
                <TouchableOpacity
                  style={styles.retryBtn}
                  onPress={loadUsers}
                  activeOpacity={0.75}
                >
                  <Text style={styles.retryBtnText}>Thử lại</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {usersLoading ? (
              <View style={styles.modalLoader}>
                <ActivityIndicator size="small" color="#1D4ED8" />
                <Text style={styles.caption}>Đang tải danh sách tài khoản...</Text>
              </View>
            ) : (
              <ScrollView
                style={styles.fullSheetScroll}
                showsVerticalScrollIndicator={false}
              >
                {usersList.map((u, idx) => {
                  const isSelf = u.id === user.id;
                  const targetIsAdmin = u.role === "admin";
                  const isBusy = updatingUserId === u.id;
                  return (
                    <View
                      key={u.id}
                      style={[
                        styles.userListRow,
                        idx === 0 && styles.alertRowFirst,
                      ]}
                    >
                      <View style={styles.userListMeta}>
                        <View style={styles.userListNameRow}>
                          <Text style={styles.userListName} numberOfLines={1}>
                            {u.full_name}
                          </Text>
                          {isSelf ? (
                            <View style={styles.selfBadge}>
                              <Text style={styles.selfBadgeText}>Bạn</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.caption} numberOfLines={1}>
                          @{u.username} · {targetIsAdmin ? "Admin" : "Nhân viên"}
                        </Text>
                      </View>

                      <TouchableOpacity
                        style={[
                          styles.roleActionBtn,
                          targetIsAdmin
                            ? styles.roleActionDemote
                            : styles.roleActionPromote,
                          (isSelf || isBusy) && styles.disabled,
                        ]}
                        disabled={isSelf || updatingUserId !== null}
                        onPress={() => handleToggleUserRole(u)}
                        activeOpacity={0.75}
                      >
                        {isBusy ? (
                          <ActivityIndicator
                            size="small"
                            color={targetIsAdmin ? "#b45309" : "#1d4ed8"}
                          />
                        ) : (
                          <Text
                            style={[
                              styles.roleActionText,
                              targetIsAdmin
                                ? styles.roleActionDemoteText
                                : styles.roleActionPromoteText,
                            ]}
                          >
                            {isSelf
                              ? "Đang dùng"
                              : targetIsAdmin
                              ? "Hạ Staff"
                              : "Lên Admin"}
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ALL ALERTS MODAL */}
      <Modal
        visible={allAlertsOpen}
        transparent
        statusBarTranslucent
        animationType="slide"
        onRequestClose={() => setAllAlertsOpen(false)}
        onDismiss={flushAllAlertsCloseAction}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setAllAlertsOpen(false)}
        >
          <Pressable style={styles.fullSheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <View style={styles.rowBetween}>
              <Text style={styles.modalTitle}>
                Tất cả sự cố ({alerts.length})
              </Text>
              <View style={styles.allAlertsHeaderActions}>
                <TouchableOpacity
                  style={styles.csvPill}
                  onPress={() => Linking.openURL(getExportCsvUrl(DEFAULT_DEVICE_ID))}
                >
                  <Text style={styles.csvPillText}>Xuất CSV</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.closeChip}
                  onPress={() => setAllAlertsOpen(false)}
                >
                  <Text style={styles.closeChipText}>Đóng</Text>
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              style={styles.fullSheetScroll}
              showsVerticalScrollIndicator={false}
            >
              {alerts.map((a, idx) => {
                const ap = statusPalette(a.status);
                return (
                  <TouchableOpacity
                    key={a.id}
                    style={[
                      styles.alertRow,
                      idx === 0 && styles.alertRowFirst,
                    ]}
                    activeOpacity={0.7}
                    onPress={() => openAlertFromAllModal(a)}
                  >
                    <View style={styles.rowBetween}>
                      <View style={styles.alertMetaRow}>
                        <View
                          style={[
                            styles.statusTagPill,
                            { backgroundColor: ap.bg },
                          ]}
                        >
                          <Text
                            style={[styles.statusTagText, { color: ap.fg }]}
                          >
                            {a.status}
                          </Text>
                        </View>
                        <Text style={styles.caption}>
                          {formatDateTime(a.created_at)}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.alertStateText,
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
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ALERT DETAIL XAI BOTTOM SHEET MODAL */}
      <Modal
        visible={Boolean(selectedAlert)}
        transparent
        statusBarTranslucent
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
                      styles.statusTagPill,
                      {
                        backgroundColor: statusPalette(selectedAlert.status).bg,
                        paddingHorizontal: 11,
                        paddingVertical: 4,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusTagText,
                        {
                          color: statusPalette(selectedAlert.status).fg,
                          fontSize: 11,
                        },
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
                  Chi tiết cảnh báo &amp; Khuyến nghị XAI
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
                  style={styles.btnDark}
                  onPress={() => setSelectedAlert(null)}
                >
                  <Text style={styles.btnText}>Đóng</Text>
                </TouchableOpacity>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const bentoShadow = Platform.select({
  ios: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
  },
  android: {
    elevation: 3,
  },
});

const floatingCardShadow = Platform.select({
  ios: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
  },
  android: {
    elevation: 6,
  },
});

const floatingShadow = Platform.select({
  ios: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
  },
  android: {
    elevation: 6,
  },
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#F3F5F9" },
  flex: { flex: 1 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#F3F5F9",
  },
  muted: { fontSize: 13, color: "#64748b" },

  // Sticky Navy Top Bar (Zero seam into curved hero below)
  topBarSafe: {
    backgroundColor: "#0B1630",
    borderBottomWidth: 0,
    elevation: 0,
    shadowOpacity: 0,
    paddingTop:
      Platform.OS === "android"
        ? (StatusBar.currentHeight ?? 24) + 10
        : 0,
  },
  topBarSafeAi: {
    overflow: "hidden",
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    paddingBottom: 4,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 10,
    backgroundColor: "#0B1630",
  },
  topBarTransparent: {
    backgroundColor: "transparent",
  },
  topBarLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  topTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  topTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: -0.2,
  },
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
  liveDot: { width: 6.5, height: 6.5, borderRadius: 999 },
  topSub: {
    fontSize: 11.5,
    color: "rgba(226, 232, 240, 0.78)",
    fontWeight: "600",
    flexShrink: 1,
  },
  topSubStale: {
    color: "#fcd34d",
  },

  avatarBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    flexShrink: 0,
  },
  avatarBtnAdmin: {
    backgroundColor: "rgba(59, 130, 246, 0.24)",
    borderColor: "rgba(147, 197, 253, 0.5)",
  },
  avatarBtnStaff: {
    backgroundColor: "rgba(245, 158, 11, 0.24)",
    borderColor: "rgba(252, 211, 77, 0.55)",
  },
  avatarBtnText: {
    fontSize: 11.5,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  avatarBtnTextAdmin: { color: "#dbeafe" },
  avatarBtnTextStaff: { color: "#fef3c7" },

  scrollBody: {
    paddingBottom: 20,
  },

  // Curved Navy Hero Panel (Monitor Tab)
  heroPanel: {
    overflow: "hidden",
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 40,
    backgroundColor: "#0B1630",
    zIndex: 1,
    elevation: 2,
  },
  glassHeroCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: "rgba(255, 255, 255, 0.11)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
    borderRadius: 20,
    padding: 14,
  },
  ringBox: {
    width: 56,
    height: 56,
    alignItems: "center",
    justifyContent: "center",
  },
  ringCenter: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  ringScore: {
    fontSize: 14,
    fontWeight: "800",
    color: "#ffffff",
  },
  heroMetaCol: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  heroCardTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: "#ffffff",
    flexShrink: 1,
  },
  heroStatusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  heroStatusText: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  heroMetricRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  heroMetricLabel: {
    fontSize: 11.5,
    color: "rgba(226, 232, 240, 0.78)",
    fontWeight: "500",
  },
  heroMetricVal: {
    fontSize: 11.5,
    color: "#ffffff",
    fontWeight: "700",
  },
  heroTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: "rgba(255, 255, 255, 0.18)",
    overflow: "hidden",
  },
  heroFill: {
    height: "100%",
    borderRadius: 999,
  },

  // Bento Layout
  bentoBody: {
    paddingHorizontal: 14,
    gap: 12,
    marginTop: -22,
    zIndex: 10,
  },
  aiBentoBody: {
    paddingTop: 14,
    paddingHorizontal: 14,
    gap: 12,
  },

  noticePill: {
    backgroundColor: "#EFF6FF",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  noticeText: {
    fontSize: 12,
    color: "#1D4ED8",
    fontWeight: "600",
  },

  // 2 Floating Borderless Sensor Cards
  sensorRow: {
    flexDirection: "row",
    gap: 12,
    zIndex: 10,
  },
  sensorCard: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 14,
    gap: 6,
    zIndex: 10,
    ...floatingCardShadow,
  },
  sensorLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#64748b",
  },
  statusTagPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  statusTagText: {
    fontSize: 10,
    fontWeight: "700",
  },
  valueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 3,
    marginTop: 2,
  },
  sensorValue: {
    fontSize: 25,
    fontWeight: "800",
    color: "#0F172A",
    letterSpacing: -0.5,
  },
  sensorUnit: {
    fontSize: 13,
    fontWeight: "600",
    color: "#64748b",
  },
  sparkWrap: {
    height: 28,
    marginTop: 2,
  },

  // Borderless Bento Card
  bentoCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 16,
    gap: 12,
    ...bentoShadow,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: "800",
    color: "#0F172A",
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  caption: { fontSize: 11.5, color: "#64748b" },
  boldSmall: { fontSize: 12, fontWeight: "700", color: "#0F172A" },
  bodyText: { fontSize: 12.5, color: "#334155", lineHeight: 18 },

  // Relay + TreeSHAP combined card
  relayRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  relayTextWrap: {
    flex: 1,
    gap: 3,
  },
  relayTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  adminPill: {
    backgroundColor: "#FFFBEB",
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  adminPillText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#B45309",
  },
  lockHintText: {
    fontSize: 11.5,
    fontWeight: "500",
    color: "#92400E",
    backgroundColor: "#FFFBEB",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    lineHeight: 16,
  },
  divider: {
    height: 1,
    backgroundColor: "#F1F5F9",
  },
  shapSection: {
    gap: 9,
  },
  shapRatioText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#64748b",
  },
  shapBar: {
    flexDirection: "row",
    height: 8,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "#E2E8F0",
  },
  shapVib: { backgroundColor: "#2563EB" },
  shapTemp: { backgroundColor: "#EF4444" },
  recoBox: {
    backgroundColor: "#F8FAFC",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },

  // Tab 2 Controls (Borderless Pastel)
  presetRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  chipGreen: { backgroundColor: "#ECFDF5" },
  chipAmber: { backgroundColor: "#FFFBEB" },
  chipRed: { backgroundColor: "#FEF2F2" },
  chipText: { fontSize: 12, fontWeight: "700" },

  inputRow: { flexDirection: "row", gap: 10 },
  inputLabel: { fontSize: 11.5, fontWeight: "700", color: "#475569", marginBottom: 4 },
  softInput: {
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 13.5,
    color: "#0F172A",
    backgroundColor: "#F4F6FA",
  },
  inputDisabled: {
    backgroundColor: "#F1F5F9",
    color: "#94A3B8",
  },
  btnDark: {
    backgroundColor: "#0F172A",
    paddingVertical: 13,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.55 },
  btnText: { color: "#ffffff", fontWeight: "700", fontSize: 13.5 },
  resultBox: {
    padding: 12,
    borderRadius: 13,
    gap: 4,
  },

  // Alerts
  csvPill: {
    backgroundColor: "#EFF6FF",
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  csvPillText: { fontSize: 11.5, fontWeight: "700", color: "#1D4ED8" },
  alertRow: {
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
    paddingTop: 11,
    gap: 5,
  },
  alertRowFirst: {
    borderTopWidth: 0,
    paddingTop: 0,
  },
  alertMetaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  alertStateText: { fontSize: 11.5, fontWeight: "700" },
  viewAllBtn: {
    backgroundColor: "#F3F5F9",
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  viewAllText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#0F172A",
  },

  // Floating Pill Bottom Bar
  floatingBarSafe: {
    backgroundColor: "#F3F5F9",
  },
  floatingBarWrap: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: Platform.OS === "ios" ? 6 : 16,
  },
  floatingPill: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 5,
    gap: 6,
    ...floatingShadow,
  },
  pillTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 11,
    borderRadius: 15,
  },
  pillTabActive: {
    backgroundColor: "#0F172A",
  },
  tabTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  pillTabLabel: { fontSize: 13, fontWeight: "700", color: "#64748B" },
  pillTabLabelActive: { color: "#ffffff", fontWeight: "800" },
  tabBadge: {
    backgroundColor: "#DC2626",
    borderRadius: 999,
    minWidth: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  tabBadgeText: { color: "#ffffff", fontSize: 10, fontWeight: "800" },

  // Shared Modal Sheets
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(11, 22, 48, 0.45)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === "ios" ? 30 : 22,
    gap: 14,
    maxHeight: "78%",
  },
  fullSheet: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: Platform.OS === "ios" ? 30 : 22,
    gap: 14,
    height: "84%",
  },
  fullSheetScroll: {
    flex: 1,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 999,
    backgroundColor: "#CBD5E1",
    alignSelf: "center",
    marginBottom: 2,
  },
  modalTitle: { fontSize: 16, fontWeight: "800", color: "#0F172A" },
  modalBodyScroll: { maxHeight: 240 },
  modalBodyText: { fontSize: 14, color: "#1E293B", lineHeight: 22 },
  modalMetaBox: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#F4F6FA",
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
    gap: 10,
  },

  // Account Bottom Sheet
  accountHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  sheetAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetAvatarAdmin: { backgroundColor: "#EFF6FF" },
  sheetAvatarStaff: { backgroundColor: "#FFFBEB" },
  sheetAvatarText: { fontSize: 14, fontWeight: "800" },
  sheetAvatarTextAdmin: { color: "#1D4ED8" },
  sheetAvatarTextStaff: { color: "#B45309" },
  accountIdentity: { flex: 1, minWidth: 0, gap: 2 },
  accountName: { fontSize: 15.5, fontWeight: "800", color: "#0F172A" },
  accountHandle: { fontSize: 12.5, fontWeight: "500", color: "#64748B" },
  rolePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  rolePillAdmin: { backgroundColor: "#0F172A" },
  rolePillStaff: { backgroundColor: "#FFFBEB" },
  rolePillText: { fontSize: 10, fontWeight: "800", letterSpacing: 0.4 },
  rolePillTextAdmin: { color: "#ffffff" },
  rolePillTextStaff: { color: "#B45309" },

  permCard: {
    backgroundColor: "#F4F6FA",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  permRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 11,
    gap: 10,
  },
  permDivider: {
    height: 1,
    backgroundColor: "#E2E8F0",
  },
  permLabel: { fontSize: 12.5, fontWeight: "600", color: "#334155", flex: 1 },
  permVal: { fontSize: 12.5, fontWeight: "800" },

  manageUsersBtn: {
    backgroundColor: "#EFF6FF",
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  manageUsersText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: "#1D4ED8",
  },

  sheetBtnRow: {
    flexDirection: "row",
    gap: 10,
  },
  sheetSecondaryBtn: {
    flex: 1,
    backgroundColor: "#F3F5F9",
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetSecondaryText: { fontSize: 13.5, fontWeight: "700", color: "#334155" },
  sheetDangerBtn: {
    flex: 1,
    backgroundColor: "#FEF2F2",
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetDangerText: { fontSize: 13.5, fontWeight: "700", color: "#DC2626" },

  // Users Management Modal
  closeChip: {
    backgroundColor: "#F3F5F9",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  closeChipText: { fontSize: 12, fontWeight: "700", color: "#334155" },
  allAlertsHeaderActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  modalErrorBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: "#FEF2F2",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  modalErrorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: "#DC2626",
  },
  retryBtn: {
    backgroundColor: "#ffffff",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  retryBtnText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#DC2626",
  },
  modalLoader: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  userListRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
    paddingVertical: 12,
  },
  userListMeta: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  userListNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  userListName: {
    fontSize: 13.5,
    fontWeight: "700",
    color: "#0F172A",
    flexShrink: 1,
  },
  selfBadge: {
    backgroundColor: "#EFF6FF",
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  selfBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    color: "#1D4ED8",
  },
  roleActionBtn: {
    minWidth: 86,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  roleActionPromote: {
    backgroundColor: "#EFF6FF",
  },
  roleActionDemote: {
    backgroundColor: "#FFFBEB",
  },
  roleActionText: {
    fontSize: 12,
    fontWeight: "700",
  },
  roleActionPromoteText: {
    color: "#1D4ED8",
  },
  roleActionDemoteText: {
    color: "#B45309",
  },
});
