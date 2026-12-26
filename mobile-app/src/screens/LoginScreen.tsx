import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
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
import { login, registerAccount } from "../services/api";
import { AuthUser } from "../types/telemetry";

type AuthMode = "login" | "register";

interface LoginScreenProps {
  onLoginSuccess: (user: AuthUser) => void;
  initialMessage?: string | null;
}

const USERNAME_REGEX = /^[a-z0-9_.-]{3,30}$/;

function AIoTGuardLogoHero() {
  return (
    <Svg width={64} height={64} viewBox="0 0 44 44">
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
  const [mode, setMode] = useState<AuthMode>("login");
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [passwordSelection, setPasswordSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  const [confirmSelection, setConfirmSelection] = useState<
    { start: number; end: number } | undefined
  >(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialMessage);

  useEffect(() => {
    if (initialMessage) {
      setError(initialMessage);
    }
  }, [initialMessage]);
  const [heroSize, setHeroSize] = useState(() => ({
    width: Math.ceil(Dimensions.get("window").width),
    height: 280,
  }));

  const handleHeroLayout = (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    const h = Math.ceil(e.nativeEvent.layout.height);
    if (w > 0 && h > 0 && (w !== heroSize.width || h !== heroSize.height)) {
      setHeroSize({ width: w, height: h });
    }
  };

  const usernameInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const confirmInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    if (passwordSelection === undefined) return;
    const frame = requestAnimationFrame(() => {
      setPasswordSelection(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [passwordSelection]);

  useEffect(() => {
    if (confirmSelection === undefined) return;
    const frame = requestAnimationFrame(() => {
      setConfirmSelection(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [confirmSelection]);

  const handleTogglePassword = () => {
    const pwdEnd = password.length;
    const confirmEnd = confirmPassword.length;
    setShowPassword((prev) => !prev);
    setPasswordSelection({ start: pwdEnd, end: pwdEnd });
    if (mode === "register") {
      setConfirmSelection({ start: confirmEnd, end: confirmEnd });
    }
  };

  const handleModeSwitch = (nextMode: AuthMode) => {
    if (nextMode === mode || submitting) return;
    setMode(nextMode);
    setError(null);
  };

  const handleSubmit = async () => {
    const trimmedUser = username.trim();

    if (mode === "login") {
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
      return;
    }

    const trimmedName = fullName.trim();
    const normalizedUser = trimmedUser.toLowerCase();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setError("Họ và tên phải có từ 2 đến 80 ký tự.");
      return;
    }
    if (!USERNAME_REGEX.test(normalizedUser)) {
      setError(
        "Tên đăng nhập gồm 3–30 ký tự (chữ thường, số, _, ., -)."
      );
      return;
    }
    if (password.length < 6) {
      setError("Mật khẩu phải có tối thiểu 6 ký tự.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await registerAccount(normalizedUser, password, trimmedName);
      onLoginSuccess(response.user);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Không thể tạo tài khoản lúc này. Vui lòng thử lại.";
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const isRegister = mode === "register";

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          {/* SEAMLESS CURVED NAVY TOP HERO */}
          <View style={styles.heroWrap} onLayout={handleHeroLayout}>
            <Svg
              width={heroSize.width}
              height={heroSize.height}
              viewBox={`0 0 ${heroSize.width} ${heroSize.height}`}
              preserveAspectRatio="none"
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            >
              <Defs>
                <SvgLinearGradient id="loginHeroGrad" x1="0" y1="0" x2="0.35" y2="1">
                  <Stop offset="0%" stopColor="#0B1630" />
                  <Stop offset="55%" stopColor="#132859" />
                  <Stop offset="100%" stopColor="#1D4ED8" />
                </SvgLinearGradient>
              </Defs>
              <Rect
                x={0}
                y={0}
                width={heroSize.width}
                height={heroSize.height}
                fill="url(#loginHeroGrad)"
              />
            </Svg>

            <SafeAreaView>
              <View style={styles.heroContent}>
                <View style={styles.logoFrame}>
                  <AIoTGuardLogoHero />
                </View>
                <Text style={styles.brandTitle}>AIoT Guard</Text>
                <Text style={styles.brandSubtitle}>
                  Bảo trì dự đoán thiết bị công nghiệp
                </Text>
              </View>
            </SafeAreaView>
          </View>

          {/* FLOATING BORDERLESS BENTO CARD */}
          <View style={styles.cardWrap}>
            <View style={styles.card}>
              {/* SEGMENTED TOGGLE: ĐĂNG NHẬP | ĐĂNG KÝ */}
              <View style={styles.segmentWrap}>
                <TouchableOpacity
                  style={[styles.segBtn, !isRegister && styles.segBtnActive]}
                  onPress={() => handleModeSwitch("login")}
                  disabled={submitting}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.segText, !isRegister && styles.segTextActive]}>
                    Đăng nhập
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segBtn, isRegister && styles.segBtnActive]}
                  onPress={() => handleModeSwitch("register")}
                  disabled={submitting}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.segText, isRegister && styles.segTextActive]}>
                    Đăng ký
                  </Text>
                </TouchableOpacity>
              </View>

              {error ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              {isRegister ? (
                <View style={styles.fieldGroup}>
                  <Text style={styles.inputLabel}>Họ và tên</Text>
                  <TextInput
                    style={styles.input}
                    value={fullName}
                    onChangeText={(text) => {
                      setFullName(text);
                      if (error) setError(null);
                    }}
                    placeholder="Nguyễn Văn A"
                    placeholderTextColor="#94a3b8"
                    autoCapitalize="words"
                    autoCorrect={false}
                    returnKeyType="next"
                    editable={!submitting}
                    onSubmitEditing={() => usernameInputRef.current?.focus()}
                  />
                </View>
              ) : null}

              <View style={styles.fieldGroup}>
                <Text style={styles.inputLabel}>Tên đăng nhập</Text>
                <TextInput
                  ref={usernameInputRef}
                  style={styles.input}
                  value={username}
                  onChangeText={(text) => {
                    setUsername(text);
                    if (error) setError(null);
                  }}
                  placeholder={isRegister ? "3–30 ký tự (vd: ky_su_01)" : "Nhập tên đăng nhập"}
                  placeholderTextColor="#94a3b8"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  textContentType="none"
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
                      if (passwordSelection !== undefined) {
                        setPasswordSelection(undefined);
                      }
                      if (error) setError(null);
                    }}
                    onSelectionChange={() => {
                      if (passwordSelection !== undefined) {
                        setPasswordSelection(undefined);
                      }
                    }}
                    selection={passwordSelection}
                    placeholder={isRegister ? "Tối thiểu 6 ký tự" : "Nhập mật khẩu"}
                    placeholderTextColor="#94a3b8"
                    secureTextEntry={!showPassword}
                    textContentType="none"
                    autoComplete="off"
                    importantForAutofill="no"
                    spellCheck={false}
                    clearTextOnFocus={false}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType={isRegister ? "next" : "done"}
                    editable={!submitting}
                    onSubmitEditing={() => {
                      if (isRegister) {
                        confirmInputRef.current?.focus();
                      } else {
                        handleSubmit();
                      }
                    }}
                  />
                  <TouchableOpacity
                    style={styles.toggleBtn}
                    onPress={handleTogglePassword}
                    disabled={submitting}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  >
                    <Text style={styles.toggleBtnText}>
                      {showPassword ? "Ẩn" : "Hiện"}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {isRegister ? (
                <>
                  <View style={styles.fieldGroup}>
                    <Text style={styles.inputLabel}>Xác nhận mật khẩu</Text>
                    <View style={styles.passwordWrap}>
                      <TextInput
                        ref={confirmInputRef}
                        style={styles.passwordInput}
                        value={confirmPassword}
                        onChangeText={(text) => {
                          setConfirmPassword(text);
                          if (confirmSelection !== undefined) {
                            setConfirmSelection(undefined);
                          }
                          if (error) setError(null);
                        }}
                        onSelectionChange={() => {
                          if (confirmSelection !== undefined) {
                            setConfirmSelection(undefined);
                          }
                        }}
                        selection={confirmSelection}
                        placeholder="Nhập lại mật khẩu"
                        placeholderTextColor="#94a3b8"
                        secureTextEntry={!showPassword}
                        textContentType="none"
                        autoComplete="off"
                        importantForAutofill="no"
                        spellCheck={false}
                        clearTextOnFocus={false}
                        autoCapitalize="none"
                        autoCorrect={false}
                        returnKeyType="done"
                        editable={!submitting}
                        onSubmitEditing={handleSubmit}
                      />
                    </View>
                  </View>

                  <View style={styles.roleInfoBox}>
                    <Text style={styles.roleInfoText}>
                      Tài khoản mới mặc định có quyền Nhân viên (giám sát)
                    </Text>
                  </View>
                </>
              ) : null}

              <TouchableOpacity
                style={[styles.btnSubmit, submitting && styles.disabled]}
                onPress={handleSubmit}
                disabled={submitting}
                activeOpacity={0.85}
              >
                {submitting ? (
                  <View style={styles.btnLoadingRow}>
                    <ActivityIndicator size="small" color="#ffffff" />
                    <Text style={styles.btnText}>
                      {isRegister ? "Đang đăng ký..." : "Đang đăng nhập..."}
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.btnText}>
                    {isRegister ? "Tạo tài khoản" : "Đăng nhập"}
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            <Text style={styles.footerText}>
              AIoT Predictive Maintenance · JWT
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const softShadow = Platform.select({
  ios: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
  },
  android: {
    elevation: 6,
  },
});

const chipShadow = Platform.select({
  ios: {
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
  },
  android: {
    elevation: 1,
  },
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#F3F5F9",
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 44,
  },

  heroWrap: {
    overflow: "hidden",
    borderBottomLeftRadius: 34,
    borderBottomRightRadius: 34,
    paddingTop:
      Platform.OS === "android"
        ? (StatusBar.currentHeight ?? 24) + 10
        : 14,
    paddingBottom: 56,
    paddingHorizontal: 24,
    backgroundColor: "#0B1630",
    elevation: 0,
    zIndex: 1,
  },
  heroContent: {
    alignItems: "center",
    paddingTop: Platform.OS === "android" ? 14 : 12,
    gap: 8,
  },
  logoFrame: {
    borderRadius: 18,
    padding: 4,
    backgroundColor: "rgba(255,255,255,0.10)",
    marginBottom: 4,
  },
  brandTitle: {
    fontSize: 25,
    fontWeight: "800",
    color: "#ffffff",
    letterSpacing: -0.4,
  },
  brandSubtitle: {
    fontSize: 13,
    fontWeight: "500",
    color: "rgba(226, 232, 240, 0.85)",
    textAlign: "center",
  },

  cardWrap: {
    marginTop: -28,
    paddingHorizontal: 18,
    gap: 18,
    zIndex: 10,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 24,
    padding: 20,
    gap: 14,
    zIndex: 10,
    ...softShadow,
  },

  segmentWrap: {
    flexDirection: "row",
    backgroundColor: "#F3F5F9",
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  segBtnActive: {
    backgroundColor: "#ffffff",
    ...chipShadow,
  },
  segText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: "#64748b",
  },
  segTextActive: {
    color: "#0F172A",
    fontWeight: "800",
  },

  errorBox: {
    backgroundColor: "#FEF2F2",
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#DC2626",
    lineHeight: 18,
  },

  fieldGroup: {
    gap: 6,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#475569",
    paddingLeft: 2,
  },
  input: {
    borderRadius: 13,
    paddingHorizontal: 14,
    paddingVertical: 12.5,
    fontSize: 14,
    color: "#0F172A",
    backgroundColor: "#F4F6FA",
  },
  passwordWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 13,
    backgroundColor: "#F4F6FA",
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12.5,
    fontSize: 14,
    color: "#0F172A",
  },
  toggleBtn: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    justifyContent: "center",
    alignItems: "center",
  },
  toggleBtnText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: "#1D4ED8",
  },

  roleInfoBox: {
    backgroundColor: "#F4F6FA",
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  roleInfoText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#475569",
    textAlign: "center",
    lineHeight: 17,
  },

  btnSubmit: {
    backgroundColor: "#0F172A",
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  disabled: {
    opacity: 0.6,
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

  footerText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: "#94a3b8",
    textAlign: "center",
    letterSpacing: 0.2,
  },
});
