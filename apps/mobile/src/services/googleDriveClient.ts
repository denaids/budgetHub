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
    throw new Error(`Google Drive search (${searchRes.status}): ${await searchRes.text()}`);
  }
  const searchData = (await searchRes.json()) as { files?: { id?: string; name?: string }[] };
  if (searchData.files && searchData.files.length > 0 && searchData.files[0].id) {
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
    throw new Error(`Google Drive create folder (${createRes.status}): ${await createRes.text()}`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error(`Gagal membuat folder Google Drive: ${name}`);
  }
  return created.id;
}

export async function createRootBudgetFolderMobile(
  folderName = "Budget-Hub-Struk"
): Promise<string> {
  const folderId = await findOrCreateFolderMobile(folderName);
  await saveIntegrationConfig({ googleDriveFolderId: folderId });
  return folderId;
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
      "Google Drive Folder ID belum diisi. Atur atau buat folder di tab Panduan -> Pengaturan Integrasi."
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
    throw new Error(`Google Drive upload (${uploadRes.status}): ${await uploadRes.text()}`);
  }

  const uploaded = (await uploadRes.json()) as { id?: string; webViewLink?: string };
  return {
    fileId: uploaded.id ?? "",
    webViewLink: uploaded.webViewLink ?? "",
  };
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
