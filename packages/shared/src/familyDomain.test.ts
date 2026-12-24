import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PERSONAL_TO_FAMILY_CONTRIBUTION_TAG,
  SavingsGoalSchema,
  V2TransactionSchema,
  areSyncPayloadsSemanticallyEqual,
  buildOcrRecommendedNote,
  calculateAccountBalances,
  calculateCategoryBudgetProgress,
  calculateConsolidatedOverview,
  calculatePeriodCashflow,
  calculateSavingsGoalMetrics,
  computeRetryBackoffMs,
  detectSyncConflict,
  generateUuid,
  normalizeOcrPaymentMethod,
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

  it("isolates personal workspace from family sync queue and allows opt-in dedicated personal sync", () => {
    assert.equal(shouldEnqueueForWorkspace("personal"), false);
    assert.equal(shouldEnqueueForWorkspace("personal", { personalSheetConfigured: false }), false);
    assert.equal(shouldEnqueueForWorkspace("personal", { personalSheetConfigured: true }), true);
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

    // Seeded default collision across two devices (same ID, rev 1 vs base 0 -> rev 1):
    // semantically identical payloads must NOT raise false-positive conflicts
    const localSeededAcc = JSON.stringify({
      id: "ws-personal-default-acc-cash",
      workspace_id: "ws-personal-default",
      name: "Kas & Dompet Tunai",
      type: "cash",
      opening_balance: 0,
      is_archived: 0,
      created_at: "2026-12-24T12:00:00.000Z",
      updated_at: "2026-12-24T12:00:00.000Z",
      revision: 1,
      origin_device_id: "device-b",
      deleted_at: null,
    });
    const remoteSeededAcc = JSON.stringify({
      id: "ws-personal-default-acc-cash",
      workspace_id: "ws-personal-default",
      name: "Kas & Dompet Tunai",
      type: "cash",
      opening_balance: 0,
      is_archived: false,
      created_at: "2026-12-20T08:00:00.000Z",
      updated_at: "2026-12-20T08:00:00.000Z",
      revision: 1,
      origin_device_id: "device-a",
      deleted_at: null,
    });
    const remoteModifiedAcc = JSON.stringify({
      ...JSON.parse(remoteSeededAcc),
      opening_balance: 500_000,
    });

    assert.equal(areSyncPayloadsSemanticallyEqual(localSeededAcc, remoteSeededAcc), true);
    assert.equal(areSyncPayloadsSemanticallyEqual(localSeededAcc, remoteModifiedAcc), false);

    const identicalSeedNoConflict = detectSyncConflict({
      localExists: true,
      localRevision: 1,
      localHasPendingChange: false,
      localDeletedAt: null,
      remoteOperation: "upsert",
      remoteBaseRevision: 0,
      remoteRevision: 1,
      payloadsSemanticallyEqual: true,
    });
    assert.equal(identicalSeedNoConflict.isConflict, false);

    const modifiedSeedConflict = detectSyncConflict({
      localExists: true,
      localRevision: 1,
      localHasPendingChange: false,
      localDeletedAt: null,
      remoteOperation: "upsert",
      remoteBaseRevision: 0,
      remoteRevision: 1,
      payloadsSemanticallyEqual: false,
    });
    assert.equal(modifiedSeedConflict.isConflict, true);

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

  it("validates savings goal due dates, integer balances, and monthly saving metrics", () => {
    const goal = SavingsGoalSchema.parse({
      id: "goal-edu",
      workspace_id: "ws-1",
      name: "Dana Pendidikan Anak",
      target_amount: 12_000_000,
      current_amount: 3_000_000,
      target_date: "2027-06-19", // 180 days (~6 months) from 2026-12-21
      linked_account_id: null,
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
    });

    const metrics = calculateSavingsGoalMetrics(goal, "2026-12-21");
    assert.equal(metrics.progress_pct, 25);
    assert.equal(metrics.remaining_amount, 9_000_000);
    assert.equal(metrics.due_status, "on_track");
    assert.equal(metrics.days_remaining, 180);
    assert.equal(metrics.suggested_monthly_saving, 1_500_000);

    // Overdue detection
    const overdue = calculateSavingsGoalMetrics(
      { target_amount: 5_000_000, current_amount: 2_000_000, target_date: "2026-12-01" },
      "2026-12-21"
    );
    assert.equal(overdue.due_status, "overdue");
    assert.equal(overdue.days_remaining, -20);

    // Completed detection
    const completed = calculateSavingsGoalMetrics(
      { target_amount: 5_000_000, current_amount: 5_200_000, target_date: "2026-12-01" },
      "2026-12-21"
    );
    assert.equal(completed.is_completed, true);
    assert.equal(completed.due_status, "completed");
    assert.equal(completed.remaining_amount, 0);

    // Reject invalid due date format or negative balance
    assert.equal(
      SavingsGoalSchema.safeParse({
        ...goal,
        target_date: "21-12-2027",
      }).success,
      false
    );
    assert.equal(
      SavingsGoalSchema.safeParse({
        ...goal,
        current_amount: -100,
      }).success,
      false
    );
  });

  it("realizes savings budget via transfer without polluting expense cashflow", () => {
    const now = "2026-12-21T01:00:00.000Z";
    const categories: V2Category[] = [
      {
        id: "cat-saving",
        workspace_id: "ws-1",
        group_name: "Tabungan & Investasi",
        name: "Dana Darurat & Investasi",
        type: "expense",
        parent_id: null,
        icon: "piggy-bank",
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
        id: "bl-sav",
        budget_id: "bud-1",
        category_id: "cat-saving",
        amount: 3_000_000,
        notes: "",
        created_at: now,
        updated_at: now,
      },
    ];

    // Linking savings_goal_id to an expense must fail (must be a transfer)
    assert.equal(
      V2TransactionSchema.safeParse({
        id: "tx-invalid-goal-exp",
        workspace_id: "ws-1",
        type: "expense",
        account_id: "acc-main",
        category_id: "cat-saving",
        savings_goal_id: "goal-1",
        amount: 3_000_000,
        transaction_date: "2026-12-15",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }).success,
      false
    );

    // Valid savings transfer: moves account value, realizes savings budget, keeps expense = 0
    const savingsTransfer = V2TransactionSchema.parse({
      id: "tx-sav-trf",
      workspace_id: "ws-1",
      type: "transfer",
      account_id: "acc-main",
      destination_account_id: "acc-saving",
      category_id: "cat-saving",
      savings_goal_id: "goal-1",
      amount: 3_000_000,
      transaction_date: "2026-12-15",
      created_by_user_id: "usr-1",
      created_at: now,
      updated_at: now,
    });

    const cashflow = calculatePeriodCashflow([savingsTransfer], "2026-12-01", "2026-12-31");
    assert.equal(cashflow.total_expense, 0);
    assert.equal(cashflow.total_income, 0);
    assert.equal(cashflow.total_transfer_volume, 3_000_000);
    assert.equal(cashflow.total_savings_allocated, 3_000_000);

    const progress = calculateCategoryBudgetProgress({
      categories,
      budgetLines: lines,
      transactions: [savingsTransfer],
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    assert.equal(progress.total_used, 3_000_000);
    assert.equal(progress.items[0]?.is_savings_category, true);
    assert.equal(progress.items[0]?.utilization_pct, 100);
    assert.equal(progress.items[0]?.status, "SAFE"); // 100% savings achieved is green SAFE, not red OVER
  });

  it("computes consolidated Personal + Family net worth and deduplicates inter-workspace contributions", () => {
    const now = "2026-12-21T01:00:00.000Z";
    const personalAccounts: Account[] = [
      {
        id: "p-acc",
        workspace_id: "ws-personal",
        name: "BCA Pribadi",
        type: "bank",
        opening_balance: 0,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
    ];
    const familyAccounts: Account[] = [
      {
        id: "f-acc",
        workspace_id: "ws-family",
        name: "BCA Keluarga",
        type: "bank",
        opening_balance: 0,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: "dev-1",
        deleted_at: null,
      },
    ];

    const personalTxs: V2Transaction[] = [
      V2TransactionSchema.parse({
        id: "p-salary",
        workspace_id: "ws-personal",
        type: "income",
        account_id: "p-acc",
        category_id: "p-cat-inc",
        amount: 20_000_000,
        transaction_date: "2026-12-01",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
      V2TransactionSchema.parse({
        id: "p-contrib",
        workspace_id: "ws-personal",
        type: "expense",
        account_id: "p-acc",
        category_id: "p-cat-contrib",
        amount: 10_000_000,
        transaction_date: "2026-12-02",
        note: `Setoran bulanan ${PERSONAL_TO_FAMILY_CONTRIBUTION_TAG}`,
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
    ];

    const familyTxs: V2Transaction[] = [
      V2TransactionSchema.parse({
        id: "f-contrib",
        workspace_id: "ws-family",
        type: "income",
        account_id: "f-acc",
        category_id: "f-cat-inc",
        amount: 10_000_000,
        transaction_date: "2026-12-02",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
      V2TransactionSchema.parse({
        id: "f-groceries",
        workspace_id: "ws-family",
        type: "expense",
        account_id: "f-acc",
        category_id: "f-cat-food",
        amount: 6_000_000,
        transaction_date: "2026-12-10",
        created_by_user_id: "usr-1",
        created_at: now,
        updated_at: now,
      }),
    ];

    const overview = calculateConsolidatedOverview({
      personalAccounts,
      personalTransactions: personalTxs,
      familyAccounts,
      familyTransactions: familyTxs,
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });

    assert.equal(overview.personal_balance, 10_000_000);
    assert.equal(overview.family_balance, 4_000_000);
    assert.equal(overview.combined_balance, 14_000_000);
    assert.equal(overview.inter_workspace_contribution, 10_000_000);
    assert.equal(overview.consolidated_external_income, 20_000_000);
    assert.equal(overview.consolidated_external_expense, 6_000_000);
    assert.equal(overview.consolidated_net_cashflow, 14_000_000);
  });

  it("extracts OCR recommendations for category, summary note, and normalized payment method", () => {
    assert.equal(normalizeOcrPaymentMethod("TUNAI"), "CASH");
    assert.equal(normalizeOcrPaymentMethod("GoPay QRIS"), "QRIS");
    assert.equal(normalizeOcrPaymentMethod("BCA DEBIT"), "DEBIT");
    assert.equal(normalizeOcrPaymentMethod("VISA CREDIT"), "CC");
    assert.equal(normalizeOcrPaymentMethod("BI-FAST Transfer"), "TRANSFER");
    assert.equal(normalizeOcrPaymentMethod(null), null);
    assert.equal(normalizeOcrPaymentMethod("UNKNOWN"), null);

    const parsed = validateOcrDraft({
      merchant: "Alfamart Taman Malaka S",
      transactionDate: "2026-12-15",
      total: 24_500,
      paymentMethod: "TUNAI",
      suggestedCategoryId: "ws-family-default-CAT-POKOK-01",
      summaryNote: null,
      items: [
        { name: "Alfa Lgtr Mec", quantity: 1, unitPrice: 15_000, lineTotal: 15_000 },
        { name: "Pocari Swt500ml", quantity: 1, unitPrice: 9_500, lineTotal: 9_500 },
      ],
    });

    assert.equal(parsed.draft.suggestedCategoryId, "ws-family-default-CAT-POKOK-01");
    assert.equal(
      buildOcrRecommendedNote(parsed.draft),
      "Belanja Alfa Lgtr Mec dan Pocari Swt500ml"
    );
  });
});
