import type { Category } from "@budget-hub/shared";
import { getAllowedTelegramUserIds, isGoogleConfigured } from "../config/env.js";
import { getMonitoringSummary, listMasterUsers } from "../services/sheetsService.js";

export interface PendingReceipt {
  tx_date: string;
  merchant: string;
  amount: number;
  category_id: string;
  payment_method: string;
  description: string;
  recorded_by: string;
  imageBuffer: Buffer;
  mimeType: string;
  expiresAt: number;
}

export const PENDING_RECEIPT_TTL_MS = 15 * 60 * 1000;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatRp(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export function parseIndonesianAmount(raw: string): number {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!cleaned) return 0;

  const suffixMatch = cleaned.match(/^([\d.,]+)(jt|juta|rb|ribu|k)?$/);
  if (!suffixMatch) return 0;

  const numPart = suffixMatch[1];
  const suffix = suffixMatch[2];

  let multiplier = 1;
  if (suffix === "jt" || suffix === "juta") {
    multiplier = 1_000_000;
  } else if (suffix === "rb" || suffix === "ribu" || suffix === "k") {
    multiplier = 1_000;
  }

  let value: number;
  if (multiplier > 1) {
    // Format natural seperti "1.5jt" atau "1,5jt" -> desimal
    const normalized = numPart.replace(",", ".");
    value = Number(normalized);
  } else {
    // Angka biasa seperti "75.000", "75,000", atau "75000" -> strip pemisah ribuan
    const digitsOnly = numPart.replace(/[.,]/g, "");
    value = Number(digitsOnly);
  }

  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * multiplier);
}

export function renderProgressBar(pct: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  const filled = Math.round(clamped / 10);
  return "▰".repeat(filled) + "▱".repeat(10 - filled);
}

export async function resolveTelegramActor(params: {
  telegramUserId: string;
  fallbackName: string;
}): Promise<{ allowed: boolean; recordedBy: string }> {
  const envAllowed = getAllowedTelegramUserIds();
  const combinedAllowed = new Set<string>(envAllowed);
  let matchedMasterName: string | null = null;

  if (isGoogleConfigured()) {
    try {
      const masterUsers = await listMasterUsers();
      for (const u of masterUsers) {
        if (u.is_active && u.telegram_user_id) {
          combinedAllowed.add(u.telegram_user_id);
          if (u.telegram_user_id === params.telegramUserId) {
            matchedMasterName = u.name;
          }
        }
      }
    } catch {
      // Fallback ke .env whitelist jika Sheets sementara tidak terjangkau
    }
  }

  const allowed =
    combinedAllowed.size === 0 || combinedAllowed.has(params.telegramUserId);
  const recordedBy =
    matchedMasterName ?? (params.fallbackName || params.telegramUserId || "unknown");

  return { allowed, recordedBy };
}

export async function buildCategoryBudgetAlertHtml(
  fiscalYear: number,
  month: number,
  categoryId: string
): Promise<string> {
  try {
    const summary = await getMonitoringSummary({ year: fiscalYear, month });
    const item = summary.categories.find((c) => c.category_id === categoryId);
    if (!item || item.effective_budget <= 0) return "";

    if (item.status === "OVER") {
      return `\n\n🔴 <b>PERINGATAN BUDGET</b>: Pos <b>${escapeHtml(item.category_name)}</b> sudah terpakai <b>${item.utilization_pct}%</b> (Sisa: ${formatRp(item.remaining)})!`;
    }
    if (item.status === "WARNING") {
      return `\n\n🟡 <b>Waspada Budget</b>: Pos <b>${escapeHtml(item.category_name)}</b> sudah mencapai <b>${item.utilization_pct}%</b> (Sisa: ${formatRp(item.remaining)}).`;
    }
    return "";
  } catch {
    return "";
  }
}

export function renderPendingReceiptPreviewHtml(
  pending: PendingReceipt,
  categories: Category[]
): string {
  const catName =
    categories.find((c) => c.category_id === pending.category_id)?.name ??
    pending.category_id;

  return [
    "🧾 <b>Hasil Pembacaan Struk</b>",
    `• Tanggal: <code>${escapeHtml(pending.tx_date)}</code>`,
    `• Toko: ${escapeHtml(pending.merchant)}`,
    `• Total: <b>${formatRp(pending.amount)}</b>`,
    `• Kategori: <b>${escapeHtml(catName)}</b>`,
    `• Pembayaran: ${escapeHtml(pending.payment_method)}`,
    `• Catatan: ${escapeHtml(pending.description || "-")}`,
    "",
    "Simpan transaksi ini?",
  ].join("\n");
}
