import {
  AccountSchema,
  BUSINESS_CAPITAL_IN_TAG,
  BUSINESS_EQUITY_GROUP,
  BUSINESS_PRIVE_OUT_TAG,
  BudgetLineSchema,
  BusinessCashCloseSchema,
  BusinessCatalogItemSchema,
  BusinessInvoiceSchema,
  MonthlyBudgetSchema,
  PERSONAL_TO_FAMILY_CONTRIBUTION_TAG,
  PERSONAL_TO_FAMILY_SHARED_TAG,
  DEFAULT_BUSINESS_CATEGORIES,
  DEFAULT_WORKSPACE_ACCOUNTS,
  assertWorkspaceMutable,
  validateCustomWorkspaceName,
  SavingsGoalSchema,
  V2CategorySchema,
  V2TransactionSchema,
  WorkspaceMemberSchema,
  WorkspaceSchema,
  calculateAccountBalances,
  calculateCashDiscrepancy,
  calculateCategoryBudgetProgress,
  calculateConsolidatedOverview,
  calculatePeriodCashflow,
  generateUuid,
  shouldEnqueueForWorkspace,
  toIntegerRupiah,
  type Account,
  type AccountBalanceSummary,
  type AccountType,
  type BudgetLine,
  type BusinessCashClose,
  type BusinessCatalogItem,
  type BusinessInvoice,
  type BusinessInvoiceKind,
  type BusinessItemKind,
  type CategoryBudgetProgressItem,
  type ConsolidatedLocalOverview,
  type DiscountType,
  type MonthlyBudget,
  type PeriodCashflowSummary,
  type ReceiptRecord,
  type SavingsGoal,
  type SyncConflictRecord,
  type SyncEntityType,
  type SyncEventOperation,
  type TransactionItem,
  type V2Category,
  type V2CategoryType,
  type V2Transaction,
  type V2TransactionSource,
  type V2TransactionStatus,
  type V2TransactionType,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceRole,
} from "@budget-hub/shared";
import { getIntegrationConfig } from "../services/integrationConfig";
import {
  getActiveWorkspaceId,
  getDatabase,
  getOrCreateDeviceId,
  setActiveWorkspaceId,
} from "./database";
import {
  DEFAULT_LOCAL_USER_ID,
  FAMILY_WORKSPACE_ID,
  PERSONAL_WORKSPACE_ID,
} from "./migrations";

// ---------------------------------------------------------------------------
// Internal Sync Queue Helper (Strictly enforces Personal vs Family isolation)
// ---------------------------------------------------------------------------

export async function hasDedicatedPersonalSheet(): Promise<boolean> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ spreadsheet_id: string | null }>(
    "SELECT spreadsheet_id FROM workspace_integrations WHERE workspace_id = ? AND provider = 'google_sheets'",
    [PERSONAL_WORKSPACE_ID]
  );
  return Boolean(row?.spreadsheet_id?.trim());
}

async function enqueueFamilySyncEventInTx(params: {
  workspaceId: string;
  workspaceType: Workspace["type"];
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncEventOperation;
  revision: number;
  baseRevision: number;
  payload: unknown;
  now: string;
}): Promise<void> {
  const personalSheetConfigured =
    params.workspaceType === "personal" ? await hasDedicatedPersonalSheet() : false;
  if (!shouldEnqueueForWorkspace(params.workspaceType, { personalSheetConfigured })) {
    return; // Personal workspace NEVER enters sync_queue_v2 unless bound to its own dedicated sheet
  }
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO sync_queue_v2 (
      id, workspace_id, entity_type, entity_id, operation,
      revision, base_revision, payload_json, created_at,
      attempt_count, next_attempt_at, status, last_error_code
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'pending', NULL)`,
    [
      generateUuid(),
      params.workspaceId,
      params.entityType,
      params.entityId,
      params.operation,
      params.revision,
      params.baseRevision,
      JSON.stringify(params.payload),
      params.now,
    ]
  );
}

async function appendAuditLogInTx(params: {
  workspaceId: string;
  actorUserId: string;
  deviceId: string;
  action: string;
  entityType: string;
  entityId: string;
  now: string;
}): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO audit_logs (
      id, workspace_id, actor_user_id, device_id, action, entity_type, entity_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      generateUuid(),
      params.workspaceId,
      params.actorUserId,
      params.deviceId,
      params.action,
      params.entityType,
      params.entityId,
      params.now,
    ]
  );
}

// ---------------------------------------------------------------------------
// 1. Users & Workspaces
// ---------------------------------------------------------------------------

export async function upsertSignedInGoogleUser(params: {
  googleSubject: string;
  email: string;
  displayName: string;
  photoUrl?: string | null;
}): Promise<string> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const existing = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM users WHERE google_subject = ? OR id = ? ORDER BY google_subject IS NULL ASC LIMIT 1",
    [params.googleSubject, DEFAULT_LOCAL_USER_ID]
  );
  const userId = existing?.id ?? generateUuid();

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO users (
        id, google_subject, email, display_name, photo_url, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM users WHERE id = ?), ?), ?)`,
      [
        userId,
        params.googleSubject,
        params.email,
        params.displayName || params.email || "Pengguna",
        params.photoUrl ?? null,
        userId,
        now,
        now,
      ]
    );

    await db.runAsync(
      `UPDATE workspace_members
       SET display_name = ?, email = ?, updated_at = ?
       WHERE user_id = ?`,
      [params.displayName || params.email || "Saya", params.email, now, userId]
    );
  });

  return userId;
}

export async function getCurrentUser(): Promise<{
  id: string;
  google_subject: string | null;
  email: string | null;
  display_name: string | null;
}> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{
    id: string;
    google_subject: string | null;
    email: string | null;
    display_name: string | null;
  }>("SELECT id, google_subject, email, display_name FROM users ORDER BY google_subject IS NULL ASC LIMIT 1");

  return (
    row ?? {
      id: DEFAULT_LOCAL_USER_ID,
      google_subject: null,
      email: null,
      display_name: "Pemilik Perangkat",
    }
  );
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<Workspace>(
    `SELECT id, name, type, owner_user_id, currency_code, timezone, created_at, updated_at, deleted_at, is_mandatory, revision
     FROM workspaces
     WHERE deleted_at IS NULL
     ORDER BY CASE type WHEN 'personal' THEN 0 WHEN 'family' THEN 1 ELSE 2 END, created_at ASC`
  );
  return rows.map((r) => WorkspaceSchema.parse(r));
}

export async function getWorkspaceById(workspaceId: string): Promise<Workspace> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<Workspace>(
    `SELECT id, name, type, owner_user_id, currency_code, timezone, created_at, updated_at, deleted_at, is_mandatory, revision
     FROM workspaces WHERE id = ? AND deleted_at IS NULL`,
    [workspaceId]
  );
  if (row) return WorkspaceSchema.parse(row);

  const fallback = await db.getFirstAsync<Workspace>(
    `SELECT id, name, type, owner_user_id, currency_code, timezone, created_at, updated_at, deleted_at, is_mandatory, revision
     FROM workspaces WHERE deleted_at IS NULL LIMIT 1`
  );
  if (!fallback) {
    throw new Error("Workspace tidak ditemukan.");
  }
  return WorkspaceSchema.parse(fallback);
}

export async function getActiveWorkspace(): Promise<Workspace> {
  const activeId = await getActiveWorkspaceId();
  const ws = await getWorkspaceById(activeId);
  if (ws.id !== activeId) {
    await setActiveWorkspaceId(ws.id);
  }
  return ws;
}

export async function switchActiveWorkspace(workspaceId: string): Promise<Workspace> {
  const ws = await getWorkspaceById(workspaceId);
  await setActiveWorkspaceId(ws.id);
  return ws;
}

export async function updateWorkspaceName(workspaceId: string, name: string): Promise<void> {
  const clean = name.trim();
  if (!clean) throw new Error("Nama workspace tidak boleh kosong.");
  const db = await getDatabase();
  await db.runAsync("UPDATE workspaces SET name = ?, updated_at = ? WHERE id = ?", [
    clean,
    new Date().toISOString(),
    workspaceId,
  ]);
}

export async function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<WorkspaceMember>(
    `SELECT id, workspace_id, user_id, display_name, email, role, status, joined_at, created_at, updated_at
     FROM workspace_members
     WHERE workspace_id = ? AND status != 'removed'
     ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, display_name ASC`,
    [workspaceId]
  );
  return rows.map((r) => WorkspaceMemberSchema.parse(r));
}

