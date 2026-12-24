import {
  calculateAccountBalances,
  calculateCashDiscrepancy,
  type AccountBalanceSummary,
  type BusinessCashClose,
  type Workspace,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  listAccounts,
  listBusinessCashCloses,
  listV2Transactions,
  recordBusinessCashClose,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

function formatRp(amount: number): string {
  const prefix = amount < 0 ? "-Rp " : "Rp ";
  return `${prefix}${Math.abs(Math.round(amount)).toLocaleString("id-ID")}`;
}

export interface BusinessCashCloseModalProps {
  visible: boolean;
  businessWorkspace: Workspace;
  onClose: () => void;
  onSaved: () => void;
}

export function BusinessCashCloseModal({
  visible,
  businessWorkspace,
  onClose,
  onSaved,
}: BusinessCashCloseModalProps) {
  const [accountBalances, setAccountBalances] = useState<AccountBalanceSummary[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [actualInput, setActualInput] = useState("");
  const [autoAdjust, setAutoAdjust] = useState(true);
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<BusinessCashClose[]>([]);
  const [saving, setSaving] = useState(false);

  const today = new Date().toISOString().slice(0, 10);

  const loadData = useCallback(async () => {
    const [accounts, postedTxs, closes] = await Promise.all([
      listAccounts(businessWorkspace.id, false),
      listV2Transactions({ workspaceId: businessWorkspace.id, status: "posted" }),
      listBusinessCashCloses(businessWorkspace.id),
    ]);
    const balances = calculateAccountBalances(accounts, postedTxs);
    setAccountBalances(balances);
    setHistory(closes);
    if (balances.length > 0) {
      const defaultAcc = balances.find((b) => b.account.id === selectedAccountId) ?? balances[0]!;
      setSelectedAccountId(defaultAcc.account.id);
      setActualInput(String(defaultAcc.current_balance));
    }
  }, [businessWorkspace.id, selectedAccountId]);

  useEffect(() => {
    if (visible) {
      loadData();
      setNote("");
    }
  }, [visible, loadData]);

  const selectedBalance =
    accountBalances.find((b) => b.account.id === selectedAccountId) ?? accountBalances[0] ?? null;
  const expectedVal = selectedBalance?.current_balance ?? 0;
  const parsedActual = Number(actualInput.replace(/[^\d-]/g, ""));
  const actualVal = Number.isFinite(parsedActual) ? parsedActual : expectedVal;
  const diff = calculateCashDiscrepancy(expectedVal, actualVal);

  const handleSelectAccount = (accSummary: AccountBalanceSummary) => {
    setSelectedAccountId(accSummary.account.id);
    setActualInput(String(accSummary.current_balance));
  };

  const handleSubmit = async () => {
    if (!selectedBalance) {
      Alert.alert("Akun Tidak Tersedia", "Buat akun kas usaha terlebih dahulu.");
      return;
    }
    if (!Number.isFinite(parsedActual)) {
      Alert.alert("Nominal Invalid", "Masukkan saldo fisik/aktual yang valid.");
      return;
    }

    setSaving(true);
    try {
      await recordBusinessCashClose({
        workspaceId: businessWorkspace.id,
        accountId: selectedBalance.account.id,
        closeDate: today,
        actualBalance: actualVal,
        autoAdjustDiscrepancy: autoAdjust,
        note,
      });
      await loadData();
      onSaved();
      Alert.alert(
        "Tutup Kasir Tersimpan",
        diff.discrepancy === 0
          ? "Saldo sistem & fisik cocok."
          : `Selisih ${formatRp(diff.discrepancy)} ${autoAdjust ? "telah disesuaikan otomatis." : "dicatat tanpa penyesuaian saldo."}`
      );
    } catch (err) {
      Alert.alert("Gagal Menyimpan", err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setSaving(false);
    }
  };

  const accNameById = new Map(accountBalances.map((b) => [b.account.id, b.account.name]));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Tutup Kasir & Rekonsiliasi</Text>
              <Text style={styles.sub}>{businessWorkspace.name} • {today}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>Tutup</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ marginTop: 10 }}
          >
            <Text style={styles.label}>Pilih Akun Kas / QRIS / Bank</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.chipRow}>
                {accountBalances.map((b) => (
                  <TouchableOpacity
                    key={b.account.id}
                    style={[
                      styles.chip,
                      selectedAccountId === b.account.id && styles.chipActive,
                    ]}
                    onPress={() => handleSelectAccount(b)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selectedAccountId === b.account.id && styles.chipTextActive,
                      ]}
                    >
                      {b.account.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            <View style={styles.balanceBox}>
              <View style={styles.headerRow}>
                <Text style={styles.sub}>Saldo Tercatat di Sistem</Text>
                <Text style={styles.expectedVal}>{formatRp(expectedVal)}</Text>
              </View>

              <Text style={styles.label}>Saldo Fisik / Settlement Aktual (Rp)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={actualInput}
                onChangeText={(txt) => setActualInput(txt.replace(/[^\d-]/g, ""))}
                placeholder="0"
                placeholderTextColor="#94A3B8"
              />

              <View style={[styles.headerRow, { marginTop: 8 }]}>
                <Text style={styles.sub}>Selisih Rekonsiliasi</Text>
                <Text
                  style={[
                    styles.diffVal,
                    {
                      color:
                        diff.status === "matched"
                          ? "#15803D"
                          : diff.status === "surplus"
                          ? "#0F766E"
                          : "#DC2626",
                    },
                  ]}
                >
                  {diff.status === "matched"
                    ? "Cocok (Rp 0)"
                    : diff.status === "surplus"
                    ? `Lebih +${formatRp(diff.discrepancy)}`
                    : `Kurang ${formatRp(diff.discrepancy)}`}
                </Text>
              </View>

              {diff.discrepancy !== 0 && (
                <View style={[styles.headerRow, { marginTop: 10 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.toggleTitle}>Sesuaikan Saldo Sistem Otomatis</Text>
                    <Text style={styles.sub}>
                      Buat transaksi penyesuaian Selisih Kasir agar saldo akurat
                    </Text>
                  </View>
                  <Switch value={autoAdjust} onValueChange={setAutoAdjust} />
                </View>
              )}

              <Text style={styles.label}>Catatan Tutup Kasir</Text>
              <TextInput
                style={styles.input}
                value={note}
                onChangeText={setNote}
                placeholder="Contoh: Tutup shift malam / settlement QRIS"
                placeholderTextColor="#94A3B8"
              />

              <TouchableOpacity
                style={[styles.primaryBtn, saving && { opacity: 0.6 }]}
                onPress={handleSubmit}
                disabled={saving}
              >
                <Text style={styles.primaryBtnText}>
                  {saving ? "Menyimpan..." : "Simpan Tutup Kasir"}
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.label, { marginTop: 14 }]}>Riwayat Tutup Kasir Terakhir</Text>
            {history.length === 0 ? (
              <Text style={styles.emptyText}>Belum ada riwayat tutup kasir.</Text>
            ) : (
              history.map((item) => (
                <View key={item.id} style={styles.historyCard}>
                  <View style={styles.headerRow}>
                    <Text style={styles.historyTitle}>
                      {item.close_date} • {accNameById.get(item.account_id) ?? "Akun"}
                    </Text>
                    <Text
                      style={[
                        styles.historyDiff,
                        {
                          color:
                            item.discrepancy === 0
                              ? "#15803D"
                              : item.discrepancy > 0
                              ? "#0F766E"
                              : "#DC2626",
                        },
                      ]}
                    >
                      {item.discrepancy === 0
                        ? "Cocok"
                        : item.discrepancy > 0
                        ? `+${formatRp(item.discrepancy)}`
                        : formatRp(item.discrepancy)}
                    </Text>
                  </View>
                  <Text style={styles.sub}>
                    Sistem: {formatRp(item.expected_balance)} → Aktual: {formatRp(item.actual_balance)}
                    {item.note ? ` • ${item.note}` : ""}
                  </Text>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </KeyboardAwareModalView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "flex-end",
  },
  card: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: "90%",
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  sub: { fontSize: 11, color: colors.muted, marginTop: 2 },
  closeBtn: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: "#F1F5F9", borderRadius: 8 },
  closeText: { fontSize: 12, fontWeight: "600", color: colors.text },
  label: { fontSize: 12, fontWeight: "600", color: colors.text, marginTop: 8, marginBottom: 6 },
  chipRow: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.text },
  chipTextActive: { color: colors.white },
  balanceBox: {
    marginTop: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
  },
  expectedVal: { fontSize: 14, fontWeight: "700", color: colors.text },
  diffVal: { fontSize: 13, fontWeight: "700" },
  toggleTitle: { fontSize: 12, fontWeight: "600", color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.white,
  },
  primaryBtn: {
    marginTop: 12,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  primaryBtnText: { fontSize: 13, fontWeight: "700", color: colors.white },
  emptyText: { textAlign: "center", color: colors.muted, fontSize: 12, paddingVertical: 18 },
  historyCard: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
    backgroundColor: colors.white,
  },
  historyTitle: { fontSize: 12, fontWeight: "700", color: colors.text },
  historyDiff: { fontSize: 12, fontWeight: "700" },
});
