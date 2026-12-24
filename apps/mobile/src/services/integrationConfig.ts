import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { deleteSyncMeta, getSyncMeta, setSyncMeta } from "../db/database";
import { hashPinWithSalt, verifySaltedPinHash } from "./cryptoBackup";

export type IntegrationMode = "standalone" | "backend";
export type AppLanguage = "id" | "en";

export const AUTO_SYNC_INTERVAL_OPTIONS = [2, 5, 15, 30] as const;
export const DEFAULT_AUTO_SYNC_INTERVAL_MINUTES = 5;

export function normalizeAutoSyncIntervalMinutes(raw: number | string | null | undefined): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_AUTO_SYNC_INTERVAL_MINUTES;
  const rounded = Math.round(num);
  if (rounded < 1) return 1;
  if (rounded > 120) return 120;
  return rounded;
}

export interface IntegrationConfig {
  mode: IntegrationMode;
  // Standalone Google OAuth & Resources (non-secret identifiers)
  googleClientId: string;
  googleSheetId: string;
  googleDriveFolderId: string;
  googleUserEmail: string;
  googleUserSubject: string;
  useFullDriveScope: boolean;
  // Privacy, Sync & Backup Preferences
  enableDriveReceiptUpload: boolean;
  enableAutoBackup: boolean;
  enableAutoSync: boolean;
  autoSyncIntervalMinutes: number;
  language: AppLanguage;
  // Standalone Gemini AI
  geminiApiKey: string;
  geminiModel: string;
  // Optional Backend API Mode
  backendApiUrl: string;
  backendApiSecret: string;
}

const KEYS = {
  MODE: "integration_mode",
  GOOGLE_CLIENT_ID: "google_oauth_client_id",
  GOOGLE_SHEET_ID: "google_sheet_id",
  GOOGLE_DRIVE_FOLDER_ID: "google_drive_folder_id",
  GOOGLE_USER_EMAIL: "google_user_email",
  GOOGLE_USER_SUBJECT: "google_user_subject",
  USE_FULL_DRIVE_SCOPE: "google_use_full_drive_scope",
  ENABLE_DRIVE_RECEIPT_UPLOAD: "enable_drive_receipt_upload",
  ENABLE_AUTO_BACKUP: "enable_auto_backup",
  ENABLE_AUTO_SYNC: "enable_auto_sync",
  AUTO_SYNC_INTERVAL_MINUTES: "auto_sync_interval_minutes",
  APP_LANGUAGE: "app_language",
  GEMINI_MODEL: "gemini_model",
  BACKEND_API_URL: "backend_api_url",
} as const;

const SECURE_KEYS = {
  GOOGLE_ACCESS_TOKEN: "bh_google_access_token",
  GOOGLE_REFRESH_TOKEN: "bh_google_refresh_token",
  GOOGLE_TOKEN_EXPIRES_AT: "bh_google_token_expires_at",
  GEMINI_API_KEY: "bh_gemini_api_key",
  BACKEND_API_SECRET: "bh_backend_api_secret",
  APP_PIN_HASH: "bh_app_pin_hash",
} as const;

/**
 * Ephemeral memory store ONLY for web preview where OS Keystore/Keychain does not exist.
 * NEVER writes tokens, API keys, or PINs into SQLite `sync_meta`!
 */
const ephemeralWebSecrets = new Map<string, string>();

async function setSecureItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    if (!value) {
      ephemeralWebSecrets.delete(key);
    } else {
      ephemeralWebSecrets.set(key, value);
    }
    return;
  }

  if (!value) {
    await SecureStore.deleteItemAsync(key);
  } else {
    await SecureStore.setItemAsync(key, value);
  }
}

async function getSecureItem(key: string): Promise<string> {
  if (Platform.OS === "web") {
    return ephemeralWebSecrets.get(key) ?? "";
  }
  const val = await SecureStore.getItemAsync(key);
  return val ?? "";
}

/**
 * Purges any legacy plaintext secrets or PINs that earlier app versions may have stored in SQLite `sync_meta`.
 */
export async function migrateAndScrubLegacyPlaintextSecrets(): Promise<void> {
  const legacyPin = await getSyncMeta("app_pin");
  if (legacyPin) {
    const existingSecurePin = await getSecureItem(SECURE_KEYS.APP_PIN_HASH);
    if (!existingSecurePin && /^\d{4,6}$/.test(legacyPin.trim())) {
      await setSecureItem(SECURE_KEYS.APP_PIN_HASH, hashPinWithSalt(legacyPin.trim()));
    }
    await deleteSyncMeta("app_pin");
  }

  // Purge any accidental fallback token/key entries in SQLite sync_meta
  for (const secretKey of Object.values(SECURE_KEYS)) {
    await deleteSyncMeta(secretKey);
  }
}

