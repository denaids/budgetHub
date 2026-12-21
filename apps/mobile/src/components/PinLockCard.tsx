import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  clearAppPin,
  hasAppPinConfigured,
  saveAppPin,
} from "../services/integrationConfig";

export function PinLockCard() {
  const [hasPin, setHasPin] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadPinStatus = useCallback(async () => {
    const active = await hasAppPinConfigured();
    setHasPin(active);
  }, []);

  useEffect(() => {
    loadPinStatus();
  }, [loadPinStatus]);

  const handleSavePin = async () => {
    try {
      await saveAppPin(pinInput);
      setPinInput("");
      setHasPin(true);
      setFeedback("PIN keamanan berhasil disimpan terenkripsi (salted hash di SecureStore).");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal menyimpan PIN.");
    }
  };

  const handleDisablePin = async () => {
    await clearAppPin();
    setPinInput("");
    setHasPin(false);
    setFeedback("Kunci PIN aplikasi dinonaktifkan.");
  };

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <Text style={styles.cardTitle}>Keamanan Kunci PIN Aplikasi</Text>
        <View style={[styles.badge, { backgroundColor: hasPin ? "#DCFCE7" : "#F1F5F9" }]}>
          <Text style={[styles.badgeText, { color: hasPin ? "#166534" : "#475569" }]}>
            {hasPin ? "Aktif" : "Nonaktif"}
          </Text>
        </View>
      </View>
      <Text style={styles.cardHint}>
        PIN disimpan sebagai hash bergaram di SecureStore (tidak pernah disimpan plaintext di SQLite).
      </Text>

      <TextInput
        style={styles.input}
        keyboardType="numeric"
        secureTextEntry
        maxLength={6}
        value={pinInput}
        onChangeText={setPinInput}
        placeholder="Masukkan PIN baru (4-6 digit)"
        placeholderTextColor="#94A3B8"
      />

      <View style={styles.row}>
        <TouchableOpacity style={styles.primaryBtn} onPress={handleSavePin}>
          <Text style={styles.primaryText}>{hasPin ? "Ubah PIN" : "Aktifkan PIN"}</Text>
        </TouchableOpacity>
        {hasPin && (
          <TouchableOpacity style={styles.dangerBtn} onPress={handleDisablePin}>
            <Text style={styles.primaryText}>Nonaktifkan</Text>
          </TouchableOpacity>
        )}
      </View>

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
    gap: 8,
  },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 11, fontWeight: "700" },
  cardHint: { fontSize: 12, color: "#475569", lineHeight: 18 },
  input: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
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
  dangerBtn: {
    flex: 1,
    backgroundColor: "#DC2626",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  primaryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  feedback: { fontSize: 12, color: "#0B4F9C", marginTop: 4 },
});
