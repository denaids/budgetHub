import {
  calculateSavingsGoalMetrics,
  type Account,
  type SavingsGoalDueStatus,
} from "@budget-hub/shared";
import React, { useMemo, useState } from "react";
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  saveSavingsGoal,
  softDeleteSavingsGoal,
  updateSavingsGoalBalance,
  type SavingsGoalRich,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

function addMonthsIso(monthsToAdd: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + monthsToAdd);
  return d.toISOString().slice(0, 10);
}

function getDueBadgeStyle(status: SavingsGoalDueStatus): {
  label: string;
  bg: string;
  fg: string;
} {
  switch (status) {
    case "completed":
      return { label: "Tercapai", bg: "#DCFCE7", fg: "#15803D" };
    case "overdue":
      return { label: "Jatuh Tempo Terlewat", bg: "#FEE2E2", fg: "#B91C1C" };
    case "due_soon":
      return { label: "Segera Jatuh Tempo", bg: "#FEF3C7", fg: "#B45309" };
    case "on_track":
      return { label: "Aktif", bg: "#EFF6FF", fg: "#1D4ED8" };
    case "no_due_date":
    default:
      return { label: "Tanpa Due Date", bg: "#F1F5F9", fg: "#475569" };
  }
}

type BalanceEditMode = "set" | "add" | "subtract";

export interface SavingsGoalSectionProps {
  workspaceId: string;
  goals: SavingsGoalRich[];
  accounts: Account[];
  onRealizeTransfer?: (goalId: string) => void;
  onChanged: () => void;
}

