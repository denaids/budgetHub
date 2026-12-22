import {
  buildBusinessReceiptHtml,
  buildBusinessReceiptNo,
  formatBusinessReceiptText,
  type BusinessReceiptData,
  type Workspace,
} from "@budget-hub/shared";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import React, { useEffect, useState } from "react";
import {
  Alert,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import type { V2TransactionRich } from "../db/repositories";
import { colors } from "../theme/colors";

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export interface BusinessReceiptModalProps {
  visible: boolean;
  workspace: Workspace;
  transaction: V2TransactionRich | null;
  onClose: () => void;
}

export function BusinessReceiptModal({
  visible,
  workspace,
  transaction,
  onClose,
}: BusinessReceiptModalProps) {
  const [counterparty, setCounterparty] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible && transaction) {
      setCounterparty(transaction.merchant || "Pelanggan");
      setNote(transaction.note || "");
    }
  }, [visible, transaction]);

  if (!transaction || transaction.type === "transfer") return null;

  const receiptNo = buildBusinessReceiptNo(transaction.id, transaction.transaction_date);
  const receiptData: BusinessReceiptData = {
    businessName: workspace.name,
    receiptNo,
    transactionDate: transaction.transaction_date,
    kind: transaction.type,
    counterparty: counterparty.trim() || "-",
    categoryName: transaction.category_name || "Transaksi Usaha",
    paymentMethod: transaction.payment_method || "CASH",
    amount: transaction.amount,
    note: note.trim(),
  };

  const handleShareText = async () => {
    try {
      await Share.share({
        message: formatBusinessReceiptText(receiptData),
        title: `Kwitansi ${receiptNo}`,
      });
    } catch (err) {
      Alert.alert("Gagal Membagikan", err instanceof Error ? err.message : "Error");
    }
  };

  const handleShareHtml = async () => {
    setBusy(true);
    try {
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert("Tidak Tersedia", "Fitur berbagi file tidak tersedia di perangkat ini.");
        return;
      }
      const html = buildBusinessReceiptHtml(receiptData);
      const file = new File(Paths.cache, `${receiptNo}.html`);
      file.write(html);
      await Sharing.shareAsync(file.uri, {
        mimeType: "text/html",
        dialogTitle: `Kwitansi ${receiptNo}`,
      });
    } catch (err) {
      Alert.alert("Gagal Mengekspor", err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Bukti Bayar / Kwitansi</Text>
              <Text style={styles.sub}>{receiptNo}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>Tutup</Text>
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} style={{ marginTop: 10 }}>
            <View style={styles.receiptBox}>
              <View style={styles.headerRow}>
                <Text style={styles.bizName}>{workspace.name}</Text>
                <View style={styles.paidBadge}>
                  <Text style={styles.paidBadgeText}>LUNAS</Text>
                </View>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Tanggal</Text>
                <Text style={styles.detailVal}>{transaction.transaction_date}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>
                  {transaction.type === "income" ? "Diterima Dari" : "Dibayarkan Ke"}
                </Text>
                <Text style={styles.detailVal}>{receiptData.counterparty}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Keperluan</Text>
                <Text style={styles.detailVal}>{receiptData.categoryName}</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Metode</Text>
                <Text style={styles.detailVal}>{receiptData.paymentMethod}</Text>
              </View>
              <View style={[styles.detailRow, styles.totalRow]}>
                <Text style={styles.totalLabel}>Total Nominal</Text>
                <Text style={styles.totalVal}>{formatRp(transaction.amount)}</Text>
              </View>
            </View>

            <Text style={styles.label}>
              {transaction.type === "income" ? "Nama Pelanggan / Pembayar" : "Nama Penerima / Supplier"}
            </Text>
            <TextInput
              style={styles.input}
              value={counterparty}
              onChangeText={setCounterparty}
              placeholder="Nama pelanggan / penerima"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.label}>Catatan Kwitansi</Text>
            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder="Rincian barang / jasa"
              placeholderTextColor="#94A3B8"
            />

            <View style={styles.actions}>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: "#0F766E" }]}
                onPress={handleShareText}
              >
                <Text style={styles.btnText}>Bagikan Teks (WA/TG)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: colors.primary }, busy && { opacity: 0.6 }]}
                onPress={handleShareHtml}
                disabled={busy}
              >
                <Text style={styles.btnText}>
                  {busy ? "Menyiapkan..." : "Ekspor File (.html)"}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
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
  receiptBox: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#99F6E4",
    backgroundColor: "#F0FDFA",
    marginBottom: 10,
  },
  bizName: { fontSize: 15, fontWeight: "700", color: "#0F766E" },
  paidBadge: { backgroundColor: "#DCFCE7", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  paidBadgeText: { fontSize: 10, fontWeight: "700", color: "#15803D" },
  detailRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 },
  detailLabel: { fontSize: 12, color: colors.muted },
  detailVal: { fontSize: 12, fontWeight: "600", color: colors.text },
  totalRow: { borderTopWidth: 1, borderTopColor: "#99F6E4", paddingTop: 8, marginTop: 8 },
  totalLabel: { fontSize: 13, fontWeight: "700", color: colors.text },
  totalVal: { fontSize: 16, fontWeight: "800", color: "#0F766E" },
  label: { fontSize: 12, fontWeight: "600", color: colors.text, marginTop: 8, marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text,
    backgroundColor: "#F8FAFC",
  },
  actions: { flexDirection: "row", gap: 8, marginTop: 14 },
  btn: { flex: 1, paddingVertical: 11, borderRadius: 10, alignItems: "center" },
  btnText: { fontSize: 12, fontWeight: "700", color: colors.white },
});
