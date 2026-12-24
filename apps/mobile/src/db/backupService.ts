import {
  BackupSnapshotSchema,
  BackupV2SnapshotSchema,
  EncryptedBackupEnvelopeSchema,
  toIntegerRupiah,
  type Account,
  type BackupRestoreMode,
  type BackupSnapshot,
  type BackupV2Snapshot,
  type BudgetLine,
  type BusinessCatalogItem,
  type GoalContribution,
  type MonthlyBudget,
  type SavingsGoal,
  type TransactionItem,
  type V2Category,
  type V2Transaction,
  type Workspace,
} from "@budget-hub/shared";
import { File, Paths } from "expo-file-system";
import { apiFetch } from "../lib/api";
import { decryptBackupPayload, encryptBackupPayload } from "../services/cryptoBackup";
import {
  downloadEncryptedBackupFromDriveMobile,
  listEncryptedBackupsFromDriveMobile,
  uploadEncryptedBackupToDriveMobile,
  type DriveBackupFileItem,
} from "../services/googleDriveClient";
import { exportSheetsSnapshotMobile } from "../services/googleSheetsClient";
import { getIntegrationMode } from "../services/integrationConfig";
import { getDatabase, getSyncMeta, setSyncMeta } from "./database";
import { DEFAULT_LOCAL_USER_ID, FAMILY_WORKSPACE_ID, PERSONAL_WORKSPACE_ID } from "./migrations";

export interface OfflineStorageSummary {
  workspaces: number;
  accounts: number;
  categories: number;
  budgets: number;
  transactions: number;
  last_backup_at: string | null;
  last_restore_at: string | null;
  last_recovery_point_uri: string | null;
}

export async function getOfflineStorageSummary(): Promise<OfflineStorageSummary> {
  const db = await getDatabase();
  const [ws, acc, cat, bud, tx, lastBackup, lastRestore, lastRecoveryUri] =
    await Promise.all([
      db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM workspaces WHERE deleted_at IS NULL"
      ),
      db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM accounts WHERE deleted_at IS NULL"
      ),
      db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM categories WHERE deleted_at IS NULL"
      ),
      db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM budgets WHERE deleted_at IS NULL"
      ),
      db.getFirstAsync<{ c: number }>(
        "SELECT COUNT(*) AS c FROM transactions WHERE deleted_at IS NULL"
      ),
      getSyncMeta("last_backup_at"),
      getSyncMeta("last_restore_at"),
      getSyncMeta("last_recovery_point_uri"),
    ]);

  return {
    workspaces: ws?.c ?? 0,
    accounts: acc?.c ?? 0,
    categories: cat?.c ?? 0,
    budgets: bud?.c ?? 0,
    transactions: tx?.c ?? 0,
    last_backup_at: lastBackup,
    last_restore_at: lastRestore,
    last_recovery_point_uri: lastRecoveryUri,
  };
}

/**
 * Exports full SQLite v2 multi-workspace snapshot.
 */
