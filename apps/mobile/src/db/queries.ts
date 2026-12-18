import {
  DEFAULT_FAMILY_CATEGORIES,
  type BudgetPlan,
  type BudgetRevision,
  type BudgetSummaryResponse,
  type Category,
  type CategoryMonitoringItem,
  type Semester,
  type SyncStatus,
} from "@budget-hub/shared";
import { getDatabase } from "./database";
import type { LocalTransaction } from "./syncService";

export interface LocalTransactionWithCategory extends LocalTransaction {
  category_name: string;
}

export interface LocalBudgetPlanRow extends BudgetPlan {
  sync_status: SyncStatus;
  sync_error: string | null;
}

export interface LocalCategoryRow extends Category {
  sync_status: SyncStatus;
}

export interface LocalBudgetRevisionRow extends BudgetRevision {
  category_name: string;
  sync_status: SyncStatus;
  sync_error: string | null;
}

export interface SemesterEvalItem {
  category_id: string;
  category_name: string;
  group: string;
  s1_initial: number;
  s1_actual: number;
  s2_current_monthly: number;
  s2_initial_monthly: number;
}

/**
 * Membaca kategori aktif dari SQLite.
 * Jika belum pernah sync (install baru dalam mode offline), otomatis seed kategori default keluarga.
 */
export async function listLocalCategories(
  includeInactive = false
): Promise<LocalCategoryRow[]> {
  const db = await getDatabase();
  const whereClause = includeInactive ? "" : "WHERE is_active = 1";
  let rows = await db.getAllAsync<{
    category_id: string;
    group_name: string;
    name: string;
    type: Category["type"];
    icon: string;
    is_active: number;
    sync_status: SyncStatus;
  }>(
    `SELECT category_id, group_name, name, type, icon, is_active, sync_status
     FROM local_categories
     ${whereClause}
     ORDER BY is_active DESC, group_name ASC, name ASC`
  );

  if (rows.length === 0 && !includeInactive) {
    const now = new Date().toISOString();
    await db.withTransactionAsync(async () => {
      for (const row of DEFAULT_FAMILY_CATEGORIES) {
        await db.runAsync(
          `INSERT OR IGNORE INTO local_categories (
            category_id, group_name, name, type, icon, is_active,
            sync_status, local_updated_at, last_synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'SYNCED', ?, NULL)`,
          [row[0], row[1], row[2], row[3], row[4], row[5] === "TRUE" ? 1 : 0, now]
        );
      }
    });

    rows = await db.getAllAsync<{
      category_id: string;
      group_name: string;
      name: string;
      type: Category["type"];
      icon: string;
      is_active: number;
      sync_status: SyncStatus;
    }>(
      `SELECT category_id, group_name, name, type, icon, is_active, sync_status
       FROM local_categories
       WHERE is_active = 1
       ORDER BY group_name ASC, name ASC`
    );
  }

  return rows.map((r) => ({
    category_id: r.category_id,
    group: r.group_name,
    name: r.name,
    type: r.type,
    icon: r.icon,
    is_active: r.is_active === 1,
    sync_status: r.sync_status,
  }));
}

export async function listLocalBudgetPlans(
  fiscalYear: number,
  month: number
): Promise<LocalBudgetPlanRow[]> {
  const db = await getDatabase();
  return db.getAllAsync<LocalBudgetPlanRow>(
    `SELECT plan_id, fiscal_year, month, category_id, initial_amount,
            revised_amount, effective_amount, notes, updated_at,
            sync_status, sync_error
     FROM local_budget_plans
     WHERE fiscal_year = ? AND month = ?`,
    [fiscalYear, month]
  );
}

export async function listLocalBudgetRevisions(
  fiscalYear: number
): Promise<LocalBudgetRevisionRow[]> {
  const db = await getDatabase();
  const [categories, rows] = await Promise.all([
    listLocalCategories(),
    db.getAllAsync<Omit<LocalBudgetRevisionRow, "category_name">>(
      `SELECT revision_id, fiscal_year, semester, category_id, old_amount,
              new_amount, delta, reason, approved_by, approved_at,
              sync_status, sync_error
       FROM local_budget_revisions
       WHERE fiscal_year = ?
       ORDER BY approved_at DESC`,
      [fiscalYear]
    ),
  ]);

  const catMap = new Map(categories.map((c) => [c.category_id, c.name]));
  return rows.map((r) => ({
    ...r,
    category_name: catMap.get(r.category_id) ?? r.category_id,
  }));
}

