import { Bot, InlineKeyboard } from "grammy";
import { env, isGoogleConfigured } from "../config/env.js";
import { uploadReceiptEvidence } from "../services/driveService.js";
import { parseReceiptImage } from "../services/receiptParser.js";
import {
  createTransactionIdempotent,
  deleteTransaction,
  getMonitoringSummary,
  listCategories,
  listTransactions,
} from "../services/sheetsService.js";
import {
  PENDING_RECEIPT_TTL_MS,
  buildCategoryBudgetAlertHtml,
  escapeHtml,
  formatRp,
  parseIndonesianAmount,
  renderPendingReceiptPreviewHtml,
  renderProgressBar,
  resolveTelegramActor,
  type PendingReceipt,
} from "./botHelpers.js";

const pendingReceipts = new Map<string, PendingReceipt>();

function cleanupExpiredReceipts(): void {
  const now = Date.now();
  for (const [token, item] of pendingReceipts.entries()) {
    if (item.expiresAt < now) {
      pendingReceipts.delete(token);
    }
  }
}

function buildReceiptKeyboard(token: string): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Simpan", `ok:${token}`)
    .text("📂 Ganti Kategori", `cat:${token}`)
    .row()
    .text("❌ Batal", `no:${token}`);
}

const MONTH_NAMES_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

