import type { BackupRestoreMode } from "@budget-hub/shared";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  createLocalBackupSnapshot,
  getOfflineStorageSummary,
  restoreFromCloudSheets,
  restoreLocalBackupSnapshot,
  type OfflineStorageSummary,
} from "../db/backupService";

export function BackupRestoreCard() {
  const [summary, setSummary] = useState<OfflineStorageSummary | null>(null);
  const [backupJson, setBackupJson] = useState("");
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>("MERGE");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadSummary = useCallback(async () => {
    const data = await getOfflineStorageSummary();
    setSummary(data);
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleExportFile = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const snapshot = await createLocalBackupSnapshot();
      const jsonText = JSON.stringify(snapshot, null, 2);
      setBackupJson(jsonText);

      const fileName = `budget-hub-backup-${new Date().toISOString().slice(0, 10)}.json`;
      if (await Sharing.isAvailableAsync()) {
        const file = new File(Paths.cache, fileName);
        file.write(jsonText);
        await Sharing.shareAsync(file.uri, {
          mimeType: "application/json",
          dialogTitle: "Simpan Backup Budget-Hub",
        });
        setFeedback(`File backup ${fileName} berhasil diekspor.`);
      } else {
        setFeedback("Backup JSON dibuat di kotak teks (fitur share file tidak tersedia di platform ini).");
      }
      await loadSummary();
    } catch (err) {
      setFeedback(`Gagal membuat backup: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/plain", "*/*"],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets[0]?.uri) {
        setBusy(false);
        return;
      }

      const content = await new File(picked.assets[0].uri).text();
      const restored = await restoreLocalBackupSnapshot(content, restoreMode);
      await loadSummary();
      setFeedback(
        `Restore file (${restoreMode}) berhasil: ${restored.categories} kategori, ${restored.budget_plans} rencana, ${restored.transactions} transaksi.`
      );
    } catch (err) {
      setFeedback(`Gagal impor file backup: ${err instanceof Error ? err.message : "Format tidak valid"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreLocal = async () => {
    if (!backupJson.trim()) {
      setFeedback("Tempel JSON hasil backup atau gunakan tombol Impor File .json.");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const restored = await restoreLocalBackupSnapshot(backupJson, restoreMode);
      await loadSummary();
      setFeedback(
        `Restore (${restoreMode}) berhasil: ${restored.categories} kategori, ${restored.budget_plans} rencana, ${restored.transactions} transaksi.`
      );
    } catch (err) {
      setFeedback(`Gagal restore JSON: ${err instanceof Error ? err.message : "Format tidak valid"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreCloud = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const restored = await restoreFromCloudSheets(restoreMode);
      await loadSummary();
      setFeedback(
        `Restore dari Google Sheets (${restoreMode}) berhasil: ${restored.transactions} transaksi & ${restored.budget_plans} rencana dipulihkan.`
      );
    } catch (err) {
      setFeedback(
        `Gagal menarik backup cloud (pastikan online & API berjalan): ${err instanceof Error ? err.message : "Error"}`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Offline Storage, Backup & Restore</Text>
      <Text style={styles.cardHint}>
        Semua data tersimpan di penyimpanan local agar tetap bisa digunakan tanpa internet. Ekspor
        file
        backup .json secara berkala atau pulihkan dari Google Sheets saat ganti HP.
      </Text>

      {summary && (
        <View style={styles.statsGrid}>
          <View style={styles.statBox}>
            <Text style={styles.statNum}>{summary.categories}</Text>
            <Text style={styles.statLabel}>Kategori</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statNum}>{summary.budget_plans}</Text>
            <Text style={styles.statLabel}>Rencana</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statNum}>{summary.transactions}</Text>
            <Text style={styles.statLabel}>Transaksi</Text>
          </View>
        </View>
      )}

      <View style={styles.modeRow}>
        <Text style={styles.modeLabel}>Mode Restore:</Text>
        {(["MERGE", "REPLACE"] as BackupRestoreMode[]).map((mode) => (
          <TouchableOpacity
            key={mode}
            style={[styles.modeChip, restoreMode === mode && styles.modeChipActive]}
            onPress={() => setRestoreMode(mode)}
          >
            <Text style={[styles.modeChipText, restoreMode === mode && styles.modeChipTextActive]}>
              {mode === "MERGE" ? "Gabung (Aman)" : "Timpa Semua"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.actionRow}>
        <TouchableOpacity style={styles.primaryBtn} onPress={handleExportFile} disabled={busy}>
          <Text style={styles.primaryBtnText}>Ekspor File .json</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondaryBtn} onPress={handleImportFile} disabled={busy}>
          <Text style={styles.secondaryBtnText}>Impor File .json</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={styles.cloudBtn} onPress={handleRestoreCloud} disabled={busy}>
        <Text style={styles.cloudBtnText}>Pulihkan dari Google Sheets (Ganti HP)</Text>
      </TouchableOpacity>

      <TextInput
        style={styles.jsonBox}
        multiline
        value={backupJson}
        onChangeText={setBackupJson}
        placeholder="Atau tempel JSON backup di sini..."
        placeholderTextColor="#94A3B8"
      />

      {backupJson.trim().length > 0 && (
        <TouchableOpacity style={styles.textRestoreBtn} onPress={handleRestoreLocal} disabled={busy}>
          <Text style={styles.textRestoreBtnText}>Restore dari Teks JSON di Atas</Text>
        </TouchableOpacity>
      )}

      {feedback && <Text style={styles.feedback}>{feedback}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  cardTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A", marginBottom: 4 },
  cardHint: { fontSize: 13, color: "#475569", lineHeight: 19, marginBottom: 12 },
  statsGrid: { flexDirection: "row", gap: 8, marginBottom: 12 },
  statBox: {
    flex: 1,
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    padding: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  statNum: { fontSize: 18, fontWeight: "700", color: "#0F172A" },
  statLabel: { fontSize: 11, color: "#64748B", marginTop: 2 },
  modeRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  modeLabel: { fontSize: 12, fontWeight: "600", color: "#334155" },
  modeChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "#F8FAFC",
  },
  modeChipActive: { borderColor: "#0B4F9C", backgroundColor: "#EFF6FF" },
  modeChipText: { fontSize: 11, fontWeight: "600", color: "#475569" },
  modeChipTextActive: { color: "#0B4F9C" },
  actionRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  primaryBtn: {
    flex: 1,
    backgroundColor: "#0B4F9C",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  secondaryBtn: {
    flex: 1,
    backgroundColor: "#0F766E",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  secondaryBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  cloudBtn: {
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
    marginBottom: 10,
  },
  cloudBtnText: { color: "#1E293B", fontSize: 12, fontWeight: "600" },
  jsonBox: {
    minHeight: 80,
    maxHeight: 150,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    padding: 10,
    fontSize: 11,
    color: "#0F172A",
    backgroundColor: "#F8FAFC",
    textAlignVertical: "top",
  },
  textRestoreBtn: {
    marginTop: 8,
    backgroundColor: "#334155",
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
  },
  textRestoreBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  feedback: { fontSize: 12, color: "#1E40AF", marginTop: 8, lineHeight: 18 },
});