export async function addOrUpdateFamilyMember(params: {
  workspaceId?: string;
  displayName: string;
  email: string;
  role: WorkspaceRole;
}): Promise<WorkspaceMember> {
  const wsId = params.workspaceId ?? FAMILY_WORKSPACE_ID;
  const cleanName = params.displayName.trim();
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanName) throw new Error("Nama anggota keluarga wajib diisi.");

  const db = await getDatabase();
  const now = new Date().toISOString();
  const userId = cleanEmail ? `usr-${cleanEmail}` : `usr-${generateUuid().slice(0, 8)}`;

  const existing = await db.getFirstAsync<{ id: string; created_at: string }>(
    "SELECT id, created_at FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
    [wsId, userId]
  );

  const member: WorkspaceMember = WorkspaceMemberSchema.parse({
    id: existing?.id ?? generateUuid(),
    workspace_id: wsId,
    user_id: userId,
    display_name: cleanName,
    email: cleanEmail,
    role: params.role,
    status: "active",
    joined_at: now,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  });

  await db.runAsync(
    `INSERT OR REPLACE INTO workspace_members (
      id, workspace_id, user_id, display_name, email, role, status, joined_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      member.id,
      member.workspace_id,
      member.user_id,
      member.display_name,
      member.email,
      member.role,
      member.status,
      member.joined_at,
      member.created_at,
      member.updated_at,
    ]
  );

  return member;
}

export async function updateWorkspaceMemberRole(
  memberId: string,
  role: Extract<WorkspaceRole, "admin" | "member">
): Promise<void> {
  const db = await getDatabase();
  const existing = await db.getFirstAsync<{ role: WorkspaceRole }>(
    "SELECT role FROM workspace_members WHERE id = ?",
    [memberId]
  );
  if (!existing) throw new Error("Anggota tidak ditemukan.");
  if (existing.role === "owner") throw new Error("Peran owner tidak dapat diubah.");
  await db.runAsync(
    "UPDATE workspace_members SET role = ?, updated_at = ? WHERE id = ?",
    [role, new Date().toISOString(), memberId]
  );
}

// ---------------------------------------------------------------------------
// 2. Accounts
// ---------------------------------------------------------------------------

interface RawAccountRow {
  id: string;
  workspace_id: string;
  name: string;
  type: AccountType;
  opening_balance: number;
  is_archived: number;
  created_at: string;
  updated_at: string;
  revision: number;
  origin_device_id: string;
  deleted_at: string | null;
}

function mapRawAccount(row: RawAccountRow): Account {
  return AccountSchema.parse({
    ...row,
    opening_balance: toIntegerRupiah(row.opening_balance),
    is_archived: row.is_archived === 1,
  });
}

export async function listAccounts(
  workspaceId: string,
  includeArchived = false
): Promise<Account[]> {
  const db = await getDatabase();
  const archiveFilter = includeArchived ? "" : "AND is_archived = 0";
  const rows = await db.getAllAsync<RawAccountRow>(
    `SELECT * FROM accounts
     WHERE workspace_id = ? AND deleted_at IS NULL ${archiveFilter}
     ORDER BY is_archived ASC, created_at ASC`,
    [workspaceId]
  );
  return rows.map(mapRawAccount);
}

export async function saveAccount(params: {
  id?: string;
  workspaceId: string;
  name: string;
  type: AccountType;
  openingBalance: number;
  isArchived?: boolean;
}): Promise<Account> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(params.workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const existing = params.id
    ? await db.getFirstAsync<RawAccountRow>("SELECT * FROM accounts WHERE id = ?", [params.id])
    : null;
  const baseRevision = existing?.revision ?? 0;

  const account = AccountSchema.parse({
    id: existing?.id ?? params.id ?? generateUuid(),
    workspace_id: ws.id,
    name: params.name.trim(),
    type: params.type,
    opening_balance: toIntegerRupiah(params.openingBalance),
    is_archived: params.isArchived ?? (existing ? existing.is_archived === 1 : false),
    created_at: existing?.created_at ?? now,
    updated_at: now,
    revision: baseRevision + 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO accounts (
        id, workspace_id, name, type, opening_balance, is_archived,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        account.id,
        account.workspace_id,
        account.name,
        account.type,
        account.opening_balance,
        account.is_archived ? 1 : 0,
        account.created_at,
        account.updated_at,
        account.revision,
        account.origin_device_id,
      ]
    );

    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "account",
      entityId: account.id,
      operation: "upsert",
      revision: account.revision,
      baseRevision,
      payload: account,
      now,
    });

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: existing ? "account.update" : "account.create",
      entityType: "account",
      entityId: account.id,
      now,
    });
  });

  return account;
}

// ---------------------------------------------------------------------------
// 3. Categories (with FR-CAT-03 Archive protection)
// ---------------------------------------------------------------------------

interface RawCategoryRow {
  id: string;
  workspace_id: string;
  group_name: string;
  name: string;
  type: V2CategoryType;
  parent_id: string | null;
  icon: string;
  color: string | null;
  is_system: number;
  is_archived: number;
  created_at: string;
  updated_at: string;
  revision: number;
  origin_device_id: string;
  deleted_at: string | null;
}

function mapRawCategory(row: RawCategoryRow): V2Category {
  return V2CategorySchema.parse({
    ...row,
    is_system: row.is_system === 1,
    is_archived: row.is_archived === 1,
  });
}

export async function listV2Categories(
  workspaceId: string,
  includeArchived = false
): Promise<V2Category[]> {
  const db = await getDatabase();
  const archiveFilter = includeArchived ? "" : "AND is_archived = 0";
  const rows = await db.getAllAsync<RawCategoryRow>(
    `SELECT * FROM categories
     WHERE workspace_id = ? AND deleted_at IS NULL ${archiveFilter}
     ORDER BY is_archived ASC, type ASC, group_name ASC, name ASC`,
    [workspaceId]
  );
  return rows.map(mapRawCategory);
}

export async function saveV2Category(params: {
  id?: string;
  workspaceId: string;
  groupName: string;
  name: string;
  type: V2CategoryType;
  icon?: string;
  color?: string | null;
  isArchived?: boolean;
}): Promise<V2Category> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(params.workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const existing = params.id
    ? await db.getFirstAsync<RawCategoryRow>("SELECT * FROM categories WHERE id = ?", [params.id])
    : null;
  const baseRevision = existing?.revision ?? 0;

  const category = V2CategorySchema.parse({
    id: existing?.id ?? params.id ?? generateUuid(),
    workspace_id: ws.id,
    group_name: params.groupName.trim() || "Lainnya",
    name: params.name.trim(),
    type: params.type,
    parent_id: existing?.parent_id ?? null,
    icon: params.icon?.trim() || existing?.icon || "tag",
    color: params.color ?? existing?.color ?? null,
    is_system: existing ? existing.is_system === 1 : false,
    is_archived: params.isArchived ?? (existing ? existing.is_archived === 1 : false),
    created_at: existing?.created_at ?? now,
    updated_at: now,
    revision: baseRevision + 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO categories (
        id, workspace_id, group_name, name, type, parent_id, icon, color,
        is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        category.id,
        category.workspace_id,
        category.group_name,
        category.name,
        category.type,
        category.parent_id,
        category.icon,
        category.color,
        category.is_system ? 1 : 0,
        category.is_archived ? 1 : 0,
        category.created_at,
        category.updated_at,
        category.revision,
        category.origin_device_id,
      ]
    );

    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "category",
      entityId: category.id,
      operation: "upsert",
      revision: category.revision,
      baseRevision,
      payload: category,
      now,
    });

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: existing ? "category.update" : "category.create",
      entityType: "category",
      entityId: category.id,
      now,
    });
  });

  return category;
}

/**
 * FR-CAT-03: Prevent deleting categories referenced by transactions; archive instead.
 */
export async function deleteOrArchiveV2Category(
  workspaceId: string,
  categoryId: string
): Promise<{ action: "archived" | "deleted" }> {
  const db = await getDatabase();
  const refRow = await db.getFirstAsync<{ c: number }>(
    "SELECT COUNT(*) AS c FROM transactions WHERE category_id = ? AND deleted_at IS NULL",
    [categoryId]
  );
  const existing = await db.getFirstAsync<RawCategoryRow>(
    "SELECT * FROM categories WHERE id = ? AND workspace_id = ?",
    [categoryId, workspaceId]
  );
  if (!existing) throw new Error("Kategori tidak ditemukan.");

  if ((refRow?.c ?? 0) > 0 || existing.is_system === 1) {
    await saveV2Category({
      id: existing.id,
      workspaceId,
      groupName: existing.group_name,
      name: existing.name,
      type: existing.type,
      icon: existing.icon,
      color: existing.color,
      isArchived: true,
    });
    return { action: "archived" };
  }

  const ws = await getWorkspaceById(workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const now = new Date().toISOString();
  const nextRev = existing.revision + 1;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE categories SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
      [now, nextRev, now, categoryId]
    );
    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "category",
      entityId: categoryId,
      operation: "delete",
      revision: nextRev,
      baseRevision: existing.revision,
      payload: { id: categoryId, deleted_at: now, revision: nextRev },
      now,
    });
  });

  return { action: "deleted" };
}

// ---------------------------------------------------------------------------
// 4. Transactions (Income, Expense, Transfer, OCR Drafts, Tombstones)
// ---------------------------------------------------------------------------

export interface V2TransactionRich extends V2Transaction {
  account_name: string;
  destination_account_name: string | null;
  category_name: string | null;
  savings_goal_name: string | null;
  receipt: ReceiptRecord | null;
  items: TransactionItem[];
}

export async function listV2Transactions(params: {
  workspaceId: string;
  startDate?: string | null;
  endDate?: string | null;
  accountId?: string | null;
  categoryId?: string | null;
  type?: V2TransactionType | null;
  status?: V2TransactionStatus | "all";
  searchQuery?: string | null;
  limit?: number;
}): Promise<V2TransactionRich[]> {
  const db = await getDatabase();
  const conditions = ["t.workspace_id = ?", "t.deleted_at IS NULL"];
  const args: (string | number)[] = [params.workspaceId];

  if (params.status && params.status !== "all") {
    conditions.push("t.status = ?");
    args.push(params.status);
  }
  if (params.startDate) {
    conditions.push("t.transaction_date >= ?");
    args.push(params.startDate);
  }
  if (params.endDate) {
    conditions.push("t.transaction_date <= ?");
    args.push(params.endDate);
  }
  if (params.accountId) {
    conditions.push("(t.account_id = ? OR t.destination_account_id = ?)");
    args.push(params.accountId, params.accountId);
  }
  if (params.categoryId) {
    conditions.push("t.category_id = ?");
    args.push(params.categoryId);
  }
  if (params.type) {
    conditions.push("t.type = ?");
    args.push(params.type);
  }
  if (params.searchQuery && params.searchQuery.trim()) {
    const q = `%${params.searchQuery.trim()}%`;
    conditions.push("(t.merchant LIKE ? OR t.note LIKE ?)");
    args.push(q, q);
  }

  const limitSql = params.limit ? `LIMIT ${Math.max(1, Math.floor(params.limit))}` : "";

  const [txRows, accounts, categories, receiptRows, goalRows] = await Promise.all([
    db.getAllAsync<V2Transaction>(
      `SELECT t.* FROM transactions t
       WHERE ${conditions.join(" AND ")}
       ORDER BY t.transaction_date DESC, t.updated_at DESC
       ${limitSql}`,
      args
    ),
    listAccounts(params.workspaceId, true),
    listV2Categories(params.workspaceId, true),
    db.getAllAsync<ReceiptRecord>(
      "SELECT * FROM receipts WHERE workspace_id = ? AND transaction_id IS NOT NULL",
      [params.workspaceId]
    ),
    db.getAllAsync<{ id: string; name: string }>(
      "SELECT id, name FROM savings_goals WHERE workspace_id = ?",
      [params.workspaceId]
    ),
  ]);

  const accMap = new Map(accounts.map((a) => [a.id, a.name]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const goalMap = new Map(goalRows.map((g) => [g.id, g.name]));
  const rcpMap = new Map<string, ReceiptRecord>();
  for (const r of receiptRows) {
    if (r.transaction_id) rcpMap.set(r.transaction_id, r);
  }

  return txRows.map((row) => {
    const parsed = V2TransactionSchema.parse({
      ...row,
      amount: toIntegerRupiah(row.amount),
      subtotal_amount:
        row.subtotal_amount !== null && row.subtotal_amount !== undefined
          ? toIntegerRupiah(row.subtotal_amount)
          : null,
      discount_amount:
        row.discount_amount !== null && row.discount_amount !== undefined
          ? toIntegerRupiah(row.discount_amount)
          : 0,
    });
    return {
      ...parsed,
      account_name: parsed.account_id ? (accMap.get(parsed.account_id) ?? "Akun") : "-",
      destination_account_name: parsed.destination_account_id
        ? (accMap.get(parsed.destination_account_id) ?? "Akun Tujuan")
        : null,
      category_name: parsed.category_id ? (catMap.get(parsed.category_id) ?? "Kategori") : null,
      savings_goal_name: parsed.savings_goal_id
        ? (goalMap.get(parsed.savings_goal_id) ?? "Target Tabungan")
        : null,
      receipt: rcpMap.get(parsed.id) ?? null,
      items: [],
    };
  });
}

export async function getTransactionItems(transactionId: string): Promise<TransactionItem[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<TransactionItem>(
    "SELECT * FROM transaction_items WHERE transaction_id = ? ORDER BY created_at ASC",
    [transactionId]
  );
  return rows.map((row) => ({
    ...row,
    unit_price:
      row.unit_price !== null && row.unit_price !== undefined
        ? toIntegerRupiah(row.unit_price)
        : null,
    line_total:
      row.line_total !== null && row.line_total !== undefined
        ? toIntegerRupiah(row.line_total)
        : null,
    line_subtotal:
      row.line_subtotal !== null && row.line_subtotal !== undefined
        ? toIntegerRupiah(row.line_subtotal)
        : null,
    discount_amount:
      row.discount_amount !== null && row.discount_amount !== undefined
        ? toIntegerRupiah(row.discount_amount)
        : 0,
    item_kind: row.item_kind === "service" ? "service" : "goods",
    unit_label: row.unit_label || "pcs",
  }));
}

export async function getV2TransactionById(
  workspaceId: string,
  txId: string
): Promise<V2TransactionRich | null> {
  const [list, items] = await Promise.all([
    listV2Transactions({ workspaceId, status: "all" }),
    getTransactionItems(txId),
  ]);
  const found = list.find((t) => t.id === txId);
  if (!found) return null;
  return { ...found, items };
}

async function syncTransactionSavingsGoalLinkInTx(params: {
  workspace: Workspace;
  transactionId: string;
  transactionDate: string;
  newGoalId: string | null;
  newAmount: number;
  now: string;
}): Promise<void> {
  const db = await getDatabase();

  // 1. Reverse any previously recorded contribution linked to this transactionId
  const prevContribs = await db.getAllAsync<{ id: string; goal_id: string; amount: number }>(
    "SELECT id, goal_id, amount FROM goal_contributions WHERE transaction_id = ?",
    [params.transactionId]
  );

  for (const prev of prevContribs) {
    await db.runAsync("DELETE FROM goal_contributions WHERE id = ?", [prev.id]);
    const prevGoal = await db.getFirstAsync<SavingsGoal>(
      "SELECT * FROM savings_goals WHERE id = ? AND deleted_at IS NULL",
      [prev.goal_id]
    );
    if (prevGoal) {
      const rolledBack = Math.max(
        0,
        toIntegerRupiah(prevGoal.current_amount ?? 0) - toIntegerRupiah(prev.amount)
      );
      const nextRev = prevGoal.revision + 1;
      await db.runAsync(
        "UPDATE savings_goals SET current_amount = ?, revision = ?, updated_at = ? WHERE id = ?",
        [rolledBack, nextRev, params.now, prevGoal.id]
      );
      // Only enqueue separate update if we aren't immediately re-applying to the same goal below
      if (prevGoal.id !== params.newGoalId) {
        await enqueueFamilySyncEventInTx({
          workspaceId: params.workspace.id,
          workspaceType: params.workspace.type,
          entityType: "savings_goal",
          entityId: prevGoal.id,
          operation: "upsert",
          revision: nextRev,
          baseRevision: prevGoal.revision,
          payload: {
            ...prevGoal,
            current_amount: rolledBack,
            revision: nextRev,
            updated_at: params.now,
          },
          now: params.now,
        });
      }
    }
  }

  // 2. Apply new contribution if linked to an active savings goal
  if (params.newGoalId && params.newAmount > 0) {
    const targetGoal = await db.getFirstAsync<SavingsGoal>(
      "SELECT * FROM savings_goals WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
      [params.newGoalId, params.workspace.id]
    );
    if (targetGoal) {
      const intAmt = toIntegerRupiah(params.newAmount);
      const updatedCurrent = toIntegerRupiah(targetGoal.current_amount ?? 0) + intAmt;
      const nextRev = targetGoal.revision + 1;

      await db.runAsync(
        `INSERT INTO goal_contributions (id, goal_id, transaction_id, amount, contribution_date, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [generateUuid(), targetGoal.id, params.transactionId, intAmt, params.transactionDate, params.now]
      );

      await db.runAsync(
        "UPDATE savings_goals SET current_amount = ?, revision = ?, updated_at = ? WHERE id = ?",
        [updatedCurrent, nextRev, params.now, targetGoal.id]
      );

      await enqueueFamilySyncEventInTx({
        workspaceId: params.workspace.id,
        workspaceType: params.workspace.type,
        entityType: "savings_goal",
        entityId: targetGoal.id,
        operation: "upsert",
        revision: nextRev,
        baseRevision: targetGoal.revision,
        payload: {
          ...targetGoal,
          current_amount: updatedCurrent,
          revision: nextRev,
          updated_at: params.now,
        },
        now: params.now,
      });
    }
  }
}

