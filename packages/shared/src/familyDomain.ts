import { z } from "zod";

// ---------------------------------------------------------------------------
// 1. UUID & Integer Rupiah Primitives
// ---------------------------------------------------------------------------

export function generateUuid(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function toIntegerRupiah(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("Nominal rupiah harus berupa angka valid.");
  }
  const rounded = Math.round(value);
  if (!Number.isSafeInteger(rounded)) {
    throw new Error("Nominal rupiah melebihi batas integer aman.");
  }
  return rounded;
}

export const IntegerRupiahSchema = z.number().int("Nominal harus bilangan bulat (integer rupiah)");
export const PositiveRupiahSchema = IntegerRupiahSchema.positive("Nominal harus lebih dari 0");
export const NonNegativeRupiahSchema = IntegerRupiahSchema.nonnegative("Nominal tidak boleh negatif");

// ---------------------------------------------------------------------------
// 2. Multi-Workspace, Users & Accounts Schemas
// ---------------------------------------------------------------------------

export const WorkspaceTypeSchema = z.enum(["personal", "family", "business"]);
export type WorkspaceType = z.infer<typeof WorkspaceTypeSchema>;

export const WorkspaceRoleSchema = z.enum(["owner", "admin", "member", "viewer"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const WorkspaceMemberStatusSchema = z.enum(["active", "invited", "removed"]);
export type WorkspaceMemberStatus = z.infer<typeof WorkspaceMemberStatusSchema>;

export const WorkspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: WorkspaceTypeSchema,
  owner_user_id: z.string().min(1),
  currency_code: z.string().default("IDR"),
  timezone: z.string().default("Asia/Jakarta"),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.string().nullable().default(null),
  // Mandatory workspaces (Pribadi / Keluarga) are permanent & locked. SQLite stores 0/1.
  is_mandatory: z.preprocess((v) => v === true || v === 1, z.boolean()),
  revision: z.number().int().positive().default(1),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const WorkspaceMemberSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  user_id: z.string().min(1),
  display_name: z.string().default(""),
  email: z.string().default(""),
  role: WorkspaceRoleSchema.default("member"),
  status: WorkspaceMemberStatusSchema.default("active"),
  joined_at: z.string().nullable().default(null),
  created_at: z.string(),
  updated_at: z.string(),
});
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const AccountTypeSchema = z.enum(["cash", "bank", "ewallet", "other"]);
export type AccountType = z.infer<typeof AccountTypeSchema>;

export const AccountSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  name: z.string().min(1),
  type: AccountTypeSchema,
  opening_balance: IntegerRupiahSchema.default(0),
  is_archived: z.boolean().default(false),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  origin_device_id: z.string().default("local-device"),
  deleted_at: z.string().nullable().default(null),
});
export type Account = z.infer<typeof AccountSchema>;

export const DEFAULT_WORKSPACE_ACCOUNTS: ReadonlyArray<{
  suffix: string;
  name: string;
  type: AccountType;
  opening_balance: number;
}> = [
  { suffix: "cash", name: "Kas & Dompet Tunai", type: "cash", opening_balance: 0 },
  { suffix: "bank", name: "Rekening Bank Utama", type: "bank", opening_balance: 0 },
  { suffix: "ewallet", name: "E-Wallet / QRIS", type: "ewallet", opening_balance: 0 },
] as const;

// ---------------------------------------------------------------------------
// 3. Categories, Transactions, Budgets & Goals (SQLite v2)
// ---------------------------------------------------------------------------

export const V2CategoryTypeSchema = z.enum(["income", "expense"]);
export type V2CategoryType = z.infer<typeof V2CategoryTypeSchema>;

export const V2CategorySchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  group_name: z.string().default("Lainnya"),
  name: z.string().min(1),
  type: V2CategoryTypeSchema,
  parent_id: z.string().nullable().default(null),
  icon: z.string().default("tag"),
  color: z.string().nullable().default(null),
  is_system: z.boolean().default(false),
  is_archived: z.boolean().default(false),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  origin_device_id: z.string().default("local-device"),
  deleted_at: z.string().nullable().default(null),
});
export type V2Category = z.infer<typeof V2CategorySchema>;

export const V2TransactionTypeSchema = z.enum(["income", "expense", "transfer"]);
export type V2TransactionType = z.infer<typeof V2TransactionTypeSchema>;

export const V2TransactionSourceSchema = z.enum(["manual", "ocr", "import"]);
export type V2TransactionSource = z.infer<typeof V2TransactionSourceSchema>;

export const V2TransactionStatusSchema = z.enum(["posted", "draft"]);
export type V2TransactionStatus = z.infer<typeof V2TransactionStatusSchema>;

export const BusinessItemKindSchema = z.enum(["goods", "service"]);
export type BusinessItemKind = z.infer<typeof BusinessItemKindSchema>;

export const DiscountTypeSchema = z.enum(["fixed", "percent"]);
export type DiscountType = z.infer<typeof DiscountTypeSchema>;

