import type {
  WorkspaceMember,
  WorkspaceRole,
} from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  FAMILY_WORKSPACE_ID,
  addOrUpdateFamilyMember,
  updateWorkspaceMemberRole,
  listAllUnresolvedConflictsWithWorkspace,
  listWorkspaceMembers,
  type SyncConflictWithWorkspace,
} from "../db/repositories";
import {
  getSyncStats,
  resolveSyncConflict,
  type ExtendedSyncStats,
} from "../db/syncService";
import {
  getIntegrationConfig,
  saveIntegrationConfig,
  type IntegrationConfig,
} from "../services/integrationConfig";
import { colors } from "../theme/colors";

const ROLES: { key: WorkspaceRole; label: string }[] = [
  { key: "admin", label: "Admin" },
  { key: "member", label: "Anggota" },
  { key: "viewer", label: "Viewer" },
];

function summarizePayload(json: string): string {
  try {
    const obj = JSON.parse(json) as Record<string, unknown>;
    const parts: string[] = [];
    if (obj.merchant) parts.push(`Toko: ${String(obj.merchant)}`);
    if (obj.group_name) parts.push(String(obj.group_name));
    if (obj.name) parts.push(`Nama: ${String(obj.name)}`);
    if (typeof obj.amount === "number") {
      parts.push(`Rp ${obj.amount.toLocaleString("id-ID")}`);
    }
    if (typeof obj.opening_balance === "number") {
      parts.push(`Saldo Awal: Rp ${obj.opening_balance.toLocaleString("id-ID")}`);
    }
    if (obj.transaction_date) parts.push(String(obj.transaction_date));
    if (obj.deleted_at) parts.push("[DIHAPUS]");
    return parts.join(" • ") || json.slice(0, 80);
  } catch {
    return json.slice(0, 80);
  }
}

interface FamilyScreenProps {
  refreshTrigger: number;
  syncing: boolean;
  onTriggerSync: () => void;
  onOpenSettings: () => void;
  onDataChanged: () => void;
}

