import {
  FAMILY_BUDGET_TEMPLATES,
  calculateBudgetAllocation,
  type Category,
  type SyncStatus,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { CategoryManagerModal } from "../components/CategoryManagerModal";
import {
  listLocalBudgetPlans,
  listLocalCategories,
  type LocalBudgetPlanRow,
} from "../db/queries";
import { runFullSync, saveBudgetPlansOffline } from "../db/syncService";

const MONTH_NAMES = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

interface PlanningScreenProps {
  refreshTrigger: number;
  onDataChanged: () => void;
}

export function PlanningScreen({
  refreshTrigger,
  onDataChanged,
}: PlanningScreenProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [existingPlans, setExistingPlans] = useState<Map<string, LocalBudgetPlanRow>>(
    new Map()
  );
  const [draftAmounts, setDraftAmounts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modal Kelola Kategori
  const [showCatManager, setShowCatManager] = useState(false);

  // Modal Terapkan Best Practice
  const [showTplModal, setShowTplModal] = useState(false);
  const [incomeInput, setIncomeInput] = useState("15000000");
  const [templateId, setTemplateId] = useState(FAMILY_BUDGET_TEMPLATES[0].id);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cats, plans] = await Promise.all([
        listLocalCategories(),
        listLocalBudgetPlans(year, month),
      ]);
      const nonIncome = cats.filter((c) => c.type !== "INCOME");
      const planMap = new Map(plans.map((p) => [p.category_id, p]));
      const nextDraft: Record<string, string> = {};
      for (const c of nonIncome) {
        const p = planMap.get(c.category_id);
        nextDraft[c.category_id] = p ? String(p.initial_amount) : "";
      }

      setCategories(nonIncome);
      setExistingPlans(planMap);
      setDraftAmounts(nextDraft);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data perencanaan");
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month - 1 + delta, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth() + 1);
  };

  const handleCopyPreviousMonth = async () => {
    const prevDate = new Date(year, month - 2, 1);
    const prevPlans = await listLocalBudgetPlans(
      prevDate.getFullYear(),
      prevDate.getMonth() + 1
    );
    if (prevPlans.length === 0) {
      Alert.alert(
        "Tidak Ada Data",
        `Belum ada rencana anggaran di bulan ${MONTH_NAMES[prevDate.getMonth()]} ${prevDate.getFullYear()}.`
      );
      return;
    }
    const nextDraft = { ...draftAmounts };
    for (const p of prevPlans) {
      nextDraft[p.category_id] = String(p.initial_amount);
    }
    setDraftAmounts(nextDraft);
  };

  const handleApplyBestPractice = () => {
    const income = Number(incomeInput.replace(/[^\d]/g, "")) || 0;
    if (income <= 0) {
      Alert.alert("Nominal Tidak Valid", "Masukkan penghasilan bersih bulanan > 0.");
      return;
    }
    const buckets = calculateBudgetAllocation(income, templateId);
    const nextDraft = { ...draftAmounts };

    for (const bucket of buckets) {
      const matchedCats = categories.filter((c) =>
        bucket.mapped_groups.includes(c.group)
      );
      if (matchedCats.length === 0) continue;
      const perCat = Math.round(bucket.amount / matchedCats.length);
      for (const c of matchedCats) {
        nextDraft[c.category_id] = String(perCat);
      }
    }

    setDraftAmounts(nextDraft);
    setShowTplModal(false);
  };

  const handleSave = async (applyFullYear: boolean) => {
    const targetMonths = applyFullYear
      ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
      : [month];

    const items: {
      month: number;
      category_id: string;
      initial_amount: number;
      notes: string;
    }[] = [];

    for (const m of targetMonths) {
      for (const cat of categories) {
        const val = Number((draftAmounts[cat.category_id] ?? "").replace(/[^\d]/g, "")) || 0;
        items.push({
          month: m,
          category_id: cat.category_id,
          initial_amount: val,
          notes: applyFullYear ? `Set tahunan ${year}` : `Rencana ${MONTH_NAMES[month - 1]}`,
        });
      }
    }

    setSaving(true);
    try {
      await saveBudgetPlansOffline({ fiscal_year: year, items });
      try {
        await runFullSync();
      } catch {
        // Offline mode — biarkan PENDING_SYNC
      }
      await loadData();
      onDataChanged();
      Alert.alert(
        "Tersimpan",
        applyFullYear
          ? `Rencana anggaran 12 bulan tahun ${year} disimpan.`
          : `Rencana anggaran ${MONTH_NAMES[month - 1]} ${year} disimpan.`
      );
    } catch (err) {
      Alert.alert("Gagal", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const totalDraft = categories.reduce((sum, c) => {
    const val = Number((draftAmounts[c.category_id] ?? "").replace(/[^\d]/g, "")) || 0;
    return sum + val;
  }, 0);

  const hasPending = Array.from(existingPlans.values()).some(
    (p) => p.sync_status === "PENDING_SYNC"
  );
  const overallSyncStatus: SyncStatus = hasPending ? "PENDING_SYNC" : "SYNCED";

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.periodNav}>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(-1)}>
            <Text style={styles.navBtnText}>◀</Text>
          </TouchableOpacity>
          <View style={styles.periodCenter}>
            <Text style={styles.periodLabel}>
              Rencana {MONTH_NAMES[month - 1]} {year}
            </Text>
            <Text style={styles.totalLabel}>
              Total Alokasi: {formatRp(totalDraft)} •{" "}
              {overallSyncStatus === "PENDING_SYNC" ? "Menunggu Sync" : "Tersinkron"}
            </Text>
          </View>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(1)}>
            <Text style={styles.navBtnText}>▶</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.helperBtnRow}>
          <TouchableOpacity style={styles.helperBtn} onPress={handleCopyPreviousMonth}>
            <Text style={styles.helperBtnText}>Salin Bulan Lalu</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.helperBtn} onPress={() => setShowTplModal(true)}>
            <Text style={styles.helperBtnText}>Template Best Practice</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={styles.manageCatBtn}
          onPress={() => setShowCatManager(true)}
        >
          <Text style={styles.manageCatBtnText}>Kelola Kategori Anggaran</Text>
        </TouchableOpacity>
      </View>

      {loading && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color="#1D4ED8" />
          <Text style={styles.stateText}>Memuat rencana anggaran...</Text>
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

      {!loading && !error && (
        <View style={styles.card}>
          {categories.map((cat) => {
            const existing = existingPlans.get(cat.category_id);
            return (
              <View key={cat.category_id} style={styles.catRow}>
                <View style={styles.catInfo}>
                  <Text style={styles.catName}>{cat.name}</Text>
                  <Text style={styles.catGroup}>
                    {cat.group}
                    {existing?.revised_amount !== null &&
                    existing?.revised_amount !== undefined
                      ? ` • Revisi: ${formatRp(existing.revised_amount)}`
                      : ""}
                  </Text>
                </View>
                <TextInput
                  style={styles.amountInput}
                  keyboardType="numeric"
                  value={draftAmounts[cat.category_id] ?? ""}
                  onChangeText={(txt) =>
                    setDraftAmounts((prev) => ({ ...prev, [cat.category_id]: txt }))
                  }
                  placeholder="0"
                  placeholderTextColor="#94A3B8"
                />
              </View>
            );
          })}

          <View style={styles.saveRow}>
            <TouchableOpacity
              style={styles.saveMonthBtn}
              onPress={() => handleSave(false)}
              disabled={saving}
            >
              <Text style={styles.saveBtnText}>
                {saving ? "Menyimpan..." : "Simpan Bulan Ini"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.saveYearBtn}
              onPress={() => handleSave(true)}
              disabled={saving}
            >
              <Text style={styles.saveBtnText}>Terapkan 1 Tahun</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <Modal
        visible={showTplModal}
        animationType="slide"
        onRequestClose={() => setShowTplModal(false)}
      >
        <ScrollView contentContainerStyle={styles.modalContainer}>
          <Text style={styles.modalTitle}>Terapkan Template Best Practice</Text>
          <Text style={styles.modalHint}>
            Sistem akan membagi penghasilan bersih ke seluruh kategori sesuai metode pilihan Anda.
          </Text>

          <Text style={styles.label}>Penghasilan Bersih / Bulan (Rp)</Text>
          <TextInput
            style={styles.modalInput}
            keyboardType="numeric"
            value={incomeInput}
            onChangeText={setIncomeInput}
          />

          <Text style={styles.label}>Metode Alokasi</Text>
          {FAMILY_BUDGET_TEMPLATES.map((tpl) => {
            const active = tpl.id === templateId;
            return (
              <TouchableOpacity
                key={tpl.id}
                style={[styles.tplChip, active && styles.tplChipActive]}
                onPress={() => setTemplateId(tpl.id)}
              >
                <Text style={[styles.tplTitle, active && styles.tplTitleActive]}>
                  {tpl.name}
                </Text>
                <Text style={styles.tplSub}>{tpl.subtitle}</Text>
              </TouchableOpacity>
            );
          })}

          <View style={styles.saveRow}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setShowTplModal(false)}
            >
              <Text style={styles.cancelText}>Batal</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.saveMonthBtn}
              onPress={handleApplyBestPractice}
            >
              <Text style={styles.saveBtnText}>Terapkan ke Form</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </Modal>

      <CategoryManagerModal
        visible={showCatManager}
        onClose={() => setShowCatManager(false)}
        onChanged={() => {
          loadData();
          onDataChanged();
        }}
      />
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
    gap: 10,
  },
  periodNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  periodCenter: { flex: 1, alignItems: "center" },
  periodLabel: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
  totalLabel: { fontSize: 11, color: "#64748B", marginTop: 2 },
  navBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  navBtnText: { fontSize: 13, fontWeight: "700", color: "#334155" },
  helperBtnRow: { flexDirection: "row", gap: 8 },
  helperBtn: {
    flex: 1,
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
  },
  helperBtnText: { fontSize: 12, fontWeight: "600", color: "#1D4ED8" },
  manageCatBtn: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
  },
  manageCatBtnText: { fontSize: 12, fontWeight: "600", color: "#0F172A" },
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
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  catInfo: { flex: 1 },
  catName: { fontSize: 13, fontWeight: "700", color: "#0F172A" },
  catGroup: { fontSize: 11, color: "#64748B", marginTop: 2 },
  amountInput: {
    width: 120,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    fontWeight: "600",
    color: "#0F172A",
    textAlign: "right",
    backgroundColor: "#F8FAFC",
  },
  saveRow: { flexDirection: "row", gap: 8, marginTop: 8 },
  saveMonthBtn: {
    flex: 1,
    backgroundColor: "#1D4ED8",
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  saveYearBtn: {
    flex: 1,
    backgroundColor: "#0F766E",
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  saveBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  modalContainer: { padding: 20, gap: 10, backgroundColor: "#F8FAFC", flexGrow: 1 },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#0F172A" },
  modalHint: { fontSize: 13, color: "#475569", lineHeight: 19 },
  label: { fontSize: 12, fontWeight: "600", color: "#334155", marginTop: 6 },
  modalInput: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: "600",
    color: "#0F172A",
  },
  tplChip: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    padding: 12,
  },
  tplChipActive: { borderColor: "#1D4ED8", backgroundColor: "#EFF6FF" },
  tplTitle: { fontSize: 13, fontWeight: "700", color: "#0F172A" },
  tplTitleActive: { color: "#1D4ED8" },
  tplSub: { fontSize: 12, color: "#64748B", marginTop: 2 },
  cancelBtn: {
    flex: 1,
    backgroundColor: "#E2E8F0",
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  cancelText: { color: "#1E293B", fontSize: 12, fontWeight: "700" },
});
