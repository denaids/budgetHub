import { ensureSpreadsheetSchema } from "../services/sheetsService.js";

async function main() {
  console.log("Menyiapkan struktur tab & header Google Sheets untuk Budget-Hub...");
  const { createdTabs } = await ensureSpreadsheetSchema();
  if (createdTabs.length > 0) {
    console.log("Tab baru dibuat:", createdTabs.join(", "));
  } else {
    console.log("Semua tab sudah ada. Header & kategori default telah diverifikasi.");
  }
  console.log("Selesai!");
}

main().catch((err) => {
  console.error("Gagal inisialisasi Google Sheets:", err.message);
  process.exit(1);
});
