import { z } from "zod";
import {
  IntegerRupiahSchema,
  PositiveRupiahSchema,
  type Account,
  type V2Category,
  type V2Transaction,
} from "./familyDomain.js";

// ---------------------------------------------------------------------------
// Dynamic Workspaces (Usaha A, Usaha B, ...) vs Mandatory Workspaces (Pribadi, Keluarga)
// ---------------------------------------------------------------------------

export const BUSINESS_CAPITAL_IN_TAG = "[BRIDGE:MODAL_IN]";
export const BUSINESS_PRIVE_OUT_TAG = "[BRIDGE:PRIVE_OUT]";
export const BUSINESS_EQUITY_GROUP = "Ekuitas & Modal";
export const BUSINESS_COGS_GROUP = "Biaya Pokok";
export const BUSINESS_CAPEX_GROUP = "Belanja Modal (CapEx)";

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
  ["CAT-BIZ-CAPEX-01", "Belanja Modal (CapEx)", "Pembelian Aset & Peralatan", "expense", "package"],
] as const;

// ---------------------------------------------------------------------------
// Business Profit & Loss (P&L) & Equity Flow Calculation
// ---------------------------------------------------------------------------

export interface BusinessPnLSummary {
  revenue: number;
  cogs: number;
  gross_profit: number;
  gross_margin_pct: number;
  opex: number;
  capex: number;
  net_profit: number;
  net_margin_pct: number;
  capital_in: number;
  prive_out: number;
  net_equity_flow: number;
  transaction_count: number;
}

/**
 * Computes integer-rupiah Profit & Loss (Laba Rugi) for a business workspace over [startDate, endDate].
 * - Excludes `transfer` transactions from P&L.
 * - Separates Owner Capital Injection (Modal Masuk), Owner Draw (Prive), and Capital Expenditure (CapEx) from Revenue & OPEX.
 * - Classifies expenses under group `Biaya Pokok` as COGS (HPP); `Belanja Modal (CapEx)` as CapEx; remaining operational expenses as OPEX.
 */
export function calculateBusinessPnL(params: {
  transactions: ReadonlyArray<V2Transaction>;
  categories: ReadonlyArray<V2Category>;
  startDate: string;
  endDate: string;
}): BusinessPnLSummary {
  const catById = new Map(params.categories.map((c) => [c.id, c]));

  let revenue = 0;
  let cogs = 0;
  let opex = 0;
  let capex = 0;
  let capitalIn = 0;
  let priveOut = 0;
  let transactionCount = 0;

  for (const tx of params.transactions) {
    if (tx.status !== "posted" || tx.deleted_at) continue;
    if (tx.transaction_date < params.startDate || tx.transaction_date > params.endDate) continue;
    if (tx.type === "transfer") continue;

    const cat = tx.category_id ? catById.get(tx.category_id) : undefined;
    const isEquityCat = cat?.group_name === BUSINESS_EQUITY_GROUP;

    if (tx.type === "income") {
      if (tx.note.includes(BUSINESS_CAPITAL_IN_TAG) || isEquityCat || tx.category_id?.endsWith("-CAT-BIZ-MODAL")) {
        capitalIn += tx.amount;
      } else {
        revenue += tx.amount;
        transactionCount += 1;
      }
    } else if (tx.type === "expense") {
      if (tx.note.includes(BUSINESS_PRIVE_OUT_TAG) || isEquityCat || tx.category_id?.endsWith("-CAT-BIZ-PRIVE")) {
        priveOut += tx.amount;
      } else if (cat?.group_name === BUSINESS_COGS_GROUP) {
        cogs += tx.amount;
        transactionCount += 1;
      } else if (cat?.group_name === BUSINESS_CAPEX_GROUP || tx.category_id?.endsWith("-CAT-BIZ-CAPEX-01")) {
        capex += tx.amount;
        transactionCount += 1;
      } else {
        opex += tx.amount;
        transactionCount += 1;
      }
    }
  }

  const grossProfit = revenue - cogs;
  const netProfit = grossProfit - opex;
  const grossMarginPct = revenue > 0 ? Number(((grossProfit / revenue) * 100).toFixed(1)) : 0;
  const netMarginPct = revenue > 0 ? Number(((netProfit / revenue) * 100).toFixed(1)) : 0;

  return {
    revenue,
    cogs,
    gross_profit: grossProfit,
    gross_margin_pct: grossMarginPct,
    opex,
    capex,
    net_profit: netProfit,
    net_margin_pct: netMarginPct,
    capital_in: capitalIn,
    prive_out: priveOut,
    net_equity_flow: capitalIn - priveOut,
    transaction_count: transactionCount,
  };
}

