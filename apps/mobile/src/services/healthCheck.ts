import { FAMILY_SHEETS_V2_VERSION } from "@budget-hub/shared";
import { getValidGoogleAccessToken } from "./googleAuthMobile";
import { getIntegrationConfig } from "./integrationConfig";

export interface HealthCheckItem {
  id: "google" | "sheet" | "schema" | "drive" | "gemini";
  label: string;
  ok: boolean;
  skipped?: boolean;
  hint?: string;
}

export function summarizeHealth(items: HealthCheckItem[]): { ok: boolean; failed: number } {
  const failed = items.filter((i) => !i.ok && !i.skipped).length;
  return { ok: failed === 0, failed };
}

async function authedGet(url: string, token: string): Promise<Response> {
  return fetch(url, { headers: { Authorization: `Bearer ${token}` } });
}

export async function runHealthCheck(): Promise<HealthCheckItem[]> {
  const cfg = await getIntegrationConfig();
  const items: HealthCheckItem[] = [];

  let token = "";
  try {
    token = await getValidGoogleAccessToken();
    items.push({ id: "google", label: "Login Google aktif", ok: true });
  } catch {
    items.push({
      id: "google",
      label: "Login Google aktif",
      ok: false,
      hint: "Login atau tekan \"Izin Ulang\".",
    });
  }

  if (!token || !cfg.googleSheetId) {
    items.push({
      id: "sheet",
      label: "Spreadsheet dapat dibaca",
      ok: false,
      hint: cfg.googleSheetId ? "Login Google dahulu." : "Buat Spreadsheet atau gabung via tautan.",
    });
    items.push({ id: "schema", label: "Versi skema cocok", ok: false, skipped: true });
  } else {
    const sid = encodeURIComponent(cfg.googleSheetId);
    const sheetRes = await authedGet(
      `https://sheets.googleapis.com/v4/spreadsheets/${sid}?fields=properties.title`,
      token
    ).catch(() => null);
    items.push({
      id: "sheet",
      label: "Spreadsheet dapat dibaca",
      ok: !!sheetRes?.ok,
      hint: sheetRes?.ok ? undefined : "Minta pemilik membagikan ulang Sheet ke email Anda.",
    });

    let schemaOk = false;
    if (sheetRes?.ok) {
      const metaRes = await authedGet(
        `https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/${encodeURIComponent("_meta!A2:B10")}`,
        token
      ).catch(() => null);
      if (metaRes?.ok) {
        const data = (await metaRes.json()) as { values?: string[][] };
        const row = (data.values ?? []).find((r) => r[0] === "schema_version");
        schemaOk = !row || Number(row[1]) <= FAMILY_SHEETS_V2_VERSION;
      }
    }
    items.push({
      id: "schema",
      label: "Versi skema cocok",
      ok: schemaOk,
      skipped: !sheetRes?.ok,
      hint: schemaOk ? undefined : "Perbarui aplikasi atau inisialisasi skema.",
    });
  }

  if (!cfg.enableDriveReceiptUpload && !cfg.googleDriveFolderId) {
    items.push({ id: "drive", label: "Folder Drive dapat diakses", ok: true, skipped: true });
  } else if (!token || !cfg.googleDriveFolderId) {
    items.push({
      id: "drive",
      label: "Folder Drive dapat diakses",
      ok: false,
      hint: "Buat folder atau gabung via tautan.",
    });
  } else {
    const res = await authedGet(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cfg.googleDriveFolderId)}?fields=id&supportsAllDrives=true`,
      token
    ).catch(() => null);
    items.push({
      id: "drive",
      label: "Folder Drive dapat diakses",
      ok: !!res?.ok,
      hint: res?.ok ? undefined : "Aktifkan scope Drive penuh (Izin Ulang) atau minta share ulang.",
    });
  }

  items.push({
    id: "gemini",
    label: "Gemini API Key terisi (opsional)",
    ok: true,
    skipped: !cfg.geminiApiKey,
    hint: cfg.geminiApiKey ? undefined : "OCR struk nonaktif.",
  });

  return items;
}
