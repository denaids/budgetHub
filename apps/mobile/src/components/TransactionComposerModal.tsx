import {
  buildOcrRecommendedNote,
  isSavingsBudgetCategory,
  normalizeOcrPaymentMethod,
  type Account,
  type OcrDraftItem,
  type V2Category,
  type V2TransactionSource,
  type V2TransactionStatus,
  type V2TransactionType,
  type Workspace,
  type WorkspaceMember,
} from "@budget-hub/shared";
import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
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
  listAccounts,
  listSavingsGoals,
  listV2Categories,
  listWorkspaceMembers,
  saveV2Transaction,
  type SavingsGoalRich,
  type V2TransactionRich,
} from "../db/repositories";
import { defaultReceiptExtractionProvider } from "../services/geminiReceiptMobile";
import { getIntegrationConfig } from "../services/integrationConfig";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

const PAYMENT_METHODS = ["CASH", "QRIS", "DEBIT", "TRANSFER", "CC"];

export interface TransactionComposerModalProps {
  visible: boolean;
  workspace: Workspace;
  initialType?: V2TransactionType;
  initialSavingsGoalId?: string | null;
  autoStartScan?: boolean;
  editingTransaction?: V2TransactionRich | null;
  onClose: () => void;
  onSaved: () => void;
}