export const BusinessCatalogItemSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  kind: BusinessItemKindSchema.default("goods"),
  sku: z.string().default(""),
  name: z.string().min(1).max(120),
  unit_label: z.string().min(1).max(24).default("pcs"),
  default_price: NonNegativeRupiahSchema.default(0),
  default_category_id: z.string().nullable().default(null),
  is_active: z.preprocess((v) => v === true || v === 1, z.boolean()).default(true),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  origin_device_id: z.string().default("local-device"),
  deleted_at: z.string().nullable().default(null),
});
export type BusinessCatalogItem = z.infer<typeof BusinessCatalogItemSchema>;

export const TransactionItemSchema = z.object({
  id: z.string().min(1),
  transaction_id: z.string().min(1),
  name: z.string().min(1),
  quantity_milli: z.number().int().positive().nullable().default(null),
  unit_price: NonNegativeRupiahSchema.nullable().default(null),
  line_total: NonNegativeRupiahSchema.nullable().default(null),
  catalog_item_id: z.string().nullable().optional(),
  item_kind: BusinessItemKindSchema.optional(),
  unit_label: z.string().optional(),
  discount_type: DiscountTypeSchema.nullable().optional(),
  discount_value: z.number().int().nonnegative().nullable().optional(),
  discount_amount: NonNegativeRupiahSchema.optional(),
  line_subtotal: NonNegativeRupiahSchema.nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type TransactionItem = z.infer<typeof TransactionItemSchema>;

export const V2TransactionBaseSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  type: V2TransactionTypeSchema,
  account_id: z.string().min(1).nullable(),
  destination_account_id: z.string().min(1).nullable().default(null),
  category_id: z.string().min(1).nullable().default(null),
  savings_goal_id: z.string().min(1).nullable().default(null),
  amount: PositiveRupiahSchema,
  subtotal_amount: NonNegativeRupiahSchema.nullable().optional(),
  discount_type: DiscountTypeSchema.nullable().optional(),
  discount_value: z.number().int().nonnegative().nullable().optional(),
  discount_amount: NonNegativeRupiahSchema.optional(),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal harus YYYY-MM-DD"),
  merchant: z.string().default(""),
  note: z.string().default(""),
  payment_method: z.string().default("CASH"),
  payer_user_id: z.string().nullable().default(null),
  beneficiary_user_id: z.string().nullable().default(null),
  source: V2TransactionSourceSchema.default("manual"),
  status: V2TransactionStatusSchema.default("posted"),
  created_by_user_id: z.string().min(1),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  origin_device_id: z.string().default("local-device"),
  deleted_at: z.string().nullable().default(null),
});

export const V2TransactionSchema = V2TransactionBaseSchema.superRefine((tx, ctx) => {
  if (!tx.account_id) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["account_id"],
      message: "Akun sumber wajib dipilih.",
    });
  }
  if (tx.type === "transfer") {
    if (!tx.destination_account_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destination_account_id"],
        message: "Akun tujuan wajib dipilih untuk transaksi transfer.",
      });
    }
    if (tx.account_id && tx.destination_account_id && tx.account_id === tx.destination_account_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destination_account_id"],
        message: "Akun asal dan akun tujuan transfer tidak boleh sama.",
      });
    }
  } else {
    if (tx.savings_goal_id !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["savings_goal_id"],
        message: "Alokasi ke Target Tabungan wajib menggunakan tipe transaksi Transfer antar akun.",
      });
    }
    if (tx.status === "posted" && !tx.category_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["category_id"],
        message: "Kategori wajib dipilih untuk transaksi pemasukan/pengeluaran yang diposting.",
      });
    }
  }
});
export type V2Transaction = z.infer<typeof V2TransactionSchema>;

export const MonthlyBudgetSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  name: z.string().min(1),
  period_type: z.literal("monthly").default("monthly"),
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  origin_device_id: z.string().default("local-device"),
  deleted_at: z.string().nullable().default(null),
});
export type MonthlyBudget = z.infer<typeof MonthlyBudgetSchema>;

export const BudgetLineSchema = z.object({
  id: z.string().min(1),
  budget_id: z.string().min(1),
  category_id: z.string().min(1),
  amount: NonNegativeRupiahSchema,
  notes: z.string().default(""),
  created_at: z.string(),
  updated_at: z.string(),
});
export type BudgetLine = z.infer<typeof BudgetLineSchema>;

export const SavingsGoalSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  name: z.string().min(1),
  target_amount: PositiveRupiahSchema,
  current_amount: NonNegativeRupiahSchema.default(0),
  target_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal jatuh tempo harus YYYY-MM-DD")
    .nullable()
    .default(null),
  linked_account_id: z.string().nullable().default(null),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.number().int().positive().default(1),
  deleted_at: z.string().nullable().default(null),
});
export type SavingsGoal = z.infer<typeof SavingsGoalSchema>;

export type SavingsGoalDueStatus =
  | "completed"
  | "no_due_date"
  | "overdue"
  | "due_soon"
  | "on_track";

export interface SavingsGoalMetrics {
  progress_pct: number;
  remaining_amount: number;
  is_completed: boolean;
  due_status: SavingsGoalDueStatus;
  days_remaining: number | null;
  suggested_monthly_saving: number | null;
}

/**
 * Computes progress, due-date status, remaining days, and integer monthly saving needed.
 */
