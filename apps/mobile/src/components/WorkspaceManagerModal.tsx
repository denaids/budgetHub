import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  archiveCustomWorkspace,
  createCustomWorkspace,
  linkPersonalSpreadsheet,
  listWorkspacesWithSheets,
  renameCustomWorkspace,
  setWorkspaceSpreadsheet,
  unlinkPersonalSpreadsheet,
  type WorkspaceWithSheet,
} from "../db/repositories";
import {
  GoogleFamilySheetRepository,
  createWorkspaceSpreadsheetMobile,
} from "../services/familySheetsV2Client";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

export interface WorkspaceManagerModalProps {
  visible: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export function WorkspaceManagerModal({
  visible,
  onClose,
  onChanged,
}: WorkspaceManagerModalProps) {
  const [items, setItems] = useState<WorkspaceWithSheet[]>([]);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [linkingPersonal, setLinkingPersonal] = useState(false);
  const [personalSheetInput, setPersonalSheetInput] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setItems(await listWorkspacesWithSheets());
  }, []);

  useEffect(() => {
    if (visible) {
      setFeedback(null);
      load();
    }
  }, [visible, load]);

  const provisionSheet = async (ws: WorkspaceWithSheet) => {
    setBusyId(ws.id);
    try {
      const title =
        ws.type === "personal"
          ? "Budget-Hub \u2014 Pribadi (Private)"
          : `Budget-Hub \u2014 ${ws.name}`;
      const spreadsheetId = await createWorkspaceSpreadsheetMobile(title);
      if (ws.type === "personal") {
        await linkPersonalSpreadsheet(spreadsheetId);
      } else {
        await setWorkspaceSpreadsheet(ws.id, spreadsheetId);
      }
      await new GoogleFamilySheetRepository(spreadsheetId).ensureFamilySchema(ws.id, ws.name);
      setFeedback(
        ws.type === "personal"
          ? `GSheet Pribadi berhasil dibuat (${spreadsheetId}). Simpan/salin ID ini untuk dihubungkan di perangkat lain, lalu tekan Sync.`
          : `GSheet "${ws.name}" berhasil dibuat. Bagikan akses Editor ke anggota keluarga yang boleh melihatnya, lalu sinkronkan.`
      );
    } catch (err) {
      setFeedback(
        `Gagal membuat GSheet untuk "${ws.name}": ${err instanceof Error ? err.message : "Error"}. Pastikan sudah login Google, lalu coba lagi.`
      );
    } finally {
      setBusyId(null);
      await load();
      onChanged();
    }
  };

  const handleLinkPersonalSheet = async (ws: WorkspaceWithSheet) => {
    setFeedback(null);
    setBusyId(ws.id);
    try {
      const trimmed = personalSheetInput.trim();
      await linkPersonalSpreadsheet(trimmed);
      await new GoogleFamilySheetRepository(trimmed).ensureFamilySchema(ws.id, ws.name);
      setPersonalSheetInput("");
      setLinkingPersonal(false);
      setFeedback("GSheet Pribadi terhubung. Tekan Sync untuk menyinkronkan data antar perangkat.");
    } catch (err) {
      setFeedback(
        `Gagal menghubungkan GSheet Pribadi: ${err instanceof Error ? err.message : "Error"}`
      );
    } finally {
      setBusyId(null);
      await load();
      onChanged();
    }
  };

  const handleUnlinkPersonalSheet = () => {
    Alert.alert(
      "Putuskan GSheet Pribadi",
      "Kembalikan ruang Pribadi ke mode lokal di HP? Data lokal tetap aman dan tidak terhapus.",
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Putuskan",
          style: "destructive",
          onPress: async () => {
            await unlinkPersonalSpreadsheet();
            setFeedback("GSheet Pribadi diputuskan. Ruang Pribadi kembali ke mode lokal.");
            await load();
            onChanged();
          },
        },
      ]
    );
  };

  const handleCreate = async () => {
    setFeedback(null);
    try {
      const ws = await createCustomWorkspace({ name: newName });
      setNewName("");
      await load();
      onChanged();
      Alert.alert(
        "Ruang Dibuat",
        `"${ws.name}" siap dipakai. Buat Google Spreadsheet khusus ruang ini sekarang?`,
        [
          { text: "Nanti", style: "cancel" },
          {
            text: "Buat GSheet",
            onPress: () => {
              void provisionSheet({ ...ws, spreadsheet_id: null });
            },
          },
        ]
      );
    } catch (err) {
      Alert.alert("Gagal Membuat Ruang", err instanceof Error ? err.message : "Error");
    }
  };

  const handleRename = async (ws: WorkspaceWithSheet) => {
    try {
      await renameCustomWorkspace(ws.id, editName);
      setEditingId(null);
      await load();
      onChanged();
    } catch (err) {
      Alert.alert("Gagal Mengubah Nama", err instanceof Error ? err.message : "Error");
    }
  };

  const handleArchive = (ws: WorkspaceWithSheet) => {
    Alert.alert(
      "Arsipkan Ruang Usaha",
      `Arsipkan "${ws.name}"? Data tetap tersimpan di GSheet-nya, hanya disembunyikan dari aplikasi.`,
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Arsipkan",
          style: "destructive",
          onPress: async () => {
            try {
              await archiveCustomWorkspace(ws.id);
              await load();
              onChanged();
            } catch (err) {
              Alert.alert("Gagal", err instanceof Error ? err.message : "Error");
            }
          },
        },
      ]
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={{ backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Kelola Ruang & GSheet</Text>
            <Text style={styles.sub}>
              Pribadi & Keluarga bersifat wajib (terkunci). Ruang usaha dapat ditambah, diubah, dan
              diarsipkan; masing-masing punya Google Spreadsheet sendiri.
            </Text>
          </View>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeText}>Tutup</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Tambah Ruang Usaha</Text>
          <TextInput
            style={styles.input}
            value={newName}
            onChangeText={setNewName}
            placeholder="Contoh: Usaha A"
            placeholderTextColor="#94A3B8"
          />
          <TouchableOpacity style={styles.primaryBtn} onPress={handleCreate}>
            <Text style={styles.primaryText}>+ Buat Ruang Usaha</Text>
          </TouchableOpacity>
        </View>

        {feedback && <Text style={styles.feedback}>{feedback}</Text>}

        {items.map((ws) => {
          const locked = ws.is_mandatory;
          const busy = busyId === ws.id;
          return (
            <View key={ws.id} style={[styles.card, locked && styles.cardLocked]}>
              <View style={styles.rowBetween}>
                {editingId === ws.id ? (
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={editName}
                    onChangeText={setEditName}
                    autoFocus
                  />
                ) : (
                  <Text style={styles.wsName}>{ws.name}</Text>
                )}
                <View style={[styles.badge, locked ? styles.badgeLocked : styles.badgeOpen]}>
                  <Text style={[styles.badgeText, locked ? { color: "#92400E" } : { color: "#1D4ED8" }]}>
                    {locked ? "WAJIB \u2022 TERKUNCI" : "USAHA"}
                  </Text>
                </View>
              </View>

              <Text style={styles.meta}>
                {ws.type === "personal"
                  ? ws.spreadsheet_id
                    ? `GSheet Pribadi (terpisah): ${ws.spreadsheet_id.slice(0, 18)}\u2026`
                    : "Lokal di HP \u2022 opsional: hubungkan GSheet Pribadi untuk multi-device"
                  : ws.type === "family"
                    ? "GSheet Keluarga (diatur di Pengaturan)"
                    : ws.spreadsheet_id
                      ? `GSheet: ${ws.spreadsheet_id.slice(0, 18)}\u2026`
                      : "GSheet belum dibuat"}
              </Text>

              {ws.type === "personal" && (
                <View style={styles.actionRow}>
                  {!ws.spreadsheet_id ? (
                    linkingPersonal ? (
                      <View style={{ flex: 1, gap: 6 }}>
                        <TextInput
                          style={styles.input}
                          value={personalSheetInput}
                          onChangeText={setPersonalSheetInput}
                          placeholder="Tempel Spreadsheet ID Pribadi"
                          placeholderTextColor="#94A3B8"
                          autoCapitalize="none"
                        />
                        <View style={styles.actionRow}>
                          <TouchableOpacity
                            style={styles.smallPrimary}
                            onPress={() => handleLinkPersonalSheet(ws)}
                            disabled={busy}
                          >
                            {busy ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <Text style={styles.primaryText}>Hubungkan</Text>
                            )}
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.smallGhost}
                            onPress={() => {
                              setLinkingPersonal(false);
                              setPersonalSheetInput("");
                            }}
                          >
                            <Text style={styles.ghostText}>Batal</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : (
                      <>
                        <TouchableOpacity
                          style={styles.smallPrimary}
                          onPress={() => provisionSheet(ws)}
                          disabled={busy}
                        >
                          {busy ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.primaryText}>Buat GSheet Pribadi</Text>
                          )}
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.smallGhost}
                          onPress={() => setLinkingPersonal(true)}
                          disabled={busy}
                        >
                          <Text style={styles.ghostText}>Hubungkan ID</Text>
                        </TouchableOpacity>
                      </>
                    )
                  ) : (
                    <>
                      <TouchableOpacity
                        style={styles.smallGhost}
                        onPress={() =>
                          Linking.openURL(
                            `https://docs.google.com/spreadsheets/d/${ws.spreadsheet_id}`
                          )
                        }
                      >
                        <Text style={styles.ghostText}>Buka GSheet</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.smallDanger}
                        onPress={handleUnlinkPersonalSheet}
                      >
                        <Text style={styles.dangerText}>Putuskan</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              )}

              {!locked && (
                <View style={styles.actionRow}>
                  {editingId === ws.id ? (
                    <>
                      <TouchableOpacity style={styles.smallPrimary} onPress={() => handleRename(ws)}>
                        <Text style={styles.primaryText}>Simpan</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.smallGhost} onPress={() => setEditingId(null)}>
                        <Text style={styles.ghostText}>Batal</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      {!ws.spreadsheet_id && (
                        <TouchableOpacity
                          style={styles.smallPrimary}
                          onPress={() => provisionSheet(ws)}
                          disabled={busy}
                        >
                          {busy ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.primaryText}>Buat GSheet</Text>
                          )}
                        </TouchableOpacity>
                      )}
                      {ws.spreadsheet_id && (
                        <TouchableOpacity
                          style={styles.smallGhost}
                          onPress={() =>
                            Linking.openURL(
                              `https://docs.google.com/spreadsheets/d/${ws.spreadsheet_id}`
                            )
                          }
                        >
                          <Text style={styles.ghostText}>Buka GSheet</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.smallGhost}
                        onPress={() => {
                          setEditingId(ws.id);
                          setEditName(ws.name);
                        }}
                      >
                        <Text style={styles.ghostText}>Ubah Nama</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.smallDanger} onPress={() => handleArchive(ws)}>
                        <Text style={styles.dangerText}>Arsipkan</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
      </KeyboardAwareModalView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  headerRow: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  title: { fontSize: 18, fontWeight: "700", color: colors.text },
  sub: { fontSize: 11, color: colors.muted, marginTop: 2, lineHeight: 16 },
  closeBtn: { backgroundColor: colors.border, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  closeText: { fontSize: 12, fontWeight: "700", color: colors.text },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  cardLocked: { backgroundColor: "#FFFBEB", borderColor: "#FDE68A" },
  cardTitle: { fontSize: 14, fontWeight: "700", color: colors.text },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  wsName: { flex: 1, fontSize: 15, fontWeight: "700", color: colors.text },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeLocked: { backgroundColor: "#FEF3C7" },
  badgeOpen: { backgroundColor: "#DBEAFE" },
  badgeText: { fontSize: 9, fontWeight: "700" },
  meta: { fontSize: 11, color: colors.muted },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.background,
  },
  primaryBtn: { backgroundColor: colors.primary, paddingVertical: 11, borderRadius: 10, alignItems: "center" },
  primaryText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  smallPrimary: { backgroundColor: colors.primary, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8, minWidth: 70, alignItems: "center" },
  smallGhost: { backgroundColor: colors.surface, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8 },
  ghostText: { color: colors.primary, fontSize: 12, fontWeight: "700" },
  smallDanger: { backgroundColor: "#FEE2E2", paddingHorizontal: 11, paddingVertical: 7, borderRadius: 8 },
  dangerText: { color: "#B91C1C", fontSize: 12, fontWeight: "700" },
  feedback: { fontSize: 12, color: colors.primary, lineHeight: 17 },
});
