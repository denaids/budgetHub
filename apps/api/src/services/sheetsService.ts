import {
  DEFAULT_FAMILY_CATEGORIES,
  SHEET_HEADERS,
  SHEET_TABS,
  type BackupRestoreMode,
  type BackupSnapshot,
  type BudgetPlan,
  type BudgetRevision,
  type BudgetSummaryResponse,
  type BulkUpsertPlansInput,
  type Category,
  type CategoryMonitoringItem,
  type CreateCategoryInput,
  type CreateRevisionInput,
  type CreateTransactionInput,
  type MasterUser,
  type Semester,
  type Transaction,
  type UpdateCategoryInput,
} from "@budget-hub/shared";
import { env } from "../config/env.js";
import { getCache, invalidateCache, setCache } from "./cache.js";
import { getSheetsClient } from "./googleAuth.js";

const CACHE_KEYS = {
  CATEGORIES: "sheets:categories",
  USERS: "sheets:users",
  PLANS: "sheets:plans",
  REVISIONS: "sheets:revisions",
  TRANSACTIONS: "sheets:transactions",
} as const;

export async function ensureSpreadsheetSchema(): Promise<{ createdTabs: string[] }> {
  const sheets = getSheetsClient();
  const spreadsheetId = env.GOOGLE_SHEET_ID;
  if (!spreadsheetId) {
    throw new Error("GOOGLE_SHEET_ID belum diisi di file .env");
  }

  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const existingTitles = new Set(
    (meta.data.sheets ?? []).map((s) => s.properties?.title ?? "")
  );

  const createdTabs: string[] = [];
  const requiredTabs = Object.values(SHEET_TABS);

  for (const title of requiredTabs) {
    if (!existingTitles.has(title)) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [{ addSheet: { properties: { title } } }],
        },
      });
      createdTabs.push(title);
    }

    const existingHeader = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${title}!A1:Z1`,
    });

    if (!existingHeader.data.values || existingHeader.data.values.length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${title}!A1`,
        valueInputOption: "RAW",
        requestBody: {
          values: [SHEET_HEADERS[title]],
        },
      });
    }
  }

  const catData = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${SHEET_TABS.CATEGORIES}!A2:F`,
  });

  if (!catData.data.values || catData.data.values.length === 0) {
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${SHEET_TABS.CATEGORIES}!A2`,
      valueInputOption: "RAW",
      requestBody: {
        values: DEFAULT_FAMILY_CATEGORIES.map((row) => [...row]),
      },
    });
  }

  // Buat tab baca-saja summary_view berisi formula SUMIFS jika belum ada
  const summaryTab = "summary_view";
  if (!existingTitles.has(summaryTab)) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title: summaryTab } } }],
      },
    });
    createdTabs.push(summaryTab);

    const currentYear = new Date().getFullYear();
    const formulaRows = DEFAULT_FAMILY_CATEGORIES.map((cat, idx) => {
      const rowNum = idx + 2;
      const catId = cat[0];
      return [
        catId,
        cat[2],
        cat[1],
        `=SUMIFS(budget_plans!E:E, budget_plans!D:D, A${rowNum}, budget_plans!B:B, ${currentYear})`,
        `=SUMIFS(budget_plans!G:G, budget_plans!D:D, A${rowNum}, budget_plans!B:B, ${currentYear})`,
        `=SUMIFS(transactions!F:F, transactions!E:E, A${rowNum}, transactions!C:C, ${currentYear}, transactions!N:N, "CONFIRMED")`,
        `=E${rowNum}-F${rowNum}`,
        `=IF(E${rowNum}>0, ROUND(F${rowNum}/E${rowNum}*100, 1), 0)`,
      ];
    });

    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${summaryTab}!A1`,
      valueInputOption: "USER_ENTERED",
      requestBody: {
        values: [
          [
            "category_id",
            "category_name",
            "group",
            `plan_awal_${currentYear}`,
            `budget_efektif_${currentYear}`,
            `realisasi_${currentYear}`,
            "sisa_anggaran",
            "serapan_pct",
          ],
          ...formulaRows,
        ],
      },
    });
  }

  invalidateCache();
  return { createdTabs };
}

export async function listCategories(bypassCache = false): Promise<Category[]> {
  if (!bypassCache) {
    const cached = getCache<Category[]>(CACHE_KEYS.CATEGORIES);
    if (cached) return cached;
  }

  const sheets = getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.CATEGORIES}!A2:F`,
  });

  const result = (res.data.values ?? [])
    .filter((row) => row[0])
    .map((row) => ({
      category_id: String(row[0]),
      group: String(row[1] ?? "Lainnya"),
      name: String(row[2] ?? ""),
      type: (row[3] as Category["type"]) ?? "EXPENSE",
      icon: String(row[4] ?? "tag"),
      is_active: String(row[5] ?? "TRUE").toUpperCase() === "TRUE",
    }));

  setCache(CACHE_KEYS.CATEGORIES, result);
  return result;
}

