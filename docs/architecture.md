# Arsitektur Sistem — Budget-Hub

Dokumen ini menjelaskan arsitektur teknis, alur data, strategi keamanan, dan penanganan performa untuk **Budget-Hub** (aplikasi keuangan keluarga Android & iOS dengan integrasi Telegram Bot, Google Sheets, dan Google Drive).

---

## 1. Gambaran Umum Arsitektur

Budget-Hub menggunakan arsitektur **Monorepo TypeScript** dengan satu backend terpusat yang melayani dua klien utama (**Mobile App** dan **Telegram Bot**), serta menjadikan **Google Workspace** (Sheets + Drive) sebagai lapisan penyimpanan data dan bukti transaksi.

```mermaid
flowchart LR
    subgraph Family["Anggota Keluarga"]
        MOB["Mobile App<br/>(React Native + Expo)<br/>Android & iOS"]
        TG["Telegram<br/>(Private Chat / Grup Keluarga)"]
    end

    subgraph Backend["apps/api (Node.js + Hono + grammY)"]
        AUTH["Auth & Whitelist Middleware"]
        REST["REST API<br/>(Monitoring, Planning, Revisi, Tx)"]
        BOT["Telegram Bot Handler<br/>(Polling / Webhook)"]
        AI["Receipt Parser<br/>(Gemini 2.5 Flash)"]
        CACHE["In-Memory Cache<br/>(TTL 30-60s)"]
    end

    subgraph Storage["Google Workspace"]
        GS["Google Sheets<br/>(Database 6 Tab)"]
        GD["Google Drive<br/>(Arsip Foto Struk)"]
    end

    MOB -->|"x-api-secret + HTTPS"| AUTH
    TG -->|"Update / Photo / Command"| BOT
    AUTH --> REST
    REST <--> CACHE
    CACHE <-->|"Sheets API v4"| GS
    REST -->|"Drive API v3"| GD
    BOT -->|"Ekstrak Struk JSON"| AI
    BOT -->|"Upload Evident"| GD
    BOT -->|"Append Realisasi"| GS
```

---

## 2. Alasan Desain Arsitektur

1. **Backend Middleware Wajib Ada**:
   - Service Account Key Google, Token Telegram Bot, dan Gemini API Key tidak boleh disimpan di dalam aplikasi mobile (APK/IPA) karena dapat diekstrak.
   - Telegram Bot membutuhkan endpoint/proses 24/7 untuk menerima foto struk & command.
   - Menjaga batas kuota (*rate limit*) Google Sheets API (60 request/menit) melalui caching ringan.
2. **Single Source of Truth (`packages/shared`)**:
   - Semua tipe data (`Category`, `BudgetPlan`, `BudgetRevision`, `Transaction`, `BudgetSummaryResponse`), skema validasi Zod, serta nama tab/kolom Google Sheets didefinisikan di satu tempat sehingga backend dan mobile tidak pernah tidak sinkron.
3. **Immutability Anggaran Awal pada Revisi Semester**:
   - Kolom `initial_amount` pada `budget_plans` tidak pernah ditimpa saat revisi semester. Nilai baru ditulis ke `revised_amount` dan jejak perubahannya dicatat ke `budget_revisions`. Ini memungkinkan perbandingan historis: **Plan Awal vs Revisi vs Realisasi**.

---

## 3. Alur Data Utama

### A. Realisasi via Foto Struk Telegram
1. Anggota keluarga mengirim foto struk (+ opsional caption kategori) ke Telegram Bot / Grup Keluarga.
2. Bot memverifikasi `telegram_user_id` terhadap whitelist (`TELEGRAM_ALLOWED_USER_IDS` / `master_users`).
3. Backend mengunduh file gambar dari Telegram dan mengirimkannya ke **Gemini 2.5 Flash** bersama daftar `master_categories` aktif.
4. Gemini mengembalikan JSON terstruktur (`tx_date`, `merchant`, `amount`, `suggested_category_id`, `payment_method`, `description`).
5. Bot membalas pratinjau hasil pembacaan beserta tombol inline (`✅ Simpan`, `📂 Ubah Kategori`, `❌ Batal`).
6. Saat pengguna menekan **Simpan**:
   - Foto diunggah ke Google Drive pada folder `Budget-Hub-Evident/<YYYY>/<MM-Bulan>/`.
   - Baris transaksi baru ditambahkan ke tab `transactions` di Google Sheets lengkap dengan `drive_file_id` dan `drive_file_url`.
   - Cache monitoring di-invalidate agar langsung terbarui di Mobile App.

