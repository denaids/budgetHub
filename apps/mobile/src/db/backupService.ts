import {
  BackupSnapshotSchema,
  type BackupRestoreMode,
  type BackupSnapshot,
  type BudgetPlan,
  type BudgetRevision,
  type Category,
  type Transaction,
} from "@budget-hub/shared";
import { apiFetch } from "../lib/api";
import { exportSheetsSnapshotMobile } from "../services/googleSheetsClient";
import { getIntegrationMode } from "../services/integrationConfig";
import { getDatabase, getSyncMeta, setSyncMeta } from "./database";

export interface OfflineStorageSummary {
  categories: number;
  budget_plans: number;
  budget_revisions: number;
  transactions: number;
  last_backup_at: string | null;
  last_restore_at: string | null;
}

/**
 * Mengambil ringkasan jumlah data yang tersimpan offline di SQLite perangkat.
 */
export async function getOfflineStorageSummary(): Promise<OfflineStorageSummary> {
  const db = await getDatabase();
  const [cat, plan, rev, tx, lastBackup, lastRestore] = await Promise.all([
    db.getFirstAsync<{ c: number }>("SELECT COUNT(*) AS c FROM local_categories"),
    db.getFirstAsync<{ c: number }>("SELECT COUNT(*) AS c FROM local_budget_plans"),
    db.getFirstAsync<{ c: number }>("SELECT COUNT(*) AS c FROM local_budget_revisions"),
    db.getFirstAsync<{ c: number }>("SELECT COUNT(*) AS c FROM local_transactions"),
    getSyncMeta("last_backup_at"),
    getSyncMeta("last_restore_at"),
  ]);

  return {
    categories: cat?.c ?? 0,
    budget_plans: plan?.c ?? 0,
    budget_revisions: rev?.c ?? 0,
    transactions: tx?.c ?? 0,
    last_backup_at: lastBackup,
    last_restore_at: lastRestore,
  };
}

/**
 * Mengekspor seluruh database SQLite lokal menjadi snapshot JSON tervalidasi (siap simpan/share).
 */
export async function createLocalBackupSnapshot(): Promise<BackupSnapshot> {
  const db = await getDatabase();

  const [catRows, planRows, revRows, txRows] = await Promise.all([
    db.getAllAsync<{
      category_id: string;
      group_name: string;
      name: string;
      type: Category["type"];
      icon: string;
      is_active: number;
    }>("SELECT category_id, group_name, name, type, icon, is_active FROM local_categories"),
    db.getAllAsync<BudgetPlan>(
      "SELECT plan_id, fiscal_year, month, category_id, initial_amount, revised_amount, effective_amount, notes, updated_at FROM local_budget_plans"
    ),
    db.getAllAsync<BudgetRevision>(
      "SELECT revision_id, fiscal_year, semester, category_id, old_amount, new_amount, delta, reason, approved_by, approved_at FROM local_budget_revisions"
    ),
    db.getAllAsync<Transaction>(
      "SELECT tx_id, tx_date, fiscal_year, month, category_id, amount, merchant, description, payment_method, source, recorded_by, drive_file_id, drive_file_url, status, created_at FROM local_transactions"
    ),
  ]);

  const now = new Date().toISOString();
  const snapshot: BackupSnapshot = {
    schema_version: 1,
    created_at: now,
    source: "MOBILE_SQLITE",
    tables: {
      categories: catRows.map((c) => ({
        category_id: c.category_id,
        group: c.group_name,
        name: c.name,
        type: c.type,
        icon: c.icon,
        is_active: c.is_active === 1,
      })),
      budget_plans: planRows,
      budget_revisions: revRows,
      transactions: txRows,
    },
  };

  await setSyncMeta("last_backup_at", now);
  return BackupSnapshotSchema.parse(snapshot);
}

/**
 * Memulihkan snapshot JSON ke SQLite lokal secara atomik.
 * - Mode REPLACE: mengganti seluruh data lokal dengan isi backup.
 * - Mode MERGE: menggabungkan data backup tanpa menimpa record lokal yang masih PENDING_SYNC.
 */