export function calculateSavingsGoalMetrics(
  goal: Pick<SavingsGoal, "target_amount" | "current_amount" | "target_date">,
  referenceDateIso = new Date().toISOString().slice(0, 10)
): SavingsGoalMetrics {
  const current = toIntegerRupiah(Math.max(0, goal.current_amount));
  const target = toIntegerRupiah(Math.max(1, goal.target_amount));
  const remaining = Math.max(0, target - current);
  const isCompleted = current >= target;
  const progressPct = Math.min(100, Number(((current / target) * 100).toFixed(1)));

  if (!goal.target_date) {
    return {
      progress_pct: progressPct,
      remaining_amount: remaining,
      is_completed: isCompleted,
      due_status: isCompleted ? "completed" : "no_due_date",
      days_remaining: null,
      suggested_monthly_saving: null,
    };
  }

  const refMs = Date.parse(`${referenceDateIso}T00:00:00Z`);
  const dueMs = Date.parse(`${goal.target_date}T00:00:00Z`);
  const daysRemaining =
    Number.isNaN(refMs) || Number.isNaN(dueMs)
      ? null
      : Math.round((dueMs - refMs) / 86_400_000);

  if (isCompleted) {
    return {
      progress_pct: progressPct,
      remaining_amount: 0,
      is_completed: true,
      due_status: "completed",
      days_remaining: daysRemaining,
      suggested_monthly_saving: 0,
    };
  }

  const dueStatus: SavingsGoalDueStatus =
    daysRemaining === null
      ? "no_due_date"
      : daysRemaining < 0
        ? "overdue"
        : daysRemaining <= 30
          ? "due_soon"
          : "on_track";

  let suggestedMonthly: number | null = null;
  if (daysRemaining !== null) {
    if (daysRemaining <= 30) {
      suggestedMonthly = remaining;
    } else {
      const monthsLeft = Math.max(1, Math.ceil(daysRemaining / 30));
      suggestedMonthly = Math.ceil(remaining / monthsLeft);
    }
  }

  return {
    progress_pct: progressPct,
    remaining_amount: remaining,
    is_completed: false,
    due_status: dueStatus,
    days_remaining: daysRemaining,
    suggested_monthly_saving: suggestedMonthly,
  };
}

export const GoalContributionSchema = z.object({
  id: z.string().min(1),
  goal_id: z.string().min(1),
  transaction_id: z.string().nullable().default(null),
  amount: PositiveRupiahSchema,
  contribution_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  created_at: z.string(),
});
export type GoalContribution = z.infer<typeof GoalContributionSchema>;

export const ReceiptUploadStatusSchema = z.enum([
  "local_only",
  "pending_upload",
  "uploaded",
  "failed",
]);
export type ReceiptUploadStatus = z.infer<typeof ReceiptUploadStatusSchema>;

export const ReceiptRecordSchema = z.object({
  id: z.string().min(1),
  workspace_id: z.string().min(1),
  transaction_id: z.string().nullable().default(null),
  local_uri: z.string().nullable().default(null),
  drive_file_id: z.string().nullable().default(null),
  drive_file_url: z.string().nullable().default(null),
  mime_type: z.string().default("image/jpeg"),
  file_size: z.number().int().nonnegative().nullable().default(null),
  checksum: z.string().nullable().default(null),
  upload_status: ReceiptUploadStatusSchema.default("local_only"),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ReceiptRecord = z.infer<typeof ReceiptRecordSchema>;

// ---------------------------------------------------------------------------
// 4. Ledger Balance, Cashflow & Budget Calculations (Pure Functions)
// ---------------------------------------------------------------------------

export interface AccountBalanceSummary {
  account: Account;
  current_balance: number;
  total_in: number;
  total_out: number;
}

export function calculateAccountBalances(
  accounts: readonly Account[],
  transactions: readonly V2Transaction[]
): AccountBalanceSummary[] {
  const activeAccounts = accounts.filter((a) => a.deleted_at === null);
  const deltaIn = new Map<string, number>();
  const deltaOut = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.deleted_at !== null || tx.status !== "posted") continue;
    if (tx.type === "income" && tx.account_id) {
      deltaIn.set(tx.account_id, (deltaIn.get(tx.account_id) ?? 0) + tx.amount);
    } else if (tx.type === "expense" && tx.account_id) {
      deltaOut.set(tx.account_id, (deltaOut.get(tx.account_id) ?? 0) + tx.amount);
    } else if (tx.type === "transfer" && tx.account_id && tx.destination_account_id) {
      deltaOut.set(tx.account_id, (deltaOut.get(tx.account_id) ?? 0) + tx.amount);
      deltaIn.set(
        tx.destination_account_id,
        (deltaIn.get(tx.destination_account_id) ?? 0) + tx.amount
      );
    }
  }

  return activeAccounts.map((account) => {
    const totalIn = deltaIn.get(account.id) ?? 0;
    const totalOut = deltaOut.get(account.id) ?? 0;
    return {
      account,
      total_in: totalIn,
      total_out: totalOut,
      current_balance: account.opening_balance + totalIn - totalOut,
    };
  });
}