// ---------------------------------------------------------------------------
// Business Receivables (Piutang) & Payables (Hutang) — Tempo & Pelunasan
// ---------------------------------------------------------------------------

export const BusinessInvoiceKindSchema = z.enum(["receivable", "payable"]);
export type BusinessInvoiceKind = z.infer<typeof BusinessInvoiceKindSchema>;

export const BusinessInvoiceStatusSchema = z.enum(["unpaid", "partial", "paid", "cancelled"]);
export type BusinessInvoiceStatus = z.infer<typeof BusinessInvoiceStatusSchema>;

export const BusinessInvoiceSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  kind: BusinessInvoiceKindSchema,
  counterparty_name: z.string().min(1).max(120),
  total_amount: PositiveRupiahSchema,
  paid_amount: IntegerRupiahSchema.nonnegative().default(0),
  issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format jatuh tempo harus YYYY-MM-DD"),
  status: BusinessInvoiceStatusSchema.default("unpaid"),
  category_id: z.string().nullable().default(null),
  note: z.string().default(""),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  origin_device_id: z.string().default("local-device"),
  deleted_at: z.string().nullable().default(null),
});
export type BusinessInvoice = z.infer<typeof BusinessInvoiceSchema>;

export interface BusinessInvoiceSummary {
  total_receivable_outstanding: number;
  total_payable_outstanding: number;
  overdue_receivable_count: number;
  overdue_payable_count: number;
  open_count: number;
}

export function getInvoiceRemainingAmount(invoice: Pick<BusinessInvoice, "total_amount" | "paid_amount" | "status">): number {
  if (invoice.status === "paid" || invoice.status === "cancelled") return 0;
  return Math.max(0, invoice.total_amount - invoice.paid_amount);
}

export function isInvoiceOverdue(
  invoice: Pick<BusinessInvoice, "due_date" | "status" | "total_amount" | "paid_amount">,
  todayDate: string
): boolean {
  if (getInvoiceRemainingAmount(invoice) <= 0) return false;
  return invoice.due_date < todayDate;
}

export function calculateBusinessInvoiceSummary(
  invoices: ReadonlyArray<BusinessInvoice>,
  todayDate: string
): BusinessInvoiceSummary {
  let totalReceivable = 0;
  let totalPayable = 0;
  let overdueReceivable = 0;
  let overduePayable = 0;
  let openCount = 0;

  for (const inv of invoices) {
    if (inv.deleted_at) continue;
    const rem = getInvoiceRemainingAmount(inv);
    if (rem <= 0) continue;

    openCount += 1;
    const overdue = isInvoiceOverdue(inv, todayDate);
    if (inv.kind === "receivable") {
      totalReceivable += rem;
      if (overdue) overdueReceivable += 1;
    } else {
      totalPayable += rem;
      if (overdue) overduePayable += 1;
    }
  }

  return {
    total_receivable_outstanding: totalReceivable,
    total_payable_outstanding: totalPayable,
    overdue_receivable_count: overdueReceivable,
    overdue_payable_count: overduePayable,
    open_count: openCount,
  };
}

// ---------------------------------------------------------------------------
// Business Daily Cash Close & Reconciliation (Tutup Kasir Harian)
// ---------------------------------------------------------------------------

export const BusinessCashCloseSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  account_id: z.string().min(1),
  close_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
  expected_balance: IntegerRupiahSchema,
  actual_balance: IntegerRupiahSchema,
  discrepancy: IntegerRupiahSchema,
  adjustment_tx_id: z.string().nullable().default(null),
  note: z.string().default(""),
  closed_by_user_id: z.string().min(1),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  origin_device_id: z.string().default("local-device"),
  deleted_at: z.string().nullable().default(null),
});
export type BusinessCashClose = z.infer<typeof BusinessCashCloseSchema>;