export async function restoreLocalBackupSnapshot(
  rawInput: string | BackupSnapshot,
  mode: BackupRestoreMode = "MERGE"
): Promise<{
  categories: number;
  budget_plans: number;
  budget_revisions: number;
  transactions: number;
}> {
  const parsedObj = typeof rawInput === "string" ? JSON.parse(rawInput) : rawInput;
  const snapshot = BackupSnapshotSchema.parse(parsedObj);

  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.withTransactionAsync(async () => {
    if (mode === "REPLACE") {
      await db.runAsync("DELETE FROM local_categories");
      await db.runAsync("DELETE FROM local_budget_plans");
      await db.runAsync("DELETE FROM local_budget_revisions");
      await db.runAsync("DELETE FROM local_transactions");
      await db.runAsync("DELETE FROM sync_queue");
    }

    for (const c of snapshot.tables.categories) {
      await db.runAsync(
        `INSERT OR REPLACE INTO local_categories (
          category_id, group_name, name, type, icon, is_active,
          sync_status, local_updated_at, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)`,
        [c.category_id, c.group, c.name, c.type, c.icon, c.is_active ? 1 : 0, now, now]
      );
    }

    for (const p of snapshot.tables.budget_plans) {
      const existingPending =
        mode === "MERGE"
          ? await db.getFirstAsync<{ plan_id: string }>(
              "SELECT plan_id FROM local_budget_plans WHERE plan_id = ? AND sync_status = 'PENDING_SYNC'",
              [p.plan_id]
            )
          : null;
      if (existingPending) continue;

      await db.runAsync(
        `INSERT OR REPLACE INTO local_budget_plans (
          plan_id, fiscal_year, month, category_id, initial_amount,
          revised_amount, effective_amount, notes, updated_at,
          sync_status, sync_error, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', NULL, ?)`,
        [
          p.plan_id,
          p.fiscal_year,
          p.month,
          p.category_id,
          p.initial_amount,
          p.revised_amount,
          p.effective_amount,
          p.notes,
          p.updated_at,
          now,
        ]
      );
    }

    for (const r of snapshot.tables.budget_revisions) {
      await db.runAsync(
        `INSERT OR REPLACE INTO local_budget_revisions (
          revision_id, fiscal_year, semester, category_id, old_amount,
          new_amount, delta, reason, approved_by, approved_at,
          sync_status, sync_error, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', NULL, ?)`,
        [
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
          now,
        ]
      );
    }

    for (const t of snapshot.tables.transactions) {
      const existingPending =
        mode === "MERGE"
          ? await db.getFirstAsync<{ tx_id: string }>(
              "SELECT tx_id FROM local_transactions WHERE tx_id = ? AND sync_status = 'PENDING_SYNC'",
              [t.tx_id]
            )
          : null;
      if (existingPending) continue;

      await db.runAsync(
        `INSERT OR REPLACE INTO local_transactions (
          tx_id, tx_date, fiscal_year, month, category_id, amount,
          merchant, description, payment_method, source, recorded_by,
          drive_file_id, drive_file_url, local_receipt_uri, status,
          created_at, sync_status, sync_error, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'SYNCED', NULL, ?)`,
        [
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
          now,
        ]
      );
    }
  });

  await setSyncMeta("last_restore_at", now);

  return {
    categories: snapshot.tables.categories.length,
    budget_plans: snapshot.tables.budget_plans.length,
    budget_revisions: snapshot.tables.budget_revisions.length,
    transactions: snapshot.tables.transactions.length,
  };
}

/**
 * Restore instan dari Cloud (Google Sheets) ke SQLite lokal — sangat berguna saat ganti HP / install ulang.
 */
export async function restoreFromCloudSheets(mode: BackupRestoreMode = "MERGE") {
  const integrationMode = await getIntegrationMode();
  if (integrationMode === "standalone") {
    const snapshot = await exportSheetsSnapshotMobile();
    return restoreLocalBackupSnapshot(snapshot, mode);
  }
  const res = await apiFetch<{ data: BackupSnapshot }>("/api/backup/export");
  return restoreLocalBackupSnapshot(res.data, mode);
}