export interface PeriodCashflowSummary {
  total_income: number;
  total_expense: number;
  net_cashflow: number;
  total_transfer_volume: number;
  total_savings_allocated: number;
}

export function calculatePeriodCashflow(
  transactions: readonly V2Transaction[],
  startDate?: string,
  endDate?: string
): PeriodCashflowSummary {
  let totalIncome = 0;
  let totalExpense = 0;
  let totalTransferVolume = 0;
  let totalSavingsAllocated = 0;

  for (const tx of transactions) {
    if (tx.deleted_at !== null || tx.status !== "posted") continue;
    if (startDate && tx.transaction_date < startDate) continue;
    if (endDate && tx.transaction_date > endDate) continue;

    if (tx.type === "income") {
      totalIncome += tx.amount;
    } else if (tx.type === "expense") {
      totalExpense += tx.amount;
    } else if (tx.type === "transfer") {
      totalTransferVolume += tx.amount;
      if (tx.savings_goal_id !== null || tx.category_id !== null) {
        totalSavingsAllocated += tx.amount;
      }
    }
  }

  return {
    total_income: totalIncome,
    total_expense: totalExpense,
    net_cashflow: totalIncome - totalExpense,
    total_transfer_volume: totalTransferVolume,
    total_savings_allocated: totalSavingsAllocated,
  };
}

export const PERSONAL_TO_FAMILY_CONTRIBUTION_TAG = "[BRIDGE:CONTRIBUTION]";
export const PERSONAL_TO_FAMILY_SHARED_TAG = "[BRIDGE:SHARED]";

export interface ConsolidatedLocalOverview {
  personal_balance: number;
  family_balance: number;
  combined_balance: number;
  inter_workspace_contribution: number;
  consolidated_external_income: number;
  consolidated_external_expense: number;
  consolidated_net_cashflow: number;
}

/**
 * Computes device-local consolidated net worth & deduplicated household cashflow
 * across Personal and Family workspaces without leaking any Personal records to sync.
 */
export function calculateConsolidatedOverview(params: {
  personalAccounts: readonly Account[];
  personalTransactions: readonly V2Transaction[];
  familyAccounts: readonly Account[];
  familyTransactions: readonly V2Transaction[];
  startDate?: string;
  endDate?: string;
}): ConsolidatedLocalOverview {
  const personalBalances = calculateAccountBalances(
    params.personalAccounts,
    params.personalTransactions
  );
  const familyBalances = calculateAccountBalances(
    params.familyAccounts,
    params.familyTransactions
  );

  const personalBalance = personalBalances.reduce((s, a) => s + a.current_balance, 0);
  const familyBalance = familyBalances.reduce((s, a) => s + a.current_balance, 0);

  const personalCf = calculatePeriodCashflow(
    params.personalTransactions,
    params.startDate,
    params.endDate
  );
  const familyCf = calculatePeriodCashflow(
    params.familyTransactions,
    params.startDate,
    params.endDate
  );

  // Deduplicate internal Personal -> Family contributions so household income/expense is never double-counted
  let internalContribution = 0;
  for (const tx of params.personalTransactions) {
    if (tx.deleted_at !== null || tx.status !== "posted" || tx.type !== "expense") continue;
    if (params.startDate && tx.transaction_date < params.startDate) continue;
    if (params.endDate && tx.transaction_date > params.endDate) continue;
    if (tx.note.includes(PERSONAL_TO_FAMILY_CONTRIBUTION_TAG)) {
      internalContribution += tx.amount;
    }
  }

  const externalIncome = Math.max(
    0,
    personalCf.total_income + familyCf.total_income - internalContribution
  );
  const externalExpense = Math.max(
    0,
    personalCf.total_expense + familyCf.total_expense - internalContribution
  );

  return {
    personal_balance: personalBalance,
    family_balance: familyBalance,
    combined_balance: personalBalance + familyBalance,
    inter_workspace_contribution: internalContribution,
    consolidated_external_income: externalIncome,
    consolidated_external_expense: externalExpense,
    consolidated_net_cashflow: externalIncome - externalExpense,
  };
}

export function isSavingsBudgetCategory(
  cat: Pick<V2Category, "group_name" | "name">
): boolean {
  const combined = `${cat.group_name} ${cat.name}`.toLowerCase();
  return (
    combined.includes("tabungan") ||
    combined.includes("investasi") ||
    combined.includes("dana darurat") ||
    combined.includes("saving")
  );
}

export interface CategoryBudgetProgressItem {
  category_id: string;
  category_name: string;
  group_name: string;
  is_savings_category: boolean;
  budget_amount: number;
  used_amount: number;
  remaining_amount: number;
  utilization_pct: number;
  status: "SAFE" | "WARNING" | "OVER";
}