export function SavingsGoalSection({
  workspaceId,
  goals,
  accounts,
  onRealizeTransfer,
  onChanged,
}: SavingsGoalSectionProps) {
  // Create / Edit Target Modal state
  const [goalModalVisible, setGoalModalVisible] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoalRich | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [targetAmountInput, setTargetAmountInput] = useState("");
  const [currentAmountInput, setCurrentAmountInput] = useState("0");
  const [targetDateInput, setTargetDateInput] = useState("");
  const [linkedAccountId, setLinkedAccountId] = useState<string | null>(null);
  const [savingGoal, setSavingGoal] = useState(false);

  // Edit Saldo Tabungan Modal state
  const [balanceModalGoal, setBalanceModalGoal] = useState<SavingsGoalRich | null>(null);
  const [balanceMode, setBalanceMode] = useState<BalanceEditMode>("set");
  const [balanceAmountInput, setBalanceAmountInput] = useState("");
  const [savingBalance, setSavingBalance] = useState(false);

  const totals = useMemo(() => {
    let saved = 0;
    let target = 0;
    for (const g of goals) {
      saved += g.current_amount;
      target += g.target_amount;
    }
    return { saved, target };
  }, [goals]);

  const openCreateModal = () => {
    setEditingGoal(null);
    setNameInput("");
    setTargetAmountInput("");
    setCurrentAmountInput("0");
    setTargetDateInput("");
    setLinkedAccountId(null);
    setGoalModalVisible(true);
  };

  const openEditGoalModal = (goal: SavingsGoalRich) => {
    setEditingGoal(goal);
    setNameInput(goal.name);
    setTargetAmountInput(String(goal.target_amount));
    setCurrentAmountInput(String(goal.current_amount));
    setTargetDateInput(goal.target_date ?? "");
    setLinkedAccountId(goal.linked_account_id);
    setGoalModalVisible(true);
  };

  const openBalanceModal = (goal: SavingsGoalRich) => {
    setBalanceModalGoal(goal);
    setBalanceMode("set");
    setBalanceAmountInput(String(goal.current_amount));
  };

  const handleSaveGoal = async () => {
    const cleanName = nameInput.trim();
    const targetAmt = Number(targetAmountInput.replace(/[^\d]/g, "")) || 0;
    const currentAmt = Number(currentAmountInput.replace(/[^\d]/g, "")) || 0;
    const cleanDue = targetDateInput.trim();

    if (!cleanName) {
      Alert.alert("Nama Wajib Diisi", "Masukkan nama target tabungan.");
      return;
    }
    if (targetAmt <= 0) {
      Alert.alert("Target Tidak Valid", "Masukkan nominal target tabungan lebih dari 0.");
      return;
    }
    if (cleanDue && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDue)) {
      Alert.alert(
        "Format Tanggal Salah",
        "Masukkan tanggal jatuh tempo dengan format YYYY-MM-DD (contoh: 2027-12-31) atau kosongkan."
      );
      return;
    }

    setSavingGoal(true);
    try {
      await saveSavingsGoal({
        id: editingGoal?.id,
        workspaceId,
        name: cleanName,
        targetAmount: targetAmt,
        currentAmount: currentAmt,
        targetDate: cleanDue || null,
        linkedAccountId,
      });
      setGoalModalVisible(false);
      onChanged();
    } catch (err) {
      Alert.alert("Gagal Menyimpan", err instanceof Error ? err.message : "Error");
    } finally {
      setSavingGoal(false);
    }
  };

  const previewNextBalance = useMemo(() => {
    if (!balanceModalGoal) return 0;
    const val = Number(balanceAmountInput.replace(/[^\d]/g, "")) || 0;
    if (balanceMode === "set") return val;
    if (balanceMode === "add") return balanceModalGoal.current_amount + val;
    return Math.max(0, balanceModalGoal.current_amount - val);
  }, [balanceModalGoal, balanceMode, balanceAmountInput]);

  const handleSaveBalance = async () => {
    if (!balanceModalGoal) return;
    const rawVal = Number(balanceAmountInput.replace(/[^\d]/g, ""));
    if (Number.isNaN(rawVal) || (balanceMode !== "set" && rawVal <= 0)) {
      Alert.alert("Nominal Tidak Valid", "Masukkan nominal Rupiah yang valid.");
      return;
    }
    if (balanceMode === "subtract" && rawVal > balanceModalGoal.current_amount) {
      Alert.alert(
        "Melebihi Saldo",
        "Nominal pengurangan tidak boleh melebihi saldo tabungan saat ini."
      );
      return;
    }

    setSavingBalance(true);
    try {
      await updateSavingsGoalBalance({
        workspaceId,
        goalId: balanceModalGoal.id,
        mode: balanceMode,
        amount: rawVal,
      });
      setBalanceModalGoal(null);
      onChanged();
    } catch (err) {
      Alert.alert("Gagal Memperbarui Saldo", err instanceof Error ? err.message : "Error");
    } finally {
      setSavingBalance(false);
    }
  };

  const handleConfirmDelete = (goal: SavingsGoalRich) => {
    Alert.alert(
      "Hapus Target Tabungan",
      `Hapus target "${goal.name}" (Saldo tercatat: ${formatRp(goal.current_amount)})?`,
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Hapus",
          style: "destructive",
          onPress: async () => {
            await softDeleteSavingsGoal(workspaceId, goal.id);
            onChanged();
          },
        },
      ]
    );
  };

  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardTitle}>Manajemen Target Tabungan</Text>
          {goals.length > 0 && (
            <Text style={styles.summarySub}>
              Total Saldo: {formatRp(totals.saved)} dari {formatRp(totals.target)}
            </Text>
          )}
        </View>
        <TouchableOpacity style={styles.addBtn} onPress={openCreateModal}>
          <Text style={styles.addBtnText}>+ Target Baru</Text>
        </TouchableOpacity>
      </View>

      {goals.length === 0 ? (
        <Text style={styles.emptyText}>
          Belum ada target tabungan. Buat target (misal Dana Darurat, Pendidikan Anak, atau Liburan) lengkap dengan jatuh tempo (due date).
        </Text>
      ) : (
        goals.map((g) => {
          const metrics = calculateSavingsGoalMetrics(g);
          const badge = getDueBadgeStyle(metrics.due_status);
          const barColor =
            metrics.due_status === "completed"
              ? "#16A34A"
              : metrics.due_status === "overdue"
                ? "#DC2626"
                : metrics.due_status === "due_soon"
                  ? "#D97706"
                  : colors.primary;

          let dueText = "Jatuh Tempo: Tanpa batas waktu";
          if (g.target_date) {
            if (metrics.is_completed) {
              dueText = `Target Tercapai • Due Date: ${g.target_date}`;
            } else if (metrics.days_remaining !== null && metrics.days_remaining < 0) {
              dueText = `Due Date: ${g.target_date} (Terlewat ${Math.abs(metrics.days_remaining)} hari)`;
            } else if (metrics.days_remaining === 0) {
              dueText = `Due Date: Hari ini (${g.target_date})`;
            } else if (metrics.days_remaining !== null) {
              dueText = `Due Date: ${g.target_date} (${metrics.days_remaining} hari lagi)`;
            } else {
              dueText = `Due Date: ${g.target_date}`;
            }
          }

          return (
            <View key={g.id} style={styles.goalCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.goalTitle}>{g.name}</Text>
                <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                  <Text style={[styles.badgeText, { color: badge.fg }]}>
                    {badge.label}
                  </Text>
                </View>
              </View>

              <Text
                style={[
                  styles.dueText,
                  metrics.due_status === "overdue" && { color: "#B91C1C", fontWeight: "700" },
                ]}
              >
                {dueText}
              </Text>

              {g.linked_account_name && (
                <Text style={styles.metaText}>Akun: {g.linked_account_name}</Text>
              )}

              <View style={styles.track}>
                <View
                  style={[
                    styles.fill,
                    {
                      width: `${Math.min(100, Math.max(0, metrics.progress_pct))}%`,
                      backgroundColor: barColor,
                    },
                  ]}
                />
              </View>

              <View style={styles.rowBetween}>
                <Text style={styles.balanceText}>
                  {formatRp(g.current_amount)} / {formatRp(g.target_amount)}
                </Text>
                <Text style={[styles.pctText, { color: barColor }]}>
                  {metrics.progress_pct}%
                </Text>
              </View>

              {!metrics.is_completed && (
                <Text style={styles.metaText}>
                  Kurang {formatRp(metrics.remaining_amount)}
                  {metrics.suggested_monthly_saving
                    ? ` • Rekomendasi nabung ~${formatRp(metrics.suggested_monthly_saving)}/bln`
                    : ""}
                </Text>
              )}

              <View style={styles.actionRow}>
                {onRealizeTransfer && (
                  <TouchableOpacity
                    style={styles.realizeBtn}
                    onPress={() => onRealizeTransfer(g.id)}
                  >
                    <Text style={styles.realizeBtnText}>+ Realisasi Transfer</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.balanceBtn}
                  onPress={() => openBalanceModal(g)}
                >
                  <Text style={styles.balanceBtnText}>Edit Saldo</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.editBtn}
                  onPress={() => openEditGoalModal(g)}
                >
                  <Text style={styles.editBtnText}>Edit Target & Due Date</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.deleteBtn}
                  onPress={() => handleConfirmDelete(g)}
                >
                  <Text style={styles.deleteBtnText}>Hapus</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })
      )}

      {/* Modal 1: Create / Edit Target & Due Date */}
      <Modal
        visible={goalModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setGoalModalVisible(false)}
      >
        <KeyboardAwareModalView style={styles.modalBackdrop}>
          <ScrollView contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>
                {editingGoal ? "Edit Target Tabungan" : "Target Tabungan Baru"}
              </Text>

              <Text style={styles.label}>Nama Target Tabungan</Text>
              <TextInput
                style={styles.input}
                value={nameInput}
                onChangeText={setNameInput}
                placeholder="Contoh: Dana Darurat Keluarga"
                placeholderTextColor="#94A3B8"
              />

              <Text style={styles.label}>Nominal Target (Integer Rupiah)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={targetAmountInput}
                onChangeText={(t) => setTargetAmountInput(t.replace(/[^\d]/g, ""))}
                placeholder="Contoh: 30000000"
                placeholderTextColor="#94A3B8"
              />

              <Text style={styles.label}>Saldo Tabungan Saat Ini (Integer Rupiah)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={currentAmountInput}
                onChangeText={(t) => setCurrentAmountInput(t.replace(/[^\d]/g, ""))}
                placeholder="0"
                placeholderTextColor="#94A3B8"
              />

              <Text style={styles.label}>Tanggal Jatuh Tempo / Due Date (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.input}
                value={targetDateInput}
                onChangeText={setTargetDateInput}
                placeholder="Contoh: 2027-12-31 (Kosongkan jika fleksibel)"
                placeholderTextColor="#94A3B8"
                autoCapitalize="none"
              />
              <View style={styles.presetRow}>
                {[
                  { label: "+3 Bln", val: addMonthsIso(3) },
                  { label: "+6 Bln", val: addMonthsIso(6) },
                  { label: "+1 Thn", val: addMonthsIso(12) },
                  { label: "Reset", val: "" },
                ].map((p) => (
                  <TouchableOpacity
                    key={p.label}
                    style={styles.presetChip}
                    onPress={() => setTargetDateInput(p.val)}
                  >
                    <Text style={styles.presetChipText}>{p.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {accounts.length > 0 && (
                <>
                  <Text style={styles.label}>Akun Penyimpanan Terkait (Opsional)</Text>
                  <View style={styles.presetRow}>
                    <TouchableOpacity
                      style={[
                        styles.presetChip,
                        linkedAccountId === null && styles.presetChipActive,
                      ]}
                      onPress={() => setLinkedAccountId(null)}
                    >
                      <Text
                        style={[
                          styles.presetChipText,
                          linkedAccountId === null && styles.presetChipTextActive,
                        ]}
                      >
                        Tidak Ada
                      </Text>
                    </TouchableOpacity>
                    {accounts.map((acc) => (
                      <TouchableOpacity
                        key={acc.id}
                        style={[
                          styles.presetChip,
                          linkedAccountId === acc.id && styles.presetChipActive,
                        ]}
                        onPress={() => setLinkedAccountId(acc.id)}
                      >
                        <Text
                          style={[
                            styles.presetChipText,
                            linkedAccountId === acc.id && styles.presetChipTextActive,
                          ]}
                        >
                          {acc.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setGoalModalVisible(false)}
                  disabled={savingGoal}
                >
                  <Text style={styles.cancelBtnText}>Batal</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleSaveGoal}
                  disabled={savingGoal}
                >
                  <Text style={styles.primaryBtnText}>
                    {savingGoal ? "Menyimpan..." : "Simpan Target"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAwareModalView>
      </Modal>

      {/* Modal 2: Edit Saldo Tabungan */}
      <Modal
        visible={Boolean(balanceModalGoal)}
        transparent
        animationType="fade"
        onRequestClose={() => setBalanceModalGoal(null)}
      >
        <KeyboardAwareModalView style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              Edit Saldo: {balanceModalGoal?.name ?? ""}
            </Text>
            <Text style={styles.summarySub}>
              Saldo tercatat saat ini:{" "}
              {formatRp(balanceModalGoal?.current_amount ?? 0)} / Target{" "}
              {formatRp(balanceModalGoal?.target_amount ?? 0)}
            </Text>

            <View style={styles.modeRow}>
              {(
                [
                  { key: "set", label: "Atur Saldo" },
                  { key: "add", label: "+ Tambah" },
                  { key: "subtract", label: "- Kurangi" },
                ] as { key: BalanceEditMode; label: string }[]
              ).map((m) => (
                <TouchableOpacity
                  key={m.key}
                  style={[styles.modeChip, balanceMode === m.key && styles.modeChipActive]}
                  onPress={() => {
                    setBalanceMode(m.key);
                    setBalanceAmountInput(
                      m.key === "set"
                        ? String(balanceModalGoal?.current_amount ?? 0)
                        : ""
                    );
                  }}
                >
                  <Text
                    style={[
                      styles.modeChipText,
                      balanceMode === m.key && styles.modeChipTextActive,
                    ]}
                  >
                    {m.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.label}>
              {balanceMode === "set"
                ? "Masukkan Saldo Tabungan Baru (Rp)"
                : balanceMode === "add"
                  ? "Nominal Tambahan Tabungan (Rp)"
                  : "Nominal Pengurangan / Penarikan (Rp)"}
            </Text>
            <TextInput
              style={styles.balanceBigInput}
              keyboardType="numeric"
              value={balanceAmountInput}
              onChangeText={(t) => setBalanceAmountInput(t.replace(/[^\d]/g, ""))}
              placeholder="0"
              placeholderTextColor="#94A3B8"
            />

            {balanceMode !== "set" && (
              <View style={styles.presetRow}>
                {[
                  { label: "100rb", val: 100_000 },
                  { label: "250rb", val: 250_000 },
                  { label: "500rb", val: 500_000 },
                  { label: "1jt", val: 1_000_000 },
                ].map((q) => (
                  <TouchableOpacity
                    key={q.label}
                    style={styles.presetChip}
                    onPress={() => setBalanceAmountInput(String(q.val))}
                  >
                    <Text style={styles.presetChipText}>{q.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <View style={styles.previewBox}>
              <Text style={styles.previewLabel}>Pratinjau Saldo Setelah Disimpan:</Text>
              <Text style={styles.previewVal}>{formatRp(previewNextBalance)}</Text>
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setBalanceModalGoal(null)}
                disabled={savingBalance}
              >
                <Text style={styles.cancelBtnText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleSaveBalance}
                disabled={savingBalance}
              >
                <Text style={styles.primaryBtnText}>
                  {savingBalance ? "Menyimpan..." : "Simpan Saldo"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAwareModalView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  summarySub: { fontSize: 11, color: colors.muted, marginTop: 2 },
  addBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  addBtnText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  emptyText: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  goalCard: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  goalTitle: { flex: 1, fontSize: 14, fontWeight: "700", color: colors.text },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 10, fontWeight: "700" },
  dueText: { fontSize: 11, color: "#334155", fontWeight: "600" },
  metaText: { fontSize: 11, color: colors.muted },
  track: {
    height: 8,
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    overflow: "hidden",
    marginTop: 2,
  },
  fill: { height: "100%", borderRadius: 999 },
  balanceText: { fontSize: 13, fontWeight: "700", color: colors.text },
  pctText: { fontSize: 12, fontWeight: "700" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  realizeBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  realizeBtnText: { fontSize: 11, fontWeight: "700", color: colors.white },
  balanceBtn: {
    backgroundColor: "#DCFCE7",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  balanceBtnText: { fontSize: 11, fontWeight: "700", color: "#15803D" },
  editBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  editBtnText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  deleteBtn: {
    backgroundColor: "#FEE2E2",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  deleteBtnText: { fontSize: 11, fontWeight: "700", color: "#B91C1C" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.55)",
    justifyContent: "center",
    padding: 18,
  },
  modalScroll: { flexGrow: 1, justifyContent: "center" },
  modalCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  modalTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  label: { fontSize: 12, fontWeight: "600", color: colors.text, marginTop: 2 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.background,
  },
  balanceBigInput: {
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 20,
    fontWeight: "700",
    color: colors.text,
    backgroundColor: colors.background,
  },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  presetChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  presetChipText: { fontSize: 11, fontWeight: "600", color: colors.text },
  presetChipTextActive: { color: colors.white },
  modeRow: { flexDirection: "row", gap: 6 },
  modeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    backgroundColor: colors.background,
  },
  modeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  modeChipText: { fontSize: 12, fontWeight: "700", color: colors.muted },
  modeChipTextActive: { color: colors.white },
  previewBox: {
    backgroundColor: colors.surface,
    padding: 10,
    borderRadius: 9,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  previewLabel: { fontSize: 12, color: colors.text, fontWeight: "600" },
  previewVal: { fontSize: 14, color: colors.primary, fontWeight: "700" },
  modalActions: { flexDirection: "row", gap: 8, marginTop: 4 },
  cancelBtn: {
    flex: 1,
    backgroundColor: colors.border,
    paddingVertical: 11,
    borderRadius: 9,
    alignItems: "center",
  },
  cancelBtnText: { fontSize: 13, fontWeight: "700", color: colors.text },
  primaryBtn: {
    flex: 1.5,
    backgroundColor: colors.primary,
    paddingVertical: 11,
    borderRadius: 9,
    alignItems: "center",
  },
  primaryBtnText: { fontSize: 13, fontWeight: "700", color: colors.white },
});
