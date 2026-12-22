import * as AuthSession from "expo-auth-session";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Share,
  StyleSheet,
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
} from "../services/googleAuthMobile";
import {
  createRootBudgetFolderMobile,
  shareDriveItemWithMemberMobile,
} from "../services/googleDriveClient";
import { runHealthCheck, type HealthCheckItem } from "../services/healthCheck";
import { buildInviteLink, isValidEmail, parseInviteLink } from "../services/inviteLink";
import { applyFamilyInvite, recordInvitedMember } from "../services/inviteActions";
import { getIntegrationConfig, saveIntegrationConfig } from "../services/integrationConfig";

type Step = "login" | "role" | "owner" | "member" | "check";
const STEP_ORDER: Step[] = ["login", "role", "owner", "check"];

interface Props {
  onDone: () => void;
  onBack: () => void;
}

export function FamilySetupWizard({ onDone, onBack }: Props) {
  const [step, setStep] = useState<Step>("login");
  const [role, setRole] = useState<"owner" | "member">("owner");
  const [clientId, setClientId] = useState("");
  const [email, setEmail] = useState("");
  const [sheetId, setSheetId] = useState("");
  const [folderId, setFolderId] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [joinLink, setJoinLink] = useState("");
  const [health, setHealth] = useState<HealthCheckItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const redirectUri = useMemo(() => getGoogleRedirectUri(), []);
  const [useFullScope, setUseFullScope] = useState(false);
  const scopes = useMemo(() => buildGoogleOAuthScopes(useFullScope), [useFullScope]);
  const clientIdFromBuild = !!process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID?.trim();

  const [request, response, promptAsync] = AuthSession.useAuthRequest(
    {
      clientId: clientId.trim() || "missing-client-id",
      scopes,
      redirectUri,
      usePKCE: true,
      extraParams: { access_type: "offline", prompt: "consent" },
    },
    GOOGLE_DISCOVERY
  );

  const load = useCallback(async () => {
    const cfg = await getIntegrationConfig();
    setClientId(cfg.googleClientId);
    setEmail(cfg.googleUserEmail);
    setSheetId(cfg.googleSheetId);
    setFolderId(cfg.googleDriveFolderId);
    setUseFullScope(cfg.useFullDriveScope);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (response?.type === "success" && response.params.code && request?.codeVerifier) {
      (async () => {
        setBusy(true);
        try {
          const res = await exchangeGoogleCodeForTokens({
            code: response.params.code,
            codeVerifier: request.codeVerifier!,
            clientId: clientId.trim(),
            redirectUri,
          });
          setEmail(res.email || res.subject);
          setMsg(null);
          setStep("role");
        } catch (err) {
          setMsg(err instanceof Error ? err.message : "Login gagal.");
        } finally {
          setBusy(false);
        }
      })();
    } else if (response?.type === "error") {
      setMsg("Otorisasi Google dibatalkan/gagal.");
    }
  }, [response, request, clientId, redirectUri]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setBusy(false);
    }
  };

  const createAll = () =>
    run(async () => {
      const { spreadsheetId } = await createFamilySpreadsheetV2Mobile("Budget-Hub Family Workspace");
      await defaultFamilySheetRepository.ensureFamilySchema(FAMILY_WORKSPACE_ID, "Keluarga (Family)");
      const folder = await createRootBudgetFolderMobile("Budget-Hub-Family");
      setSheetId(spreadsheetId);
      setFolderId(folder);
      setMsg("Spreadsheet & folder keluarga siap.");
    });

  const invite = () =>
    run(async () => {
      if (!isValidEmail(inviteEmail)) throw new Error("Email anggota tidak valid.");
      await shareDriveItemWithMemberMobile(sheetId, inviteEmail);
      if (folderId) await shareDriveItemWithMemberMobile(folderId, inviteEmail);
      await recordInvitedMember(inviteEmail);
      const link = buildInviteLink({ sheetId, folderId, workspaceId: FAMILY_WORKSPACE_ID });
      setInviteEmail("");
      await Share.share({ message: `Gabung Budget-Hub Keluarga: ${link}` });
    });

  const join = () =>
    run(async () => {
      const parsed = parseInviteLink(joinLink.replace(/^[\s\S]*?(budgethub:\/\/join\?\S+)[\s\S]*$/, "$1"));
      if (!parsed) throw new Error("Tautan undangan tidak valid.");
      await applyFamilyInvite(parsed);
      setSheetId(parsed.sheetId);
      setFolderId(parsed.folderId);
      setUseFullScope(true);
      setMsg("Undangan diterapkan. Login ulang agar scope Drive penuh aktif.");
      setStep("login");
    });

  const check = () => run(async () => setHealth(await runHealthCheck()));

  const idx = Math.max(0, STEP_ORDER.indexOf(step === "member" ? "owner" : step));

  return (
    <View style={styles.wrap}>
      <Text style={styles.progress}>Langkah {idx + 1} dari {STEP_ORDER.length}</Text>

      {step === "login" && (
        <>
          <Text style={styles.title}>Login Google</Text>
          <Text style={styles.desc}>Gunakan akun Google yang dipakai keluarga untuk Sheets & Drive.</Text>
          {!clientIdFromBuild && (
            <TextInput
              style={styles.input}
              value={clientId}
              onChangeText={setClientId}
              placeholder="OAuth Client ID (xxxx.apps.googleusercontent.com)"
              autoCapitalize="none"
            />
          )}
          {email ? <Text style={styles.ok}>Terhubung: {email}</Text> : null}
          <TouchableOpacity
            style={[styles.primary, (!clientId.trim() || busy || !request) && styles.disabled]}
            disabled={!clientId.trim() || busy || !request}
            onPress={async () => {
              await saveIntegrationConfig({ googleClientId: clientId, useFullDriveScope: useFullScope });
              await promptAsync();
            }}
          >
            <Text style={styles.primaryText}>{email ? "Login Ulang" : "Login dengan Google"}</Text>
          </TouchableOpacity>
          {email ? (
            <TouchableOpacity style={styles.secondary} onPress={() => setStep("role")}>
              <Text style={styles.secondaryText}>Lanjut</Text>
            </TouchableOpacity>
          ) : null}
        </>
      )}

      {step === "role" && (
        <>
          <Text style={styles.title}>Peran Anda</Text>
          <TouchableOpacity
            style={styles.primary}
            onPress={() => {
              setRole("owner");
              setStep("owner");
            }}
          >
            <Text style={styles.primaryText}>Saya pemilik (buat baru)</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondary}
            onPress={() => {
              setRole("member");
              setStep("member");
            }}
          >
            <Text style={styles.secondaryText}>Saya anggota (punya tautan undangan)</Text>
          </TouchableOpacity>
        </>
      )}

      {step === "owner" && (
        <>
          <Text style={styles.title}>Siapkan Keluarga</Text>
          <TouchableOpacity style={[styles.primary, busy && styles.disabled]} onPress={createAll} disabled={busy}>
            <Text style={styles.primaryText}>{sheetId ? "Buat Ulang Spreadsheet & Folder" : "Buat Spreadsheet & Folder"}</Text>
          </TouchableOpacity>
          {sheetId ? (
            <>
              <TextInput
                style={styles.input}
                value={inviteEmail}
                onChangeText={setInviteEmail}
                placeholder="Email anggota (opsional)"
                autoCapitalize="none"
                keyboardType="email-address"
              />
              <TouchableOpacity style={[styles.secondary, busy && styles.disabled]} onPress={invite} disabled={busy}>
                <Text style={styles.secondaryText}>Bagikan & Kirim Undangan</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.primary} onPress={() => setStep("check")}>
                <Text style={styles.primaryText}>Lanjut</Text>
              </TouchableOpacity>
            </>
          ) : null}
        </>
      )}

      {step === "member" && (
        <>
          <Text style={styles.title}>Gabung Keluarga</Text>
          <TextInput
            style={styles.input}
            value={joinLink}
            onChangeText={setJoinLink}
            placeholder="budgethub://join?..."
            autoCapitalize="none"
          />
          <TouchableOpacity style={[styles.primary, busy && styles.disabled]} onPress={join} disabled={busy}>
            <Text style={styles.primaryText}>Gabung</Text>
          </TouchableOpacity>
          {sheetId ? (
            <TouchableOpacity style={styles.secondary} onPress={() => setStep("check")}>
              <Text style={styles.secondaryText}>Lanjut ke Cek Kesiapan</Text>
            </TouchableOpacity>
          ) : null}
        </>
      )}

      {step === "check" && (
        <>
          <Text style={styles.title}>Cek Kesiapan</Text>
          <TouchableOpacity style={[styles.primary, busy && styles.disabled]} onPress={check} disabled={busy}>
            <Text style={styles.primaryText}>Jalankan Pengecekan</Text>
          </TouchableOpacity>
          {health?.map((h) => (
            <Text key={h.id} style={styles.desc}>
              {h.skipped ? "➖" : h.ok ? "✅" : "❌"} {h.label}
              {h.hint ? ` — ${h.hint}` : ""}
            </Text>
          ))}
          <TouchableOpacity style={styles.secondary} onPress={onDone}>
            <Text style={styles.secondaryText}>Selesai</Text>
          </TouchableOpacity>
        </>
      )}

      {busy ? <ActivityIndicator /> : null}
      {msg ? <Text style={styles.msg}>{msg}</Text> : null}

      <TouchableOpacity
        onPress={() => {
          const prev: Record<Step, Step | null> = {
            login: null,
            role: "login",
            owner: "role",
            member: "role",
            check: role === "owner" ? "owner" : "member",
          };
          const p = prev[step];
          if (p) setStep(p);
          else onBack();
        }}
      >
        <Text style={styles.back}>Kembali</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  progress: { fontSize: 11, color: "#64748B", fontWeight: "600" },
  title: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  desc: { fontSize: 12, color: "#475569", lineHeight: 17 },
  ok: { fontSize: 12, color: "#166534", fontWeight: "700" },
  msg: { fontSize: 12, color: "#0B4F9C" },
  input: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    backgroundColor: "#F8FAFC",
  },
  primary: { backgroundColor: "#0B4F9C", paddingVertical: 11, borderRadius: 10, alignItems: "center" },
  primaryText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  secondary: {
    borderWidth: 1,
    borderColor: "#BFDBFE",
    backgroundColor: "#EFF6FF",
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  secondaryText: { color: "#0B4F9C", fontSize: 13, fontWeight: "700" },
  back: { textAlign: "center", fontSize: 12, color: "#64748B", fontWeight: "700", paddingVertical: 6 },
  disabled: { opacity: 0.55 },
});