export async function listMasterUsers(bypassCache = false): Promise<MasterUser[]> {
  if (!bypassCache) {
    const cached = getCache<MasterUser[]>(CACHE_KEYS.USERS);
    if (cached) return cached;
  }

  const sheets = getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.USERS}!A2:F`,
  });

  const result = (res.data.values ?? [])
    .filter((row) => row[0])
    .map((row) => ({
      user_id: String(row[0]),
      name: String(row[1] ?? ""),
      role: (row[2] === "ADMIN" ? "ADMIN" : "MEMBER") as MasterUser["role"],
      telegram_user_id: String(row[3] ?? "").trim(),
      email: String(row[4] ?? "").trim(),
      is_active: String(row[5] ?? "TRUE").toUpperCase() === "TRUE",
    }));

  setCache(CACHE_KEYS.USERS, result);
  return result;
}

export async function createCategory(input: CreateCategoryInput): Promise<Category> {
  const category: Category = {
    category_id:
      input.category_id ??
      `CAT-${input.group.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6)}-${Date.now().toString().slice(-4)}`,
    group: input.group,
    name: input.name,
    type: input.type,
    icon: input.icon,
    is_active: true,
  };

  const sheets = getSheetsClient();
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.CATEGORIES}!A:F`,
    valueInputOption: "RAW",
    requestBody: {
      values: [
        [
          category.category_id,
          category.group,
          category.name,
          category.type,
          category.icon,
          "TRUE",
        ],
      ],
    },
  });

  invalidateCache(CACHE_KEYS.CATEGORIES);
  return category;
}

export async function updateCategory(
  categoryId: string,
  input: UpdateCategoryInput
): Promise<Category | null> {
  const existing = await listCategories(true);
  const idx = existing.findIndex((c) => c.category_id === categoryId);
  if (idx === -1) return null;

  const updated: Category = {
    ...existing[idx],
    ...input,
  };
  existing[idx] = updated;

  await replaceSheetRows(
    SHEET_TABS.CATEGORIES,
    existing.map((c) => [
      c.category_id,
      c.group,
      c.name,
      c.type,
      c.icon,
      c.is_active ? "TRUE" : "FALSE",
    ])
  );

  invalidateCache(CACHE_KEYS.CATEGORIES);
  return updated;
}

export async function listBudgetPlans(bypassCache = false): Promise<BudgetPlan[]> {
  if (!bypassCache) {
    const cached = getCache<BudgetPlan[]>(CACHE_KEYS.PLANS);
    if (cached) return cached;
  }

  const sheets = getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.PLANS}!A2:I`,
  });

  const result = (res.data.values ?? [])
    .filter((row) => row[0])
    .map((row) => {
      const initial = Number(row[4] ?? 0);
      const revised = row[5] !== undefined && row[5] !== "" ? Number(row[5]) : null;
      const effective =
        row[6] !== undefined && row[6] !== "" ? Number(row[6]) : (revised ?? initial);
      return {
        plan_id: String(row[0]),
        fiscal_year: Number(row[1]),
        month: Number(row[2]),
        category_id: String(row[3]),
        initial_amount: initial,
        revised_amount: revised,
        effective_amount: effective,
        notes: String(row[7] ?? ""),
        updated_at: String(row[8] ?? new Date().toISOString()),
      };
    });

  setCache(CACHE_KEYS.PLANS, result);
  return result;
}

export async function bulkUpsertBudgetPlans(
  input: BulkUpsertPlansInput
): Promise<{ upserted: number; plans: BudgetPlan[] }> {
  const existing = await listBudgetPlans(true);
  const byId = new Map<string, BudgetPlan>();
  for (const p of existing) byId.set(p.plan_id, p);

  const now = new Date().toISOString();
  const touched: BudgetPlan[] = [];

  for (const item of input.items) {
    const planId = `PLN-${input.fiscal_year}-${String(item.month).padStart(2, "0")}-${item.category_id}`;
    const prev = byId.get(planId);
    const revised = prev?.revised_amount ?? null;
    const plan: BudgetPlan = {
      plan_id: planId,
      fiscal_year: input.fiscal_year,
      month: item.month,
      category_id: item.category_id,
      initial_amount: item.initial_amount,
      revised_amount: revised,
      effective_amount: revised ?? item.initial_amount,
      notes: item.notes,
      updated_at: now,
    };
    byId.set(planId, plan);
    touched.push(plan);
  }

  await replaceSheetRows(
    SHEET_TABS.PLANS,
    Array.from(byId.values()).map(planToRow)
  );
  invalidateCache(CACHE_KEYS.PLANS);
  return { upserted: touched.length, plans: touched };
}

export async function listBudgetRevisions(bypassCache = false): Promise<BudgetRevision[]> {
  if (!bypassCache) {
    const cached = getCache<BudgetRevision[]>(CACHE_KEYS.REVISIONS);
    if (cached) return cached;
  }

  const sheets = getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.REVISIONS}!A2:J`,
  });

  const result = (res.data.values ?? [])
    .filter((row) => row[0])
    .map((row) => ({
      revision_id: String(row[0]),
      fiscal_year: Number(row[1]),
      semester: (row[2] === "S1" ? "S1" : "S2") as Semester,
      category_id: String(row[3]),
      old_amount: Number(row[4] ?? 0),
      new_amount: Number(row[5] ?? 0),
      delta: Number(row[6] ?? 0),
      reason: String(row[7] ?? ""),
      approved_by: String(row[8] ?? ""),
      approved_at: String(row[9] ?? new Date().toISOString()),
    }));

  setCache(CACHE_KEYS.REVISIONS, result);
  return result;
}