export async function createLocalBackupV2Snapshot(): Promise<BackupV2Snapshot> {
  const db = await getDatabase();

  const [
    workspaces,
    rawAccounts,
    rawCategories,
    transactions,
    transactionItems,
    budgets,
    budgetLines,
    savingsGoals,
    goalContributions,
    rawCatalogItems,
  ] = await Promise.all([
    db.getAllAsync<Workspace>("SELECT * FROM workspaces"),
    db.getAllAsync<Omit<Account, "is_archived"> & { is_archived: number }>(
      "SELECT * FROM accounts"
    ),
    db.getAllAsync<
      Omit<V2Category, "is_system" | "is_archived"> & {
        is_system: number;
        is_archived: number;
      }
    >("SELECT * FROM categories"),
    db.getAllAsync<V2Transaction>("SELECT * FROM transactions"),
    db.getAllAsync<TransactionItem>("SELECT * FROM transaction_items"),
    db.getAllAsync<MonthlyBudget>("SELECT * FROM budgets"),
    db.getAllAsync<BudgetLine>("SELECT * FROM budget_lines"),
    db.getAllAsync<SavingsGoal>("SELECT * FROM savings_goals"),
    db.getAllAsync<GoalContribution>("SELECT * FROM goal_contributions"),
    db.getAllAsync<Omit<BusinessCatalogItem, "is_active"> & { is_active: number }>(
      "SELECT * FROM business_catalog_items"
    ),
  ]);

  const now = new Date().toISOString();
  const snapshot: BackupV2Snapshot = BackupV2SnapshotSchema.parse({
    schema_version: 2,
    created_at: now,
    app_version: "0.2.0",
    workspaces,
    accounts: rawAccounts.map((a) => ({
      ...a,
      opening_balance: toIntegerRupiah(a.opening_balance),
      is_archived: a.is_archived === 1,
    })),
    categories: rawCategories.map((c) => ({
      ...c,
      is_system: c.is_system === 1,
      is_archived: c.is_archived === 1,
    })),
    transactions: transactions.map((t) => ({
      ...t,
      amount: toIntegerRupiah(t.amount),
      subtotal_amount:
        t.subtotal_amount !== null && t.subtotal_amount !== undefined
          ? toIntegerRupiah(t.subtotal_amount)
          : null,
      discount_amount:
        t.discount_amount !== null && t.discount_amount !== undefined
          ? toIntegerRupiah(t.discount_amount)
          : 0,
    })),
    transaction_items: transactionItems.map((it) => ({
      ...it,
      discount_amount:
        it.discount_amount !== null && it.discount_amount !== undefined
          ? toIntegerRupiah(it.discount_amount)
          : 0,
      line_subtotal:
        it.line_subtotal !== null && it.line_subtotal !== undefined
          ? toIntegerRupiah(it.line_subtotal)
          : null,
    })),
    budgets,
    budget_lines: budgetLines.map((l) => ({
      ...l,
      amount: toIntegerRupiah(l.amount),
    })),
    savings_goals: savingsGoals.map((g) => ({
      ...g,
      target_amount: toIntegerRupiah(g.target_amount),
      current_amount: toIntegerRupiah(g.current_amount ?? 0),
    })),
    goal_contributions: goalContributions.map((gc) => ({
      ...gc,
      amount: toIntegerRupiah(gc.amount),
    })),
    business_catalog_items: rawCatalogItems.map((ci) => ({
      ...ci,
      default_price: toIntegerRupiah(ci.default_price),
      is_active: ci.is_active === 1,
    })),
  });

  await setSyncMeta("last_backup_at", now);
  return snapshot;
}

/**
 * FR-BKP-05: Never overwrite the current database without creating a recovery point first.
 */
export async function createPreRestoreRecoveryPoint(): Promise<string | null> {
  try {
    const currentSnapshot = await createLocalBackupV2Snapshot();
    const fileName = `recovery-point-${Date.now()}.json`;
    const file = new File(Paths.document, fileName);
    file.write(JSON.stringify(currentSnapshot));
    await setSyncMeta("last_recovery_point_uri", file.uri);
    return file.uri;
  } catch {
    return null;
  }
}

export async function restoreFromLastRecoveryPoint(): Promise<{
  accounts: number;
  categories: number;
  transactions: number;
}> {
  const uri = await getSyncMeta("last_recovery_point_uri");
  if (!uri) {
    throw new Error("Belum ada recovery point lokal yang tersimpan.");
  }
  const content = await new File(uri).text();
  return restoreLocalBackupAnyFormat(content, "REPLACE", undefined, true);
}

