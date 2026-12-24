# Arsitektur Sistem — Budget-Hub

Dokumen ini menjelaskan arsitektur teknis, mode integrasi (Standalone & Optional Backend), invarian domain keuangan, keamanan, serta protokol sinkronisasi untuk **Budget-Hub Family** (aplikasi keuangan Pribadi, Keluarga, dan Ruang Usaha untuk Android & iOS).

---

## 1. Gambaran Umum Arsitektur (Local-First & Dual-Mode)

Budget-Hub menggunakan arsitektur **Monorepo TypeScript** dengan **Aplikasi Mobile (`apps/mobile`) sebagai klien utama yang bersifat *local-first* dan *standalone-capable***.

- **Mode Standalone (Default)**: `apps/mobile` menjadikan **SQLite lokal (v2, `user_version = 8`)** sebagai *Single Source of Truth* (SSoT), lalu berkomunikasi langsung dengan **Google OAuth 2.0 PKCE**, **Google Sheets API v4** (sinkronisasi multi-perangkat via `ChangeLog`), **Google Drive API v3** (upload bukti struk & backup terenkripsi), dan **BYOK Gemini API** (`gemini-3.5-flash-lite`) melalui lapisan adapter (`apps/mobile/src/services/adapters.ts`).
- **Mode Backend & Telegram Bot (Opsional / Pelengkap)**: `apps/api` (Node.js + Hono + grammY) tetap didukung sebagai kanal pelengkap untuk pencatatan cepat via **Telegram Bot** atau klien mobile dalam `mode: "backend"`.

```mermaid
flowchart LR
    subgraph Mobile["apps/mobile (Expo React Native — Standalone Default)"]
        UI["UI Multi-Workspace<br/>(Pribadi, Keluarga, Ruang Usaha)"]
        DB["SQLite v2 (SSoT)<br/>user_version = 8"]
        SEC["expo-secure-store<br/>(OAuth Tokens, BYOK Key, PIN Hash)"]
        SYNC["Sync Engine v2<br/>(sync_queue_v2 & sync_conflicts)"]
        ADP["Service Adapters<br/>(OAuth PKCE, Sheets v2, Drive, Gemini BYOK)"]
    end

    subgraph OptionalAPI["apps/api (Opsional — Hono + grammY)"]
        TG["Telegram Bot<br/>(Polling / Webhook)"]
        REST["REST API v1<br/>(x-api-secret + Cache)"]
        AI_API["Gemini Receipt Parser<br/>(gemini-3.5-flash-lite)"]
    end

    subgraph Cloud["Google Workspace & AI"]
        GS["Google Sheets<br/>(Family v2 / Business / Legacy v1)"]
        GD["Google Drive<br/>(Bukti Struk & Backup Terenkripsi)"]
        GEM["Gemini API<br/>(OCR Draft Ekstraksi Struk)"]
    end

    UI <--> DB
    UI <--> SEC
    DB <--> SYNC
    SYNC <--> ADP
    ADP <-->|"OAuth PKCE"| GS
    ADP <-->|"OAuth PKCE"| GD
    ADP <-->|"BYOK API Key"| GEM
    ADP -.->|"Mode Backend (Opsional)"| REST
    TG --> AI_API
    AI_API --> GEM
    TG -->|"Service Account"| GS
    TG -->|"Service Account"| GD
    REST -->|"Service Account"| GS
    REST -->|"Service Account"| GD
```

---

## 2. Prinsip & Invarian Domain Keuangan

Seluruh modul di `packages/shared`, `apps/mobile`, dan `apps/api` wajib mematuhi invarian berikut:

1. **Single Source of Truth (`packages/shared`)**:
   - Skema validasi Zod, fungsi kalkulasi murni (*pure functions*), dan konstanta tab Google Sheets berada di `packages/shared/src/` (`familyDomain.ts`, `workspaceDomain.ts`, `schemas.ts`, `sheets.ts`, `bestPractices.ts`).
2. **Integer Rupiah (`INTEGER`)**:
   - Seluruh nominal uang disimpan dan dihitung sebagai bilangan bulat Rupiah (`INTEGER`), tanpa *floating point*.
