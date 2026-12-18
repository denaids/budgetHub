import type { SyncStats } from "@budget-hub/shared";
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from "@expo-google-fonts/inter";
import Constants, { ExecutionEnvironment } from "expo-constants";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TurboModuleRegistry,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { BrandLogo } from "./src/components/BrandLogo";
import { FeatureIcon, type FeatureIconName } from "./src/components/FeatureIcon";
import { getDatabase, getSyncMeta } from "./src/db/database";
import { getSyncStats, runFullSync } from "./src/db/syncService";
import { translations } from "./src/i18n/translations";
import { BestPracticeScreen } from "./src/screens/BestPracticeScreen";
import { MonitoringScreen } from "./src/screens/MonitoringScreen";
import { PlanningScreen } from "./src/screens/PlanningScreen";
import { RealisasiScreen } from "./src/screens/RealisasiScreen";
import { RevisionScreen } from "./src/screens/RevisionScreen";
import { colors } from "./src/theme/colors";
import { typography } from "./src/theme/typography";

SplashScreen.preventAutoHideAsync().catch(() => {});

function hideNativeBootSplash() {
  if (
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
    Constants.appOwnership === "expo" ||
    !TurboModuleRegistry.get("RNBootSplash")
  ) {
    return;
  }
  try {
    const BootSplash = require("react-native-bootsplash");
    if (BootSplash && typeof BootSplash.hide === "function") {
      BootSplash.hide({ fade: true }).catch(() => {});
    }
  } catch {
    // Ignore bila native module tidak terdaftar
  }
}

type TabKey = "monitoring" | "realisasi" | "perencanaan" | "revisi" | "panduan";

const TABS: { key: TabKey; label: string; icon: FeatureIconName }[] = [
  { key: "monitoring", label: "Monitoring", icon: "dashboard" },
  { key: "realisasi", label: "Realisasi", icon: "expense" },
  { key: "perencanaan", label: "Rencana", icon: "calendar" },
  { key: "revisi", label: "Revisi S2", icon: "budget" },
  { key: "panduan", label: "Panduan", icon: "family" },
];

