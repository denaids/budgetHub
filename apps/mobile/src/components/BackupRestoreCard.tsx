import type { BackupRestoreMode } from "@budget-hub/shared";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  createLocalBackupV2Snapshot,
  exportEncryptedBackupString,
  getOfflineStorageSummary,
  listCloudEncryptedBackups,
  restoreEncryptedBackupFromCloud,
  restoreFromLastRecoveryPoint,
  restoreLocalBackupAnyFormat,
  uploadEncryptedBackupToCloud,
  type OfflineStorageSummary,
} from "../db/backupService";
import type { DriveBackupFileItem } from "../services/googleDriveClient";

interface BackupRestoreCardProps {
  onDataRestored?: () => void;
}

export function BackupRestoreCard({ onDataRestored }: BackupRestoreCardProps) {
  const [summary, setSummary] = useState<OfflineStorageSummary | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>("MERGE");
  const [cloudFiles, setCloudFiles] = useState<DriveBackupFileItem[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadSummary = useCallback(async () => {
    const data = await getOfflineStorageSummary();
    setSummary(data);
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleExportLocal = async (encrypted: boolean) => {
    if (encrypted && passphrase.trim().length < 6) {
      setFeedback("Masukkan kata sandi backup minimal 6 karakter untuk enkripsi.");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const content = encrypted
        ? await exportEncryptedBackupString(passphrase.trim())
        : JSON.stringify(await createLocalBackupV2Snapshot(), null, 2);

      const ext = encrypted ? "bhbak.json" : "json";
      const fileName = `budgethub-backup-${new Date().toISOString().slice(0, 10)}.${ext}`;
      if (await Sharing.isAvailableAsync()) {
        const file = new File(Paths.cache, fileName);
        file.write(content);
        await Sharing.shareAsync(file.uri, {
          mimeType: "application/json",
          dialogTitle: "Simpan Backup Budget-Hub Family",
        });
        setFeedback(`File ${fileName} berhasil diekspor.`);
      } else {
        setFeedback("Fitur berbagi file tidak tersedia di platform ini.");
      }
      await loadSummary();
    } catch (err) {
      setFeedback(`Gagal membuat backup: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadEncryptedDrive = async () => {
    if (passphrase.trim().length < 6) {
      setFeedback("Kata sandi backup minimal 6 karakter wajib diisi sebelum upload ke Google Drive.");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const uploaded = await uploadEncryptedBackupToCloud(passphrase.trim());
      await loadSummary();
      setFeedback(`Backup terenkripsi berhasil diunggah ke Google Drive (${uploaded.name}).`);
    } catch (err) {
      setFeedback(`Gagal upload ke Drive: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDriveBackups = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const files = await listCloudEncryptedBackups();
      setCloudFiles(files);
      if (files.length === 0) {
        setFeedback("Belum ada file backup terenkripsi (.bhbak.json) di folder Drive.");
      }
    } catch (err) {
      setFeedback(`Gagal memuat daftar Drive: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  const confirmAndRunRestore = (label: string, runner: () => Promise<void>) => {
    const warning =
      restoreMode === "REPLACE"
        ? "Mode REPLACE akan mengganti data saat ini (aplikasi otomatis membuat Recovery Point lokal sebelum menimpa)."
        : "Mode MERGE akan menggabungkan data backup tanpa menimpa antrean lokal.";
    Alert.alert(`Konfirmasi Restore (${restoreMode})`, `${label}\n\n${warning}`, [
      { text: "Batal", style: "cancel" },
      {
        text: "Pulihkan",
        style: restoreMode === "REPLACE" ? "destructive" : "default",
        onPress: () => {
          void runner();
        },
      },
    ]);
  };

  const handleImportFile = async () => {
    const picked = await DocumentPicker.getDocumentAsync({
      type: ["application/json", "text/plain", "*/*"],
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets[0]?.uri) return;
    const uri = picked.assets[0].uri;
    const name = picked.assets[0].name;

    confirmAndRunRestore(`Pulihkan dari file ${name}?`, async () => {
      setBusy(true);
      setFeedback(null);
      try {
        const content = await new File(uri).text();
        const res = await restoreLocalBackupAnyFormat(
          content,
          restoreMode,
          passphrase.trim() || undefined
        );
        await loadSummary();
        onDataRestored?.();
        setFeedback(
          `Restore berhasil: ${res.accounts} akun, ${res.categories} kategori, ${res.transactions} transaksi.`
        );
      } catch (err) {
        setFeedback(`Gagal restore file: ${err instanceof Error ? err.message : "Format tidak valid"}`);
      } finally {
        setBusy(false);
      }
    });
  };

  const handleRestoreDriveItem = (item: DriveBackupFileItem) => {
    if (passphrase.trim().length < 6) {
      setFeedback("Masukkan kata sandi backup untuk mendekripsi file dari Google Drive.");
      return;
    }
    confirmAndRunRestore(`Pulihkan dari Drive: ${item.name}?`, async () => {
      setBusy(true);
      setFeedback(null);
      try {
        const res = await restoreEncryptedBackupFromCloud({
          fileId: item.id,
          passphrase: passphrase.trim(),
          mode: restoreMode,
        });
        await loadSummary();
        onDataRestored?.();
        setFeedback(
          `Restore Drive berhasil: ${res.accounts} akun, ${res.categories} kategori, ${res.transactions} transaksi.`
        );
      } catch (err) {
        setFeedback(`Gagal restore Drive: ${err instanceof Error ? err.message : "Error"}`);
      } finally {
        setBusy(false);
      }
    });
  };

  const handleRollbackRecoveryPoint = () => {
    Alert.alert(
      "Pulihkan Recovery Point",
      "Kembalikan database ke kondisi tepat sebelum restore REPLACE terakhir?",
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Pulihkan",
          onPress: async () => {
            setBusy(true);
            setFeedback(null);
            try {
              const res = await restoreFromLastRecoveryPoint();
              await loadSummary();
              onDataRestored?.();
              setFeedback(
                `Recovery Point berhasil dipulihkan (${res.transactions} transaksi, ${res.accounts} akun).`
              );
            } catch (err) {
              setFeedback(err instanceof Error ? err.message : "Gagal memulihkan recovery point.");
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Backup Terenkripsi & Pemulihan Data</Text>
      <Text style={styles.cardHint}>
        Backup ke Google Drive wajib terenkripsi. Setiap restore REPLACE otomatis menyimpan Recovery Point lokal.
      </Text>

      {summary && (
        <View style={styles.summaryBox}>
          <Text style={styles.summaryText}>
            SQLite Lokal: {summary.workspaces} workspace • {summary.accounts} akun •{" "}
            {summary.categories} kategori • {summary.transactions} transaksi
          </Text>
          {summary.last_backup_at && (
            <Text style={styles.metaText}>
              Backup terakhir: {new Date(summary.last_backup_at).toLocaleString("id-ID")}
            </Text>
          )}
        </View>
      )}

      <Text style={styles.label}>Kata Sandi Enkripsi Backup (min. 6 karakter)</Text>
      <TextInput
        style={styles.input}
        secureTextEntry
        value={passphrase}
        onChangeText={setPassphrase}
        placeholder="Kata sandi untuk enkripsi / dekripsi backup"
        placeholderTextColor="#94A3B8"
      />

      <View style={styles.row}>
        <TouchableOpacity
          style={[styles.primaryBtn, busy && styles.disabled]}
          onPress={() => handleExportLocal(true)}
          disabled={busy}
        >
          <Text style={styles.btnText}>Ekspor Terenkripsi</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.secondaryBtn, busy && styles.disabled]}
          onPress={() => handleExportLocal(false)}
          disabled={busy}
        >
          <Text style={styles.secondaryBtnText}>Ekspor JSON Lokal</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[styles.driveBtn, busy && styles.disabled]}
        onPress={handleUploadEncryptedDrive}
        disabled={busy}
      >
        <Text style={styles.btnText}>Upload Backup Terenkripsi ke Google Drive</Text>
      </TouchableOpacity>

      <Text style={styles.label}>Mode Pemulihan (Restore)</Text>
      <View style={styles.row}>
        {(["MERGE", "REPLACE"] as BackupRestoreMode[]).map((m) => (
          <TouchableOpacity
            key={m}
            style={[styles.modeChip, restoreMode === m && styles.modeChipActive]}
            onPress={() => setRestoreMode(m)}
          >
            <Text style={[styles.modeChipText, restoreMode === m && styles.modeChipTextActive]}>
              {m === "MERGE" ? "MERGE (Gabung Aman)" : "REPLACE (Ganti + Recovery Point)"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.row}>
        <TouchableOpacity
          style={[styles.secondaryBtn, busy && styles.disabled]}
          onPress={handleImportFile}
          disabled={busy}
        >
          <Text style={styles.secondaryBtnText}>Impor File Backup</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.secondaryBtn, busy && styles.disabled]}
          onPress={handleLoadDriveBackups}
          disabled={busy}
        >
          <Text style={styles.secondaryBtnText}>Daftar Backup Drive</Text>
        </TouchableOpacity>
      </View>

      {cloudFiles.length > 0 && (
        <View style={styles.cloudList}>
          {cloudFiles.map((f) => (
            <View key={f.id} style={styles.cloudRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cloudName} numberOfLines={1}>
                  {f.name}
                </Text>
                <Text style={styles.metaText}>
                  {f.createdTime ? new Date(f.createdTime).toLocaleString("id-ID") : ""}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.restoreSmallBtn}
                onPress={() => handleRestoreDriveItem(f)}
                disabled={busy}
              >
                <Text style={styles.btnText}>Pulihkan</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      {summary?.last_recovery_point_uri && (
        <TouchableOpacity
          style={styles.recoveryBtn}
          onPress={handleRollbackRecoveryPoint}
          disabled={busy}
        >
          <Text style={styles.recoveryBtnText}>
            Batalkan Restore Terakhir (Pulihkan Recovery Point)
          </Text>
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
    gap: 10,
  },
  cardTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  cardHint: { fontSize: 12, color: "#475569", lineHeight: 18 },
  summaryBox: {
    backgroundColor: "#F8FAFC",
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    gap: 2,
  },
  summaryText: { fontSize: 12, fontWeight: "600", color: "#0F172A" },
  metaText: { fontSize: 11, color: "#64748B" },
  label: { fontSize: 12, fontWeight: "600", color: "#334155", marginTop: 2 },
  input: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: "#0F172A",
    backgroundColor: "#F8FAFC",
  },
  row: { flexDirection: "row", gap: 8 },
  primaryBtn: {
    flex: 1,
    backgroundColor: "#0B4F9C",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  driveBtn: {
    backgroundColor: "#15803D",
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  btnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  secondaryBtnText: { color: "#0B4F9C", fontSize: 12, fontWeight: "700" },
  modeChip: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    alignItems: "center",
    backgroundColor: "#F8FAFC",
  },
  modeChipActive: { borderColor: "#0B4F9C", backgroundColor: "#EFF6FF" },
  modeChipText: { fontSize: 11, fontWeight: "600", color: "#475569", textAlign: "center" },
  modeChipTextActive: { color: "#0B4F9C", fontWeight: "700" },
  cloudList: { gap: 6 },
  cloudRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#F8FAFC",
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  cloudName: { fontSize: 12, fontWeight: "600", color: "#0F172A" },
  restoreSmallBtn: {
    backgroundColor: "#0B4F9C",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  recoveryBtn: {
    backgroundColor: "#FEF3C7",
    borderWidth: 1,
    borderColor: "#F59E0B",
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
  },
  recoveryBtnText: { color: "#B45309", fontSize: 12, fontWeight: "700" },
  disabled: { opacity: 0.6 },
  feedback: { fontSize: 12, color: "#0B4F9C", lineHeight: 17 },
});
