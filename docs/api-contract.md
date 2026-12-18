# Kontrak REST API — Budget-Hub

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
Menambahkan kategori baru.

### `PATCH /api/categories/:categoryId`
Memperbarui nama, grup, tipe, ikon, atau status aktif (`is_active`) kategori.

---

## 3. Monitoring Realisasi (Core) *(Fase 1)*

### `GET /api/monitoring/summary`
Query parameters:
- `year` (wajib, contoh: `2026`)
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

## 4. Perencanaan Anggaran (Planning) *(Fase 1 & 4)*

### `GET /api/plans?year=2026&month=12`
Mengambil daftar alokasi budget pada periode tertentu.

### `PUT /api/plans/bulk`
Menyimpan atau memperbarui alokasi anggaran awal (`initial_amount`) secara massal untuk satu bulan atau satu tahun.

---

## 5. Revisi Semester *(Fase 1 & 4)*

### `GET /api/revisions?year=2026&semester=S2`
Mengambil histori revisi anggaran dari tab `budget_revisions`.

### `POST /api/revisions`
Menerapkan revisi anggaran untuk kategori tertentu pada Semester 1 (`month 1..6`) atau Semester 2 (`month 7..12`):
- Memperbarui kolom `revised_amount` & `effective_amount` di `budget_plans`.
- Mencatat baris audit ke `budget_revisions` lengkap dengan `old_amount`, `new_amount`, `delta`, `reason`, dan `approved_by`.

---

## 6. Realisasi & Upload Evident *(Fase 1 & 3)*

### `GET /api/transactions?year=2026&month=12&category_id=...`
Mengambil daftar transaksi realisasi (diurutkan terbaru di atas).

### `POST /api/transactions`
Menambahkan realisasi baru dari Mobile App (`multipart/form-data` jika menyertakan foto struk, atau `application/json` tanpa foto).
- Jika ada file foto, backend otomatis mengunggahnya ke Google Drive (`Budget-Hub-Evident/<YYYY>/<MM-Bulan>/`) sebelum menulis baris ke Google Sheets.

### `DELETE /api/transactions/:txId`
Menghapus / membatalkan transaksi yang salah input.

### `GET /api/transactions/:txId/receipt`
Proxy gambar evident struk dari Google Drive agar Mobile App dapat menampilkan pratinjau struk langsung tanpa perlu login akun Google.

---

## 7. Backup & Restore Snapshot (Offline & Ganti Perangkat)

### `GET /api/backup/export`
Mengekspor seluruh data Google Sheets (`master_categories`, `budget_plans`, `budget_revisions`, `transactions`) dalam format `BackupSnapshot` (JSON versi 1). Digunakan untuk arsip backup atau memulihkan database SQLite saat mengganti HP / reinstall aplikasi.

### `POST /api/backup/restore`
Memulihkan snapshot JSON ke Google Sheets.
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