export function FamilyScreen({
  refreshTrigger,
  syncing,
  onTriggerSync,
  onOpenSettings,
  onDataChanged,
}: FamilyScreenProps) {
  const [config, setConfig] = useState<IntegrationConfig | null>(null);
  const [syncStats, setSyncStats] = useState<ExtendedSyncStats | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflictWithWorkspace[]>([]);
  const [resolvingAll, setResolvingAll] = useState(false);

  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<WorkspaceRole>("member");

  const loadFamilyData = useCallback(async () => {
    const [cfg, stats, mbrs, cfls] = await Promise.all([
      getIntegrationConfig(),
      getSyncStats(FAMILY_WORKSPACE_ID),
      listWorkspaceMembers(FAMILY_WORKSPACE_ID),
      listAllUnresolvedConflictsWithWorkspace(),
    ]);
    setConfig(cfg);
    setSyncStats(stats);
    setMembers(mbrs);
    setConflicts(cfls);
  }, []);

  useEffect(() => {
    loadFamilyData();
  }, [loadFamilyData, refreshTrigger]);

  const handleAddMember = async () => {
    if (!newName.trim()) {
      Alert.alert("Nama Wajib Diisi", "Masukkan nama anggota keluarga.");
      return;
    }
    try {
      await addOrUpdateFamilyMember({
        workspaceId: FAMILY_WORKSPACE_ID,
        displayName: newName,
        email: newEmail,
        role: newRole,
      });
      setNewName("");
      setNewEmail("");
      await loadFamilyData();
      onDataChanged();
    } catch (err) {
      Alert.alert("Gagal", err instanceof Error ? err.message : "Error");
    }
  };

  const handleToggleMemberRole = async (m: WorkspaceMember) => {
    if (m.role === "owner") return;
    const nextRole = m.role === "admin" ? "member" : "admin";
    try {
      await updateWorkspaceMemberRole(m.id, nextRole);
      await loadFamilyData();
      onDataChanged();
    } catch (err) {
      Alert.alert("Gagal", err instanceof Error ? err.message : "Error");
    }
  };

  const handleResolveConflict = async (
    conflictId: string,
    choice: "keep_local" | "accept_remote"
  ) => {
    await resolveSyncConflict({ conflictId, resolution: choice });
    await loadFamilyData();
    onDataChanged();
  };

  const handleResolveAllConflicts = (choice: "keep_local" | "accept_remote") => {
    const label =
      choice === "accept_remote" ? "Terima Semua Versi Cloud" : "Gunakan Semua Versi HP Ini";
    Alert.alert(
      label,
      `Terapkan pilihan ini untuk seluruh ${conflicts.length} konflik yang tercatat?`,
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Terapkan",
          onPress: async () => {
            setResolvingAll(true);
            try {
              for (const c of conflicts) {
                await resolveSyncConflict({ conflictId: c.id, resolution: choice });
              }
              await loadFamilyData();
              onDataChanged();
            } finally {
              setResolvingAll(false);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={styles.container}>
      {/* Trust Model Explanation */}
      <View style={styles.noticeCard}>
        <Text style={styles.noticeTitle}>Kolaborasi Keluarga via Google Sheets</Text>
        <Text style={styles.noticeText}>
          Workspace Keluarga bertukar data melalui 1 Google Spreadsheet bersama. Bagikan akses Editor Spreadsheet & folder Google Drive hanya kepada anggota keluarga terpercaya (editor langsung di Google Sheets dapat mengubah sel di luar aplikasi).
        </Text>
      </View>

      {/* Connection & Sync Status */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Status Koneksi & Sinkronisasi</Text>
          <TouchableOpacity onPress={onOpenSettings}>
            <Text style={styles.linkText}>Pengaturan →</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.statusGrid}>
          <View style={styles.statusItem}>
            <Text style={styles.statusLabel}>Akun Google</Text>
            <Text style={styles.statusVal}>
              {config?.googleUserEmail || "Belum terhubung"}
            </Text>
          </View>
          <View style={styles.statusItem}>
            <Text style={styles.statusLabel}>Spreadsheet ID</Text>
            <Text style={styles.statusVal} numberOfLines={1}>
              {config?.googleSheetId ? `${config.googleSheetId.slice(0, 14)}...` : "Belum diatur"}
            </Text>
          </View>
          <View style={styles.statusItem}>
            <Text style={styles.statusLabel}>Folder Drive</Text>
            <Text style={styles.statusVal} numberOfLines={1}>
              {config?.googleDriveFolderId
                ? `${config.googleDriveFolderId.slice(0, 14)}...`
                : "Belum diatur"}
            </Text>
          </View>
          <View style={styles.statusItem}>
            <Text style={styles.statusLabel}>Antrean & Konflik</Text>
            <Text style={styles.statusVal}>
              {syncStats?.pending_count ?? 0} antre • {conflicts.length} konflik
            </Text>
          </View>
        </View>

        {syncStats?.last_synced_at && (
          <Text style={styles.metaText}>
            Sinkron terakhir: {new Date(syncStats.last_synced_at).toLocaleString("id-ID")}
          </Text>
        )}
        {syncStats?.last_error_message && (
          <Text style={styles.errorText}>Error terakhir: {syncStats.last_error_message}</Text>
        )}

        <View style={styles.autoSyncRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.statusVal}>
              Auto-Sync Periodik ({config?.enableAutoSync ? `Aktif • ${config.autoSyncIntervalMinutes} mnt` : "Nonaktif / Manual"})
            </Text>
            <Text style={styles.metaText}>
              Atur interval di Pengaturan atau nonaktifkan langsung dari sini.
            </Text>
          </View>
          <Switch
            value={Boolean(config?.enableAutoSync)}
            onValueChange={async (val) => {
              await saveIntegrationConfig({ enableAutoSync: val });
              await loadFamilyData();
              onDataChanged();
            }}
          />
        </View>

        <TouchableOpacity
          style={[styles.syncBtn, syncing && { opacity: 0.6 }]}
          onPress={onTriggerSync}
          disabled={syncing}
        >
          {syncing ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.syncBtnText}>Sinkronkan Workspace Keluarga Sekarang</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Conflict Review Section */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>
          Peninjauan Konflik Sinkronisasi ({conflicts.length})
        </Text>
        {conflicts.length === 0 ? (
          <Text style={styles.metaText}>
            Tidak ada konflik perubahan antar perangkat saat ini.
          </Text>
        ) : (
          <>
            {conflicts.length > 1 && (
              <View style={styles.row}>
                <TouchableOpacity
                  style={[styles.keepLocalBtn, resolvingAll && { opacity: 0.6 }]}
                  disabled={resolvingAll}
                  onPress={() => handleResolveAllConflicts("keep_local")}
                >
                  <Text style={styles.btnSmallWhite}>Gunakan Semua HP Ini</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.acceptRemoteBtn, resolvingAll && { opacity: 0.6 }]}
                  disabled={resolvingAll}
                  onPress={() => handleResolveAllConflicts("accept_remote")}
                >
                  <Text style={styles.btnSmallPrimary}>Terima Semua Cloud</Text>
                </TouchableOpacity>
              </View>
            )}
            {conflicts.map((c) => (
              <View key={c.id} style={styles.conflictBox}>
                <Text style={styles.conflictWorkspaceBadge}>
                  Ruang: {c.workspace_name}
                </Text>
                <Text style={styles.conflictHeader}>
                  Entitas: {c.entity_type.toUpperCase()} • Lokal v{c.local_revision} vs Remote v
                  {c.remote_revision}
                </Text>
                <Text style={styles.conflictDetail}>
                  Versi HP Ini: {summarizePayload(c.local_payload_json)}
                </Text>
                <Text style={styles.conflictDetail}>
                  Versi Cloud: {summarizePayload(c.remote_payload_json)}
                </Text>
                <View style={styles.row}>
                  <TouchableOpacity
                    style={styles.keepLocalBtn}
                    disabled={resolvingAll}
                    onPress={() => handleResolveConflict(c.id, "keep_local")}
                  >
                    <Text style={styles.btnSmallWhite}>Gunakan Versi HP Ini</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.acceptRemoteBtn}
                    disabled={resolvingAll}
                    onPress={() => handleResolveConflict(c.id, "accept_remote")}
                  >
                    <Text style={styles.btnSmallPrimary}>Terima Versi Cloud</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </>
        )}
      </View>

      {/* Family Members */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Anggota Workspace Keluarga ({members.length})</Text>
        {members.map((m) => (
          <View key={m.id} style={styles.memberRow}>
            <View>
              <Text style={styles.memberName}>{m.display_name || "Anggota"}</Text>
              {m.email ? <Text style={styles.metaText}>{m.email}</Text> : null}
            </View>
            <View style={styles.memberActions}>
              <View style={styles.roleBadge}>
                <Text style={styles.roleText}>{m.role.toUpperCase()}</Text>
              </View>
              {m.role !== "owner" && (
                <TouchableOpacity
                  style={styles.roleToggleBtn}
                  onPress={() => handleToggleMemberRole(m)}
                >
                  <Text style={styles.roleToggleText}>
                    {m.role === "admin" ? "Jadikan Anggota" : "Jadikan Admin"}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        ))}

        <View style={styles.addMemberForm}>
          <Text style={styles.statusLabel}>Tambah / Catat Anggota Keluarga</Text>
          <TextInput
            style={styles.input}
            value={newName}
            onChangeText={setNewName}
            placeholder="Nama (mis. Ibu / Ayah)"
            placeholderTextColor="#94A3B8"
          />
          <TextInput
            style={styles.input}
            value={newEmail}
            onChangeText={setNewEmail}
            placeholder="Email Google (opsional, ingat bagikan akses Sheet)"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
          <View style={styles.row}>
            {ROLES.map((r) => (
              <TouchableOpacity
                key={r.key}
                style={[styles.roleChip, newRole === r.key && styles.roleChipActive]}
                onPress={() => setNewRole(r.key)}
              >
                <Text
                  style={[
                    styles.roleChipText,
                    newRole === r.key && styles.roleChipTextActive,
                  ]}
                >
                  {r.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <TouchableOpacity style={styles.addMemberBtn} onPress={handleAddMember}>
            <Text style={styles.syncBtnText}>Simpan Anggota</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  noticeCard: {
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    borderRadius: 14,
    padding: 13,
    gap: 4,
  },
  noticeTitle: { fontSize: 13, fontWeight: "700", color: "#1E40AF" },
  noticeText: { fontSize: 11, color: "#1E3A8A", lineHeight: 16 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 15,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  row: { flexDirection: "row", gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  linkText: { fontSize: 12, fontWeight: "700", color: colors.primary },
  statusGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  statusItem: {
    flexBasis: "47%",
    flexGrow: 1,
    backgroundColor: colors.background,
    padding: 10,
    borderRadius: 10,
    gap: 2,
  },
  statusLabel: { fontSize: 11, color: colors.muted, fontWeight: "600" },
  statusVal: { fontSize: 12, fontWeight: "700", color: colors.text },
  metaText: { fontSize: 11, color: colors.muted },
  autoSyncRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  errorText: { fontSize: 11, color: colors.danger },
  syncBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  syncBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  conflictBox: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  conflictWorkspaceBadge: {
    fontSize: 10,
    fontWeight: "700",
    color: "#9A3412",
    backgroundColor: "#FFEDD5",
    alignSelf: "flex-start",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  conflictHeader: { fontSize: 12, fontWeight: "700", color: "#991B1B" },
  conflictDetail: { fontSize: 11, color: "#7F1D1D" },
  keepLocalBtn: {
    flex: 1,
    backgroundColor: colors.primary,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
  },
  acceptRemoteBtn: {
    flex: 1,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
  },
  btnSmallWhite: { color: colors.white, fontSize: 11, fontWeight: "700" },
  btnSmallPrimary: { color: colors.primary, fontSize: 11, fontWeight: "700" },
  memberRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  memberName: { fontSize: 13, fontWeight: "600", color: colors.text },
  memberActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  roleToggleBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.white,
  },
  roleToggleText: { fontSize: 10, fontWeight: "700", color: colors.primary },
  roleBadge: {
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  roleText: { fontSize: 10, fontWeight: "700", color: colors.primary },
  addMemberForm: {
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.background,
  },
  roleChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
  },
  roleChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  roleChipText: { fontSize: 11, fontWeight: "600", color: colors.muted },
  roleChipTextActive: { color: colors.white },
  addMemberBtn: {
    backgroundColor: "#0F766E",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
});