export function TransactionComposerModal({
  visible,
  workspace,
  initialType = "expense",
  initialSavingsGoalId = null,
  autoStartScan = false,
  editingTransaction = null,
  onClose,
  onSaved,
}: TransactionComposerModalProps) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<V2Category[]>([]);
  const [savingsGoals, setSavingsGoals] = useState<SavingsGoalRich[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [enableDriveUpload, setEnableDriveUpload] = useState(false);

  const [txType, setTxType] = useState<V2TransactionType>(initialType);
  const [amountInput, setAmountInput] = useState("");
  const [accountId, setAccountId] = useState<string>("");
  const [destinationAccountId, setDestinationAccountId] = useState<string>("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [savingsGoalId, setSavingsGoalId] = useState<string | null>(null);
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [merchant, setMerchant] = useState("");
  const [note, setNote] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [payerUserId, setPayerUserId] = useState<string | null>(null);
  const [beneficiaryUserId, setBeneficiaryUserId] = useState<string | null>(null);
  const [source, setSource] = useState<V2TransactionSource>("manual");
  const [localReceiptUri, setLocalReceiptUri] = useState<string | null>(null);

  // OCR Draft Review state
  const [ocrReviewBanner, setOcrReviewBanner] = useState<{
    warnings: string[];
    missingFields: string[];
    items: OcrDraftItem[];
  } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadFormOptions = useCallback(async () => {
    const [accs, cats, goals, mbrs, cfg] = await Promise.all([
      listAccounts(workspace.id, false),
      listV2Categories(workspace.id, false),
      listSavingsGoals(workspace.id),
      listWorkspaceMembers(workspace.id),
      getIntegrationConfig(),
    ]);
    setAccounts(accs);
    setCategories(cats);
    setSavingsGoals(goals);
    setMembers(mbrs);
    setHasGeminiKey(Boolean(cfg.geminiApiKey));
    setEnableDriveUpload(cfg.enableDriveReceiptUpload);

    if (editingTransaction) {
      setTxType(editingTransaction.type);
      setAmountInput(String(editingTransaction.amount));
      setAccountId(editingTransaction.account_id ?? accs[0]?.id ?? "");
      setDestinationAccountId(
        editingTransaction.destination_account_id ?? accs[1]?.id ?? ""
      );
      setCategoryId(editingTransaction.category_id ?? "");
      setSavingsGoalId(editingTransaction.savings_goal_id ?? null);
      setTxDate(editingTransaction.transaction_date);
      setMerchant(editingTransaction.merchant);
      setNote(editingTransaction.note);
      setPaymentMethod(editingTransaction.payment_method);
      setPayerUserId(editingTransaction.payer_user_id);
      setBeneficiaryUserId(editingTransaction.beneficiary_user_id);
      setSource(editingTransaction.source);
      setLocalReceiptUri(editingTransaction.receipt?.local_uri ?? null);

      const items = await getTransactionItems(editingTransaction.id);
      if (editingTransaction.status === "draft" || items.length > 0) {
        setOcrReviewBanner({
          warnings:
            editingTransaction.status === "draft"
              ? ["Draft OCR: Pilih Akun & Kategori lalu konfirmasi sebelum diposting."]
              : [],
          missingFields: [],
          items: items.map((it) => ({
            name: it.name,
            quantity: it.quantity_milli ? it.quantity_milli / 1000 : null,
            unitPrice: it.unit_price,
            lineTotal: it.line_total,
          })),
        });
      } else {
        setOcrReviewBanner(null);
      }
    } else {
      setTxType(initialType);
      setAmountInput("");
      const defaultSourceAcc = accs[0]?.id ?? "";
      setAccountId(defaultSourceAcc);

      const preselectedGoal = initialSavingsGoalId
        ? (goals.find((g) => g.id === initialSavingsGoalId) ?? null)
        : null;
      const defaultSavingsCats = cats.filter(
        (c) => c.type === "expense" && isSavingsBudgetCategory(c)
      );

      if (initialType === "transfer" && preselectedGoal) {
        setSavingsGoalId(preselectedGoal.id);
        const preferredDest =
          preselectedGoal.linked_account_id &&
          preselectedGoal.linked_account_id !== defaultSourceAcc
            ? preselectedGoal.linked_account_id
            : (accs.find((a) => a.id !== defaultSourceAcc)?.id ?? defaultSourceAcc);
        setDestinationAccountId(preferredDest);
        setCategoryId(defaultSavingsCats[0]?.id ?? "");
        setMerchant(`Tabungan: ${preselectedGoal.name}`);
      } else {
        setSavingsGoalId(null);
        setDestinationAccountId(accs[1]?.id ?? accs[0]?.id ?? "");
        const defaultCats = cats.filter(
          (c) => c.type === (initialType === "income" ? "income" : "expense")
        );
        setCategoryId(
          initialType === "transfer" || autoStartScan
            ? ""
            : (defaultCats[0]?.id ?? "")
        );
        setMerchant("");
      }

      setTxDate(new Date().toISOString().slice(0, 10));
      setNote("");
      setPaymentMethod(initialType === "transfer" ? "TRANSFER" : "CASH");
      setPayerUserId(null);
      setBeneficiaryUserId(null);
      setSource(autoStartScan ? "ocr" : "manual");
      setLocalReceiptUri(null);
      setOcrReviewBanner(null);
    }
  }, [workspace.id, editingTransaction, initialType, initialSavingsGoalId, autoStartScan]);

  useEffect(() => {
    if (visible) {
      loadFormOptions();
    }
  }, [visible, loadFormOptions]);

  const filteredCategories = categories.filter((c) =>
    txType === "income" ? c.type === "income" : c.type === "expense"
  );
  const savingsBudgetCategories = categories.filter(
    (c) => c.type === "expense" && isSavingsBudgetCategory(c)
  );

  const pickAndOptionallyScan = async (fromCamera: boolean, triggerOcr: boolean) => {
    const perm = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!perm.granted) {
      Alert.alert("Izin Diperlukan", "Izinkan akses kamera/galeri untuk melampirkan struk.");
      return;
    }

    // Compress image (quality: 0.55) before any API upload per FR-OCR-02
    const res = fromCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.55 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          quality: 0.55,
        });

    if (res.canceled || !res.assets[0]?.uri) return;
    const uri = res.assets[0].uri;
    setLocalReceiptUri(uri);

    if (triggerOcr) {
      await runOcrDraftExtraction(uri);
    }
  };

  const runOcrDraftExtraction = async (uriOverride?: string) => {
    const uri = uriOverride ?? localReceiptUri;
    if (!uri) {
      Alert.alert("Pilih Foto Struk", "Ambil atau pilih foto struk terlebih dahulu.");
      return;
    }
    if (!hasGeminiKey) {
      Alert.alert(
        "OCR Nonaktif",
        "Isi Gemini API Key (BYOK) terlebih dahulu di menu Pengaturan untuk mengaktifkan ekstraksi struk AI."
      );
      return;
    }

    setScanning(true);
    try {
      const result = await defaultReceiptExtractionProvider.extractReceiptDraft({
        localUri: uri,
        categories: filteredCategories,
      });

      setSource("ocr");
      if (result.draft.total !== null) {
        setAmountInput(String(result.draft.total));
      }
      if (result.draft.merchant) {
        setMerchant(result.draft.merchant);
      }
      if (result.draft.transactionDate) {
        setTxDate(result.draft.transactionDate);
      }

      // 1. Auto-fill recommended summary note when items/summary exist on receipt
      const recommendedNote = buildOcrRecommendedNote(result.draft);
      if (recommendedNote) {
        setNote(recommendedNote);
      }

      // 2. Auto-fill recommended category if Gemini matched one of user's active categories
      const rawCat = result.draft.suggestedCategoryId?.trim() || "";
      if (rawCat) {
        const matchedCat = filteredCategories.find(
          (c) =>
            c.id === rawCat ||
            c.id.endsWith(`-${rawCat}`) ||
            c.name.toLowerCase() === rawCat.toLowerCase()
        );
        if (matchedCat) {
          setCategoryId(matchedCat.id);
        }
      }

      // 3. Auto-fill payment method (& matching wallet/account) ONLY if printed on receipt
      const normalizedPm = normalizeOcrPaymentMethod(result.draft.paymentMethod);
      if (normalizedPm) {
        setPaymentMethod(normalizedPm);
        const preferredAccType =
          normalizedPm === "QRIS"
            ? "ewallet"
            : normalizedPm === "CASH"
              ? "cash"
              : "bank";
        const matchedAcc = accounts.find((a) => a.type === preferredAccType);
        if (matchedAcc) {
          setAccountId(matchedAcc.id);
        }
      }

      const extraUncertainties = result.draft.notes.filter(Boolean);
      setOcrReviewBanner({
        warnings: [...result.warnings, ...extraUncertainties],
        missingFields: result.missingFields,
        items: result.draft.items,
      });
    } catch (err) {
      Alert.alert(
        "Gagal Ekstraksi Struk",
        err instanceof Error ? err.message : "Respons AI tidak valid."
      );
    } finally {
      setScanning(false);
    }
  };

  const handleSave = async (targetStatus: V2TransactionStatus) => {
    const cleanDigits = amountInput.replace(/[^\d]/g, "");
    const amount = Number(cleanDigits);
    if (!amount || amount <= 0) {
      Alert.alert("Nominal Wajib Diisi", "Masukkan nominal Rupiah bulat lebih dari 0.");
      return;
    }
    if (!accountId) {
      Alert.alert("Pilih Akun", "Pilih akun/dompet terlebih dahulu.");
      return;
    }
    if (txType === "transfer") {
      if (!destinationAccountId || destinationAccountId === accountId) {
        Alert.alert(
          "Akun Tujuan Tidak Valid",
          "Pilih akun tujuan yang berbeda dari akun sumber untuk transfer."
        );
        return;
      }
    } else if (targetStatus === "posted" && !categoryId) {
      Alert.alert(
        "Konfirmasi Kategori",
        "Pilih kategori terlebih dahulu sebelum memposting transaksi."
      );
      return;
    }

    setSaving(true);
    try {
      await saveV2Transaction({
        id: editingTransaction?.id,
        workspaceId: workspace.id,
        type: txType,
        accountId,
        destinationAccountId: txType === "transfer" ? destinationAccountId : null,
        categoryId: categoryId || null,
        savingsGoalId: txType === "transfer" ? savingsGoalId : null,
        amount,
        transactionDate: txDate,
        merchant,
        note,
        paymentMethod,
        payerUserId: workspace.type === "family" ? payerUserId : null,
        beneficiaryUserId: workspace.type === "family" ? beneficiaryUserId : null,
        source,
        status: targetStatus,
        localReceiptUri,
        enableDriveUpload,
        items: ocrReviewBanner?.items.map((it) => ({
          name: it.name,
          quantityMilli: it.quantity ? Math.round(it.quantity * 1000) : null,
          unitPrice: it.unitPrice,
          lineTotal: it.lineTotal,
        })),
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
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={{ backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.title}>
              {editingTransaction ? "Detail / Edit Transaksi" : "Catat Transaksi"}
            </Text>
            <Text style={styles.sub}>Workspace: {workspace.name}</Text>
          </View>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>Tutup</Text>
          </TouchableOpacity>
        </View>

        {/* Type Selector */}
        <View style={styles.typeRow}>
          {(
            [
              { key: "expense", label: "Pengeluaran" },
              { key: "income", label: "Pemasukan" },
              { key: "transfer", label: "Transfer Akun" },
            ] as { key: V2TransactionType; label: string }[]
          ).map((t) => (
            <TouchableOpacity
              key={t.key}
              style={[styles.typeChip, txType === t.key && styles.typeChipActive]}
              onPress={() => {
                setTxType(t.key);
                if (t.key === "transfer") {
                  setCategoryId("");
                  setPaymentMethod("TRANSFER");
                } else {
                  setSavingsGoalId(null);
                  const matching = categories.filter((c) =>
                    t.key === "income" ? c.type === "income" : c.type === "expense"
                  );
                  if (!matching.some((c) => c.id === categoryId)) {
                    setCategoryId(source === "ocr" ? "" : (matching[0]?.id ?? ""));
                  }
                }
              }}
            >
              <Text
                style={[styles.typeChipText, txType === t.key && styles.typeChipTextActive]}
              >
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Prominent Integer Rupiah Input */}
        <View style={styles.amountCard}>
          <Text style={styles.amountLabel}>Nominal (Integer Rupiah)</Text>
          <View style={styles.amountInputRow}>
            <Text style={styles.rpPrefix}>Rp</Text>
            <TextInput
              style={styles.amountInput}
              keyboardType="numeric"
              value={amountInput}
              onChangeText={(txt) => setAmountInput(txt.replace(/[^\d]/g, ""))}
              placeholder="0"
              placeholderTextColor="#94A3B8"
            />
          </View>
          {Number(amountInput) > 0 && (
            <Text style={styles.amountFormatted}>
              Rp {Number(amountInput).toLocaleString("id-ID")}
            </Text>
          )}
        </View>

        {/* Receipt & Gemini OCR Draft Box */}
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Lampiran Struk & Ekstraksi AI (Opsional)</Text>
          <View style={styles.row}>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => pickAndOptionallyScan(true, false)}
            >
              <Text style={styles.secondaryBtnText}>Kamera</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => pickAndOptionallyScan(false, false)}
            >
              <Text style={styles.secondaryBtnText}>Galeri</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.ocrBtn, (!hasGeminiKey || scanning) && styles.disabled]}
              onPress={() =>
                localReceiptUri
                  ? runOcrDraftExtraction()
                  : pickAndOptionallyScan(false, true)
              }
              disabled={!hasGeminiKey || scanning}
            >
              {scanning ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.ocrBtnText}>
                  {hasGeminiKey ? "Ekstrak Draft AI" : "OCR Nonaktif"}
                </Text>
              )}
            </TouchableOpacity>
          </View>

          {localReceiptUri && (
            <Image source={{ uri: localReceiptUri }} style={styles.receiptPreview} />
          )}

          {ocrReviewBanner && (
            <View style={styles.ocrBanner}>
              <Text style={styles.ocrBannerTitle}>
                Review Draft AI — Mohon Periksa & Konfirmasi Manual
              </Text>
              {ocrReviewBanner.missingFields.length > 0 && (
                <Text style={styles.ocrWarningText}>
                  • Field belum terbaca: {ocrReviewBanner.missingFields.join(", ")}
                </Text>
              )}
              {ocrReviewBanner.warnings.map((w, idx) => (
                <Text key={idx} style={styles.ocrWarningText}>
                  • {w}
                </Text>
              ))}
              {ocrReviewBanner.items.length > 0 && (
                <View style={styles.ocrItemsBox}>
                  <Text style={styles.ocrItemsTitle}>
                    Rincian Item Terbaca ({ocrReviewBanner.items.length}):
                  </Text>
                  {ocrReviewBanner.items.map((it, i) => (
                    <Text key={i} style={styles.ocrItemLine}>
                      - {it.name}{" "}
                      {it.lineTotal !== null
                        ? `(Rp ${it.lineTotal.toLocaleString("id-ID")})`
                        : ""}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>

        {/* Account & Category Selection */}
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>
            {txType === "transfer" ? "Akun Sumber" : "Akun / Dompet"}
          </Text>
          <View style={styles.chipWrap}>
            {accounts.map((acc) => (
              <TouchableOpacity
                key={acc.id}
                style={[styles.selectChip, accountId === acc.id && styles.selectChipActive]}
                onPress={() => setAccountId(acc.id)}
              >
                <Text
                  style={[
                    styles.selectChipText,
                    accountId === acc.id && styles.selectChipTextActive,
                  ]}
                >
                  {acc.name}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {txType === "transfer" ? (
            <>
              <Text style={styles.sectionLabel}>Akun Tujuan Transfer</Text>
              <View style={styles.chipWrap}>
                {accounts.map((acc) => (
                  <TouchableOpacity
                    key={acc.id}
                    style={[
                      styles.selectChip,
                      destinationAccountId === acc.id && styles.selectChipActive,
                    ]}
                    onPress={() => setDestinationAccountId(acc.id)}
                  >
                    <Text
                      style={[
                        styles.selectChipText,
                        destinationAccountId === acc.id && styles.selectChipTextActive,
                      ]}
                    >
                      {acc.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Integrated Savings Goal & Savings Budget Realization */}
              <View style={styles.savingsAllocBox}>
                <Text style={styles.savingsAllocTitle}>
                  Realisasi Tabungan (Opsional — Otomatis Update Saldo Goal & Budget)
                </Text>

                <Text style={styles.sectionLabel}>Alokasikan ke Target Tabungan</Text>
                <View style={styles.chipWrap}>
                  <TouchableOpacity
                    style={[
                      styles.selectChip,
                      savingsGoalId === null && styles.selectChipActive,
                    ]}
                    onPress={() => setSavingsGoalId(null)}
                  >
                    <Text
                      style={[
                        styles.selectChipText,
                        savingsGoalId === null && styles.selectChipTextActive,
                      ]}
                    >
                      Transfer Biasa
                    </Text>
                  </TouchableOpacity>
                  {savingsGoals.map((g) => (
                    <TouchableOpacity
                      key={g.id}
                      style={[
                        styles.selectChip,
                        savingsGoalId === g.id && styles.selectChipActive,
                      ]}
                      onPress={() => {
                        setSavingsGoalId(g.id);
                        if (g.linked_account_id && g.linked_account_id !== accountId) {
                          setDestinationAccountId(g.linked_account_id);
                        }
                        if (!categoryId && savingsBudgetCategories[0]) {
                          setCategoryId(savingsBudgetCategories[0].id);
                        }
                        if (!merchant.trim()) {
                          setMerchant(`Tabungan: ${g.name}`);
                        }
                      }}
                    >
                      <Text
                        style={[
                          styles.selectChipText,
                          savingsGoalId === g.id && styles.selectChipTextActive,
                        ]}
                      >
                        {g.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {savingsBudgetCategories.length > 0 && (
                  <>
                    <Text style={styles.sectionLabel}>Hitung ke Pos Budget Tabungan</Text>
                    <View style={styles.chipWrap}>
                      <TouchableOpacity
                        style={[
                          styles.selectChip,
                          categoryId === "" && styles.selectChipActive,
                        ]}
                        onPress={() => setCategoryId("")}
                      >
                        <Text
                          style={[
                            styles.selectChipText,
                            categoryId === "" && styles.selectChipTextActive,
                          ]}
                        >
                          Tidak Dihitung ke Budget
                        </Text>
                      </TouchableOpacity>
                      {savingsBudgetCategories.map((cat) => (
                        <TouchableOpacity
                          key={cat.id}
                          style={[
                            styles.selectChip,
                            categoryId === cat.id && styles.selectChipActive,
                          ]}
                          onPress={() => setCategoryId(cat.id)}
                        >
                          <Text
                            style={[
                              styles.selectChipText,
                              categoryId === cat.id && styles.selectChipTextActive,
                            ]}
                          >
                            {cat.name}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}
              </View>
            </>
          ) : (
            <>
              <Text style={styles.sectionLabel}>
                Kategori {categoryId ? "" : "(Wajib Dipilih User)"}
              </Text>
              <View style={styles.chipWrap}>
                {filteredCategories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[
                      styles.selectChip,
                      categoryId === cat.id && styles.selectChipActive,
                    ]}
                    onPress={() => setCategoryId(cat.id)}
                  >
                    <Text
                      style={[
                        styles.selectChipText,
                        categoryId === cat.id && styles.selectChipTextActive,
                      ]}
                    >
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
        </View>

        {/* Metadata Form */}
        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Tanggal Transaksi (YYYY-MM-DD)</Text>
          <TextInput
            style={styles.input}
            value={txDate}
            onChangeText={setTxDate}
            placeholder="2026-12-21"
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.sectionLabel}>Toko / Merchant / Penerima</Text>
          <TextInput
            style={styles.input}
            value={merchant}
            onChangeText={setMerchant}
            placeholder="Contoh: Indomaret / PLN / Gaji"
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.sectionLabel}>Catatan (Opsional)</Text>
          <TextInput
            style={styles.input}
            value={note}
            onChangeText={setNote}
            placeholder="Keterangan singkat"
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.sectionLabel}>Metode Pembayaran</Text>
          <View style={styles.chipWrap}>
            {PAYMENT_METHODS.map((pm) => (
              <TouchableOpacity
                key={pm}
                style={[styles.selectChip, paymentMethod === pm && styles.selectChipActive]}
                onPress={() => setPaymentMethod(pm)}
              >
                <Text
                  style={[
                    styles.selectChipText,
                    paymentMethod === pm && styles.selectChipTextActive,
                  ]}
                >
                  {pm}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {workspace.type === "family" && members.length > 0 && (
            <>
              <Text style={styles.sectionLabel}>Dibayar Oleh (Anggota Keluarga)</Text>
              <View style={styles.chipWrap}>
                {members.map((m) => (
                  <TouchableOpacity
                    key={m.id}
                    style={[
                      styles.selectChip,
                      payerUserId === m.user_id && styles.selectChipActive,
                    ]}
                    onPress={() =>
                      setPayerUserId(payerUserId === m.user_id ? null : m.user_id)
                    }
                  >
                    <Text
                      style={[
                        styles.selectChipText,
                        payerUserId === m.user_id && styles.selectChipTextActive,
                      ]}
                    >
                      {m.display_name || m.email}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
        </View>

        <View style={styles.footerActions}>
          {source === "ocr" && (
            <TouchableOpacity
              style={[styles.draftBtn, saving && styles.disabled]}
              onPress={() => handleSave("draft")}
              disabled={saving}
            >
              <Text style={styles.draftBtnText}>Simpan sbg Draft</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.postBtn, saving && styles.disabled]}
            onPress={() => handleSave("posted")}
            disabled={saving}
          >
            <Text style={styles.postBtnText}>
              {saving
                ? "Menyimpan..."
                : source === "ocr"
                  ? "Konfirmasi & Posting"
                  : "Simpan Transaksi"}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
      </KeyboardAwareModalView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 18, fontWeight: "700", color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  closeBtn: {
    backgroundColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  closeBtnText: { fontSize: 12, fontWeight: "700", color: colors.text },
  typeRow: { flexDirection: "row", gap: 8 },
  typeChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  typeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  typeChipText: { fontSize: 12, fontWeight: "700", color: colors.muted },
  typeChipTextActive: { color: colors.white },
  amountCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1.5,
    borderColor: colors.primary,
    gap: 4,
  },
  amountLabel: { fontSize: 12, fontWeight: "600", color: colors.muted },
  amountInputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  rpPrefix: { fontSize: 22, fontWeight: "700", color: colors.primary },
  amountInput: {
    flex: 1,
    fontSize: 28,
    fontWeight: "700",
    color: colors.text,
    paddingVertical: 4,
  },
  amountFormatted: { fontSize: 12, fontWeight: "600", color: colors.primary },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  sectionLabel: { fontSize: 12, fontWeight: "700", color: colors.text, marginTop: 2 },
  row: { flexDirection: "row", gap: 8 },
  secondaryBtn: {
    flex: 1,
    backgroundColor: colors.surface,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
  },
  secondaryBtnText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  ocrBtn: {
    flex: 1.3,
    backgroundColor: "#0F766E",
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
  },
  ocrBtnText: { fontSize: 12, fontWeight: "700", color: "#FFFFFF" },
  receiptPreview: {
    width: "100%",
    height: 150,
    borderRadius: 10,
    resizeMode: "cover",
    marginTop: 4,
  },
  ocrBanner: {
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#F59E0B",
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  ocrBannerTitle: { fontSize: 12, fontWeight: "700", color: "#92400E" },
  ocrWarningText: { fontSize: 11, color: "#B45309", lineHeight: 16 },
  ocrItemsBox: { marginTop: 4, gap: 2 },
  ocrItemsTitle: { fontSize: 11, fontWeight: "700", color: "#78350F" },
  ocrItemLine: { fontSize: 11, color: "#78350F" },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  selectChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  selectChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  selectChipText: { fontSize: 12, fontWeight: "600", color: colors.text },
  selectChipTextActive: { color: colors.white },
  savingsAllocBox: {
    marginTop: 6,
    backgroundColor: "#F0FDFA",
    borderWidth: 1,
    borderColor: "#99F6E4",
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  savingsAllocTitle: { fontSize: 11, fontWeight: "700", color: "#0F766E" },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.background,
  },
  footerActions: { flexDirection: "row", gap: 8, marginBottom: 16 },
  draftBtn: {
    flex: 1,
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#F59E0B",
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: "center",
  },
  draftBtnText: { fontSize: 13, fontWeight: "700", color: "#92400E" },
  postBtn: {
    flex: 1.8,
    backgroundColor: colors.primary,
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: "center",
  },
  postBtnText: { fontSize: 14, fontWeight: "700", color: colors.white },
  disabled: { opacity: 0.55 },
});
