import type { V2Category, V2CategoryType } from "@budget-hub/shared";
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
  deleteOrArchiveV2Category,
  getActiveWorkspace,
  listV2Categories,
  saveV2Category,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

const PRESET_GROUPS = [
  "Kebutuhan Pokok",
  "Transportasi",
  "Pendidikan",
  "Kesehatan",
  "Cicilan & Kewajiban",
  "Lifestyle & Keluarga",
  "Sosial & Ibadah",
  "Tabungan & Investasi",
  "Pemasukan",
];

const CATEGORY_TYPES: { key: V2CategoryType; label: string }[] = [
  { key: "expense", label: "Pengeluaran" },
  { key: "income", label: "Pemasukan" },
];

interface CategoryManagerModalProps {
  visible: boolean;
  workspaceId?: string;
  onClose: () => void;
  onChanged: () => void;
}

export function CategoryManagerModal({
  visible,
  workspaceId,
  onClose,
  onChanged,
}: CategoryManagerModalProps) {
  const [resolvedWsId, setResolvedWsId] = useState<string>(workspaceId ?? "");
  const [items, setItems] = useState<V2Category[]>([]);
  const [loading, setLoading] = useState(false);

  const [editing, setEditing] = useState<V2Category | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [name, setName] = useState("");
  const [group, setGroup] = useState<string>(PRESET_GROUPS[0]!);
  const [type, setType] = useState<V2CategoryType>("expense");
  const [saving, setSaving] = useState(false);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    try {
      const wsId = workspaceId || (await getActiveWorkspace()).id;
      setResolvedWsId(wsId);
      const list = await listV2Categories(wsId, true);
      setItems(list);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (visible) {
      loadCategories();
    }
  }, [visible, loadCategories]);

  const openAdd = () => {
    setEditing(null);
    setName("");
    setGroup(PRESET_GROUPS[0]!);
    setType("expense");
    setShowEditor(true);
  };

  const openEdit = (cat: V2Category) => {
    setEditing(cat);
    setName(cat.name);
    setGroup(cat.group_name);
    setType(cat.type);
    setShowEditor(true);
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    const cleanGroup = group.trim();
    if (!cleanName || !cleanGroup) {
      Alert.alert("Data Belum Lengkap", "Nama kategori dan grup wajib diisi.");
      return;
    }

    setSaving(true);
    try {
      await saveV2Category({
        id: editing?.id,
        workspaceId: resolvedWsId,
        groupName: cleanGroup,
        name: cleanName,
        type,
        icon: editing?.icon ?? "tag",
        isArchived: editing?.is_archived ?? false,
      });

      setShowEditor(false);
      await loadCategories();
      onChanged();
    } catch (err) {
      Alert.alert("Gagal Menyimpan", err instanceof Error ? err.message : "Error");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (cat: V2Category) => {
    if (!cat.is_archived) {
      const res = await deleteOrArchiveV2Category(resolvedWsId, cat.id);
      if (res.action === "archived") {
        Alert.alert(
          "Kategori Diarsipkan",
          "Kategori yang sudah memiliki referensi transaksi atau bawaan sistem diarsipkan agar histori tetap aman."
        );
      }
    } else {
      await saveV2Category({
        id: cat.id,
        workspaceId: resolvedWsId,
        groupName: cat.group_name,
        name: cat.name,
        type: cat.type,
        icon: cat.icon,
        isArchived: false,
      });
    }
    await loadCategories();
    onChanged();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={{ backgroundColor: colors.background }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Manajemen Kategori</Text>
            <Text style={styles.sub}>
              Kategori yang sudah dipakai transaksi akan diarsipkan (tidak dihapus paksa)
            </Text>
          </View>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>Tutup</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.addBtn} onPress={openAdd}>
          <Text style={styles.addBtnText}>+ Tambah Kategori Baru</Text>
        </TouchableOpacity>

        {showEditor && (
          <View style={styles.editorCard}>
            <Text style={styles.editorTitle}>
              {editing ? `Edit: ${editing.name}` : "Kategori Baru"}
            </Text>

            <Text style={styles.label}>Nama Kategori</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Contoh: Belanja Sayur & Lauk"
              placeholderTextColor={colors.muted}
            />

            <Text style={styles.label}>Grup Anggaran</Text>
            <TextInput
              style={styles.input}
              value={group}
              onChangeText={setGroup}
              placeholder="Kebutuhan Pokok"
              placeholderTextColor={colors.muted}
            />
            <View style={styles.chipWrap}>
              {PRESET_GROUPS.map((g) => (
                <TouchableOpacity
                  key={g}
                  style={[styles.chip, group === g && styles.chipActive]}
                  onPress={() => setGroup(g)}
                >
                  <Text style={[styles.chipText, group === g && styles.chipTextActive]}>
                    {g}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.label}>Jenis Kategori</Text>
            <View style={styles.typeRow}>
              {CATEGORY_TYPES.map((t) => (
                <TouchableOpacity
                  key={t.key}
                  style={[styles.typeChip, type === t.key && styles.chipActive]}
                  onPress={() => setType(t.key)}
                >
                  <Text style={[styles.chipText, type === t.key && styles.chipTextActive]}>
                    {t.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.editorActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowEditor(false)}
                disabled={saving}
              >
                <Text style={styles.cancelText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSave}
                disabled={saving}
              >
                <Text style={styles.saveText}>
                  {saving ? "Menyimpan..." : "Simpan Kategori"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {loading ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <View style={styles.list}>
            {items.map((cat) => (
              <View
                key={cat.id}
                style={[styles.itemCard, cat.is_archived && styles.itemInactive]}
              >
                <View style={styles.itemMain}>
                  <Text style={styles.itemName}>{cat.name}</Text>
                  <Text style={styles.itemMeta}>
                    {cat.group_name} • {cat.type === "income" ? "Pemasukan" : "Pengeluaran"} • v
                    {cat.revision}
                    {cat.is_archived ? " • Diarsipkan" : ""}
                  </Text>
                </View>
                <View style={styles.itemActions}>
                  <TouchableOpacity style={styles.editBtn} onPress={() => openEdit(cat)}>
                    <Text style={styles.editBtnText}>Edit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.toggleBtn,
                      cat.is_archived ? styles.activateBtn : styles.archiveBtn,
                    ]}
                    onPress={() => handleToggleArchive(cat)}
                  >
                    <Text style={styles.toggleBtnText}>
                      {cat.is_archived ? "Aktifkan" : "Arsipkan"}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
      </KeyboardAwareModalView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { padding: 18, gap: 12, backgroundColor: colors.background, flexGrow: 1 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  title: { fontSize: 18, fontWeight: "700", color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  closeBtn: {
    backgroundColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  closeBtnText: { fontSize: 12, fontWeight: "700", color: colors.text },
  addBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  addBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  editorCard: {
    backgroundColor: colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  editorTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  label: { fontSize: 12, fontWeight: "600", color: colors.text, marginTop: 4 },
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
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  typeRow: { flexDirection: "row", gap: 6 },
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  typeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.surface },
  chipText: { fontSize: 11, fontWeight: "600", color: colors.muted },
  chipTextActive: { color: colors.primary },
  editorActions: { flexDirection: "row", gap: 8, marginTop: 6 },
  cancelBtn: {
    flex: 1,
    backgroundColor: colors.border,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  cancelText: { fontSize: 12, fontWeight: "700", color: colors.text },
  saveBtn: {
    flex: 2,
    backgroundColor: colors.primary,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  saveText: { fontSize: 12, fontWeight: "700", color: colors.white },
  list: { gap: 8 },
  itemCard: {
    backgroundColor: colors.white,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  itemInactive: { opacity: 0.55 },
  itemMain: { flex: 1 },
  itemName: { fontSize: 13, fontWeight: "700", color: colors.text },
  itemMeta: { fontSize: 11, color: colors.muted, marginTop: 2 },
  itemActions: { flexDirection: "row", gap: 6 },
  editBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  editBtnText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  toggleBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  archiveBtn: { backgroundColor: "#FEE2E2" },
  activateBtn: { backgroundColor: "#DCFCE7" },
  toggleBtnText: { fontSize: 11, fontWeight: "700", color: colors.text },
});