/**
 * Invariant: NEVER overwrite `initial_amount`.
 * Tulis nominal baru ke `revised_amount` & `effective_amount` untuk bulan-bulan di semester target,
 * dan catat jejak audit ke tab `budget_revisions`.
 */
export async function applySemesterRevision(
  input: CreateRevisionInput
): Promise<{ revision: BudgetRevision; updatedMonths: number[] }> {
  const existingPlans = await listBudgetPlans(true);
  const byId = new Map<string, BudgetPlan>();
  for (const p of existingPlans) byId.set(p.plan_id, p);

  const months = input.semester === "S1" ? [1, 2, 3, 4, 5, 6] : [7, 8, 9, 10, 11, 12];
  const now = new Date().toISOString();

  let oldSemesterTotal = 0;
  let newSemesterTotal = 0;

  for (const month of months) {
    const planId = `PLN-${input.fiscal_year}-${String(month).padStart(2, "0")}-${input.category_id}`;
    const prev = byId.get(planId);
    const oldMonthly = prev ? prev.effective_amount : 0;
    oldSemesterTotal += oldMonthly;
    newSemesterTotal += input.new_monthly_amount;

    const updatedPlan: BudgetPlan = {
      plan_id: planId,
      fiscal_year: input.fiscal_year,
      month,
      category_id: input.category_id,
      initial_amount: prev ? prev.initial_amount : 0,
      revised_amount: input.new_monthly_amount,
      effective_amount: input.new_monthly_amount,
      notes: prev?.notes ? `${prev.notes} | Rev ${input.semester}` : `Rev ${input.semester}`,
      updated_at: now,
    };
    byId.set(planId, updatedPlan);
  }

  const revision: BudgetRevision = {
    revision_id: `REV-${input.fiscal_year}-${input.semester}-${Date.now().toString().slice(-5)}`,
    fiscal_year: input.fiscal_year,
    semester: input.semester,
    category_id: input.category_id,
    old_amount: oldSemesterTotal,
    new_amount: newSemesterTotal,
    delta: newSemesterTotal - oldSemesterTotal,
    reason: input.reason,
    approved_by: input.approved_by,
    approved_at: now,
  };

  await replaceSheetRows(
    SHEET_TABS.PLANS,
    Array.from(byId.values()).map(planToRow)
  );

  const sheets = getSheetsClient();
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.REVISIONS}!A:J`,
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [revisionToRow(revision)],
    },
  });

  invalidateCache(CACHE_KEYS.PLANS);
  invalidateCache(CACHE_KEYS.REVISIONS);
  return { revision, updatedMonths: months };
}

export async function listTransactions(bypassCache = false): Promise<Transaction[]> {
  if (!bypassCache) {
    const cached = getCache<Transaction[]>(CACHE_KEYS.TRANSACTIONS);
    if (cached) return cached;
  }

  const sheets = getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.TRANSACTIONS}!A2:O`,
  });

  const result = (res.data.values ?? [])
    .filter((row) => row[0])
    .map((row) => ({
      tx_id: String(row[0]),
      tx_date: String(row[1]),
      fiscal_year: Number(row[2]),
      month: Number(row[3]),
      category_id: String(row[4]),
      amount: Number(row[5] ?? 0),
      merchant: String(row[6] ?? ""),
      description: String(row[7] ?? ""),
      payment_method: String(row[8] ?? "CASH"),
      source: (row[9] as Transaction["source"]) ?? "MOBILE_APP",
      recorded_by: String(row[10] ?? "unknown"),
      drive_file_id: String(row[11] ?? ""),
      drive_file_url: String(row[12] ?? ""),
      status: (row[13] as Transaction["status"]) ?? "CONFIRMED",
      created_at: String(row[14] ?? new Date().toISOString()),
    }));

  setCache(CACHE_KEYS.TRANSACTIONS, result);
  return result;
}

