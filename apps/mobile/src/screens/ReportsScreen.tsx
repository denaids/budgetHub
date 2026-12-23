import {
  calculateAccountBalances,
  calculateBusinessPnL,
  calculatePeriodCashflow,
  type AccountBalanceSummary,
  type BusinessPnLSummary,
  type ConsolidatedLocalOverview,
  type PeriodCashflowSummary,
  type Workspace,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  getConsolidatedLocalOverview,
  getMonthDateBounds,
  listAccounts,
  listV2Categories,
  listV2Transactions,
} from "../db/repositories";
import { colors } from "../theme/colors";

const MONTH_SHORT = [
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
  const prefix = amount < 0 ? "-Rp " : "Rp ";
  return `${prefix}${Math.abs(Math.round(amount)).toLocaleString("id-ID")}`;
}

interface ReportsScreenProps {
  workspace: Workspace;
  refreshTrigger: number;
}

export function ReportsScreen({ workspace, refreshTrigger }: ReportsScreenProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [loading, setLoading] = useState(true);

  const [cashflow, setCashflow] = useState<PeriodCashflowSummary | null>(null);
  const [businessPnL, setBusinessPnL] = useState<BusinessPnLSummary | null>(null);
  const [consolidated, setConsolidated] = useState<ConsolidatedLocalOverview | null>(null);
  const [categoryBreakdown, setCategoryBreakdown] = useState<
    Array<{ id: string; name: string; amount: number; pct: number }>
  >([]);
  const [monthlyTrend, setMonthlyTrend] = useState<
    Array<{ label: string; income: number; expense: number }>
  >([]);
  const [accountSummary, setAccountSummary] = useState<AccountBalanceSummary[]>([]);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const [accounts, categories, allTxs, combinedOverview] = await Promise.all([
        listAccounts(workspace.id, false),
        listV2Categories(workspace.id, true),
        listV2Transactions({ workspaceId: workspace.id, status: "posted" }),
        getConsolidatedLocalOverview({ year, month }),
      ]);
      setConsolidated(combinedOverview);

      const { startDate, endDate } = getMonthDateBounds(year, month);
      const cf = calculatePeriodCashflow(allTxs, startDate, endDate);
      setCashflow(cf);
      setBusinessPnL(
        workspace.type === "business"
          ? calculateBusinessPnL({ transactions: allTxs, categories, startDate, endDate })
          : null
      );

      setAccountSummary(calculateAccountBalances(accounts, allTxs));

      // Category expense breakdown for selected month
      const catMap = new Map(categories.map((c) => [c.id, c.name]));
      const byCat = new Map<string, number>();
      for (const tx of allTxs) {
        if (
          tx.type === "expense" &&
          tx.category_id &&
          tx.transaction_date >= startDate &&
          tx.transaction_date <= endDate
        ) {
          byCat.set(tx.category_id, (byCat.get(tx.category_id) ?? 0) + tx.amount);
        }
      }

      const totalExp = cf.total_expense || 1;
      const breakdown = Array.from(byCat.entries())
        .map(([id, amount]) => ({
          id,
          name: catMap.get(id) ?? id,
          amount,
          pct: Number(((amount / totalExp) * 100).toFixed(1)),
        }))
        .sort((a, b) => b.amount - a.amount);
      setCategoryBreakdown(breakdown);

      // 6-month trend ending at selected year/month
      const trend: Array<{ label: string; income: number; expense: number }> = [];
      for (let offset = -5; offset <= 0; offset += 1) {
        const d = new Date(year, month - 1 + offset, 1);
        const y = d.getFullYear();
        const m = d.getMonth() + 1;
        const b = getMonthDateBounds(y, m);
        const mCf = calculatePeriodCashflow(allTxs, b.startDate, b.endDate);
        trend.push({
          label: `${MONTH_SHORT[m - 1]} ${String(y).slice(2)}`,
          income: mCf.total_income,
          expense: mCf.total_expense,
        });
      }
      setMonthlyTrend(trend);
    } finally {
      setLoading(false);
    }
  }, [workspace.id, workspace.type, year, month]);

  useEffect(() => {
    loadReports();
  }, [loadReports, refreshTrigger]);

  const shiftMonth = (delta: number) => {
    const d = new Date(year, month - 1 + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
  };

  const maxTrendVal = Math.max(
    1,
    ...monthlyTrend.map((t) => Math.max(t.income, t.expense))
  );

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.periodRow}>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(-1)}>
            <Text style={styles.navText}>◀</Text>
          </TouchableOpacity>
          <View style={{ alignItems: "center" }}>
            <Text style={styles.title}>
              Laporan {MONTH_SHORT[month - 1]} {year}
            </Text>
            <Text style={styles.sub}>{workspace.name}</Text>
          </View>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftMonth(1)}>
            <Text style={styles.navText}>▶</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.card}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : (
        <>
          {/* Business Profit & Loss (P&L) when active workspace is Business */}
          {workspace.type === "business" && businessPnL && (
            <View style={[styles.card, { borderColor: "#FDE68A", backgroundColor: "#FFFBEB" }]}>
              <Text style={[styles.sectionTitle, { color: "#92400E" }]}>
                Laporan Laba Rugi (P&L) — {workspace.name}
              </Text>
              <View style={styles.rowBetween}>
                <Text style={styles.catName}>Omzet / Pendapatan Usaha</Text>
                <Text style={[styles.catVal, { color: "#15803D" }]}>
                  {formatRp(businessPnL.revenue)}
                </Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.catName}>HPP / Biaya Pokok</Text>
                <Text style={[styles.catVal, { color: "#DC2626" }]}>
                  -{formatRp(businessPnL.cogs)}
                </Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={[styles.catName, { fontWeight: "700" }]}>
                  Laba Kotor ({businessPnL.gross_margin_pct}%)
                </Text>
                <Text
                  style={[
                    styles.catVal,
                    { color: businessPnL.gross_profit >= 0 ? "#0F766E" : "#DC2626" },
                  ]}
                >
                  {formatRp(businessPnL.gross_profit)}
                </Text>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.catName}>Biaya Operasional (OPEX)</Text>
                <Text style={[styles.catVal, { color: "#DC2626" }]}>
                  -{formatRp(businessPnL.opex)}
                </Text>
              </View>
              <View
                style={[
                  styles.rowBetween,
                  { borderTopWidth: 1, borderTopColor: "#FDE68A", paddingTop: 6, marginTop: 4 },
                ]}
              >
                <Text style={[styles.catName, { fontWeight: "700", fontSize: 14 }]}>
                  Laba Bersih ({businessPnL.net_margin_pct}%)
                </Text>
                <Text
                  style={[
                    styles.val,
                    { color: businessPnL.net_profit >= 0 ? "#15803D" : "#DC2626" },
                  ]}
                >
                  {formatRp(businessPnL.net_profit)}
                </Text>
              </View>
              <View style={[styles.row, { marginTop: 10 }]}>
                <View style={[styles.box, { backgroundColor: colors.white }]}>
                  <Text style={styles.label}>Setor Modal</Text>
                  <Text style={[styles.catVal, { color: "#0F766E" }]}>
                    {formatRp(businessPnL.capital_in)}
                  </Text>
                </View>
                <View style={[styles.box, { backgroundColor: colors.white }]}>
                  <Text style={styles.label}>Tarik Prive</Text>
                  <Text style={[styles.catVal, { color: "#B45309" }]}>
                    {formatRp(businessPnL.prive_out)}
                  </Text>
                </View>
                <View style={[styles.box, { backgroundColor: colors.white }]}>
                  <Text style={styles.label}>Belanja Modal (CapEx)</Text>
                  <Text style={[styles.catVal, { color: "#1D4ED8" }]}>
                    {formatRp(businessPnL.capex)}
                  </Text>
                </View>
              </View>
              <Text style={styles.sub}>
                *Setor Modal, Tarik Prive, dan Belanja Modal (CapEx) dipisahkan dari OPEX sehingga tidak memengaruhi Omzet maupun Laba Bersih.
              </Text>
            </View>
          )}

          {/* Consolidated Personal + Family Wealth & Deduplicated Cashflow (Device Local) */}
          {consolidated && (
            <View style={[styles.card, { borderColor: "#99F6E4", backgroundColor: "#F0FDFA" }]}>
              <Text style={[styles.sectionTitle, { color: "#0F766E" }]}>
                Ringkasan Gabungan Pribadi + Keluarga (Lokal di HP)
              </Text>
              <View style={styles.rowBetween}>
                <Text style={styles.catName}>Total Kekayaan Gabungan</Text>
                <Text style={[styles.val, { color: "#0F766E" }]}>
                  {formatRp(consolidated.combined_balance)}
                </Text>
              </View>
              <View style={styles.row}>
                <View style={[styles.box, { backgroundColor: colors.white }]}>
                  <Text style={styles.label}>Saldo Pribadi</Text>
                  <Text style={[styles.val, { color: colors.text }]}>
                    {formatRp(consolidated.personal_balance)}
                  </Text>
                </View>
                <View style={[styles.box, { backgroundColor: colors.white }]}>
                  <Text style={styles.label}>Saldo Keluarga</Text>
                  <Text style={[styles.val, { color: colors.primary }]}>
                    {formatRp(consolidated.family_balance)}
                  </Text>
                </View>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.sub}>
                  Arus Kas Eksternal Gabungan (Masuk {formatRp(consolidated.consolidated_external_income)} • Keluar {formatRp(consolidated.consolidated_external_expense)})
                </Text>
                <Text
                  style={[
                    styles.catVal,
                    {
                      color:
                        consolidated.consolidated_net_cashflow >= 0
                          ? "#15803D"
                          : "#DC2626",
                    },
                  ]}
                >
                  {formatRp(consolidated.consolidated_net_cashflow)}
                </Text>
              </View>
              {consolidated.inter_workspace_contribution > 0 && (
                <Text style={styles.sub}>
                  *Setoran internal Pribadi → Kas Keluarga ({formatRp(consolidated.inter_workspace_contribution)}) otomatis dideduplikasi agar tidak dihitung ganda.
                </Text>
              )}
            </View>
          )}

          {/* Income vs Expense */}
          {cashflow && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Pemasukan vs Pengeluaran</Text>
              <View style={styles.row}>
                <View style={styles.box}>
                  <Text style={styles.label}>Pemasukan</Text>
                  <Text style={[styles.val, { color: "#15803D" }]}>
                    {formatRp(cashflow.total_income)}
                  </Text>
                </View>
                <View style={styles.box}>
                  <Text style={styles.label}>Pengeluaran</Text>
                  <Text style={[styles.val, { color: "#DC2626" }]}>
                    {formatRp(cashflow.total_expense)}
                  </Text>
                </View>
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.sub}>Arus Kas Bersih</Text>
                <Text
                  style={[
                    styles.val,
                    { color: cashflow.net_cashflow >= 0 ? "#15803D" : "#DC2626" },
                  ]}
                >
                  {formatRp(cashflow.net_cashflow)}
                </Text>
              </View>
            </View>
          )}

          {/* Category Breakdown */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Komposisi Pengeluaran per Kategori</Text>
            {categoryBreakdown.length === 0 ? (
              <Text style={styles.sub}>Belum ada pengeluaran pada bulan ini.</Text>
            ) : (
              categoryBreakdown.map((item) => (
                <View key={item.id} style={styles.catRow}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.catName}>{item.name}</Text>
                    <Text style={styles.catVal}>
                      {formatRp(item.amount)} ({item.pct}%)
                    </Text>
                  </View>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.fill,
                        { width: `${Math.min(100, item.pct)}%` },
                      ]}
                    />
                  </View>
                </View>
              ))
            )}
          </View>

          {/* 6-Month Trend */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Tren 6 Bulan Terakhir</Text>
            {monthlyTrend.map((m) => (
              <View key={m.label} style={styles.trendRow}>
                <Text style={styles.trendMonth}>{m.label}</Text>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.barWrap}>
                    <View
                      style={[
                        styles.barIncome,
                        { width: `${Math.round((m.income / maxTrendVal) * 100)}%` },
                      ]}
                    />
                  </View>
                  <View style={styles.barWrap}>
                    <View
                      style={[
                        styles.barExpense,
                        { width: `${Math.round((m.expense / maxTrendVal) * 100)}%` },
                      ]}
                    />
                  </View>
                </View>
                <Text style={styles.trendVal}>{formatRp(m.expense)}</Text>
              </View>
            ))}
            <Text style={styles.sub}>Hijau = Pemasukan • Merah = Pengeluaran</Text>
          </View>

          {/* Account Summary */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Ringkasan Saldo Akun</Text>
            {accountSummary.map((item) => (
              <View key={item.account.id} style={styles.accRow}>
                <View>
                  <Text style={styles.catName}>{item.account.name}</Text>
                  <Text style={styles.sub}>
                    Awal: {formatRp(item.account.opening_balance)} • Masuk:{" "}
                    {formatRp(item.total_in)} • Keluar: {formatRp(item.total_out)}
                  </Text>
                </View>
                <Text style={styles.catVal}>{formatRp(item.current_balance)}</Text>
              </View>
            ))}
          </View>
        </>
      )}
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
  periodRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  navBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  navText: { fontSize: 13, fontWeight: "700", color: colors.primary },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  sub: { fontSize: 11, color: colors.muted },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  row: { flexDirection: "row", gap: 8 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  box: {
    flex: 1,
    backgroundColor: colors.background,
    padding: 10,
    borderRadius: 10,
    gap: 2,
  },
  label: { fontSize: 11, color: colors.muted },
  val: { fontSize: 14, fontWeight: "700" },
  catRow: { gap: 4 },
  catName: { fontSize: 13, fontWeight: "600", color: colors.text },
  catVal: { fontSize: 12, fontWeight: "700", color: colors.text },
  track: {
    height: 7,
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    overflow: "hidden",
  },
  fill: { height: "100%", backgroundColor: colors.primary, borderRadius: 999 },
  trendRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  trendMonth: { width: 46, fontSize: 11, fontWeight: "600", color: colors.muted },
  barWrap: { height: 6, backgroundColor: "#F1F5F9", borderRadius: 999, overflow: "hidden" },
  barIncome: { height: "100%", backgroundColor: "#22C55E" },
  barExpense: { height: "100%", backgroundColor: "#EF4444" },
  trendVal: { width: 92, fontSize: 11, fontWeight: "600", color: colors.text, textAlign: "right" },
  accRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
});