export async function saveV2Transaction(params: {
  id?: string;
  workspaceId: string;
  type: V2TransactionType;
  accountId: string;
  destinationAccountId?: string | null;
  categoryId?: string | null;
  savingsGoalId?: string | null;
  amount: number;
  subtotalAmount?: number | null;
  discountType?: DiscountType | null;
  discountValue?: number | null;
  discountAmount?: number;
  transactionDate: string;
  merchant?: string;
  note?: string;
  paymentMethod?: string;
  payerUserId?: string | null;
  beneficiaryUserId?: string | null;
  source?: V2TransactionSource;
  status?: V2TransactionStatus;
  localReceiptUri?: string | null;
  enableDriveUpload?: boolean;
  items?: ReadonlyArray<{
    catalogItemId?: string | null;
    name: string;
    itemKind?: BusinessItemKind;
    unitLabel?: string;
    quantityMilli?: number | null;
    unitPrice?: number | null;
    lineSubtotal?: number | null;
    discountType?: DiscountType | null;
    discountValue?: number | null;
    discountAmount?: number;
    lineTotal?: number | null;
  }>;
}): Promise<V2Transaction> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(params.workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const existing = params.id
    ? await db.getFirstAsync<V2Transaction>("SELECT * FROM transactions WHERE id = ?", [params.id])
    : null;
  const baseRevision = existing?.revision ?? 0;

  const subtotalAmount =
    params.subtotalAmount !== undefined
      ? params.subtotalAmount !== null
        ? toIntegerRupiah(params.subtotalAmount)
        : null
      : (existing?.subtotal_amount ?? null);
  const discountType =
    params.discountType !== undefined ? params.discountType : (existing?.discount_type ?? null);
  const discountValue =
    params.discountValue !== undefined
      ? params.discountValue !== null
        ? toIntegerRupiah(params.discountValue)
        : null
      : (existing?.discount_value ?? null);
  const discountAmount =
    params.discountAmount !== undefined
      ? toIntegerRupiah(params.discountAmount)
      : (existing?.discount_amount ?? 0);

  const tx = V2TransactionSchema.parse({
    id: existing?.id ?? params.id ?? generateUuid(),
    workspace_id: ws.id,
    type: params.type,
    account_id: params.accountId,
    destination_account_id: params.type === "transfer" ? (params.destinationAccountId ?? null) : null,
    category_id: params.categoryId ?? null,
    savings_goal_id: params.type === "transfer" ? (params.savingsGoalId ?? null) : null,
    amount: toIntegerRupiah(params.amount),
    subtotal_amount: subtotalAmount,
    discount_type: discountAmount > 0 ? discountType : null,
    discount_value: discountAmount > 0 ? discountValue : null,
    discount_amount: discountAmount,
    transaction_date: params.transactionDate,
    merchant: (params.merchant ?? "").trim(),
    note: (params.note ?? "").trim(),
    payment_method: (params.paymentMethod ?? "CASH").trim().toUpperCase(),
    payer_user_id: params.payerUserId ?? null,
    beneficiary_user_id: params.beneficiaryUserId ?? null,
    source: params.source ?? existing?.source ?? "manual",
    status: params.status ?? "posted",
    created_by_user_id: existing?.created_by_user_id ?? user.id,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    revision: baseRevision + 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO transactions (
        id, workspace_id, type, account_id, destination_account_id, category_id, savings_goal_id,
        amount, subtotal_amount, discount_type, discount_value, discount_amount,
        transaction_date, merchant, note, payment_method,
        payer_user_id, beneficiary_user_id, source, status, created_by_user_id,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        tx.id,
        tx.workspace_id,
        tx.type,
        tx.account_id,
        tx.destination_account_id,
        tx.category_id,
        tx.savings_goal_id,
        tx.amount,
        tx.subtotal_amount ?? null,
        tx.discount_type ?? null,
        tx.discount_value ?? null,
        tx.discount_amount ?? 0,
        tx.transaction_date,
        tx.merchant,
        tx.note,
        tx.payment_method,
        tx.payer_user_id,
        tx.beneficiary_user_id,
        tx.source,
        tx.status,
        tx.created_by_user_id,
        tx.created_at,
        tx.updated_at,
        tx.revision,
        tx.origin_device_id,
      ]
    );

    await syncTransactionSavingsGoalLinkInTx({
      workspace: ws,
      transactionId: tx.id,
      transactionDate: tx.transaction_date,
      newGoalId: tx.status === "posted" && tx.type === "transfer" ? tx.savings_goal_id : null,
      newAmount: tx.status === "posted" && tx.type === "transfer" ? tx.amount : 0,
      now,
    });

    let persistedItems: TransactionItem[] | undefined;
    if (params.items !== undefined) {
      persistedItems = [];
      await db.runAsync("DELETE FROM transaction_items WHERE transaction_id = ?", [tx.id]);
      for (const item of params.items) {
        if (!item.name.trim()) continue;
        const itemId = generateUuid();
        const qtyMilli = item.quantityMilli ?? null;
        const unitPrice =
          item.unitPrice !== null && item.unitPrice !== undefined
            ? toIntegerRupiah(item.unitPrice)
            : null;
        const lineTotal =
          item.lineTotal !== null && item.lineTotal !== undefined
            ? toIntegerRupiah(item.lineTotal)
            : null;
        const lineSubtotal =
          item.lineSubtotal !== null && item.lineSubtotal !== undefined
            ? toIntegerRupiah(item.lineSubtotal)
            : lineTotal;
        const itemDiscAmt =
          item.discountAmount !== undefined ? toIntegerRupiah(item.discountAmount) : 0;
        const itemDiscType = itemDiscAmt > 0 ? (item.discountType ?? null) : null;
        const itemDiscVal =
          itemDiscAmt > 0 && item.discountValue !== null && item.discountValue !== undefined
            ? toIntegerRupiah(item.discountValue)
            : null;
        const itemKind: BusinessItemKind = item.itemKind === "service" ? "service" : "goods";
        const unitLabel = item.unitLabel?.trim() || (itemKind === "service" ? "jasa" : "pcs");
        const catalogItemId = item.catalogItemId ?? null;

        await db.runAsync(
          `INSERT INTO transaction_items (
            id, transaction_id, name, quantity_milli, unit_price, line_total,
            catalog_item_id, item_kind, unit_label, discount_type, discount_value, discount_amount, line_subtotal,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            itemId,
            tx.id,
            item.name.trim(),
            qtyMilli,
            unitPrice,
            lineTotal,
            catalogItemId,
            itemKind,
            unitLabel,
            itemDiscType,
            itemDiscVal,
            itemDiscAmt,
            lineSubtotal,
            now,
            now,
          ]
        );
        persistedItems.push({
          id: itemId,
          transaction_id: tx.id,
          name: item.name.trim(),
          quantity_milli: qtyMilli,
          unit_price: unitPrice,
          line_total: lineTotal,
          catalog_item_id: catalogItemId,
          item_kind: itemKind,
          unit_label: unitLabel,
          discount_type: itemDiscType,
          discount_value: itemDiscVal,
          discount_amount: itemDiscAmt,
          line_subtotal: lineSubtotal,
          created_at: now,
          updated_at: now,
        });
      }
    }

    if (params.localReceiptUri) {
      const existingRcp = await db.getFirstAsync<{ id: string; drive_file_id: string | null }>(
        "SELECT id, drive_file_id FROM receipts WHERE transaction_id = ?",
        [tx.id]
      );
      const uploadStatus = existingRcp?.drive_file_id
        ? "uploaded"
        : params.enableDriveUpload && ws.type !== "personal"
          ? "pending_upload"
          : "local_only";

      await db.runAsync(
        `INSERT OR REPLACE INTO receipts (
          id, workspace_id, transaction_id, local_uri, drive_file_id, drive_file_url,
          mime_type, file_size, checksum, upload_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?, ?)`,
        [
          existingRcp?.id ?? generateUuid(),
          ws.id,
          tx.id,
          params.localReceiptUri,
          existingRcp?.drive_file_id ?? null,
          params.localReceiptUri.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
          uploadStatus,
          now,
          now,
        ]
      );
    }

    // Never sync unconfirmed OCR drafts; only posted records enter Family/Business sync queue
    if (tx.status === "posted") {
      await enqueueFamilySyncEventInTx({
        workspaceId: ws.id,
        workspaceType: ws.type,
        entityType: "transaction",
        entityId: tx.id,
        operation: "upsert",
        revision: tx.revision,
        baseRevision,
        payload: persistedItems !== undefined ? { ...tx, items: persistedItems } : tx,
        now,
      });
    }

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: existing ? "transaction.update" : `transaction.create.${tx.status}`,
      entityType: "transaction",
      entityId: tx.id,
      now,
    });
  });

  return tx;
}

export async function softDeleteV2Transaction(
  workspaceId: string,
  txId: string
): Promise<void> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const existing = await db.getFirstAsync<V2Transaction>(
    "SELECT * FROM transactions WHERE id = ? AND workspace_id = ?",
    [txId, workspaceId]
  );
  if (!existing || existing.deleted_at !== null) return;

  const nextRevision = existing.revision + 1;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE transactions SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
      [now, nextRevision, now, txId]
    );

    await syncTransactionSavingsGoalLinkInTx({
      workspace: ws,
      transactionId: txId,
      transactionDate: existing.transaction_date,
      newGoalId: null,
      newAmount: 0,
      now,
    });

    if (existing.status === "posted") {
      await enqueueFamilySyncEventInTx({
        workspaceId: ws.id,
        workspaceType: ws.type,
        entityType: "transaction",
        entityId: txId,
        operation: "delete",
        revision: nextRevision,
        baseRevision: existing.revision,
        payload: {
          ...existing,
          revision: nextRevision,
          updated_at: now,
          deleted_at: now,
        },
        now,
      });
    }

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: "transaction.soft_delete",
      entityType: "transaction",
      entityId: txId,
      now,
    });
  });
}

// ---------------------------------------------------------------------------
// 5. Monthly Budgets, Savings Goals & Dashboard Aggregations
// ---------------------------------------------------------------------------

export function getMonthDateBounds(year: number, month: number): {
  startDate: string;
  endDate: string;
} {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
  };
}

export async function listMonthlyBudgetLines(
  workspaceId: string,
  year: number,
  month: number
): Promise<{ budget: MonthlyBudget | null; lines: BudgetLine[] }> {
  const db = await getDatabase();
  const { startDate } = getMonthDateBounds(year, month);
  const budgetRow = await db.getFirstAsync<MonthlyBudget>(
    `SELECT * FROM budgets
     WHERE workspace_id = ? AND period_type = 'monthly' AND period_start = ? AND deleted_at IS NULL`,
    [workspaceId, startDate]
  );

  if (!budgetRow) {
    return { budget: null, lines: [] };
  }

  const lines = await db.getAllAsync<BudgetLine>(
    "SELECT * FROM budget_lines WHERE budget_id = ?",
    [budgetRow.id]
  );

  return {
    budget: MonthlyBudgetSchema.parse(budgetRow),
    lines: lines.map((l) =>
      BudgetLineSchema.parse({ ...l, amount: toIntegerRupiah(l.amount) })
    ),
  };
}

export async function saveMonthlyBudget(params: {
  workspaceId: string;
  year: number;
  month: number;
  items: ReadonlyArray<{ categoryId: string; amount: number; notes?: string }>;
}): Promise<MonthlyBudget> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(params.workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();
  const mm = String(params.month).padStart(2, "0");
  const { startDate, endDate } = getMonthDateBounds(params.year, params.month);

  const existing = await db.getFirstAsync<MonthlyBudget>(
    `SELECT * FROM budgets
     WHERE workspace_id = ? AND period_type = 'monthly' AND period_start = ?`,
    [ws.id, startDate]
  );
  const baseRevision = existing?.revision ?? 0;

  const budget = MonthlyBudgetSchema.parse({
    id: existing?.id ?? `${ws.id}-bud-${params.year}-${mm}`,
    workspace_id: ws.id,
    name: `Anggaran ${params.year}-${mm}`,
    period_type: "monthly",
    period_start: startDate,
    period_end: endDate,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    revision: baseRevision + 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO budgets (
        id, workspace_id, name, period_type, period_start, period_end,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, 'monthly', ?, ?, ?, ?, ?, ?, NULL)`,
      [
        budget.id,
        budget.workspace_id,
        budget.name,
        budget.period_start,
        budget.period_end,
        budget.created_at,
        budget.updated_at,
        budget.revision,
        budget.origin_device_id,
      ]
    );

    const savedLines: BudgetLine[] = [];
    for (const item of params.items) {
      const line = BudgetLineSchema.parse({
        id: `${budget.id}-${item.categoryId}`,
        budget_id: budget.id,
        category_id: item.categoryId,
        amount: toIntegerRupiah(Math.max(0, item.amount)),
        notes: item.notes ?? "",
        created_at: now,
        updated_at: now,
      });
      savedLines.push(line);

      await db.runAsync(
        `INSERT OR REPLACE INTO budget_lines (
          id, budget_id, category_id, amount, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          line.id,
          line.budget_id,
          line.category_id,
          line.amount,
          line.notes,
          line.created_at,
          line.updated_at,
        ]
      );
    }

    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "budget",
      entityId: budget.id,
      operation: "upsert",
      revision: budget.revision,
      baseRevision,
      payload: { budget, lines: savedLines },
      now,
    });

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: "budget.save_monthly",
      entityType: "budget",
      entityId: budget.id,
      now,
    });
  });

  return budget;
}

export interface SavingsGoalRich extends SavingsGoal {
  contributed_amount: number;
  linked_account_name: string | null;
}

export async function listSavingsGoals(
  workspaceId: string
): Promise<SavingsGoalRich[]> {
  const db = await getDatabase();
  const [goals, contribs, accounts] = await Promise.all([
    db.getAllAsync<SavingsGoal>(
      `SELECT * FROM savings_goals
       WHERE workspace_id = ? AND deleted_at IS NULL
       ORDER BY CASE WHEN target_date IS NULL THEN 1 ELSE 0 END, target_date ASC, created_at DESC`,
      [workspaceId]
    ),
    db.getAllAsync<{ goal_id: string; total: number }>(
      "SELECT goal_id, SUM(amount) AS total FROM goal_contributions GROUP BY goal_id"
    ),
    listAccounts(workspaceId, true),
  ]);

  const contribMap = new Map(
    contribs.map((c) => [c.goal_id, toIntegerRupiah(c.total ?? 0)])
  );
  const accMap = new Map(accounts.map((a) => [a.id, a.name]));

  return goals.map((g) => {
    const rawCurrent =
      typeof g.current_amount === "number"
        ? toIntegerRupiah(g.current_amount)
        : (contribMap.get(g.id) ?? 0);
    const parsed = SavingsGoalSchema.parse({
      ...g,
      target_amount: toIntegerRupiah(g.target_amount),
      current_amount: Math.max(0, rawCurrent),
    });
    return {
      ...parsed,
      contributed_amount: parsed.current_amount,
      linked_account_name: parsed.linked_account_id
        ? (accMap.get(parsed.linked_account_id) ?? null)
        : null,
    };
  });
}

async function reconcileGoalContributionsInTx(
  goalId: string,
  targetBalance: number,
  now: string
): Promise<void> {
  const db = await getDatabase();
  const sumRow = await db.getFirstAsync<{ total: number | null }>(
    "SELECT SUM(amount) AS total FROM goal_contributions WHERE goal_id = ?",
    [goalId]
  );
  const currentContribSum = toIntegerRupiah(sumRow?.total ?? 0);
  if (currentContribSum === targetBalance) return;

  if (targetBalance > currentContribSum) {
    await db.runAsync(
      `INSERT INTO goal_contributions (id, goal_id, transaction_id, amount, contribution_date, created_at)
       VALUES (?, ?, NULL, ?, ?, ?)`,
      [generateUuid(), goalId, targetBalance - currentContribSum, now.slice(0, 10), now]
    );
  } else {
    // Direct balance reduction or reset: replace contribution ledger with clean baseline entry (if > 0)
    await db.runAsync("DELETE FROM goal_contributions WHERE goal_id = ?", [goalId]);
    if (targetBalance > 0) {
      await db.runAsync(
        `INSERT INTO goal_contributions (id, goal_id, transaction_id, amount, contribution_date, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`,
        [generateUuid(), goalId, targetBalance, now.slice(0, 10), now]
      );
    }
  }
}

export async function saveSavingsGoal(params: {
  id?: string;
  workspaceId: string;
  name: string;
  targetAmount: number;
  currentAmount?: number;
  targetDate?: string | null;
  linkedAccountId?: string | null;
}): Promise<SavingsGoal> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(params.workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const existing = params.id
    ? await db.getFirstAsync<SavingsGoal>("SELECT * FROM savings_goals WHERE id = ?", [params.id])
    : null;
  const baseRevision = existing?.revision ?? 0;

  const cleanTargetDate =
    params.targetDate && params.targetDate.trim() ? params.targetDate.trim() : null;
  const resolvedCurrent =
    params.currentAmount !== undefined
      ? toIntegerRupiah(params.currentAmount)
      : toIntegerRupiah(existing?.current_amount ?? 0);

  if (resolvedCurrent < 0) {
    throw new Error("Saldo tabungan tidak boleh negatif.");
  }

  const goal = SavingsGoalSchema.parse({
    id: existing?.id ?? generateUuid(),
    workspace_id: ws.id,
    name: params.name.trim(),
    target_amount: toIntegerRupiah(params.targetAmount),
    current_amount: resolvedCurrent,
    target_date: cleanTargetDate,
    linked_account_id: params.linkedAccountId ?? null,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    revision: baseRevision + 1,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO savings_goals (
        id, workspace_id, name, target_amount, current_amount, target_date, linked_account_id,
        created_at, updated_at, revision, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        goal.id,
        goal.workspace_id,
        goal.name,
        goal.target_amount,
        goal.current_amount,
        goal.target_date,
        goal.linked_account_id,
        goal.created_at,
        goal.updated_at,
        goal.revision,
      ]
    );

    await reconcileGoalContributionsInTx(goal.id, goal.current_amount, now);

    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "savings_goal",
      entityId: goal.id,
      operation: "upsert",
      revision: goal.revision,
      baseRevision,
      payload: goal,
      now,
    });

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: existing ? "savings_goal.update" : "savings_goal.create",
      entityType: "savings_goal",
      entityId: goal.id,
      now,
    });
  });

  return goal;
}

export async function updateSavingsGoalBalance(params: {
  workspaceId: string;
  goalId: string;
  mode: "set" | "add" | "subtract";
  amount: number;
}): Promise<SavingsGoal> {
  const db = await getDatabase();
  const existing = await db.getFirstAsync<SavingsGoal>(
    "SELECT * FROM savings_goals WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    [params.goalId, params.workspaceId]
  );
  if (!existing) {
    throw new Error("Target tabungan tidak ditemukan.");
  }

  const intInput = toIntegerRupiah(params.amount);
  if (params.mode === "set" && intInput < 0) {
    throw new Error("Saldo tabungan tidak boleh negatif.");
  }
  if ((params.mode === "add" || params.mode === "subtract") && intInput <= 0) {
    throw new Error("Nominal perubahan saldo harus lebih dari 0.");
  }

  const prevBalance = toIntegerRupiah(existing.current_amount ?? 0);
  const nextBalance =
    params.mode === "set"
      ? intInput
      : params.mode === "add"
        ? prevBalance + intInput
        : prevBalance - intInput;

  if (nextBalance < 0) {
    throw new Error("Nominal pengurangan melebihi saldo tabungan saat ini.");
  }

  return saveSavingsGoal({
    id: existing.id,
    workspaceId: params.workspaceId,
    name: existing.name,
    targetAmount: existing.target_amount,
    currentAmount: nextBalance,
    targetDate: existing.target_date,
    linkedAccountId: existing.linked_account_id,
  });
}

export async function softDeleteSavingsGoal(
  workspaceId: string,
  goalId: string
): Promise<void> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const existing = await db.getFirstAsync<SavingsGoal>(
    "SELECT * FROM savings_goals WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    [goalId, workspaceId]
  );
  if (!existing) return;

  const nextRevision = existing.revision + 1;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE savings_goals SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
      [now, nextRevision, now, goalId]
    );

    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "savings_goal",
      entityId: goalId,
      operation: "delete",
      revision: nextRevision,
      baseRevision: existing.revision,
      payload: {
        ...existing,
        revision: nextRevision,
        updated_at: now,
        deleted_at: now,
      },
      now,
    });

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: "savings_goal.soft_delete",
      entityType: "savings_goal",
      entityId: goalId,
      now,
    });
  });
}

export async function addGoalContribution(params: {
  goalId: string;
  amount: number;
  workspaceId?: string;
}): Promise<void> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ workspace_id: string }>(
    "SELECT workspace_id FROM savings_goals WHERE id = ?",
    [params.goalId]
  );
  const wsId = params.workspaceId ?? row?.workspace_id;
  if (!wsId) return;
  await updateSavingsGoalBalance({
    workspaceId: wsId,
    goalId: params.goalId,
    mode: "add",
    amount: params.amount,
  });
}

export interface WorkspaceDashboardData {
  workspace: Workspace;
  total_balance: number;
  account_balances: AccountBalanceSummary[];
  cashflow: PeriodCashflowSummary;
  budget_progress: {
    total_budget: number;
    total_used: number;
    total_remaining: number;
    overall_pct: number;
    items: CategoryBudgetProgressItem[];
  };
  recent_transactions: V2TransactionRich[];
  draft_count: number;
  unresolved_conflicts_count: number;
}

export async function getWorkspaceDashboardData(params: {
  workspaceId: string;
  year: number;
  month: number;
}): Promise<WorkspaceDashboardData> {
  const db = await getDatabase();
  const ws = await getWorkspaceById(params.workspaceId);
  const { startDate, endDate } = getMonthDateBounds(params.year, params.month);

  const [accounts, categories, allTxs, budgetData, recentTxs, draftRow, conflictRow] =
    await Promise.all([
      listAccounts(ws.id, false),
      listV2Categories(ws.id, false),
      db.getAllAsync<V2Transaction>(
        "SELECT * FROM transactions WHERE workspace_id = ? AND deleted_at IS NULL AND status = 'posted'",
        [ws.id]
      ),
      listMonthlyBudgetLines(ws.id, params.year, params.month),
      listV2Transactions({
        workspaceId: ws.id,
        status: "posted",
        limit: 8,
      }),
      db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM transactions WHERE workspace_id = ? AND deleted_at IS NULL AND status = 'draft'",
        [ws.id]
      ),
      db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM sync_conflicts WHERE workspace_id = ? AND resolved_at IS NULL",
        [ws.id]
      ),
    ]);

  const parsedTxs = allTxs.map((t) =>
    V2TransactionSchema.parse({ ...t, amount: toIntegerRupiah(t.amount) })
  );

  const accountBalances = calculateAccountBalances(accounts, parsedTxs);
  const totalBalance = accountBalances.reduce((sum, item) => sum + item.current_balance, 0);
  const cashflow = calculatePeriodCashflow(parsedTxs, startDate, endDate);
  const budgetProgress = calculateCategoryBudgetProgress({
    categories,
    budgetLines: budgetData.lines,
    transactions: parsedTxs,
    startDate,
    endDate,
  });

  return {
    workspace: ws,
    total_balance: totalBalance,
    account_balances: accountBalances,
    cashflow,
    budget_progress: budgetProgress,
    recent_transactions: recentTxs,
    draft_count: draftRow?.c ?? 0,
    unresolved_conflicts_count: conflictRow?.c ?? 0,
  };
}

export type SyncConflictWithWorkspace = SyncConflictRecord & {
  workspace_name: string;
};

export async function listUnresolvedConflicts(
  workspaceId?: string
): Promise<SyncConflictRecord[]> {
  const db = await getDatabase();
  if (workspaceId) {
    return db.getAllAsync<SyncConflictRecord>(
      `SELECT * FROM sync_conflicts
       WHERE workspace_id = ? AND resolved_at IS NULL
       ORDER BY detected_at DESC`,
      [workspaceId]
    );
  }
  return db.getAllAsync<SyncConflictRecord>(
    `SELECT * FROM sync_conflicts
     WHERE resolved_at IS NULL
     ORDER BY detected_at DESC`
  );
}

export async function listAllUnresolvedConflictsWithWorkspace(): Promise<
  SyncConflictWithWorkspace[]
> {
  const db = await getDatabase();
  return db.getAllAsync<SyncConflictWithWorkspace>(
    `SELECT c.*, COALESCE(w.name, c.workspace_id) AS workspace_name
     FROM sync_conflicts c
     LEFT JOIN workspaces w ON w.id = c.workspace_id
     WHERE c.resolved_at IS NULL
     ORDER BY c.detected_at DESC`
  );
}

// ---------------------------------------------------------------------------
// 6. Deprecated Revisi S2 Read-Only Archive
// ---------------------------------------------------------------------------

export interface ArchivedRevisionItem {
  revision_id: string;
  fiscal_year: number;
  semester: string;
  category_id: string;
  old_amount: number;
  new_amount: number;
  delta: number;
  reason: string;
  approved_by: string;
  approved_at: string;
}

export async function listArchivedSemesterRevisions(): Promise<ArchivedRevisionItem[]> {
  const db = await getDatabase();
  try {
    return await db.getAllAsync<ArchivedRevisionItem>(
      `SELECT revision_id, fiscal_year, semester, category_id,
              CAST(ROUND(old_amount) AS INTEGER) AS old_amount,
              CAST(ROUND(new_amount) AS INTEGER) AS new_amount,
              CAST(ROUND(delta) AS INTEGER) AS delta,
              reason, approved_by, approved_at
       FROM local_budget_revisions
       ORDER BY approved_at DESC`
    );
  } catch {
    return [];
  }
}

export { FAMILY_WORKSPACE_ID, PERSONAL_WORKSPACE_ID };

// ---------------------------------------------------------------------------
// 7. Personal <-> Family Explicit Bridge & Consolidated Local Overview
// ---------------------------------------------------------------------------

/**
 * Computes device-local consolidated net worth & deduplicated monthly cashflow
 * across Personal and Family workspaces. Read-only local query; never synced.
 */
export async function getConsolidatedLocalOverview(params: {
  year: number;
  month: number;
}): Promise<ConsolidatedLocalOverview> {
  const db = await getDatabase();
  const { startDate, endDate } = getMonthDateBounds(params.year, params.month);

  const [personalAccounts, familyAccounts, personalTxRows, familyTxRows] =
    await Promise.all([
      listAccounts(PERSONAL_WORKSPACE_ID, false),
      listAccounts(FAMILY_WORKSPACE_ID, false),
      db.getAllAsync<V2Transaction>(
        "SELECT * FROM transactions WHERE workspace_id = ? AND deleted_at IS NULL AND status = 'posted'",
        [PERSONAL_WORKSPACE_ID]
      ),
      db.getAllAsync<V2Transaction>(
        "SELECT * FROM transactions WHERE workspace_id = ? AND deleted_at IS NULL AND status = 'posted'",
        [FAMILY_WORKSPACE_ID]
      ),
    ]);

  const personalTransactions = personalTxRows.map((t) =>
    V2TransactionSchema.parse({ ...t, amount: toIntegerRupiah(t.amount) })
  );
  const familyTransactions = familyTxRows.map((t) =>
    V2TransactionSchema.parse({ ...t, amount: toIntegerRupiah(t.amount) })
  );

  return calculateConsolidatedOverview({
    personalAccounts,
    personalTransactions,
    familyAccounts,
    familyTransactions,
    startDate,
    endDate,
  });
}

/**
 * Feature 1 (FR-WS-05): Explicit atomic contribution from a Personal account into a Family account.
 * - Deducts Personal account via a private local expense (NEVER enters Family sync queue).
 * - Credits Family account via a Family income record (enqueued for Family Sheets sync).
 */
export async function contributePersonalToFamily(params: {
  personalAccountId: string;
  familyAccountId: string;
  amount: number;
  transactionDate: string;
  contributorName?: string;
  payerUserId?: string | null;
  note?: string;
}): Promise<{ personalTxId: string; familyTxId: string }> {
  const intAmount = toIntegerRupiah(params.amount);
  if (intAmount <= 0) {
    throw new Error("Nominal setoran ke Kas Keluarga harus lebih dari 0.");
  }

  const db = await getDatabase();
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const personalContribCatId = `${PERSONAL_WORKSPACE_ID}-CAT-FAMILY-CONTRIB`;
  const familyContribCatId = `${FAMILY_WORKSPACE_ID}-CAT-MEMBER-CONTRIB`;

  const personalTxId = generateUuid();
  const familyTxId = generateUuid();
  const cleanNote = (params.note ?? "").trim() || "Setoran Kas Keluarga";
  const contributorLabel =
    (params.contributorName ?? "").trim() || user.display_name || "Anggota Keluarga";

  await db.withTransactionAsync(async () => {
    // 1. Ensure Personal expense category exists (strictly local, no sync)
    await db.runAsync(
      `INSERT OR IGNORE INTO categories (
        id, workspace_id, group_name, name, type, parent_id, icon, color,
        is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, 'Keluarga & Rumah Tangga', 'Kontribusi Kas Keluarga', 'expense', NULL, 'family', NULL, 1, 0, ?, ?, 1, ?, NULL)`,
      [personalContribCatId, PERSONAL_WORKSPACE_ID, now, now, deviceId]
    );

    // 2. Ensure Family income category exists (enqueue category if newly created)
    const existingFamCat = await db.getFirstAsync<{ id: string }>(
      "SELECT id FROM categories WHERE id = ?",
      [familyContribCatId]
    );
    if (!existingFamCat) {
      const famCat = V2CategorySchema.parse({
        id: familyContribCatId,
        workspace_id: FAMILY_WORKSPACE_ID,
        group_name: "Pemasukan",
        name: "Iuran & Setoran Anggota",
        type: "income",
        parent_id: null,
        icon: "wallet",
        color: null,
        is_system: true,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: deviceId,
        deleted_at: null,
      });
      await db.runAsync(
        `INSERT INTO categories (
          id, workspace_id, group_name, name, type, parent_id, icon, color,
          is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 1, 0, ?, ?, 1, ?, NULL)`,
        [
          famCat.id,
          famCat.workspace_id,
          famCat.group_name,
          famCat.name,
          famCat.type,
          famCat.icon,
          now,
          now,
          deviceId,
        ]
      );
      await enqueueFamilySyncEventInTx({
        workspaceId: FAMILY_WORKSPACE_ID,
        workspaceType: "family",
        entityType: "category",
        entityId: famCat.id,
        operation: "upsert",
        revision: 1,
        baseRevision: 0,
        payload: famCat,
        now,
      });
    }

    // 3. Create Personal Expense (NEVER enters sync_queue_v2!)
    const personalTx = V2TransactionSchema.parse({
      id: personalTxId,
      workspace_id: PERSONAL_WORKSPACE_ID,
      type: "expense",
      account_id: params.personalAccountId,
      destination_account_id: null,
      category_id: personalContribCatId,
      savings_goal_id: null,
      amount: intAmount,
      transaction_date: params.transactionDate,
      merchant: "Kas Keluarga",
      note: `${cleanNote} ${PERSONAL_TO_FAMILY_CONTRIBUTION_TAG}`,
      payment_method: "TRANSFER",
      payer_user_id: null,
      beneficiary_user_id: null,
      source: "manual",
      status: "posted",
      created_by_user_id: user.id,
      created_at: now,
      updated_at: now,
      revision: 1,
      origin_device_id: deviceId,
      deleted_at: null,
    });

    await db.runAsync(
      `INSERT INTO transactions (
        id, workspace_id, type, account_id, destination_account_id, category_id, savings_goal_id,
        amount, transaction_date, merchant, note, payment_method,
        payer_user_id, beneficiary_user_id, source, status, created_by_user_id,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, 'manual', 'posted', ?, ?, ?, 1, ?, NULL)`,
      [
        personalTx.id,
        personalTx.workspace_id,
        personalTx.type,
        personalTx.account_id,
        personalTx.category_id,
        personalTx.amount,
        personalTx.transaction_date,
        personalTx.merchant,
        personalTx.note,
        personalTx.payment_method,
        personalTx.created_by_user_id,
        now,
        now,
        deviceId,
      ]
    );

    // 4. Create Family Income (enqueued to Family sync_queue_v2 without exposing Personal account details)
    const familyTx = V2TransactionSchema.parse({
      id: familyTxId,
      workspace_id: FAMILY_WORKSPACE_ID,
      type: "income",
      account_id: params.familyAccountId,
      destination_account_id: null,
      category_id: familyContribCatId,
      savings_goal_id: null,
      amount: intAmount,
      transaction_date: params.transactionDate,
      merchant: `Setoran: ${contributorLabel}`,
      note: cleanNote,
      payment_method: "TRANSFER",
      payer_user_id: params.payerUserId ?? user.id,
      beneficiary_user_id: null,
      source: "manual",
      status: "posted",
      created_by_user_id: user.id,
      created_at: now,
      updated_at: now,
      revision: 1,
      origin_device_id: deviceId,
      deleted_at: null,
    });

    await db.runAsync(
      `INSERT INTO transactions (
        id, workspace_id, type, account_id, destination_account_id, category_id, savings_goal_id,
        amount, transaction_date, merchant, note, payment_method,
        payer_user_id, beneficiary_user_id, source, status, created_by_user_id,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, 'manual', 'posted', ?, ?, ?, 1, ?, NULL)`,
      [
        familyTx.id,
        familyTx.workspace_id,
        familyTx.type,
        familyTx.account_id,
        familyTx.category_id,
        familyTx.amount,
        familyTx.transaction_date,
        familyTx.merchant,
        familyTx.note,
        familyTx.payment_method,
        familyTx.payer_user_id,
        familyTx.created_by_user_id,
        now,
        now,
        deviceId,
      ]
    );

    await enqueueFamilySyncEventInTx({
      workspaceId: FAMILY_WORKSPACE_ID,
      workspaceType: "family",
      entityType: "transaction",
      entityId: familyTx.id,
      operation: "upsert",
      revision: 1,
      baseRevision: 0,
      payload: familyTx,
      now,
    });

    await appendAuditLogInTx({
      workspaceId: PERSONAL_WORKSPACE_ID,
      actorUserId: user.id,
      deviceId,
      action: "bridge.personal_to_family_out",
      entityType: "transaction",
      entityId: personalTx.id,
      now,
    });
    await appendAuditLogInTx({
      workspaceId: FAMILY_WORKSPACE_ID,
      actorUserId: user.id,
      deviceId,
      action: "bridge.personal_to_family_in",
      entityType: "transaction",
      entityId: familyTx.id,
      now,
    });
  });

  return { personalTxId, familyTxId };
}

/**
 * Finds or creates the dedicated "Talangan Anggota (Reimburse)" account in Family workspace.
 */
export async function ensureFamilyReimbursementAccount(): Promise<Account> {
  const reimburseId = `${FAMILY_WORKSPACE_ID}-acc-reimburse`;
  const existingList = await listAccounts(FAMILY_WORKSPACE_ID, true);
  const found = existingList.find((a) => a.id === reimburseId && !a.is_archived);
  if (found) return found;

  return saveAccount({
    id: reimburseId,
    workspaceId: FAMILY_WORKSPACE_ID,
    name: "Talangan Anggota (Reimburse)",
    type: "other",
    openingBalance: 0,
    isArchived: false,
  });
}

/**
 * Feature 2 (FR-WS-05): Explicitly shares/copies a single Personal expense/income into Family workspace
 * (e.g. household expense paid out-of-pocket for family budget tracking & reimbursement).
 */
export async function sharePersonalTransactionToFamily(params: {
  personalTransactionId: string;
  familyAccountId: string;
  familyCategoryId: string;
  payerUserId?: string | null;
  noteOverride?: string;
}): Promise<V2Transaction> {
  const db = await getDatabase();
  const srcTx = await db.getFirstAsync<V2Transaction>(
    "SELECT * FROM transactions WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    [params.personalTransactionId, PERSONAL_WORKSPACE_ID]
  );

  if (!srcTx) {
    throw new Error("Transaksi Pribadi sumber tidak ditemukan.");
  }
  if (srcTx.type === "transfer") {
    throw new Error("Hanya transaksi pengeluaran atau pemasukan yang dapat dibagikan ke Keluarga.");
  }

  const baseNote = (params.noteOverride ?? srcTx.note ?? "").trim();
  const familyTx = await saveV2Transaction({
    workspaceId: FAMILY_WORKSPACE_ID,
    type: srcTx.type,
    accountId: params.familyAccountId,
    categoryId: params.familyCategoryId,
    amount: toIntegerRupiah(srcTx.amount),
    transactionDate: srcTx.transaction_date,
    merchant: srcTx.merchant,
    note: baseNote ? `${baseNote} [Talangan Pribadi]` : "[Talangan Pribadi]",
    paymentMethod: srcTx.payment_method,
    payerUserId: params.payerUserId ?? null,
    source: "manual",
    status: "posted",
  });

  // Mark source personal transaction locally so UI shows it has already been shared
  if (!srcTx.note.includes(PERSONAL_TO_FAMILY_SHARED_TAG)) {
    const nextNote = srcTx.note
      ? `${srcTx.note} ${PERSONAL_TO_FAMILY_SHARED_TAG}`
      : PERSONAL_TO_FAMILY_SHARED_TAG;
    await db.runAsync(
      "UPDATE transactions SET note = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
      [nextNote, new Date().toISOString(), srcTx.id, PERSONAL_WORKSPACE_ID]
    );
  }

  return familyTx;
}

// ---------------------------------------------------------------------------
// 8. Dynamic Workspaces (Usaha A, Usaha B, ...) - only non-mandatory workspaces are mutable
// ---------------------------------------------------------------------------

export interface WorkspaceWithSheet extends Workspace {
  spreadsheet_id: string | null;
}

export async function listWorkspacesWithSheets(): Promise<WorkspaceWithSheet[]> {
  const db = await getDatabase();
  const [list, integrations] = await Promise.all([
    listWorkspaces(),
    db.getAllAsync<{ workspace_id: string; spreadsheet_id: string | null }>(
      "SELECT workspace_id, spreadsheet_id FROM workspace_integrations WHERE provider = 'google_sheets'"
    ),
  ]);
  const map = new Map(integrations.map((i) => [i.workspace_id, i.spreadsheet_id]));
  return list.map((w) => ({ ...w, spreadsheet_id: map.get(w.id) ?? null }));
}

export interface WorkspaceDirectoryRowData {
  id: string;
  name: string;
  type: string;
  spreadsheet_id: string | null;
  currency_code: string;
  timezone: string;
  is_mandatory: boolean;
  revision: number;
  updated_at: string;
  deleted_at: string | null;
}

/** Rows projected onto the `Workspaces` tab of the Keluarga spreadsheet (read-only overview). */
export async function listWorkspaceDirectoryRows(): Promise<WorkspaceDirectoryRowData[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    type: string;
    currency_code: string;
    timezone: string;
    is_mandatory: number;
    revision: number;
    updated_at: string;
    deleted_at: string | null;
    spreadsheet_id: string | null;
  }>(
    `SELECT w.id, w.name, w.type, w.currency_code, w.timezone, w.is_mandatory, w.revision,
            w.updated_at, w.deleted_at, i.spreadsheet_id
     FROM workspaces w
     LEFT JOIN workspace_integrations i
       ON i.workspace_id = w.id AND i.provider = 'google_sheets'
     WHERE w.type != 'personal'
     ORDER BY w.is_mandatory DESC, w.created_at ASC`
  );
  return rows.map((r) => ({
    ...r,
    // Keluarga's own spreadsheet is the sheet hosting this tab - not repeated here
    spreadsheet_id: r.is_mandatory === 1 ? null : r.spreadsheet_id,
    is_mandatory: r.is_mandatory === 1,
  }));
}

async function enqueueWorkspaceDirectoryEventInTx(workspaceId: string, now: string): Promise<void> {
  const db = await getDatabase();
  const ws = await db.getFirstAsync<{
    id: string;
    name: string;
    type: string;
    owner_user_id: string;
    currency_code: string;
    timezone: string;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
    is_mandatory: number;
    revision: number;
  }>("SELECT * FROM workspaces WHERE id = ?", [workspaceId]);
  // Mandatory / personal workspaces are never published to the directory.
  if (!ws || ws.is_mandatory === 1 || ws.type !== "business") return;

  const integ = await db.getFirstAsync<{ spreadsheet_id: string | null }>(
    "SELECT spreadsheet_id FROM workspace_integrations WHERE workspace_id = ? AND provider = 'google_sheets'",
    [workspaceId]
  );

  await enqueueFamilySyncEventInTx({
    workspaceId: FAMILY_WORKSPACE_ID,
    workspaceType: "family",
    entityType: "workspace",
    entityId: ws.id,
    operation: ws.deleted_at ? "delete" : "upsert",
    revision: ws.revision,
    baseRevision: Math.max(0, ws.revision - 1),
    payload: {
      id: ws.id,
      name: ws.name,
      type: "business",
      owner_user_id: ws.owner_user_id,
      currency_code: ws.currency_code,
      timezone: ws.timezone,
      spreadsheet_id: integ?.spreadsheet_id ?? null,
      created_at: ws.created_at,
      updated_at: ws.updated_at,
      revision: ws.revision,
      deleted_at: ws.deleted_at,
    },
    now,
  });
}

async function getMutableWorkspaceRow(workspaceId: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{
    id: string;
    name: string;
    type: string;
    is_mandatory: number;
    revision: number;
    deleted_at: string | null;
  }>("SELECT id, name, type, is_mandatory, revision, deleted_at FROM workspaces WHERE id = ?", [
    workspaceId,
  ]);
  if (!row || row.deleted_at) throw new Error("Ruang usaha tidak ditemukan.");
  assertWorkspaceMutable({ name: row.name, is_mandatory: row.is_mandatory === 1 });
  if (row.type !== "business") throw new Error("Hanya ruang usaha dinamis yang dapat dimodifikasi.");
  return row;
}

/**
 * Creates a dynamic business workspace (e.g. "Usaha A") with its own accounts & categories.
 * The Google Spreadsheet is created separately (needs network) via setWorkspaceSpreadsheet().
 */
export async function createCustomWorkspace(params: { name: string }): Promise<Workspace> {
  const cleanName = validateCustomWorkspaceName(params.name);
  const db = await getDatabase();
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const dup = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM workspaces WHERE lower(name) = lower(?) AND deleted_at IS NULL",
    [cleanName]
  );
  if (dup) throw new Error(`Ruang "${cleanName}" sudah ada.`);

  const wsId = `ws-biz-${generateUuid().slice(0, 8)}`;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO workspaces (
        id, name, type, owner_user_id, currency_code, timezone,
        created_at, updated_at, deleted_at, is_mandatory, revision
      ) VALUES (?, ?, 'business', ?, 'IDR', 'Asia/Jakarta', ?, ?, NULL, 0, 1)`,
      [wsId, cleanName, user.id, now, now]
    );
    await db.runAsync(
      `INSERT INTO workspace_members (
        id, workspace_id, user_id, display_name, email, role, status, joined_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'owner', 'active', ?, ?, ?)`,
      [
        `${wsId}-mbr-owner`,
        wsId,
        user.id,
        user.display_name ?? "Saya",
        user.email ?? "",
        now,
        now,
        now,
      ]
    );

    for (const acc of DEFAULT_WORKSPACE_ACCOUNTS) {
      const account = AccountSchema.parse({
        id: `${wsId}-acc-${acc.suffix}`,
        workspace_id: wsId,
        name: acc.name,
        type: acc.type,
        opening_balance: acc.opening_balance,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: deviceId,
        deleted_at: null,
      });
      await db.runAsync(
        `INSERT INTO accounts (
          id, workspace_id, name, type, opening_balance, is_archived,
          created_at, updated_at, revision, origin_device_id, deleted_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1, ?, NULL)`,
        [account.id, wsId, account.name, account.type, account.opening_balance, now, now, deviceId]
      );
      await enqueueFamilySyncEventInTx({
        workspaceId: wsId,
        workspaceType: "business",
        entityType: "account",
        entityId: account.id,
        operation: "upsert",
        revision: 1,
        baseRevision: 0,
        payload: account,
        now,
      });
    }

    for (const row of DEFAULT_BUSINESS_CATEGORIES) {
      const category = V2CategorySchema.parse({
        id: `${wsId}-${row[0]}`,
        workspace_id: wsId,
        group_name: row[1],
        name: row[2],
        type: row[3],
        parent_id: null,
        icon: row[4],
        color: null,
        is_system: false,
        is_archived: false,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: deviceId,
        deleted_at: null,
      });
      await db.runAsync(
        `INSERT INTO categories (
          id, workspace_id, group_name, name, type, parent_id, icon, color,
          is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 0, 0, ?, ?, 1, ?, NULL)`,
        [category.id, wsId, category.group_name, category.name, category.type, category.icon, now, now, deviceId]
      );
      await enqueueFamilySyncEventInTx({
        workspaceId: wsId,
        workspaceType: "business",
        entityType: "category",
        entityId: category.id,
        operation: "upsert",
        revision: 1,
        baseRevision: 0,
        payload: category,
        now,
      });
    }

    await enqueueWorkspaceDirectoryEventInTx(wsId, now);
    await appendAuditLogInTx({
      workspaceId: wsId,
      actorUserId: user.id,
      deviceId,
      action: "workspace.create",
      entityType: "workspace",
      entityId: wsId,
      now,
    });
  });

  return getWorkspaceById(wsId);
}

export async function renameCustomWorkspace(workspaceId: string, name: string): Promise<void> {
  const cleanName = validateCustomWorkspaceName(name);
  const row = await getMutableWorkspaceRow(workspaceId);
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE workspaces SET name = ?, revision = ?, updated_at = ? WHERE id = ?",
      [cleanName, row.revision + 1, now, workspaceId]
    );
    await enqueueWorkspaceDirectoryEventInTx(workspaceId, now);
  });
}

