import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUSINESS_CAPITAL_IN_TAG,
  BUSINESS_PRIVE_OUT_TAG,
  BusinessCashCloseSchema,
  BusinessCatalogItemSchema,
  BusinessInvoiceSchema,
  WorkspaceDirectoryEntrySchema,
  WorkspaceSchema,
  assertWorkspaceMutable,
  buildBusinessCashCloseSheetRows,
  buildBusinessCatalogSheetRows,
  buildBusinessInvoiceSheetRows,
  buildBusinessMonthlyPnLRows,
  buildBusinessReceiptHtml,
  buildBusinessReceiptNo,
  calculateBusinessInvoiceSummary,
  calculateBusinessPnL,
  calculateBusinessSaleTotals,
  calculateCashDiscrepancy,
  computeDiscountRupiah,
  formatBusinessReceiptText,
  formatQuantityMilli,
  getInvoiceRemainingAmount,
  isInvoiceOverdue,
  shouldEnqueueForWorkspace,
  validateCustomWorkspaceName,
  type Account,
  type V2Category,
  type V2Transaction,
} from "./index.js";

describe("Dynamic business workspaces & mandatory lock", () => {
  it("locks mandatory workspaces and only allows custom ones to be mutated", () => {
    assert.throws(() => assertWorkspaceMutable({ name: "Keluarga", is_mandatory: true }));
    assert.doesNotThrow(() => assertWorkspaceMutable({ name: "Usaha A", is_mandatory: false }));
  });

  it("rejects reserved / invalid custom workspace names", () => {
    assert.equal(validateCustomWorkspaceName("  Usaha   A "), "Usaha A");
    assert.throws(() => validateCustomWorkspaceName("Pribadi"));
    assert.throws(() => validateCustomWorkspaceName("keluarga"));
    assert.throws(() => validateCustomWorkspaceName("A"));
  });

  it("syncs business workspaces and personal only when dedicated sheet is configured; sqlite int flag parses to boolean", () => {
    assert.equal(shouldEnqueueForWorkspace("business"), true);
    assert.equal(shouldEnqueueForWorkspace("family"), true);
    assert.equal(shouldEnqueueForWorkspace("personal"), false);
    assert.equal(shouldEnqueueForWorkspace("personal", { personalSheetConfigured: true }), true);

    const ws = WorkspaceSchema.parse({
      id: "ws-biz-1",
      name: "Usaha A",
      type: "business",
      owner_user_id: "usr-1",
      created_at: "2026-12-22T00:00:00Z",
      updated_at: "2026-12-22T00:00:00Z",
      is_mandatory: 0,
    });
    assert.equal(ws.is_mandatory, false);
    assert.equal(WorkspaceSchema.parse({ ...ws, is_mandatory: 1 }).is_mandatory, true);
  });

  it("directory entry can never spoof a mandatory workspace type", () => {
    const base = {
      id: "ws-biz-1",
      name: "Usaha A",
      owner_user_id: "usr-1",
      created_at: "2026-12-22T00:00:00Z",
      updated_at: "2026-12-22T00:00:00Z",
    };
    assert.equal(WorkspaceDirectoryEntrySchema.safeParse({ ...base, type: "business" }).success, true);
    assert.equal(WorkspaceDirectoryEntrySchema.safeParse({ ...base, type: "family" }).success, false);
    assert.equal(WorkspaceDirectoryEntrySchema.safeParse({ ...base, type: "personal" }).success, false);
  });

  it("calculates business P&L (gross/net profit, margins) and excludes capital/prive & transfers", () => {
    const categories: V2Category[] = [
      {
        id: "ws-biz-CAT-BIZ-INC-01",
        workspace_id: "ws-biz",
        group_name: "Pendapatan Usaha",
        name: "Penjualan / Omzet",
        type: "income",
        parent_id: null,
        icon: "trending-up",
        color: null,
        is_system: true,
        is_archived: false,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
      {
        id: "ws-biz-CAT-BIZ-EXP-01",
        workspace_id: "ws-biz",
        group_name: "Biaya Pokok",
        name: "Pembelian Stok / Bahan Baku",
        type: "expense",
        parent_id: null,
        icon: "shopping-cart",
        color: null,
        is_system: true,
        is_archived: false,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
      {
        id: "ws-biz-CAT-BIZ-EXP-02",
        workspace_id: "ws-biz",
        group_name: "Biaya Operasional",
        name: "Gaji & Upah Karyawan",
        type: "expense",
        parent_id: null,
        icon: "users",
        color: null,
        is_system: true,
        is_archived: false,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
    ];

    const baseTx: Omit<V2Transaction, "id" | "type" | "category_id" | "amount" | "note"> = {
      workspace_id: "ws-biz",
      account_id: "acc-1",
      destination_account_id: null,
      savings_goal_id: null,
      transaction_date: "2026-12-10",
      merchant: "",
      payment_method: "CASH",
      payer_user_id: null,
      beneficiary_user_id: null,
      source: "manual",
      status: "posted",
      created_by_user_id: "usr-1",
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
      revision: 1,
      origin_device_id: "dev-1",
      deleted_at: null,
    };

    const transactions: V2Transaction[] = [
      { ...baseTx, id: "tx-1", type: "income", category_id: "ws-biz-CAT-BIZ-INC-01", amount: 10_000_000, note: "Omzet" },
      { ...baseTx, id: "tx-2", type: "expense", category_id: "ws-biz-CAT-BIZ-EXP-01", amount: 4_000_000, note: "Kulakan" },
      { ...baseTx, id: "tx-3", type: "expense", category_id: "ws-biz-CAT-BIZ-EXP-02", amount: 2_500_000, note: "Gaji" },
      { ...baseTx, id: "tx-4", type: "income", category_id: "ws-biz-CAT-BIZ-MODAL", amount: 5_000_000, note: `Modal awal ${BUSINESS_CAPITAL_IN_TAG}` },
      { ...baseTx, id: "tx-5", type: "expense", category_id: "ws-biz-CAT-BIZ-PRIVE", amount: 1_500_000, note: `Tarik profit ${BUSINESS_PRIVE_OUT_TAG}` },
      { ...baseTx, id: "tx-6", type: "transfer", category_id: null, destination_account_id: "acc-2", amount: 2_000_000, note: "Pindah kas" },
      { ...baseTx, id: "tx-7", type: "income", category_id: "ws-biz-CAT-BIZ-INC-01", amount: 999_000, note: "Draft", status: "draft" },
      { ...baseTx, id: "tx-8", type: "expense", category_id: "ws-biz-CAT-BIZ-CAPEX-01", amount: 6_000_000, note: "Beli mesin kasir & etalase" },
    ];

    const pnl = calculateBusinessPnL({
      transactions,
      categories,
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });

    assert.equal(pnl.revenue, 10_000_000);
    assert.equal(pnl.cogs, 4_000_000);
    assert.equal(pnl.gross_profit, 6_000_000);
    assert.equal(pnl.gross_margin_pct, 60);
    assert.equal(pnl.opex, 2_500_000);
    assert.equal(pnl.capex, 6_000_000);
    assert.equal(pnl.net_profit, 3_500_000);
    assert.equal(pnl.net_margin_pct, 35);
    assert.equal(pnl.capital_in, 5_000_000);
    assert.equal(pnl.prive_out, 1_500_000);
    assert.equal(pnl.net_equity_flow, 3_500_000);
    assert.equal(pnl.transaction_count, 4);
  });

  it("summarizes business receivables/payables, remaining amounts, and overdue status", () => {
    const baseInv = {
      workspace_id: "ws-biz",
      issue_date: "2026-12-01",
      category_id: null,
      note: "",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
      revision: 1,
      origin_device_id: "dev-1",
      deleted_at: null,
    };

    const inv1 = BusinessInvoiceSchema.parse({
      ...baseInv,
      id: "inv-1",
      kind: "receivable",
      counterparty_name: "Toko Maju",
      total_amount: 1_500_000,
      paid_amount: 500_000,
      due_date: "2026-12-15",
      status: "partial",
    });
    const inv2 = BusinessInvoiceSchema.parse({
      ...baseInv,
      id: "inv-2",
      kind: "payable",
      counterparty_name: "Supplier Beras",
      total_amount: 2_000_000,
      paid_amount: 0,
      due_date: "2026-12-28",
      status: "unpaid",
    });
    const inv3 = BusinessInvoiceSchema.parse({
      ...baseInv,
      id: "inv-3",
      kind: "receivable",
      counterparty_name: "Pak Budi",
      total_amount: 500_000,
      paid_amount: 500_000,
      due_date: "2026-12-10",
      status: "paid",
    });

    assert.equal(getInvoiceRemainingAmount(inv1), 1_000_000);
    assert.equal(isInvoiceOverdue(inv1, "2026-12-23"), true);
    assert.equal(isInvoiceOverdue(inv2, "2026-12-23"), false);
    assert.equal(isInvoiceOverdue(inv3, "2026-12-23"), false);

    const summary = calculateBusinessInvoiceSummary([inv1, inv2, inv3], "2026-12-23");
    assert.equal(summary.total_receivable_outstanding, 1_000_000);
    assert.equal(summary.total_payable_outstanding, 2_000_000);
    assert.equal(summary.overdue_receivable_count, 1);
    assert.equal(summary.overdue_payable_count, 0);
    assert.equal(summary.open_count, 2);
  });

  it("calculates cash close discrepancy statuses (matched, surplus, shortage)", () => {
    assert.deepEqual(calculateCashDiscrepancy(1_500_000, 1_500_000), {
      expected_balance: 1_500_000,
      actual_balance: 1_500_000,
      discrepancy: 0,
      status: "matched",
    });
    assert.deepEqual(calculateCashDiscrepancy(1_500_000, 1_525_000), {
      expected_balance: 1_500_000,
      actual_balance: 1_525_000,
      discrepancy: 25_000,
      status: "surplus",
    });
    assert.deepEqual(calculateCashDiscrepancy(1_500_000, 1_480_000), {
      expected_balance: 1_500_000,
      actual_balance: 1_480_000,
      discrepancy: -20_000,
      status: "shortage",
    });

    const parsed = BusinessCashCloseSchema.parse({
      id: "cc-1",
      workspace_id: "ws-biz",
      account_id: "acc-cash",
      close_date: "2026-12-23",
      expected_balance: 1_500_000,
      actual_balance: 1_480_000,
      discrepancy: -20_000,
      closed_by_user_id: "usr-1",
      created_at: "2026-12-23T15:00:00Z",
      updated_at: "2026-12-23T15:00:00Z",
    });
    assert.equal(parsed.discrepancy, -20_000);
  });

  it("formats business receipt text and escaped HTML kwitansi", () => {
    const no = buildBusinessReceiptNo("550e8400-e29b-41d4-a716-4466554499ab", "2026-12-23");
    assert.equal(no, "KW-20261223-99AB");

    const text = formatBusinessReceiptText({
      businessName: "Kedai Kopi <Maju>",
      receiptNo: no,
      transactionDate: "2026-12-23",
      kind: "income",
      counterparty: "Budi",
      categoryName: "Penjualan / Omzet",
      paymentMethod: "QRIS",
      amount: 125_000,
      note: "2x Kopi Susu",
    });
    assert.match(text, /KW-20261223-99AB/);
    assert.match(text, /Diterima dari: Budi/);
    assert.match(text, /Status: LUNAS/);

    const html = buildBusinessReceiptHtml({
      businessName: "Kedai Kopi <Maju>",
      receiptNo: no,
      transactionDate: "2026-12-23",
      kind: "income",
      counterparty: "Budi",
      categoryName: "Penjualan / Omzet",
      paymentMethod: "QRIS",
      amount: 125_000,
      note: "",
    });
    assert.match(html, /&lt;Maju&gt;/);
    assert.match(html, /LUNAS/);
  });

  it("builds business accounting sheet rows (LabaRugiBulanan, PiutangHutang, TutupKasir)", () => {
    const categories: V2Category[] = [
      {
        id: "cat-inc",
        workspace_id: "ws-biz",
        group_name: "Pendapatan Usaha",
        name: "Penjualan",
        type: "income",
        parent_id: null,
        icon: "trending-up",
        color: null,
        is_system: true,
        is_archived: false,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
      {
        id: "cat-cogs",
        workspace_id: "ws-biz",
        group_name: "Biaya Pokok",
        name: "HPP",
        type: "expense",
        parent_id: null,
        icon: "shopping-cart",
        color: null,
        is_system: true,
        is_archived: false,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
    ];
    const txs: V2Transaction[] = [
      {
        id: "tx-1",
        workspace_id: "ws-biz",
        type: "income",
        account_id: "acc-1",
        destination_account_id: null,
        category_id: "cat-inc",
        savings_goal_id: null,
        amount: 2_000_000,
        transaction_date: "2026-12-10",
        merchant: "",
        note: "",
        payment_method: "CASH",
        payer_user_id: null,
        beneficiary_user_id: null,
        source: "manual",
        status: "posted",
        created_by_user_id: "usr-1",
        created_at: "2026-12-10T00:00:00Z",
        updated_at: "2026-12-10T00:00:00Z",
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
      {
        id: "tx-2",
        workspace_id: "ws-biz",
        type: "expense",
        account_id: "acc-1",
        destination_account_id: null,
        category_id: "cat-cogs",
        savings_goal_id: null,
        amount: 800_000,
        transaction_date: "2026-12-11",
        merchant: "",
        note: "",
        payment_method: "CASH",
        payer_user_id: null,
        beneficiary_user_id: null,
        source: "manual",
        status: "posted",
        created_by_user_id: "usr-1",
        created_at: "2026-12-11T00:00:00Z",
        updated_at: "2026-12-11T00:00:00Z",
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
    ];

    const pnlRows = buildBusinessMonthlyPnLRows(txs, categories);
    assert.equal(pnlRows.length, 1);
    assert.deepEqual(pnlRows[0], ["2026-12", 2_000_000, 800_000, 1_200_000, 60, 0, 1_200_000, 60, 0, 0, 0]);

    const inv = BusinessInvoiceSchema.parse({
      id: "inv-1",
      workspace_id: "ws-biz",
      kind: "receivable",
      counterparty_name: "Toko A",
      total_amount: 500_000,
      paid_amount: 200_000,
      issue_date: "2026-12-01",
      due_date: "2026-12-30",
      status: "partial",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    });
    const invRows = buildBusinessInvoiceSheetRows([inv]);
    assert.deepEqual(invRows[0], ["inv-1", "Piutang", "Toko A", 500_000, 200_000, 300_000, "2026-12-01", "2026-12-30", "partial", ""]);

    const acc: Account = {
      id: "acc-1",
      workspace_id: "ws-biz",
      name: "Kas Laci",
      type: "cash",
      opening_balance: 0,
      is_archived: false,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
      revision: 1,
      origin_device_id: "dev-1",
      deleted_at: null,
    };
    const cc = BusinessCashCloseSchema.parse({
      id: "cc-1",
      workspace_id: "ws-biz",
      account_id: "acc-1",
      close_date: "2026-12-23",
      expected_balance: 1_200_000,
      actual_balance: 1_200_000,
      discrepancy: 0,
      closed_by_user_id: "usr-1",
      created_at: "2026-12-23T00:00:00Z",
      updated_at: "2026-12-23T00:00:00Z",
    });
    const ccRows = buildBusinessCashCloseSheetRows([cc], [acc]);
    assert.deepEqual(ccRows[0], ["cc-1", "2026-12-23", "Kas Laci", 1_200_000, 1_200_000, 0, ""]);
  });

  it("calculates itemized business sales (goods & services) with per-item and order-level discounts in integer rupiah", () => {
    assert.equal(computeDiscountRupiah(100_000, "fixed", 15_000), 15_000);
    assert.equal(computeDiscountRupiah(100_000, "fixed", 150_000), 100_000);
    assert.equal(computeDiscountRupiah(33_333, "percent", 15), 5_000);
    assert.equal(formatQuantityMilli(1500, "kg"), "1,5 kg");
    assert.equal(formatQuantityMilli(2000, "sesi"), "2 sesi");

    const calc = calculateBusinessSaleTotals({
      lines: [
        {
          catalogItemId: "cat-1",
          name: "Biji Kopi Arabika",
          itemKind: "goods",
          unitLabel: "kg",
          quantityMilli: 1500, // 1.5 kg * 120.000 = 180.000
          unitPrice: 120_000,
          discountType: "percent",
          discountValue: 10, // -18.000 => 162.000
        },
        {
          name: "Jasa Roasting Khusus",
          itemKind: "service",
          unitLabel: "sesi",
          quantityMilli: 2000, // 2 sesi * 50.000 = 100.000
          unitPrice: 50_000,
          discountType: "fixed",
          discountValue: 12_000, // -12.000 => 88.000
        },
      ],
      transactionDiscountType: "percent",
      transactionDiscountValue: 10, // 10% of (162.000 + 88.000 = 250.000) = 25.000
    });

    assert.equal(calc.gross_subtotal, 280_000);
    assert.equal(calc.item_discount_total, 30_000);
    assert.equal(calc.subtotal_after_item_discounts, 250_000);
    assert.equal(calc.transaction_discount_amount, 25_000);
    assert.equal(calc.total_discount, 55_000);
    assert.equal(calc.grand_total, 225_000);
    assert.equal(calc.lines[0]?.line_subtotal, 180_000);
    assert.equal(calc.lines[0]?.line_total, 162_000);
    assert.equal(calc.lines[1]?.item_kind, "service");
    assert.equal(calc.lines[1]?.line_total, 88_000);
  });

  it("formats rich itemized customer receipts (text & HTML) with subtotal, item/order discounts, and total bayar", () => {
    const receiptData = {
      businessName: "Bengkel & Kopi <Sejahtera>",
      receiptNo: "KW-20261224-ABCD",
      transactionDate: "2026-12-24",
      kind: "income" as const,
      counterparty: "Ibu Sari",
      categoryName: "Penjualan / Omzet",
      paymentMethod: "QRIS",
      amount: 225_000,
      note: "Garansi 7 hari",
      subtotalAmount: 280_000,
      itemDiscountTotal: 30_000,
      transactionDiscountAmount: 25_000,
      transactionDiscountLabel: "10%",
      totalDiscount: 55_000,
      items: [
        {
          name: "Oli Mesin 1L",
          itemKind: "goods" as const,
          quantityMilli: 1500,
          unitLabel: "liter",
          unitPrice: 120_000,
          lineSubtotal: 180_000,
          discountAmount: 18_000,
          lineTotal: 162_000,
        },
        {
          name: "Jasa Servis Berkala",
          itemKind: "service" as const,
          quantityMilli: 2000,
          unitLabel: "sesi",
          unitPrice: 50_000,
          lineSubtotal: 100_000,
          discountAmount: 12_000,
          lineTotal: 88_000,
        },
      ],
    };

    const text = formatBusinessReceiptText(receiptData);
    assert.match(text, /STRUK PENJUALAN/);
    assert.match(text, /Oli Mesin 1L \[Barang\]/);
    assert.match(text, /Jasa Servis Berkala \[Jasa\]/);
    assert.match(text, /Subtotal: Rp 280\.000/);
    assert.match(text, /Diskon Item: -Rp 30\.000/);
    assert.match(text, /Diskon Transaksi \(10%\): -Rp 25\.000/);
    assert.match(text, /Total Hemat: Rp 55\.000/);
    assert.match(text, /Total Bayar: \*Rp 225\.000\*/);

    const html = buildBusinessReceiptHtml(receiptData);
    assert.match(html, /&lt;Sejahtera&gt;/);
    assert.match(html, /Oli Mesin 1L/);
    assert.match(html, /Jasa Servis Berkala/);
    assert.match(html, /Total Hemat: Rp 55\.000/);
    assert.match(html, /Total Bayar/);

    const catalogItem = BusinessCatalogItemSchema.parse({
      id: "cat-item-1",
      workspace_id: "ws-biz",
      kind: "service",
      sku: "SRV-01",
      name: "Servis AC",
      unit_label: "unit",
      default_price: 75_000,
      is_active: 1,
      created_at: "2026-12-24T00:00:00Z",
      updated_at: "2026-12-24T00:00:00Z",
    });
    assert.equal(catalogItem.is_active, true);
    const catalogRows = buildBusinessCatalogSheetRows([catalogItem]);
    assert.deepEqual(catalogRows[0], [
      "cat-item-1",
      "Jasa",
      "SRV-01",
      "Servis AC",
      "unit",
      75_000,
      "TRUE",
      "2026-12-24T00:00:00Z",
    ]);
  });
});
