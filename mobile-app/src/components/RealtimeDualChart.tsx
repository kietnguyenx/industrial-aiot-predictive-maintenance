import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  LayoutChangeEvent,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from "react-native-svg";
import { TelemetryPoint } from "../types/telemetry";

type ChartViewMode = "both" | "temp" | "vib";

interface RealtimeDualChartProps {
  data: TelemetryPoint[];
  latestTemp?: number;
  latestVib?: number;
}

const MAX_POINTS = 20;
const TEMP_MIN = 20;
const TEMP_MAX = 90;
const VIB_MIN = 0.0;
const VIB_MAX = 2.5;
const PLOT_HEIGHT = 178;
const PAD_TOP = 14;
const PAD_BOTTOM = 12;
const INNER_HEIGHT = PLOT_HEIGHT - PAD_TOP - PAD_BOTTOM;

interface Point2D {
  x: number;
  y: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatClock(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function buildSmoothPath(points: Point2D[]): string {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  }
  if (n === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
  }

  // Monotone Cubic Hermite Spline (Fritsch-Carlson) — smooth without overshooting peaks/valleys
  const dx: number[] = [];
  const dy: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1].x - points[i].x;
    const dyi = points[i + 1].y - points[i].y;
    dx.push(dxi);
    dy.push(dyi);
    m.push(dxi === 0 ? 0 : dyi / dxi);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        tangents[i] = t * a * m[i];
        tangents[i + 1] = t * b * m[i];
      }
    }
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const cp1x = points[i].x + h;
    const cp1y = clamp(points[i].y + tangents[i] * h, PAD_TOP, PAD_TOP + INNER_HEIGHT);
    const cp2x = points[i + 1].x - h;
    const cp2y = clamp(points[i + 1].y - tangents[i + 1] * h, PAD_TOP, PAD_TOP + INNER_HEIGHT);
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${points[i + 1].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
  }
  return d;
}

