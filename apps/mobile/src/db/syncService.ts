import type {
  BudgetPlan,
  BudgetRevision,
  BulkUpsertPlansInput,
  Category,
  CreateCategoryInput,
  CreateRevisionInput,
  SyncQueueItem,
  SyncStats,
  SyncStatus,
  Transaction,
  UpdateCategoryInput,
} from "@budget-hub/shared";
import { apiFetch, apiPostMultipart } from "../lib/api";
import { uploadReceiptEvidenceMobile } from "../services/googleDriveClient";
import {
  applySemesterRevisionMobile,
  bulkUpsertBudgetPlansMobile,
  createCategoryMobile,
  createTransactionIdempotentMobile,
  deleteTransactionMobile,
  listBudgetPlansMobile,
  listBudgetRevisionsMobile,
  listCategoriesMobile,
  listTransactionsMobile,
  updateCategoryMobile,
} from "../services/googleSheetsClient";
import { getIntegrationMode } from "../services/integrationConfig";
import { getDatabase, getSyncMeta, setSyncMeta } from "./database";

export interface LocalTransaction extends Transaction {
  local_receipt_uri: string | null;
  sync_status: SyncStatus;
  sync_error: string | null;
  last_synced_at: string | null;
}

/**
 * Simpan transaksi baru ke SQLite terlebih dahulu (Offline-First) dengan status PENDING_SYNC,
 * lalu masukkan ke antrean `sync_queue` untuk dikirim ke Backend API & Google Sheets/Drive.
 */
export async function saveTransactionOffline(
  tx: Transaction,
  localReceiptUri: string | null = null
): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO local_transactions (
        tx_id, tx_date, fiscal_year, month, category_id, amount,
        merchant, description, payment_method, source, recorded_by,
        drive_file_id, drive_file_url, local_receipt_uri, status,
        created_at, sync_status, sync_error, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_SYNC', NULL, NULL)`,
      [
        tx.tx_id,
        tx.tx_date,
        tx.fiscal_year,
        tx.month,
        tx.category_id,
        tx.amount,
        tx.merchant,
        tx.description,
        tx.payment_method,
        tx.source,
        tx.recorded_by,
        tx.drive_file_id,
        tx.drive_file_url,
        localReceiptUri,
        tx.status,
        tx.created_at,
      ]
    );

    await db.runAsync(
      `INSERT INTO sync_queue (
        entity_type, entity_id, operation, payload_json, local_file_uri, created_at
      ) VALUES ('TRANSACTION', ?, 'CREATE', ?, ?, ?)`,
      [tx.tx_id, JSON.stringify(tx), localReceiptUri, now]
    );
  });
}

/**
 * Hapus transaksi dari SQLite lokal.
 * Jika belum pernah sync (`PENDING_SYNC`), cukup hapus lokal & antrean CREATE.
 * Jika sudah pernah sync, masukkan antrean DELETE agar ikut terhapus di Google Sheets.
 */
export async function deleteTransactionOffline(txId: string): Promise<void> {
  const db = await getDatabase();
  const existing = await db.getFirstAsync<{ sync_status: SyncStatus }>(
    `SELECT sync_status FROM local_transactions WHERE tx_id = ?`,
    [txId]
  );

  await db.withTransactionAsync(async () => {
    await db.runAsync(`DELETE FROM local_transactions WHERE tx_id = ?`, [txId]);

    if (existing?.sync_status === "PENDING_SYNC") {
      await db.runAsync(
        `DELETE FROM sync_queue WHERE entity_type = 'TRANSACTION' AND entity_id = ?`,
        [txId]
      );
    } else {
      await db.runAsync(
        `INSERT INTO sync_queue (
          entity_type, entity_id, operation, payload_json, local_file_uri, created_at
        ) VALUES ('TRANSACTION', ?, 'DELETE', '{}', NULL, ?)`,
        [txId, new Date().toISOString()]
      );
    }
  });
}

/**
 * Simpan perencanaan anggaran bulanan secara offline-first (`PENDING_SYNC`) + masukkan ke `sync_queue`.
 * Tidak menimpa `revised_amount` jika sudah ada.
 */
