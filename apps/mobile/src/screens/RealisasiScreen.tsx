import type { Category, SyncStatus, Transaction } from "@budget-hub/shared";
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
  listLocalCategories,
  listLocalTransactions,
  type LocalTransactionWithCategory,
} from "../db/queries";
import {
  deleteTransactionOffline,
  runFullSync,
  saveTransactionOffline,
} from "../db/syncService";
import { getReceiptImageSource } from "../lib/api";
import { parseReceiptImageMobile } from "../services/geminiReceiptMobile";
import { getDriveReceiptImageSourceMobile } from "../services/googleDriveClient";
import { getIntegrationMode } from "../services/integrationConfig";

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

function getSyncBadge(status: SyncStatus): { label: string; color: string; bg: string } {
  if (status === "SYNCED") {
    return { label: "Tersinkron", color: "#15803D", bg: "#DCFCE7" };
  }
  if (status === "PENDING_SYNC") {
    return { label: "Menunggu Sync", color: "#B45309", bg: "#FEF3C7" };
  }
  return { label: "Gagal Sync", color: "#B91C1C", bg: "#FEE2E2" };
}

const PAYMENT_METHODS = ["QRIS", "CASH", "DEBIT", "TRANSFER", "CC"];

interface RealisasiScreenProps {
  refreshTrigger: number;
  onDataChanged: () => void;
}