3. **Multi-Workspace & Isolasi Data**:
   - Setiap record bisnis di SQLite v2 terikat pada `workspace_id` dengan tipe `personal`, `family`, atau `business` (Ruang Usaha dinamis seperti *Usaha A*, *Usaha B*).
   - Workspace wajib (`Pribadi` dan `Keluarga`, `is_mandatory = 1`) dikunci di level database melalui trigger SQLite agar tidak dapat diubah nama, diarsipkan, atau dihapus.
   - **Isolasi Privasi**: Perubahan pada workspace `personal` **tidak pernah** masuk ke antrean sinkronisasi Family Sheets (hanya dapat disinkronkan jika user secara eksplisit mengaitkan Personal Spreadsheet terpisah).
4. **Pemisahan `transfer` vs `income` / `expense`**:
   - Transaksi `transfer` memindahkan nilai secara atomik dari `account_id` ke `destination_account_id` tanpa memengaruhi total pemasukan/pengeluaran (serta dapat dikaitkan ke `savings_goal_id`).
   - Jembatan lintas workspace (*Personal ↔ Family Contribution*, *Modal Masuk / Prive Ruang Usaha*) menggunakan tag penanda agar laporan konsolidasi dan Laba Rugi (P&L) tidak mengalami penghitungan ganda (*double counting*).
5. **Untrusted AI OCR Draft**:
   - Output JSON dari Gemini OCR selalu dianggap *untrusted draft*, divalidasi secara lokal dengan `validateOcrDraft()` (termasuk cek konsistensi aritmetika subtotal/pajak/diskon/total), dan **wajib dikonfirmasi pengguna** sebelum diposting ke buku besar.
6. **Status Fitur Revisi Semester (`Revisi S2`)**:
   - Fitur *Revisi Semester* telah **deprecated** di UI Mobile (dipertahankan hanya sebagai arsip *read-only* untuk data legacy dan tetap backward-compatible di `apps/api` tanpa menimpa `initial_amount`).

---

## 3. Struktur Database Lokal Mobile (SQLite v2)

Database lokal dikelola melalui migrasi berversi di `apps/mobile/src/db/migrations.ts` (saat ini `CURRENT_DB_VERSION = 8`) dengan `PRAGMA foreign_keys = ON`.

### Tabel Utama
- **Identitas & Workspace**: `users`, `devices`, `workspaces` (dengan `is_mandatory` & trigger proteksi), `workspace_members`, `workspace_integrations`.
- **Buku Besar & Anggaran**: `accounts`, `categories`, `transactions`, `transaction_items`, `budgets`, `budget_lines`, `savings_goals`, `goal_contributions`, `receipts`.
- **Akuntansi Ruang Usaha** (Migrasi v6–v8): `business_invoices` (Piutang/Hutang & jatuh tempo), `business_cash_closes` (Tutup Kasir Harian & rekonsiliasi selisih kas), serta kategori CapEx default.
- **Sinkronisasi v2**:
  - `sync_queue_v2`: antrean perubahan lokal (`upsert` / `delete`) dengan `revision`, `base_revision`, `attempt_count`, `next_attempt_at` (exponential backoff), dan `status`.
  - `sync_applied_events`: log `event_id` yang sudah diterapkan untuk menjamin idempotensi saat *pull*.
  - `sync_metadata`: cursor terakhir (`last_pulled_cursor`) dan status sinkronisasi per workspace & provider.
  - `sync_conflicts`: mencatat konflik revisi antar perangkat secara eksplisit (`base_revision`, `local_revision`, `remote_revision`, payload lokal & remote) agar diselesaikan pengguna (`keep_local`, `accept_remote`, atau `merged`) — **tidak pernah menimpa diam-diam**.

---

## 4. Alur Data Utama

