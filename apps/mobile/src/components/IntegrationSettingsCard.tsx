import * as AuthSession from "expo-auth-session";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Share,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { FAMILY_WORKSPACE_ID } from "../db/repositories";
import {
  createFamilySpreadsheetV2Mobile,
  defaultFamilySheetRepository,
} from "../services/familySheetsV2Client";
import {
  GOOGLE_DISCOVERY,
  buildGoogleOAuthScopes,
  exchangeGoogleCodeForTokens,
  getGoogleRedirectUri,
  signOutGoogle,
} from "../services/googleAuthMobile";
import {
  createRootBudgetFolderMobile,
  shareDriveItemWithMemberMobile,
} from "../services/googleDriveClient";
import { runHealthCheck, type HealthCheckItem } from "../services/healthCheck";
import { buildInviteLink, isValidEmail, parseInviteLink } from "../services/inviteLink";
import { recordInvitedMember } from "../services/inviteActions";
import {
  AUTO_SYNC_INTERVAL_OPTIONS,
  DEFAULT_AUTO_SYNC_INTERVAL_MINUTES,
  getIntegrationConfig,
  saveIntegrationConfig,
  type AppLanguage,
  type IntegrationMode,
} from "../services/integrationConfig";

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash"];

interface IntegrationSettingsCardProps {
  onConfigChanged?: () => void;
}

