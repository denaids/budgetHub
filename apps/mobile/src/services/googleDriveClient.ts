import { File } from "expo-file-system";
import { getValidGoogleAccessToken } from "./googleAuthMobile";
import { getIntegrationConfig, saveIntegrationConfig } from "./integrationConfig";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3/files";

const MONTH_NAMES_ID = [
  "01-Januari",
  "02-Februari",
  "03-Maret",
  "04-April",
  "05-Mei",
  "06-Juni",
  "07-Juli",
  "08-Agustus",
  "09-September",
  "10-Oktober",
  "11-November",
  "12-Desember",
];

async function findOrCreateFolderMobile(name: string, parentId?: string): Promise<string> {
  const token = await getValidGoogleAccessToken();
  const safeName = name.replace(/'/g, "\\'");
  const parentClause = parentId ? ` and '${parentId}' in parents` : "";
  const query = `mimeType='application/vnd.google-apps.folder' and name='${safeName}'${parentClause} and trashed=false`;

  const searchRes = await fetch(
    `${DRIVE_API_BASE}?q=${encodeURIComponent(query)}&fields=${encodeURIComponent("files(id, name)")}&spaces=drive`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!searchRes.ok) {
    throw new Error(`Google Drive search (${searchRes.status})`);
  }
  const searchData = (await searchRes.json()) as { files?: { id?: string; name?: string }[] };
  if (searchData.files && searchData.files.length > 0 && searchData.files[0]?.id) {
    return searchData.files[0].id;
  }

  const body: Record<string, unknown> = {
    name,
    mimeType: "application/vnd.google-apps.folder",
  };
  if (parentId) {
    body.parents = [parentId];
  }

  const createRes = await fetch(`${DRIVE_API_BASE}?fields=id`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!createRes.ok) {
    throw new Error(`Google Drive create folder (${createRes.status})`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error(`Gagal membuat folder Google Drive: ${name}`);
  }
  return created.id;
}

export async function createRootBudgetFolderMobile(
  folderName = "Budget-Hub-Family"
): Promise<string> {
  const folderId = await findOrCreateFolderMobile(folderName);
  await saveIntegrationConfig({ googleDriveFolderId: folderId });
  return folderId;
}

/**
 * Shares a Drive item (spreadsheet or folder) with a family member as writer.
 * Works with `drive.file` for items created by this app.
 */
export async function shareDriveItemWithMemberMobile(
  fileId: string,
  email: string
): Promise<void> {
  const token = await getValidGoogleAccessToken();
  const res = await fetch(
    `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "user", role: "writer", emailAddress: email.trim() }),
    }
  );
  if (!res.ok) {
    throw new Error(`Gagal membagikan akses Drive (${res.status}). Pastikan Anda pemilik file.`);
  }
}

export async function uploadReceiptEvidenceMobile(params: {
  localUri: string;
  mimeType: string;
  fileName: string;
  fiscalYear: number;
  month: number;
}): Promise<{ fileId: string; webViewLink: string }> {
  const cfg = await getIntegrationConfig();
  if (!cfg.googleDriveFolderId) {
    throw new Error(
      "Google Drive Folder ID belum diatur. Buat atau isi Folder ID di menu Pengaturan."
    );
  }

  const token = await getValidGoogleAccessToken();
  const yearFolderId = await findOrCreateFolderMobile(
    String(params.fiscalYear),
    cfg.googleDriveFolderId
  );
  const monthLabel =
    MONTH_NAMES_ID[params.month - 1] ?? String(params.month).padStart(2, "0");
  const monthFolderId = await findOrCreateFolderMobile(monthLabel, yearFolderId);

  const base64Data = await new File(params.localUri).base64();
  const boundary = `budgethub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const metadataPart = JSON.stringify({
    name: params.fileName,
    parents: [monthFolderId],
  });

  const multipartBody = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadataPart,
    `--${boundary}`,
    `Content-Type: ${params.mimeType}`,
    "Content-Transfer-Encoding: base64",
    "",
    base64Data,
    `--${boundary}--`,
  ].join("\r\n");

  const uploadRes = await fetch(
    `${DRIVE_UPLOAD_BASE}?uploadType=multipart&fields=${encodeURIComponent("id, webViewLink")}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!uploadRes.ok) {
    throw new Error(`Google Drive upload (${uploadRes.status})`);
  }

  const uploaded = (await uploadRes.json()) as { id?: string; webViewLink?: string };
  return {
    fileId: uploaded.id ?? "",
    webViewLink: uploaded.webViewLink ?? "",
  };
}

export interface DriveBackupFileItem {
  id: string;
  name: string;
  createdTime: string;
  size: number;
}

export async function uploadEncryptedBackupToDriveMobile(params: {
  fileName: string;
  encryptedJson: string;
}): Promise<{ fileId: string; name: string }> {
  const cfg = await getIntegrationConfig();
  const rootFolderId =
    cfg.googleDriveFolderId || (await createRootBudgetFolderMobile("Budget-Hub-Family"));
  const backupsFolderId = await findOrCreateFolderMobile("Backups", rootFolderId);

  const token = await getValidGoogleAccessToken();
  const boundary = `bhbak_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadataPart = JSON.stringify({
    name: params.fileName,
    parents: [backupsFolderId],
    mimeType: "application/json",
  });

  const multipartBody = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadataPart,
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    params.encryptedJson,
    `--${boundary}--`,
  ].join("\r\n");

  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}?uploadType=multipart&fields=${encodeURIComponent("id, name")}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!res.ok) {
    throw new Error(`Gagal mengunggah backup terenkripsi ke Google Drive (${res.status}).`);
  }

  const data = (await res.json()) as { id?: string; name?: string };
  return {
    fileId: data.id ?? "",
    name: data.name ?? params.fileName,
  };
}

export async function listEncryptedBackupsFromDriveMobile(): Promise<DriveBackupFileItem[]> {
  const cfg = await getIntegrationConfig();
  if (!cfg.googleDriveFolderId) return [];

  const backupsFolderId = await findOrCreateFolderMobile("Backups", cfg.googleDriveFolderId);
  const token = await getValidGoogleAccessToken();
  const query = `'${backupsFolderId}' in parents and trashed=false and name contains '.bhbak.json'`;

  const res = await fetch(
    `${DRIVE_API_BASE}?q=${encodeURIComponent(query)}&orderBy=createdTime desc&pageSize=10&fields=${encodeURIComponent("files(id, name, createdTime, size)")}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (!res.ok) {
    throw new Error(`Gagal membaca daftar backup Drive (${res.status}).`);
  }

  const data = (await res.json()) as {
    files?: Array<{ id?: string; name?: string; createdTime?: string; size?: string }>;
  };

  return (data.files ?? [])
    .filter((f) => f.id)
    .map((f) => ({
      id: f.id!,
      name: f.name ?? "backup.bhbak.json",
      createdTime: f.createdTime ?? "",
      size: Number(f.size) || 0,
    }));
}

export async function downloadEncryptedBackupFromDriveMobile(fileId: string): Promise<string> {
  const token = await getValidGoogleAccessToken();
  const res = await fetch(`${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Gagal mengunduh file backup dari Drive (${res.status}).`);
  }
  return res.text();
}

export async function getDriveReceiptImageSourceMobile(
  fileId: string
): Promise<{ uri: string; headers: Record<string, string> }> {
  const token = await getValidGoogleAccessToken();
  return {
    uri: `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?alt=media`,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  };
}