function buildAreaPath(points: Point2D[], baselineY: number): string {
  if (points.length < 2) return "";
  const curve = buildSmoothPath(points);
  const last = points[points.length - 1];
  const first = points[0];
  return `${curve} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

export default function RealtimeDualChart({
  data,
  latestTemp,
  latestVib,
}: RealtimeDualChartProps) {
  const [mode, setMode] = useState<ChartViewMode>("both");
  const [plotWidth, setPlotWidth] = useState(240);

  // Smooth horizontal slide when new telemetry arrives
  const slideAnim = useRef(new Animated.Value(0)).current;
  const lastTimestampRef = useRef<string | null>(null);

  // Continuous radar pulse on newest live points
  const pulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 1500,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  const series = useMemo(() => data.slice(-MAX_POINTS), [data]);

  const stepX = useMemo(() => {
    const count = Math.max(2, series.length);
    return plotWidth / (count - 1);
  }, [plotWidth, series.length]);

  useEffect(() => {
    const newestTs = series.length > 0 ? series[series.length - 1].timestamp : null;
    if (newestTs && lastTimestampRef.current && newestTs !== lastTimestampRef.current) {
      slideAnim.setValue(Math.min(28, stepX));
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 480,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
    lastTimestampRef.current = newestTs;
  }, [series, slideAnim, stepX]);

  const handlePlotLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 40 && Math.abs(w - plotWidth) > 2) {
      setPlotWidth(w);
    }
  };

  const { tempPoints, vibPoints } = useMemo(() => {
    const tPts: Point2D[] = [];
    const vPts: Point2D[] = [];
    const n = series.length;
    if (n === 0) return { tempPoints: tPts, vibPoints: vPts };

    series.forEach((pt, idx) => {
      const x = n === 1 ? plotWidth / 2 : (idx / (n - 1)) * plotWidth;
      const tNorm = clamp((pt.temperature - TEMP_MIN) / (TEMP_MAX - TEMP_MIN), 0, 1);
      const vNorm = clamp((pt.vibration_rms - VIB_MIN) / (VIB_MAX - VIB_MIN), 0, 1);
      tPts.push({ x, y: PAD_TOP + INNER_HEIGHT * (1 - tNorm) });
      vPts.push({ x, y: PAD_TOP + INNER_HEIGHT * (1 - vNorm) });
    });

    return { tempPoints: tPts, vibPoints: vPts };
  }, [series, plotWidth]);

  const baselineY = PAD_TOP + INNER_HEIGHT;
  const dangerTempY =
    PAD_TOP + INNER_HEIGHT * (1 - (70 - TEMP_MIN) / (TEMP_MAX - TEMP_MIN));

  const showTemp = mode === "both" || mode === "temp";
  const showVib = mode === "both" || mode === "vib";

  const yTicks = [1, 0.75, 0.5, 0.25, 0];

  // Pick 4 evenly spaced X-axis labels
  const xLabels = useMemo(() => {
    if (series.length === 0) return [];
    if (series.length <= 4) {
      return series.map((p) => formatClock(p.timestamp));
    }
    const indices = [
      0,
      Math.floor((series.length - 1) / 3),
      Math.floor(((series.length - 1) * 2) / 3),
      series.length - 1,
    ];
    return indices.map((i) => formatClock(series[i]?.timestamp));
  }, [series]);

  const pulseScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.8, 2.6],
  });
  const pulseOpacity = pulseAnim.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [0.65, 0.2, 0],
  });

  const lastTempPt = tempPoints[tempPoints.length - 1];
  const lastVibPt = vibPoints[vibPoints.length - 1];

  return (
    <View style={styles.wrapper}>
      {/* Header + Mode Segment */}
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <View style={styles.liveDotWrap}>
            <Animated.View
              style={[
                styles.livePing,
                { transform: [{ scale: pulseScale }], opacity: pulseOpacity },
              ]}
            />
            <View style={styles.liveDotCore} />
          </View>
          <View style={styles.titleTextWrap}>
            <Text style={styles.title} numberOfLines={1}>
              Nhiệt độ & Độ rung
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {series.length > 0
                ? `${series.length} mẫu gần nhất · 2s/lần`
                : "Đang chờ dữ liệu ESP32..."}
            </Text>
          </View>
        </View>

        <View style={styles.segment}>
          {(
            [
              { key: "both", label: "Cả 2" },
              { key: "temp", label: "Nhiệt" },
              { key: "vib", label: "Rung" },
            ] as { key: ChartViewMode; label: string }[]
          ).map((item) => (
            <TouchableOpacity
              key={item.key}
              style={[styles.segBtn, mode === item.key && styles.segActive]}
              onPress={() => setMode(item.key)}
            >
              <Text
                style={[styles.segText, mode === item.key && styles.segTextActive]}
              >
                {item.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Legend Row */}
      <View style={styles.legendRow}>
        {showTemp ? (
          <View style={styles.legendItem}>
            <View style={[styles.legendSwatch, styles.swatchTemp]} />
            <Text style={styles.legendLabel}>Nhiệt độ (°C)</Text>
            <Text style={[styles.legendValue, { color: "#ef4444" }]}>
              {latestTemp !== undefined ? `${latestTemp.toFixed(1)}°` : "--"}
            </Text>
          </View>
        ) : null}

        {showVib ? (
          <View style={styles.legendItem}>
            <View style={[styles.legendSwatch, styles.swatchVib]} />
            <Text style={styles.legendLabel}>Độ rung RMS (g)</Text>
            <Text style={[styles.legendValue, { color: "#2563eb" }]}>
              {latestVib !== undefined ? `${latestVib.toFixed(2)}g` : "--"}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Main Dual-Axis Plot */}
      <View style={styles.chartFrame}>
        {/* Left Y-Axis (Temperature) */}
        <View style={styles.yAxisLeft}>
          {yTicks.map((ratio) => (
            <Text key={`t-${ratio}`} style={[styles.axisText, { color: "#ef4444" }]}>
              {Math.round(TEMP_MIN + (TEMP_MAX - TEMP_MIN) * ratio)}°
            </Text>
          ))}
        </View>

        {/* Center Clipped Plot Viewport */}
        <View style={styles.plotViewport} onLayout={handlePlotLayout}>
          {/* Static Gridlines + Danger Threshold */}
          <Svg
            width={plotWidth}
            height={PLOT_HEIGHT}
            style={StyleSheet.absoluteFill}
          >
            {yTicks.map((ratio) => {
              const y = PAD_TOP + INNER_HEIGHT * (1 - ratio);
              return (
                <Line
                  key={`g-${ratio}`}
                  x1={0}
                  y1={y}
                  x2={plotWidth}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeWidth={1}
                />
              );
            })}
            {showTemp ? (
              <Line
                x1={0}
                y1={dangerTempY}
                x2={plotWidth}
                y2={dangerTempY}
                stroke="rgba(239, 68, 68, 0.45)"
                strokeWidth={1.2}
                strokeDasharray="4,4"
              />
            ) : null}
          </Svg>

          {/* Animated Sliding Spline Curves */}
          <Animated.View
            style={[
              styles.animatedPlot,
              { transform: [{ translateX: slideAnim }] },
            ]}
          >
            <Svg width={plotWidth} height={PLOT_HEIGHT}>
              <Defs>
                <LinearGradient id="tempGrad" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor="#ef4444" stopOpacity="0.24" />
                  <Stop offset="100%" stopColor="#ef4444" stopOpacity="0.02" />
                </LinearGradient>
                <LinearGradient id="vibGrad" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor="#2563eb" stopOpacity="0.18" />
                  <Stop offset="100%" stopColor="#2563eb" stopOpacity="0.01" />
                </LinearGradient>
              </Defs>

              {showTemp && tempPoints.length >= 2 ? (
                <>
                  <Path
                    d={buildAreaPath(tempPoints, baselineY)}
                    fill="url(#tempGrad)"
                  />
                  <Path
                    d={buildSmoothPath(tempPoints)}
                    fill="none"
                    stroke="#ef4444"
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </>
              ) : null}

              {showVib && vibPoints.length >= 2 ? (
                <>
                  <Path
                    d={buildAreaPath(vibPoints, baselineY)}
                    fill="url(#vibGrad)"
                  />
                  <Path
                    d={buildSmoothPath(vibPoints)}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </>
              ) : null}

              {showTemp
                ? tempPoints.map((pt, i) => (
                    <Circle
                      key={`tp-${i}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={i === tempPoints.length - 1 ? 4.2 : 2.1}
                      fill="#ef4444"
                      stroke="#ffffff"
                      strokeWidth={i === tempPoints.length - 1 ? 1.6 : 1.1}
                    />
                  ))
                : null}

              {showVib
                ? vibPoints.map((pt, i) => (
                    <Circle
                      key={`vp-${i}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={i === vibPoints.length - 1 ? 4.2 : 2.1}
                      fill="#2563eb"
                      stroke="#ffffff"
                      strokeWidth={i === vibPoints.length - 1 ? 1.6 : 1.1}
                    />
                  ))
                : null}
            </Svg>

            {/* Pulsing Radar Halos on the Latest Live Points */}
            {showTemp && lastTempPt ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.pointHalo,
                  {
                    backgroundColor: "#ef4444",
                    left: lastTempPt.x - 6,
                    top: lastTempPt.y - 6,
                    transform: [{ scale: pulseScale }],
                    opacity: pulseOpacity,
                  },
                ]}
              />
            ) : null}

            {showVib && lastVibPt ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.pointHalo,
                  {
                    backgroundColor: "#2563eb",
                    left: lastVibPt.x - 6,
                    top: lastVibPt.y - 6,
                    transform: [{ scale: pulseScale }],
                    opacity: pulseOpacity,
                  },
                ]}
              />
            ) : null}
          </Animated.View>
        </View>

        {/* Right Y-Axis (Vibration) */}
        <View style={styles.yAxisRight}>
          {yTicks.map((ratio) => (
            <Text key={`v-${ratio}`} style={[styles.axisText, { color: "#2563eb" }]}>
              {(VIB_MIN + (VIB_MAX - VIB_MIN) * ratio).toFixed(1)}g
            </Text>
          ))}
        </View>
      </View>

      {/* X-Axis Time Labels */}
      {xLabels.length > 0 ? (
        <View style={styles.xAxisRow}>
          {xLabels.map((lbl, idx) => (
            <Text key={`${lbl}-${idx}`} style={styles.xAxisText}>
              {lbl}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: 10 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  titleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  titleTextWrap: { flex: 1, minWidth: 0 },
  liveDotWrap: {
    width: 12,
    height: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  livePing: {
    position: "absolute",
    width: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: "#10b981",
  },
  liveDotCore: {
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: "#10b981",
  },
  title: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  subtitle: { fontSize: 11, color: "#64748b", marginTop: 1 },

  segment: {
    flexDirection: "row",
    backgroundColor: "#f1f5f9",
    borderRadius: 9,
    padding: 2,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  segBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7 },
  segActive: { backgroundColor: "#ffffff" },
  segText: { fontSize: 11, color: "#64748b", fontWeight: "600" },
  segTextActive: { color: "#0f172a", fontWeight: "700" },

  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    paddingVertical: 2,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendSwatch: { width: 11, height: 11, borderRadius: 3, borderWidth: 2 },
  swatchTemp: { borderColor: "#ef4444", backgroundColor: "rgba(239, 68, 68, 0.16)" },
  swatchVib: { borderColor: "#2563eb", backgroundColor: "rgba(37, 99, 235, 0.16)" },
  legendLabel: { fontSize: 11.5, color: "#475569", fontWeight: "600" },
  legendValue: { fontSize: 12, fontWeight: "800" },

  chartFrame: {
    flexDirection: "row",
    alignItems: "stretch",
    height: PLOT_HEIGHT,
  },
  yAxisLeft: {
    width: 30,
    justifyContent: "space-between",
    alignItems: "flex-end",
    paddingRight: 5,
    paddingTop: PAD_TOP - 5,
    paddingBottom: PAD_BOTTOM - 5,
  },
  yAxisRight: {
    width: 32,
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingLeft: 5,
    paddingTop: PAD_TOP - 5,
    paddingBottom: PAD_BOTTOM - 5,
  },
  axisText: { fontSize: 10, fontWeight: "600" },
  plotViewport: {
    flex: 1,
    height: PLOT_HEIGHT,
    overflow: "hidden",
    backgroundColor: "#fafcff",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#eef2f6",
  },
  animatedPlot: {
    width: "100%",
    height: PLOT_HEIGHT,
  },
  pointHalo: {
    position: "absolute",
    width: 12,
    height: 12,
    borderRadius: 999,
  },
  xAxisRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 32,
    marginTop: -4,
  },
  xAxisText: { fontSize: 10, color: "#64748b", fontWeight: "500" },
});
