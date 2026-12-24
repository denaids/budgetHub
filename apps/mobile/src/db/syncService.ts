import {
  AccountSchema,
  BudgetLineSchema,
  BusinessCatalogItemSchema,
  FAMILY_SHEETS_V2_VERSION,
  MonthlyBudgetSchema,
  SavingsGoalSchema,
  TransactionItemSchema,
  V2CategorySchema,
  V2TransactionBaseSchema,
  WorkspaceDirectoryEntrySchema,
  areSyncPayloadsSemanticallyEqual,
  computeRetryBackoffMs,
  detectSyncConflict,
  generateUuid,
  shouldEnqueueForWorkspace,
  toIntegerRupiah,
  type Account,
  type BudgetLine,
  type MonthlyBudget,
  type SavingsGoal,
  type SyncConflictResolution,
  type SyncEntityType,
  type SyncEventEnvelope,
  type SyncEventOperation,
  type SyncStats,
  type SyncStatus,
  type Transaction,
  type TransactionItem,
  type V2Category,
  type V2Transaction,
} from "@budget-hub/shared";
import { apiFetch } from "../lib/api";
import type { FamilySheetRepository } from "../services/adapters";
import { GoogleFamilySheetRepository } from "../services/familySheetsV2Client";
import { uploadReceiptEvidenceMobile } from "../services/googleDriveClient";
import { getIntegrationConfig } from "../services/integrationConfig";
import {
  getActiveWorkspaceId,
  getDatabase,
  getOrCreateDeviceId,
  getSyncMeta,
  setSyncMeta,
} from "./database";
import { FAMILY_WORKSPACE_ID } from "./migrations";
import {
  getCurrentUser,
  getWorkspaceById,
  hasDedicatedPersonalSheet,
  listAccounts,
  listBusinessCashCloses,
  listBusinessCatalogItems,
  listBusinessInvoices,
  listV2Categories,
  listWorkspaceDirectoryRows,
  listWorkspaceMembers,
} from "./repositories";

export interface LocalTransaction extends Transaction {
  local_receipt_uri: string | null;
  sync_status: SyncStatus;
  sync_error: string | null;
  last_synced_at: string | null;
}

export type SyncUiState =
  | "PERSONAL_LOCAL"
  | "OFFLINE"
  | "READY_TO_SYNC"
  | "SYNCING"
  | "SYNCED"
  | "SYNC_FAILED"
  | "CONFLICT_NEEDS_ATTENTION"
  | "PERMISSION_EXPIRED";

export interface ExtendedSyncStats extends SyncStats {
  ui_state: SyncUiState;
  last_error_message: string | null;
}

interface SyncQueueV2Row {
  id: string;
  workspace_id: string;
  entity_type: SyncEntityType;
  entity_id: string;
  operation: SyncEventOperation;
  revision: number;
  base_revision: number;
  payload_json: string;
  created_at: string;
  attempt_count: number;
  next_attempt_at: string | null;
  status: "pending" | "processing" | "completed" | "failed" | "conflict";
  last_error_code: string | null;
}

export async function getSyncStats(workspaceIdOverride?: string): Promise<ExtendedSyncStats> {
  const db = await getDatabase();
  const activeWsId = workspaceIdOverride ?? (await getActiveWorkspaceId());
  const ws = await getWorkspaceById(activeWsId);
  const personalSheetConfigured =
    ws.type === "personal" ? await hasDedicatedPersonalSheet() : false;

  if (!shouldEnqueueForWorkspace(ws.type, { personalSheetConfigured })) {
    return {
      pending_count: 0,
      failed_count: 0,
      conflict_count: 0,
      last_synced_at: null,
      overall_status: "SYNCED",
      ui_state: "PERSONAL_LOCAL",
      last_error_message: null,
    };
  }

  const [queueRow, conflictRow, metaRow] = await Promise.all([
    db.getFirstAsync<{ pending: number; failed: number; last_err: string | null }>(
      `SELECT
        SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        MAX(last_error_code) AS last_err
       FROM sync_queue_v2
       WHERE workspace_id = ?`,
      [ws.id]
    ),
    db.getFirstAsync<{ c: number }>(
      "SELECT COUNT(*) AS c FROM sync_conflicts WHERE workspace_id = ? AND resolved_at IS NULL",
      [ws.id]
    ),
    db.getFirstAsync<{
      last_success_at: string | null;
      status: string;
    }>(
      "SELECT last_success_at, status FROM sync_metadata WHERE workspace_id = ? AND provider = 'google_sheets'",
      [ws.id]
    ),
  ]);

  const pending_count = queueRow?.pending ?? 0;
  const failed_count = queueRow?.failed ?? 0;
  const conflict_count = conflictRow?.c ?? 0;
  const last_synced_at = metaRow?.last_success_at ?? (await getSyncMeta("last_synced_at"));
  const lastErr = queueRow?.last_err ?? null;

  const isAuthExpired =
    metaRow?.status === "PERMISSION_EXPIRED" ||
    Boolean(lastErr && (lastErr.includes("GOOGLE_AUTH_EXPIRED") || lastErr.includes("GOOGLE_PERMISSION_ERROR")));

  const ui_state: SyncUiState = isAuthExpired
    ? "PERMISSION_EXPIRED"
    : conflict_count > 0
      ? "CONFLICT_NEEDS_ATTENTION"
      : failed_count > 0
        ? "SYNC_FAILED"
        : pending_count > 0
          ? "READY_TO_SYNC"
          : "SYNCED";

  const overall_status: SyncStats["overall_status"] =
    isAuthExpired || conflict_count > 0 || failed_count > 0
      ? "ERROR"
      : pending_count > 0
        ? "PENDING"
        : "SYNCED";

  return {
    pending_count,
    failed_count,
    conflict_count,
    last_synced_at,
    overall_status,
    ui_state,
    last_error_message: lastErr,
  };
}

