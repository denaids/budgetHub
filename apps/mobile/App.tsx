import type { V2TransactionType, Workspace } from "@budget-hub/shared";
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
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  type AppStateStatus,
  Modal,
  Linking,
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
import { BusinessReceiptModal } from "./src/components/BusinessReceiptModal";
import { BusinessSaleComposerModal } from "./src/components/BusinessSaleComposerModal";
import { FeatureIcon, type FeatureIconName } from "./src/components/FeatureIcon";
import { FamilySetupWizard } from "./src/components/FamilySetupWizard";
import { applyFamilyInvite } from "./src/services/inviteActions";
import { parseInviteLink } from "./src/services/inviteLink";
import { TransactionComposerModal } from "./src/components/TransactionComposerModal";
import { getDatabase, getSyncMeta, setSyncMeta } from "./src/db/database";
import {
  FAMILY_WORKSPACE_ID,
  PERSONAL_WORKSPACE_ID,
  getActiveWorkspace,
  getTransactionItems,
  listWorkspaces,
  switchActiveWorkspace,
  type V2TransactionRich,
} from "./src/db/repositories";
import {
  getSyncStats,
  runFullSync,
  type ExtendedSyncStats,
} from "./src/db/syncService";
import { translations, type Language } from "./src/i18n/translations";
import { ActivityScreen } from "./src/screens/ActivityScreen";
import { BestPracticeScreen } from "./src/screens/BestPracticeScreen";
import { BudgetScreen } from "./src/screens/BudgetScreen";
import { FamilyScreen } from "./src/screens/FamilyScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { ReportsScreen } from "./src/screens/ReportsScreen";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import {
  DEFAULT_AUTO_SYNC_INTERVAL_MINUTES,
  getIntegrationConfig,
  hasAppPinConfigured,
  verifyAppPin,
} from "./src/services/integrationConfig";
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
    // Ignore when native module is absent in Expo Go
  }
}

