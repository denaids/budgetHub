import Constants from "expo-constants";
import { getIntegrationConfig } from "../services/integrationConfig";

function resolveApiUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envUrl && !envUrl.includes("localhost") && !envUrl.includes("127.0.0.1")) {
    return envUrl;
  }

  // Otomatis pakai IP host Metro (PC) saat testing di Expo Go / HP fisik
  const hostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as unknown as {
      manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } };
    }).manifest2?.extra?.expoGo?.debuggerHost;

  if (hostUri) {
    const hostIp = hostUri.split(":")[0];
    if (hostIp) {
      return `http://${hostIp}:4000`;
    }
  }

  return envUrl || "http://localhost:4000";
}

const DEFAULT_API_URL = resolveApiUrl();
const DEFAULT_API_SECRET = process.env.EXPO_PUBLIC_API_SECRET ?? "dev-secret-change-me";

async function resolveBackendCredentials(): Promise<{ url: string; secret: string }> {
  const cfg = await getIntegrationConfig();
  return {
    url: cfg.backendApiUrl || DEFAULT_API_URL,
    secret: cfg.backendApiSecret || DEFAULT_API_SECRET,
  };
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const { url, secret } = await resolveBackendCredentials();
  const res = await fetch(`${url}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "x-api-secret": secret,
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API Error (${res.status}): ${body}`);
  }

  return (await res.json()) as T;
}

export async function apiPostMultipart<T>(path: string, formData: FormData): Promise<T> {
  const { url, secret } = await resolveBackendCredentials();
  const res = await fetch(`${url}${path}`, {
    method: "POST",
    headers: {
      "x-api-secret": secret,
    },
    body: formData,
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API Error (${res.status}): ${body}`);
  }

  return (await res.json()) as T;
}

export function getReceiptImageSource(txId: string) {
  return {
    uri: `${DEFAULT_API_URL}/api/transactions/${encodeURIComponent(txId)}/receipt`,
    headers: {
      "x-api-secret": DEFAULT_API_SECRET,
    },
  };
}
