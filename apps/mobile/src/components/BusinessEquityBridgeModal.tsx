import type { Account, Workspace } from "@budget-hub/shared";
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
  PERSONAL_WORKSPACE_ID,
  injectCapitalPersonalToBusiness,
  listAccounts,
  withdrawPriveBusinessToPersonal,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

export interface BusinessEquityBridgeModalProps {
  visible: boolean;
  mode: "capital_in" | "prive_out";
  businessWorkspace: Workspace;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Atomic bridge modal between Personal and Business workspaces:
 * - `capital_in`: Setor Modal (Personal -> Usaha)
 * - `prive_out`: Tarik Prive / Profit (Usaha -> Personal)
 */
export function BusinessEquityBridgeModal({
  visible,
  mode,
  businessWorkspace,
  onClose,
  onSaved,
}: BusinessEquityBridgeModalProps) {
  const [personalAccounts, setPersonalAccounts] = useState<Account[]>([]);
  const [businessAccounts, setBusinessAccounts] = useState<Account[]>([]);
  const [personalAccId, setPersonalAccId] = useState("");
  const [businessAccId, setBusinessAccId] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const isCapitalIn = mode === "capital_in";

  const loadForm = useCallback(async () => {
    const [pAccs, bAccs] = await Promise.all([
      listAccounts(PERSONAL_WORKSPACE_ID, false),
      listAccounts(businessWorkspace.id, false),
    ]);
    setPersonalAccounts(pAccs);
    setBusinessAccounts(bAccs);
    if (pAccs.length > 0) setPersonalAccId((prev) => prev || pAccs[0]!.id);
    if (bAccs.length > 0) setBusinessAccId((prev) => prev || bAccs[0]!.id);
    setNote(
      isCapitalIn
        ? `Setor modal untuk ${businessWorkspace.name}`
        : `Tarik prive dari ${businessWorkspace.name}`
    );
    setAmountInput("");
  }, [businessWorkspace.id, businessWorkspace.name, isCapitalIn]);

  useEffect(() => {
    if (visible) {
      loadForm();
    }
  }, [visible, loadForm]);

  const handleSubmit = async () => {
    const amount = Number(amountInput.replace(/[^\d]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert("Nominal Wajib Diisi", "Masukkan nominal integer rupiah > 0.");
      return;
    }
    if (!personalAccId || !businessAccId) {
      Alert.alert("Akun Tidak Lengkap", "Pilih akun Pribadi dan akun Usaha terlebih dahulu.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        businessWorkspaceId: businessWorkspace.id,
        personalAccountId: personalAccId,
        businessAccountId: businessAccId,
        amount,
        transactionDate: txDate.trim() || new Date().toISOString().slice(0, 10),
        note,
      };
      if (isCapitalIn) {
        await injectCapitalPersonalToBusiness(payload);
      } else {
        await withdrawPriveBusinessToPersonal(payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      Alert.alert(
        "Gagal Memproses",
        err instanceof Error ? err.message : "Terjadi kesalahan saat mencatat transaksi."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={styles.overlay}>
        <View style={styles.card}>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>
              {isCapitalIn ? "Setor Modal (Pribadi → Usaha)" : "Tarik Prive (Usaha → Pribadi)"}
            </Text>
            <Text style={styles.sub}>
              {isCapitalIn
                ? "Mengurangi saldo Pribadi secara lokal dan menambah kas Usaha sebagai Modal Pemilik (tidak dihitung sebagai Omzet)."
                : "Mengurangi kas Usaha sebagai Prive Pemilik (tidak mengurangi Laba Bersih) dan menambah saldo Pribadi secara lokal."}
            </Text>

            <Text style={styles.label}>Nominal (Integer Rupiah)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={amountInput}
              onChangeText={(txt) => setAmountInput(txt.replace(/[^\d]/g, ""))}
              placeholder="Contoh: 1000000"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.label}>
              {isCapitalIn ? "Dari Akun Pribadi" : "Masuk ke Akun Pribadi"}
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.chipRow}>
                {personalAccounts.map((acc) => (
                  <TouchableOpacity
                    key={acc.id}
                    style={[styles.chip, personalAccId === acc.id && styles.chipActive]}
                    onPress={() => setPersonalAccId(acc.id)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        personalAccId === acc.id && styles.chipTextActive,
                      ]}
                    >
                      {acc.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            <Text style={styles.label}>
              {isCapitalIn ? `Masuk ke Akun ${businessWorkspace.name}` : `Dari Akun ${businessWorkspace.name}`}
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.chipRow}>
                {businessAccounts.map((acc) => (
                  <TouchableOpacity
                    key={acc.id}
                    style={[styles.chip, businessAccId === acc.id && styles.chipActive]}
                    onPress={() => setBusinessAccId(acc.id)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        businessAccId === acc.id && styles.chipTextActive,
                      ]}
                    >
                      {acc.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            <Text style={styles.label}>Tanggal (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              value={txDate}
              onChangeText={setTxDate}
              placeholder="2026-12-22"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.label}>Catatan</Text>
            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder="Keterangan modal / prive"
              placeholderTextColor="#94A3B8"
            />

            <View style={styles.actions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={onClose} disabled={saving}>
                <Text style={styles.cancelText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveBtn, saving && { opacity: 0.6 }]}
                onPress={handleSubmit}
                disabled={saving}
              >
                <Text style={styles.saveText}>
                  {saving ? "Menyimpan..." : isCapitalIn ? "Setor Modal" : "Tarik Prive"}
                </Text>
              </TouchableOpacity>
            </View>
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
    padding: 18,
    maxHeight: "88%",
  },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 4, marginBottom: 10 },
  label: { fontSize: 12, fontWeight: "600", color: colors.text, marginTop: 10, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: colors.text,
    backgroundColor: "#F8FAFC",
  },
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
  actions: { flexDirection: "row", gap: 10, marginTop: 18 },
  cancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
  },
  cancelText: { fontWeight: "600", color: colors.text },
  saveBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  saveText: { fontWeight: "700", color: colors.white },
});