export function RealisasiScreen({
  refreshTrigger,
  onDataChanged,
}: RealisasiScreenProps) {
  const now = new Date();
  const [year] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [selectedCatFilter, setSelectedCatFilter] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<LocalTransactionWithCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal Tambah Transaksi
  const [showForm, setShowForm] = useState(false);
  const [amountInput, setAmountInput] = useState("");
  const [categoryId, setCategoryId] = useState("CAT-POKOK-01");
  const [txDate, setTxDate] = useState(now.toISOString().slice(0, 10));
  const [merchant, setMerchant] = useState("");
  const [description, setDescription] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("QRIS");
  const [recordedBy, setRecordedBy] = useState("Keluarga");
  const [localReceiptUri, setLocalReceiptUri] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [scanningReceipt, setScanningReceipt] = useState(false);

  // Modal Detail Transaksi & Preview Struk
  const [detailTx, setDetailTx] = useState<LocalTransactionWithCategory | null>(null);
  const [remoteReceiptSource, setRemoteReceiptSource] = useState<{
    uri: string;
    headers?: Record<string, string>;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cats, txs] = await Promise.all([
        listLocalCategories(),
        listLocalTransactions({ year, month, categoryId: selectedCatFilter }),
      ]);
      setCategories(cats);
      setTransactions(txs);
      if (cats.length > 0 && !cats.some((c) => c.category_id === categoryId)) {
        setCategoryId(cats[0].category_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat transaksi lokal");
    } finally {
      setLoading(false);
    }
  }, [year, month, selectedCatFilter, categoryId]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  useEffect(() => {
    let active = true;
    setRemoteReceiptSource(null);
    if (!detailTx || detailTx.local_receipt_uri || !detailTx.drive_file_id) {
      return;
    }
    (async () => {
      try {
        const mode = await getIntegrationMode();
        const src =
          mode === "standalone"
            ? await getDriveReceiptImageSourceMobile(detailTx.drive_file_id)
            : getReceiptImageSource(detailTx.tx_id);
        if (active) setRemoteReceiptSource(src);
      } catch {
        // Fallback ke backend source jika belum login Google
        if (active) setRemoteReceiptSource(getReceiptImageSource(detailTx.tx_id));
      }
    })();
    return () => {
      active = false;
    };
  }, [detailTx]);

  const handleScanReceipt = async (uriOverride?: string) => {
    const targetUri = uriOverride ?? localReceiptUri;
    if (!targetUri) {
      Alert.alert("Foto Struk Kosong", "Ambil atau pilih foto struk terlebih dahulu.");
      return;
    }
    setScanningReceipt(true);
    try {
      const parsed = await parseReceiptImageMobile({
        localUri: targetUri,
        categories,
      });
      if (parsed.amount > 0) setAmountInput(String(Math.round(parsed.amount)));
      if (parsed.merchant) setMerchant(parsed.merchant);
      if (parsed.tx_date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.tx_date)) {
        setTxDate(parsed.tx_date);
      }
      if (
        parsed.suggested_category_id &&
        categories.some((c) => c.category_id === parsed.suggested_category_id)
      ) {
        setCategoryId(parsed.suggested_category_id);
      }
      if (parsed.payment_method && PAYMENT_METHODS.includes(parsed.payment_method.toUpperCase())) {
        setPaymentMethod(parsed.payment_method.toUpperCase());
      }
      if (parsed.description) setDescription(parsed.description);
      Alert.alert(
        "Scan Struk Berhasil",
        `Terdeteksi: ${parsed.merchant || "-"} • ${formatRp(parsed.amount)} (Confidence ${Math.round((parsed.confidence ?? 0) * 100)}%)`
      );
    } catch (err) {
      Alert.alert(
        "Gagal Scan Struk AI",
        err instanceof Error ? err.message : "Pastikan Gemini API Key sudah diisi di Pengaturan."
      );
    } finally {
      setScanningReceipt(false);
    }
  };

  const pickImage = async (fromCamera: boolean) => {
    const perm = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!perm.granted) {
      Alert.alert("Izin Diperlukan", "Mohon izinkan akses kamera/galeri untuk melampirkan foto struk.");
      return;
    }

    const res = fromCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          quality: 0.7,
        });

    if (!res.canceled && res.assets[0]?.uri) {
      setLocalReceiptUri(res.assets[0].uri);
    }
  };

  const handleSave = async () => {
    const amount = Number(amountInput.replace(/[^\d]/g, ""));
    if (!amount || amount <= 0) {
      Alert.alert("Nominal Tidak Valid", "Masukkan nominal pengeluaran lebih dari 0.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
      Alert.alert("Tanggal Tidak Valid", "Gunakan format YYYY-MM-DD (contoh: 2026-12-17).");
      return;
    }

    setSaving(true);
    try {
      const [yStr, mStr] = txDate.split("-");
      const tx: Transaction = {
        tx_id: `TX-${Date.now()}`,
        tx_date: txDate,
        fiscal_year: Number(yStr),
        month: Number(mStr),
        category_id: categoryId,
        amount,
        merchant: merchant.trim(),
        description: description.trim(),
        payment_method: paymentMethod,
        source: "MOBILE_APP",
        recorded_by: recordedBy.trim() || "Keluarga",
        drive_file_id: "",
        drive_file_url: "",
        status: "CONFIRMED",
        created_at: new Date().toISOString(),
      };

      await saveTransactionOffline(tx, localReceiptUri);

      // Coba langsung sinkron ke server jika online; jika offline tetap aman di SQLite
      try {
        await runFullSync();
      } catch {
        // Offline mode — biarkan PENDING_SYNC di SQLite
      }

      setShowForm(false);
      setAmountInput("");
      setMerchant("");
      setDescription("");
      setLocalReceiptUri(null);
      await loadData();
      onDataChanged();
    } catch (err) {
      Alert.alert("Gagal Menyimpan", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (txId: string) => {
    await deleteTransactionOffline(txId);
    try {
      await runFullSync();
    } catch {
      // Offline mode
    }
    setDetailTx(null);
    await loadData();
    onDataChanged();
  };

  const totalMonthSpent = transactions.reduce((sum, t) => sum + t.amount, 0);

  return (
    <View style={styles.container}>
      {/* Header & Aksi Tambah */}
      <View style={styles.card}>
        <View style={styles.topRow}>
          <View>
            <Text style={styles.cardTitle}>
              Realisasi Bulan {String(month).padStart(2, "0")}/{year}
            </Text>
            <Text style={styles.cardSub}>
              Total: {formatRp(totalMonthSpent)} ({transactions.length} transaksi)
            </Text>
          </View>
          <TouchableOpacity style={styles.addBtn} onPress={() => setShowForm(true)}>
            <Text style={styles.addBtnText}>+ Catat</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.monthSwitchRow}>
          <TouchableOpacity
            style={styles.monthBtn}
            onPress={() => setMonth((m) => (m > 1 ? m - 1 : 12))}
          >
            <Text style={styles.monthBtnText}>◀ Bulan Prev</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.monthBtn}
            onPress={() => setMonth((m) => (m < 12 ? m + 1 : 1))}
          >
            <Text style={styles.monthBtnText}>Bulan Next ▶</Text>
          </TouchableOpacity>
        </View>

        {/* Filter Kategori Horizontal */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          <TouchableOpacity
            style={[styles.filterChip, !selectedCatFilter && styles.filterChipActive]}
            onPress={() => setSelectedCatFilter(null)}
          >
            <Text
              style={[styles.filterText, !selectedCatFilter && styles.filterTextActive]}
            >
              Semua
            </Text>
          </TouchableOpacity>
          {categories
            .filter((c) => c.type !== "INCOME")
            .map((cat) => {
              const active = selectedCatFilter === cat.category_id;
              return (
                <TouchableOpacity
                  key={cat.category_id}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  onPress={() => setSelectedCatFilter(cat.category_id)}
                >
                  <Text style={[styles.filterText, active && styles.filterTextActive]}>
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
        </ScrollView>
      </View>

      {loading && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color="#1D4ED8" />
          <Text style={styles.stateText}>Memuat transaksi Local...</Text>
        </View>
      )}

      {!loading && error && (
        <View style={styles.stateCard}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={loadData}>
            <Text style={styles.retryBtnText}>Muat Ulang</Text>
          </TouchableOpacity>
        </View>
      )}

      {!loading && !error && transactions.length === 0 && (
        <View style={styles.card}>
          <Text style={styles.emptyText}>
            Belum ada transaksi tercatat pada bulan ini. Tekan "+ Catat" untuk input manual + foto
            struk, atau kirim foto struk ke Telegram Bot.
          </Text>
        </View>
      )}

      {!loading && !error && transactions.length > 0 && (
        <View style={styles.txList}>
          {transactions.map((tx) => {
            const badge = getSyncBadge(tx.sync_status);
            const hasReceipt = Boolean(tx.local_receipt_uri || tx.drive_file_id);
            return (
              <TouchableOpacity
                key={tx.tx_id}
                style={styles.txCard}
                onPress={() => setDetailTx(tx)}
              >
                <View style={styles.txTop}>
                  <View style={styles.txMain}>
                    <Text style={styles.txMerchant}>
                      {tx.merchant || tx.description || tx.category_name}
                    </Text>
                    <Text style={styles.txMeta}>
                      {tx.tx_date} • {tx.category_name} • {tx.recorded_by}
                    </Text>
                  </View>
                  <Text style={styles.txAmount}>{formatRp(tx.amount)}</Text>
                </View>

                <View style={styles.txBottom}>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <Text style={[styles.badgeText, { color: badge.color }]}>
                      {badge.label}
                    </Text>
                  </View>
                  <Text style={styles.txSource}>
                    {tx.payment_method} {hasReceipt ? "• 🧾 Ada Struk" : ""}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Modal Form Tambah Realisasi */}
      <Modal visible={showForm} animationType="slide" onRequestClose={() => setShowForm(false)}>
        <ScrollView contentContainerStyle={styles.modalContainer}>
          <Text style={styles.modalTitle}>Catat Pengeluaran Baru</Text>

          <Text style={styles.label}>Nominal (Rp)</Text>
          <TextInput
            style={styles.input}
            keyboardType="numeric"
            value={amountInput}
            onChangeText={setAmountInput}
            placeholder="Contoh: 125000"
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.label}>Kategori</Text>
          <View style={styles.catGrid}>
            {categories
              .filter((c) => c.type !== "INCOME")
              .map((cat) => {
                const selected = cat.category_id === categoryId;
                return (
                  <TouchableOpacity
                    key={cat.category_id}
                    style={[styles.catChip, selected && styles.catChipActive]}
                    onPress={() => setCategoryId(cat.category_id)}
                  >
                    <Text style={[styles.catChipText, selected && styles.catChipTextActive]}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
          </View>

          <Text style={styles.label}>Tanggal (YYYY-MM-DD)</Text>
          <TextInput
            style={styles.input}
            value={txDate}
            onChangeText={setTxDate}
            placeholder="2026-12-17"
          />

          <Text style={styles.label}>Toko / Merchant</Text>
          <TextInput
            style={styles.input}
            value={merchant}
            onChangeText={setMerchant}
            placeholder="Contoh: Indomaret"
          />

          <Text style={styles.label}>Keterangan</Text>
          <TextInput
            style={styles.input}
            value={description}
            onChangeText={setDescription}
            placeholder="Belanja kebutuhan dapur"
          />

          <Text style={styles.label}>Metode Pembayaran</Text>
          <View style={styles.payRow}>
            {PAYMENT_METHODS.map((pm) => (
              <TouchableOpacity
                key={pm}
                style={[styles.payChip, paymentMethod === pm && styles.payChipActive]}
                onPress={() => setPaymentMethod(pm)}
              >
                <Text
                  style={[styles.payText, paymentMethod === pm && styles.payTextActive]}
                >
                  {pm}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>Pencatat</Text>
          <TextInput
            style={styles.input}
            value={recordedBy}
            onChangeText={setRecordedBy}
            placeholder="Ayah / Ibu"
          />

          <Text style={styles.label}>Foto Struk (Evident Google Drive)</Text>
          <View style={styles.photoBtnRow}>
            <TouchableOpacity style={styles.photoBtn} onPress={() => pickImage(true)}>
              <Text style={styles.photoBtnText}>📷 Kamera</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.photoBtn} onPress={() => pickImage(false)}>
              <Text style={styles.photoBtnText}>🖼️ Galeri</Text>
            </TouchableOpacity>
          </View>
          {localReceiptUri && (
            <View style={{ gap: 8 }}>
              <Image source={{ uri: localReceiptUri }} style={styles.previewImg} />
              <TouchableOpacity
                style={[styles.photoBtn, { backgroundColor: "#EFF6FF", borderColor: "#93C5FD" }]}
                onPress={() => handleScanReceipt()}
                disabled={scanningReceipt}
              >
                <Text style={[styles.photoBtnText, { color: "#1D4ED8" }]}>
                  {scanningReceipt ? "⏳ Memindai struk dengan Gemini..." : "✨ Scan Struk Otomatis (Gemini AI)"}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.modalActions}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setShowForm(false)}
              disabled={saving}
            >
              <Text style={styles.cancelBtnText}>Batal</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.saveBtn}
              onPress={handleSave}
              disabled={saving}
            >
              <Text style={styles.saveBtnText}>
                {saving ? "Menyimpan..." : "Simpan (Offline-First)"}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </Modal>

      {/* Modal Detail & Preview Struk */}
      <Modal
        visible={Boolean(detailTx)}
        animationType="slide"
        onRequestClose={() => setDetailTx(null)}
      >
        {detailTx && (
          <ScrollView contentContainerStyle={styles.modalContainer}>
            <Text style={styles.modalTitle}>Detail Transaksi</Text>
            <View style={styles.detailBox}>
              <Text style={styles.detailRow}>ID: {detailTx.tx_id}</Text>
              <Text style={styles.detailRow}>Tanggal: {detailTx.tx_date}</Text>
              <Text style={styles.detailRow}>Kategori: {detailTx.category_name}</Text>
              <Text style={styles.detailRow}>Nominal: {formatRp(detailTx.amount)}</Text>
              <Text style={styles.detailRow}>Toko: {detailTx.merchant || "-"}</Text>
              <Text style={styles.detailRow}>Catatan: {detailTx.description || "-"}</Text>
              <Text style={styles.detailRow}>Pembayaran: {detailTx.payment_method}</Text>
              <Text style={styles.detailRow}>Pencatat: {detailTx.recorded_by}</Text>
              <Text style={styles.detailRow}>Sumber: {detailTx.source}</Text>
              <Text style={styles.detailRow}>Status Sync: {detailTx.sync_status}</Text>
              {detailTx.sync_error && (
                <Text style={styles.errorText}>Error Sync: {detailTx.sync_error}</Text>
              )}
            </View>

            {detailTx.local_receipt_uri ? (
              <Image
                source={{ uri: detailTx.local_receipt_uri }}
                style={styles.previewImgLarge}
                resizeMode="contain"
              />
            ) : detailTx.drive_file_id && remoteReceiptSource ? (
              <Image
                source={remoteReceiptSource}
                style={styles.previewImgLarge}
                resizeMode="contain"
              />
            ) : (
              <Text style={styles.emptyText}>Tidak ada lampiran foto struk.</Text>
            )}

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.deleteBtn}
                onPress={() => handleDelete(detailTx.tx_id)}
              >
                <Text style={styles.saveBtnText}>Hapus Transaksi</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setDetailTx(null)}
              >
                <Text style={styles.cancelBtnText}>Tutup</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  cardTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  cardSub: { fontSize: 12, color: "#64748B", marginTop: 2 },
  addBtn: {
    backgroundColor: "#1D4ED8",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  addBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  monthSwitchRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },
  monthBtn: {
    flex: 1,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: "center",
  },
  monthBtnText: { fontSize: 12, fontWeight: "600", color: "#334155" },
  filterRow: { gap: 6, paddingTop: 10 },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#F1F5F9",
  },
  filterChipActive: { backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#1D4ED8" },
  filterText: { fontSize: 12, color: "#475569", fontWeight: "600" },
  filterTextActive: { color: "#1D4ED8" },
  stateCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 20,
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  stateText: { fontSize: 13, color: "#64748B" },
  errorText: { fontSize: 13, color: "#DC2626" },
  retryBtn: {
    backgroundColor: "#1D4ED8",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  emptyText: { fontSize: 13, color: "#64748B", lineHeight: 20 },
  txList: { gap: 10 },
  txCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    gap: 8,
  },
  txTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
  },
  txMain: { flex: 1 },
  txMerchant: { fontSize: 14, fontWeight: "700", color: "#0F172A" },
  txMeta: { fontSize: 11, color: "#64748B", marginTop: 2 },
  txAmount: { fontSize: 14, fontWeight: "700", color: "#0F172A" },
  txBottom: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 11, fontWeight: "700" },
  txSource: { fontSize: 11, color: "#64748B" },
  modalContainer: { padding: 20, gap: 10, backgroundColor: "#F8FAFC", flexGrow: 1 },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#0F172A", marginBottom: 4 },
  label: { fontSize: 12, fontWeight: "600", color: "#334155", marginTop: 4 },
  input: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#0F172A",
  },
  catGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
  },
  catChipActive: { borderColor: "#1D4ED8", backgroundColor: "#EFF6FF" },
  catChipText: { fontSize: 12, color: "#475569" },
  catChipTextActive: { color: "#1D4ED8", fontWeight: "700" },
  payRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  payChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
  },
  payChipActive: { borderColor: "#1D4ED8", backgroundColor: "#EFF6FF" },
  payText: { fontSize: 12, color: "#475569", fontWeight: "600" },
  payTextActive: { color: "#1D4ED8" },
  photoBtnRow: { flexDirection: "row", gap: 8 },
  photoBtn: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  photoBtnText: { fontSize: 13, fontWeight: "600", color: "#1E293B" },
  previewImg: { width: "100%", height: 180, borderRadius: 10, marginTop: 6 },
  previewImgLarge: {
    width: "100%",
    height: 300,
    borderRadius: 12,
    backgroundColor: "#E2E8F0",
  },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 12 },
  cancelBtn: {
    flex: 1,
    backgroundColor: "#E2E8F0",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  cancelBtnText: { color: "#1E293B", fontWeight: "700", fontSize: 13 },
  saveBtn: {
    flex: 2,
    backgroundColor: "#1D4ED8",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  deleteBtn: {
    flex: 1,
    backgroundColor: "#DC2626",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  saveBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  detailBox: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 14,
    gap: 6,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  detailRow: { fontSize: 13, color: "#1E293B" },
});