export async function hasAppPinConfigured(): Promise<boolean> {
  await migrateAndScrubLegacyPlaintextSecrets();
  const stored = await getSecureItem(SECURE_KEYS.APP_PIN_HASH);
  return Boolean(stored);
}

export async function saveAppPin(pin: string): Promise<void> {
  const clean = pin.trim();
  if (!/^\d{4,6}$/.test(clean)) {
    throw new Error("PIN harus berupa 4 hingga 6 digit angka.");
  }
  await setSecureItem(SECURE_KEYS.APP_PIN_HASH, hashPinWithSalt(clean));
  await deleteSyncMeta("app_pin");
}

export async function verifyAppPin(pinAttempt: string): Promise<boolean> {
  const stored = await getSecureItem(SECURE_KEYS.APP_PIN_HASH);
  if (!stored) return true;
  return verifySaltedPinHash(pinAttempt.trim(), stored);
}

export async function clearAppPin(): Promise<void> {
  await setSecureItem(SECURE_KEYS.APP_PIN_HASH, "");
  await deleteSyncMeta("app_pin");
}

export async function getIntegrationMode(): Promise<IntegrationMode> {
  const raw = await getSyncMeta(KEYS.MODE);
  return raw === "backend" ? "backend" : "standalone";
}

export async function getIntegrationConfig(): Promise<IntegrationConfig> {
  const [
    mode,
    googleClientId,
    googleSheetId,
    googleDriveFolderId,
    googleUserEmail,
    googleUserSubject,
    useFullDriveScope,
    enableDriveReceiptUpload,
    enableAutoBackup,
    enableAutoSync,
    autoSyncIntervalMinutes,
    language,
    geminiModel,
    backendApiUrl,
    geminiApiKey,
    backendApiSecret,
  ] = await Promise.all([
    getIntegrationMode(),
    getSyncMeta(KEYS.GOOGLE_CLIENT_ID),
    getSyncMeta(KEYS.GOOGLE_SHEET_ID),
    getSyncMeta(KEYS.GOOGLE_DRIVE_FOLDER_ID),
    getSyncMeta(KEYS.GOOGLE_USER_EMAIL),
    getSyncMeta(KEYS.GOOGLE_USER_SUBJECT),
    getSyncMeta(KEYS.USE_FULL_DRIVE_SCOPE),
    getSyncMeta(KEYS.ENABLE_DRIVE_RECEIPT_UPLOAD),
    getSyncMeta(KEYS.ENABLE_AUTO_BACKUP),
    getSyncMeta(KEYS.ENABLE_AUTO_SYNC),
    getSyncMeta(KEYS.AUTO_SYNC_INTERVAL_MINUTES),
    getSyncMeta(KEYS.APP_LANGUAGE),
    getSyncMeta(KEYS.GEMINI_MODEL),
    getSyncMeta(KEYS.BACKEND_API_URL),
    getSecureItem(SECURE_KEYS.GEMINI_API_KEY),
    getSecureItem(SECURE_KEYS.BACKEND_API_SECRET),
  ]);

  return {
    mode,
    googleClientId:
      googleClientId || process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID?.trim() || "",
    googleSheetId:
      googleSheetId || process.env.EXPO_PUBLIC_GOOGLE_SHEET_ID?.trim() || "",
    googleDriveFolderId:
      googleDriveFolderId || process.env.EXPO_PUBLIC_GOOGLE_DRIVE_FOLDER_ID?.trim() || "",
    googleUserEmail: googleUserEmail ?? "",
    googleUserSubject: googleUserSubject ?? "",
    useFullDriveScope: useFullDriveScope === "true",
    enableDriveReceiptUpload: enableDriveReceiptUpload === "true",
    enableAutoBackup: enableAutoBackup === "true",
    enableAutoSync: enableAutoSync === null ? true : enableAutoSync === "true",
    autoSyncIntervalMinutes: normalizeAutoSyncIntervalMinutes(autoSyncIntervalMinutes),
    language: language === "en" ? "en" : "id",
    geminiApiKey: geminiApiKey || "",
    geminiModel:
      !geminiModel || geminiModel.startsWith("gemini-2.")
        ? "gemini-3.5-flash-lite"
        : geminiModel,
    backendApiUrl: backendApiUrl || "",
    backendApiSecret: backendApiSecret || "",
  };
}