export async function appendTransaction(tx: Transaction): Promise<void> {
  const sheets = getSheetsClient();
  await sheets.spreadsheets.values.append({
    spreadsheetId: env.GOOGLE_SHEET_ID,
    range: `${SHEET_TABS.TRANSACTIONS}!A:O`,
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [transactionToRow(tx)],
    },
  });
  invalidateCache(CACHE_KEYS.TRANSACTIONS);
}

/**
 * Idempoten berdasarkan `tx_id` (aman untuk retry sync offline mobile) + proteksi duplikasi 5 menit.
 */
export async function createTransactionIdempotent(
  input: CreateTransactionInput
): Promise<{ transaction: Transaction; deduplicated: boolean }> {
  const existing = await listTransactions(true);
  const [yearStr, monthStr] = input.tx_date.split("-");
  const now = new Date();
  const txId = input.tx_id ?? `TX-${now.getTime()}`;

  const exactMatch = existing.find((t) => t.tx_id === txId);
  if (exactMatch) {
    return { transaction: exactMatch, deduplicated: true };
  }

  const fiveMinAgo = now.getTime() - 5 * 60 * 1000;
  const nearDuplicate = existing.find((t) => {
    const createdMs = Date.parse(t.created_at);
    return (
      !Number.isNaN(createdMs) &&
      createdMs >= fiveMinAgo &&
      t.tx_date === input.tx_date &&
      t.amount === input.amount &&
      t.category_id === input.category_id &&
      t.merchant.toLowerCase() === input.merchant.toLowerCase()
    );
  });
  if (nearDuplicate) {
    return { transaction: nearDuplicate, deduplicated: true };
  }

  const tx: Transaction = {
    tx_id: txId,
    tx_date: input.tx_date,
    fiscal_year: Number(yearStr),
    month: Number(monthStr),
    category_id: input.category_id,
    amount: input.amount,
    merchant: input.merchant,
    description: input.description,
    payment_method: input.payment_method,
    source: input.source,
    recorded_by: input.recorded_by,
    drive_file_id: input.drive_file_id,
    drive_file_url: input.drive_file_url,
    status: input.status,
    created_at: now.toISOString(),
  };

  await appendTransaction(tx);
  return { transaction: tx, deduplicated: false };
}

export async function deleteTransaction(txId: string): Promise<boolean> {
  const existing = await listTransactions(true);
  const filtered = existing.filter((t) => t.tx_id !== txId);
  if (filtered.length === existing.length) return false;

  await replaceSheetRows(
    SHEET_TABS.TRANSACTIONS,
    filtered.map(transactionToRow)
  );
  invalidateCache(CACHE_KEYS.TRANSACTIONS);
  return true;
}

