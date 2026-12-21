import {
  FAMILY_BUDGET_TEMPLATES,
  calculateBudgetAllocation,
  type SavingsGoal,
  type V2Category,
  type Workspace,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { CategoryManagerModal } from "../components/CategoryManagerModal";
import {
  addGoalContribution,
  getWorkspaceDashboardData,
  listArchivedSemesterRevisions,
  listMonthlyBudgetLines,
  listSavingsGoals,
  listV2Categories,
  saveMonthlyBudget,
  saveSavingsGoal,
  type ArchivedRevisionItem,
  type WorkspaceDashboardData,
} from "../db/repositories";
import { colors } from "../theme/colors";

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

function getStatusColor(status: "SAFE" | "WARNING" | "OVER"): string {
  if (status === "OVER") return "#DC2626";
  if (status === "WARNING") return "#D97706";
  return "#16A34A";
}

interface BudgetScreenProps {
  workspace: Workspace;
  refreshTrigger: number;
  onDataChanged: () => void;
}

export function BudgetScreen({
  workspace,
  refreshTrigger,
  onDataChanged,
}: BudgetScreenProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const [dashboard, setDashboard] = useState<WorkspaceDashboardData | null>(null);
  const [expenseCats, setExpenseCats] = useState<V2Category[]>([]);
  const [draftAmounts, setDraftAmounts] = useState<Record<string, string>>({});
  const [editingMode, setEditingMode] = useState(false);

  const [goals, setGoals] = useState<Array<SavingsGoal & { contributed_amount: number }>>([]);
  const [archivedRevisions, setArchivedRevisions] = useState<ArchivedRevisionItem[]>([]);
  const [showArchivedRevisions, setShowArchivedRevisions] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showCatManager, setShowCatManager] = useState(false);
  const [showTplModal, setShowTplModal] = useState(false);
  const [tplIncomeInput, setTplIncomeInput] = useState("15000000");
  const [tplId, setTplId] = useState(FAMILY_BUDGET_TEMPLATES[0]!.id);

  // Savings goal modal
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [goalName, setGoalName] = useState("");
  const [goalTarget, setGoalTarget] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dash, cats, budgetData, goalList, legacyRevs] = await Promise.all([
        getWorkspaceDashboardData({ workspaceId: workspace.id, year, month }),
        listV2Categories(workspace.id, false),
        listMonthlyBudgetLines(workspace.id, year, month),
        listSavingsGoals(workspace.id),
        listArchivedSemesterRevisions(),
      ]);

      const expCats = cats.filter((c) => c.type === "expense");
      const lineMap = new Map(budgetData.lines.map((l) => [l.category_id, l.amount]));
      const nextDraft: Record<string, string> = {};
      for (const c of expCats) {
        const amt = lineMap.get(c.id);
        nextDraft[c.id] = amt !== undefined ? String(amt) : "";
      }

      setDashboard(dash);
      setExpenseCats(expCats);
      setDraftAmounts(nextDraft);
      setGoals(goalList);
      setArchivedRevisions(legacyRevs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat anggaran bulanan.");
    } finally {
      setLoading(false);
    }
  }, [workspace.id, year, month]);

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
    const prev = await listMonthlyBudgetLines(
      workspace.id,
      prevDate.getFullYear(),
      prevDate.getMonth() + 1
    );
    if (prev.lines.length === 0) {
      Alert.alert(
        "Belum Ada Data",
        `Tidak ada anggaran di bulan ${MONTH_NAMES[prevDate.getMonth()]} ${prevDate.getFullYear()}.`
      );
      return;
    }
    const next = { ...draftAmounts };
    for (const l of prev.lines) {
      next[l.category_id] = String(l.amount);
    }
    setDraftAmounts(next);
    setEditingMode(true);
  };

  const handleApplyTemplate = () => {
    const income = Number(tplIncomeInput.replace(/[^\d]/g, "")) || 0;
    if (income <= 0) return;
    const buckets = calculateBudgetAllocation(income, tplId);
    const next = { ...draftAmounts };
    for (const b of buckets) {
      const matched = expenseCats.filter((c) => b.mapped_groups.includes(c.group_name));
      if (matched.length === 0) continue;
      const perCat = Math.round(b.amount / matched.length);
      for (const c of matched) {
        next[c.id] = String(perCat);
      }
    }
    setDraftAmounts(next);
    setShowTplModal(false);
    setEditingMode(true);
  };

  const handleSaveBudget = async () => {
    setSaving(true);
    try {
      const items = expenseCats.map((cat) => ({
        categoryId: cat.id,
        amount: Number((draftAmounts[cat.id] ?? "").replace(/[^\d]/g, "")) || 0,
      }));
      await saveMonthlyBudget({
        workspaceId: workspace.id,
        year,
        month,
        items,
      });
      setEditingMode(false);
      await loadData();
      onDataChanged();
    } catch (err) {
      Alert.alert("Gagal", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGoal = async () => {
    const amt = Number(goalTarget.replace(/[^\d]/g, "")) || 0;
    if (!goalName.trim() || amt <= 0) {
      Alert.alert("Data Belum Lengkap", "Isi nama target tabungan dan nominal > 0.");
      return;
    }
    await saveSavingsGoal({
      workspaceId: workspace.id,
      name: goalName,
      targetAmount: amt,
    });
    setGoalName("");
    setGoalTarget("");
    setShowGoalModal(false);
    await loadData();
    onDataChanged();
  };

  const bp = dashboard?.budget_progress;

  return (
    <View style={styles.container}>
      {/* Period Selector */}
      <View style={styles.card}>
        <View style={styles.periodRow}>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(-1)}>
            <Text style={styles.navBtnText}>◀</Text>
          </TouchableOpacity>
          <View style={{ alignItems: "center" }}>
            <Text style={styles.periodTitle}>
              {MONTH_NAMES[month - 1]} {year}
            </Text>
            <Text style={styles.periodSub}>Anggaran Bulanan • {workspace.name}</Text>
          </View>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(1)}>
            <Text style={styles.navBtnText}>▶</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={() => setEditingMode((v) => !v)}
          >
            <Text style={styles.outlineBtnText}>
              {editingMode ? "Selesai Edit" : "Atur Nominal"}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.outlineBtn} onPress={handleCopyPreviousMonth}>
            <Text style={styles.outlineBtnText}>Salin Bln Lalu</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={() => setShowTplModal(true)}
          >
            <Text style={styles.outlineBtnText}>Template</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={() => setShowCatManager(true)}
          >
            <Text style={styles.outlineBtnText}>Kategori</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      )}

      {!loading && error && (
        <View style={styles.stateCard}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {!loading && !error && bp && (
        <>
          {/* Summary Card */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Ringkasan Anggaran</Text>
              <Text style={styles.pctBadge}>{bp.overall_pct}%</Text>
            </View>
            <View style={styles.track}>
              <View
                style={[
                  styles.fill,
                  {
                    width: `${Math.min(100, Math.max(0, bp.overall_pct))}%`,
                    backgroundColor:
                      bp.overall_pct > 95
                        ? "#DC2626"
                        : bp.overall_pct >= 75
                          ? "#D97706"
                          : "#16A34A",
                  },
                ]}
              />
            </View>
            <View style={styles.metricsRow}>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Total Anggaran</Text>
                <Text style={styles.metricVal}>{formatRp(bp.total_budget)}</Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Terpakai</Text>
                <Text style={styles.metricVal}>{formatRp(bp.total_used)}</Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Sisa</Text>
                <Text
                  style={[
                    styles.metricVal,
                    { color: bp.total_remaining >= 0 ? "#15803D" : "#DC2626" },
                  ]}
                >
                  {formatRp(bp.total_remaining)}
                </Text>
              </View>
            </View>
          </View>

          {/* Category Budget Lines */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {editingMode ? "Atur Alokasi per Kategori" : "Progress per Kategori"}
            </Text>

            {editingMode ? (
              <View style={{ gap: 10 }}>
                {expenseCats.map((cat) => (
                  <View key={cat.id} style={styles.editRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.catName}>{cat.name}</Text>
                      <Text style={styles.catGroup}>{cat.group_name}</Text>
                    </View>
                    <TextInput
                      style={styles.amountInput}
                      keyboardType="numeric"
                      value={draftAmounts[cat.id] ?? ""}
                      onChangeText={(txt) =>
                        setDraftAmounts((prev) => ({
                          ...prev,
                          [cat.id]: txt.replace(/[^\d]/g, ""),
                        }))
                      }
                      placeholder="0"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                ))}
                <TouchableOpacity
                  style={styles.saveBtn}
                  onPress={handleSaveBudget}
                  disabled={saving}
                >
                  <Text style={styles.saveBtnText}>
                    {saving ? "Menyimpan..." : "Simpan Anggaran Bulan Ini"}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ gap: 12 }}>
                {bp.items.map((item) => {
                  const statusColor = getStatusColor(item.status);
                  return (
                    <View key={item.category_id} style={styles.catProgressItem}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.catName}>{item.category_name}</Text>
                        <Text style={[styles.catPct, { color: statusColor }]}>
                          {item.utilization_pct}%
                        </Text>
                      </View>
                      <View style={styles.trackSmall}>
                        <View
                          style={[
                            styles.fill,
                            {
                              width: `${Math.min(100, Math.max(0, item.utilization_pct))}%`,
                              backgroundColor: statusColor,
                            },
                          ]}
                        />
                      </View>
                      <View style={styles.rowBetween}>
                        <Text style={styles.catGroup}>
                          {formatRp(item.used_amount)} / {formatRp(item.budget_amount)}
                        </Text>
                        <Text style={styles.catGroup}>
                          Sisa: {formatRp(item.remaining_amount)}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Savings Goals */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Target Tabungan</Text>
              <TouchableOpacity onPress={() => setShowGoalModal(true)}>
                <Text style={styles.linkText}>+ Target Baru</Text>
              </TouchableOpacity>
            </View>
            {goals.length === 0 ? (
              <Text style={styles.catGroup}>
                Belum ada target tabungan (misal Dana Darurat / Pendidikan Anak).
              </Text>
            ) : (
              goals.map((g) => {
                const pct = Math.min(
                  100,
                  Math.round((g.contributed_amount / g.target_amount) * 100)
                );
                return (
                  <View key={g.id} style={styles.goalItem}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.catName}>{g.name}</Text>
                      <TouchableOpacity
                        style={styles.topupBtn}
                        onPress={async () => {
                          await addGoalContribution({ goalId: g.id, amount: 250_000 });
                          await loadData();
                        }}
                      >
                        <Text style={styles.topupText}>+250rb</Text>
                      </TouchableOpacity>
                    </View>
                    <View style={styles.trackSmall}>
                      <View
                        style={[
                          styles.fill,
                          { width: `${pct}%`, backgroundColor: colors.primary },
                        ]}
                      />
                    </View>
                    <Text style={styles.catGroup}>
                      {formatRp(g.contributed_amount)} / {formatRp(g.target_amount)} ({pct}%)
                    </Text>
                  </View>
                );
              })
            )}
          </View>

          {/* Deprecated Revisi S2 Read-Only Archive (only shown when legacy history exists) */}
          {archivedRevisions.length > 0 && (
            <View style={styles.deprecatedCard}>
              <TouchableOpacity
                style={styles.rowBetween}
                onPress={() => setShowArchivedRevisions((v) => !v)}
              >
                <View>
                  <Text style={styles.deprecatedTitle}>
                    Arsip Revisi Semester (Deprecated • Baca-Saja)
                  </Text>
                  <Text style={styles.catGroup}>
                    {archivedRevisions.length} catatan histori lama tersimpan aman
                  </Text>
                </View>
                <Text style={styles.linkText}>
                  {showArchivedRevisions ? "Tutup" : "Lihat"}
                </Text>
              </TouchableOpacity>
              {showArchivedRevisions &&
                archivedRevisions.map((rev) => (
                  <View key={rev.revision_id} style={styles.revRow}>
                    <Text style={styles.catName}>
                      [{rev.fiscal_year} {rev.semester}] {rev.category_id} • Delta{" "}
                      {formatRp(rev.delta)}
                    </Text>
                    <Text style={styles.catGroup}>
                      Alasan: {rev.reason} ({rev.approved_by})
                    </Text>
                  </View>
                ))}
            </View>
          )}
        </>
      )}

      <CategoryManagerModal
        visible={showCatManager}
        workspaceId={workspace.id}
        onClose={() => setShowCatManager(false)}
        onChanged={() => {
          loadData();
          onDataChanged();
        }}
      />

      {/* Best Practice Template Modal */}
      <Modal
        visible={showTplModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowTplModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardTitle}>Terapkan Template Best Practice</Text>
            <Text style={styles.catGroup}>Penghasilan Bersih Bulanan (Rp)</Text>
            <TextInput
              style={styles.modalInput}
              keyboardType="numeric"
              value={tplIncomeInput}
              onChangeText={(t) => setTplIncomeInput(t.replace(/[^\d]/g, ""))}
            />
            {FAMILY_BUDGET_TEMPLATES.map((tpl) => (
              <TouchableOpacity
                key={tpl.id}
                style={[styles.tplChoice, tplId === tpl.id && styles.tplChoiceActive]}
                onPress={() => setTplId(tpl.id)}
              >
                <Text style={styles.catName}>{tpl.name}</Text>
                <Text style={styles.catGroup}>{tpl.subtitle}</Text>
              </TouchableOpacity>
            ))}
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setShowTplModal(false)}
              >
                <Text style={styles.outlineBtnText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveBtn, { flex: 1 }]}
                onPress={handleApplyTemplate}
              >
                <Text style={styles.saveBtnText}>Terapkan</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Add Goal Modal */}
      <Modal
        visible={showGoalModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowGoalModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardTitle}>Target Tabungan Baru</Text>
            <TextInput
              style={styles.modalInput}
              value={goalName}
              onChangeText={setGoalName}
              placeholder="Contoh: Dana Darurat Keluarga"
              placeholderTextColor="#94A3B8"
            />
            <TextInput
              style={styles.modalInput}
              keyboardType="numeric"
              value={goalTarget}
              onChangeText={(t) => setGoalTarget(t.replace(/[^\d]/g, ""))}
              placeholder="Target Rupiah (mis. 30000000)"
              placeholderTextColor="#94A3B8"
            />
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setShowGoalModal(false)}
              >
                <Text style={styles.outlineBtnText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveBtn, { flex: 1 }]}
                onPress={handleSaveGoal}
              >
                <Text style={styles.saveBtnText}>Simpan</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  periodRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  navBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  navBtnText: { fontSize: 13, fontWeight: "700", color: colors.primary },
  periodTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  periodSub: { fontSize: 11, color: colors.muted },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  outlineBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: "center",
  },
  outlineBtnText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  stateCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 18,
    alignItems: "center",
  },
  errorText: { fontSize: 12, color: colors.danger },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  linkText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  pctBadge: { fontSize: 13, fontWeight: "700", color: colors.primary },
  track: {
    height: 10,
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    overflow: "hidden",
  },
  trackSmall: {
    height: 7,
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    overflow: "hidden",
  },
  fill: { height: "100%", borderRadius: 999 },
  metricsRow: { flexDirection: "row", gap: 8 },
  metricBox: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: 10,
    padding: 8,
    gap: 2,
  },
  metricLabel: { fontSize: 10, color: colors.muted },
  metricVal: { fontSize: 12, fontWeight: "700", color: colors.text },
  editRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
    paddingBottom: 8,
  },
  catName: { fontSize: 13, fontWeight: "600", color: colors.text },
  catGroup: { fontSize: 11, color: colors.muted },
  catPct: { fontSize: 12, fontWeight: "700" },
  amountInput: {
    width: 125,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    fontWeight: "700",
    textAlign: "right",
    color: colors.text,
    backgroundColor: colors.background,
  },
  catProgressItem: { gap: 4 },
  saveBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  saveBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  goalItem: {
    gap: 5,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  topupBtn: {
    backgroundColor: "#DCFCE7",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  topupText: { fontSize: 11, fontWeight: "700", color: "#15803D" },
  deprecatedCard: {
    backgroundColor: "#F8FAFC",
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    gap: 8,
  },
  deprecatedTitle: { fontSize: 13, fontWeight: "700", color: "#475569" },
  revRow: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: "#E2E8F0",
    gap: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.5)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: colors.text,
  },
  tplChoice: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tplChoiceActive: { borderColor: colors.primary, backgroundColor: colors.surface },
});
