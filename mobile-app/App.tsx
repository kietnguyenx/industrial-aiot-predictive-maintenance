import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, SafeAreaView, StyleSheet, Text, View } from "react-native";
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
            setLoginNotice(null);
          }
        } catch (err) {
          if (isAuthExpiredError(err)) {
            await clearStoredSession();
            if (mounted) {
              setUser(null);
              setLoginNotice("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
            }
          } else if (stored.user) {
            // Backend may be cold-starting on Render or temporarily offline;
            // allow cached session into Dashboard where polling handles reconnect/401.
            if (mounted) {
              setUser(stored.user);
              setLoginNotice(null);
            }
          } else {
            if (mounted) {
              setUser(null);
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

  const handleLoginSuccess = useCallback((loggedInUser: AuthUser) => {
    setLoginNotice(null);
    setUser(loggedInUser);
  }, []);

  const handleLogout = useCallback(() => {
    clearStoredSession().finally(() => {
      setUser(null);
    });
  }, []);

  return (
    <>
      {bootstrapping ? (
        <SafeAreaView style={styles.bootContainer}>
          <View style={styles.bootInner}>
            <ActivityIndicator size="large" color="#1d4ed8" />
            <Text style={styles.bootTitle}>AIoT Guard</Text>
            <Text style={styles.bootText}>Đang kiểm tra phiên đăng nhập...</Text>
          </View>
        </SafeAreaView>
      ) : user ? (
        <DashboardScreen user={user} onLogout={handleLogout} />
      ) : (
        <LoginScreen
          onLoginSuccess={handleLoginSuccess}
          initialMessage={loginNotice}
        />
      )}
      <StatusBar style="dark" />
    </>
  );
}

const styles = StyleSheet.create({
  bootContainer: {
    flex: 1,
    backgroundColor: "#f8fafc",
    alignItems: "center",
    justifyContent: "center",
  },
  bootInner: {
    alignItems: "center",
    gap: 10,
  },
  bootTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#0f172a",
    marginTop: 4,
  },
  bootText: {
    fontSize: 13,
    color: "#64748b",
    fontWeight: "500",
  },
});