export async function archiveCustomWorkspace(workspaceId: string): Promise<void> {
  const row = await getMutableWorkspaceRow(workspaceId);
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE workspaces SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
      [now, row.revision + 1, now, workspaceId]
    );
    await enqueueWorkspaceDirectoryEventInTx(workspaceId, now);
  });
  if ((await getActiveWorkspaceId()) === workspaceId) {
    await setActiveWorkspaceId(PERSONAL_WORKSPACE_ID);
  }
}

/**
 * Links a dedicated Google Spreadsheet to the Personal workspace for multi-device sync.
 * Strictly forbids reusing the Family or any other workspace's spreadsheet ID.
 */
export async function linkPersonalSpreadsheet(spreadsheetId: string): Promise<void> {
  const trimmed = spreadsheetId.trim();
  if (!trimmed) {
    throw new Error("Spreadsheet ID Pribadi wajib diisi.");
  }

  const cfg = await getIntegrationConfig();
  if (cfg.googleSheetId && cfg.googleSheetId.trim() === trimmed) {
    throw new Error(
      "Spreadsheet Pribadi harus terpisah dari Spreadsheet Keluarga. Gunakan Spreadsheet ID yang berbeda."
    );
  }

  const db = await getDatabase();
  const otherInteg = await db.getFirstAsync<{ workspace_id: string }>(
    `SELECT workspace_id FROM workspace_integrations
     WHERE provider = 'google_sheets' AND spreadsheet_id = ? AND workspace_id != ?`,
    [trimmed, PERSONAL_WORKSPACE_ID]
  );
  if (otherInteg) {
    throw new Error(
      "Spreadsheet ID tersebut sudah dipakai oleh ruang lain. Gunakan Spreadsheet khusus untuk Pribadi."
    );
  }

  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO workspace_integrations (
        id, workspace_id, provider, spreadsheet_id, drive_folder_id, configuration_json, created_at, updated_at
      ) VALUES (?, ?, 'google_sheets', ?, NULL, NULL, ?, ?)
      ON CONFLICT(workspace_id, provider) DO UPDATE SET
        spreadsheet_id = excluded.spreadsheet_id, updated_at = excluded.updated_at`,
      [`${PERSONAL_WORKSPACE_ID}-int-sheets`, PERSONAL_WORKSPACE_ID, trimmed, now, now]
    );

    const existingQueued = new Set(
      (
        await db.getAllAsync<{ entity_type: string; entity_id: string }>(
          "SELECT entity_type, entity_id FROM sync_queue_v2 WHERE workspace_id = ? AND status IN ('pending', 'processing')",
          [PERSONAL_WORKSPACE_ID]
        )
      ).map((r) => `${r.entity_type}:${r.entity_id}`)
    );

    const enqueueBackfill = async (
      entityType: SyncEntityType,
      entityId: string,
      revision: number,
      deletedAt: string | null,
      payload: unknown
    ) => {
      if (existingQueued.has(`${entityType}:${entityId}`)) return;
      await db.runAsync(
        `INSERT INTO sync_queue_v2 (
          id, workspace_id, entity_type, entity_id, operation,
          revision, base_revision, payload_json, created_at,
          attempt_count, next_attempt_at, status, last_error_code
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'pending', NULL)`,
        [
          generateUuid(),
          PERSONAL_WORKSPACE_ID,
          entityType,
          entityId,
          deletedAt ? "delete" : "upsert",
          revision,
          Math.max(0, revision - 1),
          JSON.stringify(payload),
          now,
        ]
      );
    };

    const [accounts, categories, budgets, budgetLines, goals, txs] = await Promise.all([
      db.getAllAsync<Account & { revision: number; deleted_at: string | null }>(
        "SELECT * FROM accounts WHERE workspace_id = ?",
        [PERSONAL_WORKSPACE_ID]
      ),
      db.getAllAsync<V2Category & { revision: number; deleted_at: string | null }>(
        "SELECT * FROM categories WHERE workspace_id = ?",
        [PERSONAL_WORKSPACE_ID]
      ),
      db.getAllAsync<MonthlyBudget & { revision: number; deleted_at: string | null }>(
        "SELECT * FROM budgets WHERE workspace_id = ?",
        [PERSONAL_WORKSPACE_ID]
      ),
      db.getAllAsync<BudgetLine & { revision: number; deleted_at: string | null }>(
        `SELECT bl.* FROM budget_lines bl
         JOIN budgets b ON b.id = bl.budget_id
         WHERE b.workspace_id = ?`,
        [PERSONAL_WORKSPACE_ID]
      ),
      db.getAllAsync<SavingsGoal & { revision: number; deleted_at: string | null }>(
        "SELECT * FROM savings_goals WHERE workspace_id = ?",
        [PERSONAL_WORKSPACE_ID]
      ),
      db.getAllAsync<V2Transaction & { revision: number; deleted_at: string | null }>(
        "SELECT * FROM transactions WHERE workspace_id = ?",
        [PERSONAL_WORKSPACE_ID]
      ),
    ]);

    for (const row of accounts) {
      await enqueueBackfill("account", row.id, row.revision ?? 1, row.deleted_at ?? null, row);
    }
    for (const row of categories) {
      await enqueueBackfill("category", row.id, row.revision ?? 1, row.deleted_at ?? null, row);
    }
    for (const row of budgets) {
      await enqueueBackfill("budget", row.id, row.revision ?? 1, row.deleted_at ?? null, row);
    }
    for (const row of budgetLines) {
      await enqueueBackfill("budget_line", row.id, row.revision ?? 1, row.deleted_at ?? null, row);
    }
    for (const row of goals) {
      await enqueueBackfill("savings_goal", row.id, row.revision ?? 1, row.deleted_at ?? null, row);
    }
    for (const row of txs) {
      await enqueueBackfill("transaction", row.id, row.revision ?? 1, row.deleted_at ?? null, row);
    }
  });
}

/** Disconnects Personal GSheet sync and returns Personal workspace to strictly local-only mode. */
export async function unlinkPersonalSpreadsheet(): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "DELETE FROM workspace_integrations WHERE workspace_id = ? AND provider = 'google_sheets'",
      [PERSONAL_WORKSPACE_ID]
    );
    await db.runAsync("DELETE FROM sync_queue_v2 WHERE workspace_id = ?", [PERSONAL_WORKSPACE_ID]);
    await db.runAsync("DELETE FROM sync_conflicts WHERE workspace_id = ?", [PERSONAL_WORKSPACE_ID]);
    await db.runAsync(
      "DELETE FROM sync_metadata WHERE workspace_id = ? AND provider = 'google_sheets'",
      [PERSONAL_WORKSPACE_ID]
    );
  });
}

/** Links a (newly created) Google Spreadsheet to a dynamic workspace and publishes it to the directory. */
export async function setWorkspaceSpreadsheet(
  workspaceId: string,
  spreadsheetId: string
): Promise<void> {
  const row = await getMutableWorkspaceRow(workspaceId);
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO workspace_integrations (
        id, workspace_id, provider, spreadsheet_id, drive_folder_id, configuration_json, created_at, updated_at
      ) VALUES (?, ?, 'google_sheets', ?, NULL, NULL, ?, ?)
      ON CONFLICT(workspace_id, provider) DO UPDATE SET
        spreadsheet_id = excluded.spreadsheet_id, updated_at = excluded.updated_at`,
      [`${workspaceId}-int-sheets`, workspaceId, spreadsheetId.trim(), now, now]
    );
    await db.runAsync("UPDATE workspaces SET revision = ?, updated_at = ? WHERE id = ?", [
      row.revision + 1,
      now,
      workspaceId,
    ]);
    await enqueueWorkspaceDirectoryEventInTx(workspaceId, now);
  });
}