export async function saveBudgetPlansOffline(
  input: BulkUpsertPlansInput
): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.withTransactionAsync(async () => {
    for (const item of input.items) {
      const planId = `PLN-${input.fiscal_year}-${String(item.month).padStart(2, "0")}-${item.category_id}`;
      const prev = await db.getFirstAsync<{ revised_amount: number | null }>(
        `SELECT revised_amount FROM local_budget_plans WHERE plan_id = ?`,
        [planId]
      );
      const revised = prev?.revised_amount ?? null;
      const effective = revised ?? item.initial_amount;

      await db.runAsync(
        `INSERT OR REPLACE INTO local_budget_plans (
          plan_id, fiscal_year, month, category_id, initial_amount,
          revised_amount, effective_amount, notes, updated_at,
          sync_status, sync_error, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_SYNC', NULL, NULL)`,
        [
          planId,
          input.fiscal_year,
          item.month,
          item.category_id,
          item.initial_amount,
          revised,
          effective,
          item.notes,
          now,
        ]
      );
    }

    const batchId = `PLAN-BATCH-${input.fiscal_year}-${Date.now()}`;
    await db.runAsync(
      `INSERT INTO sync_queue (
        entity_type, entity_id, operation, payload_json, local_file_uri, created_at
      ) VALUES ('BUDGET_PLAN', ?, 'UPDATE', ?, NULL, ?)`,
      [batchId, JSON.stringify(input), now]
    );
  });
}

/**
 * Terapkan Revisi Semester di SQLite lokal (offline-first).
 * Invariant: NEVER overwrite `initial_amount`. Update `revised_amount` & `effective_amount`,
 * dan catat log audit ke `local_budget_revisions`.
 */
export async function applySemesterRevisionOffline(
  input: CreateRevisionInput
): Promise<BudgetRevision> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const months = input.semester === "S1" ? [1, 2, 3, 4, 5, 6] : [7, 8, 9, 10, 11, 12];

  let oldSemesterTotal = 0;
  let newSemesterTotal = 0;

  const revisionId = `REV-${input.fiscal_year}-${input.semester}-${Date.now().toString().slice(-5)}`;

  await db.withTransactionAsync(async () => {
    for (const month of months) {
      const planId = `PLN-${input.fiscal_year}-${String(month).padStart(2, "0")}-${input.category_id}`;
      const prev = await db.getFirstAsync<{
        initial_amount: number;
        effective_amount: number;
        notes: string;
      }>(
        `SELECT initial_amount, effective_amount, notes FROM local_budget_plans WHERE plan_id = ?`,
        [planId]
      );

      const initialAmount = prev?.initial_amount ?? 0;
      const oldMonthly = prev?.effective_amount ?? 0;
      oldSemesterTotal += oldMonthly;
      newSemesterTotal += input.new_monthly_amount;

      const updatedNotes = prev?.notes
        ? `${prev.notes} | Rev ${input.semester}`
        : `Rev ${input.semester}`;

      await db.runAsync(
        `INSERT OR REPLACE INTO local_budget_plans (
          plan_id, fiscal_year, month, category_id, initial_amount,
          revised_amount, effective_amount, notes, updated_at,
          sync_status, sync_error, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_SYNC', NULL, NULL)`,
        [
          planId,
          input.fiscal_year,
          month,
          input.category_id,
          initialAmount,
          input.new_monthly_amount,
          input.new_monthly_amount,
          updatedNotes,
          now,
        ]
      );
    }

    await db.runAsync(
      `INSERT INTO local_budget_revisions (
        revision_id, fiscal_year, semester, category_id, old_amount,
        new_amount, delta, reason, approved_by, approved_at,
        sync_status, sync_error, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_SYNC', NULL, NULL)`,
      [
        revisionId,
        input.fiscal_year,
        input.semester,
        input.category_id,
        oldSemesterTotal,
        newSemesterTotal,
        newSemesterTotal - oldSemesterTotal,
        input.reason,
        input.approved_by,
        now,
      ]
    );

    await db.runAsync(
      `INSERT INTO sync_queue (
        entity_type, entity_id, operation, payload_json, local_file_uri, created_at
      ) VALUES ('BUDGET_REVISION', ?, 'CREATE', ?, NULL, ?)`,
      [revisionId, JSON.stringify(input), now]
    );
  });

  return {
    revision_id: revisionId,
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
}

/**
 * Tambah atau perbarui kategori di penyimpanan lokal (`PENDING_SYNC`) + masukkan ke `sync_queue`.
 */