async function applyV2SnapshotToDatabase(
  snapshot: BackupV2Snapshot,
  mode: BackupRestoreMode,
  skipRecoveryPoint = false
): Promise<{
  accounts: number;
  categories: number;
  budgets: number;
  transactions: number;
}> {
  if (mode === "REPLACE" && !skipRecoveryPoint) {
    await createPreRestoreRecoveryPoint();
  }

  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.withTransactionAsync(async () => {
    if (mode === "REPLACE") {
      await db.runAsync("DELETE FROM goal_contributions");
      await db.runAsync("DELETE FROM savings_goals");
      await db.runAsync("DELETE FROM budget_lines");
      await db.runAsync("DELETE FROM budgets");
      await db.runAsync("DELETE FROM transaction_items");
      await db.runAsync("DELETE FROM business_catalog_items");
      await db.runAsync("DELETE FROM receipts");
      await db.runAsync("DELETE FROM transactions");
      await db.runAsync("DELETE FROM categories");
      await db.runAsync("DELETE FROM accounts");
      await db.runAsync("DELETE FROM sync_queue_v2");
    }

    for (const ws of snapshot.workspaces) {
      // Never REPLACE a workspace row (FK cascade would wipe its children in MERGE mode).
      // Mandatory workspaces are never overwritten; custom ones are upserted.
      const isMandatory =
        ws.is_mandatory || ws.id === PERSONAL_WORKSPACE_ID || ws.id === FAMILY_WORKSPACE_ID;
      if (isMandatory) {
        await db.runAsync(
          `INSERT OR IGNORE INTO workspaces (
            id, name, type, owner_user_id, currency_code, timezone,
            created_at, updated_at, deleted_at, is_mandatory, revision
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
          [
            ws.id,
            ws.name,
            ws.type,
            ws.owner_user_id,
            ws.currency_code,
            ws.timezone,
            ws.created_at,
            ws.updated_at,
            ws.revision,
          ]
        );
      } else {
        await db.runAsync(
          `INSERT INTO workspaces (
            id, name, type, owner_user_id, currency_code, timezone,
            created_at, updated_at, deleted_at, is_mandatory, revision
          ) VALUES (?, ?, 'business', ?, ?, ?, ?, ?, ?, 0, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            updated_at = excluded.updated_at,
            deleted_at = excluded.deleted_at,
            revision = excluded.revision
          WHERE workspaces.is_mandatory = 0`,
          [
            ws.id,
            ws.name,
            ws.owner_user_id,
            ws.currency_code,
            ws.timezone,
            ws.created_at,
            ws.updated_at,
            ws.deleted_at,
            ws.revision,
          ]
        );
      }
    }

    for (const acc of snapshot.accounts) {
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
    }

    for (const cat of snapshot.categories) {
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
    }

    for (const ci of snapshot.business_catalog_items ?? []) {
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

    for (const tx of snapshot.transactions) {
      if (mode === "MERGE") {
        const pending = await db.getFirstAsync<{ id: string }>(
          "SELECT id FROM sync_queue_v2 WHERE entity_type = 'transaction' AND entity_id = ? AND status = 'pending'",
          [tx.id]
        );
        if (pending) continue;
      }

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
    }

    for (const item of snapshot.transaction_items) {
      await db.runAsync(
        `INSERT OR REPLACE INTO transaction_items (
          id, transaction_id, name, quantity_milli, unit_price, line_total,
          catalog_item_id, item_kind, unit_label, discount_type, discount_value, discount_amount, line_subtotal,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          item.transaction_id,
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
          item.created_at,
          item.updated_at,
        ]
      );
    }

    for (const bud of snapshot.budgets) {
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
    }

    for (const line of snapshot.budget_lines) {
      await db.runAsync(
        `INSERT OR REPLACE INTO budget_lines (
          id, budget_id, category_id, amount, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          line.id,
          line.budget_id,
          line.category_id,
          toIntegerRupiah(line.amount),
          line.notes,
          line.created_at,
          line.updated_at,
        ]
      );
    }

    for (const goal of snapshot.savings_goals) {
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
    }

    for (const gc of snapshot.goal_contributions) {
      await db.runAsync(
        `INSERT OR REPLACE INTO goal_contributions (
          id, goal_id, transaction_id, amount, contribution_date, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          gc.id,
          gc.goal_id,
          gc.transaction_id,
          toIntegerRupiah(gc.amount),
          gc.contribution_date,
          gc.created_at,
        ]
      );
    }
  });

  await setSyncMeta("last_restore_at", now);

  return {
    accounts: snapshot.accounts.length,
    categories: snapshot.categories.length,
    budgets: snapshot.budgets.length,
    transactions: snapshot.transactions.length,
  };
}

/**
 * Converts a legacy v1 snapshot into v2 records seamlessly so older backup files still restore.
 */
async function importLegacyV1Snapshot(
  legacy: BackupSnapshot,
  mode: BackupRestoreMode
): Promise<{
  accounts: number;
  categories: number;
  budgets: number;
  transactions: number;
}> {
  if (mode === "REPLACE") {
    await createPreRestoreRecoveryPoint();
  }
  const db = await getDatabase();
  const now = new Date().toISOString();
  const wsId = PERSONAL_WORKSPACE_ID;
  const defaultAccId = `${wsId}-acc-cash`;

  await db.withTransactionAsync(async () => {
    for (const c of legacy.tables.categories) {
      const catId = `${wsId}-${c.category_id}`;
      await db.runAsync(
        `INSERT OR REPLACE INTO categories (
          id, workspace_id, group_name, name, type, parent_id, icon, color,
          is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 0, ?, ?, ?, 1, 'import-v1', NULL)`,
        [
          catId,
          wsId,
          c.group,
          c.name,
          c.type === "INCOME" ? "income" : "expense",
          c.icon,
          c.is_active ? 0 : 1,
          now,
          now,
        ]
      );
    }

    for (const t of legacy.tables.transactions) {
      await db.runAsync(
        `INSERT OR REPLACE INTO transactions (
          id, workspace_id, type, account_id, destination_account_id, category_id,
          amount, transaction_date, merchant, note, payment_method,
          payer_user_id, beneficiary_user_id, source, status, created_by_user_id,
          created_at, updated_at, revision, origin_device_id, deleted_at
        ) VALUES (?, ?, 'expense', ?, NULL, ?, ?, ?, ?, ?, ?, NULL, NULL, 'import', 'posted', ?, ?, ?, 1, 'import-v1', NULL)`,
        [
          t.tx_id,
          wsId,
          defaultAccId,
          `${wsId}-${t.category_id}`,
          Math.max(1, toIntegerRupiah(t.amount)),
          t.tx_date,
          t.merchant,
          t.description,
          t.payment_method,
          DEFAULT_LOCAL_USER_ID,
          t.created_at || now,
          now,
        ]
      );
    }
  });

  await setSyncMeta("last_restore_at", now);
  return {
    accounts: 0,
    categories: legacy.tables.categories.length,
    budgets: legacy.tables.budget_plans.length,
    transactions: legacy.tables.transactions.length,
  };
}

/**
 * Supports Encrypted Backup Envelope, Backup v2 JSON, and Legacy Backup v1 JSON.
 */
export async function restoreLocalBackupAnyFormat(
  rawInput: string | unknown,
  mode: BackupRestoreMode = "MERGE",
  passphrase?: string,
  skipRecoveryPoint = false
): Promise<{
  accounts: number;
  categories: number;
  budgets: number;
  transactions: number;
}> {
  let parsedObj = typeof rawInput === "string" ? JSON.parse(rawInput) : rawInput;

  const encCheck = EncryptedBackupEnvelopeSchema.safeParse(parsedObj);
  if (encCheck.success) {
    if (!passphrase) {
      throw new Error("File backup ini terenkripsi. Masukkan kata sandi backup untuk memulihkan.");
    }
    const decryptedJson = decryptBackupPayload(encCheck.data, passphrase);
    parsedObj = JSON.parse(decryptedJson);
  }

  const v2Check = BackupV2SnapshotSchema.safeParse(parsedObj);
  if (v2Check.success) {
    return applyV2SnapshotToDatabase(v2Check.data, mode, skipRecoveryPoint);
  }

  const v1Check = BackupSnapshotSchema.safeParse(parsedObj);
  if (v1Check.success) {
    return importLegacyV1Snapshot(v1Check.data, mode);
  }

  throw new Error("Format file backup tidak dikenali atau skema tidak valid.");
}

export async function exportEncryptedBackupString(passphrase: string): Promise<string> {
  const snapshot = await createLocalBackupV2Snapshot();
  const envelope = encryptBackupPayload(JSON.stringify(snapshot), passphrase);
  return JSON.stringify(envelope, null, 2);
}

export async function uploadEncryptedBackupToCloud(
  passphrase: string
): Promise<{ fileId: string; name: string }> {
  const encryptedJson = await exportEncryptedBackupString(passphrase);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const fileName = `budgethub-backup-${stamp}.bhbak.json`;
  return uploadEncryptedBackupToDriveMobile({ fileName, encryptedJson });
}

export async function listCloudEncryptedBackups(): Promise<DriveBackupFileItem[]> {
  return listEncryptedBackupsFromDriveMobile();
}

export async function restoreEncryptedBackupFromCloud(params: {
  fileId: string;
  passphrase: string;
  mode: BackupRestoreMode;
}): Promise<{
  accounts: number;
  categories: number;
  budgets: number;
  transactions: number;
}> {
  const encryptedContent = await downloadEncryptedBackupFromDriveMobile(params.fileId);
  return restoreLocalBackupAnyFormat(encryptedContent, params.mode, params.passphrase);
}

export async function restoreFromCloudSheets(mode: BackupRestoreMode = "MERGE") {
  const integrationMode = await getIntegrationMode();
  if (integrationMode === "standalone") {
    const snapshot = await exportSheetsSnapshotMobile();
    return restoreLocalBackupAnyFormat(snapshot, mode);
  }
  const res = await apiFetch<{ data: BackupSnapshot }>("/api/backup/export");
  return restoreLocalBackupAnyFormat(res.data, mode);
}