export interface CashDiscrepancyResult {
  expected_balance: number;
  actual_balance: number;
  discrepancy: number;
  status: "matched" | "surplus" | "shortage";
}

export function calculateCashDiscrepancy(
  expectedBalance: number,
  actualBalance: number
): CashDiscrepancyResult {
  const expected = Math.round(expectedBalance);
  const actual = Math.round(actualBalance);
  const discrepancy = actual - expected;
  const status: CashDiscrepancyResult["status"] =
    discrepancy === 0 ? "matched" : discrepancy > 0 ? "surplus" : "shortage";
  return {
    expected_balance: expected,
    actual_balance: actual,
    discrepancy,
    status,
  };
}

// ---------------------------------------------------------------------------
// Business Payment Receipt / Kwitansi Formatting
// ---------------------------------------------------------------------------

export interface BusinessReceiptData {
  businessName: string;
  receiptNo: string;
  transactionDate: string;
  kind: "income" | "expense";
  counterparty: string;
  categoryName: string;
  paymentMethod: string;
  amount: number;
  note: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildBusinessReceiptNo(transactionId: string, transactionDate: string): string {
  const datePart = transactionDate.replace(/-/g, "").slice(0, 8) || "00000000";
  const idPart = transactionId.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "0000";
  return `KW-${datePart}-${idPart}`;
}

export function formatBusinessReceiptText(data: BusinessReceiptData): string {
  const formattedAmt = `Rp ${Math.round(data.amount).toLocaleString("id-ID")}`;
  const partyLabel = data.kind === "income" ? "Diterima dari" : "Dibayarkan ke";
  const lines = [
    `*KWITANSI / BUKTI PEMBAYARAN*`,
    `${data.businessName}`,
    `No: ${data.receiptNo}`,
    `Tanggal: ${data.transactionDate}`,
    `--------------------------------`,
    `${partyLabel}: ${data.counterparty || "-"}`,
    `Keperluan: ${data.categoryName || "-"}`,
    `Metode: ${data.paymentMethod || "CASH"}`,
    `Nominal: *${formattedAmt}*`,
    ...(data.note ? [`Catatan: ${data.note}`] : []),
    `--------------------------------`,
    `Status: LUNAS`,
  ];
  return lines.join("\n");
}

export function buildBusinessReceiptHtml(data: BusinessReceiptData): string {
  const formattedAmt = `Rp ${Math.round(data.amount).toLocaleString("id-ID")}`;
  const partyLabel = data.kind === "income" ? "Diterima Dari" : "Dibayarkan Kepada";
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Kwitansi ${escapeHtml(data.receiptNo)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; padding: 24px; }
  .card { max-width: 480px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 12px; padding: 20px; }
  .header { border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start; }
  .biz { font-size: 18px; font-weight: 700; color: #0f766e; }
  .title { font-size: 12px; font-weight: 700; color: #475569; letter-spacing: 0.5px; }
  .badge { background: #dcfce7; color: #15803d; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; }
  .row { display: flex; justify-content: space-between; margin: 8px 0; font-size: 13px; }
  .label { color: #64748b; }
  .val { font-weight: 600; text-align: right; max-width: 60%; }
  .total { margin-top: 14px; padding-top: 12px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; align-items: center; }
  .total-val { font-size: 20px; font-weight: 800; color: #0f172a; }
  .footer { margin-top: 16px; font-size: 11px; color: #64748b; text-align: center; }
</style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="title">BUKTI PEMBAYARAN / KWITANSI</div>
        <div class="biz">${escapeHtml(data.businessName)}</div>
      </div>
      <span class="badge">LUNAS</span>
    </div>
    <div class="row"><span class="label">No. Kwitansi</span><span class="val">${escapeHtml(data.receiptNo)}</span></div>
    <div class="row"><span class="label">Tanggal</span><span class="val">${escapeHtml(data.transactionDate)}</span></div>
    <div class="row"><span class="label">${partyLabel}</span><span class="val">${escapeHtml(data.counterparty || "-")}</span></div>
    <div class="row"><span class="label">Keperluan</span><span class="val">${escapeHtml(data.categoryName || "-")}</span></div>
    <div class="row"><span class="label">Metode Bayar</span><span class="val">${escapeHtml(data.paymentMethod || "CASH")}</span></div>
    ${data.note ? `<div class="row"><span class="label">Catatan</span><span class="val">${escapeHtml(data.note)}</span></div>` : ""}
    <div class="total">
      <span class="label">Total Nominal</span>
      <span class="total-val">${escapeHtml(formattedAmt)}</span>
    </div>
    <div class="footer">Dicatat melalui Budget-Hub Ruang Usaha</div>
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Business Accounting Google Sheets Format (LabaRugiBulanan, PiutangHutang, TutupKasir)
// ---------------------------------------------------------------------------

export const BUSINESS_ACCOUNTING_SHEET_TABS = {
  PNL_MONTHLY: "LabaRugiBulanan",
  INVOICES: "PiutangHutang",
  CASH_CLOSES: "TutupKasir",
} as const;

export const BUSINESS_ACCOUNTING_SHEET_HEADERS: Record<
  (typeof BUSINESS_ACCOUNTING_SHEET_TABS)[keyof typeof BUSINESS_ACCOUNTING_SHEET_TABS],
  string[]
> = {
  LabaRugiBulanan: [
    "bulan",
    "omzet",
    "hpp",
    "laba_kotor",
    "gross_margin_pct",
    "opex",
    "laba_bersih",
    "net_margin_pct",
    "setor_modal",
    "tarik_prive",
    "capex",
  ],
  PiutangHutang: [
    "id",
    "jenis",
    "pihak",
    "total",
    "terbayar",
    "sisa",
    "tanggal_terbit",
    "jatuh_tempo",
    "status",
    "catatan",
  ],
  TutupKasir: [
    "id",
    "tanggal",
    "akun",
    "saldo_sistem",
    "saldo_aktual",
    "selisih",
    "catatan",
  ],
};

export function buildBusinessMonthlyPnLRows(
  transactions: ReadonlyArray<V2Transaction>,
  categories: ReadonlyArray<V2Category>
): Array<Array<string | number>> {
  const months = new Set<string>();
  for (const tx of transactions) {
    if (tx.status !== "posted" || tx.deleted_at) continue;
    const ym = tx.transaction_date.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) {
      months.add(ym);
    }
  }

  const sortedMonths = Array.from(months).sort((a, b) => b.localeCompare(a));
  return sortedMonths.map((ym) => {
    const startDate = `${ym}-01`;
    const endDate = `${ym}-31`;
    const pnl = calculateBusinessPnL({ transactions, categories, startDate, endDate });
    return [
      ym,
      pnl.revenue,
      pnl.cogs,
      pnl.gross_profit,
      pnl.gross_margin_pct,
      pnl.opex,
      pnl.net_profit,
      pnl.net_margin_pct,
      pnl.capital_in,
      pnl.prive_out,
      pnl.capex,
    ];
  });
}

export function buildBusinessInvoiceSheetRows(
  invoices: ReadonlyArray<BusinessInvoice>
): Array<Array<string | number>> {
  return invoices
    .filter((inv) => !inv.deleted_at)
    .map((inv) => [
      inv.id,
      inv.kind === "receivable" ? "Piutang" : "Hutang",
      inv.counterparty_name,
      inv.total_amount,
      inv.paid_amount,
      getInvoiceRemainingAmount(inv),
      inv.issue_date,
      inv.due_date,
      inv.status,
      inv.note,
    ]);
}

export function buildBusinessCashCloseSheetRows(
  closes: ReadonlyArray<BusinessCashClose>,
  accounts: ReadonlyArray<Account>
): Array<Array<string | number>> {
  const accNameById = new Map(accounts.map((a) => [a.id, a.name]));
  return closes
    .filter((c) => !c.deleted_at)
    .map((c) => [
      c.id,
      c.close_date,
      accNameById.get(c.account_id) ?? c.account_id,
      c.expected_balance,
      c.actual_balance,
      c.discrepancy,
      c.note,
    ]);
}