export function calculateCategoryBudgetProgress(params: {
  categories: readonly V2Category[];
  budgetLines: readonly BudgetLine[];
  transactions: readonly V2Transaction[];
  startDate: string;
  endDate: string;
}): {
  total_budget: number;
  total_used: number;
  total_remaining: number;
  overall_pct: number;
  items: CategoryBudgetProgressItem[];
} {
  const expenseCats = params.categories.filter(
    (c) => c.deleted_at === null && !c.is_archived && c.type === "expense"
  );
  const budgetByCat = new Map(params.budgetLines.map((l) => [l.category_id, l.amount]));
  const spentByCat = new Map<string, number>();

  for (const tx of params.transactions) {
    if (
      tx.deleted_at !== null ||
      tx.status !== "posted" ||
      !tx.category_id ||
      (tx.type !== "expense" && tx.type !== "transfer")
    ) {
      continue;
    }
    if (tx.transaction_date < params.startDate || tx.transaction_date > params.endDate) {
      continue;
    }
    spentByCat.set(tx.category_id, (spentByCat.get(tx.category_id) ?? 0) + tx.amount);
  }

  let totalBudget = 0;
  let totalUsed = 0;

  const items: CategoryBudgetProgressItem[] = expenseCats
    .map((cat) => {
      const isSavings = isSavingsBudgetCategory(cat);
      const budgetAmount = budgetByCat.get(cat.id) ?? 0;
      const usedAmount = spentByCat.get(cat.id) ?? 0;
      const remainingAmount = budgetAmount - usedAmount;
      const pct =
        budgetAmount > 0
          ? Number(((usedAmount / budgetAmount) * 100).toFixed(2))
          : usedAmount > 0
            ? 100
            : 0;
      const status: CategoryBudgetProgressItem["status"] = isSavings
        ? "SAFE"
        : pct > 95
          ? "OVER"
          : pct >= 75
            ? "WARNING"
            : "SAFE";

      totalBudget += budgetAmount;
      totalUsed += usedAmount;

      return {
        category_id: cat.id,
        category_name: cat.name,
        group_name: cat.group_name,
        is_savings_category: isSavings,
        budget_amount: budgetAmount,
        used_amount: usedAmount,
        remaining_amount: remainingAmount,
        utilization_pct: pct,
        status,
      };
    })
    .sort((a, b) => b.utilization_pct - a.utilization_pct || b.used_amount - a.used_amount);

  const overallPct =
    totalBudget > 0 ? Number(((totalUsed / totalBudget) * 100).toFixed(2)) : 0;

  return {
    total_budget: totalBudget,
    total_used: totalUsed,
    total_remaining: totalBudget - totalUsed,
    overall_pct: overallPct,
    items,
  };
}

// ---------------------------------------------------------------------------
// 5. Family Sheets v2 Tabs, Sync Envelope & Conflict Protocol
// ---------------------------------------------------------------------------

export const FAMILY_SHEETS_V2_VERSION = 2;

export const FAMILY_SHEET_V2_TABS = {
  META: "_meta",
  MEMBERS: "Members",
  ACCOUNTS: "Accounts",
  CATEGORIES: "Categories",
  TRANSACTIONS: "Transactions",
  TRANSACTION_ITEMS: "TransactionItems",
  BUDGETS: "Budgets",
  BUDGET_LINES: "BudgetLines",
  SAVINGS_GOALS: "SavingsGoals",
  CHANGE_LOG: "ChangeLog",
  WORKSPACES: "Workspaces",
} as const;

export const FAMILY_SHEET_V2_HEADERS: Record<
  (typeof FAMILY_SHEET_V2_TABS)[keyof typeof FAMILY_SHEET_V2_TABS],
  string[]
> = {
  _meta: ["key", "value", "updated_at"],
  Members: [
    "id",
    "workspace_id",
    "user_id",
    "display_name",
    "email",
    "role",
    "status",
    "joined_at",
    "updated_at",
  ],
  Accounts: [
    "id",
    "workspace_id",
    "name",
    "type",
    "opening_balance",
    "is_archived",
    "revision",
    "updated_at",
    "deleted_at",
  ],
  Categories: [
    "id",
    "workspace_id",
    "group_name",
    "name",
    "type",
    "parent_id",
    "icon",
    "color",
    "is_system",
    "is_archived",
    "revision",
    "updated_at",
    "deleted_at",
  ],
  Transactions: [
    "id",
    "workspace_id",
    "type",
    "account_id",
    "destination_account_id",
    "category_id",
    "amount",
    "transaction_date",
    "merchant",
    "note",
    "payment_method",
    "payer_user_id",
    "beneficiary_user_id",
    "source",
    "status",
    "created_by_user_id",
    "revision",
    "origin_device_id",
    "created_at",
    "updated_at",
    "deleted_at",
    "savings_goal_id",
    "subtotal_amount",
    "discount_type",
    "discount_value",
    "discount_amount",
  ],
  TransactionItems: [
    "id",
    "transaction_id",
    "name",
    "quantity_milli",
    "unit_price",
    "line_total",
    "updated_at",
    "catalog_item_id",
    "item_kind",
    "unit_label",
    "discount_type",
    "discount_value",
    "discount_amount",
    "line_subtotal",
  ],
  Budgets: [
    "id",
    "workspace_id",
    "name",
    "period_type",
    "period_start",
    "period_end",
    "revision",
    "updated_at",
    "deleted_at",
  ],
  BudgetLines: ["id", "budget_id", "category_id", "amount", "notes", "updated_at"],
  SavingsGoals: [
    "id",
    "workspace_id",
    "name",
    "target_amount",
    "current_amount",
    "target_date",
    "linked_account_id",
    "revision",
    "updated_at",
    "deleted_at",
  ],
  Workspaces: [
    "id",
    "name",
    "type",
    "spreadsheet_id",
    "currency_code",
    "timezone",
    "is_mandatory",
    "revision",
    "updated_at",
    "deleted_at",
  ],
  ChangeLog: [
    "event_id",
    "workspace_id",
    "entity_type",
    "entity_id",
    "operation",
    "revision",
    "base_revision",
    "origin_device_id",
    "actor_user_id",
    "occurred_at",
    "schema_version",
    "payload_json",
  ],
};

