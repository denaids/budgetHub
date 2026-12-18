import {
  BackupRestoreModeSchema,
  BackupSnapshotSchema,
  BulkUpsertPlansInputSchema,
  CreateCategoryInputSchema,
  CreateRevisionInputSchema,
  CreateTransactionInputSchema,
  SemesterSchema,
  UpdateCategoryInputSchema,
} from "@budget-hub/shared";
import { Hono } from "hono";
import { ZodError } from "zod";
import { isGoogleConfigured } from "../config/env.js";
import {
  downloadReceiptEvidence,
  uploadReceiptEvidence,
} from "../services/driveService.js";
import {
  applySemesterRevision,
  bulkUpsertBudgetPlans,
  createCategory,
  createTransactionIdempotent,
  deleteTransaction,
  exportSheetsSnapshot,
  getMonitoringSummary,
  listBudgetPlans,
  listBudgetRevisions,
  listCategories,
  listTransactions,
  restoreSheetsSnapshot,
  updateCategory,
} from "../services/sheetsService.js";

export const apiRouter = new Hono();

apiRouter.use("*", async (c, next) => {
  if (!isGoogleConfigured()) {
    return c.json({ error: "Google Sheets belum dikonfigurasi di .env" }, 503);
  }
  await next();
});

apiRouter.onError((err, c) => {
  if (err instanceof ZodError) {
    return c.json({ error: "Validasi input gagal", details: err.flatten() }, 400);
  }
  const msg = err instanceof Error ? err.message : "Terjadi kesalahan internal";
  return c.json({ error: msg }, 500);
});

// --- Categories ---
apiRouter.get("/categories", async (c) => {
  const data = await listCategories();
  return c.json({ data });
});

apiRouter.post("/categories", async (c) => {
  const input = CreateCategoryInputSchema.parse(await c.req.json());
  const data = await createCategory(input);
  return c.json({ data }, 201);
});

apiRouter.patch("/categories/:categoryId", async (c) => {
  const categoryId = c.req.param("categoryId");
  const input = UpdateCategoryInputSchema.parse(await c.req.json());
  const data = await updateCategory(categoryId, input);
  if (!data) {
    return c.json({ error: `Kategori ${categoryId} tidak ditemukan` }, 404);
  }
  return c.json({ data });
});

// --- Monitoring Summary (Core) ---
apiRouter.get("/monitoring/summary", async (c) => {
  const year = Number(c.req.query("year") ?? new Date().getFullYear());
  const monthRaw = c.req.query("month");
  const semesterRaw = c.req.query("semester");

  const month = monthRaw ? Number(monthRaw) : null;
  const semester = semesterRaw ? SemesterSchema.parse(semesterRaw) : null;

  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    return c.json({ error: "Parameter year tidak valid" }, 400);
  }
  if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) {
    return c.json({ error: "Parameter month harus 1..12" }, 400);
  }

  const summary = await getMonitoringSummary({ year, month, semester });
  return c.json(summary);
});

// --- Budget Plans (Perencanaan) ---
apiRouter.get("/plans", async (c) => {
  const yearRaw = c.req.query("year");
  const monthRaw = c.req.query("month");

  let plans = await listBudgetPlans();
  if (yearRaw) plans = plans.filter((p) => p.fiscal_year === Number(yearRaw));
  if (monthRaw) plans = plans.filter((p) => p.month === Number(monthRaw));

  return c.json({ data: plans });
});

apiRouter.put("/plans/bulk", async (c) => {
  const input = BulkUpsertPlansInputSchema.parse(await c.req.json());
  const result = await bulkUpsertBudgetPlans(input);
  return c.json({ ok: true, ...result });
});

// --- Budget Revisions (Revisi Semester) ---
apiRouter.get("/revisions", async (c) => {
  const yearRaw = c.req.query("year");
  const semesterRaw = c.req.query("semester");

  let revisions = await listBudgetRevisions();
  if (yearRaw) revisions = revisions.filter((r) => r.fiscal_year === Number(yearRaw));
  if (semesterRaw) {
    const semester = SemesterSchema.parse(semesterRaw);
    revisions = revisions.filter((r) => r.semester === semester);
  }

  return c.json({ data: revisions });
});

apiRouter.post("/revisions", async (c) => {
  const input = CreateRevisionInputSchema.parse(await c.req.json());
  const result = await applySemesterRevision(input);
  return c.json({ ok: true, ...result }, 201);
});

