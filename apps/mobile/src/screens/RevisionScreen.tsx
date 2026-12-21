import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  listArchivedSemesterRevisions,
  type ArchivedRevisionItem,
} from "../db/repositories";

/**
 * @deprecated Revisi S2 telah didepresiasi dan digantikan oleh manajemen anggaran bulanan di `BudgetScreen`.
 * Komponen ini dipertahankan sebagai tampilan arsip baca-saja (read-only) untuk histori lama.
 */
export function RevisionScreen() {
  const [items, setItems] = useState<ArchivedRevisionItem[]>([]);

  useEffect(() => {
    listArchivedSemesterRevisions().then(setItems);
  }, []);

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Arsip Revisi Semester (Deprecated • Baca-Saja)</Text>
      <Text style={styles.sub}>
        Fitur Revisi Semester telah digantikan oleh pengaturan Anggaran Bulanan di tab Budget.
      </Text>
      {items.map((rev) => (
        <View key={rev.revision_id} style={styles.row}>
          <Text style={styles.itemTitle}>
            [{rev.fiscal_year} {rev.semester}] {rev.category_id} • Rp{" "}
            {rev.new_amount.toLocaleString("id-ID")}
          </Text>
          <Text style={styles.sub}>{rev.reason}</Text>
        </View>
      ))}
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
    gap: 8,
  },
  title: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
  sub: { fontSize: 12, color: "#64748B" },
  row: { paddingTop: 8, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  itemTitle: { fontSize: 13, fontWeight: "600", color: "#0F172A" },
});