### B. Monitoring di Mobile App
1. Mobile App memanggil `GET /api/monitoring/summary?year=2026&month=12` (atau `semester=S1|S2`).
2. Backend membaca `master_categories`, `budget_plans`, dan `transactions` (dari cache jika masih segar, atau dari Google Sheets).
3. Backend menghitung per kategori:
   - `effective_budget` = `revised_amount ?? initial_amount`
   - `actual_spent` = jumlah `amount` transaksi `CONFIRMED` pada periode tersebut
   - `remaining` = `effective_budget - actual_spent`
   - `utilization_pct` = `(actual_spent / effective_budget) * 100`
   - `status`: `SAFE` (`< 75%`), `WARNING` (`75% - 95%`), `OVER` (`> 95%`)

---

## 4. Keamanan & Privasi Data Keluarga

- **Telegram Whitelist**: Hanya `telegram_user_id` yang terdaftar yang boleh berinteraksi dengan bot.
- **API Protection**: Semua route `/api/*` dilindungi header `x-api-secret` (dan pada Fase 5 dapat ditingkatkan dengan JWT + PIN/Biometric di Mobile App).
- **Minimal Google Scopes**: Service Account hanya diberi scope `spreadsheets` dan `drive.file`, serta hanya diberi akses **Editor** pada 1 file Spreadsheet dan 1 folder Drive khusus Budget-Hub (bukan seluruh akun Google Drive).
- **Proteksi Rahasia**: File `.env` dan `service-account.json` masuk `.gitignore` dan tidak pernah di-commit ke Git.

---

## 5. Strategi Offline-First Mobile (SQLite) & Sinkronisasi (`sync_status`)

Agar aplikasi mobile tetap cepat (instan tanpa menunggu Google Sheets) dan tetap bisa mencatat belanja saat sinyal lemah/offline, `apps/mobile` menyimpan database lokal **SQLite (`expo-sqlite`)** (`apps/mobile/src/db/`):

### Tabel Lokal & Kolom `sync_status`
- `local_categories`, `local_budget_plans`, `local_budget_revisions`, `local_transactions` — cerminan tabel Google Sheets dengan kolom tambahan:
  - `sync_status`: `SYNCED` | `PENDING_SYNC` | `SYNC_FAILED` | `CONFLICT`
  - `sync_error`: pesan error terakhir jika gagal kirim
  - `last_synced_at`: timestamp sinkronisasi terakhir
  - `local_receipt_uri` (khusus `local_transactions`): path foto struk lokal sebelum diunggah ke Google Drive
- `sync_queue`: antrean FIFO perubahan lokal (`CREATE`/`UPDATE`/`DELETE`) yang belum terkirim ke server.
- `sync_meta`: metadata sinkronisasi (termasuk `last_synced_at`).

### Alur Sinkronisasi (Push → Pull)
1. **Write-First ke SQLite**: Saat user menambah transaksi/rencana di Mobile App, data langsung ditulis ke SQLite dengan `sync_status = 'PENDING_SYNC'` dan dimasukkan ke `sync_queue` agar UI langsung responsif.
2. **Push Queue**: Saat online (atau user menekan tombol **Sinkronkan**), `pushPendingChanges()` mengirim antrean ke `apps/api` secara berurutan (idempoten memakai `tx_id`/`plan_id`). Jika sukses, status berubah menjadi `SYNCED` dan antrean dihapus; jika gagal, status berubah menjadi `SYNC_FAILED` dengan `retry_count + 1`.
3. **Pull Server**: `pullCategoriesFromServer()` (dan pull plans/transactions pada Fase 1) memperbarui data dari Google Sheets ke SQLite **tanpa menimpa** record lokal yang masih `PENDING_SYNC`.

---

## 6. Strategi Caching Backend & Anti-Duplikasi

- **Read Cache**: Data `master_categories`, `budget_plans`, dan `transactions` di-cache di memori backend selama 30–60 detik. Setiap operasi tulis (`POST`/`PATCH`/`DELETE` atau simpan dari Telegram) langsung menghapus (*invalidate*) cache terkait.
- **Anti-Duplikasi Transaksi**: Sebelum menyimpan transaksi baru, backend memeriksa apakah sudah ada `tx_id` yang sama (untuk idempotency retry sync mobile) atau kombinasi `(tx_date, amount, merchant/category_id)` yang sama dalam 5 menit terakhir.
