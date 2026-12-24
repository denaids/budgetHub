import type { BusinessCatalogItem, BusinessItemKind, Workspace } from "@budget-hub/shared";
import React, { useCallback, useEffect, useState } from "react";
import {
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
  deleteOrArchiveBusinessCatalogItem,
  listBusinessCatalogItems,
  saveBusinessCatalogItem,
} from "../db/repositories";
import { colors } from "../theme/colors";
import { KeyboardAwareModalView } from "./KeyboardAwareModalView";

const UNIT_PRESETS_GOODS = ["pcs", "box", "pack", "kg", "liter", "porsi"];
const UNIT_PRESETS_SERVICE = ["jasa", "sesi", "jam", "paket", "unit", "proyek"];

function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export interface BusinessCatalogModalProps {
  visible: boolean;
  businessWorkspace: Workspace;
  onClose: () => void;
  onChanged?: () => void;
}

export function BusinessCatalogModal({
  visible,
  businessWorkspace,
  onClose,
  onChanged,
}: BusinessCatalogModalProps) {
  const [items, setItems] = useState<BusinessCatalogItem[]>([]);
  const [filterKind, setFilterKind] = useState<"all" | BusinessItemKind>("all");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);

  // Form state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [kind, setKind] = useState<BusinessItemKind>("goods");
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [unitLabel, setUnitLabel] = useState("pcs");
  const [priceInput, setPriceInput] = useState("");
  const [saving, setSaving] = useState(false);

  const loadCatalog = useCallback(async () => {
    const rows = await listBusinessCatalogItems(businessWorkspace.id, true);
    setItems(rows);
  }, [businessWorkspace.id]);

  useEffect(() => {
    if (visible) {
      loadCatalog();
    }
  }, [visible, loadCatalog]);

  const resetForm = (targetKind: BusinessItemKind = "goods") => {
    setEditingId(undefined);
    setKind(targetKind);
    setName("");
    setSku("");
    setUnitLabel(targetKind === "service" ? "jasa" : "pcs");
    setPriceInput("");
  };

  const openEdit = (item: BusinessCatalogItem) => {
    setEditingId(item.id);
    setKind(item.kind);
    setName(item.name);
    setSku(item.sku);
    setUnitLabel(item.unit_label);
    setPriceInput(item.default_price > 0 ? String(item.default_price) : "");
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert("Nama Wajib Diisi", "Masukkan nama barang atau jasa.");
      return;
    }
    const parsedPrice = priceInput.trim() ? Number(priceInput.replace(/[^\d]/g, "")) : 0;
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      Alert.alert("Harga Tidak Valid", "Masukkan harga default Rupiah bulat >= 0.");
      return;
    }

    setSaving(true);
    try {
      await saveBusinessCatalogItem({
        id: editingId,
        workspaceId: businessWorkspace.id,
        kind,
        sku,
        name,
        unitLabel: unitLabel.trim() || (kind === "service" ? "jasa" : "pcs"),
        defaultPrice: parsedPrice,
      });
      resetForm();
      setShowForm(false);
      await loadCatalog();
      onChanged?.();
    } catch (err) {
      Alert.alert("Gagal Menyimpan", err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: BusinessCatalogItem) => {
    try {
      await saveBusinessCatalogItem({
        id: item.id,
        workspaceId: businessWorkspace.id,
        kind: item.kind,
        sku: item.sku,
        name: item.name,
        unitLabel: item.unit_label,
        defaultPrice: item.default_price,
        defaultCategoryId: item.default_category_id,
        isActive: !item.is_active,
      });
      await loadCatalog();
      onChanged?.();
    } catch (err) {
      Alert.alert("Gagal Memperbarui", err instanceof Error ? err.message : "Error");
    }
  };

  const handleDelete = (item: BusinessCatalogItem) => {
    Alert.alert(
      "Hapus / Arsipkan Item",
      `Hapus "${item.name}" dari katalog? Jika sudah pernah dipakai pada struk penjualan, item akan diarsipkan agar histori tetap utuh.`,
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Lanjutkan",
          style: "destructive",
          onPress: async () => {
            const res = await deleteOrArchiveBusinessCatalogItem(businessWorkspace.id, item.id);
            await loadCatalog();
            onChanged?.();
            if (res.action === "archived") {
              Alert.alert("Diarsipkan", `"${item.name}" dinonaktifkan karena sudah ada di histori transaksi.`);
            }
          },
        },
      ]
    );
  };

  const q = search.trim().toLowerCase();
  const filteredItems = items.filter((it) => {
    if (filterKind !== "all" && it.kind !== filterKind) return false;
    if (q && !it.name.toLowerCase().includes(q) && !it.sku.toLowerCase().includes(q)) return false;
    return true;
  });

  const unitPresets = kind === "service" ? UNIT_PRESETS_SERVICE : UNIT_PRESETS_GOODS;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAwareModalView style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Katalog Barang & Jasa</Text>
              <Text style={styles.sub}>{businessWorkspace.name} • Master Item Penjualan</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>Tutup</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.filterRow}>
            {(["all", "goods", "service"] as const).map((k) => (
              <TouchableOpacity
                key={k}
                style={[styles.filterChip, filterKind === k && styles.filterChipActive]}
                onPress={() => setFilterKind(k)}
              >
                <Text style={[styles.filterText, filterKind === k && styles.filterTextActive]}>
                  {k === "all" ? "Semua" : k === "goods" ? "Barang" : "Jasa"}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={styles.addBtn}
              onPress={() => {
                if (showForm && !editingId) {
                  setShowForm(false);
                } else {
                  resetForm(filterKind === "service" ? "service" : "goods");
                  setShowForm(true);
                }
              }}
            >
              <Text style={styles.addBtnText}>
                {showForm && !editingId ? "Tutup Form" : "+ Item Baru"}
              </Text>
            </TouchableOpacity>
          </View>

          <TextInput
            style={[styles.input, { marginTop: 8 }]}
            value={search}
            onChangeText={setSearch}
            placeholder="Cari nama barang/jasa atau SKU..."
            placeholderTextColor="#94A3B8"
          />

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ marginTop: 8 }}
          >
            {showForm && (
              <View style={styles.formBox}>
                <Text style={styles.formTitle}>
                  {editingId ? "Edit Item Katalog" : "Tambah Item Katalog"}
                </Text>
                <View style={styles.filterRow}>
                  <TouchableOpacity
                    style={[styles.filterChip, kind === "goods" && styles.filterChipActive]}
                    onPress={() => {
                      setKind("goods");
                      if (UNIT_PRESETS_SERVICE.includes(unitLabel)) setUnitLabel("pcs");
                    }}
                  >
                    <Text style={[styles.filterText, kind === "goods" && styles.filterTextActive]}>
                      Barang
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.filterChip, kind === "service" && styles.filterChipActive]}
                    onPress={() => {
                      setKind("service");
                      if (UNIT_PRESETS_GOODS.includes(unitLabel)) setUnitLabel("jasa");
                    }}
                  >
                    <Text
                      style={[styles.filterText, kind === "service" && styles.filterTextActive]}
                    >
                      Jasa
                    </Text>
                  </TouchableOpacity>
                </View>

                <TextInput
                  style={styles.input}
                  value={name}
                  onChangeText={setName}
                  placeholder={kind === "service" ? "Nama Jasa (cth: Servis AC)" : "Nama Barang (cth: Kopi Susu)"}
                  placeholderTextColor="#94A3B8"
                />

                <View style={styles.twoCol}>
                  <TextInput
                    style={[styles.input, { flex: 1.3 }]}
                    keyboardType="numeric"
                    value={priceInput}
                    onChangeText={(t) => setPriceInput(t.replace(/[^\d]/g, ""))}
                    placeholder="Harga Default Rp (0 = fleksibel)"
                    placeholderTextColor="#94A3B8"
                  />
                  <TextInput
                    style={[styles.input, { flex: 0.7 }]}
                    value={unitLabel}
                    onChangeText={setUnitLabel}
                    placeholder="Satuan"
                    placeholderTextColor="#94A3B8"
                  />
                </View>

                <View style={styles.presetRow}>
                  {unitPresets.map((u) => (
                    <TouchableOpacity
                      key={u}
                      style={[styles.presetChip, unitLabel === u && styles.presetChipActive]}
                      onPress={() => setUnitLabel(u)}
                    >
                      <Text
                        style={[styles.presetText, unitLabel === u && styles.presetTextActive]}
                      >
                        {u}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TextInput
                  style={styles.input}
                  value={sku}
                  onChangeText={setSku}
                  placeholder="Kode / SKU (opsional)"
                  placeholderTextColor="#94A3B8"
                />

                <View style={styles.twoCol}>
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { flex: 1 }]}
                    onPress={() => {
                      resetForm();
                      setShowForm(false);
                    }}
                  >
                    <Text style={styles.secondaryBtnText}>Batal</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryBtn, { flex: 1.5 }, saving && { opacity: 0.6 }]}
                    onPress={handleSave}
                    disabled={saving}
                  >
                    <Text style={styles.primaryBtnText}>
                      {saving ? "Menyimpan..." : editingId ? "Simpan Perubahan" : "Simpan ke Katalog"}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {filteredItems.length === 0 ? (
              <Text style={styles.emptyText}>
                Belum ada item di katalog. Ketuk "+ Item Baru" untuk menambahkan barang atau jasa.
              </Text>
            ) : (
              filteredItems.map((it) => (
                <View
                  key={it.id}
                  style={[styles.itemCard, !it.is_active && styles.itemCardInactive]}
                >
                  <View style={styles.headerRow}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.titleRow}>
                        <Text style={styles.itemTitle}>{it.name}</Text>
                        <View
                          style={[
                            styles.kindBadge,
                            it.kind === "service"
                              ? { backgroundColor: "#E0E7FF" }
                              : { backgroundColor: "#CCFBF1" },
                          ]}
                        >
                          <Text
                            style={[
                              styles.kindBadgeText,
                              it.kind === "service"
                                ? { color: "#3730A3" }
                                : { color: "#0F766E" },
                            ]}
                          >
                            {it.kind === "service" ? "Jasa" : "Barang"}
                          </Text>
                        </View>
                        {!it.is_active && (
                          <View style={styles.inactiveBadge}>
                            <Text style={styles.inactiveBadgeText}>ARSIP</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.itemSub}>
                        {it.default_price > 0
                          ? `${formatRp(it.default_price)} / ${it.unit_label}`
                          : `Harga fleksibel / ${it.unit_label}`}
                        {it.sku ? ` • SKU: ${it.sku}` : ""}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.actionsRow}>
                    <TouchableOpacity style={styles.editBtn} onPress={() => openEdit(it)}>
                      <Text style={styles.editBtnText}>Edit</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.archiveBtn}
                      onPress={() => handleToggleActive(it)}
                    >
                      <Text style={styles.archiveBtnText}>
                        {it.is_active ? "Nonaktifkan" : "Aktifkan"}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.delBtn} onPress={() => handleDelete(it)}>
                      <Text style={styles.delBtnText}>Hapus</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </KeyboardAwareModalView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "flex-end",
  },
  card: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: "90%",
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  sub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  closeBtn: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: "#F1F5F9", borderRadius: 8 },
  closeText: { fontSize: 12, fontWeight: "600", color: colors.text },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10, flexWrap: "wrap" },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { fontSize: 12, fontWeight: "600", color: colors.text },
  filterTextActive: { color: colors.white },
  addBtn: {
    marginLeft: "auto",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#0F766E",
  },
  addBtnText: { fontSize: 12, fontWeight: "700", color: colors.white },
  formBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#F8FAFC",
    marginBottom: 10,
    gap: 8,
  },
  formTitle: { fontSize: 13, fontWeight: "700", color: colors.text },
  twoCol: { flexDirection: "row", gap: 8 },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  presetChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  presetChipActive: { borderColor: colors.primary, backgroundColor: "#EFF6FF" },
  presetText: { fontSize: 11, color: colors.muted, fontWeight: "600" },
  presetTextActive: { color: colors.primary },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.white,
  },
  primaryBtn: {
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: "center",
  },
  primaryBtnText: { fontSize: 12, fontWeight: "700", color: colors.white },
  secondaryBtn: {
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#E2E8F0",
    alignItems: "center",
  },
  secondaryBtnText: { fontSize: 12, fontWeight: "700", color: colors.text },
  emptyText: { textAlign: "center", color: colors.muted, fontSize: 12, paddingVertical: 24 },
  itemCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
    backgroundColor: colors.white,
    gap: 6,
  },
  itemCardInactive: { opacity: 0.65, backgroundColor: "#F8FAFC" },
  itemTitle: { fontSize: 13, fontWeight: "700", color: colors.text },
  itemSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  kindBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  kindBadgeText: { fontSize: 10, fontWeight: "700" },
  inactiveBadge: {
    backgroundColor: "#E2E8F0",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  inactiveBadgeText: { fontSize: 10, fontWeight: "700", color: "#475569" },
  actionsRow: { flexDirection: "row", gap: 6, justifyContent: "flex-end" },
  editBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: "#EFF6FF",
  },
  editBtnText: { fontSize: 11, fontWeight: "700", color: colors.primary },
  archiveBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: "#F1F5F9",
  },
  archiveBtnText: { fontSize: 11, fontWeight: "600", color: "#334155" },
  delBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    backgroundColor: "#FEE2E2",
  },
  delBtnText: { fontSize: 11, fontWeight: "600", color: "#B91C1C" },
});