export const SyncEntityTypeSchema = z.enum([
  "account",
  "category",
  "transaction",
  "budget",
  "budget_line",
  "savings_goal",
  "workspace",
  "business_catalog_item",
]);
export type SyncEntityType = z.infer<typeof SyncEntityTypeSchema>;

export const SyncEventOperationSchema = z.enum(["upsert", "delete"]);
export type SyncEventOperation = z.infer<typeof SyncEventOperationSchema>;

export const SyncEventEnvelopeSchema = z.object({
  eventId: z.string().min(1),
  workspaceId: z.string().min(1),
  entityType: SyncEntityTypeSchema,
  entityId: z.string().min(1),
  operation: SyncEventOperationSchema,
  revision: z.number().int().positive(),
  baseRevision: z.number().int().nonnegative(),
  originDeviceId: z.string().min(1),
  actorUserId: z.string().min(1),
  occurredAt: z.string(),
  schemaVersion: z.number().int().positive(),
  payloadJson: z.string().min(2),
});
export type SyncEventEnvelope = z.infer<typeof SyncEventEnvelopeSchema>;

export const SyncConflictResolutionSchema = z.enum([
  "keep_local",
  "accept_remote",
  "merged",
]);
export type SyncConflictResolution = z.infer<typeof SyncConflictResolutionSchema>;

export interface SyncConflictRecord {
  id: string;
  workspace_id: string;
  entity_type: SyncEntityType;
  entity_id: string;
  base_revision: number;
  local_revision: number;
  remote_revision: number;
  local_payload_json: string;
  remote_payload_json: string;
  detected_at: string;
  resolution: SyncConflictResolution | null;
  resolved_at: string | null;
}

/**
 * Invariant guard: Personal workspace changes MUST NEVER enter the Family sync queue.
 * Personal workspace only enters its own sync queue when explicitly bound to a dedicated
 * Personal Google Spreadsheet (separate from the Family spreadsheet).
 */
export function shouldEnqueueForWorkspace(
  workspaceType: WorkspaceType,
  options?: { personalSheetConfigured?: boolean }
): boolean {
  if (workspaceType === "personal") {
    return Boolean(options?.personalSheetConfigured);
  }
  return true;
}

const SYNC_NON_BUSINESS_KEYS = new Set([
  "created_at",
  "updated_at",
  "origin_device_id",
  "revision",
  "actor_user_id",
]);

const SYNC_BOOLEAN_KEYS = new Set([
  "is_archived",
  "is_system",
  "is_active",
  "is_mandatory",
]);

function normalizeSyncValue(key: string, value: unknown): unknown {
  if (SYNC_BOOLEAN_KEYS.has(key)) {
    if (value === 1 || value === true) return true;
    if (value === 0 || value === false) return false;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeSyncValue("", item));
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      if (SYNC_NON_BUSINESS_KEYS.has(k)) continue;
      const v = obj[k];
      if (v === undefined) continue;
      normalized[k] = normalizeSyncValue(k, v);
    }
    return normalized;
  }
  return value;
}

/**
 * Compares two sync payloads ignoring sync metadata (`created_at`, `updated_at`,
 * `origin_device_id`, `revision`, `actor_user_id`) and SQLite 0/1 vs boolean differences.
 * Used to avoid false-positive conflicts on identical seeded defaults across devices.
 */
export function areSyncPayloadsSemanticallyEqual(
  localJson: string,
  remoteJson: string
): boolean {
  try {
    const localParsed = JSON.parse(localJson);
    const remoteParsed = JSON.parse(remoteJson);
    if (
      !localParsed ||
      !remoteParsed ||
      typeof localParsed !== "object" ||
      typeof remoteParsed !== "object" ||
      Array.isArray(localParsed) ||
      Array.isArray(remoteParsed)
    ) {
      return false;
    }
    return (
      JSON.stringify(normalizeSyncValue("", localParsed)) ===
      JSON.stringify(normalizeSyncValue("", remoteParsed))
    );
  } catch {
    return false;
  }
}