// --- Transactions (Realisasi + Upload Evident) ---
apiRouter.get("/transactions", async (c) => {
  const yearRaw = c.req.query("year");
  const monthRaw = c.req.query("month");
  const categoryId = c.req.query("category_id");

  let txs = await listTransactions();
  if (yearRaw) txs = txs.filter((t) => t.fiscal_year === Number(yearRaw));
  if (monthRaw) txs = txs.filter((t) => t.month === Number(monthRaw));
  if (categoryId) txs = txs.filter((t) => t.category_id === categoryId);

  txs.sort((a, b) => b.tx_date.localeCompare(a.tx_date) || b.created_at.localeCompare(a.created_at));
  return c.json({ data: txs });
});

apiRouter.post("/transactions", async (c) => {
  const contentType = c.req.header("content-type") ?? "";
  let rawPayload: Record<string, unknown>;
  let receiptFile: File | null = null;

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.formData();
    const payloadStr = form.get("payload");
    rawPayload =
      typeof payloadStr === "string"
        ? (JSON.parse(payloadStr) as Record<string, unknown>)
        : {
            tx_id: form.get("tx_id") || undefined,
            tx_date: form.get("tx_date"),
            category_id: form.get("category_id"),
            amount: Number(form.get("amount")),
            merchant: form.get("merchant") ?? "",
            description: form.get("description") ?? "",
            payment_method: form.get("payment_method") ?? "CASH",
            source: form.get("source") ?? "MOBILE_APP",
            recorded_by: form.get("recorded_by") ?? "Keluarga",
          };
    const maybeFile = form.get("receipt");
    if (maybeFile instanceof File && maybeFile.size > 0) {
      receiptFile = maybeFile;
    }
  } else {
    rawPayload = (await c.req.json()) as Record<string, unknown>;
  }

  const input = CreateTransactionInputSchema.parse(rawPayload);

  if (receiptFile) {
    const [yearStr, monthStr] = input.tx_date.split("-");
    const txId = input.tx_id ?? `TX-${Date.now()}`;
    const safeMerchant = (input.merchant || "struk").replace(/[^a-zA-Z0-9]/g, "_").slice(0, 24);
    const ext = receiptFile.type.includes("png") ? "png" : "jpg";
    const buffer = Buffer.from(await receiptFile.arrayBuffer());

    const driveFile = await uploadReceiptEvidence({
      buffer,
      mimeType: receiptFile.type || "image/jpeg",
      fileName: `${input.tx_date}_${txId}_${safeMerchant}_${input.amount}.${ext}`,
      fiscalYear: Number(yearStr),
      month: Number(monthStr),
    });

    input.tx_id = txId;
    input.drive_file_id = driveFile.fileId;
    input.drive_file_url = driveFile.webViewLink;
  }

  const result = await createTransactionIdempotent(input);
  return c.json({ ok: true, ...result }, result.deduplicated ? 200 : 201);
});

apiRouter.delete("/transactions/:txId", async (c) => {
  const txId = c.req.param("txId");
  const deleted = await deleteTransaction(txId);
  if (!deleted) {
    return c.json({ error: `Transaksi ${txId} tidak ditemukan` }, 404);
  }
  return c.json({ ok: true, tx_id: txId });
});

apiRouter.get("/transactions/:txId/receipt", async (c) => {
  const txId = c.req.param("txId");
  const txs = await listTransactions();
  const tx = txs.find((t) => t.tx_id === txId);
  if (!tx || !tx.drive_file_id) {
    return c.json({ error: "Evident struk tidak ditemukan" }, 404);
  }

  const file = await downloadReceiptEvidence(tx.drive_file_id);
  return new Response(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Cache-Control": "private, max-age=3600",
    },
  });
});

// --- Backup & Restore ---
apiRouter.get("/backup/export", async (c) => {
  const snapshot = await exportSheetsSnapshot();
  return c.json({ data: snapshot });
});

apiRouter.post("/backup/restore", async (c) => {
  const body = await c.req.json();
  const mode = BackupRestoreModeSchema.parse(body.mode ?? "MERGE");
  const snapshot = BackupSnapshotSchema.parse(body.snapshot ?? body);
  const result = await restoreSheetsSnapshot(snapshot, mode);
  return c.json({ ok: true, mode, ...result });
});