export async function saveCategoryOffline(params: {
  category: Category;
  isNew: boolean;
}): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const { category, isNew } = params;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT OR REPLACE INTO local_categories (
        category_id, group_name, name, type, icon, is_active,
        sync_status, local_updated_at, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING_SYNC', ?, NULL)`,
      [
        category.category_id,
        category.group,
        category.name,
        category.type,
        category.icon,
        category.is_active ? 1 : 0,
        now,
      ]
    );

    const payload: CreateCategoryInput | UpdateCategoryInput = isNew
      ? {
          category_id: category.category_id,
          group: category.group,
          name: category.name,
          type: category.type,
          icon: category.icon,
        }
      : {
          group: category.group,
          name: category.name,
          type: category.type,
          icon: category.icon,
          is_active: category.is_active,
        };

    await db.runAsync(
      `INSERT INTO sync_queue (
        entity_type, entity_id, operation, payload_json, local_file_uri, created_at
      ) VALUES ('CATEGORY', ?, ?, ?, NULL, ?)`,
      [category.category_id, isNew ? "CREATE" : "UPDATE", JSON.stringify(payload), now]
    );
  });
}

/**
 * Mengambil ringkasan status sinkronisasi lokal untuk ditampilkan pada Sync Status Bar di UI.
 */
export async function getSyncStats(): Promise<SyncStats> {
  const db = await getDatabase();

  const [txCounts, planCounts, queueCount] = await Promise.all([
    db.getFirstAsync<{ pending: number; failed: number; conflict: number }>(
      `SELECT
        SUM(CASE WHEN sync_status = 'PENDING_SYNC' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN sync_status = 'SYNC_FAILED' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN sync_status = 'CONFLICT' THEN 1 ELSE 0 END) AS conflict
       FROM local_transactions`
    ),
    db.getFirstAsync<{ pending: number; failed: number; conflict: number }>(
      `SELECT
        SUM(CASE WHEN sync_status = 'PENDING_SYNC' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN sync_status = 'SYNC_FAILED' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN sync_status = 'CONFLICT' THEN 1 ELSE 0 END) AS conflict
       FROM local_budget_plans`
    ),
    db.getFirstAsync<{ c: number }>(`SELECT COUNT(*) AS c FROM sync_queue`),
  ]);

  const pending_count = Math.max(
    (txCounts?.pending ?? 0) + (planCounts?.pending ?? 0),
    queueCount?.c ?? 0
  );
  const failed_count = (txCounts?.failed ?? 0) + (planCounts?.failed ?? 0);
  const conflict_count = (txCounts?.conflict ?? 0) + (planCounts?.conflict ?? 0);
  const last_synced_at = await getSyncMeta("last_synced_at");

  const overall_status: SyncStats["overall_status"] =
    failed_count > 0 || conflict_count > 0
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
  };
}

/**
 * Mengirim seluruh antrean perubahan lokal (PENDING_SYNC / retry SYNC_FAILED) ke Backend API.
 * Mendukung upload multipart foto struk offline (`local_file_uri`).
 */