// ---------------------------------------------------------------------------
// 9. Personal <-> Business Equity Bridge (Setor Modal & Tarik Prive)
// ---------------------------------------------------------------------------

async function ensureBridgeCategoryInTx(params: {
  categoryId: string;
  workspaceId: string;
  workspaceType: Workspace["type"];
  groupName: string;
  name: string;
  type: "income" | "expense";
  icon: string;
  deviceId: string;
  now: string;
}): Promise<void> {
  const db = await getDatabase();
  const existing = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM categories WHERE id = ?",
    [params.categoryId]
  );
  if (existing) return;

  const cat = V2CategorySchema.parse({
    id: params.categoryId,
    workspace_id: params.workspaceId,
    group_name: params.groupName,
    name: params.name,
    type: params.type,
    parent_id: null,
    icon: params.icon,
    color: null,
    is_system: true,
    is_archived: false,
    created_at: params.now,
    updated_at: params.now,
    revision: 1,
    origin_device_id: params.deviceId,
    deleted_at: null,
  });

  await db.runAsync(
    `INSERT INTO categories (
      id, workspace_id, group_name, name, type, parent_id, icon, color,
      is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 1, 0, ?, ?, 1, ?, NULL)`,
    [
      cat.id,
      cat.workspace_id,
      cat.group_name,
      cat.name,
      cat.type,
      cat.icon,
      params.now,
      params.now,
      params.deviceId,
    ]
  );

  await enqueueFamilySyncEventInTx({
    workspaceId: params.workspaceId,
    workspaceType: params.workspaceType,
    entityType: "category",
    entityId: cat.id,
    operation: "upsert",
    revision: 1,
    baseRevision: 0,
    payload: cat,
    now: params.now,
  });
}

