# Model Data SQLite v2 — Budget-Hub Family

Dokumen ini mendefinisikan skema SQLite lokal (`apps/mobile/src/db/`) beserta aturan integritas domain finansial.

## 1. Konvensi Wajib

- **Primary Key**: UUID v4 (`TEXT`) untuk seluruh entitas baru yang disinkronkan (kompatibel dengan ID legacy hasil migrasi v1).
- **Isolasi Workspace**: Seluruh tabel bisnis wajib memiliki `workspace_id` (`FOREIGN KEY REFERENCES workspaces(id)`).
- **Nominal Uang**: **`INTEGER`** rupiah bulat. Dilarang menggunakan `REAL` / floating point untuk nominal uang.
- **Waktu**: String UTC ISO-8601 (`YYYY-MM-DDTHH:mm:ss.sssZ`), tanggal transaksi `YYYY-MM-DD`.
- **Kolom Sinkronisasi & Audit**: `created_at`, `updated_at`, `revision INTEGER NOT NULL DEFAULT 1`, `deleted_at TEXT NULL` (soft delete/tombstone), `origin_device_id TEXT`.
- **Foreign Keys**: `PRAGMA foreign_keys = ON` selalu diaktifkan setiap koneksi dibuka.

---

## 2. Daftar Tabel SQLite v2

### Identitas & Workspace
- **`users`**: `id` (PK), `google_subject` (UNIQUE nullable — identitas stabil OAuth `sub`), `email`, `display_name`, `photo_url`, `created_at`, `updated_at`.
- **`devices`**: `id` (PK), `user_id` (FK), `device_name`, `platform`, `created_at`, `last_seen_at`.
- **`workspaces`**: `id` (PK), `name`, `type` (`'personal' | 'family' | 'business'`), `owner_user_id`, `currency_code` (`'IDR'`), `timezone` (`'Asia/Jakarta'`), `is_mandatory` (`INTEGER`, `1` untuk Pribadi & Keluarga yang terkunci permanen oleh trigger SQLite), `revision` (`INTEGER`), `created_at`, `updated_at`, `deleted_at`.
- **`workspace_members`**: `id` (PK), `workspace_id` (FK), `user_id`, `display_name`, `email`, `role` (`'owner' | 'admin' | 'member' | 'viewer'`), `status` (`'active' | 'invited' | 'removed'`), `joined_at`, `created_at`, `updated_at`, `UNIQUE(workspace_id, user_id)`.
- **`workspace_integrations`**: `id` (PK), `workspace_id` (FK), `provider` (`'google_sheets' | 'google_drive'`), `spreadsheet_id`, `drive_folder_id`, `configuration_json`, `created_at`, `updated_at`.

### Entitas Finansial Inti
- **`accounts`**: `id` (PK), `workspace_id` (FK), `name`, `type` (`'cash' | 'bank' | 'ewallet' | 'other'`), `opening_balance` (`INTEGER`), `is_archived` (`INTEGER`), `created_at`, `updated_at`, `revision`, `origin_device_id`, `deleted_at`.
- **`categories`**: `id` (PK), `workspace_id` (FK), `group_name`, `name`, `type` (`'income' | 'expense'`), `parent_id`, `icon`, `color`, `is_system`, `is_archived`, `created_at`, `updated_at`, `revision`, `origin_device_id`, `deleted_at`.
- **`transactions`**: `id` (PK), `workspace_id` (FK), `type` (`'income' | 'expense' | 'transfer'`), `account_id`, `destination_account_id`, `category_id`, `savings_goal_id` (opsional pada `transfer` untuk alokasi ke Target Tabungan), `amount` (`INTEGER > 0`, nilai netto akhir yang dibayar/dicatat), `subtotal_amount` (`INTEGER` opsional, bruto sebelum diskon), `discount_type` (`'fixed' | 'percent'` opsional), `discount_value` (`INTEGER` opsional), `discount_amount` (`INTEGER DEFAULT 0`, nilai rupiah diskon level transaksi), `transaction_date`, `merchant`, `note`, `payment_method`, `payer_user_id`, `beneficiary_user_id`, `source` (`'manual' | 'ocr' | 'import'`), `status` (`'posted' | 'draft'`), `created_by_user_id`, `created_at`, `updated_at`, `revision`, `origin_device_id`, `deleted_at`.
  - *Invariant*: Untuk `transfer`, `account_id` dan `destination_account_id` wajib terisi serta berbeda; `transfer` tidak pernah dihitung sebagai pemasukan/pengeluaran arus kas, namun bila dihubungkan ke `savings_goal_id` dan/atau pos budget tabungan (`category_id`), secara atomik akan memperbarui saldo `savings_goals.current_amount` (`goal_contributions`) serta menghitung realisasi budget tabungan bulanan. Untuk `income`/`expense`, `account_id` dan `category_id` wajib terisi.