export function detectSyncConflict(params: {
  localExists: boolean;
  localRevision: number;
  localHasPendingChange: boolean;
  localDeletedAt: string | null;
  remoteOperation: SyncEventOperation;
  remoteBaseRevision: number;
  remoteRevision: number;
  payloadsSemanticallyEqual?: boolean;
}): { isConflict: boolean; reason: string | null } {
  if (!params.localExists) {
    return { isConflict: false, reason: null };
  }

  const localIsDeleted = params.localDeletedAt !== null;
  const remoteIsDelete = params.remoteOperation === "delete";
  if (params.payloadsSemanticallyEqual && localIsDeleted === remoteIsDelete) {
    return { isConflict: false, reason: null };
  }

  if (params.localHasPendingChange) {
    return {
      isConflict: true,
      reason: "Perubahan lokal belum tersinkron bertabrakan dengan pembaruan dari perangkat lain.",
    };
  }

  if (params.localDeletedAt !== null && params.remoteOperation === "upsert") {
    return {
      isConflict: true,
      reason: "Data telah dihapus di perangkat ini namun diperbarui di perangkat lain.",
    };
  }

  if (params.localDeletedAt === null && params.remoteOperation === "delete" && params.remoteBaseRevision < params.localRevision) {
    return {
      isConflict: true,
      reason: "Data dihapus di perangkat lain dari revisi lama sementara perangkat ini memiliki revisi lebih baru.",
    };
  }

  if (params.remoteBaseRevision !== params.localRevision && params.remoteRevision <= params.localRevision) {
    return {
      isConflict: true,
      reason: `Revisi bercabang (lokal v${params.localRevision} vs remote base v${params.remoteBaseRevision} -> v${params.remoteRevision}).`,
    };
  }

  return { isConflict: false, reason: null };
}

export function computeRetryBackoffMs(attemptCount: number, randomValue = 0.5): number {
  const safeAttempt = Math.max(1, Math.min(10, Math.floor(attemptCount)));
  const baseMs = Math.pow(2, safeAttempt) * 1500;
  const jitterMs = Math.round(randomValue * 1000);
  return Math.min(300_000, baseMs + jitterMs);
}

// ---------------------------------------------------------------------------
// 6. Gemini OCR v2 Draft Schema & Local Arithmetic Validator
// ---------------------------------------------------------------------------

const MAX_REASONABLE_RECEIPT_IDR = 10_000_000_000; // Rp 10 Miliar

export const OcrDraftItemSchema = z.object({
  name: z.string().min(1),
  quantity: z.number().positive().nullable().default(null),
  unitPrice: NonNegativeRupiahSchema.max(MAX_REASONABLE_RECEIPT_IDR).nullable().default(null),
  lineTotal: NonNegativeRupiahSchema.max(MAX_REASONABLE_RECEIPT_IDR).nullable().default(null),
});
export type OcrDraftItem = z.infer<typeof OcrDraftItemSchema>;

export const OcrReceiptDraftSchema = z.object({
  merchant: z.string().nullable().default(null),
  transactionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal harus YYYY-MM-DD")
    .nullable()
    .default(null),
  currency: z.string().default("IDR"),
  subtotal: NonNegativeRupiahSchema.max(MAX_REASONABLE_RECEIPT_IDR).nullable().default(null),
  tax: NonNegativeRupiahSchema.max(MAX_REASONABLE_RECEIPT_IDR).nullable().default(null),
  discount: NonNegativeRupiahSchema.max(MAX_REASONABLE_RECEIPT_IDR).nullable().default(null),
  total: PositiveRupiahSchema.max(MAX_REASONABLE_RECEIPT_IDR).nullable().default(null),
  items: z.array(OcrDraftItemSchema).default([]),
  paymentMethod: z.string().nullable().default(null),
  suggestedCategoryId: z.string().nullable().default(null),
  summaryNote: z.string().nullable().default(null),
  notes: z.array(z.string()).default([]),
});
export type OcrReceiptDraft = z.infer<typeof OcrReceiptDraftSchema>;

export type NormalizedPaymentMethod = "CASH" | "QRIS" | "DEBIT" | "TRANSFER" | "CC";

/**
 * Maps raw payment method text printed on Indonesian receipts to a standard payment chip,
 * or returns null when the receipt does not specify payment method information.
 */
export function normalizeOcrPaymentMethod(
  raw: string | null | undefined
): NormalizedPaymentMethod | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (!upper || upper === "NULL" || upper === "UNKNOWN" || upper === "-") {
    return null;
  }
  if (
    upper.includes("QRIS") ||
    upper.includes("GOPAY") ||
    upper.includes("OVO") ||
    upper.includes("DANA") ||
    upper.includes("SHOPEEPAY") ||
    upper.includes("LINKAJA") ||
    upper.includes("EWALLET") ||
    upper.includes("E-WALLET")
  ) {
    return "QRIS";
  }
  if (
    upper === "CC" ||
    upper.includes("KREDIT") ||
    upper.includes("CREDIT") ||
    upper.includes("VISA") ||
    upper.includes("MASTERCARD") ||
    upper.includes("JCB") ||
    upper.includes("AMEX")
  ) {
    return "CC";
  }
  if (
    upper.includes("DEBIT") ||
    upper.includes("FLAZZ") ||
    upper.includes("EMONEY") ||
    upper.includes("E-MONEY") ||
    upper.includes("BRIZZI") ||
    upper.includes("EDC")
  ) {
    return "DEBIT";
  }
  if (
    upper.includes("TRANSFER") ||
    upper.includes("BI-FAST") ||
    upper.includes("BIFAST") ||
    upper.includes("VIRTUAL ACCOUNT") ||
    upper === "VA" ||
    upper.includes("MBANKING") ||
    upper.includes("M-BANKING")
  ) {
    return "TRANSFER";
  }
  if (upper.includes("CASH") || upper.includes("TUNAI")) {
    return "CASH";
  }
  return null;
}