export function IntegrationSettingsCard({ onConfigChanged }: IntegrationSettingsCardProps) {
  const [mode, setMode] = useState<IntegrationMode>("standalone");
  const [googleClientId, setGoogleClientId] = useState("");
  const [googleSheetId, setGoogleSheetId] = useState("");
  const [googleDriveFolderId, setGoogleDriveFolderId] = useState("");
  const [googleUserEmail, setGoogleUserEmail] = useState("");
  const [googleUserSubject, setGoogleUserSubject] = useState("");
  const [useFullDriveScope, setUseFullDriveScope] = useState(false);
  const [enableDriveReceiptUpload, setEnableDriveReceiptUpload] = useState(false);
  const [enableAutoSync, setEnableAutoSync] = useState(true);
  const [autoSyncIntervalMinutes, setAutoSyncIntervalMinutes] = useState<number>(
    DEFAULT_AUTO_SYNC_INTERVAL_MINUTES
  );
  const [language, setLanguage] = useState<AppLanguage>("id");

  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState("gemini-3.5-flash-lite");
  const [backendApiUrl, setBackendApiUrl] = useState("");
  const [backendApiSecret, setBackendApiSecret] = useState("");

  const [health, setHealth] = useState<HealthCheckItem[] | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [joinLink, setJoinLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const redirectUri = useMemo(() => getGoogleRedirectUri(), []);
  const scopes = useMemo(
    () => buildGoogleOAuthScopes(useFullDriveScope),
    [useFullDriveScope]
  );

  const [request, response, promptAsync] = AuthSession.useAuthRequest(
    {
      clientId: googleClientId.trim() || "missing-client-id",
      scopes,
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
    setGoogleUserSubject(cfg.googleUserSubject);
    setUseFullDriveScope(cfg.useFullDriveScope);
    setEnableDriveReceiptUpload(cfg.enableDriveReceiptUpload);
    setEnableAutoSync(cfg.enableAutoSync);
    setAutoSyncIntervalMinutes(cfg.autoSyncIntervalMinutes);
    setLanguage(cfg.language);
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
          const res = await exchangeGoogleCodeForTokens({
            code: response.params.code,
            codeVerifier: request.codeVerifier!,
            clientId: googleClientId.trim(),
            redirectUri,
          });
          setGoogleUserEmail(res.email);
          setGoogleUserSubject(res.subject);
          onConfigChanged?.();
          setFeedback(`Berhasil terhubung ke Google (${res.email || res.subject}).`);
        } catch (err) {
          setFeedback(
            `Gagal menukar kode OAuth: ${err instanceof Error ? err.message : "Error"}`
          );
        } finally {
          setBusy(false);
        }
      })();
    } else if (response?.type === "error") {
      setFeedback(`Otorisasi Google dibatalkan/gagal: ${response.error?.message ?? ""}`);
    }
  }, [response, request, googleClientId, redirectUri, onConfigChanged]);

  const handleSave = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await saveIntegrationConfig({
        mode,
        googleClientId,
        googleSheetId,
        googleDriveFolderId,
        useFullDriveScope,
        enableDriveReceiptUpload,
        enableAutoSync,
        autoSyncIntervalMinutes,
        language,
        geminiApiKey,
        geminiModel,
        backendApiUrl,
        backendApiSecret,
      });
      onConfigChanged?.();
      setFeedback("Pengaturan integrasi & privasi berhasil disimpan.");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal menyimpan pengaturan.");
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setBusy(true);
    try {
      await signOutGoogle();
      setGoogleUserEmail("");
      setGoogleUserSubject("");
      onConfigChanged?.();
      setFeedback("Akun Google telah diputuskan dan token dihapus dari SecureStore.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFamilySheet = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const { spreadsheetId } = await createFamilySpreadsheetV2Mobile(
        "Budget-Hub Family Workspace"
      );
      await defaultFamilySheetRepository.ensureFamilySchema(
        FAMILY_WORKSPACE_ID,
        "Keluarga (Family)"
      );
      setGoogleSheetId(spreadsheetId);
      onConfigChanged?.();
      setFeedback(`Spreadsheet Family v2 berhasil dibuat & diinisialisasi (${spreadsheetId}).`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal membuat Spreadsheet.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateDriveFolder = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const folderId = await createRootBudgetFolderMobile("Budget-Hub-Family");
      setGoogleDriveFolderId(folderId);
      onConfigChanged?.();
      setFeedback(`Folder Google Drive berhasil disiapkan (${folderId}).`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal menyiapkan folder Drive.");
    } finally {
      setBusy(false);
    }
  };

  const handleHealthCheck = async () => {
    setBusy(true);
    try {
      setHealth(await runHealthCheck());
    } finally {
      setBusy(false);
    }
  };

  const handleInviteMember = async () => {
    if (!isValidEmail(inviteEmail)) {
      setFeedback("Email anggota tidak valid.");
      return;
    }
    if (!googleSheetId.trim()) {
      setFeedback("Buat atau isi Spreadsheet Keluarga terlebih dahulu.");
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await shareDriveItemWithMemberMobile(googleSheetId.trim(), inviteEmail);
      await recordInvitedMember(inviteEmail);
      if (googleDriveFolderId.trim()) {
        await shareDriveItemWithMemberMobile(googleDriveFolderId.trim(), inviteEmail);
      }
      const link = buildInviteLink({
        sheetId: googleSheetId.trim(),
        folderId: googleDriveFolderId.trim(),
        workspaceId: FAMILY_WORKSPACE_ID,
      });
      setInviteEmail("");
      setFeedback(`Akses dibagikan. Kirim tautan undangan ke anggota.`);
      await Share.share({ message: `Gabung Budget-Hub Keluarga: ${link}` });
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal mengundang anggota.");
    } finally {
      setBusy(false);
    }
  };

  const handleJoinByLink = async () => {
    const invite = parseInviteLink(joinLink.replace(/^[\s\S]*?(budgethub:\/\/join\?\S+)[\s\S]*$/, "$1"));
    if (!invite) {
      setFeedback("Tautan undangan tidak valid.");
      return;
    }
    setBusy(true);
    try {
      // Non-personal (family) accounts use full Drive scope to access the owner's shared folder.
      await saveIntegrationConfig({
        googleSheetId: invite.sheetId,
        googleDriveFolderId: invite.folderId,
        useFullDriveScope: true,
      });
      setGoogleSheetId(invite.sheetId);
      setGoogleDriveFolderId(invite.folderId);
      setUseFullDriveScope(true);
      setJoinLink("");
      onConfigChanged?.();
      setFeedback(
        "Undangan diterapkan. Login/\"Izin Ulang\" Google dengan akun yang diundang agar scope Drive penuh aktif."
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Gagal menerapkan undangan.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Akun Google, Gemini AI (BYOK) & Privasi</Text>

      <Text style={styles.label}>Bahasa Aplikasi</Text>
      <View style={styles.row}>
        {(["id", "en"] as AppLanguage[]).map((lang) => (
          <TouchableOpacity
            key={lang}
            style={[styles.chip, language === lang && styles.chipActive]}
            onPress={() => setLanguage(lang)}
          >
            <Text style={[styles.chipText, language === lang && styles.chipTextActive]}>
              {lang === "id" ? "Bahasa Indonesia" : "English"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={styles.label}>Mode Arsitektur</Text>
      <View style={styles.row}>
        <TouchableOpacity
          style={[styles.chip, mode === "standalone" && styles.chipActive]}
          onPress={() => setMode("standalone")}
        >
          <Text style={[styles.chipText, mode === "standalone" && styles.chipTextActive]}>
            Standalone (Tanpa Server)
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.chip, mode === "backend" && styles.chipActive]}
          onPress={() => setMode("backend")}
        >
          <Text style={[styles.chipText, mode === "backend" && styles.chipTextActive]}>
            Backend API / Telegram
          </Text>
        </TouchableOpacity>
      </View>

      {mode === "standalone" ? (
        <>
          {process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID?.trim() ? null : (
            <>
          <Text style={styles.label}>Google OAuth Native Client ID (PKCE, Tanpa Client Secret)</Text>
          <TextInput
            style={styles.input}
            value={googleClientId}
            onChangeText={setGoogleClientId}
            placeholder="xxxx.apps.googleusercontent.com"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
            </>
          )}

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>Gunakan Scope Drive Penuh (Shared Folder)</Text>
              <Text style={styles.hintSmall}>
                Default memakai scope minimum `drive.file`. Aktifkan hanya jika bergabung ke folder Drive yang dibuat perangkat keluarga lain.
              </Text>
            </View>
            <Switch value={useFullDriveScope} onValueChange={setUseFullDriveScope} />
          </View>

          {googleUserEmail || googleUserSubject ? (
            <View style={styles.connectedBox}>
              <View style={{ flex: 1 }}>
                <Text style={styles.connectedTitle}>
                  Terhubung: {googleUserEmail || "Akun Google"}
                </Text>
                {googleUserSubject ? (
                  <Text style={styles.hintSmall}>Sub ID: {googleUserSubject.slice(0, 14)}...</Text>
                ) : null}
              </View>
              <TouchableOpacity
                style={styles.smallOutlineBtn}
                onPress={() => promptAsync()}
                disabled={busy}
              >
                <Text style={styles.smallOutlineText}>Izin Ulang</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.smallDangerBtn}
                onPress={handleDisconnectGoogle}
                disabled={busy}
              >
                <Text style={styles.smallDangerText}>Putuskan</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.primaryBtn, (!googleClientId.trim() || busy) && styles.disabled]}
              onPress={async () => {
                await saveIntegrationConfig({ googleClientId, useFullDriveScope });
                await promptAsync();
              }}
              disabled={!googleClientId.trim() || busy || !request}
            >
              <Text style={styles.primaryBtnText}>Login & Otorisasi dengan Google</Text>
            </TouchableOpacity>
          )}

          <Text style={styles.label}>Family Google Spreadsheet ID</Text>
          <View style={styles.row}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={googleSheetId}
              onChangeText={setGoogleSheetId}
              placeholder="Spreadsheet ID Keluarga"
              placeholderTextColor="#94A3B8"
              autoCapitalize="none"
            />
            <TouchableOpacity
              style={styles.actionSideBtn}
              onPress={handleCreateFamilySheet}
              disabled={busy}
            >
              <Text style={styles.actionSideText}>Buat Baru</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Google Drive Folder ID (Backup & Struk)</Text>
          <View style={styles.row}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={googleDriveFolderId}
              onChangeText={setGoogleDriveFolderId}
              placeholder="Drive Folder ID"
              placeholderTextColor="#94A3B8"
              autoCapitalize="none"
            />
            <TouchableOpacity
              style={styles.actionSideBtn}
              onPress={handleCreateDriveFolder}
              disabled={busy}
            >
              <Text style={styles.actionSideText}>Buat Folder</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Undang Anggota (email Google)</Text>
          <View style={styles.row}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={inviteEmail}
              onChangeText={setInviteEmail}
              placeholder="anggota@gmail.com"
              placeholderTextColor="#94A3B8"
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <TouchableOpacity style={styles.actionSideBtn} onPress={handleInviteMember} disabled={busy}>
              <Text style={styles.actionSideText}>Bagikan</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.label}>Gabung via Tautan Undangan</Text>
          <View style={styles.row}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={joinLink}
              onChangeText={setJoinLink}
              placeholder="budgethub://join?..."
              placeholderTextColor="#94A3B8"
              autoCapitalize="none"
            />
            <TouchableOpacity style={styles.actionSideBtn} onPress={handleJoinByLink} disabled={busy}>
              <Text style={styles.actionSideText}>Gabung</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>Auto-Sync Periodik</Text>
              <Text style={styles.hintSmall}>
                Sinkronisasi otomatis terjadwal saat aplikasi aktif untuk workspace Keluarga / Usaha yang terhubung Google Sheets (Workspace Pribadi tetap lokal kecuali dihubungkan ke Sheet khusus). Nonaktifkan jika ingin sinkron manual saja.
              </Text>
            </View>
            <Switch value={enableAutoSync} onValueChange={setEnableAutoSync} />
          </View>

          {enableAutoSync && (
            <>
              <Text style={styles.label}>Interval Auto-Sync Periodik</Text>
              <View style={styles.row}>
                {AUTO_SYNC_INTERVAL_OPTIONS.map((mins) => (
                  <TouchableOpacity
                    key={mins}
                    style={[
                      styles.chip,
                      autoSyncIntervalMinutes === mins && styles.chipActive,
                    ]}
                    onPress={() => setAutoSyncIntervalMinutes(mins)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        autoSyncIntervalMinutes === mins && styles.chipTextActive,
                      ]}
                    >
                      {mins} mnt
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>Upload Foto Struk ke Google Drive</Text>
              <Text style={styles.hintSmall}>
                Nonaktif secara default demi privasi. Jika nonaktif, foto struk hanya disimpan lokal di HP.
              </Text>
            </View>
            <Switch
              value={enableDriveReceiptUpload}
              onValueChange={setEnableDriveReceiptUpload}
            />
          </View>

          <View style={styles.warningBox}>
            <Text style={styles.warningTitle}>Pengungkapan Keamanan Gemini BYOK</Text>
            <Text style={styles.warningText}>
              Gemini API Key Anda disimpan di SecureStore perangkat (tidak pernah di-commit atau dikirim ke Sheet). Namun aplikasi mobile tidak dapat menjamin kerahasiaan key pada perangkat yang telah di-root/diretas. Kosongkan key untuk menonaktifkan OCR AI.
            </Text>
          </View>

          <Text style={styles.label}>Gemini API Key (BYOK — Opsional untuk OCR Struk)</Text>
          <TextInput
            style={styles.input}
            secureTextEntry
            value={geminiApiKey}
            onChangeText={setGeminiApiKey}
            placeholder="AIzaSy... (Kosongkan untuk menonaktifkan OCR)"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />

          <Text style={styles.label}>Model Gemini Flash-Lite</Text>
          <View style={styles.row}>
            {GEMINI_MODELS.map((m) => (
              <TouchableOpacity
                key={m}
                style={[styles.chip, geminiModel === m && styles.chipActive]}
                onPress={() => setGeminiModel(m)}
              >
                <Text style={[styles.chipText, geminiModel === m && styles.chipTextActive]}>
                  {m.replace("gemini-", "")}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      ) : (
        <>
          <Text style={styles.label}>URL Backend API (`apps/api`)</Text>
          <TextInput
            style={styles.input}
            value={backendApiUrl}
            onChangeText={setBackendApiUrl}
            placeholder="https://api-budget.keluarga.id"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
          />
          <Text style={styles.label}>API Secret (`x-api-secret`)</Text>
          <TextInput
            style={styles.input}
            secureTextEntry
            value={backendApiSecret}
            onChangeText={setBackendApiSecret}
            placeholder="Rahasia API"
            placeholderTextColor="#94A3B8"
          />
        </>
      )}

      <TouchableOpacity
        style={[styles.saveBtn, busy && styles.disabled]}
        onPress={handleSave}
        disabled={busy}
      >
        {busy ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Text style={styles.primaryBtnText}>Simpan Pengaturan</Text>
        )}
      </TouchableOpacity>

      <TouchableOpacity style={styles.actionSideBtn} onPress={handleHealthCheck} disabled={busy}>
        <Text style={styles.actionSideText}>Cek Kesiapan Setup</Text>
      </TouchableOpacity>
      {health?.map((h) => (
        <Text key={h.id} style={styles.hintSmall}>
          {h.skipped ? "➖" : h.ok ? "✅" : "❌"} {h.label}
          {h.hint ? ` — ${h.hint}` : ""}
        </Text>
      ))}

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
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  chip: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    alignItems: "center",
    backgroundColor: "#F8FAFC",
  },
  chipActive: { borderColor: "#0B4F9C", backgroundColor: "#EFF6FF" },
  chipText: { fontSize: 11, fontWeight: "600", color: "#475569", textAlign: "center" },
  chipTextActive: { color: "#0B4F9C", fontWeight: "700" },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#F8FAFC",
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  switchTitle: { fontSize: 12, fontWeight: "700", color: "#0F172A" },
  hintSmall: { fontSize: 11, color: "#64748B", lineHeight: 15, marginTop: 2 },
  connectedBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#DCFCE7",
    padding: 10,
    borderRadius: 10,
  },
  connectedTitle: { fontSize: 12, fontWeight: "700", color: "#166534" },
  smallOutlineBtn: {
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  smallOutlineText: { fontSize: 11, fontWeight: "700", color: "#0B4F9C" },
  smallDangerBtn: {
    backgroundColor: "#DC2626",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  smallDangerText: { fontSize: 11, fontWeight: "700", color: "#FFFFFF" },
  actionSideBtn: {
    backgroundColor: "#EFF6FF",
    borderWidth: 1,
    borderColor: "#BFDBFE",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  actionSideText: { fontSize: 12, fontWeight: "700", color: "#0B4F9C" },
  warningBox: {
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 10,
    padding: 10,
    gap: 3,
  },
  warningTitle: { fontSize: 12, fontWeight: "700", color: "#92400E" },
  warningText: { fontSize: 11, color: "#92400E", lineHeight: 16 },
  primaryBtn: {
    backgroundColor: "#0B4F9C",
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  saveBtn: {
    backgroundColor: "#0B4F9C",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 4,
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  disabled: { opacity: 0.55 },
  feedback: { fontSize: 12, color: "#0B4F9C", lineHeight: 17 },
});
