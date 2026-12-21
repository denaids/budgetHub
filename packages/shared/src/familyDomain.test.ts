import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  V2TransactionSchema,
  calculateAccountBalances,
  calculateCategoryBudgetProgress,
  calculatePeriodCashflow,
  computeRetryBackoffMs,
  detectSyncConflict,
  generateUuid,
  shouldEnqueueForWorkspace,
  toIntegerRupiah,
  validateOcrDraft,
  type Account,
  type BudgetLine,
  type V2Category,
  type V2Transaction,
} from "./familyDomain.js";

describe("Financial Domain Invariants", () => {
  it("generates valid RFC 4122 v4 UUIDs and enforces integer rupiah", () => {
    const id = generateUuid();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(toIntegerRupiah(125000.4), 125000);
    assert.throws(() => toIntegerRupiah(Number.NaN));

    // Reject floating point in transaction schema
    const floatRes = V2TransactionSchema.safeParse({
      id: generateUuid(),
      workspace_id: "ws-1",
      type: "expense",
      account_id: "acc-1",
      destination_account_id: null,
      category_id: "cat-1",
      amount: 12500.5,
      transaction_date: "2026-12-21",
      created_by_user_id: "usr-1",
      created_at: "2026-12-21T00:00:00.000Z",
      updated_at: "2026-12-21T00:00:00.000Z",
    });
    assert.equal(floatRes.success, false);
  });

  it("enforces transfer invariants and excludes transfers from income/expense cashflow", () => {
    const now = "2026-12-21T01:00:00.000Z";
    const accounts: Account[] = [
      {
        id: "acc-bank",
        workspace_id: "ws-1",
        name: "BCA",
        type: "bank",
        opening_balance: 5_000_000,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
      {
        id: "acc-wallet",
        workspace_id: "ws-1",
        name: "GoPay",
        type: "ewallet",
        opening_balance: 200_000,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
    ];

    // Transfer to same account must fail
    const invalidSameAcc = V2TransactionSchema.safeParse({
      id: "tx-bad",
      workspace_id: "ws-1",
      type: "transfer",
      account_id: "acc-bank",
      destination_account_id: "acc-bank",
      category_id: null,
      amount: 500_000,
      transaction_date: "2026-12-21",
      created_by_user_id: "usr-1",
      created_at: now,
      updated_at: now,
    });
    assert.equal(invalidSameAcc.success, false);

    const txs: V2Transaction[] = [
      V2TransactionSchema.parse({
        id: "tx-inc",
        workspace_id: "ws-1",
        type: "income",
        account_id: "acc-bank",
        destination_account_id: null,
        category_id: "cat-salary",
        amount: 10_000_000,
        transaction_date: "2026-12-01",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
      V2TransactionSchema.parse({
        id: "tx-trf",
        workspace_id: "ws-1",
        type: "transfer",
        account_id: "acc-bank",
        destination_account_id: "acc-wallet",
        category_id: null,
        amount: 1_000_000,
        transaction_date: "2026-12-05",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
      V2TransactionSchema.parse({
        id: "tx-exp",
        workspace_id: "ws-1",
        type: "expense",
        account_id: "acc-wallet",
        destination_account_id: null,
        category_id: "cat-food",
        amount: 350_000,
        transaction_date: "2026-12-06",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
      // OCR Draft must NOT affect balances or cashflow!
      V2TransactionSchema.parse({
        id: "tx-draft",
        workspace_id: "ws-1",
        type: "expense",
        account_id: "acc-wallet",
        destination_account_id: null,
        category_id: null,
        amount: 999_000,
        transaction_date: "2026-12-07",
        source: "ocr",
        status: "draft",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
    ];

    const balances = calculateAccountBalances(accounts, txs);
    const bankBal = balances.find((b) => b.account.id === "acc-bank")!;
    const walletBal = balances.find((b) => b.account.id === "acc-wallet")!;

    assert.equal(bankBal.current_balance, 5_000_000 + 10_000_000 - 1_000_000);
    assert.equal(walletBal.current_balance, 200_000 + 1_000_000 - 350_000);

    const cashflow = calculatePeriodCashflow(txs, "2026-12-01", "2026-12-31");
    assert.equal(cashflow.total_income, 10_000_000);
    assert.equal(cashflow.total_expense, 350_000);
    assert.equal(cashflow.net_cashflow, 9_650_000);
    assert.equal(cashflow.total_transfer_volume, 1_000_000);
  });

  it("calculates monthly category budget progress accurately", () => {
    const now = "2026-12-21T01:00:00.000Z";
    const categories: V2Category[] = [
      {
        id: "cat-food",
        workspace_id: "ws-1",
        group_name: "Pokok",
        name: "Makan",
        type: "expense",
        parent_id: null,
        icon: "utensils",
        color: null,
        is_system: true,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
    ];
    const lines: BudgetLine[] = [
      {
        id: "bl-1",
        budget_id: "bud-1",
        category_id: "cat-food",
        amount: 2_000_000,
        notes: "",
        created_at: now,
        updated_at: now,
      },
    ];
    const txs: V2Transaction[] = [
      V2TransactionSchema.parse({
        id: "tx-1",
        workspace_id: "ws-1",
        type: "expense",
        account_id: "acc-1",
        category_id: "cat-food",
        amount: 1_600_000,
        transaction_date: "2026-12-10",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
    ];

    const progress = calculateCategoryBudgetProgress({
      categories,
      budgetLines: lines,
      transactions: txs,
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    assert.equal(progress.total_budget, 2_000_000);
    assert.equal(progress.total_used, 1_600_000);
    assert.equal(progress.total_remaining, 400_000);
    assert.equal(progress.items[0]?.status, "WARNING");
  });

  it("isolates personal workspace from sync queue and detects conflicts", () => {
    assert.equal(shouldEnqueueForWorkspace("personal"), false);
    assert.equal(shouldEnqueueForWorkspace("family"), true);

    // Clean sequential update: local rev 1, remote base 1 -> rev 2
    const clean = detectSyncConflict({
      localExists: true,
      localRevision: 1,
      localHasPendingChange: false,
      localDeletedAt: null,
      remoteOperation: "upsert",
      remoteBaseRevision: 1,
      remoteRevision: 2,
    });
    assert.equal(clean.isConflict, false);

    // Divergent edit: local has pending change
    const conflictPending = detectSyncConflict({
      localExists: true,
      localRevision: 2,
      localHasPendingChange: true,
      localDeletedAt: null,
      remoteOperation: "upsert",
      remoteBaseRevision: 1,
      remoteRevision: 2,
    });
    assert.equal(conflictPending.isConflict, true);

    // Bounded backoff
    assert.ok(computeRetryBackoffMs(1, 0) >= 3000);
    assert.equal(computeRetryBackoffMs(20, 1), 300_000);
  });

  it("validates OCR draft arithmetic without silently mutating amounts", () => {
    const res = validateOcrDraft({
      merchant: "Superindo",
      transactionDate: "2026-12-20",
      currency: "IDR",
      subtotal: 100_000,
      tax: 11_000,
      discount: 0,
      total: 150_000, // intentional mismatch vs 111_000
      items: [{ name: "Beras 5kg", quantity: 1, unitPrice: 75_000, lineTotal: 75_000 }],
      paymentMethod: "QRIS",
      notes: [],
    });

    assert.equal(res.isArithmeticConsistent, false);
    assert.equal(res.draft.total, 150_000); // NOT silently overwritten!
    assert.ok(res.warnings.length >= 2);
  });
});
