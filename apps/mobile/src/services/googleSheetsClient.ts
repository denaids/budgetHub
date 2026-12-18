import {
  DEFAULT_FAMILY_CATEGORIES,
  SHEET_HEADERS,
  SHEET_TABS,
  type BackupRestoreMode,
  type BackupSnapshot,
  type BudgetPlan,
  type BudgetRevision,
  type BulkUpsertPlansInput,
  type Category,
  type CreateCategoryInput,
  type CreateRevisionInput,
  type CreateTransactionInput,
  type Semester,
  type Transaction,
  type UpdateCategoryInput,
} from "@budget-hub/shared";
import { getValidGoogleAccessToken } from "./googleAuthMobile";
import { getIntegrationConfig, saveIntegrationConfig } from "./integrationConfig";

const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";

async function sheetsFetch<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const token = await getValidGoogleAccessToken();
  const res = await fetch(`${SHEETS_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Google Sheets API (${res.status}): ${body}`);
  }

  return (await res.json()) as T;
}

async function requireSpreadsheetId(): Promise<string> {
  const cfg = await getIntegrationConfig();
  if (!cfg.googleSheetId) {
    throw new Error(
      "Google Sheet ID belum diisi. Atur di tab Panduan -> Pengaturan Integrasi."
    );
  }
  return cfg.googleSheetId;
}

export async function createBudgetSpreadsheetMobile(
  title = "Budget-Hub Keluarga"
): Promise<{ spreadsheetId: string; createdTabs: string[] }> {
  const created = await sheetsFetch<{ spreadsheetId: string }>("", {
    method: "POST",
    body: JSON.stringify({
      properties: { title },
    }),
  });

  const spreadsheetId = created.spreadsheetId;
  await saveIntegrationConfig({ googleSheetId: spreadsheetId });
  const { createdTabs } = await ensureSpreadsheetSchemaMobile(spreadsheetId);
  return { spreadsheetId, createdTabs };
}

export async function ensureSpreadsheetSchemaMobile(
  overrideSheetId?: string
): Promise<{ createdTabs: string[] }> {
  const spreadsheetId = overrideSheetId || (await requireSpreadsheetId());

  const meta = await sheetsFetch<{
    sheets?: { properties?: { title?: string } }[];
  }>(`/${encodeURIComponent(spreadsheetId)}`);

  const existingTitles = new Set(
    (meta.sheets ?? []).map((s) => s.properties?.title ?? "")
  );

  const createdTabs: string[] = [];
  const requiredTabs = Object.values(SHEET_TABS);

  for (const title of requiredTabs) {
    if (!existingTitles.has(title)) {
      await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title } } }],
        }),
      });
      createdTabs.push(title);
    }

    const headerRes = await sheetsFetch<{ values?: string[][] }>(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${title}!A1:Z1`)}`
    );

    if (!headerRes.values || headerRes.values.length === 0) {
      await sheetsFetch(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${title}!A1`)}?valueInputOption=RAW`,
        {
          method: "PUT",
          body: JSON.stringify({
            values: [SHEET_HEADERS[title]],
          }),
        }
      );
    }
  }

  const catData = await sheetsFetch<{ values?: string[][] }>(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.CATEGORIES}!A2:F`)}`
  );

  if (!catData.values || catData.values.length === 0) {
    await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.CATEGORIES}!A2`)}:append?valueInputOption=RAW`,
      {
        method: "POST",
        body: JSON.stringify({
          values: DEFAULT_FAMILY_CATEGORIES.map((row) => [...row]),
        }),
      }
    );
  }

  return { createdTabs };
}

async function replaceSheetRows(
  tab: keyof typeof SHEET_HEADERS,
  rows: (string | number | boolean)[][]
): Promise<void> {
  const spreadsheetId = await requireSpreadsheetId();
  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tab}!A2:Z`)}:clear`,
    { method: "POST" }
  );

  if (rows.length > 0) {
    await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tab}!A2`)}?valueInputOption=USER_ENTERED`,
      {
        method: "PUT",
        body: JSON.stringify({ values: rows }),
      }
    );
  }
}

