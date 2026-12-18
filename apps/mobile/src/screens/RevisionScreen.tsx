import type { Semester } from "@budget-hub/shared";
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
import {
  getLocalSemesterEvaluation,
  listLocalBudgetRevisions,
  type LocalBudgetRevisionRow,
  type SemesterEvalItem,
} from "../db/queries";
import { applySemesterRevisionOffline, runFullSync } from "../db/syncService";

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

interface RevisionScreenProps {
  refreshTrigger: number;
  onDataChanged: () => void;
}

export function RevisionScreen({
  refreshTrigger,
  onDataChanged,
}: RevisionScreenProps) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [evalItems, setEvalItems] = useState<SemesterEvalItem[]>([]);
  const [revisions, setRevisions] = useState<LocalBudgetRevisionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal Form Revisi
  const [selectedItem, setSelectedItem] = useState<SemesterEvalItem | null>(null);
  const [semester, setSemester] = useState<Semester>("S2");
  const [newMonthlyInput, setNewMonthlyInput] = useState("");
  const [reason, setReason] = useState("");
  const [approvedBy, setApprovedBy] = useState("Ayah & Ibu");
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [evalList, revList] = await Promise.all([
        getLocalSemesterEvaluation(year),
        listLocalBudgetRevisions(year),
      ]);
      setEvalItems(evalList);
      setRevisions(revList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data revisi semester");
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const openRevisionModal = (item: SemesterEvalItem) => {
    setSelectedItem(item);
    setSemester("S2");
    setNewMonthlyInput(String(item.s2_current_monthly || item.s2_initial_monthly || 0));
    setReason("");
  };

  const handleSubmitRevision = async () => {
    if (!selectedItem) return;
    const newMonthly = Number(newMonthlyInput.replace(/[^\d]/g, ""));
    if (Number.isNaN(newMonthly) || newMonthly < 0) {
      Alert.alert("Nominal Tidak Valid", "Masukkan nominal bulanan baru >= 0.");
      return;
    }
    if (reason.trim().length < 3) {
      Alert.alert("Alasan Wajib Diisi", "Tulis alasan revisi minimal 3 karakter.");
      return;
    }

    setSaving(true);
    try {
      await applySemesterRevisionOffline({
        fiscal_year: year,
        semester,
        category_id: selectedItem.category_id,
        new_monthly_amount: newMonthly,
        reason: reason.trim(),
        approved_by: approvedBy.trim() || "Keluarga",
      });

      try {
        await runFullSync();
      } catch {
        // Offline mode — biarkan PENDING_SYNC
      }

      setSelectedItem(null);
      await loadData();
      onDataChanged();
    } catch (err) {
      Alert.alert("Gagal", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.yearRow}>
          <TouchableOpacity style={styles.navBtn} onPress={() => setYear((y) => y - 1)}>
            <Text style={styles.navBtnText}>◀</Text>
          </TouchableOpacity>
          <View style={styles.center}>
            <Text style={styles.cardTitle}>Evaluasi & Revisi Semester {year}</Text>
            <Text style={styles.cardHint}>
              Rencana awal tetap utuh; revisi dicatat ke audit log.
            </Text>
          </View>
          <TouchableOpacity style={styles.navBtn} onPress={() => setYear((y) => y + 1)}>
            <Text style={styles.navBtnText}>▶</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading && (
        <View style={styles.stateCard}>
          <ActivityIndicator size="small" color="#1D4ED8" />
          <Text style={styles.stateText}>Menghitung evaluasi S1 & S2...</Text>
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
        <>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Perbandingan Plan S1 vs Realisasi S1 & S2</Text>
            {evalItems.map((item) => (
              <View key={item.category_id} style={styles.evalRow}>
                <View style={styles.evalInfo}>
                  <Text style={styles.evalName}>{item.category_name}</Text>
                  <Text style={styles.evalMeta}>
                    S1 Plan: {formatRp(item.s1_initial)} • S1 Aktual: {formatRp(item.s1_actual)}
                  </Text>
                  <Text style={styles.evalMeta}>
                    S2 Aktif/bln: {formatRp(item.s2_current_monthly)} (Awal:{" "}
                    {formatRp(item.s2_initial_monthly)})
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.revBtn}
                  onPress={() => openRevisionModal(item)}
                >
                  <Text style={styles.revBtnText}>Revisi</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Riwayat Audit Revisi ({revisions.length})</Text>
            {revisions.length === 0 ? (
              <Text style={styles.emptyText}>
                Belum ada revisi semester tercatat untuk tahun {year}.
              </Text>
            ) : (
              revisions.map((rev) => (
                <View key={rev.revision_id} style={styles.revLog}>
                  <View style={styles.revTop}>
                    <Text style={styles.revCat}>
                      [{rev.semester}] {rev.category_name}
                    </Text>
                    <Text
                      style={[
                        styles.revDelta,
                        { color: rev.delta >= 0 ? "#1D4ED8" : "#B45309" },
                      ]}
                    >
                      {rev.delta >= 0 ? "+" : ""}
                      {formatRp(rev.delta)}
                    </Text>
                  </View>
                  <Text style={styles.revMeta}>
                    {formatRp(rev.old_amount)} → {formatRp(rev.new_amount)} •{" "}
                    {rev.sync_status === "SYNCED" ? "Tersinkron" : "Menunggu Sync"}
                  </Text>
                  <Text style={styles.revReason}>
                    Alasan: {rev.reason} (Disetujui: {rev.approved_by})
                  </Text>
                </View>
              ))
            )}
          </View>
        </>
      )}

      <Modal
        visible={Boolean(selectedItem)}
        animationType="slide"
        onRequestClose={() => setSelectedItem(null)}
      >
        {selectedItem && (
          <ScrollView contentContainerStyle={styles.modalContainer}>
            <Text style={styles.modalTitle}>Revisi Anggaran: {selectedItem.category_name}</Text>

            <Text style={styles.label}>Target Semester</Text>
            <View style={styles.semRow}>
              {(["S1", "S2"] as Semester[]).map((s) => (
                <TouchableOpacity
                  key={s}
                  style={[styles.semChip, semester === s && styles.semChipActive]}
                  onPress={() => setSemester(s)}
                >
                  <Text style={[styles.semText, semester === s && styles.semTextActive]}>
                    {s === "S1" ? "Semester 1 (Jan–Jun)" : "Semester 2 (Jul–Des)"}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.label}>Nominal Baru / Bulan (Rp)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={newMonthlyInput}
              onChangeText={setNewMonthlyInput}
            />

            <Text style={styles.label}>Alasan Revisi (Wajib)</Text>
            <TextInput
              style={styles.input}
              value={reason}
              onChangeText={setReason}
              placeholder="Contoh: Kenaikan SPP sekolah anak"
            />

            <Text style={styles.label}>Disetujui Oleh</Text>
            <TextInput
              style={styles.input}
              value={approvedBy}
              onChangeText={setApprovedBy}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setSelectedItem(null)}
                disabled={saving}
              >
                <Text style={styles.cancelText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSubmitRevision}
                disabled={saving}
              >
                <Text style={styles.saveText}>
                  {saving ? "Menyimpan..." : "Simpan Revisi"}
                </Text>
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
    gap: 10,
  },
  yearRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  center: { flex: 1, alignItems: "center" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
  cardHint: { fontSize: 11, color: "#64748B", marginTop: 2, textAlign: "center" },
  navBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  navBtnText: { fontSize: 13, fontWeight: "700", color: "#334155" },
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
  sectionTitle: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
  evalRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  evalInfo: { flex: 1, gap: 2 },
  evalName: { fontSize: 13, fontWeight: "700", color: "#0F172A" },
  evalMeta: { fontSize: 11, color: "#475569" },
  revBtn: {
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  revBtnText: { fontSize: 12, fontWeight: "700", color: "#1D4ED8" },
  emptyText: { fontSize: 13, color: "#64748B" },
  revLog: {
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    gap: 3,
  },
  revTop: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  revCat: { fontSize: 12, fontWeight: "700", color: "#0F172A", flex: 1 },
  revDelta: { fontSize: 12, fontWeight: "700" },
  revMeta: { fontSize: 11, color: "#475569" },
  revReason: { fontSize: 11, color: "#334155" },
  modalContainer: { padding: 20, gap: 10, backgroundColor: "#F8FAFC", flexGrow: 1 },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#0F172A" },
  label: { fontSize: 12, fontWeight: "600", color: "#334155", marginTop: 6 },
  semRow: { flexDirection: "row", gap: 8 },
  semChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    alignItems: "center",
  },
  semChipActive: { borderColor: "#1D4ED8", backgroundColor: "#EFF6FF" },
  semText: { fontSize: 12, fontWeight: "600", color: "#475569" },
  semTextActive: { color: "#1D4ED8" },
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
  modalActions: { flexDirection: "row", gap: 10, marginTop: 12 },
  cancelBtn: {
    flex: 1,
    backgroundColor: "#E2E8F0",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  cancelText: { color: "#1E293B", fontSize: 13, fontWeight: "700" },
  saveBtn: {
    flex: 2,
    backgroundColor: "#1D4ED8",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  saveText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
});
