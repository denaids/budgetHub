import { z } from "zod";

export const CategoryTypeSchema = z.enum(["EXPENSE", "INCOME", "SAVING"]);
export type CategoryType = z.infer<typeof CategoryTypeSchema>;

export const UserRoleSchema = z.enum(["ADMIN", "MEMBER"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const TransactionSourceSchema = z.enum([
  "TELEGRAM_PHOTO",
  "TELEGRAM_TEXT",
  "MOBILE_APP",
]);
export type TransactionSource = z.infer<typeof TransactionSourceSchema>;

export const TransactionStatusSchema = z.enum(["CONFIRMED", "PENDING_REVIEW"]);
export type TransactionStatus = z.infer<typeof TransactionStatusSchema>;

export const SemesterSchema = z.enum(["S1", "S2"]);
export type Semester = z.infer<typeof SemesterSchema>;

export const SyncStatusSchema = z.enum([
  "SYNCED",
  "PENDING_SYNC",
  "SYNC_FAILED",
  "CONFLICT",
]);
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

export const SyncOperationSchema = z.enum(["CREATE", "UPDATE", "DELETE"]);
export type SyncOperation = z.infer<typeof SyncOperationSchema>;

export interface SyncQueueItem {
  id: number;
  entity_type: "TRANSACTION" | "BUDGET_PLAN" | "BUDGET_REVISION" | "CATEGORY";
  entity_id: string;
  operation: SyncOperation;
  payload_json: string;
  local_file_uri: string | null;
  retry_count: number;
  last_error: string | null;
  created_at: string;
}

export interface SyncStats {
  pending_count: number;
  failed_count: number;
  conflict_count: number;
  last_synced_at: string | null;
  overall_status: "SYNCED" | "PENDING" | "ERROR";
}

export const CategorySchema = z.object({
  category_id: z.string().min(1),
  group: z.string().min(1),
  name: z.string().min(1),
  type: CategoryTypeSchema,
  icon: z.string().default("tag"),
  is_active: z.boolean().default(true),
});
export type Category = z.infer<typeof CategorySchema>;

export const MasterUserSchema = z.object({
  user_id: z.string().min(1),
  name: z.string().min(1),
  role: UserRoleSchema.default("MEMBER"),
  telegram_user_id: z.string().default(""),
  email: z.string().default(""),
  is_active: z.boolean().default(true),
});
export type MasterUser = z.infer<typeof MasterUserSchema>;

export const BudgetPlanSchema = z.object({
  plan_id: z.string().min(1),
  fiscal_year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  category_id: z.string().min(1),
  initial_amount: z.number().nonnegative(),
  revised_amount: z.number().nonnegative().nullable(),
  effective_amount: z.number().nonnegative(),
  notes: z.string().default(""),
  updated_at: z.string(),
});
export type BudgetPlan = z.infer<typeof BudgetPlanSchema>;

export const BudgetRevisionSchema = z.object({
  revision_id: z.string().min(1),
  fiscal_year: z.number().int().min(2020).max(2100),
  semester: SemesterSchema,
  category_id: z.string().min(1),
  old_amount: z.number().nonnegative(),
  new_amount: z.number().nonnegative(),
  delta: z.number(),
  reason: z.string().min(1),
  approved_by: z.string().min(1),
  approved_at: z.string(),
});
export type BudgetRevision = z.infer<typeof BudgetRevisionSchema>;

export const TransactionSchema = z.object({
  tx_id: z.string().min(1),
  tx_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
  fiscal_year: z.number().int(),
  month: z.number().int().min(1).max(12),
  category_id: z.string().min(1),
  amount: z.number().positive(),
  merchant: z.string().default(""),
  description: z.string().default(""),
  payment_method: z.string().default("CASH"),
  source: TransactionSourceSchema,
  recorded_by: z.string().min(1),
  drive_file_id: z.string().default(""),
  drive_file_url: z.string().default(""),
  status: TransactionStatusSchema.default("CONFIRMED"),
  created_at: z.string(),
});
export type Transaction = z.infer<typeof TransactionSchema>;

export const ParsedReceiptSchema = z.object({
  tx_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  merchant: z.string().min(1),
  amount: z.number().positive(),
  suggested_category_id: z.string().min(1),
  payment_method: z.string().default("UNKNOWN"),
  description: z.string().default(""),
  confidence: z.number().min(0).max(1).default(0.8),
});
export type ParsedReceipt = z.infer<typeof ParsedReceiptSchema>;

export interface CategoryMonitoringItem {
  category_id: string;
  category_name: string;
  group: string;
  type: CategoryType;
  initial_budget: number;
  effective_budget: number;
  actual_spent: number;
  remaining: number;
  utilization_pct: number;
  status: "SAFE" | "WARNING" | "OVER";
}

export interface BudgetSummaryResponse {
  fiscal_year: number;
  month: number | null;
  semester: Semester | null;
  total_initial_budget: number;
  total_effective_budget: number;
  total_actual: number;
  total_remaining: number;
  overall_utilization_pct: number;
  categories: CategoryMonitoringItem[];
}

export const BackupRestoreModeSchema = z.enum(["MERGE", "REPLACE"]);
export type BackupRestoreMode = z.infer<typeof BackupRestoreModeSchema>;

export const BackupSnapshotSchema = z.object({
  schema_version: z.literal(1),
  created_at: z.string(),
  source: z.enum(["MOBILE_SQLITE", "GOOGLE_SHEETS"]),
  tables: z.object({
    categories: z.array(CategorySchema),
    budget_plans: z.array(BudgetPlanSchema),
    budget_revisions: z.array(BudgetRevisionSchema),
    transactions: z.array(TransactionSchema),
  }),
});
export type BackupSnapshot = z.infer<typeof BackupSnapshotSchema>;

export const CreateCategoryInputSchema = z.object({
  category_id: z.string().min(1).optional(),
  group: z.string().min(1),
  name: z.string().min(1),
  type: CategoryTypeSchema.default("EXPENSE"),
  icon: z.string().default("tag"),
});
export type CreateCategoryInput = z.infer<typeof CreateCategoryInputSchema>;

export const UpdateCategoryInputSchema = z.object({
  group: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  type: CategoryTypeSchema.optional(),
  icon: z.string().min(1).optional(),
  is_active: z.boolean().optional(),
});
export type UpdateCategoryInput = z.infer<typeof UpdateCategoryInputSchema>;

export const BulkUpsertPlansInputSchema = z.object({
  fiscal_year: z.number().int().min(2020).max(2100),
  items: z
    .array(
      z.object({
        month: z.number().int().min(1).max(12),
        category_id: z.string().min(1),
        initial_amount: z.number().nonnegative(),
        notes: z.string().default(""),
      })
    )
    .min(1),
});
export type BulkUpsertPlansInput = z.infer<typeof BulkUpsertPlansInputSchema>;

export const CreateRevisionInputSchema = z.object({
  fiscal_year: z.number().int().min(2020).max(2100),
  semester: SemesterSchema,
  category_id: z.string().min(1),
  new_monthly_amount: z.number().nonnegative(),
  reason: z.string().min(3),
  approved_by: z.string().min(1),
});
export type CreateRevisionInput = z.infer<typeof CreateRevisionInputSchema>;

export const CreateTransactionInputSchema = z.object({
  tx_id: z.string().min(1).optional(),
  tx_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
  category_id: z.string().min(1),
  amount: z.number().positive(),
  merchant: z.string().default(""),
  description: z.string().default(""),
  payment_method: z.string().default("CASH"),
  source: TransactionSourceSchema.default("MOBILE_APP"),
  recorded_by: z.string().min(1).default("Keluarga"),
  drive_file_id: z.string().default(""),
  drive_file_url: z.string().default(""),
  status: TransactionStatusSchema.default("CONFIRMED"),
});
export type CreateTransactionInput = z.infer<typeof CreateTransactionInputSchema>;
