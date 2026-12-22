import { z } from "zod";

// ---------------------------------------------------------------------------
// Dynamic Workspaces (Usaha A, Usaha B, ...) vs Mandatory Workspaces (Pribadi, Keluarga)
// ---------------------------------------------------------------------------

export const MANDATORY_WORKSPACE_ERROR =
  "Workspace wajib (Pribadi / Keluarga) bersifat permanen dan tidak dapat diubah, diarsipkan, atau dihapus.";

export const RESERVED_WORKSPACE_NAMES = ["pribadi", "keluarga", "personal", "family"] as const;

export function assertWorkspaceMutable(ws: { name: string; is_mandatory: boolean }): void {
  if (ws.is_mandatory) {
    throw new Error(`${MANDATORY_WORKSPACE_ERROR} (${ws.name})`);
  }
}

/**
 * Validates & normalizes a custom workspace name (e.g. "Usaha A").
 * Names that collide with the reserved mandatory names are rejected.
 */
export function validateCustomWorkspaceName(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length < 2) {
    throw new Error("Nama ruang usaha minimal 2 karakter.");
  }
  if (clean.length > 60) {
    throw new Error("Nama ruang usaha maksimal 60 karakter.");
  }
  const lowered = clean.toLowerCase();
  if ((RESERVED_WORKSPACE_NAMES as readonly string[]).includes(lowered)) {
    throw new Error(`Nama "${clean}" dicadangkan untuk workspace wajib sistem.`);
  }
  return clean;
}

/**
 * Directory entry synced through the Family spreadsheet ChangeLog so other family members
 * discover business workspaces + their spreadsheet IDs. `type` is a literal 'business' so a
 * remote event can never overwrite or spoof a mandatory (personal / family) workspace.
 */
export const WorkspaceDirectoryEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(60),
  type: z.literal("business"),
  owner_user_id: z.string().min(1),
  currency_code: z.string().default("IDR"),
  timezone: z.string().default("Asia/Jakarta"),
  spreadsheet_id: z.string().nullable().default(null),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  deleted_at: z.string().nullable().default(null),
});
export type WorkspaceDirectoryEntry = z.infer<typeof WorkspaceDirectoryEntrySchema>;

/** [suffix, group, name, type, icon] */
export const DEFAULT_BUSINESS_CATEGORIES = [
  ["CAT-BIZ-INC-01", "Pendapatan Usaha", "Penjualan / Omzet", "income", "trending-up"],
  ["CAT-BIZ-INC-02", "Pendapatan Usaha", "Pendapatan Lain-lain", "income", "wallet"],
  ["CAT-BIZ-EXP-01", "Biaya Pokok", "Pembelian Stok / Bahan Baku", "expense", "shopping-cart"],
  ["CAT-BIZ-EXP-02", "Biaya Operasional", "Gaji & Upah Karyawan", "expense", "users"],
  ["CAT-BIZ-EXP-03", "Biaya Operasional", "Sewa, Listrik & Internet", "expense", "zap"],
  ["CAT-BIZ-EXP-04", "Biaya Operasional", "Transportasi & Pengiriman", "expense", "car"],
  ["CAT-BIZ-EXP-05", "Biaya Operasional", "Pemasaran & Iklan", "expense", "megaphone"],
  ["CAT-BIZ-EXP-06", "Kewajiban", "Pajak & Perizinan", "expense", "file-text"],
  ["CAT-BIZ-EXP-07", "Biaya Operasional", "Lain-lain", "expense", "tag"],
] as const;