async function uploadPendingReceiptsForFamily(workspaceId: string): Promise<void> {
  const cfg = await getIntegrationConfig();
  if (!cfg.enableDriveReceiptUpload || !cfg.googleDriveFolderId) {
    return; // Respect privacy-by-default
  }

  const db = await getDatabase();
  const pendingReceipts = await db.getAllAsync<{
    id: string;
    transaction_id: string | null;
    local_uri: string | null;
    mime_type: string;
  }>(
    `SELECT id, transaction_id, local_uri, mime_type
     FROM receipts
     WHERE workspace_id = ? AND upload_status = 'pending_upload' AND local_uri IS NOT NULL`,
    [workspaceId]
  );

  for (const rcp of pendingReceipts) {
    if (!rcp.local_uri) continue;
    try {
      const tx = rcp.transaction_id
        ? await db.getFirstAsync<{
            id: string;
            transaction_date: string;
            merchant: string;
            amount: number;
          }>(
            "SELECT id, transaction_date, merchant, amount FROM transactions WHERE id = ?",
            [rcp.transaction_id]
          )
        : null;

      const txDate = tx?.transaction_date ?? new Date().toISOString().slice(0, 10);
      const [yearStr, monthStr] = txDate.split("-");
      const ext = rcp.mime_type === "image/png" ? "png" : "jpg";
      const safeMerchant = (tx?.merchant || "struk")
        .replace(/[^a-zA-Z0-9]/g, "_")
        .slice(0, 24);

      const uploaded = await uploadReceiptEvidenceMobile({
        localUri: rcp.local_uri,
        mimeType: rcp.mime_type,
        fileName: `${txDate}_${tx?.id ?? rcp.id}_${safeMerchant}_${tx?.amount ?? 0}.${ext}`,
        fiscalYear: Number(yearStr) || new Date().getFullYear(),
        month: Number(monthStr) || 1,
      });

      await db.runAsync(
        `UPDATE receipts
         SET drive_file_id = ?, drive_file_url = ?, upload_status = 'uploaded', updated_at = ?
         WHERE id = ?`,
        [uploaded.fileId, uploaded.webViewLink, new Date().toISOString(), rcp.id]
      );
    } catch {
      // Optional receipt upload failure MUST NOT block financial sync or lose local receipt
      await db.runAsync(
        "UPDATE receipts SET upload_status = 'failed', updated_at = ? WHERE id = ?",
        [new Date().toISOString(), rcp.id]
      );
    }
  }
}

async function getLocalEntityState(
  entityType: SyncEntityType,
  entityId: string
): Promise<{
  exists: boolean;
  revision: number;
  deletedAt: string | null;
  payloadJson: string;
}> {
  const db = await getDatabase();
  const tableMap: Record<SyncEntityType, string> = {
    account: "accounts",
    category: "categories",
    transaction: "transactions",
    budget: "budgets",
    budget_line: "budget_lines",
    savings_goal: "savings_goals",
    workspace: "workspaces",
    business_catalog_item: "business_catalog_items",
  };
  const table = tableMap[entityType];
  const row = await db.getFirstAsync<Record<string, unknown>>(
    `SELECT * FROM ${table} WHERE id = ?`,
    [entityId]
  );

  if (!row) {
    return { exists: false, revision: 0, deletedAt: null, payloadJson: "{}" };
  }

  return {
    exists: true,
    revision: Number(row.revision ?? 1),
    deletedAt: (row.deleted_at as string | null) ?? null,
    payloadJson: JSON.stringify(row),
  };
}

