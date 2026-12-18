import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import {
  clearGoogleTokens,
  getGoogleTokens,
  getIntegrationConfig,
  saveGoogleTokens,
  saveIntegrationConfig,
} from "./integrationConfig";

WebBrowser.maybeCompleteAuthSession();

export const GOOGLE_DISCOVERY: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  revocationEndpoint: "https://oauth2.googleapis.com/revoke",
};

export const GOOGLE_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/userinfo.email",
];

export function getGoogleRedirectUri(): string {
  return AuthSession.makeRedirectUri({
    scheme: "budgethub",
    path: "oauthredirect",
  });
}

export async function exchangeGoogleCodeForTokens(params: {
  code: string;
  codeVerifier: string;
  clientId: string;
  redirectUri: string;
}): Promise<{ email: string }> {
  const tokenRes = await AuthSession.exchangeCodeAsync(
    {
      clientId: params.clientId,
      code: params.code,
      redirectUri: params.redirectUri,
      extraParams: {
        code_verifier: params.codeVerifier,
      },
    },
    GOOGLE_DISCOVERY
  );

  if (!tokenRes.accessToken) {
    throw new Error("Google OAuth tidak mengembalikan access token.");
  }

  await saveGoogleTokens({
    accessToken: tokenRes.accessToken,
    refreshToken: tokenRes.refreshToken,
    expiresInSeconds: tokenRes.expiresIn ?? 3600,
  });

  const email = await fetchGoogleUserEmail(tokenRes.accessToken);
  await saveIntegrationConfig({ googleUserEmail: email });
  return { email };
}

export async function fetchGoogleUserEmail(accessToken: string): Promise<string> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return "";
  const data = (await res.json()) as { email?: string };
  return data.email ?? "";
}

export async function getValidGoogleAccessToken(): Promise<string> {
  const { accessToken, refreshToken, expiresAt } = await getGoogleTokens();
  if (!accessToken && !refreshToken) {
    throw new Error(
      "Belum login akun Google. Buka tab Panduan -> Pengaturan Integrasi untuk login Google."
    );
  }

  // Masih valid (> 60 detik sebelum kedaluwarsa)
  if (accessToken && expiresAt > Date.now() + 60_000) {
    return accessToken;
  }

  if (!refreshToken) {
    throw new Error(
      "Sesi Google telah berakhir. Silakan login ulang di menu Panduan -> Pengaturan Integrasi."
    );
  }

  const config = await getIntegrationConfig();
  if (!config.googleClientId) {
    throw new Error("Google OAuth Client ID belum diisi di Pengaturan Integrasi.");
  }

  const refreshed = await AuthSession.refreshAsync(
    {
      clientId: config.googleClientId,
      refreshToken,
    },
    GOOGLE_DISCOVERY
  );

  if (!refreshed.accessToken) {
    throw new Error("Gagal memperbarui token Google. Silakan login ulang.");
  }

  await saveGoogleTokens({
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken ?? refreshToken,
    expiresInSeconds: refreshed.expiresIn ?? 3600,
  });

  return refreshed.accessToken;
}

export async function signOutGoogle(): Promise<void> {
  const { accessToken } = await getGoogleTokens();
  if (accessToken) {
    try {
      await AuthSession.revokeAsync(
        { token: accessToken },
        GOOGLE_DISCOVERY
      );
    } catch {
      // Abaikan error revoke jaringan, tetap bersihkan token lokal
    }
  }
  await clearGoogleTokens();
}
