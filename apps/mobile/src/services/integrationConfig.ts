import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { getSyncMeta, setSyncMeta } from "../db/database";

export type IntegrationMode = "standalone" | "backend";

export interface IntegrationConfig {
  mode: IntegrationMode;
  // Standalone Google OAuth & Resources
  googleClientId: string;
  googleSheetId: string;
  googleDriveFolderId: string;
  googleUserEmail: string;
  // Standalone Gemini AI
  geminiApiKey: string;
  geminiModel: string;
  // Backend API Mode
  backendApiUrl: string;
  backendApiSecret: string;
}

const KEYS = {
  MODE: "integration_mode",
  GOOGLE_CLIENT_ID: "google_oauth_client_id",
  GOOGLE_SHEET_ID: "google_sheet_id",
  GOOGLE_DRIVE_FOLDER_ID: "google_drive_folder_id",
  GOOGLE_USER_EMAIL: "google_user_email",
  GEMINI_MODEL: "gemini_model",
  BACKEND_API_URL: "backend_api_url",
} as const;

const SECURE_KEYS = {
  GOOGLE_ACCESS_TOKEN: "bh_google_access_token",
  GOOGLE_REFRESH_TOKEN: "bh_google_refresh_token",
  GOOGLE_TOKEN_EXPIRES_AT: "bh_google_token_expires_at",
  GEMINI_API_KEY: "bh_gemini_api_key",
  BACKEND_API_SECRET: "bh_backend_api_secret",
} as const;

async function setSecureItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    await setSyncMeta(key, value);
    return;
  }
  try {
    if (!value) {
      await SecureStore.deleteItemAsync(key);
    } else {
      await SecureStore.setItemAsync(key, value);
    }
  } catch {
    await setSyncMeta(key, value);
  }
}

async function getSecureItem(key: string): Promise<string> {
  if (Platform.OS === "web") {
    return (await getSyncMeta(key)) ?? "";
  }
  try {
    const val = await SecureStore.getItemAsync(key);
    if (val !== null) return val;
  } catch {
    // Fallback to sync_meta
  }
  return (await getSyncMeta(key)) ?? "";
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
    geminiApiKey:
      geminiApiKey || process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim() || "",
    geminiModel:
      !geminiModel || geminiModel === "gemini-2.5-flash" || geminiModel === "gemini-2.5-pro"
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
  ]);
}
