import * as AuthSession from "expo-auth-session";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  GOOGLE_DISCOVERY,
  GOOGLE_OAUTH_SCOPES,
  exchangeGoogleCodeForTokens,
  getGoogleRedirectUri,
  signOutGoogle,
} from "../services/googleAuthMobile";
import { createRootBudgetFolderMobile } from "../services/googleDriveClient";
import {
  createBudgetSpreadsheetMobile,
  ensureSpreadsheetSchemaMobile,
} from "../services/googleSheetsClient";
import {
  getIntegrationConfig,
  saveIntegrationConfig,
  type IntegrationMode,
} from "../services/integrationConfig";

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash"];

export function IntegrationSettingsCard() {
  const [mode, setMode] = useState<IntegrationMode>("standalone");
  const [googleClientId, setGoogleClientId] = useState("");
  const [googleSheetId, setGoogleSheetId] = useState("");
  const [googleDriveFolderId, setGoogleDriveFolderId] = useState("");
  const [googleUserEmail, setGoogleUserEmail] = useState("");
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState("gemini-3.5-flash-lite");
  const [backendApiUrl, setBackendApiUrl] = useState("");
  const [backendApiSecret, setBackendApiSecret] = useState("");

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const redirectUri = useMemo(() => getGoogleRedirectUri(), []);

  const [request, response, promptAsync] = AuthSession.useAuthRequest(
    {
      clientId: googleClientId.trim() || "missing-client-id",
      scopes: GOOGLE_OAUTH_SCOPES,
      redirectUri,
      usePKCE: true,
      extraParams: {
        access_type: "offline",
        prompt: "consent",
      },
    },
    GOOGLE_DISCOVERY
  );

  const loadConfig = useCallback(async () => {
    const cfg = await getIntegrationConfig();
    setMode(cfg.mode);
    setGoogleClientId(cfg.googleClientId);
    setGoogleSheetId(cfg.googleSheetId);
    setGoogleDriveFolderId(cfg.googleDriveFolderId);
    setGoogleUserEmail(cfg.googleUserEmail);
    setGeminiApiKey(cfg.geminiApiKey);
    setGeminiModel(cfg.geminiModel);
    setBackendApiUrl(cfg.backendApiUrl);
    setBackendApiSecret(cfg.backendApiSecret);
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (response?.type === "success" && response.params.code && request?.codeVerifier) {
      (async () => {
        setBusy(true);
        setFeedback(null);
        try {
          const { email } = await exchangeGoogleCodeForTokens({
            code: response.params.code,
            codeVerifier: request.codeVerifier!,
            clientId: googleClientId.trim(),
            redirectUri,
          });
          setGoogleUserEmail(email);
          setFeedback(`Berhasil login Google${email ? ` (${email})` : ""}.`);
        } catch (err) {
          setFeedback(
            `Gagal menukar token Google: ${err instanceof Error ? err.message : "Error"}`
          );
        } finally {
          setBusy(false);
        }
      })();
    } else if (response?.type === "error") {
      setFeedback(`Login Google gagal: ${response.error?.message ?? "Dibatalkan"}`);
    }
  }, [response, request, googleClientId, redirectUri]);

  const handleSave = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await saveIntegrationConfig({
        mode,
        googleClientId,
        googleSheetId,
        googleDriveFolderId,
        geminiApiKey,
        geminiModel,
        backendApiUrl,
        backendApiSecret,
      });
      setFeedback(
        `Pengaturan disimpan (Mode: ${mode === "standalone" ? "Standalone" : "Backend API"}).`
      );
    } catch (err) {
      setFeedback(`Gagal menyimpan: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (!googleClientId.trim()) {
      setFeedback("Isi Google OAuth Client ID terlebih dahulu, lalu tekan Simpan.");
      return;
    }
    await saveIntegrationConfig({ googleClientId });
    setFeedback(null);
    await promptAsync();
  };

  const handleGoogleLogout = async () => {
    setBusy(true);
    try {
      await signOutGoogle();
      setGoogleUserEmail("");
      setFeedback("Akun Google telah logout dari perangkat.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSpreadsheet = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const { spreadsheetId, createdTabs } = await createBudgetSpreadsheetMobile();
      setGoogleSheetId(spreadsheetId);
      setFeedback(
        `Spreadsheet baru dibuat (${spreadsheetId}). Tab siap: ${createdTabs.length}.`
      );
    } catch (err) {
      setFeedback(`Gagal membuat Spreadsheet: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleEnsureSchema = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await saveIntegrationConfig({ googleSheetId });
      const { createdTabs } = await ensureSpreadsheetSchemaMobile();
      setFeedback(
        createdTabs.length > 0
          ? `Schema selesai. Tab baru dibuat: ${createdTabs.join(", ")}.`
          : "Schema Spreadsheet sudah lengkap dan siap dipakai."
      );
    } catch (err) {
      setFeedback(`Gagal inisialisasi schema: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateDriveFolder = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const folderId = await createRootBudgetFolderMobile();
      setGoogleDriveFolderId(folderId);
      setFeedback(`Folder Drive "Budget-Hub-Struk" siap (${folderId}).`);
    } catch (err) {
      setFeedback(`Gagal membuat folder Drive: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Pengaturan Integrasi & Mode Standalone</Text>
      <Text style={styles.cardHint}>
        Pilih mode Standalone agar aplikasi terhubung langsung ke Google Sheets, Google Drive,
        dan Gemini AI tanpa perlu server backend.
      </Text>

      <View style={styles.modeRow}>
        {(
          [
            { key: "standalone", label: "Standalone (Langsung Google)" },
            { key: "backend", label: "Backend API" },
          ] as const
        ).map((item) => {
          const active = mode === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={[styles.modeChip, active && styles.modeChipActive]}
              onPress={() => setMode(item.key)}
            >
              <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {mode === "standalone" ? (
        <View style={styles.section}>
          <Text style={styles.label}>Google OAuth Client ID (Android / iOS / Web)</Text>
          <TextInput
            style={styles.input}
            value={googleClientId}
            onChangeText={setGoogleClientId}
            placeholder="xxxxx.apps.googleusercontent.com"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
          <Text style={styles.helperText}>Redirect URI: {redirectUri}</Text>

          <View style={styles.actionRow}>
            {googleUserEmail ? (
              <>
                <View style={styles.statusBadge}>
                  <Text style={styles.statusBadgeText}>Google: {googleUserEmail}</Text>
                </View>
                <TouchableOpacity
                  style={[styles.smallBtn, styles.dangerBtn]}
                  onPress={handleGoogleLogout}
                  disabled={busy}
                >
                  <Text style={styles.smallBtnText}>Logout</Text>
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={handleGoogleLogin}
                disabled={busy || !request}
              >
                <Text style={styles.primaryBtnText}>Login dengan Akun Google</Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={styles.label}>Google Spreadsheet ID</Text>
          <TextInput
            style={styles.input}
            value={googleSheetId}
            onChangeText={setGoogleSheetId}
            placeholder="ID dari URL Google Sheets"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handleCreateSpreadsheet}
              disabled={busy}
            >
              <Text style={styles.secondaryBtnText}>+ Buat Sheet Baru</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handleEnsureSchema}
              disabled={busy}
            >
              <Text style={styles.secondaryBtnText}>Inisialisasi Tab</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Google Drive Folder ID (Struk)</Text>
          <TextInput
            style={styles.input}
            value={googleDriveFolderId}
            onChangeText={setGoogleDriveFolderId}
            placeholder="ID Folder Google Drive"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={handleCreateDriveFolder}
            disabled={busy}
          >
            <Text style={styles.secondaryBtnText}>+ Buat Folder "Budget-Hub-Struk"</Text>
          </TouchableOpacity>

          <Text style={styles.label}>Gemini API Key (Scan Struk AI)</Text>
          <TextInput
            style={styles.input}
            value={geminiApiKey}
            onChangeText={setGeminiApiKey}
            placeholder="AIza..."
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
            secureTextEntry
          />

          <Text style={styles.label}>Model Gemini</Text>
          <View style={styles.modeRow}>
            {GEMINI_MODELS.map((m) => {
              const active = geminiModel === m;
              return (
                <TouchableOpacity
                  key={m}
                  style={[styles.modeChip, active && styles.modeChipActive]}
                  onPress={() => setGeminiModel(m)}
                >
                  <Text style={[styles.modeChipText, active && styles.modeChipTextActive]}>
                    {m}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <TextInput
            style={styles.input}
            value={geminiModel}
            onChangeText={setGeminiModel}
            placeholder="gemini-3.5-flash-lite"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={styles.label}>Backend API URL</Text>
          <TextInput
            style={styles.input}
            value={backendApiUrl}
            onChangeText={setBackendApiUrl}
            placeholder="http://192.168.1.10:4000"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
          <Text style={styles.label}>Backend API Secret (x-api-secret)</Text>
          <TextInput
            style={styles.input}
            value={backendApiSecret}
            onChangeText={setBackendApiSecret}
            placeholder="Kosongkan untuk pakai default .env"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
            secureTextEntry
          />
        </View>
      )}

      <TouchableOpacity
        style={[styles.primaryBtn, { marginTop: 12 }]}
        onPress={handleSave}
        disabled={busy}
      >
        {busy ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Text style={styles.primaryBtnText}>Simpan Pengaturan Integrasi</Text>
        )}
      </TouchableOpacity>

      {feedback && <Text style={styles.feedbackText}>{feedback}</Text>}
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
  modeRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  modeChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: "center",
    backgroundColor: "#F8FAFC",
  },
  modeChipActive: { borderColor: "#1D4ED8", backgroundColor: "#EFF6FF" },
  modeChipText: { fontSize: 12, fontWeight: "600", color: "#475569" },
  modeChipTextActive: { color: "#1D4ED8" },
  section: { gap: 6 },
  label: { fontSize: 12, fontWeight: "600", color: "#334155", marginTop: 6 },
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
  helperText: { fontSize: 11, color: "#64748B" },
  actionRow: { flexDirection: "row", gap: 8, alignItems: "center", marginTop: 4 },
  primaryBtn: {
    backgroundColor: "#1D4ED8",
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: "center",
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  secondaryBtn: {
    flex: 1,
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
    marginTop: 2,
  },
  secondaryBtnText: { color: "#1E293B", fontSize: 12, fontWeight: "600" },
  smallBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 },
  dangerBtn: { backgroundColor: "#DC2626" },
  smallBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  statusBadge: {
    flex: 1,
    backgroundColor: "#DCFCE7",
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  statusBadgeText: { color: "#15803D", fontSize: 12, fontWeight: "600" },
  feedbackText: {
    marginTop: 10,
    fontSize: 12,
    color: "#1E293B",
    backgroundColor: "#F1F5F9",
    padding: 10,
    borderRadius: 8,
  },
});
