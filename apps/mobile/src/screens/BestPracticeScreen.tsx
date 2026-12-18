import {
  FAMILY_BUDGET_TEMPLATES,
  FAMILY_FINANCIAL_HEALTH_RULES,
  calculateBudgetAllocation,
} from "@budget-hub/shared";
import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { BackupRestoreCard } from "../components/BackupRestoreCard";
import { IntegrationSettingsCard } from "../components/IntegrationSettingsCard";
import { PinLockCard } from "../components/PinLockCard";

function formatRupiah(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export function BestPracticeScreen() {
  const [incomeInput, setIncomeInput] = useState("15000000");
  const [selectedTemplateId, setSelectedTemplateId] = useState(FAMILY_BUDGET_TEMPLATES[0].id);

  const monthlyIncome = useMemo(() => {
    const cleaned = incomeInput.replace(/[^\d]/g, "");
    return Number(cleaned) || 0;
  }, [incomeInput]);

  const activeTemplate = useMemo(
    () =>
      FAMILY_BUDGET_TEMPLATES.find((t) => t.id === selectedTemplateId) ??
      FAMILY_BUDGET_TEMPLATES[0],
    [selectedTemplateId]
  );

  const allocations = useMemo(
    () => calculateBudgetAllocation(monthlyIncome, selectedTemplateId),
    [monthlyIncome, selectedTemplateId]
  );

  return (
    <View style={styles.container}>
      {/* Kalkulator Alokasi Best Practice */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Kalkulator Alokasi Budget Keluarga</Text>
        <Text style={styles.cardHint}>
          Masukkan estimasi penghasilan bersih bulanan keluarga untuk melihat rekomendasi alokasi
          terbaik.
        </Text>

        <Text style={styles.inputLabel}>Penghasilan Bersih / Bulan (Rp)</Text>
        <TextInput
          style={styles.input}
          keyboardType="numeric"
          value={incomeInput}
          onChangeText={setIncomeInput}
          placeholder="Contoh: 15000000"
          placeholderTextColor="#94A3B8"
        />

        <Text style={styles.inputLabel}>Pilih Metode Alokasi</Text>
        <View style={styles.templateList}>
          {FAMILY_BUDGET_TEMPLATES.map((tpl) => {
            const isSelected = tpl.id === selectedTemplateId;
            return (
              <TouchableOpacity
                key={tpl.id}
                style={[styles.templateChip, isSelected && styles.templateChipActive]}
                onPress={() => setSelectedTemplateId(tpl.id)}
              >
                <Text
                  style={[styles.templateChipTitle, isSelected && styles.templateChipTitleActive]}
                >
                  {tpl.name}
                </Text>
                <Text style={styles.templateChipSubtitle}>{tpl.subtitle}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.recommendedNote}>Cocok untuk: {activeTemplate.recommended_for}</Text>

        <View style={styles.resultList}>
          {allocations.map((item) => (
            <View key={item.id} style={styles.resultRow}>
              <View style={styles.resultHeader}>
                <Text style={styles.resultLabel}>
                  {item.label} ({item.percentage}%)
                </Text>
                <Text style={styles.resultAmount}>{formatRupiah(item.amount)}</Text>
              </View>
              <Text style={styles.resultGuidance}>{item.guidance}</Text>
              <Text style={styles.resultGroups}>Pos: {item.mapped_groups.join(" • ")}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* 5 Aturan Emas Kesehatan Keuangan Keluarga */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>5 Aturan Emas Keuangan Keluarga</Text>
        <View style={styles.ruleList}>
          {FAMILY_FINANCIAL_HEALTH_RULES.map((rule) => (
            <View key={rule.id} style={styles.ruleItem}>
              <View style={styles.ruleHeader}>
                <Text style={styles.ruleTitle}>{rule.title}</Text>
                <View style={styles.targetPill}>
                  <Text style={styles.targetPillText}>{rule.target}</Text>
                </View>
              </View>
              <Text style={styles.ruleDesc}>{rule.description}</Text>
            </View>
          ))}
        </View>
      </View>
      {/* Pengaturan Integrasi Standalone / Backend */}
      <IntegrationSettingsCard />

      {/* Offline Storage, Backup & Restore */}
      <BackupRestoreCard />

      {/* Keamanan PIN Lokal */}
      <PinLockCard />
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
  cardTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A", marginBottom: 4 },
  cardHint: { fontSize: 13, color: "#475569", lineHeight: 19, marginBottom: 12 },
  inputLabel: { fontSize: 12, fontWeight: "600", color: "#334155", marginBottom: 6, marginTop: 8 },
  input: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: "600",
    color: "#0F172A",
    backgroundColor: "#F8FAFC",
  },
  templateList: { gap: 8, marginTop: 2 },
  templateChip: {
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 10,
    padding: 10,
    backgroundColor: "#F8FAFC",
  },
  templateChipActive: {
    borderColor: "#1D4ED8",
    backgroundColor: "#EFF6FF",
  },
  templateChipTitle: { fontSize: 13, fontWeight: "700", color: "#1E293B" },
  templateChipTitleActive: { color: "#1D4ED8" },
  templateChipSubtitle: { fontSize: 12, color: "#64748B", marginTop: 2 },
  recommendedNote: {
    fontSize: 12,
    color: "#1E40AF",
    backgroundColor: "#EFF6FF",
    padding: 10,
    borderRadius: 8,
    marginTop: 10,
  },
  resultList: { gap: 10, marginTop: 12 },
  resultRow: {
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  resultHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  resultLabel: { flex: 1, fontSize: 13, fontWeight: "700", color: "#0F172A" },
  resultAmount: { fontSize: 14, fontWeight: "700", color: "#15803D" },
  resultGuidance: { fontSize: 12, color: "#475569", marginTop: 4, lineHeight: 17 },
  resultGroups: { fontSize: 11, color: "#64748B", marginTop: 4 },
  ruleList: { gap: 10, marginTop: 8 },
  ruleItem: {
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  ruleHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  ruleTitle: { fontSize: 13, fontWeight: "700", color: "#0F172A", flex: 1 },
  targetPill: {
    backgroundColor: "#DCFCE7",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  targetPillText: { fontSize: 11, fontWeight: "700", color: "#166534" },
  ruleDesc: { fontSize: 12, color: "#475569", lineHeight: 18 },
});