async function applyRemoteSyncEventToSqlite(ev: SyncEventEnvelope): Promise<void> {
  const db = await getDatabase();
  const rawPayload = JSON.parse(ev.payloadJson) as Record<string, unknown>;
  const now = new Date().toISOString();

  if (ev.entityType === "account") {
    if (ev.operation === "delete") {
      await db.runAsync(
        "UPDATE accounts SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
        [ev.occurredAt, ev.revision, ev.occurredAt, ev.entityId]
      );
      return;
    }
    const acc = AccountSchema.parse({ ...rawPayload, workspace_id: ev.workspaceId, revision: ev.revision });
    await db.runAsync(
      `INSERT OR REPLACE INTO accounts (
        id, workspace_id, name, type, opening_balance, is_archived,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        acc.id,
        acc.workspace_id,
        acc.name,
        acc.type,
        toIntegerRupiah(acc.opening_balance),
        acc.is_archived ? 1 : 0,
        acc.created_at,
        acc.updated_at,
        acc.revision,
        acc.origin_device_id,
        acc.deleted_at,
      ]
    );
  } else if (ev.entityType === "category") {
    if (ev.operation === "delete") {
      await db.runAsync(
        "UPDATE categories SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
        [ev.occurredAt, ev.revision, ev.occurredAt, ev.entityId]
      );
      return;
    }
    const cat = V2CategorySchema.parse({ ...rawPayload, workspace_id: ev.workspaceId, revision: ev.revision });
    await db.runAsync(
      `INSERT OR REPLACE INTO categories (
        id, workspace_id, group_name, name, type, parent_id, icon, color,
        is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cat.id,
        cat.workspace_id,
        cat.group_name,
        cat.name,
        cat.type,
        cat.parent_id,
        cat.icon,
        cat.color,
        cat.is_system ? 1 : 0,
        cat.is_archived ? 1 : 0,
        cat.created_at,
        cat.updated_at,
        cat.revision,
        cat.origin_device_id,
        cat.deleted_at,
      ]
    );
  } else if (ev.entityType === "transaction") {
    if (ev.operation === "delete") {
      await db.runAsync(
        "UPDATE transactions SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
        [ev.occurredAt, ev.revision, ev.occurredAt, ev.entityId]
      );
      return;
    }
    const tx = V2TransactionBaseSchema.parse({
      ...rawPayload,
      workspace_id: ev.workspaceId,
      revision: ev.revision,
    });
    await db.runAsync(
      `INSERT OR REPLACE INTO transactions (
        id, workspace_id, type, account_id, destination_account_id, category_id, savings_goal_id,
        amount, subtotal_amount, discount_type, discount_value, discount_amount,
        transaction_date, merchant, note, payment_method,
        payer_user_id, beneficiary_user_id, source, status, created_by_user_id,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tx.id,
        tx.workspace_id,
        tx.type,
        tx.account_id,
        tx.destination_account_id,
        tx.category_id,
        tx.savings_goal_id ?? null,
        toIntegerRupiah(tx.amount),
        tx.subtotal_amount !== null && tx.subtotal_amount !== undefined
          ? toIntegerRupiah(tx.subtotal_amount)
          : null,
        tx.discount_type ?? null,
        tx.discount_value ?? null,
        tx.discount_amount !== undefined ? toIntegerRupiah(tx.discount_amount) : 0,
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
        tx.deleted_at,
      ]
    );
    if (Array.isArray(rawPayload.items)) {
      await db.runAsync("DELETE FROM transaction_items WHERE transaction_id = ?", [tx.id]);
      for (const rawItem of rawPayload.items) {
        const parsedItem = TransactionItemSchema.safeParse({
          ...(rawItem as Record<string, unknown>),
          transaction_id: tx.id,
        });
        if (!parsedItem.success) continue;
        const item = parsedItem.data;
        await db.runAsync(
          `INSERT OR REPLACE INTO transaction_items (
            id, transaction_id, name, quantity_milli, unit_price, line_total,
            catalog_item_id, item_kind, unit_label, discount_type, discount_value, discount_amount, line_subtotal,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            tx.id,
            item.name,
            item.quantity_milli,
            item.unit_price,
            item.line_total,
            item.catalog_item_id ?? null,
            item.item_kind ?? "goods",
            item.unit_label ?? "pcs",
            item.discount_type ?? null,
            item.discount_value ?? null,
            item.discount_amount ?? 0,
            item.line_subtotal ?? item.line_total ?? null,
            item.created_at || now,
            item.updated_at || now,
          ]
        );
      }
    }
  } else if (ev.entityType === "budget") {
    if (ev.operation === "delete") {
      await db.runAsync(
        "UPDATE budgets SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
        [ev.occurredAt, ev.revision, ev.occurredAt, ev.entityId]
      );
      return;
    }
    const budgetObj = (rawPayload.budget ?? rawPayload) as Record<string, unknown>;
    const bud = MonthlyBudgetSchema.parse({
      ...budgetObj,
      workspace_id: ev.workspaceId,
      revision: ev.revision,
    });
    await db.runAsync(
      `INSERT OR REPLACE INTO budgets (
        id, workspace_id, name, period_type, period_start, period_end,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        bud.id,
        bud.workspace_id,
        bud.name,
        bud.period_type,
        bud.period_start,
        bud.period_end,
        bud.created_at,
        bud.updated_at,
        bud.revision,
        bud.origin_device_id,
        bud.deleted_at,
      ]
    );

    if (Array.isArray(rawPayload.lines)) {
      for (const rawLine of rawPayload.lines) {
        const line = BudgetLineSchema.parse(rawLine);
        await db.runAsync(
          `INSERT OR REPLACE INTO budget_lines (
            id, budget_id, category_id, amount, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            line.id,
            bud.id,
            line.category_id,
            toIntegerRupiah(line.amount),
            line.notes,
            line.created_at || now,
            line.updated_at || now,
          ]
        );
      }
    }
  } else if (ev.entityType === "workspace") {
    // Workspace directory (Usaha A, Usaha B, ...). Literal type 'business' in the schema + the
    // `is_mandatory = 0` guard guarantee Pribadi / Keluarga can never be overwritten remotely.
    const entry = WorkspaceDirectoryEntrySchema.parse(rawPayload);
    const deletedAt =
      ev.operation === "delete" ? (entry.deleted_at ?? ev.occurredAt) : entry.deleted_at;
    await db.runAsync(
      `INSERT INTO workspaces (
        id, name, type, owner_user_id, currency_code, timezone,
        created_at, updated_at, deleted_at, is_mandatory, revision
      ) VALUES (?, ?, 'business', ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        owner_user_id = excluded.owner_user_id,
        currency_code = excluded.currency_code,
        timezone = excluded.timezone,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        revision = excluded.revision
      WHERE workspaces.is_mandatory = 0`,
      [
        entry.id,
        entry.name,
        entry.owner_user_id,
        entry.currency_code,
        entry.timezone,
        entry.created_at,
        entry.updated_at,
        deletedAt,
        ev.revision,
      ]
    );
    if (entry.spreadsheet_id) {
      await db.runAsync(
        `INSERT INTO workspace_integrations (
          id, workspace_id, provider, spreadsheet_id, drive_folder_id, configuration_json, created_at, updated_at
        ) VALUES (?, ?, 'google_sheets', ?, NULL, NULL, ?, ?)
        ON CONFLICT(workspace_id, provider) DO UPDATE SET
          spreadsheet_id = excluded.spreadsheet_id,
          updated_at = excluded.updated_at`,
        [`${entry.id}-int-sheets`, entry.id, entry.spreadsheet_id, now, now]
      );
    }
    const localUser = await getCurrentUser();
    await db.runAsync(
      `INSERT OR IGNORE INTO workspace_members (
        id, workspace_id, user_id, display_name, email, role, status, joined_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'member', 'active', ?, ?, ?)`,
      [
        `${entry.id}-mbr-${localUser.id}`,
        entry.id,
        localUser.id,
        localUser.display_name ?? "Saya",
        localUser.email ?? "",
        now,
        now,
        now,
      ]
    );
  } else if (ev.entityType === "savings_goal") {
    if (ev.operation === "delete") {
      await db.runAsync(
        "UPDATE savings_goals SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
        [ev.occurredAt, ev.revision, ev.occurredAt, ev.entityId]
      );
      return;
    }
    const goal = SavingsGoalSchema.parse({
      ...rawPayload,
      workspace_id: ev.workspaceId,
      revision: ev.revision,
    });
    await db.runAsync(
      `INSERT OR REPLACE INTO savings_goals (
        id, workspace_id, name, target_amount, current_amount, target_date, linked_account_id,
        created_at, updated_at, revision, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        goal.id,
        goal.workspace_id,
        goal.name,
        toIntegerRupiah(goal.target_amount),
        toIntegerRupiah(goal.current_amount ?? 0),
        goal.target_date,
        goal.linked_account_id,
        goal.created_at,
        goal.updated_at,
        goal.revision,
        goal.deleted_at,
      ]
    );
  } else if (ev.entityType === "business_catalog_item") {
    if (ev.operation === "delete") {
      await db.runAsync(
        "UPDATE business_catalog_items SET deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?",
        [ev.occurredAt, ev.revision, ev.occurredAt, ev.entityId]
      );
      return;
    }
    const ci = BusinessCatalogItemSchema.parse({
      ...rawPayload,
      workspace_id: ev.workspaceId,
      revision: ev.revision,
    });
    await db.runAsync(
      `INSERT OR REPLACE INTO business_catalog_items (
        id, workspace_id, kind, sku, name, unit_label, default_price, default_category_id,
        is_active, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ci.id,
        ci.workspace_id,
        ci.kind,
        ci.sku,
        ci.name,
        ci.unit_label,
        toIntegerRupiah(ci.default_price),
        ci.default_category_id,
        ci.is_active ? 1 : 0,
        ci.created_at,
        ci.updated_at,
        ci.revision,
        ci.origin_device_id,
        ci.deleted_at,
      ]
    );
  }
}

