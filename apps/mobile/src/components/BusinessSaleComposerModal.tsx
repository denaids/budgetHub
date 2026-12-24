import {
  calculateBusinessSaleTotals,
  type Account,
  type BusinessCatalogItem,
  type BusinessItemKind,
  type DiscountType,
  type V2Category,
  type Workspace,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useMemo, useState } from "react";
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
  getTransactionItems,
  getV2TransactionById,
  listAccounts,
  listBusinessCatalogItems,
  listV2Categories,
  saveV2Transaction,
  type V2TransactionRich,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { BusinessCatalogModal } from "./BusinessCatalogModal";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

const PAYMENT_METHODS = ["CASH", "QRIS", "DEBIT", "TRANSFER", "CC"];

interface DraftSaleLine {
  localKey: string;
  catalogItemId: string | null;
  name: string;
  itemKind: BusinessItemKind;
  unitLabel: string;
  qtyText: string;
  unitPriceText: string;
  discountType: DiscountType | null;
  discountValueText: string;
}

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

function parseQtyMilli(raw: string): number {
  const normalized = raw.replace(",", ".").replace(/[^0-9.]/g, "");
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return 1000;
  return Math.max(1, Math.round(num * 1000));
}

function parseIntDigits(raw: string): number {
  const clean = raw.replace(/[^\d]/g, "");
  if (!clean) return 0;
  const num = Number(clean);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

export interface BusinessSaleComposerModalProps {
  visible: boolean;
  workspace: Workspace;
  editingTransaction?: V2TransactionRich | null;
  onClose: () => void;
  onSaved: (savedTx: V2TransactionRich | null, openReceipt: boolean) => void;
}

export function BusinessSaleComposerModal({
  visible,
  workspace,
  editingTransaction = null,
  onClose,
  onSaved,
}: BusinessSaleComposerModalProps) {
  const [catalog, setCatalog] = useState<BusinessCatalogItem[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [incomeCategories, setIncomeCategories] = useState<V2Category[]>([]);
  const [showCatalogManager, setShowCatalogManager] = useState(false);

  // Catalog picker filter
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogFilterKind, setCatalogFilterKind] = useState<"all" | BusinessItemKind>("all");

  // Ad-hoc manual item input
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualKind, setManualKind] = useState<BusinessItemKind>("goods");
  const [manualName, setManualName] = useState("");
  const [manualQty, setManualQty] = useState("1");
  const [manualUnit, setManualUnit] = useState("pcs");
  const [manualPrice, setManualPrice] = useState("");

  // Cart lines & discounts
  const [lines, setLines] = useState<DraftSaleLine[]>([]);
  const [txDiscountType, setTxDiscountType] = useState<DiscountType | null>(null);
  const [txDiscountValueText, setTxDiscountValueText] = useState("");

  // Payment & customer metadata
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [customerName, setCustomerName] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const loadOptions = useCallback(async () => {
    const [catItems, accRows, catRows] = await Promise.all([
      listBusinessCatalogItems(workspace.id, false),
      listAccounts(workspace.id, false),
      listV2Categories(workspace.id, false),
    ]);
    const incCats = catRows.filter((c) => c.type === "income");
    setCatalog(catItems);
    setAccounts(accRows);
    setIncomeCategories(incCats);

    if (editingTransaction) {
      setAccountId(editingTransaction.account_id ?? accRows[0]?.id ?? "");
      setCategoryId(editingTransaction.category_id ?? incCats[0]?.id ?? "");
      setPaymentMethod(editingTransaction.payment_method || "CASH");
      setTxDate(editingTransaction.transaction_date);
      setCustomerName(editingTransaction.merchant || "");
      setNote(editingTransaction.note || "");
      setTxDiscountType(editingTransaction.discount_type ?? null);
      setTxDiscountValueText(
        editingTransaction.discount_value ? String(editingTransaction.discount_value) : ""
      );

      const existingItems = await getTransactionItems(editingTransaction.id);
      setLines(
        existingItems.map((it, idx) => ({
          localKey: it.id || `edit-${idx}`,
          catalogItemId: it.catalog_item_id ?? null,
          name: it.name,
          itemKind: it.item_kind === "service" ? "service" : "goods",
          unitLabel: it.unit_label || (it.item_kind === "service" ? "jasa" : "pcs"),
          qtyText: it.quantity_milli ? String(it.quantity_milli / 1000) : "1",
          unitPriceText: String(it.unit_price ?? it.line_total ?? 0),
          discountType: it.discount_type ?? null,
          discountValueText: it.discount_value ? String(it.discount_value) : "",
        }))
      );
    } else {
      setAccountId(accRows[0]?.id ?? "");
      const salesCat =
        incCats.find((c) => c.id.endsWith("CAT-BIZ-INC-01")) ?? incCats[0];
      setCategoryId(salesCat?.id ?? "");
      setPaymentMethod("CASH");
      setTxDate(new Date().toISOString().slice(0, 10));
      setCustomerName("");
      setNote("");
      setLines([]);
      setTxDiscountType(null);
      setTxDiscountValueText("");
      setShowManualForm(catItems.length === 0);
    }
  }, [workspace.id, editingTransaction]);

  useEffect(() => {
    if (visible) {
      loadOptions();
    }
  }, [visible, loadOptions]);

  const reloadCatalogOnly = useCallback(async () => {
    const catItems = await listBusinessCatalogItems(workspace.id, false);
    setCatalog(catItems);
  }, [workspace.id]);

  const calc = useMemo(
    () =>
      calculateBusinessSaleTotals({
        lines: lines.map((l) => ({
          catalogItemId: l.catalogItemId,
          name: l.name,
          itemKind: l.itemKind,
          unitLabel: l.unitLabel,
          quantityMilli: parseQtyMilli(l.qtyText),
          unitPrice: parseIntDigits(l.unitPriceText),
          discountType: l.discountType,
          discountValue: l.discountType ? parseIntDigits(l.discountValueText) : null,
        })),
        transactionDiscountType: txDiscountType,
        transactionDiscountValue: txDiscountType ? parseIntDigits(txDiscountValueText) : null,
      }),
    [lines, txDiscountType, txDiscountValueText]
  );

  const addCatalogItemToCart = (item: BusinessCatalogItem) => {
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.catalogItemId === item.id);
      if (idx >= 0) {
        return prev.map((l, i) => {
          if (i !== idx) return l;
          const nextQty = (parseQtyMilli(l.qtyText) + 1000) / 1000;
          return { ...l, qtyText: String(nextQty) };
        });
      }
      return [
        ...prev,
        {
          localKey: `${item.id}-${Date.now()}`,
          catalogItemId: item.id,
          name: item.name,
          itemKind: item.kind,
          unitLabel: item.unit_label,
          qtyText: "1",
          unitPriceText: String(item.default_price),
          discountType: null,
          discountValueText: "",
        },
      ];
    });
  };

  const handleAddManualLine = () => {
    if (!manualName.trim()) {
      Alert.alert("Nama Item Wajib", "Masukkan nama barang atau jasa.");
      return;
    }
    const price = parseIntDigits(manualPrice);
    setLines((prev) => [
      ...prev,
      {
        localKey: `adhoc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        catalogItemId: null,
        name: manualName.trim(),
        itemKind: manualKind,
        unitLabel: manualUnit.trim() || (manualKind === "service" ? "jasa" : "pcs"),
        qtyText: manualQty.trim() || "1",
        unitPriceText: String(price),
        discountType: null,
        discountValueText: "",
      },
    ]);
    setManualName("");
    setManualQty("1");
    setManualPrice("");
  };

  const updateLine = (localKey: string, patch: Partial<DraftSaleLine>) => {
    setLines((prev) => prev.map((l) => (l.localKey === localKey ? { ...l, ...patch } : l)));
  };

  const stepLineQty = (localKey: string, delta: number) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.localKey !== localKey) return l;
        const cur = parseQtyMilli(l.qtyText);
        const next = Math.max(1000, cur + delta * 1000);
        return { ...l, qtyText: String(next / 1000) };
      })
    );
  };

  const removeLine = (localKey: string) => {
    setLines((prev) => prev.filter((l) => l.localKey !== localKey));
  };

  const handleSave = async (openReceiptAfter: boolean) => {
    if (calc.lines.length === 0) {
      Alert.alert("Keranjang Kosong", "Tambahkan minimal 1 barang atau jasa.");
      return;
    }
    if (calc.grand_total <= 0) {
      Alert.alert(
        "Total Bayar Harus > Rp 0",
        "Periksa harga satuan atau kurangi diskon agar total bayar lebih besar dari Rp 0."
      );
      return;
    }
    if (!accountId) {
      Alert.alert("Pilih Akun", "Pilih akun kas/bank penerima pembayaran.");
      return;
    }
    if (!categoryId) {
      Alert.alert("Pilih Kategori", "Pilih kategori pendapatan penjualan.");
      return;
    }

    setSaving(true);
    try {
      const autoNote =
        note.trim() ||
        calc.lines
          .slice(0, 3)
          .map((l) => l.name)
          .join(", ") + (calc.lines.length > 3 ? ` (+${calc.lines.length - 3} item)` : "");

      const saved = await saveV2Transaction({
        id: editingTransaction?.id,
        workspaceId: workspace.id,
        type: "income",
        accountId,
        categoryId,
        amount: calc.grand_total,
        subtotalAmount: calc.gross_subtotal,
        discountType: calc.transaction_discount_type,
        discountValue: calc.transaction_discount_value,
        discountAmount: calc.transaction_discount_amount,
        transactionDate: txDate.trim() || new Date().toISOString().slice(0, 10),
        merchant: customerName.trim() || "Pelanggan",
        note: autoNote,
        paymentMethod,
        source: "manual",
        status: "posted",
        items: calc.lines.map((l) => ({
          catalogItemId: l.catalog_item_id,
          name: l.name,
          itemKind: l.item_kind,
          unitLabel: l.unit_label,
          quantityMilli: l.quantity_milli,
          unitPrice: l.unit_price,
          lineSubtotal: l.line_subtotal,
          discountType: l.discount_type,
          discountValue: l.discount_value,
          discountAmount: l.discount_amount,
          lineTotal: l.line_total,
        })),
      });

      const rich = await getV2TransactionById(workspace.id, saved.id);
      onSaved(rich, openReceiptAfter);
      onClose();
    } catch (err) {
      Alert.alert("Gagal Menyimpan Penjualan", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const q = catalogSearch.trim().toLowerCase();
  const filteredCatalog = catalog.filter((c) => {
    if (catalogFilterKind !== "all" && c.kind !== catalogFilterKind) return false;
    if (q && !c.name.toLowerCase().includes(q) && !c.sku.toLowerCase().includes(q)) return false;
    return true;
  });

  const cartQtyByCatalogId = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of lines) {
      if (l.catalogItemId) {
        map.set(l.catalogItemId, (map.get(l.catalogItemId) ?? 0) + parseQtyMilli(l.qtyText) / 1000);
      }
    }
    return map;
  }, [lines]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={styles.root}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>
              {editingTransaction ? "Edit Penjualan Usaha" : "Catat Penjualan & Struk"}
            </Text>
            <Text style={styles.sub}>{workspace.name} • Barang, Jasa & Diskon</Text>
          </View>
          <TouchableOpacity
            style={styles.catalogBtn}
            onPress={() => setShowCatalogManager(true)}
          >
            <Text style={styles.catalogBtnText}>📦 Katalog</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>Tutup</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          {/* 1. Quick Catalog Picker */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Pilih dari Katalog</Text>
              <TouchableOpacity onPress={() => setShowManualForm((v) => !v)}>
                <Text style={styles.linkText}>
                  {showManualForm ? "Sembunyikan Manual ▲" : "+ Item Manual ▼"}
                </Text>
              </TouchableOpacity>
            </View>

            {catalog.length > 0 ? (
              <>
                <View style={styles.chipRow}>
                  {(["all", "goods", "service"] as const).map((k) => (
                    <TouchableOpacity
                      key={k}
                      style={[styles.chip, catalogFilterKind === k && styles.chipActive]}
                      onPress={() => setCatalogFilterKind(k)}
                    >
                      <Text
                        style={[styles.chipText, catalogFilterKind === k && styles.chipTextActive]}
                      >
                        {k === "all" ? "Semua" : k === "goods" ? "Barang" : "Jasa"}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TextInput
                  style={styles.input}
                  value={catalogSearch}
                  onChangeText={setCatalogSearch}
                  placeholder="Cari item katalog..."
                  placeholderTextColor="#94A3B8"
                />

                <View style={styles.catalogGrid}>
                  {filteredCatalog.map((ci) => {
                    const inCartQty = cartQtyByCatalogId.get(ci.id) ?? 0;
                    return (
                      <TouchableOpacity
                        key={ci.id}
                        style={[
                          styles.catalogTile,
                          inCartQty > 0 && styles.catalogTileSelected,
                        ]}
                        onPress={() => addCatalogItemToCart(ci)}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={styles.catalogKind}>
                            {ci.kind === "service" ? "JASA" : "BARANG"}
                          </Text>
                          {inCartQty > 0 && (
                            <Text style={styles.catalogQtyBadge}>x{inCartQty}</Text>
                          )}
                        </View>
                        <Text style={styles.catalogName} numberOfLines={2}>
                          {ci.name}
                        </Text>
                        <Text style={styles.catalogPrice}>
                          {ci.default_price > 0
                            ? `${formatRp(ci.default_price)}/${ci.unit_label}`
                            : `Fleksibel/${ci.unit_label}`}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            ) : (
              <Text style={styles.hint}>
                Katalog masih kosong. Ketuk "📦 Katalog" untuk menyimpan master barang/jasa atau gunakan form manual di bawah.
              </Text>
            )}

            {/* 2. Ad-hoc Manual Item Form */}
            {showManualForm && (
              <View style={styles.manualBox}>
                <Text style={styles.manualTitle}>Tambah Item Manual (Ad-hoc)</Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    style={[styles.chip, manualKind === "goods" && styles.chipActive]}
                    onPress={() => {
                      setManualKind("goods");
                      if (manualUnit === "jasa") setManualUnit("pcs");
                    }}
                  >
                    <Text style={[styles.chipText, manualKind === "goods" && styles.chipTextActive]}>
                      Barang
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.chip, manualKind === "service" && styles.chipActive]}
                    onPress={() => {
                      setManualKind("service");
                      if (manualUnit === "pcs") setManualUnit("jasa");
                    }}
                  >
                    <Text
                      style={[styles.chipText, manualKind === "service" && styles.chipTextActive]}
                    >
                      Jasa
                    </Text>
                  </TouchableOpacity>
                </View>

                <TextInput
                  style={styles.input}
                  value={manualName}
                  onChangeText={setManualName}
                  placeholder={manualKind === "service" ? "Nama jasa..." : "Nama barang..."}
                  placeholderTextColor="#94A3B8"
                />

                <View style={styles.rowGap}>
                  <TextInput
                    style={[styles.input, { flex: 0.6 }]}
                    keyboardType="decimal-pad"
                    value={manualQty}
                    onChangeText={setManualQty}
                    placeholder="Qty"
                    placeholderTextColor="#94A3B8"
                  />
                  <TextInput
                    style={[styles.input, { flex: 0.7 }]}
                    value={manualUnit}
                    onChangeText={setManualUnit}
                    placeholder="Satuan"
                    placeholderTextColor="#94A3B8"
                  />
                  <TextInput
                    style={[styles.input, { flex: 1.2 }]}
                    keyboardType="numeric"
                    value={manualPrice}
                    onChangeText={(t) => setManualPrice(t.replace(/[^\d]/g, ""))}
                    placeholder="Harga Satuan (Rp)"
                    placeholderTextColor="#94A3B8"
                  />
                </View>

                <TouchableOpacity style={styles.addLineBtn} onPress={handleAddManualLine}>
                  <Text style={styles.addLineBtnText}>+ Masukkan ke Keranjang</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* 3. Cart Items + Per-Item Discounts */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Keranjang Penjualan ({lines.length} Item)</Text>
            {lines.length === 0 ? (
              <Text style={styles.hint}>Belum ada item dipilih.</Text>
            ) : (
              lines.map((line, idx) => {
                const computed = calc.lines[idx];
                return (
                  <View key={line.localKey} style={styles.cartItem}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cartItemName}>
                          {line.name}{" "}
                          <Text style={styles.cartKindTag}>
                            [{line.itemKind === "service" ? "Jasa" : "Barang"}]
                          </Text>
                        </Text>
                      </View>
                      <TouchableOpacity onPress={() => removeLine(line.localKey)}>
                        <Text style={styles.removeLink}>Hapus</Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.rowGap}>
                      <View style={styles.stepper}>
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => stepLineQty(line.localKey, -1)}
                        >
                          <Text style={styles.stepBtnText}>-</Text>
                        </TouchableOpacity>
                        <TextInput
                          style={styles.qtyInput}
                          keyboardType="decimal-pad"
                          value={line.qtyText}
                          onChangeText={(t) => updateLine(line.localKey, { qtyText: t })}
                        />
                        <TouchableOpacity
                          style={styles.stepBtn}
                          onPress={() => stepLineQty(line.localKey, 1)}
                        >
                          <Text style={styles.stepBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.unitLabelText}>{line.unitLabel} ×</Text>
                      <TextInput
                        style={[styles.input, { flex: 1, paddingVertical: 6 }]}
                        keyboardType="numeric"
                        value={line.unitPriceText}
                        onChangeText={(t) =>
                          updateLine(line.localKey, {
                            unitPriceText: t.replace(/[^\d]/g, ""),
                          })
                        }
                        placeholder="Harga Rp"
                        placeholderTextColor="#94A3B8"
                      />
                    </View>

                    {/* Per-item discount */}
                    <View style={styles.discRow}>
                      <Text style={styles.discLabel}>Diskon Item:</Text>
                      {(
                        [
                          { key: null, label: "Tidak" },
                          { key: "fixed", label: "Rp" },
                          { key: "percent", label: "%" },
                        ] as { key: DiscountType | null; label: string }[]
                      ).map((opt) => (
                        <TouchableOpacity
                          key={String(opt.key)}
                          style={[
                            styles.miniChip,
                            line.discountType === opt.key && styles.miniChipActive,
                          ]}
                          onPress={() =>
                            updateLine(line.localKey, {
                              discountType: opt.key,
                              discountValueText: opt.key ? line.discountValueText : "",
                            })
                          }
                        >
                          <Text
                            style={[
                              styles.miniChipText,
                              line.discountType === opt.key && styles.miniChipTextActive,
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                      {line.discountType && (
                        <TextInput
                          style={styles.miniInput}
                          keyboardType="numeric"
                          value={line.discountValueText}
                          onChangeText={(t) =>
                            updateLine(line.localKey, {
                              discountValueText: t.replace(/[^\d]/g, ""),
                            })
                          }
                          placeholder={line.discountType === "percent" ? "0-100" : "Rp"}
                          placeholderTextColor="#94A3B8"
                        />
                      )}
                    </View>

                    {computed && (
                      <View style={styles.lineFooter}>
                        <Text style={styles.lineSubText}>
                          Bruto {formatRp(computed.line_subtotal)}
                          {computed.discount_amount > 0
                            ? ` • Disc -${formatRp(computed.discount_amount)}`
                            : ""}
                        </Text>
                        <Text style={styles.lineTotalText}>{formatRp(computed.line_total)}</Text>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </View>

          {/* 4. Transaction Discount & Accumulation Summary */}
          <View style={styles.summaryCard}>
            <Text style={styles.sectionTitle}>Diskon Transaksi & Ringkasan</Text>
            <View style={styles.discRow}>
              <Text style={styles.discLabel}>Diskon Nota:</Text>
              {(
                [
                  { key: null, label: "Tidak Ada" },
                  { key: "fixed", label: "Nominal Rp" },
                  { key: "percent", label: "Persen %" },
                ] as { key: DiscountType | null; label: string }[]
              ).map((opt) => (
                <TouchableOpacity
                  key={String(opt.key)}
                  style={[styles.miniChip, txDiscountType === opt.key && styles.miniChipActive]}
                  onPress={() => {
                    setTxDiscountType(opt.key);
                    if (!opt.key) setTxDiscountValueText("");
                  }}
                >
                  <Text
                    style={[
                      styles.miniChipText,
                      txDiscountType === opt.key && styles.miniChipTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {txDiscountType && (
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={txDiscountValueText}
                onChangeText={(t) => setTxDiscountValueText(t.replace(/[^\d]/g, ""))}
                placeholder={
                  txDiscountType === "percent"
                    ? "Masukkan persen diskon (0 - 100)"
                    : "Masukkan nominal potongan (Rp)"
                }
                placeholderTextColor="#94A3B8"
              />
            )}

            <View style={styles.totalsBox}>
              <View style={styles.rowBetween}>
                <Text style={styles.sumLabel}>Subtotal</Text>
                <Text style={styles.sumVal}>{formatRp(calc.gross_subtotal)}</Text>
              </View>
              {calc.item_discount_total > 0 && (
                <View style={styles.rowBetween}>
                  <Text style={styles.sumLabel}>Diskon Item</Text>
                  <Text style={[styles.sumVal, { color: "#15803D" }]}>
                    -{formatRp(calc.item_discount_total)}
                  </Text>
                </View>
              )}
              {calc.transaction_discount_amount > 0 && (
                <View style={styles.rowBetween}>
                  <Text style={styles.sumLabel}>
                    Diskon Transaksi
                    {calc.transaction_discount_type === "percent" &&
                    calc.transaction_discount_value
                      ? ` (${calc.transaction_discount_value}%)`
                      : ""}
                  </Text>
                  <Text style={[styles.sumVal, { color: "#15803D" }]}>
                    -{formatRp(calc.transaction_discount_amount)}
                  </Text>
                </View>
              )}
              <View style={styles.grandRow}>
                <Text style={styles.grandLabel}>Total Bayar</Text>
                <Text style={styles.grandVal}>{formatRp(calc.grand_total)}</Text>
              </View>
              {calc.total_discount > 0 && (
                <Text style={styles.savingsText}>
                  Pelanggan hemat {formatRp(calc.total_discount)}
                </Text>
              )}
            </View>
          </View>

          {/* 5. Customer & Payment Info */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Pembayaran & Pelanggan</Text>

            <Text style={styles.fieldLabel}>Nama Pelanggan</Text>
            <TextInput
              style={styles.input}
              value={customerName}
              onChangeText={setCustomerName}
              placeholder="Contoh: Ibu Rina / Pelanggan Umum"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.fieldLabel}>Tanggal Penjualan (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              value={txDate}
              onChangeText={setTxDate}
              placeholder="2026-12-24"
              placeholderTextColor="#94A3B8"
            />

            <Text style={styles.fieldLabel}>Akun Penerima</Text>
            <View style={styles.chipRow}>
              {accounts.map((acc) => (
                <TouchableOpacity
                  key={acc.id}
                  style={[styles.chip, accountId === acc.id && styles.chipActive]}
                  onPress={() => setAccountId(acc.id)}
                >
                  <Text style={[styles.chipText, accountId === acc.id && styles.chipTextActive]}>
                    {acc.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLabel}>Metode Bayar</Text>
            <View style={styles.chipRow}>
              {PAYMENT_METHODS.map((pm) => (
                <TouchableOpacity
                  key={pm}
                  style={[styles.chip, paymentMethod === pm && styles.chipActive]}
                  onPress={() => setPaymentMethod(pm)}
                >
                  <Text style={[styles.chipText, paymentMethod === pm && styles.chipTextActive]}>
                    {pm}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLabel}>Kategori Pendapatan</Text>
            <View style={styles.chipRow}>
              {incomeCategories.map((cat) => (
                <TouchableOpacity
                  key={cat.id}
                  style={[styles.chip, categoryId === cat.id && styles.chipActive]}
                  onPress={() => setCategoryId(cat.id)}
                >
                  <Text style={[styles.chipText, categoryId === cat.id && styles.chipTextActive]}>
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLabel}>Catatan Tambahan (Opsional)</Text>
            <TextInput
              style={styles.input}
              value={note}
              onChangeText={setNote}
              placeholder="Contoh: Garansi servis 7 hari / Terima kasih"
              placeholderTextColor="#94A3B8"
            />
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <TouchableOpacity
            style={[styles.saveOnlyBtn, saving && { opacity: 0.6 }]}
            onPress={() => handleSave(false)}
            disabled={saving}
          >
            <Text style={styles.saveOnlyText}>Simpan</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.saveReceiptBtn, saving && { opacity: 0.6 }]}
            onPress={() => handleSave(true)}
            disabled={saving}
          >
            <Text style={styles.saveReceiptText}>
              {saving ? "Menyimpan..." : "Simpan & Buka Struk"}
            </Text>
          </TouchableOpacity>
        </View>

        <BusinessCatalogModal
          visible={showCatalogManager}
          businessWorkspace={workspace}
          onClose={() => setShowCatalogManager(false)}
          onChanged={reloadCatalogOnly}
        />
      </KeyboardAwareModalView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  sub: { fontSize: 11, color: colors.muted, marginTop: 2 },
  catalogBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: "#CCFBF1",
  },
  catalogBtnText: { fontSize: 11, fontWeight: "700", color: "#0F766E" },
  closeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: "#F1F5F9",
  },
  closeBtnText: { fontSize: 12, fontWeight: "600", color: colors.text },
  scrollContent: { padding: 14, gap: 12, paddingBottom: 28 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  summaryCard: {
    backgroundColor: "#F0FDFA",
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#99F6E4",
    gap: 8,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 6 },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.text },
  linkText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  hint: { fontSize: 12, color: colors.muted, lineHeight: 17 },
  fieldLabel: { fontSize: 11, fontWeight: "600", color: colors.text, marginTop: 4 },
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
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 11, fontWeight: "600", color: colors.text },
  chipTextActive: { color: colors.white },
  catalogGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  catalogTile: {
    width: "48%",
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
    gap: 3,
  },
  catalogTileSelected: { borderColor: "#0F766E", backgroundColor: "#F0FDFA" },
  catalogKind: { fontSize: 9, fontWeight: "700", color: "#0F766E" },
  catalogQtyBadge: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.white,
    backgroundColor: "#0F766E",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  catalogName: { fontSize: 12, fontWeight: "700", color: colors.text },
  catalogPrice: { fontSize: 11, color: colors.muted },
  manualBox: {
    marginTop: 4,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
    gap: 8,
  },
  manualTitle: { fontSize: 12, fontWeight: "700", color: colors.text },
  addLineBtn: {
    backgroundColor: "#0F766E",
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
  },
  addLineBtnText: { fontSize: 12, fontWeight: "700", color: colors.white },
  cartItem: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
    gap: 8,
  },
  cartItemName: { fontSize: 13, fontWeight: "700", color: colors.text },
  cartKindTag: { fontSize: 11, fontWeight: "600", color: "#0F766E" },
  removeLink: { fontSize: 11, fontWeight: "700", color: "#DC2626" },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    backgroundColor: colors.white,
  },
  stepBtn: { paddingHorizontal: 9, paddingVertical: 6 },
  stepBtnText: { fontSize: 14, fontWeight: "700", color: colors.primary },
  qtyInput: {
    width: 42,
    textAlign: "center",
    fontSize: 13,
    fontWeight: "700",
    color: colors.text,
    paddingVertical: 4,
  },
  unitLabelText: { fontSize: 11, color: colors.muted, fontWeight: "600" },
  discRow: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" },
  discLabel: { fontSize: 11, fontWeight: "600", color: colors.muted },
  miniChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  miniChipActive: { backgroundColor: "#0F766E", borderColor: "#0F766E" },
  miniChipText: { fontSize: 10, fontWeight: "700", color: colors.text },
  miniChipTextActive: { color: colors.white },
  miniInput: {
    minWidth: 74,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 12,
    color: colors.text,
    backgroundColor: colors.white,
  },
  lineFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
  },
  lineSubText: { fontSize: 11, color: colors.muted },
  lineTotalText: { fontSize: 13, fontWeight: "700", color: colors.text },
  totalsBox: {
    padding: 12,
    borderRadius: 10,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: "#CCFBF1",
    gap: 5,
  },
  sumLabel: { fontSize: 12, color: colors.muted },
  sumVal: { fontSize: 12, fontWeight: "600", color: colors.text },
  grandRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 8,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#CBD5E1",
  },
  grandLabel: { fontSize: 14, fontWeight: "700", color: colors.text },
  grandVal: { fontSize: 18, fontWeight: "800", color: "#0F766E" },
  savingsText: { fontSize: 11, fontWeight: "700", color: "#15803D", textAlign: "right" },
  footer: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  saveOnlyBtn: {
    flex: 0.9,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
  },
  saveOnlyText: { fontSize: 13, fontWeight: "700", color: colors.text },
  saveReceiptBtn: {
    flex: 1.6,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: "#0F766E",
    alignItems: "center",
  },
  saveReceiptText: { fontSize: 13, fontWeight: "700", color: colors.white },
});