export default function App() {
  const [fontsLoaded] = useFonts({
    "Inter-Regular": Inter_400Regular,
    "Inter-Medium": Inter_500Medium,
    "Inter-SemiBold": Inter_600SemiBold,
    "Inter-Bold": Inter_700Bold,
  });

  const [activeTab, setActiveTab] = useState<TabKey>("monitoring");
  const [dbReady, setDbReady] = useState(false);
  const [locked, setLocked] = useState(false);
  const [savedPin, setSavedPin] = useState<string | null>(null);
  const [pinAttempt, setPinAttempt] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncStats, setSyncStats] = useState<SyncStats>({
    pending_count: 0,
    failed_count: 0,
    conflict_count: 0,
    last_synced_at: null,
    overall_status: "SYNCED",
  });

  const refreshSyncStats = useCallback(async () => {
    const stats = await getSyncStats();
    setSyncStats(stats);
  }, []);

  useEffect(() => {
    (async () => {
      await getDatabase();
      const pin = await getSyncMeta("app_pin");
      if (pin) {
        setSavedPin(pin);
        setLocked(true);
      }
      setDbReady(true);
      await refreshSyncStats();
    })();
  }, [refreshSyncStats]);

  useEffect(() => {
    if (dbReady && fontsLoaded) {
      SplashScreen.hideAsync().catch(() => {});
      hideNativeBootSplash();
    }
  }, [dbReady, fontsLoaded]);

  const handleUnlock = () => {
    if (pinAttempt.trim() === savedPin) {
      setLocked(false);
      setPinAttempt("");
      setPinError(null);
    } else {
      setPinError("PIN salah. Coba lagi.");
    }
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setSyncMessage(null);
    try {
      const result = await runFullSync();
      setSyncStats(result.stats);
      setRefreshTrigger((n) => n + 1);
      setSyncMessage(
        `Sinkron selesai (${result.pushed} terkirim, ${result.transactionsPulled} transaksi & ${result.categoriesPulled} kategori diperbarui).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Server tidak terjangkau (mode offline)";
      setSyncMessage(`Mode offline: ${msg}`);
      await refreshSyncStats();
    } finally {
      setSyncing(false);
    }
  };

  const syncBadgeColor =
    syncStats.overall_status === "ERROR"
      ? colors.danger
      : syncStats.overall_status === "PENDING"
        ? colors.accent
        : colors.success;

  const syncBadgeText =
    syncStats.overall_status === "ERROR"
      ? `${syncStats.failed_count + syncStats.conflict_count} gagal sinkron`
      : syncStats.overall_status === "PENDING"
        ? `${syncStats.pending_count} menunggu sinkron`
        : "Local Tersinkron";

  if (locked) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.lockContainer}>
          <StatusBar style="dark" />
          <View style={styles.lockCard}>
            <View style={styles.lockLogoWrap}>
              <BrandLogo />
            </View>
            <View style={styles.lockTitleRow}>
              <FeatureIcon name="security" size={18} color={colors.primary} />
              <Text style={styles.lockSub}>Masukkan PIN untuk membuka aplikasi</Text>
            </View>
            <TextInput
              style={styles.lockInput}
              keyboardType="numeric"
              secureTextEntry
              maxLength={6}
              value={pinAttempt}
              onChangeText={setPinAttempt}
              placeholder="••••"
              placeholderTextColor={colors.muted}
            />
            {pinError && <Text style={styles.lockError}>{pinError}</Text>}
            <TouchableOpacity style={styles.lockBtn} onPress={handleUnlock}>
              <Text style={styles.lockBtnText}>Buka Kunci</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.container}>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <View style={styles.brandCol}>
            <BrandLogo />
            <Text style={styles.subtitle}>{translations.id.tagline}</Text>
          </View>
          <TouchableOpacity
            style={[styles.syncButton, syncing && styles.syncButtonDisabled]}
            onPress={handleSync}
            disabled={syncing || !dbReady}
          >
            {syncing ? (
              <ActivityIndicator size="small" color={colors.white} />
            ) : (
              <View style={styles.syncBtnInner}>
                <FeatureIcon name="sync" size={14} color={colors.white} />
                <Text style={styles.syncButtonText}>Sinkronkan</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.syncStatusRow}>
          <View style={[styles.syncDot, { backgroundColor: syncBadgeColor }]} />
          <Text style={styles.syncStatusText}>
            {dbReady ? syncBadgeText : "Menyiapkan penyimpanan local..."}
          </Text>
          {syncStats.last_synced_at && (
            <Text style={styles.syncTimestamp}>
              • Terakhir: {new Date(syncStats.last_synced_at).toLocaleTimeString("id-ID")}
            </Text>
          )}
        </View>
        {syncMessage && <Text style={styles.syncFeedback}>{syncMessage}</Text>}
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {activeTab === "monitoring" && dbReady && (
          <MonitoringScreen refreshTrigger={refreshTrigger} />
        )}

        {activeTab === "realisasi" && dbReady && (
          <RealisasiScreen
            refreshTrigger={refreshTrigger}
            onDataChanged={() => {
              refreshSyncStats();
              setRefreshTrigger((n) => n + 1);
            }}
          />
        )}

        {activeTab === "perencanaan" && dbReady && (
          <PlanningScreen
            refreshTrigger={refreshTrigger}
            onDataChanged={() => {
              refreshSyncStats();
              setRefreshTrigger((n) => n + 1);
            }}
          />
        )}

        {activeTab === "revisi" && dbReady && (
          <RevisionScreen
            refreshTrigger={refreshTrigger}
            onDataChanged={() => {
              refreshSyncStats();
              setRefreshTrigger((n) => n + 1);
            }}
          />
        )}

        {activeTab === "panduan" && <BestPracticeScreen />}
      </ScrollView>

      <View style={styles.tabBar}>
        {TABS.map((tab) => {
          const isActive = tab.key === activeTab;
          const iconColor = isActive ? colors.primary : colors.muted;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tabItem, isActive && styles.tabItemActive]}
              onPress={() => setActiveTab(tab.key)}
            >
              <FeatureIcon name={tab.icon} size={18} color={iconColor} />
              <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  brandCol: { flex: 1 },
  subtitle: {
    fontSize: 11,
    fontFamily: typography.family.regular,
    color: colors.muted,
    marginTop: 2,
  },
  syncButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    minWidth: 104,
    alignItems: "center",
  },
  syncBtnInner: { flexDirection: "row", alignItems: "center", gap: 6 },
  syncButtonDisabled: { opacity: 0.6 },
  syncButtonText: {
    color: colors.white,
    fontSize: typography.size.xs,
    fontFamily: typography.family.semibold,
  },
  syncStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
  },
  syncDot: { width: 8, height: 8, borderRadius: 4 },
  syncStatusText: {
    fontSize: typography.size.xs,
    fontFamily: typography.family.semibold,
    color: colors.text,
  },
  syncTimestamp: {
    fontSize: 11,
    fontFamily: typography.family.regular,
    color: colors.muted,
  },
  syncFeedback: {
    fontSize: 11,
    fontFamily: typography.family.regular,
    color: colors.secondary,
    marginTop: 4,
  },
  content: { padding: 16, gap: 12 },
  tabBar: {
    flexDirection: "row",
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 10,
    gap: 3,
  },
  tabItemActive: { backgroundColor: colors.surface },
  tabLabel: {
    fontSize: 11,
    fontFamily: typography.family.medium,
    color: colors.muted,
  },
  tabLabelActive: {
    color: colors.primary,
    fontFamily: typography.family.bold,
  },
  lockContainer: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: "center",
    padding: 24,
  },
  lockCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  lockLogoWrap: { alignItems: "center", marginBottom: 4 },
  lockTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  lockSub: {
    fontSize: 13,
    fontFamily: typography.family.medium,
    color: colors.muted,
  },
  lockInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    fontSize: 20,
    fontFamily: typography.family.bold,
    textAlign: "center",
    letterSpacing: 8,
    color: colors.text,
    backgroundColor: colors.background,
  },
  lockError: {
    fontSize: 12,
    fontFamily: typography.family.medium,
    color: colors.danger,
    textAlign: "center",
  },
  lockBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  lockBtnText: {
    color: colors.white,
    fontSize: 14,
    fontFamily: typography.family.bold,
  },
});
