import { Readable } from "node:stream";
import { env } from "../config/env.js";
import { getDriveClient } from "./googleAuth.js";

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

async function findOrCreateFolder(name: string, parentId: string): Promise<string> {
  const drive = getDriveClient();
  const query = `mimeType='application/vnd.google-apps.folder' and name='${name.replace(/'/g, "\\'")}' and '${parentId}' in parents and trashed=false`;
  const existing = await drive.files.list({
    q: query,
    fields: "files(id, name)",
    spaces: "drive",
  });

  if (existing.data.files && existing.data.files.length > 0 && existing.data.files[0].id) {
    return existing.data.files[0].id;
  }

  const created = await drive.files.create({
    requestBody: {
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    },
    fields: "id",
  });

  if (!created.data.id) {
    throw new Error(`Gagal membuat folder Google Drive: ${name}`);
  }
  return created.data.id;
}

export async function uploadReceiptEvidence(params: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  fiscalYear: number;
  month: number;
}): Promise<{ fileId: string; webViewLink: string }> {
  if (!env.GOOGLE_DRIVE_FOLDER_ID) {
    throw new Error("GOOGLE_DRIVE_FOLDER_ID belum diisi di file .env");
  }

  const drive = getDriveClient();
  const yearFolderId = await findOrCreateFolder(
    String(params.fiscalYear),
    env.GOOGLE_DRIVE_FOLDER_ID
  );
  const monthLabel = MONTH_NAMES_ID[params.month - 1] ?? String(params.month).padStart(2, "0");
  const monthFolderId = await findOrCreateFolder(monthLabel, yearFolderId);

  const uploaded = await drive.files.create({
    requestBody: {
      name: params.fileName,
      parents: [monthFolderId],
    },
    media: {
      mimeType: params.mimeType,
      body: Readable.from(params.buffer),
    },
    fields: "id, webViewLink",
  });

  return {
    fileId: uploaded.data.id ?? "",
    webViewLink: uploaded.data.webViewLink ?? "",
  };
}

export async function downloadReceiptEvidence(
  fileId: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const drive = getDriveClient();
  const meta = await drive.files.get({
    fileId,
    fields: "mimeType",
  });

  const mediaRes = await drive.files.get(
    { fileId, alt: "media" },
    { responseType: "arraybuffer" }
  );

  return {
    buffer: Buffer.from(mediaRes.data as ArrayBuffer),
    mimeType: meta.data.mimeType ?? "image/jpeg",
  };
}
