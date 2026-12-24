import type {
  AccountType,
  ConsolidatedLocalOverview,
  V2TransactionType,
  Workspace,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { BusinessCashCloseModal } from "../components/BusinessCashCloseModal";
import { BusinessCatalogModal } from "../components/BusinessCatalogModal";
import { BusinessEquityBridgeModal } from "../components/BusinessEquityBridgeModal";
import { BusinessInvoicesModal } from "../components/BusinessInvoicesModal";
import { ContributeToFamilyModal } from "../components/PersonalFamilyBridgeModals";
import { WorkspaceManagerModal } from "../components/WorkspaceManagerModal";
import {
  getConsolidatedLocalOverview,
  getWorkspaceDashboardData,
  saveAccount,
  type V2TransactionRich,
  type WorkspaceDashboardData,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "../components/KeyboardAwareModalView";

function formatRp(amount: number): string {
  const prefix = amount < 0 ? "-Rp " : "Rp ";
  return `${prefix}${Math.abs(Math.round(amount)).toLocaleString("id-ID")}`;
}

const ACCOUNT_TYPES: { key: AccountType; label: string }[] = [
  { key: "cash", label: "Tunai" },
  { key: "bank", label: "Bank" },
  { key: "ewallet", label: "E-Wallet" },
  { key: "other", label: "Lainnya" },
];

interface HomeScreenProps {
  workspace: Workspace;
  workspaces: Workspace[];
  refreshTrigger: number;
  onSwitchWorkspace: (workspaceId: string) => void;
  onOpenQuickTransaction: (type: V2TransactionType, scanReceipt?: boolean) => void;
  onOpenBusinessSale: () => void;
  onEditTransaction: (tx: V2TransactionRich) => void;
  onNavigateTab: (tab: "budget" | "activity" | "family") => void;
  onDataChanged: () => void;
}

export function HomeScreen({
  workspace,
  workspaces,
  refreshTrigger,
  onSwitchWorkspace,
  onOpenQuickTransaction,
  onOpenBusinessSale,
  onEditTransaction,
  onNavigateTab,
  onDataChanged,
}: HomeScreenProps) {
  const now = new Date();
  const [dashboard, setDashboard] = useState<WorkspaceDashboardData | null>(null);
  const [consolidated, setConsolidated] = useState<ConsolidatedLocalOverview | null>(null);
  const [showConsolidated, setShowConsolidated] = useState(false);
  const [showContributeModal, setShowContributeModal] = useState(false);
  const [equityBridgeMode, setEquityBridgeMode] = useState<"capital_in" | "prive_out" | null>(null);
  const [showInvoicesModal, setShowInvoicesModal] = useState(false);
  const [showCashCloseModal, setShowCashCloseModal] = useState(false);
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [showWsManager, setShowWsManager] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add/Edit Account modal
  const [showAccModal, setShowAccModal] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string | undefined>(undefined);
  const [accName, setAccName] = useState("");
  const [accType, setAccType] = useState<AccountType>("bank");
  const [accOpening, setAccOpening] = useState("0");

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, combined] = await Promise.all([
        getWorkspaceDashboardData({
          workspaceId: workspace.id,
          year: now.getFullYear(),
          month: now.getMonth() + 1,
        }),
        getConsolidatedLocalOverview({
          year: now.getFullYear(),
          month: now.getMonth() + 1,
        }),
      ]);
      setDashboard(data);
      setConsolidated(combined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat ringkasan beranda.");
    } finally {
      setLoading(false);
    }
  }, [workspace.id]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, refreshTrigger]);

  const handleSaveAccount = async () => {
    if (!accName.trim()) {
      Alert.alert("Nama Akun Wajib", "Masukkan nama akun/rekening/dompet.");
      return;
    }
    const opening = Number(accOpening.replace(/[^\d-]/g, "")) || 0;
    try {
      await saveAccount({
        id: editingAccId,
        workspaceId: workspace.id,
        name: accName,
        type: accType,
        openingBalance: opening,
      });
      setShowAccModal(false);
      await loadDashboard();
      onDataChanged();
    } catch (err) {
      Alert.alert("Gagal", err instanceof Error ? err.message : "Error");
    }
  };

  return (
    <View style={styles.container}>
      {/* Workspace Switcher */}
      <View style={styles.wsBar}>
        {workspaces.map((ws) => {
          const active = ws.id === workspace.id;
          return (
            <TouchableOpacity
              key={ws.id}
              style={[styles.wsPill, active && styles.wsPillActive]}
              onPress={() => onSwitchWorkspace(ws.id)}
            >
              <Text style={[styles.wsPillText, active && styles.wsPillTextActive]}>
                {ws.type === "personal" ? "Pribadi" : ws.type === "family" ? "Keluarga" : ws.name}
              </Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity style={styles.wsManageBtn} onPress={() => setShowWsManager(true)}>
          <Text style={styles.wsManageText}>+ Kelola</Text>
        </TouchableOpacity>
      </View>

      {workspace.type === "personal" && (
        <View style={styles.privacyBanner}>
          <Text style={styles.privacyBannerText}>
            Workspace Pribadi: Data tersimpan lokal di perangkat & tidak pernah dikirim ke Google Sheet Keluarga.
          </Text>
        </View>
      )}

      {/* Personal <-> Family Bridge Bar & Local Consolidated Net Worth */}
      <View style={styles.bridgeCard}>
        <View style={styles.rowBetween}>
          <TouchableOpacity
            style={{ flex: 1 }}
            onPress={() => setShowConsolidated((v) => !v)}
          >
            <Text style={styles.bridgeTitle}>
              {showConsolidated
                ? "Sembunyikan Saldo Gabungan ▲"
                : "Lihat Saldo Gabungan (Pribadi + Keluarga) ▼"}
            </Text>
            <Text style={styles.bridgeHint}>Hanya tampil lokal di layar HP ini</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.bridgeBtn}
            onPress={() => setShowContributeModal(true)}
          >
            <Text style={styles.bridgeBtnText}>⇄ Setor ke Keluarga</Text>
          </TouchableOpacity>
        </View>

        {showConsolidated && consolidated && (
          <View style={styles.consolidatedBox}>
            <View style={styles.rowBetween}>
              <Text style={styles.consolidatedLabel}>Total Kekayaan Gabungan</Text>
              <Text style={styles.consolidatedTotal}>
                {formatRp(consolidated.combined_balance)}
              </Text>
            </View>
            <View style={styles.metricRow}>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Saldo Pribadi</Text>
                <Text style={[styles.metricValue, { color: colors.text }]}>
                  {formatRp(consolidated.personal_balance)}
                </Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Saldo Keluarga</Text>
                <Text style={[styles.metricValue, { color: colors.primary }]}>
                  {formatRp(consolidated.family_balance)}
                </Text>
              </View>
            </View>
            {consolidated.inter_workspace_contribution > 0 && (
              <Text style={styles.transferHint}>
                Setoran Pribadi → Kas Keluarga bulan ini:{" "}
                {formatRp(consolidated.inter_workspace_contribution)}
              </Text>
            )}
          </View>
        )}
      </View>

      {/* Business Equity Bridge (Setor Modal & Tarik Prive) when active workspace is Business */}
      {workspace.type === "business" && (
        <View style={[styles.bridgeCard, { borderColor: "#FDE68A", backgroundColor: "#FFFBEB" }]}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.bridgeTitle, { color: "#92400E" }]}>
                Modal & Prive ({workspace.name})
              </Text>
              <Text style={styles.bridgeHint}>
                Terpisah dari Omzet & Biaya Operasional di Laporan Laba Rugi
              </Text>
            </View>
          </View>
          <View style={[styles.quickRow, { marginTop: 8, marginBottom: 0 }]}>
            <TouchableOpacity
              style={[styles.bridgeBtn, { flex: 1.2, alignItems: "center", backgroundColor: "#0F766E" }]}
              onPress={onOpenBusinessSale}
            >
              <Text style={styles.bridgeBtnText}>🛒 Penjualan & Struk</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.bridgeBtn, { flex: 1, alignItems: "center", backgroundColor: "#0369A1" }]}
              onPress={() => setShowCatalogModal(true)}
            >
              <Text style={styles.bridgeBtnText}>📦 Katalog Item</Text>
            </TouchableOpacity>
          </View>
          <View style={[styles.quickRow, { marginTop: 6, marginBottom: 0 }]}>
            <TouchableOpacity
              style={[styles.bridgeBtn, { flex: 1, alignItems: "center", backgroundColor: "#15803D" }]}
              onPress={() => setEquityBridgeMode("capital_in")}
            >
              <Text style={styles.bridgeBtnText}>⬇ Setor Modal</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.bridgeBtn, { flex: 1, alignItems: "center", backgroundColor: "#B45309" }]}
              onPress={() => setEquityBridgeMode("prive_out")}
            >
              <Text style={styles.bridgeBtnText}>⬆ Tarik Prive</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.bridgeBtn, { flex: 1, alignItems: "center", backgroundColor: "#1D4ED8" }]}
              onPress={() => setShowInvoicesModal(true)}
            >
              <Text style={styles.bridgeBtnText}>📄 Piutang/Hutang</Text>
            </TouchableOpacity>
          </View>
          <View style={[styles.quickRow, { marginTop: 6, marginBottom: 0 }]}>
            <TouchableOpacity
              style={[styles.bridgeBtn, { flex: 1, alignItems: "center", backgroundColor: "#334155" }]}
              onPress={() => setShowCashCloseModal(true)}
            >
              <Text style={styles.bridgeBtnText}>🧾 Tutup Kasir & Rekonsiliasi</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Global Quick Actions */}
      <View style={styles.quickRow}>
        <TouchableOpacity
          style={[styles.quickBtn, { backgroundColor: "#FEE2E2" }]}
          onPress={() => onOpenQuickTransaction("expense", false)}
        >
          <Text style={[styles.quickLabel, { color: "#B91C1C" }]}>- Pengeluaran</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.quickBtn, { backgroundColor: "#DCFCE7" }]}
          onPress={() => onOpenQuickTransaction("income", false)}
        >
          <Text style={[styles.quickLabel, { color: "#15803D" }]}>+ Pemasukan</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.quickBtn, { backgroundColor: "#DBEAFE" }]}
          onPress={() => onOpenQuickTransaction("transfer", false)}
        >
          <Text style={[styles.quickLabel, { color: "#1D4ED8" }]}>⇄ Transfer</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.quickBtn, { backgroundColor: "#CCFBF1" }]}
          onPress={() => onOpenQuickTransaction("expense", true)}
        >
          <Text style={[styles.quickLabel, { color: "#0F766E" }]}>Scan Struk</Text>
        </TouchableOpacity>
      </View>

      {loading && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={styles.stateText}>Memuat saldo & ringkasan...</Text>
        </View>
      )}

      {!loading && error && (
        <View style={styles.stateCard}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={loadDashboard}>
            <Text style={styles.retryText}>Coba Lagi</Text>
          </TouchableOpacity>
        </View>
      )}

      {!loading && !error && dashboard && (
        <>
          {/* Alerts for Conflicts or OCR Drafts */}
          {dashboard.unresolved_conflicts_count > 0 && (
            <TouchableOpacity
              style={styles.conflictAlert}
              onPress={() => onNavigateTab("family")}
            >
              <Text style={styles.conflictAlertText}>
                Perhatian: {dashboard.unresolved_conflicts_count} konflik sinkronisasi membutuhkan peninjauan Anda di tab Family →
              </Text>
            </TouchableOpacity>
          )}

          {dashboard.draft_count > 0 && (
            <TouchableOpacity
              style={styles.draftAlert}
              onPress={() => onNavigateTab("activity")}
            >
              <Text style={styles.draftAlertText}>
                Ada {dashboard.draft_count} Draft OCR belum dikonfirmasi (belum dihitung ke saldo). Ketuk untuk meninjau →
              </Text>
            </TouchableOpacity>
          )}

          {/* Total Balance & Accounts */}
          <View style={styles.heroCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.heroLabel}>Total Saldo ({workspace.name})</Text>
              <TouchableOpacity
                style={styles.addAccBtn}
                onPress={() => {
                  setEditingAccId(undefined);
                  setAccName("");
                  setAccType("bank");
                  setAccOpening("0");
                  setShowAccModal(true);
                }}
              >
                <Text style={styles.addAccText}>+ Akun</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.heroValue}>{formatRp(dashboard.total_balance)}</Text>

            <View style={styles.accountList}>
              {dashboard.account_balances.map((item) => (
                <TouchableOpacity
                  key={item.account.id}
                  style={styles.accountRow}
                  onPress={() => {
                    setEditingAccId(item.account.id);
                    setAccName(item.account.name);
                    setAccType(item.account.type);
                    setAccOpening(String(item.account.opening_balance));
                    setShowAccModal(true);
                  }}
                >
                  <View>
                    <Text style={styles.accountName}>{item.account.name}</Text>
                    <Text style={styles.accountType}>{item.account.type.toUpperCase()}</Text>
                  </View>
                  <Text style={styles.accountBal}>{formatRp(item.current_balance)}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Monthly Cashflow Summary */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Arus Kas Bulan Ini</Text>
            <View style={styles.metricRow}>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Pemasukan</Text>
                <Text style={[styles.metricValue, { color: "#15803D" }]}>
                  {formatRp(dashboard.cashflow.total_income)}
                </Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Pengeluaran</Text>
                <Text style={[styles.metricValue, { color: "#DC2626" }]}>
                  {formatRp(dashboard.cashflow.total_expense)}
                </Text>
              </View>
            </View>
            <View style={styles.netRow}>
              <Text style={styles.netLabel}>Selisih Bersih (Net Cash Flow)</Text>
              <Text
                style={[
                  styles.netValue,
                  {
                    color:
                      dashboard.cashflow.net_cashflow >= 0 ? "#15803D" : "#DC2626",
                  },
                ]}
              >
                {formatRp(dashboard.cashflow.net_cashflow)}
              </Text>
            </View>
            {dashboard.cashflow.total_savings_allocated > 0 && (
              <Text style={[styles.transferHint, { color: "#0F766E", fontWeight: "600" }]}>
                Realisasi Tabungan Bulan Ini: {formatRp(dashboard.cashflow.total_savings_allocated)}
              </Text>
            )}
            {dashboard.cashflow.total_transfer_volume > 0 && (
              <Text style={styles.transferHint}>
                Mutasi Transfer Antar Akun: {formatRp(dashboard.cashflow.total_transfer_volume)} (tidak dihitung sbg pemasukan/pengeluaran)
              </Text>
            )}
          </View>

          {/* Budget Progress Snapshot */}
          <TouchableOpacity
            style={styles.card}
            onPress={() => onNavigateTab("budget")}
          >
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Progress Anggaran Bulanan</Text>
              <Text style={styles.linkText}>Kelola →</Text>
            </View>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${Math.min(100, Math.max(0, dashboard.budget_progress.overall_pct))}%`,
                    backgroundColor:
                      dashboard.budget_progress.overall_pct > 95
                        ? "#DC2626"
                        : dashboard.budget_progress.overall_pct >= 75
                          ? "#D97706"
                          : "#16A34A",
                  },
                ]}
              />
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.subText}>
                Terpakai {formatRp(dashboard.budget_progress.total_used)} dari{" "}
                {formatRp(dashboard.budget_progress.total_budget)}
              </Text>
              <Text style={styles.pctText}>{dashboard.budget_progress.overall_pct}%</Text>
            </View>
          </TouchableOpacity>

          {/* Recent Transactions */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Transaksi Terbaru</Text>
              <TouchableOpacity onPress={() => onNavigateTab("activity")}>
                <Text style={styles.linkText}>Semua →</Text>
              </TouchableOpacity>
            </View>
            {dashboard.recent_transactions.length === 0 ? (
              <Text style={styles.emptyText}>
                Belum ada transaksi terposting di workspace ini.
              </Text>
            ) : (
              dashboard.recent_transactions.map((tx) => (
                <TouchableOpacity
                  key={tx.id}
                  style={styles.txRow}
                  onPress={() => onEditTransaction(tx)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.txTitle}>
                      {tx.merchant ||
                        (tx.type === "transfer"
                          ? `Transfer: ${tx.account_name} → ${tx.destination_account_name}`
                          : tx.category_name || "Transaksi")}
                    </Text>
                    <Text style={styles.txMeta}>
                      {tx.transaction_date} •{" "}
                      {tx.type === "transfer"
                        ? `${tx.account_name} → ${tx.destination_account_name}`
                        : `${tx.account_name} • ${tx.category_name ?? "-"}`}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.txAmount,
                      {
                        color:
                          tx.type === "income"
                            ? "#15803D"
                            : tx.type === "transfer"
                              ? "#1D4ED8"
                              : "#0F172A",
                      },
                    ]}
                  >
                    {tx.type === "income" ? "+" : tx.type === "expense" ? "-" : "⇄ "}
                    {formatRp(tx.amount)}
                  </Text>
                </TouchableOpacity>
              ))
            )}
          </View>
        </>
      )}

      {/* Account Editor Modal */}
      <Modal
        visible={showAccModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowAccModal(false)}
      >
        <KeyboardAwareModalView style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardTitle}>
              {editingAccId ? "Edit Akun / Dompet" : "Tambah Akun Baru"}
            </Text>
            <Text style={styles.inputLabel}>Nama Akun</Text>
            <TextInput
              style={styles.input}
              value={accName}
              onChangeText={setAccName}
              placeholder="Contoh: BCA Keluarga / GoPay"
              placeholderTextColor="#94A3B8"
            />
            <Text style={styles.inputLabel}>Tipe Akun</Text>
            <View style={styles.typeChipRow}>
              {ACCOUNT_TYPES.map((t) => (
                <TouchableOpacity
                  key={t.key}
                  style={[styles.typeChip, accType === t.key && styles.typeChipActive]}
                  onPress={() => setAccType(t.key)}
                >
                  <Text
                    style={[
                      styles.typeChipText,
                      accType === t.key && styles.typeChipTextActive,
                    ]}
                  >
                    {t.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.inputLabel}>Saldo Awal (Integer Rupiah)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={accOpening}
              onChangeText={(txt) => setAccOpening(txt.replace(/[^\d-]/g, ""))}
              placeholder="0"
              placeholderTextColor="#94A3B8"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowAccModal(false)}
              >
                <Text style={styles.cancelBtnText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleSaveAccount}>
                <Text style={styles.saveBtnText}>Simpan Akun</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAwareModalView>
      </Modal>

      <ContributeToFamilyModal
        visible={showContributeModal}
        onClose={() => setShowContributeModal(false)}
        onSaved={() => {
          loadDashboard();
          onDataChanged();
        }}
      />

      {workspace.type === "business" && equityBridgeMode && (
        <BusinessEquityBridgeModal
          visible={Boolean(equityBridgeMode)}
          mode={equityBridgeMode}
          businessWorkspace={workspace}
          onClose={() => setEquityBridgeMode(null)}
          onSaved={() => {
            loadDashboard();
            onDataChanged();
          }}
        />
      )}

      {workspace.type === "business" && (
        <BusinessInvoicesModal
          visible={showInvoicesModal}
          businessWorkspace={workspace}
          onClose={() => setShowInvoicesModal(false)}
          onChanged={() => {
            loadDashboard();
            onDataChanged();
          }}
        />
      )}

      {workspace.type === "business" && (
        <BusinessCashCloseModal
          visible={showCashCloseModal}
          businessWorkspace={workspace}
          onClose={() => setShowCashCloseModal(false)}
          onSaved={() => {
            loadDashboard();
            onDataChanged();
          }}
        />
      )}

      {workspace.type === "business" && (
        <BusinessCatalogModal
          visible={showCatalogModal}
          businessWorkspace={workspace}
          onClose={() => setShowCatalogModal(false)}
          onChanged={onDataChanged}
        />
      )}

      <WorkspaceManagerModal
        visible={showWsManager}
        onClose={() => setShowWsManager(false)}
        onChanged={() => {
          loadDashboard();
          onDataChanged();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  wsBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    backgroundColor: "#E2E8F0",
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  wsPill: {
    flexGrow: 1,
    minWidth: 84,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: "center",
  },
  wsPillActive: { backgroundColor: colors.white },
  wsPillText: { fontSize: 13, fontWeight: "600", color: colors.muted },
  wsPillTextActive: { color: colors.primary, fontWeight: "700" },
  wsManageBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  wsManageText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  privacyBanner: {
    backgroundColor: "#F0FDF4",
    borderWidth: 1,
    borderColor: "#BBF7D0",
    borderRadius: 10,
    padding: 10,
  },
  privacyBannerText: { fontSize: 11, color: "#166534", lineHeight: 16 },
  bridgeCard: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 11,
    gap: 8,
  },
  bridgeTitle: { fontSize: 12, fontWeight: "700", color: colors.primary },
  bridgeHint: { fontSize: 10, color: colors.muted },
  bridgeBtn: {
    backgroundColor: "#0F766E",
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  bridgeBtnText: { fontSize: 11, fontWeight: "700", color: colors.white },
  consolidatedBox: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
    gap: 6,
  },
  consolidatedLabel: { fontSize: 12, fontWeight: "600", color: colors.text },
  consolidatedTotal: { fontSize: 16, fontWeight: "700", color: "#0F766E" },
  quickRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  quickBtn: {
    flexGrow: 1,
    flexBasis: "22%",
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: "center",
  },
  quickLabel: { fontSize: 11, fontWeight: "700" },
  stateCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 20,
    alignItems: "center",
    gap: 8,
  },
  stateText: { fontSize: 12, color: colors.muted },
  errorText: { fontSize: 12, color: colors.danger },
  retryBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  conflictAlert: {
    backgroundColor: "#FEE2E2",
    borderWidth: 1,
    borderColor: "#EF4444",
    borderRadius: 12,
    padding: 12,
  },
  conflictAlertText: { fontSize: 12, fontWeight: "700", color: "#991B1B" },
  draftAlert: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#F59E0B",
    borderRadius: 12,
    padding: 12,
  },
  draftAlertText: { fontSize: 12, fontWeight: "700", color: "#92400E" },
  heroCard: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  heroLabel: { fontSize: 12, color: "#BFDBFE", fontWeight: "600" },
  heroValue: { fontSize: 26, color: colors.white, fontWeight: "700" },
  addAccBtn: {
    backgroundColor: "rgba(255,255,255,0.18)",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  addAccText: { fontSize: 11, fontWeight: "700", color: colors.white },
  accountList: {
    backgroundColor: "rgba(255,255,255,0.1)",
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  accountRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  accountName: { fontSize: 13, fontWeight: "600", color: colors.white },
  accountType: { fontSize: 10, color: "#BFDBFE" },
  accountBal: { fontSize: 13, fontWeight: "700", color: colors.white },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  linkText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  metricRow: { flexDirection: "row", gap: 10 },
  metricBox: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  metricLabel: { fontSize: 11, color: colors.muted },
  metricValue: { fontSize: 14, fontWeight: "700" },
  netRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 4,
  },
  netLabel: { fontSize: 12, fontWeight: "600", color: colors.muted },
  netValue: { fontSize: 14, fontWeight: "700" },
  transferHint: { fontSize: 11, color: colors.muted },
  progressTrack: {
    height: 10,
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: { height: "100%", borderRadius: 999 },
  subText: { fontSize: 12, color: colors.muted },
  pctText: { fontSize: 12, fontWeight: "700", color: colors.text },
  emptyText: { fontSize: 12, color: colors.muted, fontStyle: "italic" },
  txRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  txTitle: { fontSize: 13, fontWeight: "600", color: colors.text },
  txMeta: { fontSize: 11, color: colors.muted, marginTop: 2 },
  txAmount: { fontSize: 13, fontWeight: "700" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.5)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  inputLabel: { fontSize: 12, fontWeight: "600", color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.text,
    backgroundColor: colors.background,
  },
  typeChipRow: { flexDirection: "row", gap: 6 },
  typeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  typeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  typeChipText: { fontSize: 11, fontWeight: "600", color: colors.muted },
  typeChipTextActive: { color: colors.white },
  modalActions: { flexDirection: "row", gap: 8, marginTop: 6 },
  cancelBtn: {
    flex: 1,
    backgroundColor: colors.border,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  cancelBtnText: { fontSize: 13, fontWeight: "700", color: colors.text },
  saveBtn: {
    flex: 1.5,
    backgroundColor: colors.primary,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  saveBtnText: { fontSize: 13, fontWeight: "700", color: colors.white },
});