export function createTelegramBot(): Bot | null {
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.warn("[Telegram] TELEGRAM_BOT_TOKEN belum diisi. Bot tidak diaktifkan.");
    return null;
  }

  const bot = new Bot(env.TELEGRAM_BOT_TOKEN);

  // Whitelist gabungan (.env + master_users) & resolusi nama anggota keluarga
  bot.use(async (ctx, next) => {
    const userId = ctx.from?.id ? String(ctx.from.id) : "";
    const fallbackName = ctx.from?.first_name ?? userId;
    const { allowed } = await resolveTelegramActor({
      telegramUserId: userId,
      fallbackName,
    });

    if (!allowed) {
      await ctx.reply(
        `Maaf, akun Telegram Anda belum terdaftar di whitelist Budget-Hub keluarga.\nID Telegram Anda: <code>${escapeHtml(userId)}</code>`,
        { parse_mode: "HTML" }
      );
      return;
    }
    await next();
  });

  const sendHelp = async (ctx: {
    from?: { id?: number };
    reply: (text: string, other?: { parse_mode: "HTML" }) => Promise<unknown>;
  }) => {
    await ctx.reply(
      [
        "Halo! Selamat datang di <b>Budget-Hub Keluarga</b>.",
        "",
        "<b>Cara mencatat pengeluaran:</b>",
        "1. Kirim <b>foto struk belanja</b> langsung ke chat ini (boleh tambah caption).",
        "2. Ketik <code>/catat &lt;nominal&gt; &lt;kategori&gt; &lt;keterangan&gt;</code>",
        "   Contoh: <code>/catat 75rb makan Bakso keluarga</code>",
        "",
        "<b>Perintah lainnya:</b>",
        "• <code>/saldo [kategori]</code> — Cek sisa budget bulan ini",
        "• <code>/rekap [hari|minggu|bulan]</code> — Ringkasan pengeluaran",
        "• <code>/kategori</code> — Daftar pos anggaran aktif",
        "• <code>/batal</code> — Hapus transaksi terakhir Anda",
        "",
        `Telegram User ID Anda: <code>${escapeHtml(String(ctx.from?.id ?? "-"))}</code>`,
      ].join("\n"),
      { parse_mode: "HTML" }
    );
  };

  bot.command("start", sendHelp);
  bot.command("help", sendHelp);

  bot.command("kategori", async (ctx) => {
    if (!isGoogleConfigured()) {
      await ctx.reply("Google Sheets belum dikonfigurasi di backend (.env).");
      return;
    }

    const categories = (await listCategories()).filter((c) => c.is_active);
    if (categories.length === 0) {
      await ctx.reply("Belum ada kategori aktif di master_categories.");
      return;
    }

    const grouped = new Map<string, typeof categories>();
    for (const cat of categories) {
      const list = grouped.get(cat.group) ?? [];
      list.push(cat);
      grouped.set(cat.group, list);
    }

    const lines: string[] = ["📂 <b>Daftar Kategori Anggaran Aktif</b>"];
    for (const [group, items] of grouped.entries()) {
      lines.push(`\n<b>${escapeHtml(group)}</b>`);
      for (const item of items) {
        lines.push(`• ${escapeHtml(item.name)} (<code>${escapeHtml(item.category_id)}</code>)`);
      }
    }

    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  bot.command("catat", async (ctx) => {
    if (!isGoogleConfigured()) {
      await ctx.reply("Google Sheets belum dikonfigurasi di backend (.env).");
      return;
    }

    const args = (ctx.match ?? "").trim().split(/\s+/).filter(Boolean);
    const amount = parseIndonesianAmount(args[0] ?? "");
    const categoryQuery = (args[1] ?? "").toLowerCase();
    const description = args.slice(2).join(" ") || "Input via Telegram";

    if (!amount || !categoryQuery) {
      await ctx.reply(
        "Format: <code>/catat &lt;nominal&gt; &lt;kategori&gt; &lt;keterangan&gt;</code>\nContoh: <code>/catat 75rb makan Soto ayam</code> atau <code>/catat 1.5jt spp Uang sekolah</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    const categories = (await listCategories()).filter((c) => c.is_active);
    const matched = categories.find(
      (c) =>
        c.category_id.toLowerCase() === categoryQuery ||
        c.name.toLowerCase().includes(categoryQuery) ||
        c.group.toLowerCase().includes(categoryQuery)
    );

    if (!matched) {
      const suggestions = categories
        .filter((c) => c.type !== "INCOME")
        .slice(0, 8)
        .map((c) => `• ${escapeHtml(c.name)}`)
        .join("\n");
      await ctx.reply(
        `Kategori "<code>${escapeHtml(args[1] ?? "")}</code>" tidak ditemukan.\n\nContoh kategori aktif:\n${suggestions}\n\nKetik <code>/kategori</code> untuk melihat semua pos.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const actor = await resolveTelegramActor({
      telegramUserId: String(ctx.from?.id ?? ""),
      fallbackName: ctx.from?.first_name ?? "unknown",
    });

    const now = new Date();
    const txDate = now.toISOString().slice(0, 10);
    const { transaction, deduplicated } = await createTransactionIdempotent({
      tx_date: txDate,
      category_id: matched.category_id,
      amount,
      merchant: description,
      description,
      payment_method: "CASH",
      source: "TELEGRAM_TEXT",
      recorded_by: actor.recordedBy,
      drive_file_id: "",
      drive_file_url: "",
      status: "CONFIRMED",
    });

    if (deduplicated) {
      await ctx.reply(
        `ℹ️ Transaksi identik baru saja tercatat (<code>${escapeHtml(transaction.tx_id)}</code>) — duplikasi dicegah otomatis.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const alertHtml = await buildCategoryBudgetAlertHtml(
      transaction.fiscal_year,
      transaction.month,
      matched.category_id
    );

    await ctx.reply(
      [
        "✅ <b>Tercatat!</b>",
        `• ID: <code>${escapeHtml(transaction.tx_id)}</code>`,
        `• Nominal: <b>${formatRp(amount)}</b>`,
        `• Kategori: ${escapeHtml(matched.name)}`,
        `• Keterangan: ${escapeHtml(description)}`,
        `• Pencatat: ${escapeHtml(actor.recordedBy)}`,
      ].join("\n") + alertHtml,
      { parse_mode: "HTML" }
    );
  });

  bot.command("saldo", async (ctx) => {
    if (!isGoogleConfigured()) {
      await ctx.reply("Google Sheets belum dikonfigurasi di backend (.env).");
      return;
    }

    const query = (ctx.match ?? "").trim().toLowerCase();
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const summary = await getMonitoringSummary({ year, month });

    let items = summary.categories.filter((c) => c.type !== "INCOME");
    if (query) {
      items = items.filter(
        (c) =>
          c.category_id.toLowerCase().includes(query) ||
          c.category_name.toLowerCase().includes(query) ||
          c.group.toLowerCase().includes(query)
      );
    } else {
      items = items.filter((c) => c.effective_budget > 0 || c.actual_spent > 0);
    }

    const monthLabel = MONTH_NAMES_ID[month - 1] ?? String(month);
    const lines: string[] = [
      `📊 <b>Saldo Budget ${monthLabel} ${year}</b>`,
      `Total Terpakai: <b>${formatRp(summary.total_actual)}</b> / ${formatRp(summary.total_effective_budget)} (${summary.overall_utilization_pct}%)`,
      `Sisa Total: <b>${formatRp(summary.total_remaining)}</b>`,
      `<code>${renderProgressBar(summary.overall_utilization_pct)}</code>`,
    ];

    if (items.length === 0) {
      lines.push(
        query
          ? `\nTidak ada pos anggaran yang cocok dengan "<code>${escapeHtml(query)}</code>".`
          : "\nBelum ada alokasi anggaran atau realisasi pada bulan ini."
      );
    } else {
      lines.push("");
      for (const item of items) {
        const icon =
          item.status === "OVER" ? "🔴" : item.status === "WARNING" ? "🟡" : "🟢";
        lines.push(
          `${icon} <b>${escapeHtml(item.category_name)}</b> (${item.utilization_pct}%)\n   Terpakai ${formatRp(item.actual_spent)} / ${formatRp(item.effective_budget)} • Sisa: <b>${formatRp(item.remaining)}</b>`
        );
      }
    }

    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  bot.command("rekap", async (ctx) => {
    if (!isGoogleConfigured()) {
      await ctx.reply("Google Sheets belum dikonfigurasi di backend (.env).");
      return;
    }

    const periodArg = (ctx.match ?? "").trim().toLowerCase() || "bulan";
    const period: "hari" | "minggu" | "bulan" =
      periodArg === "hari" || periodArg === "minggu" ? periodArg : "bulan";

    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - 6);
    const weekStartIso = weekStart.toISOString().slice(0, 10);

    const [categories, transactions] = await Promise.all([
      listCategories(),
      listTransactions(),
    ]);
    const catMap = new Map(categories.map((c) => [c.category_id, c]));

    const filtered = transactions.filter((t) => {
      if (t.status !== "CONFIRMED") return false;
      const cat = catMap.get(t.category_id);
      if (cat?.type === "INCOME") return false;

      if (period === "hari") return t.tx_date === todayIso;
      if (period === "minggu") return t.tx_date >= weekStartIso && t.tx_date <= todayIso;
      return t.fiscal_year === year && t.month === month;
    });

    const title =
      period === "hari"
        ? `Hari Ini (${todayIso})`
        : period === "minggu"
          ? `7 Hari Terakhir (${weekStartIso} s/d ${todayIso})`
          : `Bulan ${MONTH_NAMES_ID[month - 1] ?? month} ${year}`;

    if (filtered.length === 0) {
      await ctx.reply(`📋 <b>Rekap Pengeluaran — ${title}</b>\n\nBelum ada transaksi tercatat.`, {
        parse_mode: "HTML",
      });
      return;
    }

    let totalAmount = 0;
    const byCategory = new Map<string, number>();
    const byRecorder = new Map<string, number>();

    for (const tx of filtered) {
      totalAmount += tx.amount;
      byCategory.set(tx.category_id, (byCategory.get(tx.category_id) ?? 0) + tx.amount);
      byRecorder.set(tx.recorded_by, (byRecorder.get(tx.recorded_by) ?? 0) + tx.amount);
    }

    const topCategories = Array.from(byCategory.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    const lines: string[] = [
      `📋 <b>Rekap Pengeluaran — ${title}</b>`,
      `Total: <b>${formatRp(totalAmount)}</b> (${filtered.length} transaksi)`,
      "",
      "<b>Top Kategori:</b>",
    ];

    for (const [catId, sum] of topCategories) {
      const catName = catMap.get(catId)?.name ?? catId;
      lines.push(`• ${escapeHtml(catName)}: <b>${formatRp(sum)}</b>`);
    }

    lines.push("", "<b>Per Anggota Keluarga:</b>");
    for (const [recorder, sum] of Array.from(byRecorder.entries()).sort((a, b) => b[1] - a[1])) {
      lines.push(`• ${escapeHtml(recorder)}: ${formatRp(sum)}`);
    }

    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  bot.command("batal", async (ctx) => {
    if (!isGoogleConfigured()) {
      await ctx.reply("Google Sheets belum dikonfigurasi di backend (.env).");
      return;
    }

    const actor = await resolveTelegramActor({
      telegramUserId: String(ctx.from?.id ?? ""),
      fallbackName: ctx.from?.first_name ?? "unknown",
    });

    const txs = await listTransactions(true);
    const mine = txs
      .filter(
        (t) =>
          t.status === "CONFIRMED" &&
          t.recorded_by.toLowerCase() === actor.recordedBy.toLowerCase()
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const lastTx = mine[0];
    if (!lastTx) {
      await ctx.reply(
        `Tidak ditemukan transaksi atas nama <b>${escapeHtml(actor.recordedBy)}</b> yang bisa dibatalkan.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const categories = await listCategories();
    const catName =
      categories.find((c) => c.category_id === lastTx.category_id)?.name ??
      lastTx.category_id;

    const keyboard = new InlineKeyboard()
      .text("🗑️ Ya, Hapus", `undo_ok:${lastTx.tx_id}`)
      .text("↩️ Batal", "undo_no");

    await ctx.reply(
      [
        "⚠️ <b>Konfirmasi Hapus Transaksi Terakhir</b>",
        `• ID: <code>${escapeHtml(lastTx.tx_id)}</code>`,
        `• Tanggal: ${escapeHtml(lastTx.tx_date)}`,
        `• Toko/Ket: ${escapeHtml(lastTx.merchant || lastTx.description || "-")}`,
        `• Kategori: ${escapeHtml(catName)}`,
        `• Nominal: <b>${formatRp(lastTx.amount)}</b>`,
        "",
        "Yakin ingin menghapus transaksi ini dari Google Sheets?",
      ].join("\n"),
      { parse_mode: "HTML", reply_markup: keyboard }
    );
  });

  bot.callbackQuery(/^undo_ok:(.+)$/, async (ctx) => {
    const txId = ctx.match[1];
    await ctx.answerCallbackQuery({ text: "Menghapus transaksi..." });
    const deleted = await deleteTransaction(txId);
    if (!deleted) {
      await ctx.editMessageText(
        `ℹ️ Transaksi <code>${escapeHtml(txId)}</code> sudah tidak ada di Google Sheets.`,
        { parse_mode: "HTML" }
      );
      return;
    }
    await ctx.editMessageText(
      `🗑️ Transaksi <code>${escapeHtml(txId)}</code> berhasil dihapus dari Google Sheets.`,
      { parse_mode: "HTML" }
    );
  });

  bot.callbackQuery("undo_no", async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Dibatalkan." });
    await ctx.editMessageText("↩️ Penghapusan transaksi dibatalkan.");
  });

  bot.on("message:photo", async (ctx) => {
    if (!isGoogleConfigured() || !env.GEMINI_API_KEY) {
      await ctx.reply("Pastikan Google Sheets/Drive dan GEMINI_API_KEY sudah dikonfigurasi di .env.");
      return;
    }

    cleanupExpiredReceipts();
    const statusMsg = await ctx.reply("🔍 Membaca struk belanja dengan AI...");
    try {
      const photos = ctx.message.photo;
      const largest = photos[photos.length - 1];
      const file = await ctx.api.getFile(largest.file_id);
      const fileUrl = `https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`;
      const resp = await fetch(fileUrl);
      const imageBuffer = Buffer.from(await resp.arrayBuffer());

      const actor = await resolveTelegramActor({
        telegramUserId: String(ctx.from?.id ?? ""),
        fallbackName: ctx.from?.first_name ?? "unknown",
      });

      const categories = await listCategories();
      const parsed = await parseReceiptImage({
        imageBuffer,
        mimeType: "image/jpeg",
        categories,
        userCaption: ctx.message.caption,
      });

      const token = Date.now().toString(36);
      const pending: PendingReceipt = {
        tx_date: parsed.tx_date,
        merchant: parsed.merchant,
        amount: parsed.amount,
        category_id: parsed.suggested_category_id,
        payment_method: parsed.payment_method,
        description: parsed.description,
        recorded_by: actor.recordedBy,
        imageBuffer,
        mimeType: "image/jpeg",
        expiresAt: Date.now() + PENDING_RECEIPT_TTL_MS,
      };
      pendingReceipts.set(token, pending);

      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        renderPendingReceiptPreviewHtml(pending, categories),
        { parse_mode: "HTML", reply_markup: buildReceiptKeyboard(token) }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Terjadi kesalahan";
      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        `❌ Gagal memproses struk: ${escapeHtml(message)}`,
        { parse_mode: "HTML" }
      );
    }
  });

  bot.callbackQuery(/^cat:([^:]+)$/, async (ctx) => {
    cleanupExpiredReceipts();
    const token = ctx.match[1];
    const pending = pendingReceipts.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "Data struk sudah kedaluwarsa (>15 menit)." });
      return;
    }

    await ctx.answerCallbackQuery();
    const categories = (await listCategories()).filter(
      (c) => c.is_active && c.type !== "INCOME"
    );

    const keyboard = new InlineKeyboard();
    categories.forEach((cat, idx) => {
      const prefix = cat.category_id === pending.category_id ? "✓ " : "";
      keyboard.text(`${prefix}${cat.name}`, `sc:${token}:${cat.category_id}`);
      if (idx % 2 === 1) keyboard.row();
    });
    if (categories.length % 2 === 1) keyboard.row();
    keyboard.text("⬅️ Kembali", `bk:${token}`);

    await ctx.editMessageText(
      `📂 <b>Pilih Kategori untuk ${escapeHtml(pending.merchant)} (${formatRp(pending.amount)}):</b>`,
      { parse_mode: "HTML", reply_markup: keyboard }
    );
  });

  bot.callbackQuery(/^sc:([^:]+):(.+)$/, async (ctx) => {
    cleanupExpiredReceipts();
    const token = ctx.match[1];
    const categoryId = ctx.match[2];
    const pending = pendingReceipts.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "Data struk sudah kedaluwarsa (>15 menit)." });
      return;
    }

    pending.category_id = categoryId;
    pending.expiresAt = Date.now() + PENDING_RECEIPT_TTL_MS;
    const categories = await listCategories();
    const catName = categories.find((c) => c.category_id === categoryId)?.name ?? categoryId;

    await ctx.answerCallbackQuery({ text: `Kategori diubah ke ${catName}` });
    await ctx.editMessageText(renderPendingReceiptPreviewHtml(pending, categories), {
      parse_mode: "HTML",
      reply_markup: buildReceiptKeyboard(token),
    });
  });

  bot.callbackQuery(/^bk:([^:]+)$/, async (ctx) => {
    cleanupExpiredReceipts();
    const token = ctx.match[1];
    const pending = pendingReceipts.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "Data struk sudah kedaluwarsa (>15 menit)." });
      return;
    }

    await ctx.answerCallbackQuery();
    const categories = await listCategories();
    await ctx.editMessageText(renderPendingReceiptPreviewHtml(pending, categories), {
      parse_mode: "HTML",
      reply_markup: buildReceiptKeyboard(token),
    });
  });

  bot.callbackQuery(/^ok:([^:]+)$/, async (ctx) => {
    cleanupExpiredReceipts();
    const token = ctx.match[1];
    const pending = pendingReceipts.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "Data struk sudah kedaluwarsa (>15 menit)." });
      return;
    }

    await ctx.answerCallbackQuery({ text: "Menyimpan ke Drive & Sheets..." });
    const [yearStr, monthStr] = pending.tx_date.split("-");
    const fiscalYear = Number(yearStr);
    const month = Number(monthStr);
    const txId = `TX-${Date.now()}`;
    const safeMerchant = pending.merchant.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 24);
    const fileName = `${pending.tx_date}_${txId}_${safeMerchant}_${pending.amount}.jpg`;

    const driveFile = await uploadReceiptEvidence({
      buffer: pending.imageBuffer,
      mimeType: pending.mimeType,
      fileName,
      fiscalYear,
      month,
    });

    const { transaction, deduplicated } = await createTransactionIdempotent({
      tx_id: txId,
      tx_date: pending.tx_date,
      category_id: pending.category_id,
      amount: pending.amount,
      merchant: pending.merchant,
      description: pending.description,
      payment_method: pending.payment_method,
      source: "TELEGRAM_PHOTO",
      recorded_by: pending.recorded_by,
      drive_file_id: driveFile.fileId,
      drive_file_url: driveFile.webViewLink,
      status: "CONFIRMED",
    });

    pendingReceipts.delete(token);

    if (deduplicated) {
      await ctx.editMessageText(
        `ℹ️ Transaksi identik baru saja tercatat (<code>${escapeHtml(transaction.tx_id)}</code>) — duplikasi dicegah otomatis.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const categories = await listCategories();
    const catName =
      categories.find((c) => c.category_id === pending.category_id)?.name ??
      pending.category_id;
    const alertHtml = await buildCategoryBudgetAlertHtml(
      fiscalYear,
      month,
      pending.category_id
    );

    const evidenceLine = driveFile.webViewLink
      ? `<a href="${escapeHtml(driveFile.webViewLink)}">Lihat Struk di Google Drive</a>`
      : "Tersimpan di Google Drive";

    await ctx.editMessageText(
      [
        "✅ <b>Tersimpan!</b>",
        `• ID: <code>${escapeHtml(transaction.tx_id)}</code>`,
        `• Toko: ${escapeHtml(pending.merchant)}`,
        `• Kategori: ${escapeHtml(catName)}`,
        `• Nominal: <b>${formatRp(pending.amount)}</b>`,
        `• Pencatat: ${escapeHtml(pending.recorded_by)}`,
        `• Evident: ${evidenceLine}`,
      ].join("\n") + alertHtml,
      { parse_mode: "HTML" }
    );
  });

  bot.callbackQuery(/^no:([^:]+)$/, async (ctx) => {
    const token = ctx.match[1];
    pendingReceipts.delete(token);
    await ctx.answerCallbackQuery({ text: "Dibatalkan." });
    await ctx.editMessageText("❌ Pencatatan struk dibatalkan.");
  });

  return bot;
}