/**
 * Runs a full Workspace Synchronization cycle (Keluarga, Usaha, or opt-in Pribadi with dedicated sheet):
 * 1. Guard: refuses to sync Personal workspace unless bound to its own dedicated spreadsheet.
 * 2. Initializes versioned Sheets schema (`_meta` + `ChangeLog` + entity tabs).
 * 3. Uploads optional receipts (if enabled by user).
 * 4. Pushes batched pending events idempotently to `ChangeLog` with exponential backoff on error.
 * 5. Pulls new `ChangeLog` events by cursor, detecting & isolating conflicts into `sync_conflicts`.
 * 6. Projects materialized tabs for spreadsheet readability.
 */
export async function runFullSync(
  workspaceId: string = FAMILY_WORKSPACE_ID,
  sheetRepoOverride?: FamilySheetRepository
): Promise<{
  pushed: number;
  failed: number;
  eventsPulled: number;
  conflictsDetected: number;
  stats: ExtendedSyncStats;
}> {
  const cfg = await getIntegrationConfig();
  const db = await getDatabase();
  // Kept as `familyWs` for minimal diff: it is the target workspace (Keluarga, Usaha X, or opt-in Pribadi).
  const familyWs = await getWorkspaceById(workspaceId);
  const personalSheetConfigured = await hasDedicatedPersonalSheet();
  if (!shouldEnqueueForWorkspace(familyWs.type, { personalSheetConfigured })) {
    throw new Error(
      "Workspace Pribadi masih mode lokal. Hubungkan GSheet Pribadi di Kelola Ruang untuk sinkronisasi multi-device."
    );
  }

  // Hard Guard: Purge any stray Personal-workspace items when no dedicated Personal sheet is configured
  if (!personalSheetConfigured) {
    await db.runAsync(
      "DELETE FROM sync_queue_v2 WHERE workspace_id IN (SELECT id FROM workspaces WHERE type = 'personal')"
    );
  }

  // Support optional Backend API mode (Keluarga only)
  if (cfg.mode === "backend" && familyWs.id === FAMILY_WORKSPACE_ID) {
    const res = await apiFetch<{ data: Transaction[] }>("/api/transactions");
    const now = new Date().toISOString();
    await setSyncMeta("last_synced_at", now);
    const stats = await getSyncStats(familyWs.id);
    return {
      pushed: 0,
      failed: 0,
      eventsPulled: res.data.length,
      conflictsDetected: 0,
      stats,
    };
  }

  const now = new Date().toISOString();
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();

  // Each workspace owns its own Google Spreadsheet (workspace_integrations); Keluarga falls back
  // to the legacy global Sheet ID setting.
  const integRow = await db.getFirstAsync<{ spreadsheet_id: string | null }>(
    "SELECT spreadsheet_id FROM workspace_integrations WHERE workspace_id = ? AND provider = 'google_sheets'",
    [familyWs.id]
  );
  const resolvedSheetId =
    integRow?.spreadsheet_id?.trim() ||
    (familyWs.id === FAMILY_WORKSPACE_ID ? cfg.googleSheetId : "");
  if (!resolvedSheetId) {
    throw new Error(
      `Google Spreadsheet untuk "${familyWs.name}" belum dibuat/dihubungkan. Buka Kelola Ruang untuk membuatnya.`
    );
  }
  if (
    familyWs.type === "personal" &&
    cfg.googleSheetId &&
    resolvedSheetId === cfg.googleSheetId.trim()
  ) {
    throw new Error(
      "Isolasi dilanggar: Spreadsheet Pribadi tidak boleh sama dengan Spreadsheet Keluarga."
    );
  }
  const sheetRepo: FamilySheetRepository =
    sheetRepoOverride ?? new GoogleFamilySheetRepository(resolvedSheetId);

  try {
    await sheetRepo.ensureFamilySchema(familyWs.id, familyWs.name);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal terhubung ke Google Sheets";
    const status =
      msg.includes("GOOGLE_AUTH_EXPIRED") || msg.includes("GOOGLE_PERMISSION_ERROR")
        ? "PERMISSION_EXPIRED"
        : "FAILED";
    await db.runAsync(
      `INSERT OR REPLACE INTO sync_metadata (
        id, workspace_id, provider, last_pulled_cursor, last_success_at, last_attempt_at, status, updated_at
      ) VALUES (?, ?, 'google_sheets',
        (SELECT last_pulled_cursor FROM sync_metadata WHERE workspace_id = ? AND provider = 'google_sheets'),
        (SELECT last_success_at FROM sync_metadata WHERE workspace_id = ? AND provider = 'google_sheets'),
        ?, ?, ?)`,
      [`${familyWs.id}-meta-sheets`, familyWs.id, familyWs.id, familyWs.id, now, status, now]
    );
    throw err;
  }

  // Optional Drive receipt upload (non-blocking)
  await uploadPendingReceiptsForFamily(familyWs.id);

  // 1. PUSH Batch
  const dueItems = await db.getAllAsync<SyncQueueV2Row>(
    `SELECT * FROM sync_queue_v2
     WHERE workspace_id = ?
       AND status IN ('pending', 'failed')
       AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
     ORDER BY created_at ASC
     LIMIT 50`,
    [familyWs.id, now]
  );

  let pushed = 0;
  let failed = 0;

  if (dueItems.length > 0) {
    const envelopes: SyncEventEnvelope[] = dueItems.map((item) => ({
      eventId: item.id,
      workspaceId: familyWs.id,
      entityType: item.entity_type,
      entityId: item.entity_id,
      operation: item.operation,
      revision: item.revision,
      baseRevision: item.base_revision,
      originDeviceId: deviceId,
      actorUserId: user.id,
      occurredAt: item.created_at,
      schemaVersion: FAMILY_SHEETS_V2_VERSION,
      payloadJson: item.payload_json,
    }));

    try {
      await sheetRepo.appendEventsToChangeLog(envelopes);
      await db.withTransactionAsync(async () => {
        for (const item of dueItems) {
          await db.runAsync(
            "INSERT OR IGNORE INTO sync_applied_events (event_id, workspace_id, applied_at) VALUES (?, ?, ?)",
            [item.id, familyWs.id, now]
          );
          await db.runAsync("DELETE FROM sync_queue_v2 WHERE id = ?", [item.id]);
        }
      });
      pushed = dueItems.length;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "SYNC_PUSH_ERROR";
      failed = dueItems.length;
      await db.withTransactionAsync(async () => {
        for (const item of dueItems) {
          const nextAttemptCount = item.attempt_count + 1;
          const backoffMs = computeRetryBackoffMs(nextAttemptCount, Math.random());
          const nextAttemptIso = new Date(Date.now() + backoffMs).toISOString();
          await db.runAsync(
            `UPDATE sync_queue_v2
             SET status = 'failed', attempt_count = ?, next_attempt_at = ?, last_error_code = ?
             WHERE id = ?`,
            [nextAttemptCount, nextAttemptIso, errMsg.slice(0, 200), item.id]
          );
        }
      });
      throw err;
    }
  }

  // 2. PULL Batch from ChangeLog cursor
  const metaRow = await db.getFirstAsync<{ last_pulled_cursor: string | null }>(
    "SELECT last_pulled_cursor FROM sync_metadata WHERE workspace_id = ? AND provider = 'google_sheets'",
    [familyWs.id]
  );
  const startCursor = Math.max(2, Number(metaRow?.last_pulled_cursor) || 2);
  const pullRes = await sheetRepo.pullEventsFromChangeLog(startCursor, 200);

  let eventsPulled = 0;
  let conflictsDetected = 0;

  if (pullRes.events.length > 0) {
    await db.withTransactionAsync(async () => {
      for (const ev of pullRes.events) {
        if (ev.workspaceId !== familyWs.id) continue;

        const alreadyApplied = await db.getFirstAsync<{ event_id: string }>(
          "SELECT event_id FROM sync_applied_events WHERE event_id = ?",
          [ev.eventId]
        );
        if (alreadyApplied || ev.originDeviceId === deviceId) {
          await db.runAsync(
            "INSERT OR IGNORE INTO sync_applied_events (event_id, workspace_id, applied_at) VALUES (?, ?, ?)",
            [ev.eventId, familyWs.id, now]
          );
          continue;
        }

        const pendingLocal = await db.getFirstAsync<{ id: string }>(
          `SELECT id FROM sync_queue_v2
           WHERE workspace_id = ? AND entity_type = ? AND entity_id = ? AND status IN ('pending', 'failed')`,
          [familyWs.id, ev.entityType, ev.entityId]
        );

        const localState = await getLocalEntityState(ev.entityType, ev.entityId);
        const payloadsSemanticallyEqual =
          localState.exists &&
          areSyncPayloadsSemanticallyEqual(localState.payloadJson, ev.payloadJson);
        const conflictCheck = detectSyncConflict({
          localExists: localState.exists,
          localRevision: localState.revision,
          localHasPendingChange: Boolean(pendingLocal),
          localDeletedAt: localState.deletedAt,
          remoteOperation: ev.operation,
          remoteBaseRevision: ev.baseRevision,
          remoteRevision: ev.revision,
          payloadsSemanticallyEqual,
        });

        if (conflictCheck.isConflict) {
          await db.runAsync(
            `INSERT INTO sync_conflicts (
              id, workspace_id, entity_type, entity_id,
              base_revision, local_revision, remote_revision,
              local_payload_json, remote_payload_json, detected_at, resolution, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
            [
              generateUuid(),
              familyWs.id,
              ev.entityType,
              ev.entityId,
              ev.baseRevision,
              localState.revision,
              ev.revision,
              localState.payloadJson,
              ev.payloadJson,
              now,
            ]
          );
          conflictsDetected += 1;
        } else if (payloadsSemanticallyEqual && ev.revision <= localState.revision) {
          // Semantically identical record (e.g. default seeded accounts/categories); no-op
        } else {
          try {
            await applyRemoteSyncEventToSqlite(ev);
            eventsPulled += 1;
          } catch {
            // Skip malformed entity payload safely without poisoning DB transaction
          }
        }

        await db.runAsync(
          "INSERT OR IGNORE INTO sync_applied_events (event_id, workspace_id, applied_at) VALUES (?, ?, ?)",
          [ev.eventId, familyWs.id, now]
        );
      }
    });
  }

  // Advance pull cursor ONLY after transaction commit
  await db.runAsync(
    `INSERT OR REPLACE INTO sync_metadata (
      id, workspace_id, provider, last_pulled_cursor, last_success_at, last_attempt_at, status, updated_at
    ) VALUES (?, ?, 'google_sheets', ?, ?, ?, 'SYNCED', ?)`,
    [
      `${familyWs.id}-meta-sheets`,
      familyWs.id,
      String(pullRes.nextCursorRow),
      now,
      now,
      now,
    ]
  );
  await setSyncMeta("last_synced_at", now);

  // 3. Project latest materialized state tabs if we pushed changes (or always for business accounting tabs)
  if (pushed > 0 || familyWs.type === "business") {
    try {
      const [
        members,
        accounts,
        categories,
        transactions,
        transactionItems,
        budgets,
        budgetLines,
        savingsGoals,
        businessInvoices,
        businessCashCloses,
        businessCatalogItems,
      ] = await Promise.all([
        listWorkspaceMembers(familyWs.id),
        listAccounts(familyWs.id, true),
        listV2Categories(familyWs.id, true),
        db.getAllAsync<V2Transaction>(
          "SELECT * FROM transactions WHERE workspace_id = ? AND status = 'posted'",
          [familyWs.id]
        ),
        db.getAllAsync<TransactionItem>(
          `SELECT ti.* FROM transaction_items ti
           JOIN transactions t ON t.id = ti.transaction_id
           WHERE t.workspace_id = ? AND t.status = 'posted' AND t.deleted_at IS NULL`,
          [familyWs.id]
        ),
        db.getAllAsync<MonthlyBudget>(
          "SELECT * FROM budgets WHERE workspace_id = ?",
          [familyWs.id]
        ),
        db.getAllAsync<BudgetLine>(
          `SELECT bl.* FROM budget_lines bl
           JOIN budgets b ON b.id = bl.budget_id
           WHERE b.workspace_id = ?`,
          [familyWs.id]
        ),
        db.getAllAsync<SavingsGoal>(
          "SELECT * FROM savings_goals WHERE workspace_id = ?",
          [familyWs.id]
        ),
        familyWs.type === "business"
          ? listBusinessInvoices(familyWs.id)
          : Promise.resolve([]),
        familyWs.type === "business"
          ? listBusinessCashCloses(familyWs.id)
          : Promise.resolve([]),
        familyWs.type === "business"
          ? listBusinessCatalogItems(familyWs.id, true)
          : Promise.resolve([]),
      ]);

      const workspaceDirectory =
        familyWs.id === FAMILY_WORKSPACE_ID ? await listWorkspaceDirectoryRows() : undefined;
      await sheetRepo.projectSnapshotTabs({
        workspaceDirectory,
        workspaceId: familyWs.id,
        workspaceName: familyWs.name,
        workspaceType: familyWs.type,
        members,
        accounts,
        categories,
        transactions,
        transactionItems,
        budgets,
        budgetLines,
        savingsGoals,
        businessInvoices,
        businessCashCloses,
        businessCatalogItems,
      });
    } catch {
      // Materialized view projection is best-effort; ChangeLog already safely committed
    }
  }

  const stats = await getSyncStats(familyWs.id);
  return {
    pushed,
    failed,
    eventsPulled,
    conflictsDetected,
    stats,
  };
}

/**
 * Resolves a recorded sync conflict per user's explicit choice ('keep_local' or 'accept_remote').
 */
export async function resolveSyncConflict(params: {
  conflictId: string;
  resolution: SyncConflictResolution;
}): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  const conflict = await db.getFirstAsync<{
    id: string;
    workspace_id: string;
    entity_type: SyncEntityType;
    entity_id: string;
    local_revision: number;
    remote_revision: number;
    local_payload_json: string;
    remote_payload_json: string;
  }>("SELECT * FROM sync_conflicts WHERE id = ? AND resolved_at IS NULL", [
    params.conflictId,
  ]);

  if (!conflict) return;

  const winningRevision = Math.max(conflict.local_revision, conflict.remote_revision) + 1;
  const deviceId = await getOrCreateDeviceId();
  const user = await getCurrentUser();

  await db.withTransactionAsync(async () => {
    if (params.resolution === "accept_remote") {
      // Cancel pending local queue item for this entity & apply remote payload
      await db.runAsync(
        "DELETE FROM sync_queue_v2 WHERE workspace_id = ? AND entity_type = ? AND entity_id = ?",
        [conflict.workspace_id, conflict.entity_type, conflict.entity_id]
      );

      const remoteObj = JSON.parse(conflict.remote_payload_json) as Record<string, unknown>;
      const isDeleted = Boolean(remoteObj.deleted_at);
      await applyRemoteSyncEventToSqlite({
        eventId: generateUuid(),
        workspaceId: conflict.workspace_id,
        entityType: conflict.entity_type,
        entityId: conflict.entity_id,
        operation: isDeleted ? "delete" : "upsert",
        revision: winningRevision,
        baseRevision: conflict.remote_revision,
        originDeviceId: "conflict-resolver",
        actorUserId: user.id,
        occurredAt: now,
        schemaVersion: FAMILY_SHEETS_V2_VERSION,
        payloadJson: JSON.stringify({ ...remoteObj, revision: winningRevision, updated_at: now }),
      });
    } else {
      // keep_local: bump local revision above remote & enqueue authoritative resolution event
      const localObj = JSON.parse(conflict.local_payload_json) as Record<string, unknown>;
      const updatedLocal = {
        ...localObj,
        revision: winningRevision,
        updated_at: now,
        origin_device_id: deviceId,
      };
      const isDeleted = Boolean(localObj.deleted_at);

      await applyRemoteSyncEventToSqlite({
        eventId: generateUuid(),
        workspaceId: conflict.workspace_id,
        entityType: conflict.entity_type,
        entityId: conflict.entity_id,
        operation: isDeleted ? "delete" : "upsert",
        revision: winningRevision,
        baseRevision: conflict.remote_revision,
        originDeviceId: deviceId,
        actorUserId: user.id,
        occurredAt: now,
        schemaVersion: FAMILY_SHEETS_V2_VERSION,
        payloadJson: JSON.stringify(updatedLocal),
      });

      await db.runAsync(
        "DELETE FROM sync_queue_v2 WHERE workspace_id = ? AND entity_type = ? AND entity_id = ?",
        [conflict.workspace_id, conflict.entity_type, conflict.entity_id]
      );

      await db.runAsync(
        `INSERT INTO sync_queue_v2 (
          id, workspace_id, entity_type, entity_id, operation,
          revision, base_revision, payload_json, created_at,
          attempt_count, next_attempt_at, status, last_error_code
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'pending', NULL)`,
        [
          generateUuid(),
          conflict.workspace_id,
          conflict.entity_type,
          conflict.entity_id,
          isDeleted ? "delete" : "upsert",
          winningRevision,
          conflict.remote_revision,
          JSON.stringify(updatedLocal),
          now,
        ]
      );
    }

    await db.runAsync(
      "UPDATE sync_conflicts SET resolution = ?, resolved_at = ? WHERE id = ?",
      [params.resolution, now, conflict.id]
    );
  });
}