async function transferPersonalBusinessEquity(params: {
  mode: "capital_in" | "prive_out";
  businessWorkspaceId: string;
  personalAccountId: string;
  businessAccountId: string;
  amount: number;
  transactionDate: string;
  note?: string;
}): Promise<{ personalTxId: string; businessTxId: string }> {
  const intAmount = toIntegerRupiah(params.amount);
  if (intAmount <= 0) {
    throw new Error("Nominal harus lebih dari 0.");
  }

  const bizWs = await getWorkspaceById(params.businessWorkspaceId);
  if (bizWs.type !== "business" || bizWs.deleted_at) {
    throw new Error("Workspace tujuan/asal harus berupa Ruang Usaha yang aktif.");
  }

  const db = await getDatabase();
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const isCapitalIn = params.mode === "capital_in";
  const tag = isCapitalIn ? BUSINESS_CAPITAL_IN_TAG : BUSINESS_PRIVE_OUT_TAG;
  const defaultNote = isCapitalIn
    ? `Setor Modal ke ${bizWs.name}`
    : `Tarik Prive dari ${bizWs.name}`;
  const cleanNote = (params.note ?? "").trim() || defaultNote;

  const personalCatId = isCapitalIn
    ? `${PERSONAL_WORKSPACE_ID}-CAT-BIZ-MODAL-OUT`
    : `${PERSONAL_WORKSPACE_ID}-CAT-BIZ-PRIVE-IN`;
  const businessCatId = isCapitalIn
    ? `${bizWs.id}-CAT-BIZ-MODAL`
    : `${bizWs.id}-CAT-BIZ-PRIVE`;

  const personalTxId = generateUuid();
  const businessTxId = generateUuid();

  await db.withTransactionAsync(async () => {
    await ensureBridgeCategoryInTx({
      categoryId: personalCatId,
      workspaceId: PERSONAL_WORKSPACE_ID,
      workspaceType: "personal",
      groupName: "Usaha & Investasi",
      name: isCapitalIn ? "Setor Modal Usaha" : "Tarik Prive / Profit Usaha",
      type: isCapitalIn ? "expense" : "income",
      icon: isCapitalIn ? "briefcase" : "trending-up",
      deviceId,
      now,
    });

    await ensureBridgeCategoryInTx({
      categoryId: businessCatId,
      workspaceId: bizWs.id,
      workspaceType: "business",
      groupName: BUSINESS_EQUITY_GROUP,
      name: isCapitalIn ? "Setor Modal Pemilik" : "Prive / Penarikan Pemilik",
      type: isCapitalIn ? "income" : "expense",
      icon: isCapitalIn ? "wallet" : "arrow-up-right",
      deviceId,
      now,
    });

    // Personal leg: strictly local (NEVER enqueued to sync)
    const personalTx = V2TransactionSchema.parse({
      id: personalTxId,
      workspace_id: PERSONAL_WORKSPACE_ID,
      type: isCapitalIn ? "expense" : "income",
      account_id: params.personalAccountId,
      destination_account_id: null,
      category_id: personalCatId,
      savings_goal_id: null,
      amount: intAmount,
      transaction_date: params.transactionDate,
      merchant: bizWs.name,
      note: `${cleanNote} ${tag}`,
      payment_method: "TRANSFER",
      payer_user_id: user.id,
      beneficiary_user_id: null,
      source: "manual",
      status: "posted",
      created_by_user_id: user.id,
      created_at: now,
      updated_at: now,
      revision: 1,
      origin_device_id: deviceId,
      deleted_at: null,
    });

    // Business leg: enqueued to Business Google Sheets ChangeLog
    const businessTx = V2TransactionSchema.parse({
      id: businessTxId,
      workspace_id: bizWs.id,
      type: isCapitalIn ? "income" : "expense",
      account_id: params.businessAccountId,
      destination_account_id: null,
      category_id: businessCatId,
      savings_goal_id: null,
      amount: intAmount,
      transaction_date: params.transactionDate,
      merchant: user.display_name || "Pemilik Usaha",
      note: `${cleanNote} ${tag}`,
      payment_method: "TRANSFER",
      payer_user_id: user.id,
      beneficiary_user_id: null,
      source: "manual",
      status: "posted",
      created_by_user_id: user.id,
      created_at: now,
      updated_at: now,
      revision: 1,
      origin_device_id: deviceId,
      deleted_at: null,
    });

    for (const tx of [personalTx, businessTx]) {
      await db.runAsync(
        `INSERT INTO transactions (
          id, workspace_id, type, account_id, destination_account_id, category_id, savings_goal_id,
          amount, transaction_date, merchant, note, payment_method,
          payer_user_id, beneficiary_user_id, source, status,
          created_by_user_id, created_at, updated_at, revision, origin_device_id, deleted_at
        ) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          tx.id,
          tx.workspace_id,
          tx.type,
          tx.account_id,
          tx.category_id,
          tx.amount,
          tx.transaction_date,
          tx.merchant,
          tx.note,
          tx.payment_method,
          tx.payer_user_id,
          tx.source,
          tx.status,
          tx.created_by_user_id,
          tx.created_at,
          tx.updated_at,
          tx.revision,
          tx.origin_device_id,
        ]
      );
    }

    await enqueueFamilySyncEventInTx({
      workspaceId: bizWs.id,
      workspaceType: "business",
      entityType: "transaction",
      entityId: businessTx.id,
      operation: "upsert",
      revision: 1,
      baseRevision: 0,
      payload: businessTx,
      now,
    });

    await appendAuditLogInTx({
      workspaceId: PERSONAL_WORKSPACE_ID,
      actorUserId: user.id,
      deviceId,
      action: isCapitalIn
        ? "bridge.personal_to_business_capital_out"
        : "bridge.business_to_personal_prive_in",
      entityType: "transaction",
      entityId: personalTx.id,
      now,
    });

    await appendAuditLogInTx({
      workspaceId: bizWs.id,
      actorUserId: user.id,
      deviceId,
      action: isCapitalIn
        ? "bridge.personal_to_business_capital_in"
        : "bridge.business_to_personal_prive_out",
      entityType: "transaction",
      entityId: businessTx.id,
      now,
    });
  });

  return { personalTxId, businessTxId };
}

/** Atomically injects owner capital from a Personal account into a Business account. */
export async function injectCapitalPersonalToBusiness(params: {
  businessWorkspaceId: string;
  personalAccountId: string;
  businessAccountId: string;
  amount: number;
  transactionDate: string;
  note?: string;
}): Promise<{ personalTxId: string; businessTxId: string }> {
  return transferPersonalBusinessEquity({ ...params, mode: "capital_in" });
}

/** Atomically withdraws owner draw (Prive) from a Business account into a Personal account. */
export async function withdrawPriveBusinessToPersonal(params: {
  businessWorkspaceId: string;
  personalAccountId: string;
  businessAccountId: string;
  amount: number;
  transactionDate: string;
  note?: string;
}): Promise<{ personalTxId: string; businessTxId: string }> {
  return transferPersonalBusinessEquity({ ...params, mode: "prive_out" });
}

// ---------------------------------------------------------------------------
// 10. Business Receivables (Piutang) & Payables (Hutang) — Tempo & Pelunasan
// ---------------------------------------------------------------------------

export async function listBusinessInvoices(
  workspaceId: string
): Promise<BusinessInvoice[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<BusinessInvoice>(
    `SELECT * FROM business_invoices
     WHERE workspace_id = ? AND deleted_at IS NULL
     ORDER BY
       CASE WHEN status IN ('unpaid', 'partial') THEN 0 ELSE 1 END ASC,
       due_date ASC,
       created_at DESC`,
    [workspaceId]
  );
  return rows.map((r) =>
    BusinessInvoiceSchema.parse({
      ...r,
      total_amount: toIntegerRupiah(r.total_amount),
      paid_amount: toIntegerRupiah(r.paid_amount),
    })
  );
}

export async function saveBusinessInvoice(params: {
  workspaceId: string;
  kind: BusinessInvoiceKind;
  counterpartyName: string;
  totalAmount: number;
  issueDate: string;
  dueDate: string;
  categoryId?: string | null;
  note?: string;
}): Promise<BusinessInvoice> {
  const ws = await getWorkspaceById(params.workspaceId);
  if (ws.type !== "business" || ws.deleted_at) {
    throw new Error("Piutang & Hutang hanya tersedia pada Ruang Usaha aktif.");
  }

  const cleanName = params.counterpartyName.trim();
  if (!cleanName) {
    throw new Error("Nama pelanggan / supplier wajib diisi.");
  }

  const intTotal = toIntegerRupiah(params.totalAmount);
  if (intTotal <= 0) {
    throw new Error("Nominal tagihan harus lebih dari 0.");
  }

  const db = await getDatabase();
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();
  const id = generateUuid();

  const invoice = BusinessInvoiceSchema.parse({
    id,
    workspace_id: params.workspaceId,
    kind: params.kind,
    counterparty_name: cleanName,
    total_amount: intTotal,
    paid_amount: 0,
    issue_date: params.issueDate,
    due_date: params.dueDate,
    status: "unpaid",
    category_id: params.categoryId ?? null,
    note: (params.note ?? "").trim(),
    created_at: now,
    updated_at: now,
    revision: 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO business_invoices (
        id, workspace_id, kind, counterparty_name, total_amount, paid_amount,
        issue_date, due_date, status, category_id, note,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'unpaid', ?, ?, ?, ?, 1, ?, NULL)`,
      [
        invoice.id,
        invoice.workspace_id,
        invoice.kind,
        invoice.counterparty_name,
        invoice.total_amount,
        invoice.issue_date,
        invoice.due_date,
        invoice.category_id,
        invoice.note,
        invoice.created_at,
        invoice.updated_at,
        invoice.origin_device_id,
      ]
    );

    await appendAuditLogInTx({
      workspaceId: params.workspaceId,
      actorUserId: user.id,
      deviceId,
      action: `business_invoice.create_${invoice.kind}`,
      entityType: "business_invoice",
      entityId: invoice.id,
      now,
    });
  });

  return invoice;
}

/**
 * Atomically settles (partially or fully) a business invoice and posts the resulting
 * cashflow transaction (`income` for receivable, `expense` for payable) on the chosen account.
 */
export async function settleBusinessInvoice(params: {
  invoiceId: string;
  accountId: string;
  categoryId: string;
  amount: number;
  settlementDate: string;
  paymentMethod?: string;
  note?: string;
}): Promise<{ invoice: BusinessInvoice; transactionId: string }> {
  const payAmount = toIntegerRupiah(params.amount);
  if (payAmount <= 0) {
    throw new Error("Nominal pembayaran harus lebih dari 0.");
  }

  const db = await getDatabase();
  const raw = await db.getFirstAsync<BusinessInvoice>(
    "SELECT * FROM business_invoices WHERE id = ? AND deleted_at IS NULL",
    [params.invoiceId]
  );
  if (!raw) {
    throw new Error("Tagihan tidak ditemukan.");
  }

  const current = BusinessInvoiceSchema.parse({
    ...raw,
    total_amount: toIntegerRupiah(raw.total_amount),
    paid_amount: toIntegerRupiah(raw.paid_amount),
  });
  if (current.status === "paid" || current.status === "cancelled") {
    throw new Error("Tagihan ini sudah lunas atau dibatalkan.");
  }

  const remaining = current.total_amount - current.paid_amount;
  if (payAmount > remaining) {
    throw new Error(`Nominal pembayaran melebihi sisa tagihan (Rp ${remaining.toLocaleString("id-ID")}).`);
  }

  const ws = await getWorkspaceById(current.workspace_id);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const newPaid = current.paid_amount + payAmount;
  const newStatus: BusinessInvoice["status"] =
    newPaid >= current.total_amount ? "paid" : "partial";
  const txType = current.kind === "receivable" ? "income" : "expense";
  const txId = generateUuid();
  const txNote =
    (params.note ?? "").trim() ||
    `${current.kind === "receivable" ? "Pelunasan Piutang" : "Pembayaran Hutang"} - ${current.counterparty_name}`;

  const tx = V2TransactionSchema.parse({
    id: txId,
    workspace_id: current.workspace_id,
    type: txType,
    account_id: params.accountId,
    destination_account_id: null,
    category_id: params.categoryId,
    savings_goal_id: null,
    amount: payAmount,
    transaction_date: params.settlementDate,
    merchant: current.counterparty_name,
    note: txNote,
    payment_method: params.paymentMethod ?? "TRANSFER",
    payer_user_id: user.id,
    beneficiary_user_id: null,
    source: "manual",
    status: "posted",
    created_by_user_id: user.id,
    created_at: now,
    updated_at: now,
    revision: 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO transactions (
        id, workspace_id, type, account_id, destination_account_id, category_id, savings_goal_id,
        amount, transaction_date, merchant, note, payment_method,
        payer_user_id, beneficiary_user_id, source, status,
        created_by_user_id, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        tx.id,
        tx.workspace_id,
        tx.type,
        tx.account_id,
        tx.category_id,
        tx.amount,
        tx.transaction_date,
        tx.merchant,
        tx.note,
        tx.payment_method,
        tx.payer_user_id,
        tx.source,
        tx.status,
        tx.created_by_user_id,
        tx.created_at,
        tx.updated_at,
        tx.revision,
        tx.origin_device_id,
      ]
    );

    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "transaction",
      entityId: tx.id,
      operation: "upsert",
      revision: 1,
      baseRevision: 0,
      payload: tx,
      now,
    });

    await db.runAsync(
      `UPDATE business_invoices
       SET paid_amount = ?, status = ?, updated_at = ?, revision = ?
       WHERE id = ?`,
      [newPaid, newStatus, now, current.revision + 1, current.id]
    );

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: `business_invoice.settle_${current.kind}`,
      entityType: "business_invoice",
      entityId: current.id,
      now,
    });
  });

  return {
    invoice: {
      ...current,
      paid_amount: newPaid,
      status: newStatus,
      updated_at: now,
      revision: current.revision + 1,
    },
    transactionId: tx.id,
  };
}

