import type { BudgetSummaryResponse, Semester } from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { getLocalMonitoringSummary } from "../db/queries";

type PeriodMode = "MONTH" | "S1" | "S2" | "YEAR";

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

interface MonitoringScreenProps {
  refreshTrigger: number;
}

export function MonitoringScreen({ refreshTrigger }: MonitoringScreenProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [mode, setMode] = useState<PeriodMode>("MONTH");
  const [summary, setSummary] = useState<BudgetSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const semester: Semester | null =
        mode === "S1" ? "S1" : mode === "S2" ? "S2" : null;
      const data = await getLocalMonitoringSummary({
        year,
        month: mode === "MONTH" ? month : null,
        semester,
      });
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data monitoring");
    } finally {
      setLoading(false);
    }
  }, [year, month, mode]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const shiftPeriod = (delta: number) => {
    if (mode === "MONTH") {
      const next = new Date(year, month - 1 + delta, 1);
      setYear(next.getFullYear());
      setMonth(next.getMonth() + 1);
    } else {
      setYear((y) => y + delta);
    }
  };

  const periodLabel =
    mode === "MONTH"
      ? `${MONTH_NAMES[month - 1]} ${year}`
      : mode === "S1"
        ? `Semester 1 • ${year}`
        : mode === "S2"
          ? `Semester 2 • ${year}`
          : `Tahun ${year}`;

  const expenseItems = (summary?.categories ?? []).filter(
    (c) => c.type !== "INCOME" && (c.effective_budget > 0 || c.actual_spent > 0)
  );

  const overallColor =
    (summary?.overall_utilization_pct ?? 0) > 95
      ? "#DC2626"
      : (summary?.overall_utilization_pct ?? 0) >= 75
        ? "#D97706"
        : "#16A34A";

  return (
    <View style={styles.container}>
      {/* Filter Periode */}
      <View style={styles.card}>
        <View style={styles.modeRow}>
          {(
            [
              { key: "MONTH", label: "Bulanan" },
              { key: "S1", label: "Sem 1" },
              { key: "S2", label: "Sem 2" },
              { key: "YEAR", label: "Tahunan" },
            ] as { key: PeriodMode; label: string }[]
          ).map((item) => (
            <TouchableOpacity
              key={item.key}
              style={[styles.modeChip, mode === item.key && styles.modeChipActive]}
              onPress={() => setMode(item.key)}
            >
              <Text
                style={[styles.modeText, mode === item.key && styles.modeTextActive]}
              >
                {item.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.periodNav}>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftPeriod(-1)}>
            <Text style={styles.navBtnText}>◀</Text>
          </TouchableOpacity>
          <Text style={styles.periodLabel}>{periodLabel}</Text>
          <TouchableOpacity style={styles.navBtn} onPress={() => shiftPeriod(1)}>
            <Text style={styles.navBtnText}>▶</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color="#0B4F9C" />
          <Text style={styles.stateText}>Menghitung realisasi dari Local...</Text>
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

      {!loading && !error && summary && (
        <>
          {/* Ringkasan Utama */}
          <View style={styles.card}>
            <View style={styles.summaryHeader}>
              <Text style={styles.cardTitle}>Ringkasan Realisasi</Text>
              <View style={[styles.pctBadge, { backgroundColor: `${overallColor}18` }]}>
                <Text style={[styles.pctBadgeText, { color: overallColor }]}>
                  {summary.overall_utilization_pct}%
                </Text>
              </View>
            </View>

            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${Math.min(100, Math.max(0, summary.overall_utilization_pct))}%`,
                    backgroundColor: overallColor,
                  },
                ]}
              />
            </View>

            <View style={styles.metricRow}>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Budget Efektif</Text>
                <Text style={styles.metricValue}>
                  {formatRp(summary.total_effective_budget)}
                </Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricLabel}>Realisasi</Text>
                <Text style={styles.metricValue}>{formatRp(summary.total_actual)}</Text>
              </View>
            </View>

            <View style={styles.remainingRow}>
              <Text style={styles.remainingLabel}>Sisa Anggaran</Text>
              <Text
                style={[
                  styles.remainingValue,
                  { color: summary.total_remaining < 0 ? "#DC2626" : "#15803D" },
                ]}
              >
                {formatRp(summary.total_remaining)}
              </Text>
            </View>
          </View>

          {/* Breakdown per Kategori */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Realisasi per Kategori</Text>
            {expenseItems.length === 0 ? (
              <Text style={styles.emptyText}>
                Belum ada anggaran atau transaksi pada periode {periodLabel}. Catat pengeluaran di
                tab Realisasi atau tekan Sinkronkan untuk menarik data dari Telegram/Sheets.
              </Text>
            ) : (
              <View style={styles.catList}>
                {expenseItems.map((item) => {
                  const color = getStatusColor(item.status);
                  return (
                    <View key={item.category_id} style={styles.catItem}>
                      <View style={styles.catTop}>
                        <View style={styles.catTitleWrap}>
                          <View style={[styles.statusDot, { backgroundColor: color }]} />
                          <Text style={styles.catName}>{item.category_name}</Text>
                        </View>
                        <Text style={[styles.catPct, { color }]}>
                          {item.utilization_pct}%
                        </Text>
                      </View>

                      <View style={styles.progressTrackSmall}>
                        <View
                          style={[
                            styles.progressFill,
                            {
                              width: `${Math.min(100, Math.max(0, item.utilization_pct))}%`,
                              backgroundColor: color,
                            },
                          ]}
                        />
                      </View>

                      <View style={styles.catAmounts}>
                        <Text style={styles.catSub}>
                          Terpakai: {formatRp(item.actual_spent)} /{" "}
                          {formatRp(item.effective_budget)}
                        </Text>
                        <Text
                          style={[
                            styles.catSub,
                            { color: item.remaining < 0 ? "#DC2626" : "#475569" },
                          ]}
                        >
                          Sisa: {formatRp(item.remaining)}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </>
      )}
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
  modeRow: { flexDirection: "row", gap: 6, marginBottom: 12 },
  modeChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
  },
  modeChipActive: { backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#0B4F9C" },
  modeText: { fontSize: 12, fontWeight: "600", color: "#64748B" },
  modeTextActive: { color: "#0B4F9C" },
  periodNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  navBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  navBtnText: { fontSize: 13, fontWeight: "700", color: "#334155" },
  periodLabel: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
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
  errorText: { fontSize: 13, color: "#DC2626", textAlign: "center" },
  retryBtn: {
    backgroundColor: "#0B4F9C",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  summaryHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  cardTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  pctBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pctBadgeText: { fontSize: 13, fontWeight: "700" },
  progressTrack: {
    height: 10,
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    overflow: "hidden",
  },
  progressTrackSmall: {
    height: 7,
    backgroundColor: "#E2E8F0",
    borderRadius: 999,
    overflow: "hidden",
    marginVertical: 6,
  },
  progressFill: { height: "100%", borderRadius: 999 },
  metricRow: { flexDirection: "row", gap: 10, marginTop: 14 },
  metricBox: { flex: 1, backgroundColor: "#F8FAFC", borderRadius: 10, padding: 12 },
  metricLabel: { fontSize: 11, color: "#64748B" },
  metricValue: { fontSize: 15, fontWeight: "700", color: "#0F172A", marginTop: 4 },
  remainingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  remainingLabel: { fontSize: 13, fontWeight: "600", color: "#475569" },
  remainingValue: { fontSize: 15, fontWeight: "700" },
  emptyText: { fontSize: 13, color: "#64748B", lineHeight: 20, marginTop: 8 },
  catList: { gap: 12, marginTop: 10 },
  catItem: {
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  catTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  catTitleWrap: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  catName: { fontSize: 13, fontWeight: "700", color: "#0F172A", flex: 1 },
  catPct: { fontSize: 13, fontWeight: "700" },
  catAmounts: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
  },
  catSub: { fontSize: 11, color: "#475569" },
});