export async function getMonitoringSummary(params: {
  year: number;
  month?: number | null;
  semester?: Semester | null;
}): Promise<BudgetSummaryResponse> {
  const [categories, plans, transactions] = await Promise.all([
    listCategories(),
    listBudgetPlans(),
    listTransactions(),
  ]);

  const monthSet = new Set<number>(
    params.month
      ? [params.month]
      : params.semester === "S1"
        ? [1, 2, 3, 4, 5, 6]
        : params.semester === "S2"
          ? [7, 8, 9, 10, 11, 12]
          : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  );

  const periodPlans = plans.filter(
    (p) => p.fiscal_year === params.year && monthSet.has(p.month)
  );
  const periodTx = transactions.filter(
    (t) =>
      t.status === "CONFIRMED" &&
      t.fiscal_year === params.year &&
      monthSet.has(t.month)
  );

  const planByCat = new Map<string, { initial: number; effective: number }>();
  for (const p of periodPlans) {
    const cur = planByCat.get(p.category_id) ?? { initial: 0, effective: 0 };
    cur.initial += p.initial_amount;
    cur.effective += p.effective_amount;
    planByCat.set(p.category_id, cur);
  }

  const actualByCat = new Map<string, number>();
  for (const t of periodTx) {
    actualByCat.set(t.category_id, (actualByCat.get(t.category_id) ?? 0) + t.amount);
  }

  let totalInitial = 0;
  let totalEffective = 0;
  let totalActual = 0;

  const items: CategoryMonitoringItem[] = categories
    .filter((c) => c.is_active)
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

export async function exportSheetsSnapshot(): Promise<BackupSnapshot> {
  const [categories, budget_plans, budget_revisions, transactions] = await Promise.all([
    listCategories(true),
    listBudgetPlans(true),
    listBudgetRevisions(true),
    listTransactions(true),
  ]);

  return {
    schema_version: 1,
    created_at: new Date().toISOString(),
    source: "GOOGLE_SHEETS",
    tables: {
      categories,
      budget_plans,
      budget_revisions,
      transactions,
    },
  };
}

export async function restoreSheetsSnapshot(
  snapshot: BackupSnapshot,
  mode: BackupRestoreMode
): Promise<{
  restored: {
    categories: number;
    budget_plans: number;
    budget_revisions: number;
    transactions: number;
  };
}> {
  const existing = mode === "MERGE" ? await exportSheetsSnapshot() : null;

  const mergeById = <T>(current: T[], incoming: T[], getId: (item: T) => string): T[] => {
    const map = new Map<string, T>();
    for (const item of current) map.set(getId(item), item);
    for (const item of incoming) map.set(getId(item), item);
    return Array.from(map.values());
  };

  const finalCategories = existing
    ? mergeById(existing.tables.categories, snapshot.tables.categories, (c) => c.category_id)
    : snapshot.tables.categories;
  const finalPlans = existing
    ? mergeById(existing.tables.budget_plans, snapshot.tables.budget_plans, (p) => p.plan_id)
    : snapshot.tables.budget_plans;
  const finalRevisions = existing
    ? mergeById(
        existing.tables.budget_revisions,
        snapshot.tables.budget_revisions,
        (r) => r.revision_id
      )
    : snapshot.tables.budget_revisions;
  const finalTransactions = existing
    ? mergeById(existing.tables.transactions, snapshot.tables.transactions, (t) => t.tx_id)
    : snapshot.tables.transactions;

  await replaceSheetRows(
    SHEET_TABS.CATEGORIES,
    finalCategories.map((c) => [
      c.category_id,
      c.group,
      c.name,
      c.type,
      c.icon,
      c.is_active ? "TRUE" : "FALSE",
    ])
  );
  await replaceSheetRows(SHEET_TABS.PLANS, finalPlans.map(planToRow));
  await replaceSheetRows(SHEET_TABS.REVISIONS, finalRevisions.map(revisionToRow));
  await replaceSheetRows(SHEET_TABS.TRANSACTIONS, finalTransactions.map(transactionToRow));

  invalidateCache();

  return {
    restored: {
      categories: finalCategories.length,
      budget_plans: finalPlans.length,
      budget_revisions: finalRevisions.length,
      transactions: finalTransactions.length,
    },
  };
}

async function replaceSheetRows(
  tab: keyof typeof SHEET_HEADERS,
  rows: (string | number | boolean)[][]
): Promise<void> {
  const sheets = getSheetsClient();
  const spreadsheetId = env.GOOGLE_SHEET_ID;
  await sheets.spreadsheets.values.clear({
    spreadsheetId,
    range: `${tab}!A2:Z`,
  });
  if (rows.length > 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${tab}!A2`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: rows },
    });
  }
}

function planToRow(p: BudgetPlan): (string | number)[] {
  return [
    p.plan_id,
    p.fiscal_year,
    p.month,
    p.category_id,
    p.initial_amount,
    p.revised_amount ?? "",
    p.effective_amount,
    p.notes,
    p.updated_at,
  ];
}

function revisionToRow(r: BudgetRevision): (string | number)[] {
  return [
    r.revision_id,
    r.fiscal_year,
    r.semester,
    r.category_id,
    r.old_amount,
    r.new_amount,
    r.delta,
    r.reason,
    r.approved_by,
    r.approved_at,
  ];
}

function transactionToRow(t: Transaction): (string | number)[] {
  return [
    t.tx_id,
    t.tx_date,
    t.fiscal_year,
    t.month,
    t.category_id,
    t.amount,
    t.merchant,
    t.description,
    t.payment_method,
    t.source,
    t.recorded_by,
    t.drive_file_id,
    t.drive_file_url,
    t.status,
    t.created_at,
  ];
}