export async function pushPendingChanges(): Promise<{ synced: number; failed: number }> {
  const db = await getDatabase();
  const mode = await getIntegrationMode();
  const queue = await db.getAllAsync<SyncQueueItem>(
    `SELECT * FROM sync_queue ORDER BY id ASC`
  );

  let synced = 0;
  let failed = 0;

  for (const item of queue) {
    try {
      if (item.entity_type === "TRANSACTION" && item.operation === "CREATE") {
        let serverTx: Transaction | null = null;

        if (mode === "standalone") {
          const parsedTx = JSON.parse(item.payload_json) as Transaction;
          let driveFileId = parsedTx.drive_file_id || "";
          let driveFileUrl = parsedTx.drive_file_url || "";

          if (item.local_file_uri) {
            const ext = item.local_file_uri.toLowerCase().endsWith(".png") ? "png" : "jpg";
            const safeMerchant = (parsedTx.merchant || "struk")
              .replace(/[^a-zA-Z0-9]/g, "_")
              .slice(0, 24);
            const [yearStr, monthStr] = parsedTx.tx_date.split("-");
            const uploaded = await uploadReceiptEvidenceMobile({
              localUri: item.local_file_uri,
              mimeType: ext === "png" ? "image/png" : "image/jpeg",
              fileName: `${parsedTx.tx_date}_${parsedTx.tx_id}_${safeMerchant}_${parsedTx.amount}.${ext}`,
              fiscalYear: Number(yearStr),
              month: Number(monthStr),
            });
            driveFileId = uploaded.fileId;
            driveFileUrl = uploaded.webViewLink;
          }

          const res = await createTransactionIdempotentMobile({
            ...parsedTx,
            drive_file_id: driveFileId,
            drive_file_url: driveFileUrl,
          });
          serverTx = res.transaction;
        } else if (item.local_file_uri) {
          const form = new FormData();
          form.append("payload", item.payload_json);
          const ext = item.local_file_uri.toLowerCase().endsWith(".png") ? "png" : "jpg";
          form.append("receipt", {
            uri: item.local_file_uri,
            name: `${item.entity_id}.${ext}`,
            type: ext === "png" ? "image/png" : "image/jpeg",
          } as unknown as Blob);

          const res = await apiPostMultipart<{ transaction: Transaction }>(
            "/api/transactions",
            form
          );
          serverTx = res.transaction;
        } else {
          const res = await apiFetch<{ transaction: Transaction }>("/api/transactions", {
            method: "POST",
            body: item.payload_json,
          });
          serverTx = res.transaction;
        }

        const now = new Date().toISOString();
        await db.runAsync(
          `UPDATE local_transactions
           SET drive_file_id = ?, drive_file_url = ?, sync_status = 'SYNCED', sync_error = NULL, last_synced_at = ?
           WHERE tx_id = ?`,
          [
            serverTx?.drive_file_id ?? "",
            serverTx?.drive_file_url ?? "",
            now,
            item.entity_id,
          ]
        );
      } else if (item.entity_type === "TRANSACTION" && item.operation === "DELETE") {
        if (mode === "standalone") {
          await deleteTransactionMobile(item.entity_id);
        } else {
          try {
            await apiFetch(`/api/transactions/${encodeURIComponent(item.entity_id)}`, {
              method: "DELETE",
            });
          } catch (err) {
            if (!(err instanceof Error && err.message.includes("(404)"))) {
              throw err;
            }
          }
        }
      } else if (item.entity_type === "BUDGET_PLAN" && item.operation === "UPDATE") {
        const parsed = JSON.parse(item.payload_json) as BulkUpsertPlansInput;
        if (mode === "standalone") {
          await bulkUpsertBudgetPlansMobile(parsed);
        } else {
          await apiFetch("/api/plans/bulk", {
            method: "PUT",
            body: item.payload_json,
          });
        }
        const now = new Date().toISOString();
        for (const p of parsed.items) {
          const planId = `PLN-${parsed.fiscal_year}-${String(p.month).padStart(2, "0")}-${p.category_id}`;
          await db.runAsync(
            `UPDATE local_budget_plans SET sync_status = 'SYNCED', sync_error = NULL, last_synced_at = ? WHERE plan_id = ?`,
            [now, planId]
          );
        }
      } else if (item.entity_type === "BUDGET_REVISION" && item.operation === "CREATE") {
        const revInput = JSON.parse(item.payload_json) as CreateRevisionInput;
        if (mode === "standalone") {
          await applySemesterRevisionMobile(revInput);
        } else {
          await apiFetch("/api/revisions", {
            method: "POST",
            body: item.payload_json,
          });
        }
        const months = revInput.semester === "S1" ? [1, 2, 3, 4, 5, 6] : [7, 8, 9, 10, 11, 12];
        const now = new Date().toISOString();
        await db.runAsync(
          `UPDATE local_budget_revisions SET sync_status = 'SYNCED', sync_error = NULL, last_synced_at = ? WHERE revision_id = ?`,
          [now, item.entity_id]
        );
        for (const m of months) {
          const planId = `PLN-${revInput.fiscal_year}-${String(m).padStart(2, "0")}-${revInput.category_id}`;
          await db.runAsync(
            `UPDATE local_budget_plans SET sync_status = 'SYNCED', sync_error = NULL, last_synced_at = ? WHERE plan_id = ?`,
            [now, planId]
          );
        }
      } else if (item.entity_type === "CATEGORY" && item.operation === "CREATE") {
        if (mode === "standalone") {
          await createCategoryMobile(JSON.parse(item.payload_json) as CreateCategoryInput);
        } else {
          await apiFetch("/api/categories", {
            method: "POST",
            body: item.payload_json,
          });
        }
        const now = new Date().toISOString();
        await db.runAsync(
          `UPDATE local_categories SET sync_status = 'SYNCED', last_synced_at = ? WHERE category_id = ?`,
          [now, item.entity_id]
        );
      } else if (item.entity_type === "CATEGORY" && item.operation === "UPDATE") {
        if (mode === "standalone") {
          await updateCategoryMobile(
            item.entity_id,
            JSON.parse(item.payload_json) as UpdateCategoryInput
          );
        } else {
          await apiFetch(`/api/categories/${encodeURIComponent(item.entity_id)}`, {
            method: "PATCH",
            body: item.payload_json,
          });
        }
        const now = new Date().toISOString();
        await db.runAsync(
          `UPDATE local_categories SET sync_status = 'SYNCED', last_synced_at = ? WHERE category_id = ?`,
          [now, item.entity_id]
        );
      }

      await db.runAsync(`DELETE FROM sync_queue WHERE id = ?`, [item.id]);
      synced += 1;
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : "Gagal sinkronisasi";
      failed += 1;

      await db.runAsync(
        `UPDATE sync_queue SET retry_count = retry_count + 1, last_error = ? WHERE id = ?`,
        [errMsg, item.id]
      );

      if (item.entity_type === "TRANSACTION" && item.operation === "CREATE") {
        await db.runAsync(
          `UPDATE local_transactions SET sync_status = 'SYNC_FAILED', sync_error = ? WHERE tx_id = ?`,
          [errMsg, item.entity_id]
        );
      }
    }
  }

  return { synced, failed };
}