type PrimaryTabKey = "home" | "budget" | "activity" | "reports" | "family";
type ActiveScreenKey = PrimaryTabKey | "panduan" | "settings";

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    "Inter-Regular": Inter_400Regular,
    "Inter-Medium": Inter_500Medium,
    "Inter-SemiBold": Inter_600SemiBold,
    "Inter-Bold": Inter_700Bold,
  });
  const fontsReady = fontsLoaded || Boolean(fontError);

  const [activeScreen, setActiveScreen] = useState<ActiveScreenKey>("home");
  const [lang, setLang] = useState<Language>("id");
  const [dbReady, setDbReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootAttempt, setBootAttempt] = useState(0);

  // PIN Lock (salted hash in SecureStore)
  const [locked, setLocked] = useState(false);
  const [pinAttempt, setPinAttempt] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);

  // Onboarding
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardStep, setOnboardStep] = useState<"welcome" | "family">("welcome");

  // Multi-Workspace state
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);

  // Transaction Composer modal
  const [composerVisible, setComposerVisible] = useState(false);
  const [composerInitialType, setComposerInitialType] =
    useState<V2TransactionType>("expense");
  const [composerInitialGoalId, setComposerInitialGoalId] = useState<string | null>(null);
  const [composerAutoScan, setComposerAutoScan] = useState(false);
  const [editingTx, setEditingTx] = useState<V2TransactionRich | null>(null);

  // Business Sale Composer & Instant Receipt modals
  const [saleComposerVisible, setSaleComposerVisible] = useState(false);
  const [editingSaleTx, setEditingSaleTx] = useState<V2TransactionRich | null>(null);
  const [instantReceiptTx, setInstantReceiptTx] = useState<V2TransactionRich | null>(null);

  // Sync & Periodic Auto-Sync state
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [autoSyncIntervalMinutes, setAutoSyncIntervalMinutes] = useState<number>(
    DEFAULT_AUTO_SYNC_INTERVAL_MINUTES
  );
  const [appState, setAppState] = useState<AppStateStatus>(
    (AppState.currentState as AppStateStatus | null | undefined) ?? "active"
  );
  const [syncStats, setSyncStats] = useState<ExtendedSyncStats>({
    pending_count: 0,
    failed_count: 0,
    conflict_count: 0,
    last_synced_at: null,
    overall_status: "SYNCED",
    ui_state: "PERSONAL_LOCAL",
    last_error_message: null,
  });

  const t = translations[lang];

  const refreshAppState = useCallback(async (wsIdOverride?: string) => {
    const [wsList, currentWs, cfg] = await Promise.all([
      listWorkspaces(),
      getActiveWorkspace(),
      getIntegrationConfig(),
    ]);
    setWorkspaces(wsList);
    setActiveWorkspace(currentWs);
    setLang(cfg.language);
    setAutoSyncEnabled(cfg.enableAutoSync);
    setAutoSyncIntervalMinutes(cfg.autoSyncIntervalMinutes);
    const stats = await getSyncStats(wsIdOverride ?? currentWs.id);
    setSyncStats(stats);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setBootError(null);
        await getDatabase();
        const [pinConfigured, onboarded] = await Promise.all([
          hasAppPinConfigured(),
          getSyncMeta("onboarding_v2_completed"),
        ]);
        if (cancelled) return;
        if (pinConfigured) {
          setLocked(true);
        }
        if (!onboarded) {
          setShowOnboarding(true);
        }
        await refreshAppState();
        if (!cancelled) {
          setDbReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          setBootError(
            err instanceof Error ? err.message : "Gagal menyiapkan database lokal."
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshAppState, bootAttempt]);

  useEffect(() => {
    if (!dbReady) return;
    const handleUrl = async (url: string | null | undefined) => {
      const invite = url ? parseInviteLink(url) : null;
      if (!invite) return;
      await applyFamilyInvite(invite);
      setOnboardStep("family");
      setShowOnboarding(true);
    };
    Linking.getInitialURL().then(handleUrl).catch(() => {});
    const sub = Linking.addEventListener("url", (e) => {
      handleUrl(e.url).catch(() => {});
    });
    return () => sub.remove();
  }, [dbReady]);

  useEffect(() => {
    if ((dbReady || Boolean(bootError)) && fontsReady) {
      SplashScreen.hideAsync().catch(() => {});
      hideNativeBootSplash();
      return;
    }
    const fallbackTimer = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
      hideNativeBootSplash();
    }, 5000);
    return () => clearTimeout(fallbackTimer);
  }, [dbReady, bootError, fontsReady]);

  const handleUnlock = async () => {
    const ok = await verifyAppPin(pinAttempt);
    if (ok) {
      setLocked(false);
      setPinAttempt("");
      setPinError(null);
    } else {
      setPinError("PIN salah. Silakan coba lagi.");
    }
  };

  const handleSwitchWorkspace = async (workspaceId: string) => {
    const ws = await switchActiveWorkspace(workspaceId);
    setActiveWorkspace(ws);
    setSyncMessage(null);
    const stats = await getSyncStats(ws.id);
    setSyncStats(stats);
    setRefreshTrigger((n) => n + 1);
  };

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      setAppState(next);
    });
    return () => sub.remove();
  }, []);

  const canSyncActive = Boolean(
    activeWorkspace &&
      (activeWorkspace.type !== "personal" || syncStats.ui_state !== "PERSONAL_LOCAL")
  );

  const handleSync = useCallback(
    async (overrideWorkspaceId?: string, options?: { silent?: boolean }) => {
      if (syncingRef.current) return;
      const targetWsId =
        overrideWorkspaceId ??
        (canSyncActive && activeWorkspace ? activeWorkspace.id : FAMILY_WORKSPACE_ID);
      const targetWsName =
        workspaces.find((w) => w.id === targetWsId)?.name ?? "Keluarga";

      syncingRef.current = true;
      setSyncing(true);
      if (!options?.silent) {
        setSyncMessage(null);
      }
      try {
        const result = await runFullSync(targetWsId);
        await refreshAppState(activeWorkspace?.id);
        if (!options?.silent || result.pushed > 0 || result.eventsPulled > 0 || result.conflictsDetected > 0) {
          setRefreshTrigger((n) => n + 1);
        }
        if (!options?.silent) {
          setSyncMessage(
            `Sinkron ${targetWsName} selesai (${result.pushed} terkirim, ${result.eventsPulled} pembaruan diterima${
              result.conflictsDetected > 0 ? `, ${result.conflictsDetected} konflik perlu ditinjau` : ""
            }).`
          );
        }
      } catch (err) {
        if (!options?.silent) {
          const msg = err instanceof Error ? err.message : "Tidak dapat menjangkau Google Sheets";
          setSyncMessage(msg);
        }
        await refreshAppState();
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [activeWorkspace, canSyncActive, refreshAppState, workspaces]
  );

  // Periodic Auto-Sync while app is in foreground (can be disabled in Pengaturan)
  useEffect(() => {
    if (
      !dbReady ||
      locked ||
      !autoSyncEnabled ||
      !canSyncActive ||
      !activeWorkspace ||
      appState !== "active" ||
      syncStats.ui_state === "PERMISSION_EXPIRED"
    ) {
      return;
    }

    const intervalMs = Math.max(1, autoSyncIntervalMinutes) * 60_000;
    const timer = setInterval(() => {
      handleSync(activeWorkspace.id, { silent: true }).catch(() => {});
    }, intervalMs);

    return () => clearInterval(timer);
  }, [
    dbReady,
    locked,
    autoSyncEnabled,
    autoSyncIntervalMinutes,
    canSyncActive,
    activeWorkspace,
    appState,
    syncStats.ui_state,
    handleSync,
  ]);

  const openQuickComposer = (
    type: V2TransactionType,
    scan = false,
    goalId: string | null = null
  ) => {
    setEditingTx(null);
    setComposerInitialType(type);
    setComposerInitialGoalId(goalId);
    setComposerAutoScan(scan);
    setComposerVisible(true);
  };

  const openBusinessSaleComposer = (tx: V2TransactionRich | null = null) => {
    setEditingSaleTx(tx);
    setSaleComposerVisible(true);
  };

  const openEditComposer = async (tx: V2TransactionRich) => {
    if (activeWorkspace?.type === "business" && tx.type === "income") {
      const hasSubtotal = tx.subtotal_amount !== null && tx.subtotal_amount !== undefined;
      const items = tx.items.length > 0 ? tx.items : await getTransactionItems(tx.id);
      if (hasSubtotal || items.length > 0) {
        openBusinessSaleComposer({ ...tx, items });
        return;
      }
    }
    setEditingTx(tx);
    setComposerInitialType(tx.type);
    setComposerInitialGoalId(tx.savings_goal_id ?? null);
    setComposerAutoScan(false);
    setComposerVisible(true);
  };

  const completeOnboarding = async (targetWorkspaceId: string, goSettings = false) => {
    await setSyncMeta("onboarding_v2_completed", "true");
    await handleSwitchWorkspace(targetWorkspaceId);
    setShowOnboarding(false);
    setOnboardStep("welcome");
    if (goSettings) {
      setActiveScreen("settings");
    }
  };

  const primaryTabs: { key: PrimaryTabKey; label: string; icon: FeatureIconName }[] = [
    { key: "home", label: t.home, icon: "dashboard" },
    { key: "budget", label: t.budget, icon: "budget" },
    { key: "activity", label: t.activity, icon: "expense" },
    { key: "reports", label: t.reports, icon: "report" },
    { key: "family", label: t.family, icon: "family" },
  ];

  const syncDotColor =
    syncStats.ui_state === "PERSONAL_LOCAL"
      ? "#0EA5E9"
      : syncStats.overall_status === "ERROR"
        ? colors.danger
        : syncStats.overall_status === "PENDING"
          ? colors.accent
          : colors.success;

  const syncStatusLabel =
    syncStats.ui_state === "PERSONAL_LOCAL"
      ? "Workspace Pribadi (Lokal & Privat)"
      : syncStats.ui_state === "PERMISSION_EXPIRED"
        ? "Izin Google Kedaluwarsa — Login Ulang"
        : syncStats.ui_state === "CONFLICT_NEEDS_ATTENTION"
          ? `${syncStats.conflict_count} Konflik Perlu Ditinjau`
          : syncStats.ui_state === "SYNC_FAILED"
            ? `${syncStats.failed_count} Gagal Sinkron (Ketuk Ulangi)`
            : syncStats.ui_state === "READY_TO_SYNC"
              ? `${syncStats.pending_count} Menunggu Sinkron`
              : `${activeWorkspace?.name ?? "Keluarga"} Tersinkron`;

  if (bootError) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.lockContainer}>
          <StatusBar style="dark" />
          <View style={styles.lockCard}>
            <View style={styles.lockLogoWrap}>
              <BrandLogo height={60} />
            </View>
            <Text style={[styles.lockSub, { textAlign: "center", color: colors.text }]}>
              Gagal memuat database lokal saat memulai aplikasi
            </Text>
            <Text style={styles.lockError}>{bootError}</Text>
            <TouchableOpacity
              style={styles.lockBtn}
              onPress={() => setBootAttempt((n) => n + 1)}
            >
              <Text style={styles.lockBtnText}>Coba Lagi</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  if (locked) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.lockContainer}>
          <StatusBar style="dark" />
          <View style={styles.lockCard}>
            <View style={styles.lockLogoWrap}>
              <BrandLogo height={60} />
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
        {/* Header with Panduan & Settings shortcuts + Family Sync */}
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <TouchableOpacity
              style={styles.brandCol}
              onPress={() => setActiveScreen("home")}
            >
              <BrandLogo height={44} />
            </TouchableOpacity>

            <View style={styles.headerActions}>
              <TouchableOpacity
                style={[
                  styles.topUtilChip,
                  activeScreen === "panduan" && styles.topUtilChipActive,
                ]}
                onPress={() => setActiveScreen("panduan")}
              >
                <Text
                  style={[
                    styles.topUtilText,
                    activeScreen === "panduan" && styles.topUtilTextActive,
                  ]}
                >
                  {t.guide}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.topUtilChip,
                  activeScreen === "settings" && styles.topUtilChipActive,
                ]}
                onPress={() => setActiveScreen("settings")}
              >
                <FeatureIcon
                  name="settings"
                  size={15}
                  color={activeScreen === "settings" ? colors.white : colors.primary}
                />
              </TouchableOpacity>

              {canSyncActive && (
                <TouchableOpacity
                  style={[styles.syncButton, syncing && styles.syncButtonDisabled]}
                  onPress={() => handleSync()}
                  disabled={syncing || !dbReady}
                >
                  {syncing ? (
                    <ActivityIndicator size="small" color={colors.white} />
                  ) : (
                    <View style={styles.syncBtnInner}>
                      <FeatureIcon name="sync" size={13} color={colors.white} />
                      <Text style={styles.syncButtonText}>Sync</Text>
                    </View>
                  )}
                </TouchableOpacity>
              )}
            </View>
          </View>

          <View style={styles.syncStatusRow}>
            <View style={[styles.syncDot, { backgroundColor: syncDotColor }]} />
            <Text style={styles.syncStatusText}>
              {dbReady ? syncStatusLabel : "Menyiapkan SQLite v2..."}
            </Text>
            {canSyncActive && syncStats.last_synced_at && (
              <Text style={styles.syncTimestamp}>
                • {new Date(syncStats.last_synced_at).toLocaleTimeString("id-ID")}
              </Text>
            )}
            {canSyncActive && (
              <Text style={styles.syncTimestamp}>
                • {autoSyncEnabled ? `Auto ${autoSyncIntervalMinutes}m` : "Manual"}
              </Text>
            )}
          </View>
          {syncMessage && <Text style={styles.syncFeedback}>{syncMessage}</Text>}
        </View>

        {/* Main Screen Content */}
        <ScrollView contentContainerStyle={styles.content}>
          {dbReady && activeWorkspace && activeScreen === "home" && (
            <HomeScreen
              workspace={activeWorkspace}
              workspaces={workspaces}
              refreshTrigger={refreshTrigger}
              onSwitchWorkspace={handleSwitchWorkspace}
              onOpenQuickTransaction={openQuickComposer}
              onOpenBusinessSale={() => openBusinessSaleComposer(null)}
              onEditTransaction={openEditComposer}
              onNavigateTab={(tab) => setActiveScreen(tab)}
              onDataChanged={() => {
                refreshAppState();
                setRefreshTrigger((n) => n + 1);
              }}
            />
          )}

          {dbReady && activeWorkspace && activeScreen === "budget" && (
            <BudgetScreen
              workspace={activeWorkspace}
              refreshTrigger={refreshTrigger}
              onRealizeSavingsGoal={(goalId) =>
                openQuickComposer("transfer", false, goalId)
              }
              onDataChanged={() => {
                refreshAppState();
                setRefreshTrigger((n) => n + 1);
              }}
            />
          )}

          {dbReady && activeWorkspace && activeScreen === "activity" && (
            <ActivityScreen
              workspace={activeWorkspace}
              refreshTrigger={refreshTrigger}
              onAddTransaction={() => openQuickComposer("expense", false)}
              onAddBusinessSale={
                activeWorkspace.type === "business"
                  ? () => openBusinessSaleComposer(null)
                  : undefined
              }
              onEditTransaction={openEditComposer}
              onDataChanged={() => {
                refreshAppState();
                setRefreshTrigger((n) => n + 1);
              }}
            />
          )}

          {dbReady && activeWorkspace && activeScreen === "reports" && (
            <ReportsScreen
              workspace={activeWorkspace}
              refreshTrigger={refreshTrigger}
            />
          )}

          {dbReady && activeScreen === "family" && (
            <FamilyScreen
              refreshTrigger={refreshTrigger}
              syncing={syncing}
              onTriggerSync={() => handleSync(FAMILY_WORKSPACE_ID)}
              onOpenSettings={() => setActiveScreen("settings")}
              onDataChanged={() => {
                refreshAppState();
                setRefreshTrigger((n) => n + 1);
              }}
            />
          )}

          {activeScreen === "panduan" && <BestPracticeScreen />}

          {activeScreen === "settings" && (
            <SettingsScreen
              onChanged={() => {
                refreshAppState();
                setRefreshTrigger((n) => n + 1);
              }}
            />
          )}
        </ScrollView>

        {/* 5 Primary Bottom Tabs */}
        <View style={styles.tabBar}>
          {primaryTabs.map((tab) => {
            const isActive = tab.key === activeScreen;
            const iconColor = isActive ? colors.primary : colors.muted;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabItem, isActive && styles.tabItemActive]}
                onPress={() => setActiveScreen(tab.key)}
              >
                <FeatureIcon name={tab.icon} size={18} color={iconColor} />
                <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Global Transaction & OCR Draft Composer Modal */}
        {activeWorkspace && (
          <TransactionComposerModal
            visible={composerVisible}
            workspace={activeWorkspace}
            initialType={composerInitialType}
            initialSavingsGoalId={composerInitialGoalId}
            autoStartScan={composerAutoScan}
            editingTransaction={editingTx}
            onClose={() => setComposerVisible(false)}
            onSaved={() => {
              refreshAppState();
              setRefreshTrigger((n) => n + 1);
            }}
          />
        )}

        {/* Business Itemized Sale Composer & Instant Receipt Modal */}
        {activeWorkspace && activeWorkspace.type === "business" && (
          <>
            <BusinessSaleComposerModal
              visible={saleComposerVisible}
              workspace={activeWorkspace}
              editingTransaction={editingSaleTx}
              onClose={() => {
                setSaleComposerVisible(false);
                setEditingSaleTx(null);
              }}
              onSaved={(savedTx, openReceipt) => {
                refreshAppState();
                setRefreshTrigger((n) => n + 1);
                if (openReceipt && savedTx) {
                  setInstantReceiptTx(savedTx);
                }
              }}
            />
            <BusinessReceiptModal
              visible={Boolean(instantReceiptTx)}
              workspace={activeWorkspace}
              transaction={instantReceiptTx}
              onClose={() => setInstantReceiptTx(null)}
            />
          </>
        )}

        {/* First-Run Onboarding Modal */}
        <Modal visible={showOnboarding} transparent animationType="fade">
          <View style={styles.onboardBackdrop}>
            {onboardStep === "family" ? (
              <View style={[styles.onboardCard, { maxHeight: "90%" }]}>
                <Text style={styles.onboardTitle}>Setup Workspace Keluarga</Text>
                <ScrollView>
                  <FamilySetupWizard
                    onDone={() => completeOnboarding(FAMILY_WORKSPACE_ID, false)}
                    onBack={() => setOnboardStep("welcome")}
                  />
                </ScrollView>
              </View>
            ) : (
            <View style={styles.onboardCard}>
              <BrandLogo height={48} />
              <Text style={styles.onboardTitle}>Selamat Datang di Budget-Hub Family</Text>
              <Text style={styles.onboardDesc}>
                • Offline-First: Seluruh data utama tersimpan aman di SQLite perangkat Anda.{"\n"}
                • Workspace Pribadi terisolasi & tidak pernah disinkronkan ke Google Sheet keluarga.{"\n"}
                • Workspace Keluarga bertukar data melalui Google Spreadsheet bersama & backup terenkripsi di Google Drive.
              </Text>
              <TouchableOpacity
                style={styles.onboardPrimaryBtn}
                onPress={() => completeOnboarding(PERSONAL_WORKSPACE_ID, false)}
              >
                <Text style={styles.onboardPrimaryText}>
                  Mulai dengan Workspace Pribadi (Offline)
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.onboardSecondaryBtn}
                onPress={() => setOnboardStep("family")}
              >
                <Text style={styles.onboardSecondaryText}>
                  Hubungkan Akun Google & Workspace Keluarga
                </Text>
              </TouchableOpacity>
            </View>
            )}
          </View>
        </Modal>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  brandCol: { flex: 1 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  topUtilChip: {
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  topUtilChipActive: { backgroundColor: colors.primary },
  topUtilText: {
    fontSize: 11,
    fontFamily: typography.family.semibold,
    color: colors.primary,
  },
  topUtilTextActive: { color: colors.white },
  syncButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    alignItems: "center",
  },
  syncBtnInner: { flexDirection: "row", alignItems: "center", gap: 5 },
  syncButtonDisabled: { opacity: 0.6 },
  syncButtonText: {
    color: colors.white,
    fontSize: 11,
    fontFamily: typography.family.semibold,
  },
  syncStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  syncDot: { width: 8, height: 8, borderRadius: 4 },
  syncStatusText: {
    fontSize: 11,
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
    color: colors.primary,
    marginTop: 4,
  },
  content: { padding: 14, gap: 12 },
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
  onboardBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.55)",
    justifyContent: "center",
    padding: 20,
  },
  onboardCard: {
    backgroundColor: colors.white,
    borderRadius: 18,
    padding: 20,
    gap: 12,
  },
  onboardTitle: { fontSize: 18, fontWeight: "700", color: colors.text },
  onboardDesc: { fontSize: 13, color: "#475569", lineHeight: 20 },
  onboardPrimaryBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  onboardPrimaryText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  onboardSecondaryBtn: {
    backgroundColor: colors.surface,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  onboardSecondaryText: { color: colors.primary, fontSize: 13, fontWeight: "700" },
});
