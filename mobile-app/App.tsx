import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import DashboardScreen from "./src/screens/DashboardScreen";
import LoginScreen from "./src/screens/LoginScreen";
import {
  clearStoredSession,
  fetchCurrentUser,
  isAuthExpiredError,
  loadStoredSession,
} from "./src/services/api";
import { AuthUser } from "./src/types/telemetry";

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [needsUserSync, setNeedsUserSync] = useState(false);

  const transitionOpacity = useRef(new Animated.Value(0)).current;
  const transitionY = useRef(new Animated.Value(16)).current;

  useEffect(() => {
    let mounted = true;

    async function restoreSession() {
      try {
        const stored = await loadStoredSession();
        if (!stored) {
          if (mounted) {
            setUser(null);
            setBootstrapping(false);
          }
          return;
        }

        try {
          const verifiedUser = await fetchCurrentUser(stored.token);
          if (mounted) {
            setUser(verifiedUser);
            setNeedsUserSync(false);
            setLoginNotice(null);
          }
        } catch (err) {
          if (isAuthExpiredError(err)) {
            await clearStoredSession();
            if (mounted) {
              setUser(null);
              setNeedsUserSync(false);
              setLoginNotice("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
            }
          } else if (stored.user) {
            if (mounted) {
              setUser(stored.user);
              setNeedsUserSync(true);
              setLoginNotice(null);
            }
          } else {
            if (mounted) {
              setUser(null);
              setNeedsUserSync(false);
              setLoginNotice(
                "Máy chủ đang khởi động lại hoặc mất kết nối. Vui lòng đăng nhập lại."
              );
            }
          }
        }
      } finally {
        if (mounted) {
          setBootstrapping(false);
        }
      }
    }

    restoreSession();
    return () => {
      mounted = false;
    };
  }, []);

  const authViewKey = bootstrapping ? "boot" : user ? `dash-${user.id}` : "login";

  useEffect(() => {
    if (bootstrapping) return;
    transitionOpacity.setValue(0);
    transitionY.setValue(16);
    Animated.parallel([
      Animated.timing(transitionOpacity, {
        toValue: 1,
        duration: 300,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(transitionY, {
        toValue: 0,
        duration: 300,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [authViewKey, bootstrapping, transitionOpacity, transitionY]);

  const handleLoginSuccess = useCallback((loggedInUser: AuthUser) => {
    setLoginNotice(null);
    setNeedsUserSync(false);
    setUser(loggedInUser);
  }, []);

  const handleSyncUser = useCallback((freshUser: AuthUser) => {
    setUser(freshUser);
    setNeedsUserSync(false);
  }, []);

  const handleLogout = useCallback((reason?: string) => {
    clearStoredSession().finally(() => {
      setLoginNotice(reason ?? null);
      setNeedsUserSync(false);
      setUser(null);
    });
  }, []);

  return (
    <View style={styles.root}>
      {bootstrapping ? (
        <SafeAreaView style={styles.bootContainer}>
          <View style={styles.bootInner}>
            <ActivityIndicator size="large" color="#38bdf8" />
            <Text style={styles.bootTitle}>AIoT Guard</Text>
            <Text style={styles.bootText}>Đang kiểm tra phiên đăng nhập...</Text>
          </View>
        </SafeAreaView>
      ) : (
        <Animated.View
          style={[
            styles.screenWrap,
            {
              opacity: transitionOpacity,
              transform: [{ translateY: transitionY }],
            },
          ]}
        >
          {user ? (
            <DashboardScreen
              user={user}
              onLogout={handleLogout}
              needsUserSync={needsUserSync}
              onSyncUser={handleSyncUser}
            />
          ) : (
            <LoginScreen
              onLoginSuccess={handleLoginSuccess}
              initialMessage={loginNotice}
            />
          )}
        </Animated.View>
      )}
      <StatusBar style="light" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#0B1630",
  },
  screenWrap: {
    flex: 1,
    backgroundColor: "#F3F5F9",
  },
  bootContainer: {
    flex: 1,
    backgroundColor: "#0B1630",
    alignItems: "center",
    justifyContent: "center",
  },
  bootInner: {
    alignItems: "center",
    gap: 10,
  },
  bootTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#ffffff",
    marginTop: 4,
  },
  bootText: {
    fontSize: 13,
    color: "#94a3b8",
    fontWeight: "500",
  },
});