export async function listCategoriesMobile(): Promise<Category[]> {
  const spreadsheetId = await requireSpreadsheetId();
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.CATEGORIES}!A2:F`)}`
  );

  return (res.values ?? [])
    .filter((row) => row[0])
    .map((row) => ({
      category_id: String(row[0]),
      group: String(row[1] ?? "Lainnya"),
      name: String(row[2] ?? ""),
      type: (row[3] as Category["type"]) ?? "EXPENSE",
      icon: String(row[4] ?? "tag"),
      is_active: String(row[5] ?? "TRUE").toUpperCase() === "TRUE",
    }));
}

export async function createCategoryMobile(input: CreateCategoryInput): Promise<Category> {
  const spreadsheetId = await requireSpreadsheetId();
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

  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.CATEGORIES}!A:F`)}:append?valueInputOption=RAW`,
    {
      method: "POST",
      body: JSON.stringify({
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
      }),
    }
  );

  return category;
}

export async function updateCategoryMobile(
  categoryId: string,
  input: UpdateCategoryInput
): Promise<Category | null> {
  const existing = await listCategoriesMobile();
  const idx = existing.findIndex((c) => c.category_id === categoryId);
  if (idx === -1) return null;

  const updated: Category = { ...existing[idx], ...input };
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

  return updated;
}

export async function listBudgetPlansMobile(): Promise<BudgetPlan[]> {
  const spreadsheetId = await requireSpreadsheetId();
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.PLANS}!A2:I`)}`
  );

  return (res.values ?? [])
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

export async function bulkUpsertBudgetPlansMobile(
  input: BulkUpsertPlansInput
): Promise<{ upserted: number; plans: BudgetPlan[] }> {
  const existing = await listBudgetPlansMobile();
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
  return { upserted: touched.length, plans: touched };
}

export async function listBudgetRevisionsMobile(): Promise<BudgetRevision[]> {
  const spreadsheetId = await requireSpreadsheetId();
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.REVISIONS}!A2:J`)}`
  );

  return (res.values ?? [])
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

export async function applySemesterRevisionMobile(
  input: CreateRevisionInput
): Promise<{ revision: BudgetRevision; updatedMonths: number[] }> {
  const spreadsheetId = await requireSpreadsheetId();
  const existingPlans = await listBudgetPlansMobile();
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

  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.REVISIONS}!A:J`)}:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      body: JSON.stringify({ values: [revisionToRow(revision)] }),
    }
  );

  return { revision, updatedMonths: months };
}

export async function listTransactionsMobile(): Promise<Transaction[]> {
  const spreadsheetId = await requireSpreadsheetId();
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.TRANSACTIONS}!A2:O`)}`
  );

  return (res.values ?? [])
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

export async function createTransactionIdempotentMobile(
  input: CreateTransactionInput
): Promise<{ transaction: Transaction; deduplicated: boolean }> {
  const spreadsheetId = await requireSpreadsheetId();
  const existing = await listTransactionsMobile();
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

  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${SHEET_TABS.TRANSACTIONS}!A:O`)}:append?valueInputOption=USER_ENTERED`,
    {
      method: "POST",
      body: JSON.stringify({ values: [transactionToRow(tx)] }),
    }
  );

  return { transaction: tx, deduplicated: false };
}

export async function deleteTransactionMobile(txId: string): Promise<boolean> {
  const existing = await listTransactionsMobile();
  const filtered = existing.filter((t) => t.tx_id !== txId);
  if (filtered.length === existing.length) return false;

  await replaceSheetRows(
    SHEET_TABS.TRANSACTIONS,
    filtered.map(transactionToRow)
  );
  return true;
}

export async function exportSheetsSnapshotMobile(): Promise<BackupSnapshot> {
  const [categories, budget_plans, budget_revisions, transactions] = await Promise.all([
    listCategoriesMobile(),
    listBudgetPlansMobile(),
    listBudgetRevisionsMobile(),
    listTransactionsMobile(),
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

export async function restoreSheetsSnapshotMobile(
  snapshot: BackupSnapshot,
  mode: BackupRestoreMode
): Promise<void> {
  const existing = mode === "MERGE" ? await exportSheetsSnapshotMobile() : null;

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
}