/**
 * Builds a concise Bahasa Indonesia note recommendation from OCR summaryNote or extracted items.
 */
export function buildOcrRecommendedNote(
  draft: Pick<OcrReceiptDraft, "summaryNote" | "items">
): string {
  if (draft.summaryNote && draft.summaryNote.trim()) {
    return draft.summaryNote.trim();
  }
  const names = draft.items.map((it) => it.name.trim()).filter(Boolean);
  if (names.length === 0) return "";
  if (names.length === 1) return `Belanja ${names[0]}`;
  if (names.length === 2) return `Belanja ${names[0]} dan ${names[1]}`;
  const head = names.slice(0, 2).join(", ");
  return `Belanja ${head} (+${names.length - 2} item lainnya)`;
}

export interface ValidatedOcrDraftResult {
  draft: OcrReceiptDraft;
  warnings: string[];
  missingFields: string[];
  isArithmeticConsistent: boolean;
}

/**
 * Validates untrusted Gemini JSON output without silently adjusting financial amounts.
 */
export function validateOcrDraft(rawInput: unknown): ValidatedOcrDraftResult {
  const draft = OcrReceiptDraftSchema.parse(rawInput);
  const warnings: string[] = [];
  const missingFields: string[] = [];
  let isArithmeticConsistent = true;

  if (!draft.merchant || !draft.merchant.trim()) {
    missingFields.push("merchant");
  }
  if (!draft.transactionDate) {
    missingFields.push("transactionDate");
  }
  if (draft.total === null) {
    missingFields.push("total");
  }

  const itemsWithTotal = draft.items.filter((it) => it.lineTotal !== null);
  if (itemsWithTotal.length > 0) {
    const sumLines = itemsWithTotal.reduce((acc, it) => acc + (it.lineTotal ?? 0), 0);
    if (draft.subtotal !== null && Math.abs(sumLines - draft.subtotal) > 100) {
      isArithmeticConsistent = false;
      warnings.push(
        `Jumlah item (Rp ${sumLines.toLocaleString("id-ID")}) berbeda dengan subtotal struk (Rp ${draft.subtotal.toLocaleString("id-ID")}).`
      );
    } else if (draft.subtotal === null && draft.total !== null && Math.abs(sumLines - draft.total) > 100 && !draft.tax && !draft.discount) {
      isArithmeticConsistent = false;
      warnings.push(
        `Jumlah item (Rp ${sumLines.toLocaleString("id-ID")}) berbeda dengan total struk (Rp ${draft.total.toLocaleString("id-ID")}).`
      );
    }
  }

  if (draft.subtotal !== null && draft.total !== null) {
    const expectedTotal = draft.subtotal + (draft.tax ?? 0) - (draft.discount ?? 0);
    if (Math.abs(expectedTotal - draft.total) > 100) {
      isArithmeticConsistent = false;
      warnings.push(
        `Perhitungan subtotal + pajak - diskon (Rp ${expectedTotal.toLocaleString("id-ID")}) tidak cocok dengan total (Rp ${draft.total.toLocaleString("id-ID")}). Mohon periksa kembali.`
      );
    }
  }

  return {
    draft,
    warnings,
    missingFields,
    isArithmeticConsistent,
  };
}

// ---------------------------------------------------------------------------
// 7. Backup v2 & Encrypted Envelope Schemas
// ---------------------------------------------------------------------------

export const BackupV2SnapshotSchema = z.object({
  schema_version: z.literal(2),
  created_at: z.string(),
  app_version: z.string().default("0.2.0"),
  workspaces: z.array(WorkspaceSchema),
  accounts: z.array(AccountSchema),
  categories: z.array(V2CategorySchema),
  transactions: z.array(V2TransactionBaseSchema),
  transaction_items: z.array(TransactionItemSchema).default([]),
  budgets: z.array(MonthlyBudgetSchema).default([]),
  budget_lines: z.array(BudgetLineSchema).default([]),
  savings_goals: z.array(SavingsGoalSchema).default([]),
  goal_contributions: z.array(GoalContributionSchema).default([]),
  business_catalog_items: z.array(BusinessCatalogItemSchema).default([]),
});
export type BackupV2Snapshot = z.infer<typeof BackupV2SnapshotSchema>;

export const EncryptedBackupEnvelopeSchema = z.object({
  format: z.literal("budgethub-encrypted-backup-v1"),
  kdf: z.literal("sha256-iter-v1"),
  iterations: z.number().int().min(10_000),
  salt_hex: z.string().min(32),
  nonce_hex: z.string().min(32),
  ciphertext_b64: z.string().min(4),
  mac_hex: z.string().length(64),
  created_at: z.string(),
});
export type EncryptedBackupEnvelope = z.infer<typeof EncryptedBackupEnvelopeSchema>;
