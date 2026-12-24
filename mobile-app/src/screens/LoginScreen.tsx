import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, {
  Defs,
  LinearGradient as SvgLinearGradient,
  Path,
  Polygon,
  Rect,
  Stop,
} from "react-native-svg";
import { login } from "../services/api";
import { AuthUser } from "../types/telemetry";

interface LoginScreenProps {
  onLoginSuccess: (user: AuthUser) => void;
  initialMessage?: string | null;
}

function AIoTGuardLogoLarge() {
  return (
    <Svg width={68} height={68} viewBox="0 0 44 44">
      <Defs>
        <SvgLinearGradient id="loginLogoGrad8" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0%" stopColor="#1d4ed8" />
          <Stop offset="100%" stopColor="#0ea5e9" />
        </SvgLinearGradient>
      </Defs>
      <Rect width="44" height="44" rx="12" fill="url(#loginLogoGrad8)" />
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

export default function LoginScreen({
  onLoginSuccess,
  initialMessage = null,
}: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialMessage);

  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const handleLogin = async () => {
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError("Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await login(trimmedUser, password);
      onLoginSuccess(response.user);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Không thể đăng nhập lúc này. Vui lòng thử lại.";
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickFill = (demoUser: string, demoPass: string) => {
    setUsername(demoUser);
    setPassword(demoPass);
    setError(null);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* BRAND HEADER */}
          <View style={styles.brandBlock}>
            <View style={styles.logoWrap}>
              <AIoTGuardLogoLarge />
            </View>
            <Text style={styles.brandTitle}>AIoT Guard</Text>
            <Text style={styles.brandSubtitle}>
              Hệ thống giám sát &amp; bảo trì dự đoán
            </Text>
          </View>

          {/* LOGIN FORM CARD */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Đăng nhập hệ thống</Text>
              <Text style={styles.cardCaption}>
                Xác thực quyền vận hành thiết bị công nghiệp
              </Text>
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <View style={styles.fieldGroup}>
              <Text style={styles.inputLabel}>Tên đăng nhập</Text>
              <TextInput
                style={styles.input}
                value={username}
                onChangeText={(text) => {
                  setUsername(text);
                  if (error) setError(null);
                }}
                placeholder="Nhập tên đăng nhập"
                placeholderTextColor="#94a3b8"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
                editable={!submitting}
                onSubmitEditing={() => passwordInputRef.current?.focus()}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.inputLabel}>Mật khẩu</Text>
              <View style={styles.passwordWrap}>
                <TextInput
                  ref={passwordInputRef}
                  style={styles.passwordInput}
                  value={password}
                  onChangeText={(text) => {
                    setPassword(text);
                    if (error) setError(null);
                  }}
                  placeholder="Nhập mật khẩu"
                  placeholderTextColor="#94a3b8"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  editable={!submitting}
                  onSubmitEditing={handleLogin}
                />
                <TouchableOpacity
                  style={styles.toggleBtn}
                  onPress={() => setShowPassword((prev) => !prev)}
                  disabled={submitting}
                  activeOpacity={0.7}
                >
                  <Text style={styles.toggleBtnText}>
                    {showPassword ? "Ẩn" : "Hiện"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.btnPrimary, submitting && styles.disabled]}
              onPress={handleLogin}
              disabled={submitting}
              activeOpacity={0.85}
            >
              {submitting ? (
                <View style={styles.btnLoadingRow}>
                  <ActivityIndicator size="small" color="#ffffff" />
                  <Text style={styles.btnText}>Đang đăng nhập...</Text>
                </View>
              ) : (
                <Text style={styles.btnText}>Đăng nhập</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* QUICK DEMO ACCOUNTS */}
          <View style={styles.demoSection}>
            <View style={styles.demoHeaderRow}>
              <Text style={styles.demoTitle}>Tài khoản demo nhanh</Text>
              <Text style={styles.demoHint}>Chạm để tự động điền</Text>
            </View>

            <TouchableOpacity
              style={[styles.demoCard, styles.demoCardAdmin]}
              onPress={() => handleQuickFill("admin", "Admin@123")}
              disabled={submitting}
              activeOpacity={0.75}
            >
              <View style={styles.demoCardTop}>
                <Text style={styles.demoRoleTitle}>Quản trị viên (Admin)</Text>
                <View style={styles.badgeAdmin}>
                  <Text style={styles.badgeAdminText}>ADMIN</Text>
                </View>
              </View>
              <Text style={styles.demoCredText}>admin / Admin@123</Text>
              <Text style={styles.demoDesc}>
                Toàn quyền giám sát &amp; đóng/ngắt Relay
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.demoCard, styles.demoCardStaff]}
              onPress={() => handleQuickFill("nhanvien", "Staff@123")}
              disabled={submitting}
              activeOpacity={0.75}
            >
              <View style={styles.demoCardTop}>
                <Text style={styles.demoRoleTitle}>Nhân viên vận hành</Text>
                <View style={styles.badgeStaff}>
                  <Text style={styles.badgeStaffText}>STAFF</Text>
                </View>
              </View>
              <Text style={styles.demoCredText}>nhanvien / Staff@123</Text>
              <Text style={styles.demoDesc}>
                Chỉ xem giám sát, AI &amp; xuất báo cáo
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const cardShadow = Platform.select({
  ios: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
  },
  android: {
    elevation: 2,
  },
});

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingVertical: 24,
    gap: 18,
  },

  brandBlock: {
    alignItems: "center",
    gap: 6,
  },
  logoWrap: {
    marginBottom: 4,
    borderRadius: 18,
    ...cardShadow,
  },
  brandTitle: {
    fontSize: 24,
    fontWeight: "800",
    color: "#0f172a",
    letterSpacing: -0.3,
  },
  brandSubtitle: {
    fontSize: 13,
    fontWeight: "600",
    color: "#64748b",
    textAlign: "center",
  },

  card: {
    backgroundColor: "#ffffff",
    borderRadius: 18,
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    ...cardShadow,
  },
  cardHeader: {
    gap: 3,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0f172a",
  },
  cardCaption: {
    fontSize: 12,
    color: "#64748b",
  },

  errorBox: {
    backgroundColor: "#fef2f2",
    borderWidth: 1,
    borderColor: "#fca5a5",
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#dc2626",
    lineHeight: 18,
  },

  fieldGroup: {
    gap: 5,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#334155",
  },
  input: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    color: "#0f172a",
    backgroundColor: "#f8fafc",
  },
  passwordWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 11,
    backgroundColor: "#f8fafc",
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    color: "#0f172a",
  },
  toggleBtn: {
    paddingHorizontal: 13,
    paddingVertical: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  toggleBtnText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#1d4ed8",
  },

  btnPrimary: {
    backgroundColor: "#1d4ed8",
    paddingVertical: 13,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  disabled: {
    opacity: 0.65,
  },
  btnLoadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  btnText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 14.5,
  },

  demoSection: {
    gap: 9,
  },
  demoHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 2,
  },
  demoTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: "#334155",
  },
  demoHint: {
    fontSize: 11.5,
    color: "#64748b",
    fontWeight: "500",
  },
  demoCard: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    gap: 4,
    ...cardShadow,
  },
  demoCardAdmin: {
    borderColor: "#bfdbfe",
  },
  demoCardStaff: {
    borderColor: "#fde68a",
  },
  demoCardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  demoRoleTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: "#0f172a",
  },
  badgeAdmin: {
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#bfdbfe",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeAdminText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#1d4ed8",
    letterSpacing: 0.4,
  },
  badgeStaff: {
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fcd34d",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeStaffText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#b45309",
    letterSpacing: 0.4,
  },
  demoCredText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1d4ed8",
  },
  demoDesc: {
    fontSize: 11.5,
    color: "#64748b",
    lineHeight: 16,
  },
});