export async function getLocalSemesterEvaluation(
  fiscalYear: number
): Promise<SemesterEvalItem[]> {
  const db = await getDatabase();
  const categories = (await listLocalCategories()).filter((c) => c.type !== "INCOME");

  const [s1PlanRows, s1TxRows, s2PlanRows] = await Promise.all([
    db.getAllAsync<{ category_id: string; sum_initial: number }>(
      `SELECT category_id, SUM(initial_amount) AS sum_initial
       FROM local_budget_plans
       WHERE fiscal_year = ? AND month BETWEEN 1 AND 6
       GROUP BY category_id`,
      [fiscalYear]
    ),
    db.getAllAsync<{ category_id: string; sum_actual: number }>(
      `SELECT category_id, SUM(amount) AS sum_actual
       FROM local_transactions
       WHERE status = 'CONFIRMED' AND fiscal_year = ? AND month BETWEEN 1 AND 6
       GROUP BY category_id`,
      [fiscalYear]
    ),
    db.getAllAsync<{
      category_id: string;
      avg_effective: number;
      avg_initial: number;
    }>(
      `SELECT category_id,
              AVG(effective_amount) AS avg_effective,
              AVG(initial_amount) AS avg_initial
       FROM local_budget_plans
       WHERE fiscal_year = ? AND month BETWEEN 7 AND 12
       GROUP BY category_id`,
      [fiscalYear]
    ),
  ]);

  const s1InitMap = new Map(s1PlanRows.map((r) => [r.category_id, r.sum_initial ?? 0]));
  const s1ActMap = new Map(s1TxRows.map((r) => [r.category_id, r.sum_actual ?? 0]));
  const s2Map = new Map(
    s2PlanRows.map((r) => [
      r.category_id,
      { eff: r.avg_effective ?? 0, init: r.avg_initial ?? 0 },
    ])
  );

  return categories.map((cat) => {
    const s2 = s2Map.get(cat.category_id);
    return {
      category_id: cat.category_id,
      category_name: cat.name,
      group: cat.group,
      s1_initial: s1InitMap.get(cat.category_id) ?? 0,
      s1_actual: s1ActMap.get(cat.category_id) ?? 0,
      s2_current_monthly: Math.round(s2?.eff ?? 0),
      s2_initial_monthly: Math.round(s2?.init ?? 0),
    };
  });
}

export async function listLocalTransactions(params: {
  year: number;
  month?: number | null;
  categoryId?: string | null;
}): Promise<LocalTransactionWithCategory[]> {
  const db = await getDatabase();
  const categories = await listLocalCategories();
  const catMap = new Map(categories.map((c) => [c.category_id, c.name]));

  const conditions = ["fiscal_year = ?"];
  const args: (string | number)[] = [params.year];

  if (params.month) {
    conditions.push("month = ?");
    args.push(params.month);
  }
  if (params.categoryId) {
    conditions.push("category_id = ?");
    args.push(params.categoryId);
  }

  const rows = await db.getAllAsync<LocalTransaction>(
    `SELECT * FROM local_transactions
     WHERE ${conditions.join(" AND ")}
     ORDER BY tx_date DESC, created_at DESC`,
    args
  );

  return rows.map((r) => ({
    ...r,
    category_name: catMap.get(r.category_id) ?? r.category_id,
  }));
}

export async function getLocalMonitoringSummary(params: {
  year: number;
  month?: number | null;
  semester?: Semester | null;
}): Promise<BudgetSummaryResponse> {
  const db = await getDatabase();
  const categories = await listLocalCategories();

  const months = params.month
    ? [params.month]
    : params.semester === "S1"
      ? [1, 2, 3, 4, 5, 6]
      : params.semester === "S2"
        ? [7, 8, 9, 10, 11, 12]
        : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  const placeholders = months.map(() => "?").join(", ");

  const [planRows, txRows] = await Promise.all([
    db.getAllAsync<{
      category_id: string;
      initial_sum: number;
      effective_sum: number;
    }>(
      `SELECT category_id,
              SUM(initial_amount) AS initial_sum,
              SUM(effective_amount) AS effective_sum
       FROM local_budget_plans
       WHERE fiscal_year = ? AND month IN (${placeholders})
       GROUP BY category_id`,
      [params.year, ...months]
    ),
    db.getAllAsync<{
      category_id: string;
      actual_sum: number;
    }>(
      `SELECT category_id, SUM(amount) AS actual_sum
       FROM local_transactions
       WHERE status = 'CONFIRMED' AND fiscal_year = ? AND month IN (${placeholders})
       GROUP BY category_id`,
      [params.year, ...months]
    ),
  ]);

  const planByCat = new Map(
    planRows.map((r) => [
      r.category_id,
      { initial: r.initial_sum ?? 0, effective: r.effective_sum ?? 0 },
    ])
  );
  const actualByCat = new Map(txRows.map((r) => [r.category_id, r.actual_sum ?? 0]));

  let totalInitial = 0;
  let totalEffective = 0;
  let totalActual = 0;

  const items: CategoryMonitoringItem[] = categories
    .map((cat) => {
      const plan = planByCat.get(cat.category_id) ?? { initial: 0, effective: 0 };
      const actual = actualByCat.get(cat.category_id) ?? 0;
      const remaining = plan.effective - actual;
      const utilizationPct =
        plan.effective > 0
          ? Number(((actual / plan.effective) * 100).toFixed(2))
          : actual > 0
            ? 100
            : 0;
      const status: CategoryMonitoringItem["status"] =
        utilizationPct > 95 ? "OVER" : utilizationPct >= 75 ? "WARNING" : "SAFE";

      if (cat.type !== "INCOME") {
        totalInitial += plan.initial;
        totalEffective += plan.effective;
        totalActual += actual;
      }

      return {
        category_id: cat.category_id,
        category_name: cat.name,
        group: cat.group,
        type: cat.type,
        initial_budget: plan.initial,
        effective_budget: plan.effective,
        actual_spent: actual,
        remaining,
        utilization_pct: utilizationPct,
        status,
      };
    })
    .sort((a, b) => b.utilization_pct - a.utilization_pct);

  const overallPct =
    totalEffective > 0 ? Number(((totalActual / totalEffective) * 100).toFixed(2)) : 0;

  return {
    fiscal_year: params.year,
    month: params.month ?? null,
    semester: params.semester ?? null,
    total_initial_budget: totalInitial,
    total_effective_budget: totalEffective,
    total_actual: totalActual,
    total_remaining: totalEffective - totalActual,
    overall_utilization_pct: overallPct,
    categories: items,
  };
}
