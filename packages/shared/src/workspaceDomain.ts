import { z } from "zod";
import {
  IntegerRupiahSchema,
  PositiveRupiahSchema,
  toIntegerRupiah,
  type Account,
  type BusinessCatalogItem,
  type BusinessItemKind,
  type DiscountType,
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
// Business Itemized Sale Calculation (Goods & Services + Item/Order Discounts)
// ---------------------------------------------------------------------------

export interface BusinessSaleLineInput {
  catalogItemId?: string | null;
  name: string;
  itemKind?: BusinessItemKind;
  unitLabel?: string;
  quantityMilli: number;
  unitPrice: number;
  discountType?: DiscountType | null;
  discountValue?: number | null;
}

export interface ComputedBusinessSaleLine {
  catalog_item_id: string | null;
  name: string;
  item_kind: BusinessItemKind;
  unit_label: string;
  quantity_milli: number;
  unit_price: number;
  line_subtotal: number;
  discount_type: DiscountType | null;
  discount_value: number | null;
  discount_amount: number;
  line_total: number;
}

export interface BusinessSaleCalculationResult {
  lines: ComputedBusinessSaleLine[];
  gross_subtotal: number;
  item_discount_total: number;
  subtotal_after_item_discounts: number;
  transaction_discount_type: DiscountType | null;
  transaction_discount_value: number | null;
  transaction_discount_amount: number;
  total_discount: number;
  grand_total: number;
}

/**
 * Computes integer-rupiah discount amount clamped to [0, baseAmount].
 * - `fixed`: integer rupiah value.
 * - `percent`: integer percentage 0..100 applied with Math.round.
 */
export function computeDiscountRupiah(
  baseAmount: number,
  discountType: DiscountType | null | undefined,
  discountValue: number | null | undefined
): number {
  const safeBase = Math.max(0, toIntegerRupiah(baseAmount));
  if (!discountType || discountValue === null || discountValue === undefined || safeBase === 0) {
    return 0;
  }
  const safeVal = Math.max(0, toIntegerRupiah(discountValue));
  if (safeVal === 0) return 0;

  if (discountType === "percent") {
    const clampedPct = Math.min(100, safeVal);
    return Math.min(safeBase, Math.round((safeBase * clampedPct) / 100));
  }
  return Math.min(safeBase, safeVal);
}

/**
 * Formats integer quantity_milli (1000 = 1) concisely for Indonesian receipts.
 */
export function formatQuantityMilli(
  quantityMilli: number | null | undefined,
  unitLabel?: string | null
): string {
  const qty = quantityMilli && quantityMilli > 0 ? quantityMilli / 1000 : 1;
  const qtyText = Number.isInteger(qty)
    ? String(qty)
    : qty.toLocaleString("id-ID", { maximumFractionDigits: 3 });
  const unit = unitLabel?.trim();
  return unit ? `${qtyText} ${unit}` : qtyText;
}

/**
 * Pure deterministic integer-rupiah calculator for itemized business sales
 * supporting goods & services plus both per-item and transaction-level discounts.
 */
export function calculateBusinessSaleTotals(params: {
  lines: ReadonlyArray<BusinessSaleLineInput>;
  transactionDiscountType?: DiscountType | null;
  transactionDiscountValue?: number | null;
}): BusinessSaleCalculationResult {
  let grossSubtotal = 0;
  let itemDiscountTotal = 0;
  let subtotalAfterItemDiscounts = 0;

  const computedLines: ComputedBusinessSaleLine[] = params.lines
    .filter((l) => l.name.trim().length > 0)
    .map((line) => {
      const qtyMilli = Math.max(1, Math.round(line.quantityMilli));
      const unitPrice = Math.max(0, toIntegerRupiah(line.unitPrice));
      const lineSubtotal = Math.round((qtyMilli * unitPrice) / 1000);
      const discType = line.discountType ?? null;
      const rawDiscVal =
        discType && line.discountValue !== null && line.discountValue !== undefined
          ? Math.max(0, toIntegerRupiah(line.discountValue))
          : null;
      const normalizedDiscVal =
        discType === "percent" && rawDiscVal !== null
          ? Math.min(100, rawDiscVal)
          : rawDiscVal;
      const discAmt = computeDiscountRupiah(lineSubtotal, discType, normalizedDiscVal);
      const lineTotal = Math.max(0, lineSubtotal - discAmt);

      grossSubtotal += lineSubtotal;
      itemDiscountTotal += discAmt;
      subtotalAfterItemDiscounts += lineTotal;

      return {
        catalog_item_id: line.catalogItemId ?? null,
        name: line.name.trim(),
        item_kind: line.itemKind ?? "goods",
        unit_label: line.unitLabel?.trim() || (line.itemKind === "service" ? "jasa" : "pcs"),
        quantity_milli: qtyMilli,
        unit_price: unitPrice,
        line_subtotal: lineSubtotal,
        discount_type: discAmt > 0 ? discType : null,
        discount_value: discAmt > 0 ? normalizedDiscVal : null,
        discount_amount: discAmt,
        line_total: lineTotal,
      };
    });

  const txDiscType = params.transactionDiscountType ?? null;
  const rawTxDiscVal =
    txDiscType &&
    params.transactionDiscountValue !== null &&
    params.transactionDiscountValue !== undefined
      ? Math.max(0, toIntegerRupiah(params.transactionDiscountValue))
      : null;
  const normalizedTxDiscVal =
    txDiscType === "percent" && rawTxDiscVal !== null
      ? Math.min(100, rawTxDiscVal)
      : rawTxDiscVal;
  const txDiscountAmount = computeDiscountRupiah(
    subtotalAfterItemDiscounts,
    txDiscType,
    normalizedTxDiscVal
  );
  const totalDiscount = itemDiscountTotal + txDiscountAmount;
  const grandTotal = Math.max(0, subtotalAfterItemDiscounts - txDiscountAmount);

  return {
    lines: computedLines,
    gross_subtotal: grossSubtotal,
    item_discount_total: itemDiscountTotal,
    subtotal_after_item_discounts: subtotalAfterItemDiscounts,
    transaction_discount_type: txDiscountAmount > 0 ? txDiscType : null,
    transaction_discount_value: txDiscountAmount > 0 ? normalizedTxDiscVal : null,
    transaction_discount_amount: txDiscountAmount,
    total_discount: totalDiscount,
    grand_total: grandTotal,
  };
}

// ---------------------------------------------------------------------------
// Business Payment Receipt / Kwitansi Formatting
// ---------------------------------------------------------------------------

export interface BusinessReceiptLineItem {
  name: string;
  itemKind?: BusinessItemKind;
  quantityMilli?: number | null;
  unitLabel?: string | null;
  unitPrice?: number | null;
  lineSubtotal?: number | null;
  discountAmount?: number;
  lineTotal: number;
}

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
  items?: ReadonlyArray<BusinessReceiptLineItem>;
  subtotalAmount?: number | null;
  itemDiscountTotal?: number;
  transactionDiscountAmount?: number;
  transactionDiscountLabel?: string | null;
  totalDiscount?: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatRpId(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export function buildBusinessReceiptNo(transactionId: string, transactionDate: string): string {
  const datePart = transactionDate.replace(/-/g, "").slice(0, 8) || "00000000";
  const idPart = transactionId.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "0000";
  return `KW-${datePart}-${idPart}`;
}

export function formatBusinessReceiptText(data: BusinessReceiptData): string {
  const formattedAmt = formatRpId(data.amount);
  const partyLabel = data.kind === "income" ? "Diterima dari" : "Dibayarkan ke";
  const items = data.items ?? [];
  const hasItems = items.length > 0;
  const itemDiscountSum =
    data.itemDiscountTotal ?? items.reduce((s, it) => s + Math.max(0, Math.round(it.discountAmount ?? 0)), 0);
  const txDiscountAmt = Math.max(0, Math.round(data.transactionDiscountAmount ?? 0));
  const totalDiscount = data.totalDiscount ?? itemDiscountSum + txDiscountAmt;
  const grossSubtotal =
    data.subtotalAmount ??
    (hasItems
      ? items.reduce(
          (s, it) => s + Math.round(it.lineSubtotal ?? it.lineTotal + (it.discountAmount ?? 0)),
          0
        )
      : data.amount + totalDiscount);

  const lines: string[] = [
    hasItems ? `*STRUK PENJUALAN / KWITANSI*` : `*KWITANSI / BUKTI PEMBAYARAN*`,
    `${data.businessName}`,
    `No: ${data.receiptNo}`,
    `Tanggal: ${data.transactionDate}`,
    `--------------------------------`,
    `${partyLabel}: ${data.counterparty || "-"}`,
    `Keperluan: ${data.categoryName || "-"}`,
    `Metode: ${data.paymentMethod || "CASH"}`,
  ];

  if (hasItems) {
    lines.push(`--------------------------------`);
    lines.push(`*Rincian Barang / Jasa:*`);
    items.forEach((it, idx) => {
      const kindTag = it.itemKind === "service" ? "Jasa" : "Barang";
      const qtyStr = formatQuantityMilli(it.quantityMilli, it.unitLabel);
      const unitPriceStr =
        it.unitPrice !== null && it.unitPrice !== undefined ? formatRpId(it.unitPrice) : "";
      lines.push(`${idx + 1}. ${it.name} [${kindTag}]`);
      lines.push(
        `   ${qtyStr}${unitPriceStr ? ` x ${unitPriceStr}` : ""} = ${formatRpId(it.lineTotal)}`
      );
      if ((it.discountAmount ?? 0) > 0) {
        lines.push(`   Diskon item: -${formatRpId(it.discountAmount ?? 0)}`);
      }
    });
    lines.push(`--------------------------------`);
    lines.push(`Subtotal: ${formatRpId(grossSubtotal)}`);
    if (itemDiscountSum > 0) {
      lines.push(`Diskon Item: -${formatRpId(itemDiscountSum)}`);
    }
    if (txDiscountAmt > 0) {
      const label = data.transactionDiscountLabel ? ` (${data.transactionDiscountLabel})` : "";
      lines.push(`Diskon Transaksi${label}: -${formatRpId(txDiscountAmt)}`);
    }
    if (totalDiscount > 0) {
      lines.push(`Total Hemat: ${formatRpId(totalDiscount)}`);
    }
    lines.push(`Total Bayar: *${formattedAmt}*`);
  } else {
    if (totalDiscount > 0) {
      lines.push(`Subtotal: ${formatRpId(grossSubtotal)}`);
      lines.push(`Diskon: -${formatRpId(totalDiscount)}`);
    }
    lines.push(`Nominal: *${formattedAmt}*`);
  }

  if (data.note) {
    lines.push(`Catatan: ${data.note}`);
  }
  lines.push(`--------------------------------`);
  lines.push(`Status: LUNAS`);
  return lines.join("\n");
}

export function buildBusinessReceiptHtml(data: BusinessReceiptData): string {
  const formattedAmt = formatRpId(data.amount);
  const partyLabel = data.kind === "income" ? "Diterima Dari" : "Dibayarkan Kepada";
  const items = data.items ?? [];
  const hasItems = items.length > 0;
  const itemDiscountSum =
    data.itemDiscountTotal ?? items.reduce((s, it) => s + Math.max(0, Math.round(it.discountAmount ?? 0)), 0);
  const txDiscountAmt = Math.max(0, Math.round(data.transactionDiscountAmount ?? 0));
  const totalDiscount = data.totalDiscount ?? itemDiscountSum + txDiscountAmt;
  const grossSubtotal =
    data.subtotalAmount ??
    (hasItems
      ? items.reduce(
          (s, it) => s + Math.round(it.lineSubtotal ?? it.lineTotal + (it.discountAmount ?? 0)),
          0
        )
      : data.amount + totalDiscount);

  const itemsHtml = hasItems
    ? `<div class="items">
      <div class="section-title">Rincian Barang &amp; Jasa</div>
      ${items
        .map((it) => {
          const kindBadge = it.itemKind === "service" ? "Jasa" : "Barang";
          const qtyStr = formatQuantityMilli(it.quantityMilli, it.unitLabel);
          const unitStr =
            it.unitPrice !== null && it.unitPrice !== undefined ? ` x ${formatRpId(it.unitPrice)}` : "";
          const discRow =
            (it.discountAmount ?? 0) > 0
              ? `<div class="item-disc">Diskon item: -${escapeHtml(formatRpId(it.discountAmount ?? 0))}</div>`
              : "";
          return `<div class="item-row">
            <div class="item-main">
              <div class="item-name">${escapeHtml(it.name)} <span class="kind-pill">${kindBadge}</span></div>
              <div class="item-sub">${escapeHtml(qtyStr)}${escapeHtml(unitStr)}</div>
              ${discRow}
            </div>
            <div class="item-total">${escapeHtml(formatRpId(it.lineTotal))}</div>
          </div>`;
        })
        .join("")}
    </div>`
    : "";

  const summaryRowsHtml =
    hasItems || totalDiscount > 0
      ? `<div class="summary">
          <div class="row"><span class="label">Subtotal</span><span class="val">${escapeHtml(formatRpId(grossSubtotal))}</span></div>
          ${
            itemDiscountSum > 0
              ? `<div class="row"><span class="label">Diskon Item</span><span class="val disc">-${escapeHtml(formatRpId(itemDiscountSum))}</span></div>`
              : ""
          }
          ${
            txDiscountAmt > 0
              ? `<div class="row"><span class="label">Diskon Transaksi${data.transactionDiscountLabel ? ` (${escapeHtml(data.transactionDiscountLabel)})` : ""}</span><span class="val disc">-${escapeHtml(formatRpId(txDiscountAmt))}</span></div>`
              : ""
          }
        </div>`
      : "";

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
  .row { display: flex; justify-content: space-between; margin: 7px 0; font-size: 13px; }
  .label { color: #64748b; }
  .val { font-weight: 600; text-align: right; max-width: 60%; }
  .val.disc { color: #15803d; }
  .items { margin-top: 12px; padding-top: 10px; border-top: 1px dashed #cbd5e1; }
  .section-title { font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 8px; }
  .item-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding: 6px 0; border-bottom: 1px solid #f1f5f9; }
  .item-main { flex: 1; }
  .item-name { font-size: 13px; font-weight: 600; color: #0f172a; }
  .kind-pill { font-size: 10px; font-weight: 600; color: #0f766e; background: #ccfbf1; padding: 1px 6px; border-radius: 999px; margin-left: 4px; }
  .item-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
  .item-disc { font-size: 11px; color: #15803d; margin-top: 2px; }
  .item-total { font-size: 13px; font-weight: 700; color: #0f172a; white-space: nowrap; }
  .summary { margin-top: 10px; padding-top: 8px; border-top: 1px dashed #cbd5e1; }
  .total { margin-top: 12px; padding-top: 12px; border-top: 2px solid #0f766e; display: flex; justify-content: space-between; align-items: center; }
  .total-val { font-size: 20px; font-weight: 800; color: #0f172a; }
  .savings { margin-top: 8px; background: #ecfdf5; color: #15803d; font-size: 12px; font-weight: 600; text-align: center; padding: 6px 10px; border-radius: 8px; }
  .footer { margin-top: 16px; font-size: 11px; color: #64748b; text-align: center; }
</style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="title">${hasItems ? "STRUK PENJUALAN / KWITANSI" : "BUKTI PEMBAYARAN / KWITANSI"}</div>
        <div class="biz">${escapeHtml(data.businessName)}</div>
      </div>
      <span class="badge">LUNAS</span>
    </div>
    <div class="row"><span class="label">No. Struk</span><span class="val">${escapeHtml(data.receiptNo)}</span></div>
    <div class="row"><span class="label">Tanggal</span><span class="val">${escapeHtml(data.transactionDate)}</span></div>
    <div class="row"><span class="label">${partyLabel}</span><span class="val">${escapeHtml(data.counterparty || "-")}</span></div>
    <div class="row"><span class="label">Keperluan</span><span class="val">${escapeHtml(data.categoryName || "-")}</span></div>
    <div class="row"><span class="label">Metode Bayar</span><span class="val">${escapeHtml(data.paymentMethod || "CASH")}</span></div>
    ${itemsHtml}
    ${summaryRowsHtml}
    <div class="total">
      <span class="label">${hasItems ? "Total Bayar" : "Total Nominal"}</span>
      <span class="total-val">${escapeHtml(formattedAmt)}</span>
    </div>
    ${totalDiscount > 0 ? `<div class="savings">Total Hemat: ${escapeHtml(formatRpId(totalDiscount))}</div>` : ""}
    ${data.note ? `<div class="row" style="margin-top:10px;"><span class="label">Catatan</span><span class="val">${escapeHtml(data.note)}</span></div>` : ""}
    <div class="footer">Dicatat melalui Budget-Hub Ruang Usaha</div>
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Business Accounting Google Sheets Format (LabaRugiBulanan, PiutangHutang, TutupKasir, KatalogUsaha)
// ---------------------------------------------------------------------------

export const BUSINESS_ACCOUNTING_SHEET_TABS = {
  PNL_MONTHLY: "LabaRugiBulanan",
  INVOICES: "PiutangHutang",
  CASH_CLOSES: "TutupKasir",
  CATALOG: "KatalogUsaha",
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
  KatalogUsaha: [
    "id",
    "jenis",
    "sku",
    "nama",
    "satuan",
    "harga_default",
    "aktif",
    "updated_at",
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

export function buildBusinessCatalogSheetRows(
  items: ReadonlyArray<BusinessCatalogItem>
): Array<Array<string | number>> {
  return items
    .filter((it) => !it.deleted_at)
    .map((it) => [
      it.id,
      it.kind === "service" ? "Jasa" : "Barang",
      it.sku,
      it.name,
      it.unit_label,
      it.default_price,
      it.is_active ? "TRUE" : "FALSE",
      it.updated_at,
    ]);
}
