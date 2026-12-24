# Kontrak REST API — Budget-Hub (`apps/api`)

> **Catatan Arsitektur**: `apps/api` bersifat **opsional/pelengkap** untuk penggunaan **Telegram Bot** atau klien mobile dalam `mode: "backend"`. Aplikasi mobile default (`mode: "standalone"`) berkomunikasi langsung ke SQLite lokal serta Google Sheets/Drive/Gemini tanpa membutuhkan server ini.

Base URL lokal: `http://localhost:4000`  
Semua endpoint di bawah `/api/*` wajib menyertakan header autentikasi:

```http
x-api-secret: <APP_API_SECRET>
Content-Type: application/json
```

---

## 1. Health Check (Public)

### `GET /health`
Mengecek status server dan kelengkapan konfigurasi environment.

**Response `200 OK`**:
```json
{
  "status": "ok",
  "service": "budget-hub-api",
  "googleConfigured": true,
  "telegramConfigured": true,
  "geminiConfigured": true,
  "timestamp": "2026-12-17T00:35:00.000Z"
}
```

---

## 2. Master Kategori

### `GET /api/categories`
Mengambil daftar kategori aktif/non-aktif dari `master_categories`.

### `POST /api/categories`
Menambahkan kategori baru (`201 Created`).

### `PATCH /api/categories/:categoryId`
Memperbarui nama, grup, tipe, ikon, atau status aktif (`is_active`) kategori.

---

## 3. Monitoring Realisasi (Core)

### `GET /api/monitoring/summary`
Query parameters:
- `year` (default: tahun berjalan, integer `2020..2100`)
- `month` (opsional, `1..12`)
- `semester` (opsional, `S1` | `S2` — jika `month` kosong)

**Response `200 OK`** (sesuai `BudgetSummaryResponse` di `@budget-hub/shared`):
```json
{
  "fiscal_year": 2026,
  "month": 12,
  "semester": null,
  "total_initial_budget": 15000000,
  "total_effective_budget": 16000000,
  "total_actual": 11250000,
  "total_remaining": 4750000,
  "overall_utilization_pct": 70.31,
  "categories": [
    {
      "category_id": "CAT-POKOK-01",
      "category_name": "Belanja Harian & Dapur",
      "group": "Kebutuhan Pokok",
      "type": "EXPENSE",
      "initial_budget": 3000000,
      "effective_budget": 3500000,
      "actual_spent": 2950000,
      "remaining": 550000,
      "utilization_pct": 84.29,
      "status": "WARNING"
    }
  ]
}
```

---

## 4. Perencanaan Anggaran (Planning)

### `GET /api/plans?year=2026&month=12`
Mengambil daftar alokasi budget pada periode tertentu.

### `PUT /api/plans/bulk`
Menyimpan atau memperbarui alokasi anggaran awal (`initial_amount`) secara massal untuk satu bulan atau satu tahun.

---

## 5. Revisi Semester *(Legacy / Backward-Compatible)*

> Fitur *Revisi Semester* telah **deprecated** di UI Mobile (hanya arsip read-only untuk data legacy), namun endpoint ini tetap dipertahankan untuk kompatibilitas mundur.

### `GET /api/revisions?year=2026&semester=S2`
Mengambil histori revisi anggaran dari tab `budget_revisions`.

### `POST /api/revisions`
Menerapkan revisi anggaran untuk kategori tertentu pada Semester 1 (`month 1..6`) atau Semester 2 (`month 7..12`) (`201 Created`):
- Memperbarui kolom `revised_amount` & `effective_amount` di `budget_plans` tanpa menimpa `initial_amount`.
- Mencatat baris audit ke `budget_revisions` lengkap dengan `old_amount`, `new_amount`, `delta`, `reason`, dan `approved_by`.

---

## 6. Realisasi & Upload Evident

### `GET /api/transactions?year=2026&month=12&category_id=...`
Mengambil daftar transaksi realisasi (diurutkan terbaru di atas).

### `POST /api/transactions`
Menambahkan realisasi baru (`multipart/form-data` jika menyertakan field file `receipt`, atau `application/json` tanpa foto).
- Jika ada file foto, backend otomatis mengunggahnya ke Google Drive (`Budget-Hub-Evident/<YYYY>/<MM-Bulan>/`) sebelum menulis baris ke Google Sheets.
- Idempoten melalui `createTransactionIdempotent`: mengembalikan `201 Created` untuk transaksi baru atau `200 OK` dengan `deduplicated: true` jika duplikat terdeteksi.

### `DELETE /api/transactions/:txId`
Menghapus / membatalkan transaksi yang salah input.

### `GET /api/transactions/:txId/receipt`
Proxy gambar evident struk dari Google Drive agar klien dapat menampilkan pratinjau struk langsung tanpa perlu login akun Google.

---

## 7. Backup & Restore Snapshot (v1 Sheets)

### `GET /api/backup/export`
Mengekspor seluruh data Google Sheets v1 (`master_categories`, `budget_plans`, `budget_revisions`, `transactions`) dalam format `BackupSnapshot` (`schema_version: 1`).

### `POST /api/backup/restore`
Memulihkan snapshot JSON v1 ke Google Sheets.
Body:
```json
{
  "mode": "MERGE",
  "snapshot": {
    "schema_version": 1,
    "created_at": "2026-12-17T08:00:00.000Z",
    "source": "MOBILE_SQLITE",
    "tables": { "categories": [], "budget_plans": [], "budget_revisions": [], "transactions": [] }
  }
}
```
- `MERGE`: menggabungkan berdasarkan ID tanpa menghapus data lain di Sheets.
- `REPLACE`: mengganti seluruh isi tab dengan snapshot.

---

## 8. Telegram Webhook (Production)

### `POST /webhook/telegram`
Endpoint penerima update Telegram saat `TELEGRAM_BOT_MODE=webhook`. Dilindungi header `x-telegram-bot-api-secret-token`.
