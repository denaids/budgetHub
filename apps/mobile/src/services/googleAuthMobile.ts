import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { upsertSignedInGoogleUser } from "../db/repositories";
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

/**
 * Minimum OAuth scopes by default (`drive.file` instead of full `drive`).
 * Users joining an existing shared Drive folder created outside the app can opt into `drive` in Settings.
 */
export function buildGoogleOAuthScopes(useFullDriveScope = false): string[] {
  return [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/spreadsheets",
    useFullDriveScope
      ? "https://www.googleapis.com/auth/drive"
      : "https://www.googleapis.com/auth/drive.file",
  ];
}

export const GOOGLE_OAUTH_SCOPES = buildGoogleOAuthScopes(false);

export function getGoogleRedirectUri(): string {
  return AuthSession.makeRedirectUri({
    native: "com.family.budgethub:/oauthredirect",
  });
}

export interface GoogleUserIdentity {
  subject: string;
  email: string;
  name: string;
  picture: string | null;
}

export async function fetchGoogleUserIdentity(
  accessToken: string
): Promise<GoogleUserIdentity> {
  const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    return { subject: "", email: "", name: "", picture: null };
  }
  const data = (await res.json()) as {
    sub?: string;
    email?: string;
    name?: string;
    picture?: string;
  };
  return {
    subject: data.sub ?? "",
    email: data.email ?? "",
    name: data.name ?? data.email ?? "",
    picture: data.picture ?? null,
  };
}

export async function exchangeGoogleCodeForTokens(params: {
  code: string;
  codeVerifier: string;
  clientId: string;
  redirectUri: string;
}): Promise<{ email: string; subject: string }> {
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

  const identity = await fetchGoogleUserIdentity(tokenRes.accessToken);
  await saveIntegrationConfig({
    googleUserEmail: identity.email,
    googleUserSubject: identity.subject,
  });

  if (identity.subject) {
    await upsertSignedInGoogleUser({
      googleSubject: identity.subject,
      email: identity.email,
      displayName: identity.name,
      photoUrl: identity.picture,
    });
  }

  return { email: identity.email, subject: identity.subject };
}

export async function getValidGoogleAccessToken(): Promise<string> {
  const { accessToken, refreshToken, expiresAt } = await getGoogleTokens();
  if (!accessToken && !refreshToken) {
    throw new Error(
      "GOOGLE_AUTH_REQUIRED: Belum login akun Google. Buka menu Pengaturan untuk menghubungkan akun Google."
    );
  }

  if (accessToken && expiresAt > Date.now() + 60_000) {
    return accessToken;
  }

  if (!refreshToken) {
    throw new Error(
      "GOOGLE_AUTH_EXPIRED: Sesi izin Google telah berakhir. Silakan login ulang di menu Pengaturan."
    );
  }

  const config = await getIntegrationConfig();
  if (!config.googleClientId) {
    throw new Error("Google OAuth Client ID belum diisi di menu Pengaturan.");
  }

  try {
    const refreshed = await AuthSession.refreshAsync(
      {
        clientId: config.googleClientId,
        refreshToken,
      },
      GOOGLE_DISCOVERY
    );

    if (!refreshed.accessToken) {
      throw new Error("Access token kosong.");
    }

    await saveGoogleTokens({
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken ?? refreshToken,
      expiresInSeconds: refreshed.expiresIn ?? 3600,
    });

    return refreshed.accessToken;
  } catch {
    throw new Error(
      "GOOGLE_AUTH_EXPIRED: Akses Google kedaluwarsa atau telah dicabut. Silakan otorisasi ulang di Pengaturan."
    );
  }
}

export async function signOutGoogle(): Promise<void> {
  const { accessToken } = await getGoogleTokens();
  if (accessToken) {
    try {
      await AuthSession.revokeAsync({ token: accessToken }, GOOGLE_DISCOVERY);
    } catch {
      // Abaikan error jaringan saat revoke, tetap bersihkan kredensial lokal
    }
  }
  await clearGoogleTokens();
}
