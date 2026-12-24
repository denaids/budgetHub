import {
  PERSONAL_TO_FAMILY_CONTRIBUTION_TAG,
  PERSONAL_TO_FAMILY_SHARED_TAG,
  type Account,
  type V2Category,
  type V2TransactionType,
  type Workspace,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { BusinessReceiptModal } from "../components/BusinessReceiptModal";
import { SharePersonalTxToFamilyModal } from "../components/PersonalFamilyBridgeModals";
import {
  getMonthDateBounds,
  listAccounts,
  listV2Categories,
  listV2Transactions,
  softDeleteV2Transaction,
  type V2TransactionRich,
} from "../db/repositories";
import { colors } from "../theme/colors";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

type TypeFilter = "all" | V2TransactionType | "draft";

interface ActivityScreenProps {
  workspace: Workspace;
  refreshTrigger: number;
  onAddTransaction: () => void;
  onAddBusinessSale?: () => void;
  onEditTransaction: (tx: V2TransactionRich) => void;
  onDataChanged: () => void;
}

export function ActivityScreen({
  workspace,
  refreshTrigger,
  onAddTransaction,
  onAddBusinessSale,
  onEditTransaction,
  onDataChanged,
}: ActivityScreenProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState<number | null>(now.getMonth() + 1);
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [accountFilter, setAccountFilter] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<V2Category[]>([]);
  const [transactions, setTransactions] = useState<V2TransactionRich[]>([]);
  const [sharingTx, setSharingTx] = useState<V2TransactionRich | null>(null);
  const [receiptTx, setReceiptTx] = useState<V2TransactionRich | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const bounds = month
        ? getMonthDateBounds(year, month)
        : { startDate: `${year}-01-01`, endDate: `${year}-12-31` };

      const [accs, cats, txs] = await Promise.all([
        listAccounts(workspace.id, false),
        listV2Categories(workspace.id, false),
        listV2Transactions({
          workspaceId: workspace.id,
          startDate: bounds.startDate,
          endDate: bounds.endDate,
          accountId: accountFilter,
          categoryId: categoryFilter,
          type:
            typeFilter === "all" || typeFilter === "draft" ? null : typeFilter,
          status: typeFilter === "draft" ? "draft" : "all",
          searchQuery,
        }),
      ]);

      setAccounts(accs);
      setCategories(cats);
      setTransactions(txs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat aktivitas.");
    } finally {
      setLoading(false);
    }
  }, [workspace.id, year, month, accountFilter, categoryFilter, typeFilter, searchQuery]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const handleConfirmDelete = (tx: V2TransactionRich) => {
    Alert.alert(
      "Hapus Transaksi",
      `Hapus transaksi "${tx.merchant || tx.category_name || tx.type}" (${formatRp(tx.amount)})? Penghapusan disinkronkan sebagai tombstone.`,
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Hapus",
          style: "destructive",
          onPress: async () => {
            await softDeleteV2Transaction(workspace.id, tx.id);
            await loadData();
            onDataChanged();
          },
        },
      ]
    );
  };

  return (
    <View style={styles.container}>
      {/* Search & Filters Card */}
      <View style={styles.card}>
        <View style={styles.topRow}>
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Cari toko, catatan..."
            placeholderTextColor="#94A3B8"
          />
          {workspace.type === "business" && onAddBusinessSale && (
            <TouchableOpacity
              style={[styles.addBtn, { backgroundColor: "#0F766E" }]}
              onPress={onAddBusinessSale}
            >
              <Text style={styles.addBtnText}>+ Jual</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.addBtn} onPress={onAddTransaction}>
            <Text style={styles.addBtnText}>+ Catat</Text>
          </TouchableOpacity>
        </View>

        {/* Month Selector */}
        <View style={styles.periodRow}>
          <TouchableOpacity
            style={styles.smallBtn}
            onPress={() => {
              if (!month) {
                setYear((y) => y - 1);
              } else {
                const prev = new Date(year, month - 2, 1);
                setYear(prev.getFullYear());
                setMonth(prev.getMonth() + 1);
              }
            }}
          >
            <Text style={styles.smallBtnText}>◀</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setMonth((m) => (m === null ? now.getMonth() + 1 : null))}
          >
            <Text style={styles.periodLabel}>
              {month ? `${MONTH_NAMES[month - 1]} ${year}` : `Semua Bulan ${year}`} (Ketuk Ubah)
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.smallBtn}
            onPress={() => {
              if (!month) {
                setYear((y) => y + 1);
              } else {
                const next = new Date(year, month, 1);
                setYear(next.getFullYear());
                setMonth(next.getMonth() + 1);
              }
            }}
          >
            <Text style={styles.smallBtnText}>▶</Text>
          </TouchableOpacity>
        </View>

        {/* Type Filter */}
        <View style={styles.chipWrap}>
          {(
            [
              { key: "all", label: "Semua" },
              { key: "expense", label: "Pengeluaran" },
              { key: "income", label: "Pemasukan" },
              { key: "transfer", label: "Transfer" },
              { key: "draft", label: "Draft OCR" },
            ] as { key: TypeFilter; label: string }[]
          ).map((f) => (
            <TouchableOpacity
              key={f.key}
              style={[styles.filterChip, typeFilter === f.key && styles.filterChipActive]}
              onPress={() => setTypeFilter(f.key)}
            >
              <Text
                style={[
                  styles.filterChipText,
                  typeFilter === f.key && styles.filterChipTextActive,
                ]}
              >
                {f.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Account Filter */}
        <View style={styles.chipWrap}>
          <TouchableOpacity
            style={[styles.filterChip, accountFilter === null && styles.filterChipActive]}
            onPress={() => setAccountFilter(null)}
          >
            <Text
              style={[
                styles.filterChipText,
                accountFilter === null && styles.filterChipTextActive,
              ]}
            >
              Semua Akun
            </Text>
          </TouchableOpacity>
          {accounts.map((acc) => (
            <TouchableOpacity
              key={acc.id}
              style={[styles.filterChip, accountFilter === acc.id && styles.filterChipActive]}
              onPress={() => setAccountFilter(acc.id)}
            >
              <Text
                style={[
                  styles.filterChipText,
                  accountFilter === acc.id && styles.filterChipTextActive,
                ]}
              >
                {acc.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Category Filter */}
        {categoryFilter && (
          <TouchableOpacity
            style={styles.clearFilterBtn}
            onPress={() => setCategoryFilter(null)}
          >
            <Text style={styles.clearFilterText}>
              Filter Kategori Aktif (Ketuk Hapus Filter)
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {loading && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      )}

      {!loading && error && (
        <View style={styles.stateCard}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.addBtn} onPress={loadData}>
            <Text style={styles.addBtnText}>Muat Ulang</Text>
          </TouchableOpacity>
        </View>
      )}

      {!loading && !error && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            Daftar Aktivitas ({transactions.length})
          </Text>

          {transactions.length === 0 ? (
            <Text style={styles.emptyText}>
              Tidak ada transaksi yang cocok dengan filter saat ini.
            </Text>
          ) : (
            transactions.map((tx) => {
              const isSharedToFamily = tx.note.includes(PERSONAL_TO_FAMILY_SHARED_TAG);
              const isBridgeContribution = tx.note.includes(
                PERSONAL_TO_FAMILY_CONTRIBUTION_TAG
              );
              const displayNote = tx.note
                .replace(PERSONAL_TO_FAMILY_SHARED_TAG, "")
                .replace(PERSONAL_TO_FAMILY_CONTRIBUTION_TAG, "")
                .trim();
              const canShareToFamily =
                workspace.type === "personal" &&
                tx.status === "posted" &&
                tx.type !== "transfer" &&
                !isBridgeContribution;

              return (
                <View key={tx.id} style={styles.txItem}>
                  <TouchableOpacity
                    style={{ flex: 1 }}
                    onPress={() => onEditTransaction(tx)}
                  >
                    <View style={styles.txTitleRow}>
                      <Text style={styles.txTitle}>
                        {tx.merchant ||
                          (tx.type === "transfer"
                            ? `${tx.account_name} → ${tx.destination_account_name}`
                            : tx.category_name || "Transaksi")}
                      </Text>
                      {tx.status === "draft" && (
                        <View style={styles.draftBadge}>
                          <Text style={styles.draftBadgeText}>DRAFT OCR</Text>
                        </View>
                      )}
                      {isSharedToFamily && (
                        <View style={styles.sharedBadge}>
                          <Text style={styles.sharedBadgeText}>KE KELUARGA</Text>
                        </View>
                      )}
                      {workspace.type === "business" &&
                        ((tx.discount_amount ?? 0) > 0 ||
                          (tx.subtotal_amount !== null &&
                            tx.subtotal_amount !== undefined &&
                            tx.subtotal_amount > tx.amount)) && (
                          <View style={styles.sharedBadge}>
                            <Text style={styles.sharedBadgeText}>DISKON</Text>
                          </View>
                        )}
                    </View>
                    <Text style={styles.txMeta}>
                      {tx.transaction_date} •{" "}
                      {tx.type === "transfer"
                        ? `Transfer: ${tx.account_name} → ${tx.destination_account_name}${
                            tx.savings_goal_name ? ` • Goal: ${tx.savings_goal_name}` : ""
                          }${tx.category_name ? ` • Budget: ${tx.category_name}` : ""}`
                        : `${tx.account_name} • ${tx.category_name ?? "Tanpa Kategori"}`}
                    </Text>
                    {displayNote ? (
                      <Text style={styles.txNote}>{displayNote}</Text>
                    ) : null}
                  </TouchableOpacity>

                  <View style={styles.rightCol}>
                    <Text
                      style={[
                        styles.txAmount,
                        {
                          color:
                            tx.type === "income"
                              ? "#15803D"
                              : tx.type === "transfer"
                                ? "#1D4ED8"
                                : "#0F172A",
                        },
                      ]}
                    >
                      {tx.type === "income" ? "+" : tx.type === "expense" ? "-" : "⇄ "}
                      {formatRp(tx.amount)}
                    </Text>
                    <View style={styles.itemActions}>
                      {workspace.type === "business" && tx.status === "posted" && tx.type !== "transfer" && (
                        <TouchableOpacity onPress={() => setReceiptTx(tx)}>
                          <Text style={styles.shareLink}>🧾 Kwitansi</Text>
                        </TouchableOpacity>
                      )}
                      {canShareToFamily && !isSharedToFamily && (
                        <TouchableOpacity onPress={() => setSharingTx(tx)}>
                          <Text style={styles.shareLink}>↗ Ke Keluarga</Text>
                        </TouchableOpacity>
                      )}
                      {tx.category_id && (
                        <TouchableOpacity
                          onPress={() => setCategoryFilter(tx.category_id)}
                        >
                          <Text style={styles.filterLink}>Filter Pos</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity onPress={() => handleConfirmDelete(tx)}>
                        <Text style={styles.deleteLink}>Hapus</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </View>
      )}

      <SharePersonalTxToFamilyModal
        transaction={sharingTx}
        onClose={() => setSharingTx(null)}
        onShared={() => {
          loadData();
          onDataChanged();
        }}
      />

      <BusinessReceiptModal
        visible={Boolean(receiptTx)}
        workspace={workspace}
        transaction={receiptTx}
        onClose={() => setReceiptTx(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  topRow: { flexDirection: "row", gap: 8 },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.background,
  },
  addBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    justifyContent: "center",
    borderRadius: 10,
  },
  addBtnText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  periodRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  smallBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  smallBtnText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  periodLabel: { fontSize: 12, fontWeight: "700", color: colors.text },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterChipText: { fontSize: 11, fontWeight: "600", color: colors.muted },
  filterChipTextActive: { color: colors.white },
  clearFilterBtn: {
    backgroundColor: "#EFF6FF",
    padding: 8,
    borderRadius: 8,
    alignItems: "center",
  },
  clearFilterText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  stateCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 20,
    alignItems: "center",
    gap: 8,
  },
  errorText: { fontSize: 12, color: colors.danger },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  emptyText: { fontSize: 12, color: colors.muted, fontStyle: "italic" },
  txItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  txTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  txTitle: { fontSize: 13, fontWeight: "700", color: colors.text },
  draftBadge: {
    backgroundColor: "#FEF3C7",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  draftBadgeText: { fontSize: 9, fontWeight: "700", color: "#92400E" },
  sharedBadge: {
    backgroundColor: "#DCFCE7",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sharedBadgeText: { fontSize: 9, fontWeight: "700", color: "#166534" },
  txMeta: { fontSize: 11, color: colors.muted, marginTop: 2 },
  txNote: { fontSize: 11, color: "#475569", marginTop: 2 },
  rightCol: { alignItems: "flex-end", gap: 4 },
  txAmount: { fontSize: 13, fontWeight: "700" },
  itemActions: { flexDirection: "row", gap: 10 },
  shareLink: { fontSize: 11, fontWeight: "700", color: "#0F766E" },
  filterLink: { fontSize: 11, fontWeight: "600", color: colors.primary },
  deleteLink: { fontSize: 11, fontWeight: "600", color: colors.danger },
});