### A. Sinkronisasi Standalone Family / Business (Push → Pull)
1. **Write-First ke SQLite**: Setiap mutasi menulis ke SQLite v2 dengan UUID, `revision` monotonik, `origin_device_id`, atau tombstone `deleted_at` (soft delete). Jika workspace berhak sinkronisasi (`shouldEnqueueForWorkspace`), event ditambahkan ke `sync_queue_v2`.
2. **Push ke Google Sheets v2**: Adapter mengirim event ke tab `ChangeLog` dan memperbarui tab entitas terkait (`Accounts`, `Categories`, `Transactions`, `Budgets`, `BudgetLines`, `SavingsGoals`, `Workspaces`, dll.). Untuk Ruang Usaha, ringkasan akuntansi (`LabaRugiBulanan`, `PiutangHutang`, `TutupKasir`) juga dapat disinkronkan.
3. **Pull & Deteksi Konflik**: Perangkat menarik baris baru dari `ChangeLog`, melewatkan `event_id` yang ada di `sync_applied_events`, lalu menjalankan `detectSyncConflict()`. Jika terdeteksi konflik (perubahan lokal belum terkirim atau revisi bercabang), konflik disimpan di `sync_conflicts` untuk ditinjau pengguna.

### B. Scan Struk AI (Mobile BYOK & Telegram Bot)
1. **Mobile Standalone (BYOK)**: Pengguna memotret/memilih struk (batas maks 6 MB). `geminiReceiptMobile.ts` mengirim gambar ke Gemini (`gemini-3.5-flash-lite`, timeout 25 detik, retry 1x pada HTTP 503, auto-fallback pada HTTP 404). Hasil JSON divalidasi lewat `validateOcrDraft()` dan ditampilkan di formulir composer sebagai draft yang bisa diedit sebelum disimpan.
2. **Telegram Bot (Opsional)**: Anggota keluarga mengirim foto struk (+ opsional caption) ke bot. Setelah lolos whitelist, `apps/api` memanggil Gemini (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`) dan menampilkan pratinjau dengan tombol inline (`✅ Simpan`, `📂 Ganti Kategori`, `❌ Batal`). Saat disimpan, foto diunggah ke Google Drive dan transaksi dicatat ke Google Sheets v1.

---

## 5. Keamanan & Privasi

- **OAuth 2.0 PKCE (Mobile)**: Autentikasi langsung ke Google menggunakan redirect URI native `com.family.budgethub:/oauthredirect`. Scope default minimal adalah `spreadsheets` + `drive.file` (opsi `drive` penuh tersedia secara eksplisit di Pengaturan untuk folder shared yang dibuat di luar aplikasi).
- **Penyimpanan Rahasia Mobile (`expo-secure-store`)**: Token OAuth Google, BYOK Gemini API Key, Backend API Secret, dan salted PIN hash disimpan eksklusif di OS Keystore/Keychain (`expo-secure-store`), tidak pernah ditulis ke plaintext SQLite.
- **Backup Terenkripsi (`budgethub-encrypted-backup-v1`)**: Snapshot Backup v2 dienkripsi di perangkat menggunakan SHA-256 iterative KDF + CTR + HMAC-SHA256 (*Encrypt-then-MAC*) sebelum diunggah ke Google Drive. Sebelum restore mode `REPLACE`, aplikasi otomatis membuat *recovery point* lokal.
- **Keamanan Backend (`apps/api`)**:
  - Semua route `/api/*` dilindungi header `x-api-secret`.
  - Semua handler Telegram Bot dilindungi middleware whitelist gabungan (`TELEGRAM_ALLOWED_USER_IDS` + tab `master_users`).
  - File `.env` dan kredensial Service Account tidak pernah di-commit ke Git.

---

## 6. Caching Backend & Anti-Duplikasi (`apps/api`)

- **In-Memory Cache**: `apps/api` men-cache pembacaan `master_categories`, `budget_plans`, dan `transactions` selama 30–60 detik untuk menjaga batas kuota Google Sheets API, dan langsung melakukan *invalidate* pada setiap operasi tulis.
- **Idempotensi Transaksi**: `createTransactionIdempotent` memeriksa kesamaan `tx_id` atau kombinasi `(tx_date, amount, merchant/category_id)` dalam 5 menit terakhir untuk mencegah duplikasi saat retry.
