import type {
  Account,
  V2Category,
  WorkspaceMember,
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
  FAMILY_WORKSPACE_ID,
  PERSONAL_WORKSPACE_ID,
  contributePersonalToFamily,
  ensureFamilyReimbursementAccount,
  listAccounts,
  listV2Categories,
  listWorkspaceMembers,
  sharePersonalTransactionToFamily,
  type V2TransactionRich,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

// ---------------------------------------------------------------------------
// Modal 1: Setor / Kontribusi Dana Pribadi -> Kas Keluarga (1 Langkah Atomik)
// ---------------------------------------------------------------------------

export interface ContributeToFamilyModalProps {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function ContributeToFamilyModal({
  visible,
  onClose,
  onSaved,
}: ContributeToFamilyModalProps) {
  const [personalAccounts, setPersonalAccounts] = useState<Account[]>([]);
  const [familyAccounts, setFamilyAccounts] = useState<Account[]>([]);
  const [familyMembers, setFamilyMembers] = useState<WorkspaceMember[]>([]);

  const [amountInput, setAmountInput] = useState("");
  const [personalAccId, setPersonalAccId] = useState("");
  const [familyAccId, setFamilyAccId] = useState("");
  const [payerUserId, setPayerUserId] = useState<string | null>(null);
  const [contributorName, setContributorName] = useState("");
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("Iuran Bulanan Keluarga");
  const [saving, setSaving] = useState(false);

  const loadOptions = useCallback(async () => {
    const [pAccs, fAccs, fMembers] = await Promise.all([
      listAccounts(PERSONAL_WORKSPACE_ID, false),
      listAccounts(FAMILY_WORKSPACE_ID, false),
      listWorkspaceMembers(FAMILY_WORKSPACE_ID),
    ]);
    setPersonalAccounts(pAccs);
    setFamilyAccounts(fAccs);
    setFamilyMembers(fMembers);

    setPersonalAccId((prev) =>
      pAccs.some((a) => a.id === prev) ? prev : (pAccs[0]?.id ?? "")
    );
    setFamilyAccId((prev) =>
      fAccs.some((a) => a.id === prev) ? prev : (fAccs[0]?.id ?? "")
    );
    if (fMembers[0]) {
      setPayerUserId(fMembers[0].user_id);
      setContributorName(fMembers[0].display_name || "Saya");
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setAmountInput("");
      setTxDate(new Date().toISOString().slice(0, 10));
      loadOptions();
    }
  }, [visible, loadOptions]);

  const handleSubmit = async () => {
    const amt = Number(amountInput.replace(/[^\d]/g, "")) || 0;
    if (amt <= 0) {
      Alert.alert("Nominal Wajib Diisi", "Masukkan nominal setoran > 0.");
      return;
    }
    if (!personalAccId || !familyAccId) {
      Alert.alert("Pilih Akun", "Pilih akun sumber Pribadi dan akun tujuan Keluarga.");
      return;
    }

    setSaving(true);
    try {
      await contributePersonalToFamily({
        personalAccountId: personalAccId,
        familyAccountId: familyAccId,
        amount: amt,
        transactionDate: txDate,
        contributorName,
        payerUserId,
        note,
      });
      onSaved();
      onClose();
    } catch (err) {
      Alert.alert("Gagal Menyimpan", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={styles.backdrop}>
        <ScrollView contentContainerStyle={styles.scrollWrap} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Text style={styles.title}>Setor Dana Pribadi → Kas Keluarga</Text>
            <View style={styles.privacyBox}>
              <Text style={styles.privacyText}>
                Privasi Terjaga: Saldo & nama rekening Pribadi Anda hanya berkurang secara lokal di HP ini (tidak pernah dikirim ke Sheet). Workspace Keluarga hanya menerima catatan pemasukan iuran.
              </Text>
            </View>

            <Text style={styles.label}>Nominal Setoran (Integer Rupiah)</Text>
            <TextInput
              style={styles.bigInput}
              keyboardType="numeric"
              value={amountInput}
              onChangeText={(t) => setAmountInput(t.replace(/[^\d]/g, ""))}
              placeholder="0"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.label}>Dari Akun Pribadi (Lokal)</Text>
            <View style={styles.chipWrap}>
              {personalAccounts.map((a) => (
                <TouchableOpacity
                  key={a.id}
                  style={[styles.chip, personalAccId === a.id && styles.chipActive]}
                  onPress={() => setPersonalAccId(a.id)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      personalAccId === a.id && styles.chipTextActive,
                    ]}
                  >
                    {a.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.label}>Ke Akun Kas Keluarga (Tersinkron)</Text>
            <View style={styles.chipWrap}>
              {familyAccounts.map((a) => (
                <TouchableOpacity
                  key={a.id}
                  style={[styles.chip, familyAccId === a.id && styles.chipActive]}
                  onPress={() => setFamilyAccId(a.id)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      familyAccId === a.id && styles.chipTextActive,
                    ]}
                  >
                    {a.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {familyMembers.length > 0 && (
              <>
                <Text style={styles.label}>Disetor Oleh (Anggota)</Text>
                <View style={styles.chipWrap}>
                  {familyMembers.map((m) => (
                    <TouchableOpacity
                      key={m.id}
                      style={[
                        styles.chip,
                        payerUserId === m.user_id && styles.chipActive,
                      ]}
                      onPress={() => {
                        setPayerUserId(m.user_id);
                        setContributorName(m.display_name || m.email || "Anggota");
                      }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          payerUserId === m.user_id && styles.chipTextActive,
                        ]}
                      >
                        {m.display_name || m.email}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}

            <Text style={styles.label}>Tanggal (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              value={txDate}
              onChangeText={setTxDate}
              placeholder="2026-12-21"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.label}>Catatan Iuran</Text>
            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder="Iuran Bulanan Keluarga"
              placeholderTextColor="#94A3B8"
            />

            <View style={styles.actions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={onClose}
                disabled={saving}
              >
                <Text style={styles.cancelText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleSubmit}
                disabled={saving}
              >
                <Text style={styles.primaryText}>
                  {saving ? "Memproses..." : "Setor ke Keluarga"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAwareModalView>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Modal 2: Catat Talangan / Bagikan Transaksi Pribadi ke Keluarga
// ---------------------------------------------------------------------------

export interface SharePersonalTxToFamilyModalProps {
  transaction: V2TransactionRich | null;
  onClose: () => void;
  onShared: () => void;
}

export function SharePersonalTxToFamilyModal({
  transaction,
  onClose,
  onShared,
}: SharePersonalTxToFamilyModalProps) {
  const [familyAccounts, setFamilyAccounts] = useState<Account[]>([]);
  const [familyCategories, setFamilyCategories] = useState<V2Category[]>([]);
  const [familyMembers, setFamilyMembers] = useState<WorkspaceMember[]>([]);

  const [familyAccId, setFamilyAccId] = useState("");
  const [familyCatId, setFamilyCatId] = useState("");
  const [payerUserId, setPayerUserId] = useState<string | null>(null);
  const [noteInput, setNoteInput] = useState("");
  const [saving, setSaving] = useState(false);

  const loadFamilyTargets = useCallback(async () => {
    if (!transaction) return;
    const [fAccs, fCats, fMembers] = await Promise.all([
      listAccounts(FAMILY_WORKSPACE_ID, false),
      listV2Categories(FAMILY_WORKSPACE_ID, false),
      listWorkspaceMembers(FAMILY_WORKSPACE_ID),
    ]);

    const matchingTypeCats = fCats.filter((c) => c.type === transaction.type);
    setFamilyAccounts(fAccs);
    setFamilyCategories(matchingTypeCats);
    setFamilyMembers(fMembers);

    const reimburseAcc = fAccs.find((a) => a.id.endsWith("-acc-reimburse"));
    setFamilyAccId(reimburseAcc?.id ?? fAccs[0]?.id ?? "");

    const sameNameCat = matchingTypeCats.find(
      (c) =>
        transaction.category_name &&
        c.name.toLowerCase() === transaction.category_name.toLowerCase()
    );
    setFamilyCatId(sameNameCat?.id ?? matchingTypeCats[0]?.id ?? "");
    setPayerUserId(fMembers[0]?.user_id ?? null);
    setNoteInput(
      transaction.note.replace(/\[BRIDGE:[A-Z]+\]/g, "").trim()
    );
  }, [transaction]);

  useEffect(() => {
    if (transaction) {
      loadFamilyTargets();
    }
  }, [transaction, loadFamilyTargets]);

  const handleUseReimburseAccount = async () => {
    const acc = await ensureFamilyReimbursementAccount();
    const refreshed = await listAccounts(FAMILY_WORKSPACE_ID, false);
    setFamilyAccounts(refreshed);
    setFamilyAccId(acc.id);
  };

  const handleSubmit = async () => {
    if (!transaction) return;
    if (!familyAccId || !familyCatId) {
      Alert.alert("Lengkapi Pilihan", "Pilih Akun dan Kategori di Workspace Keluarga.");
      return;
    }

    setSaving(true);
    try {
      await sharePersonalTransactionToFamily({
        personalTransactionId: transaction.id,
        familyAccountId: familyAccId,
        familyCategoryId: familyCatId,
        payerUserId,
        noteOverride: noteInput,
      });
      onShared();
      onClose();
    } catch (err) {
      Alert.alert("Gagal Membagikan", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={Boolean(transaction)}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAwareModalView style={styles.backdrop}>
        <ScrollView contentContainerStyle={styles.scrollWrap} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Text style={styles.title}>Catat Talangan / Bagikan ke Keluarga</Text>
            {transaction && (
              <View style={styles.summaryBox}>
                <Text style={styles.summaryTitle}>
                  {transaction.merchant || transaction.category_name || "Transaksi"} •{" "}
                  {formatRp(transaction.amount)}
                </Text>
                <Text style={styles.summaryMeta}>
                  Tanggal: {transaction.transaction_date} (dibayar dari akun pribadi Anda)
                </Text>
              </View>
            )}

            <View style={styles.rowBetween}>
              <Text style={styles.label}>Beban ke Akun Keluarga</Text>
              <TouchableOpacity
                style={styles.reimburseShortcut}
                onPress={handleUseReimburseAccount}
              >
                <Text style={styles.reimburseShortcutText}>
                  + Akun Talangan (Reimburse)
                </Text>
              </TouchableOpacity>
            </View>
            <View style={styles.chipWrap}>
              {familyAccounts.map((a) => (
                <TouchableOpacity
                  key={a.id}
                  style={[styles.chip, familyAccId === a.id && styles.chipActive]}
                  onPress={() => setFamilyAccId(a.id)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      familyAccId === a.id && styles.chipTextActive,
                    ]}
                  >
                    {a.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.label}>Pos Kategori Budget Keluarga</Text>
            <View style={styles.chipWrap}>
              {familyCategories.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  style={[styles.chip, familyCatId === c.id && styles.chipActive]}
                  onPress={() => setFamilyCatId(c.id)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      familyCatId === c.id && styles.chipTextActive,
                    ]}
                  >
                    {c.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {familyMembers.length > 0 && (
              <>
                <Text style={styles.label}>Ditalangi / Dibayar Oleh</Text>
                <View style={styles.chipWrap}>
                  {familyMembers.map((m) => (
                    <TouchableOpacity
                      key={m.id}
                      style={[
                        styles.chip,
                        payerUserId === m.user_id && styles.chipActive,
                      ]}
                      onPress={() => setPayerUserId(m.user_id)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          payerUserId === m.user_id && styles.chipTextActive,
                        ]}
                      >
                        {m.display_name || m.email}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}

            <Text style={styles.label}>Catatan untuk Keluarga</Text>
            <TextInput
              style={styles.input}
              value={noteInput}
              onChangeText={setNoteInput}
              placeholder="Contoh: Talangan belanja bulanan"
              placeholderTextColor="#94A3B8"
            />

            <View style={styles.actions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={onClose}
                disabled={saving}
              >
                <Text style={styles.cancelText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleSubmit}
                disabled={saving}
              >
                <Text style={styles.primaryText}>
                  {saving ? "Menyimpan..." : "Catat ke Keluarga"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAwareModalView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.55)",
    justifyContent: "center",
    padding: 16,
  },
  scrollWrap: { flexGrow: 1, justifyContent: "center" },
  card: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  privacyBox: {
    backgroundColor: "#F0FDF4",
    borderWidth: 1,
    borderColor: "#BBF7D0",
    borderRadius: 10,
    padding: 10,
  },
  privacyText: { fontSize: 11, color: "#166534", lineHeight: 16 },
  summaryBox: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 10,
    gap: 2,
  },
  summaryTitle: { fontSize: 13, fontWeight: "700", color: colors.primary },
  summaryMeta: { fontSize: 11, color: colors.muted },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  reimburseShortcut: {
    backgroundColor: "#FEF3C7",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  reimburseShortcutText: { fontSize: 10, fontWeight: "700", color: "#92400E" },
  label: { fontSize: 12, fontWeight: "600", color: colors.text, marginTop: 2 },
  bigInput: {
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 20,
    fontWeight: "700",
    color: colors.text,
    backgroundColor: colors.background,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.background,
  },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 11, fontWeight: "600", color: colors.text },
  chipTextActive: { color: colors.white },
  actions: { flexDirection: "row", gap: 8, marginTop: 6 },
  cancelBtn: {
    flex: 1,
    backgroundColor: colors.border,
    paddingVertical: 11,
    borderRadius: 9,
    alignItems: "center",
  },
  cancelText: { fontSize: 13, fontWeight: "700", color: colors.text },
  primaryBtn: {
    flex: 1.5,
    backgroundColor: colors.primary,
    paddingVertical: 11,
    borderRadius: 9,
    alignItems: "center",
  },
  primaryText: { fontSize: 13, fontWeight: "700", color: colors.white },
});