/**
 * Menarik seluruh data terbaru (categories, plans, revisions, transactions) dari Google Sheets
 * ke SQLite lokal tanpa menimpa record lokal yang masih berstatus PENDING_SYNC.
 */
export async function pullAllFromServer(): Promise<{
  categories: number;
  plans: number;
  revisions: number;
  transactions: number;
}> {
  const db = await getDatabase();
  const mode = await getIntegrationMode();

  const [catRes, planRes, revRes, txRes] =
    mode === "standalone"
      ? await Promise.all([
          listCategoriesMobile().then((data) => ({ data })),
          listBudgetPlansMobile().then((data) => ({ data })),
          listBudgetRevisionsMobile().then((data) => ({ data })),
          listTransactionsMobile().then((data) => ({ data })),
        ])
      : await Promise.all([
          apiFetch<{ data: Category[] }>("/api/categories"),
          apiFetch<{ data: BudgetPlan[] }>("/api/plans"),
          apiFetch<{ data: BudgetRevision[] }>("/api/revisions"),
          apiFetch<{ data: Transaction[] }>("/api/transactions"),
        ]);

  const now = new Date().toISOString();

  await db.withTransactionAsync(async () => {
    for (const cat of catRes.data) {
      const pending = await db.getFirstAsync<{ category_id: string }>(
        `SELECT category_id FROM local_categories WHERE category_id = ? AND sync_status = 'PENDING_SYNC'`,
        [cat.category_id]
      );
      if (pending) continue;

      await db.runAsync(
        `INSERT OR REPLACE INTO local_categories (
          category_id, group_name, name, type, icon, is_active,
          sync_status, local_updated_at, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)`,
        [
          cat.category_id,
          cat.group,
          cat.name,
          cat.type,
          cat.icon,
          cat.is_active ? 1 : 0,
          now,
          now,
        ]
      );
    }

    for (const p of planRes.data) {
      const pending = await db.getFirstAsync<{ plan_id: string }>(
        `SELECT plan_id FROM local_budget_plans WHERE plan_id = ? AND sync_status = 'PENDING_SYNC'`,
        [p.plan_id]
      );
      if (pending) continue;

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

    for (const r of revRes.data) {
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

    for (const t of txRes.data) {
      const existing = await db.getFirstAsync<{
        sync_status: SyncStatus;
        local_receipt_uri: string | null;
      }>(
        `SELECT sync_status, local_receipt_uri FROM local_transactions WHERE tx_id = ?`,
        [t.tx_id]
      );
      if (existing?.sync_status === "PENDING_SYNC") continue;

      await db.runAsync(
        `INSERT OR REPLACE INTO local_transactions (
          tx_id, tx_date, fiscal_year, month, category_id, amount,
          merchant, description, payment_method, source, recorded_by,
          drive_file_id, drive_file_url, local_receipt_uri, status,
          created_at, sync_status, sync_error, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', NULL, ?)`,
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
          existing?.local_receipt_uri ?? null,
          t.status,
          t.created_at,
          now,
        ]
      );
    }
  });

  return {
    categories: catRes.data.length,
    plans: planRes.data.length,
    revisions: revRes.data.length,
    transactions: txRes.data.length,
  };
}

/**
 * Menjalankan siklus sinkronisasi penuh: Push perubahan lokal -> Pull data terbaru dari server.
 */
export async function runFullSync(): Promise<{
  pushed: number;
  failed: number;
  categoriesPulled: number;
  transactionsPulled: number;
  stats: SyncStats;
}> {
  const pushResult = await pushPendingChanges();
  const pulled = await pullAllFromServer();
  await setSyncMeta("last_synced_at", new Date().toISOString());
  const stats = await getSyncStats();

  return {
    pushed: pushResult.synced,
    failed: pushResult.failed,
    categoriesPulled: pulled.categories,
    transactionsPulled: pulled.transactions,
    stats,
  };
}