export async function saveIntegrationConfig(
  patch: Partial<IntegrationConfig>
): Promise<void> {
  const tasks: Promise<void>[] = [];

  if (patch.mode !== undefined) {
    tasks.push(setSyncMeta(KEYS.MODE, patch.mode));
  }
  if (patch.googleClientId !== undefined) {
    tasks.push(setSyncMeta(KEYS.GOOGLE_CLIENT_ID, patch.googleClientId.trim()));
  }
  if (patch.googleSheetId !== undefined) {
    tasks.push(setSyncMeta(KEYS.GOOGLE_SHEET_ID, patch.googleSheetId.trim()));
  }
  if (patch.googleDriveFolderId !== undefined) {
    tasks.push(setSyncMeta(KEYS.GOOGLE_DRIVE_FOLDER_ID, patch.googleDriveFolderId.trim()));
  }
  if (patch.googleUserEmail !== undefined) {
    tasks.push(setSyncMeta(KEYS.GOOGLE_USER_EMAIL, patch.googleUserEmail.trim()));
  }
  if (patch.googleUserSubject !== undefined) {
    tasks.push(setSyncMeta(KEYS.GOOGLE_USER_SUBJECT, patch.googleUserSubject.trim()));
  }
  if (patch.useFullDriveScope !== undefined) {
    tasks.push(setSyncMeta(KEYS.USE_FULL_DRIVE_SCOPE, patch.useFullDriveScope ? "true" : "false"));
  }
  if (patch.enableDriveReceiptUpload !== undefined) {
    tasks.push(
      setSyncMeta(
        KEYS.ENABLE_DRIVE_RECEIPT_UPLOAD,
        patch.enableDriveReceiptUpload ? "true" : "false"
      )
    );
  }
  if (patch.enableAutoBackup !== undefined) {
    tasks.push(setSyncMeta(KEYS.ENABLE_AUTO_BACKUP, patch.enableAutoBackup ? "true" : "false"));
  }
  if (patch.enableAutoSync !== undefined) {
    tasks.push(setSyncMeta(KEYS.ENABLE_AUTO_SYNC, patch.enableAutoSync ? "true" : "false"));
  }
  if (patch.autoSyncIntervalMinutes !== undefined) {
    tasks.push(
      setSyncMeta(
        KEYS.AUTO_SYNC_INTERVAL_MINUTES,
        String(normalizeAutoSyncIntervalMinutes(patch.autoSyncIntervalMinutes))
      )
    );
  }
  if (patch.language !== undefined) {
    tasks.push(setSyncMeta(KEYS.APP_LANGUAGE, patch.language));
  }
  if (patch.geminiModel !== undefined) {
    tasks.push(
      setSyncMeta(KEYS.GEMINI_MODEL, patch.geminiModel.trim() || "gemini-3.5-flash-lite")
    );
  }
  if (patch.backendApiUrl !== undefined) {
    tasks.push(setSyncMeta(KEYS.BACKEND_API_URL, patch.backendApiUrl.trim()));
  }
  if (patch.geminiApiKey !== undefined) {
    tasks.push(setSecureItem(SECURE_KEYS.GEMINI_API_KEY, patch.geminiApiKey.trim()));
  }
  if (patch.backendApiSecret !== undefined) {
    tasks.push(setSecureItem(SECURE_KEYS.BACKEND_API_SECRET, patch.backendApiSecret.trim()));
  }

  await Promise.all(tasks);
}

export async function saveGoogleTokens(params: {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds?: number;
}): Promise<void> {
  const expiresAt = Date.now() + (params.expiresInSeconds ?? 3600) * 1000;
  const tasks: Promise<void>[] = [
    setSecureItem(SECURE_KEYS.GOOGLE_ACCESS_TOKEN, params.accessToken),
    setSecureItem(SECURE_KEYS.GOOGLE_TOKEN_EXPIRES_AT, String(expiresAt)),
  ];
  if (params.refreshToken) {
    tasks.push(setSecureItem(SECURE_KEYS.GOOGLE_REFRESH_TOKEN, params.refreshToken));
  }
  await Promise.all(tasks);
}

export async function getGoogleTokens(): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const [accessToken, refreshToken, expiresAtRaw] = await Promise.all([
    getSecureItem(SECURE_KEYS.GOOGLE_ACCESS_TOKEN),
    getSecureItem(SECURE_KEYS.GOOGLE_REFRESH_TOKEN),
    getSecureItem(SECURE_KEYS.GOOGLE_TOKEN_EXPIRES_AT),
  ]);
  return {
    accessToken,
    refreshToken,
    expiresAt: Number(expiresAtRaw) || 0,
  };
}

export async function clearGoogleTokens(): Promise<void> {
  await Promise.all([
    setSecureItem(SECURE_KEYS.GOOGLE_ACCESS_TOKEN, ""),
    setSecureItem(SECURE_KEYS.GOOGLE_REFRESH_TOKEN, ""),
    setSecureItem(SECURE_KEYS.GOOGLE_TOKEN_EXPIRES_AT, ""),
    setSyncMeta(KEYS.GOOGLE_USER_EMAIL, ""),
    setSyncMeta(KEYS.GOOGLE_USER_SUBJECT, ""),
  ]);
}