- **`transaction_items`**: `id` (PK), `transaction_id` (FK), `catalog_item_id` (FK opsional ke `business_catalog_items`), `item_kind` (`'goods' | 'service'`), `name`, `unit_label`, `quantity_milli` (`INTEGER`, 1000 = 1 unit), `unit_price` (`INTEGER`), `line_subtotal` (`INTEGER`), `discount_type` (`'fixed' | 'percent'` opsional), `discount_value` (`INTEGER` opsional), `discount_amount` (`INTEGER DEFAULT 0`), `line_total` (`INTEGER`), `created_at`, `updated_at`.
- **`business_catalog_items`** *(v9, khusus ruang `business`)*: `id` (PK), `workspace_id` (FK), `kind` (`'goods' | 'service'`), `sku`, `name`, `unit_label`, `default_price` (`INTEGER >= 0`), `default_category_id` (FK opsional), `is_active` (`INTEGER`), `created_at`, `updated_at`, `revision`, `origin_device_id`, `deleted_at`.
- **`budgets`** & **`budget_lines`**:
  - `budgets`: `id` (PK), `workspace_id` (FK), `name`, `period_type` (`'monthly'`), `period_start` (`YYYY-MM-01`), `period_end`, `created_at`, `updated_at`, `revision`, `origin_device_id`, `deleted_at`.
  - `budget_lines`: `id` (PK), `budget_id` (FK), `category_id` (FK), `amount` (`INTEGER >= 0`), `notes`, `created_at`, `updated_at`, `UNIQUE(budget_id, category_id)`.
- **`savings_goals`** & **`goal_contributions`**:
  - `savings_goals`: `id` (PK), `workspace_id` (FK), `name`, `target_amount` (`INTEGER`), `current_amount` (`INTEGER >= 0`, saldo tabungan terkumpul saat ini), `target_date` (`YYYY-MM-DD`, due date opsional), `linked_account_id`, `created_at`, `updated_at`, `revision`, `deleted_at`.
  - `goal_contributions`: `id` (PK), `goal_id` (FK), `transaction_id`, `amount` (`INTEGER`), `contribution_date`, `created_at`.
- **`receipts`**: `id` (PK), `workspace_id` (FK), `transaction_id`, `local_uri`, `drive_file_id`, `drive_file_url`, `mime_type`, `file_size`, `checksum`, `upload_status` (`'local_only' | 'pending_upload' | 'uploaded' | 'failed'`), `created_at`, `updated_at`.

- **`business_invoices`** *(v6, khusus ruang `business`)*: `id` (PK), `workspace_id` (FK), `kind` (`'receivable' | 'payable'`), `counterparty_name`, `total_amount` (`INTEGER > 0`), `paid_amount` (`INTEGER >= 0`), `issue_date`, `due_date`, `status` (`'unpaid' | 'partial' | 'paid' | 'cancelled'`), `category_id`, `note`, `created_at`, `updated_at`, `revision`, `origin_device_id`, `deleted_at`.
- **`business_cash_closes`** *(v7, khusus ruang `business`)*: `id` (PK), `workspace_id` (FK), `account_id` (FK), `close_date`, `expected_balance` (`INTEGER`), `actual_balance` (`INTEGER`), `discrepancy` (`INTEGER`), `adjustment_tx_id` (FK opsional), `note`, `closed_by_user_id`, `created_at`, `updated_at`, `revision`, `origin_device_id`, `deleted_at`.

### Sinkronisasi, Konflik & Audit
- **`sync_queue_v2`**: `id` (event UUID PK), `workspace_id`, `entity_type`, `entity_id`, `operation` (`'upsert' | 'delete'`), `revision`, `base_revision`, `payload_json`, `created_at`, `attempt_count`, `next_attempt_at`, `status` (`'pending' | 'processing' | 'completed' | 'failed' | 'conflict'`), `last_error_code`.
- **`sync_applied_events`**: `event_id` (PK), `workspace_id`, `applied_at` (pencatatan event idempotensi agar event yang sama tidak diterapkan ulang).
- **`sync_metadata`**: `id` (PK), `workspace_id`, `provider`, `last_pulled_cursor`, `last_success_at`, `last_attempt_at`, `status`, `updated_at`.
- **`sync_conflicts`**: `id` (PK), `workspace_id`, `entity_type`, `entity_id`, `base_revision`, `local_revision`, `remote_revision`, `local_payload_json`, `remote_payload_json`, `detected_at`, `resolution` (`'keep_local' | 'accept_remote' | 'merged' | NULL`), `resolved_at`.
- **`audit_logs`**: `id` (PK), `workspace_id`, `actor_user_id`, `device_id`, `action`, `entity_type`, `entity_id`, `created_at`.

---

## 3. Strategi Perhitungan Saldo (Ledger Reconstruction)

Saldo akun tidak bergantung pada angka cache mutable, melainkan dihitung secara deterministik dari transaksi berstatus `posted` dan `deleted_at IS NULL`:

$$\text{Saldo}(A) = \text{opening\_balance}(A) + \sum \text{income}(A) - \sum \text{expense}(A) - \sum \text{transfer\_out}(A) + \sum \text{transfer\_in}(A)$$

Transaksi `transfer` memindahkan nilai antar dua akun dalam workspace yang sama tanpa menambah total pemasukan maupun total pengeluaran laporan arus kas.

---

## 4. Migrasi Data Legacy (v1 → v2)

Saat aplikasi di-upgrade dari skema v1 (`local_categories`, `local_budget_plans`, `local_budget_revisions`, `local_transactions`):
1. Dibuat workspace default (`ws-family-default` bila sudah memiliki `google_sheet_id`, atau `ws-personal-default` + `ws-family-default`) beserta akun default `Kas / Dompet Utama`.
2. Seluruh data v1 disalin secara atomik ke tabel v2 dengan pembulatan `CAST(ROUND(amount) AS INTEGER)`.
3. Tabel `local_budget_revisions` tetap dipertahankan dalam mode **baca-saja (arsip deprecated)** agar histori revisi semester lama tidak hilang.