export async function softDeleteBusinessInvoice(invoiceId: string): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.runAsync(
    "UPDATE business_invoices SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL",
    [now, now, invoiceId]
  );
}

// ---------------------------------------------------------------------------
// 11. Business Daily Cash Close & Reconciliation (Tutup Kasir Harian)
// ---------------------------------------------------------------------------

export async function listBusinessCashCloses(
  workspaceId: string
): Promise<BusinessCashClose[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<BusinessCashClose>(
    `SELECT * FROM business_cash_closes
     WHERE workspace_id = ? AND deleted_at IS NULL
     ORDER BY close_date DESC, created_at DESC
     LIMIT 30`,
    [workspaceId]
  );
  return rows.map((r) =>
    BusinessCashCloseSchema.parse({
      ...r,
      expected_balance: toIntegerRupiah(r.expected_balance),
      actual_balance: toIntegerRupiah(r.actual_balance),
      discrepancy: toIntegerRupiah(r.discrepancy),
    })
  );
}

/**
 * Records a daily cash-register / settlement reconciliation for a business account.
 * Optionally posts an atomic adjustment transaction (`income` on surplus, `expense` on shortage)
 * so the ledger balance matches physical/settlement reality.
 */
export async function recordBusinessCashClose(params: {
  workspaceId: string;
  accountId: string;
  closeDate: string;
  actualBalance: number;
  autoAdjustDiscrepancy?: boolean;
  note?: string;
}): Promise<BusinessCashClose> {
  const ws = await getWorkspaceById(params.workspaceId);
  if (ws.type !== "business" || ws.deleted_at) {
    throw new Error("Tutup Kasir hanya tersedia pada Ruang Usaha aktif.");
  }

  const actualInt = toIntegerRupiah(params.actualBalance);
  const db = await getDatabase();
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const [accounts, postedTxs] = await Promise.all([
    listAccounts(ws.id, true),
    listV2Transactions({ workspaceId: ws.id, status: "posted" }),
  ]);
  const targetAcc = accounts.find((a) => a.id === params.accountId);
  if (!targetAcc) {
    throw new Error("Akun kas usaha tidak ditemukan.");
  }

  const balances = calculateAccountBalances([targetAcc], postedTxs);
  const expectedInt = balances[0]?.current_balance ?? targetAcc.opening_balance;
  const diff = calculateCashDiscrepancy(expectedInt, actualInt);

  let adjustmentTxId: string | null = null;
  const closeId = generateUuid();
  const cleanNote = (params.note ?? "").trim() || `Tutup Kasir ${targetAcc.name}`;

  await db.withTransactionAsync(async () => {
    if (params.autoAdjustDiscrepancy && diff.discrepancy !== 0) {
      const isSurplus = diff.discrepancy > 0;
      const absDiff = Math.abs(diff.discrepancy);
      const adjCatId = `${ws.id}-CAT-BIZ-CASH-DIFF-${isSurplus ? "IN" : "OUT"}`;

      await ensureBridgeCategoryInTx({
        categoryId: adjCatId,
        workspaceId: ws.id,
        workspaceType: "business",
        groupName: isSurplus ? "Pendapatan Usaha" : "Biaya Operasional",
        name: isSurplus ? "Selisih Lebih Kasir" : "Selisih Kurang Kasir",
        type: isSurplus ? "income" : "expense",
        icon: "check-circle",
        deviceId,
        now,
      });

      adjustmentTxId = generateUuid();
      const adjTx = V2TransactionSchema.parse({
        id: adjustmentTxId,
        workspace_id: ws.id,
        type: isSurplus ? "income" : "expense",
        account_id: targetAcc.id,
        destination_account_id: null,
        category_id: adjCatId,
        savings_goal_id: null,
        amount: absDiff,
        transaction_date: params.closeDate,
        merchant: "Rekonsiliasi Kasir",
        note: `${cleanNote} (Selisih ${isSurplus ? "+" : "-"}Rp ${absDiff.toLocaleString("id-ID")})`,
        payment_method: targetAcc.type === "cash" ? "CASH" : "TRANSFER",
        payer_user_id: user.id,
        beneficiary_user_id: null,
        source: "manual",
        status: "posted",
        created_by_user_id: user.id,
        created_at: now,
        updated_at: now,
        revision: 1,
        origin_device_id: deviceId,
        deleted_at: null,
      });

      await db.runAsync(
        `INSERT INTO transactions (
          id, workspace_id, type, account_id, destination_account_id, category_id, savings_goal_id,
          amount, transaction_date, merchant, note, payment_method,
          payer_user_id, beneficiary_user_id, source, status,
          created_by_user_id, created_at, updated_at, revision, origin_device_id, deleted_at
        ) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          adjTx.id,
          adjTx.workspace_id,
          adjTx.type,
          adjTx.account_id,
          adjTx.category_id,
          adjTx.amount,
          adjTx.transaction_date,
          adjTx.merchant,
          adjTx.note,
          adjTx.payment_method,
          adjTx.payer_user_id,
          adjTx.source,
          adjTx.status,
          adjTx.created_by_user_id,
          adjTx.created_at,
          adjTx.updated_at,
          adjTx.revision,
          adjTx.origin_device_id,
        ]
      );

      await enqueueFamilySyncEventInTx({
        workspaceId: ws.id,
        workspaceType: ws.type,
        entityType: "transaction",
        entityId: adjTx.id,
        operation: "upsert",
        revision: 1,
        baseRevision: 0,
        payload: adjTx,
        now,
      });
    }

    await db.runAsync(
      `INSERT INTO business_cash_closes (
        id, workspace_id, account_id, close_date,
        expected_balance, actual_balance, discrepancy, adjustment_tx_id,
        note, closed_by_user_id, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
      [
        closeId,
        ws.id,
        targetAcc.id,
        params.closeDate,
        diff.expected_balance,
        diff.actual_balance,
        diff.discrepancy,
        adjustmentTxId,
        cleanNote,
        user.id,
        now,
        now,
        deviceId,
      ]
    );

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: "business_cash_close.record",
      entityType: "business_cash_close",
      entityId: closeId,
      now,
    });
  });

  return BusinessCashCloseSchema.parse({
    id: closeId,
    workspace_id: ws.id,
    account_id: targetAcc.id,
    close_date: params.closeDate,
    expected_balance: diff.expected_balance,
    actual_balance: diff.actual_balance,
    discrepancy: diff.discrepancy,
    adjustment_tx_id: adjustmentTxId,
    note: cleanNote,
    closed_by_user_id: user.id,
    created_at: now,
    updated_at: now,
    revision: 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });
}

