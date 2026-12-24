import {
  calculateBusinessInvoiceSummary,
  getInvoiceRemainingAmount,
  isInvoiceOverdue,
  type Account,
  type BusinessInvoice,
  type BusinessInvoiceKind,
  type V2Category,
  type Workspace,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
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
  listAccounts,
  listBusinessInvoices,
  listV2Categories,
  saveBusinessInvoice,
  settleBusinessInvoice,
  softDeleteBusinessInvoice,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export interface BusinessInvoicesModalProps {
  visible: boolean;
  businessWorkspace: Workspace;
  onClose: () => void;
  onChanged: () => void;
}

export function BusinessInvoicesModal({
  visible,
  businessWorkspace,
  onClose,
  onChanged,
}: BusinessInvoicesModalProps) {
  const [invoices, setInvoices] = useState<BusinessInvoice[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<V2Category[]>([]);
  const [filterKind, setFilterKind] = useState<"all" | BusinessInvoiceKind>("all");

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [kind, setKind] = useState<BusinessInvoiceKind>("receivable");
  const [counterparty, setCounterparty] = useState("");
  const [totalInput, setTotalInput] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");

  // Settlement form
  const [settlingInv, setSettlingInv] = useState<BusinessInvoice | null>(null);
  const [settleAmount, setSettleAmount] = useState("");
  const [settleAccountId, setSettleAccountId] = useState("");
  const [settleCategoryId, setSettleCategoryId] = useState("");
  const [saving, setSaving] = useState(false);

  const today = new Date().toISOString().slice(0, 10);

  const loadData = useCallback(async () => {
    const [invRows, accRows, catRows] = await Promise.all([
      listBusinessInvoices(businessWorkspace.id),
      listAccounts(businessWorkspace.id, false),
      listV2Categories(businessWorkspace.id, false),
    ]);
    setInvoices(invRows);
    setAccounts(accRows);
    setCategories(catRows);
    if (accRows.length > 0) setSettleAccountId((prev) => prev || accRows[0]!.id);
  }, [businessWorkspace.id]);

  useEffect(() => {
    if (visible) {
      loadData();
      setDueDate((prev) => prev || new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10));
    }
  }, [visible, loadData]);

  const summary = calculateBusinessInvoiceSummary(invoices, today);
  const filteredInvoices = invoices.filter(
    (inv) => filterKind === "all" || inv.kind === filterKind
  );

  const handleCreate = async () => {
    const amount = Number(totalInput.replace(/[^\d]/g, ""));
    if (!counterparty.trim() || !Number.isFinite(amount) || amount <= 0) {
      Alert.alert("Data Belum Lengkap", "Isi nama pelanggan/supplier dan nominal > 0.");
      return;
    }
    setSaving(true);
    try {
      await saveBusinessInvoice({
        workspaceId: businessWorkspace.id,
        kind,
        counterpartyName: counterparty,
        totalAmount: amount,
        issueDate: today,
        dueDate: dueDate.trim() || today,
        note,
      });
      setCounterparty("");
      setTotalInput("");
      setNote("");
      setShowCreate(false);
      await loadData();
      onChanged();
    } catch (err) {
      Alert.alert("Gagal Menyimpan", err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setSaving(false);
    }
  };

  const openSettle = (inv: BusinessInvoice) => {
    const rem = getInvoiceRemainingAmount(inv);
    setSettlingInv(inv);
    setSettleAmount(String(rem));
    const targetCatType = inv.kind === "receivable" ? "income" : "expense";
    const matchingCats = categories.filter((c) => c.type === targetCatType);
    if (matchingCats.length > 0) {
      setSettleCategoryId(matchingCats[0]!.id);
    }
    if (accounts.length > 0 && !settleAccountId) {
      setSettleAccountId(accounts[0]!.id);
    }
  };

  const handleSettle = async () => {
    if (!settlingInv) return;
    const payAmount = Number(settleAmount.replace(/[^\d]/g, ""));
    if (!Number.isFinite(payAmount) || payAmount <= 0 || !settleAccountId || !settleCategoryId) {
      Alert.alert("Data Belum Lengkap", "Pilih akun, kategori, dan nominal pembayaran > 0.");
      return;
    }
    setSaving(true);
    try {
      await settleBusinessInvoice({
        invoiceId: settlingInv.id,
        accountId: settleAccountId,
        categoryId: settleCategoryId,
        amount: payAmount,
        settlementDate: today,
      });
      setSettlingInv(null);
      await loadData();
      onChanged();
    } catch (err) {
      Alert.alert("Gagal Melunasi", err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (inv: BusinessInvoice) => {
    Alert.alert(
      "Hapus Tagihan",
      `Hapus catatan ${inv.kind === "receivable" ? "Piutang" : "Hutang"} "${inv.counterparty_name}"?`,
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Hapus",
          style: "destructive",
          onPress: async () => {
            await softDeleteBusinessInvoice(inv.id);
            await loadData();
            onChanged();
          },
        },
      ]
    );
  };

  const settleCategories = settlingInv
    ? categories.filter((c) => c.type === (settlingInv.kind === "receivable" ? "income" : "expense"))
    : [];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Piutang & Hutang Usaha</Text>
              <Text style={styles.sub}>{businessWorkspace.name} • Tempo & Pelunasan</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>Tutup</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.summaryRow}>
            <View style={[styles.summaryBox, { backgroundColor: "#ECFDF5" }]}>
              <Text style={styles.summaryLabel}>Piutang (Tagihan Masuk)</Text>
              <Text style={[styles.summaryVal, { color: "#15803D" }]}>
                {formatRp(summary.total_receivable_outstanding)}
              </Text>
              {summary.overdue_receivable_count > 0 && (
                <Text style={styles.overdueTag}>{summary.overdue_receivable_count} jatuh tempo</Text>
              )}
            </View>
            <View style={[styles.summaryBox, { backgroundColor: "#FEF2F2" }]}>
              <Text style={styles.summaryLabel}>Hutang (Kewajiban Bayar)</Text>
              <Text style={[styles.summaryVal, { color: "#DC2626" }]}>
                {formatRp(summary.total_payable_outstanding)}
              </Text>
              {summary.overdue_payable_count > 0 && (
                <Text style={styles.overdueTag}>{summary.overdue_payable_count} jatuh tempo</Text>
              )}
            </View>
          </View>

          <View style={styles.filterRow}>
            {(["all", "receivable", "payable"] as const).map((k) => (
              <TouchableOpacity
                key={k}
                style={[styles.filterChip, filterKind === k && styles.filterChipActive]}
                onPress={() => setFilterKind(k)}
              >
                <Text style={[styles.filterText, filterKind === k && styles.filterTextActive]}>
                  {k === "all" ? "Semua" : k === "receivable" ? "Piutang" : "Hutang"}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={styles.addBtn}
              onPress={() => setShowCreate((v) => !v)}
            >
              <Text style={styles.addBtnText}>{showCreate ? "Tutup Form" : "+ Catat Tempo"}</Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ marginTop: 8 }}
          >
            {showCreate && (
              <View style={styles.formBox}>
                <View style={styles.filterRow}>
                  <TouchableOpacity
                    style={[styles.filterChip, kind === "receivable" && styles.filterChipActive]}
                    onPress={() => setKind("receivable")}
                  >
                    <Text style={[styles.filterText, kind === "receivable" && styles.filterTextActive]}>
                      Piutang (Pelanggan)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.filterChip, kind === "payable" && styles.filterChipActive]}
                    onPress={() => setKind("payable")}
                  >
                    <Text style={[styles.filterText, kind === "payable" && styles.filterTextActive]}>
                      Hutang (Supplier)
                    </Text>
                  </TouchableOpacity>
                </View>

                <TextInput
                  style={styles.input}
                  value={counterparty}
                  onChangeText={setCounterparty}
                  placeholder={kind === "receivable" ? "Nama Pelanggan" : "Nama Supplier"}
                  placeholderTextColor="#94A3B8"
                />
                <TextInput
                  style={styles.input}
                  keyboardType="numeric"
                  value={totalInput}
                  onChangeText={(txt) => setTotalInput(txt.replace(/[^\d]/g, ""))}
                  placeholder="Nominal Tagihan (Rp)"
                  placeholderTextColor="#94A3B8"
                />
                <TextInput
                  style={styles.input}
                  value={dueDate}
                  onChangeText={setDueDate}
                  placeholder="Jatuh Tempo (YYYY-MM-DD)"
                  placeholderTextColor="#94A3B8"
                />
                <TextInput
                  style={styles.input}
                  value={note}
                  onChangeText={setNote}
                  placeholder="Catatan / No. Invoice (opsional)"
                  placeholderTextColor="#94A3B8"
                />
                <TouchableOpacity
                  style={[styles.primaryBtn, saving && { opacity: 0.6 }]}
                  onPress={handleCreate}
                  disabled={saving}
                >
                  <Text style={styles.primaryBtnText}>
                    {saving ? "Menyimpan..." : "Simpan Tagihan"}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {settlingInv && (
              <View style={[styles.formBox, { borderColor: colors.primary, backgroundColor: "#F0F9FF" }]}>
                <Text style={styles.formTitle}>
                  Pelunasan {settlingInv.kind === "receivable" ? "Piutang" : "Hutang"} — {settlingInv.counterparty_name}
                </Text>
                <Text style={styles.sub}>
                  Sisa tagihan: {formatRp(getInvoiceRemainingAmount(settlingInv))}
                </Text>
                <TextInput
                  style={styles.input}
                  keyboardType="numeric"
                  value={settleAmount}
                  onChangeText={(txt) => setSettleAmount(txt.replace(/[^\d]/g, ""))}
                  placeholder="Nominal Pembayaran (Rp)"
                  placeholderTextColor="#94A3B8"
                />
                <Text style={styles.smallLabel}>Akun Kas / Bank</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.filterRow}>
                    {accounts.map((acc) => (
                      <TouchableOpacity
                        key={acc.id}
                        style={[styles.filterChip, settleAccountId === acc.id && styles.filterChipActive]}
                        onPress={() => setSettleAccountId(acc.id)}
                      >
                        <Text
                          style={[
                            styles.filterText,
                            settleAccountId === acc.id && styles.filterTextActive,
                          ]}
                        >
                          {acc.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
                <Text style={styles.smallLabel}>Kategori Pencatatan</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.filterRow}>
                    {settleCategories.map((cat) => (
                      <TouchableOpacity
                        key={cat.id}
                        style={[styles.filterChip, settleCategoryId === cat.id && styles.filterChipActive]}
                        onPress={() => setSettleCategoryId(cat.id)}
                      >
                        <Text
                          style={[
                            styles.filterText,
                            settleCategoryId === cat.id && styles.filterTextActive,
                          ]}
                        >
                          {cat.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
                <View style={[styles.filterRow, { marginTop: 10 }]}>
                  <TouchableOpacity
                    style={[styles.filterChip, { flex: 1, alignItems: "center" }]}
                    onPress={() => setSettlingInv(null)}
                  >
                    <Text style={styles.filterText}>Batal</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryBtn, { flex: 1, marginTop: 0 }]}
                    onPress={handleSettle}
                    disabled={saving}
                  >
                    <Text style={styles.primaryBtnText}>
                      {saving ? "Memproses..." : "Catat Pembayaran"}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {filteredInvoices.length === 0 ? (
              <Text style={styles.emptyText}>Belum ada catatan piutang atau hutang.</Text>
            ) : (
              filteredInvoices.map((inv) => {
                const rem = getInvoiceRemainingAmount(inv);
                const overdue = isInvoiceOverdue(inv, today);
                return (
                  <View key={inv.id} style={styles.itemCard}>
                    <View style={styles.headerRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemTitle}>
                          {inv.kind === "receivable" ? "Piutang" : "Hutang"} • {inv.counterparty_name}
                        </Text>
                        <Text style={styles.itemSub}>
                          Jatuh tempo: {inv.due_date}
                          {overdue ? " (TERLAMBAT)" : ""}
                          {inv.note ? ` • ${inv.note}` : ""}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.itemAmount,
                          { color: inv.kind === "receivable" ? "#15803D" : "#DC2626" },
                        ]}
                      >
                        {formatRp(inv.total_amount)}
                      </Text>
                    </View>
                    <View style={[styles.headerRow, { marginTop: 6 }]}>
                      <Text style={styles.itemSub}>
                        Terbayar: {formatRp(inv.paid_amount)} • Sisa: {formatRp(rem)}
                      </Text>
                      <View style={styles.filterRow}>
                        {rem > 0 && (
                          <TouchableOpacity
                            style={styles.settleBtn}
                            onPress={() => openSettle(inv)}
                          >
                            <Text style={styles.settleBtnText}>Bayar / Lunas</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.delBtn}
                          onPress={() => handleDelete(inv)}
                        >
                          <Text style={styles.delBtnText}>Hapus</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </View>
                );
              })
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
  sub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  closeBtn: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: "#F1F5F9", borderRadius: 8 },
  closeText: { fontSize: 12, fontWeight: "600", color: colors.text },
  summaryRow: { flexDirection: "row", gap: 8, marginTop: 12 },
  summaryBox: { flex: 1, padding: 10, borderRadius: 10 },
  summaryLabel: { fontSize: 11, color: colors.muted },
  summaryVal: { fontSize: 14, fontWeight: "700", marginTop: 2 },
  overdueTag: { fontSize: 10, fontWeight: "700", color: "#B91C1C", marginTop: 2 },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { fontSize: 12, fontWeight: "600", color: colors.text },
  filterTextActive: { color: colors.white },
  addBtn: {
    marginLeft: "auto",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.primary,
  },
  addBtnText: { fontSize: 12, fontWeight: "700", color: colors.white },
  formBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
    marginBottom: 10,
    gap: 8,
  },
  formTitle: { fontSize: 13, fontWeight: "700", color: colors.text },
  smallLabel: { fontSize: 11, fontWeight: "600", color: colors.text, marginTop: 4 },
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
    marginTop: 4,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  primaryBtnText: { fontSize: 13, fontWeight: "700", color: colors.white },
  emptyText: { textAlign: "center", color: colors.muted, fontSize: 13, paddingVertical: 24 },
  itemCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
    backgroundColor: colors.white,
  },
  itemTitle: { fontSize: 13, fontWeight: "700", color: colors.text },
  itemSub: { fontSize: 11, color: colors.muted, marginTop: 2 },
  itemAmount: { fontSize: 13, fontWeight: "700" },
  settleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: "#0F766E",
  },
  settleBtnText: { fontSize: 11, fontWeight: "700", color: colors.white },
  delBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: "#FEE2E2",
  },
  delBtnText: { fontSize: 11, fontWeight: "600", color: "#B91C1C" },
});
