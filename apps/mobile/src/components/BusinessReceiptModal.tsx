import {
  buildBusinessReceiptHtml,
  buildBusinessReceiptNo,
  formatBusinessReceiptText,
  formatQuantityMilli,
  type BusinessReceiptData,
  type BusinessReceiptLineItem,
  type TransactionItem,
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
import { getTransactionItems, type V2TransactionRich } from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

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
  const [loadedItems, setLoadedItems] = useState<TransactionItem[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (visible && transaction) {
      setCounterparty(transaction.merchant || "Pelanggan");
      setNote(transaction.note || "");
      if (transaction.items && transaction.items.length > 0) {
        setLoadedItems(transaction.items);
      } else {
        setLoadedItems([]);
        getTransactionItems(transaction.id)
          .then((rows) => {
            if (active) setLoadedItems(rows);
          })
          .catch(() => {});
      }
    }
    return () => {
      active = false;
    };
  }, [visible, transaction]);

  if (!transaction || transaction.type === "transfer") return null;

  const receiptNo = buildBusinessReceiptNo(transaction.id, transaction.transaction_date);
  const receiptItems: BusinessReceiptLineItem[] = loadedItems.map((it) => ({
    name: it.name,
    itemKind: it.item_kind === "service" ? "service" : "goods",
    quantityMilli: it.quantity_milli,
    unitLabel: it.unit_label || (it.item_kind === "service" ? "jasa" : "pcs"),
    unitPrice: it.unit_price,
    lineSubtotal: it.line_subtotal ?? it.line_total ?? 0,
    discountAmount: it.discount_amount ?? 0,
    lineTotal: it.line_total ?? 0,
  }));

  const itemDiscountTotal = receiptItems.reduce((s, it) => s + (it.discountAmount ?? 0), 0);
  const txDiscountAmount = transaction.discount_amount ?? 0;
  const totalDiscount = itemDiscountTotal + txDiscountAmount;
  const txDiscountLabel =
    txDiscountAmount > 0 &&
    transaction.discount_type === "percent" &&
    transaction.discount_value
      ? `${transaction.discount_value}%`
      : null;

  const grossSubtotal =
    transaction.subtotal_amount ??
    (receiptItems.length > 0
      ? receiptItems.reduce(
          (s, it) => s + (it.lineSubtotal ?? it.lineTotal + (it.discountAmount ?? 0)),
          0
        )
      : transaction.amount + totalDiscount);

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
    items: receiptItems,
    subtotalAmount: grossSubtotal,
    itemDiscountTotal,
    transactionDiscountAmount: txDiscountAmount,
    transactionDiscountLabel: txDiscountLabel,
    totalDiscount,
  };

  const handleShareText = async () => {
    try {
      await Share.share({
        message: formatBusinessReceiptText(receiptData),
        title: `Struk ${receiptNo}`,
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
        dialogTitle: `Struk ${receiptNo}`,
      });
    } catch (err) {
      Alert.alert("Gagal Mengekspor", err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const hasItems = receiptItems.length > 0;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>
                {hasItems ? "Struk Penjualan Pelanggan" : "Bukti Bayar / Kwitansi"}
              </Text>
              <Text style={styles.sub}>{receiptNo}</Text>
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

              {hasItems && (
                <View style={styles.itemsSection}>
                  <Text style={styles.itemsHeader}>RINCIAN BARANG / JASA</Text>
                  {receiptItems.map((it, idx) => (
                    <View key={`${it.name}-${idx}`} style={styles.itemRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemName}>
                          {it.name}{" "}
                          <Text style={styles.itemKind}>
                            [{it.itemKind === "service" ? "Jasa" : "Barang"}]
                          </Text>
                        </Text>
                        <Text style={styles.itemMeta}>
                          {formatQuantityMilli(it.quantityMilli, it.unitLabel)}
                          {it.unitPrice !== null && it.unitPrice !== undefined
                            ? ` × ${formatRp(it.unitPrice)}`
                            : ""}
                        </Text>
                        {(it.discountAmount ?? 0) > 0 && (
                          <Text style={styles.itemDisc}>
                            Diskon item: -{formatRp(it.discountAmount ?? 0)}
                          </Text>
                        )}
                      </View>
                      <Text style={styles.itemTotal}>{formatRp(it.lineTotal)}</Text>
                    </View>
                  ))}
                </View>
              )}

              {(hasItems || totalDiscount > 0) && (
                <View style={styles.summarySection}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Subtotal</Text>
                    <Text style={styles.detailVal}>{formatRp(grossSubtotal)}</Text>
                  </View>
                  {itemDiscountTotal > 0 && (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Diskon Item</Text>
                      <Text style={[styles.detailVal, { color: "#15803D" }]}>
                        -{formatRp(itemDiscountTotal)}
                      </Text>
                    </View>
                  )}
                  {txDiscountAmount > 0 && (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>
                        Diskon Transaksi{txDiscountLabel ? ` (${txDiscountLabel})` : ""}
                      </Text>
                      <Text style={[styles.detailVal, { color: "#15803D" }]}>
                        -{formatRp(txDiscountAmount)}
                      </Text>
                    </View>
                  )}
                </View>
              )}

              <View style={[styles.detailRow, styles.totalRow]}>
                <Text style={styles.totalLabel}>
                  {hasItems ? "Total Bayar" : "Total Nominal"}
                </Text>
                <Text style={styles.totalVal}>{formatRp(transaction.amount)}</Text>
              </View>

              {totalDiscount > 0 && (
                <View style={styles.savingsPill}>
                  <Text style={styles.savingsPillText}>
                    Total Hemat: {formatRp(totalDiscount)}
                  </Text>
                </View>
              )}
            </View>

            <Text style={styles.label}>
              {transaction.type === "income"
                ? "Nama Pelanggan / Pembayar"
                : "Nama Penerima / Supplier"}
            </Text>
            <TextInput
              style={styles.input}
              value={counterparty}
              onChangeText={setCounterparty}
              placeholder="Nama pelanggan / penerima"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.label}>Catatan Struk</Text>
            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder="Catatan tambahan untuk pelanggan"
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
    maxHeight: "92%",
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
  itemsSection: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#99F6E4",
    gap: 6,
  },
  itemsHeader: { fontSize: 10, fontWeight: "700", color: "#0F766E", letterSpacing: 0.5 },
  itemRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
    paddingBottom: 5,
    borderBottomWidth: 1,
    borderBottomColor: "#CCFBF1",
  },
  itemName: { fontSize: 12, fontWeight: "700", color: colors.text },
  itemKind: { fontSize: 10, fontWeight: "600", color: "#0F766E" },
  itemMeta: { fontSize: 11, color: colors.muted, marginTop: 1 },
  itemDisc: { fontSize: 11, color: "#15803D", marginTop: 1 },
  itemTotal: { fontSize: 12, fontWeight: "700", color: colors.text },
  summarySection: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: "#99F6E4",
  },
  totalRow: { borderTopWidth: 1.5, borderTopColor: "#0F766E", paddingTop: 8, marginTop: 8 },
  totalLabel: { fontSize: 13, fontWeight: "700", color: colors.text },
  totalVal: { fontSize: 17, fontWeight: "800", color: "#0F766E" },
  savingsPill: {
    marginTop: 8,
    backgroundColor: "#DCFCE7",
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  savingsPillText: { fontSize: 11, fontWeight: "700", color: "#15803D" },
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