// ---------------------------------------------------------------------------
// 12. Business Catalog Items (Master Barang & Jasa per Ruang Usaha)
// ---------------------------------------------------------------------------

interface RawCatalogItemRow {
  id: string;
  workspace_id: string;
  kind: BusinessItemKind;
  sku: string;
  name: string;
  unit_label: string;
  default_price: number;
  default_category_id: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
  revision: number;
  origin_device_id: string;
  deleted_at: string | null;
}

function mapRawCatalogItem(row: RawCatalogItemRow): BusinessCatalogItem {
  return BusinessCatalogItemSchema.parse({
    ...row,
    default_price: toIntegerRupiah(row.default_price),
    is_active: row.is_active === 1,
  });
}

export async function listBusinessCatalogItems(
  workspaceId: string,
  includeInactive = false
): Promise<BusinessCatalogItem[]> {
  const db = await getDatabase();
  const activeFilter = includeInactive ? "" : "AND is_active = 1";
  const rows = await db.getAllAsync<RawCatalogItemRow>(
    `SELECT * FROM business_catalog_items
     WHERE workspace_id = ? AND deleted_at IS NULL ${activeFilter}
     ORDER BY is_active DESC, kind ASC, name ASC`,
    [workspaceId]
  );
  return rows.map(mapRawCatalogItem);
}

export async function saveBusinessCatalogItem(params: {
  id?: string;
  workspaceId: string;
  kind: BusinessItemKind;
  sku?: string;
  name: string;
  unitLabel?: string;
  defaultPrice: number;
  defaultCategoryId?: string | null;
  isActive?: boolean;
}): Promise<BusinessCatalogItem> {
  const ws = await getWorkspaceById(params.workspaceId);
  if (ws.type !== "business" || ws.deleted_at) {
    throw new Error("Katalog barang/jasa hanya tersedia pada Ruang Usaha aktif.");
  }

  const cleanName = params.name.trim();
  if (!cleanName) {
    throw new Error("Nama barang/jasa wajib diisi.");
  }

  const db = await getDatabase();
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();

  const existing = params.id
    ? await db.getFirstAsync<RawCatalogItemRow>(
        "SELECT * FROM business_catalog_items WHERE id = ? AND workspace_id = ?",
        [params.id, ws.id]
      )
    : null;
  const baseRevision = existing?.revision ?? 0;

  const item = BusinessCatalogItemSchema.parse({
    id: existing?.id ?? params.id ?? generateUuid(),
    workspace_id: ws.id,
    kind: params.kind,
    sku: (params.sku ?? existing?.sku ?? "").trim(),
    name: cleanName,
    unit_label:
      params.unitLabel?.trim() ||
      existing?.unit_label ||
      (params.kind === "service" ? "jasa" : "pcs"),
    default_price: Math.max(0, toIntegerRupiah(params.defaultPrice)),
    default_category_id:
      params.defaultCategoryId !== undefined
        ? params.defaultCategoryId
        : (existing?.default_category_id ?? null),
    is_active: params.isActive ?? (existing ? existing.is_active === 1 : true),
    created_at: existing?.created_at ?? now,
    updated_at: now,
    revision: baseRevision + 1,
    origin_device_id: deviceId,
    deleted_at: null,
  });

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO business_catalog_items (
        id, workspace_id, kind, sku, name, unit_label, default_price, default_category_id,
        is_active, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        item.id,
        item.workspace_id,
        item.kind,
        item.sku,
        item.name,
        item.unit_label,
        item.default_price,
        item.default_category_id,
        item.is_active ? 1 : 0,
        item.created_at,
        item.updated_at,
        item.revision,
        item.origin_device_id,
      ]
    );

    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "business_catalog_item",
      entityId: item.id,
      operation: "upsert",
      revision: item.revision,
      baseRevision,
      payload: item,
      now,
    });

    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: existing ? "business_catalog.update" : "business_catalog.create",
      entityType: "business_catalog_item",
      entityId: item.id,
      now,
    });
  });

  return item;
}

export async function deleteOrArchiveBusinessCatalogItem(
  workspaceId: string,
  itemId: string
): Promise<{ action: "archived" | "deleted" }> {
  const db = await getDatabase();
  const existing = await db.getFirstAsync<RawCatalogItemRow>(
    "SELECT * FROM business_catalog_items WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    [itemId, workspaceId]
  );
  if (!existing) throw new Error("Item katalog tidak ditemukan.");

  const refRow = await db.getFirstAsync<{ c: number }>(
    "SELECT COUNT(*) AS c FROM transaction_items WHERE catalog_item_id = ?",
    [itemId]
  );
  if ((refRow?.c ?? 0) > 0) {
    await saveBusinessCatalogItem({
      id: existing.id,
      workspaceId,
      kind: existing.kind,
      sku: existing.sku,
      name: existing.name,
      unitLabel: existing.unit_label,
      defaultPrice: existing.default_price,
      defaultCategoryId: existing.default_category_id,
      isActive: false,
    });
    return { action: "archived" };
  }

  const ws = await getWorkspaceById(workspaceId);
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();
  const now = new Date().toISOString();
  const nextRev = existing.revision + 1;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE business_catalog_items SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
      [now, nextRev, now, itemId]
    );
    await enqueueFamilySyncEventInTx({
      workspaceId: ws.id,
      workspaceType: ws.type,
      entityType: "business_catalog_item",
      entityId: itemId,
      operation: "delete",
      revision: nextRev,
      baseRevision: existing.revision,
      payload: { id: itemId, deleted_at: now, revision: nextRev },
      now,
    });
    await appendAuditLogInTx({
      workspaceId: ws.id,
      actorUserId: user.id,
      deviceId,
      action: "business_catalog.delete",
      entityType: "business_catalog_item",
      entityId: itemId,
      now,
    });
  });

  return { action: "deleted" };
}
