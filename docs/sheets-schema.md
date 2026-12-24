# Skema Database Google Sheets & Google Drive

Budget-Hub mendukung dua skema Google Sheets yang saling melengkapi:
1. **Skema Family & Business Sheets v2 (Standalone Mobile)** — didefinisikan di `packages/shared/src/familyDomain.ts` (`FAMILY_SHEET_V2_TABS`) dan `packages/shared/src/workspaceDomain.ts` (`BUSINESS_ACCOUNTING_SHEET_TABS`). Digunakan langsung oleh `apps/mobile` untuk sinkronisasi multi-perangkat berbasis `ChangeLog` dan deteksi konflik.
2. **Skema Backend API & Telegram Bot v1 (Kompatibilitas)** — didefinisikan di `packages/shared/src/sheets.ts` (`SHEET_TABS`) dan diinisialisasi otomatis melalui `npm run setup:sheets`.

> **Invarian Uang**: Seluruh kolom nominal di kedua skema menggunakan **integer rupiah** (bilangan bulat tanpa desimal).

---

## 1. Skema Standalone Mobile — Family Sheets v2 (`FAMILY_SHEETS_V2_VERSION = 2`)

Spreadsheet Keluarga (atau Spreadsheet Ruang Usaha terpisah) berisi 11 tab standar:

| Tab | Header Kolom | Fungsi |
| :--- | :--- | :--- |
| `_meta` | `key`, `value`, `updated_at` | Metadata versi skema & identitas spreadsheet |
| `Members` | `id`, `workspace_id`, `user_id`, `display_name`, `email`, `role`, `status`, `joined_at`, `updated_at` | Daftar anggota workspace (`owner`/`admin`/`member`/`viewer`) |
| `Accounts` | `id`, `workspace_id`, `name`, `type`, `opening_balance`, `is_archived`, `revision`, `updated_at`, `deleted_at` | Akun kas, bank, e-wallet (`cash`/`bank`/`ewallet`/`other`) |
| `Categories` | `id`, `workspace_id`, `group_name`, `name`, `type`, `parent_id`, `icon`, `color`, `is_system`, `is_archived`, `revision`, `updated_at`, `deleted_at` | Kategori pemasukan/pengeluaran (`income`/`expense`) |
| `Transactions` | `id`, `workspace_id`, `type`, `account_id`, `destination_account_id`, `category_id`, `amount`, `transaction_date`, `merchant`, `note`, `payment_method`, `payer_user_id`, `beneficiary_user_id`, `source`, `status`, `created_by_user_id`, `revision`, `origin_device_id`, `created_at`, `updated_at`, `deleted_at`, `savings_goal_id`, `subtotal_amount`, `discount_type`, `discount_value`, `discount_amount` | Buku besar transaksi (`income`/`expense`/`transfer`), ringkasan subtotal/diskon, revisi monotonik, & soft delete |
| `TransactionItems` | `id`, `transaction_id`, `name`, `quantity_milli`, `unit_price`, `line_total`, `updated_at`, `catalog_item_id`, `item_kind`, `unit_label`, `discount_type`, `discount_value`, `discount_amount`, `line_subtotal` | Rincian item barang/jasa, qty, harga satuan, dan diskon item per transaksi |
| `Budgets` | `id`, `workspace_id`, `name`, `period_type`, `period_start`, `period_end`, `revision`, `updated_at`, `deleted_at` | Periode anggaran bulanan |
| `BudgetLines` | `id`, `budget_id`, `category_id`, `amount`, `notes`, `updated_at` | Target nominal per kategori dalam satu periode anggaran |
| `SavingsGoals` | `id`, `workspace_id`, `name`, `target_amount`, `current_amount`, `target_date`, `linked_account_id`, `revision`, `updated_at`, `deleted_at` | Target tabungan & progres alokasi |
| `Workspaces` | `id`, `name`, `type`, `spreadsheet_id`, `currency_code`, `timezone`, `is_mandatory`, `revision`, `updated_at`, `deleted_at` | Direktori workspace (termasuk penemuan Ruang Usaha bersama) |
| `ChangeLog` | `event_id`, `workspace_id`, `entity_type`, `entity_id`, `operation`, `revision`, `base_revision`, `origin_device_id`, `actor_user_id`, `occurred_at`, `schema_version`, `payload_json` | Event log append-only untuk sinkronisasi idempoten & deteksi konflik antar perangkat |

### Tab Tambahan Akuntansi Ruang Usaha (`BUSINESS_ACCOUNTING_SHEET_TABS`)
Untuk workspace bertipe `business` (*Ruang Usaha*), aplikasi menyediakan 4 tab laporan & master usaha siap baca:

| Tab | Header Kolom | Fungsi |
| :--- | :--- | :--- |
| `LabaRugiBulanan` | `bulan`, `omzet`, `hpp`, `laba_kotor`, `gross_margin_pct`, `opex`, `laba_bersih`, `net_margin_pct`, `setor_modal`, `tarik_prive`, `capex` | Ringkasan Laba Rugi (P&L) bulanan, margin, arus ekuitas, & CapEx |
| `PiutangHutang` | `id`, `jenis`, `pihak`, `total`, `terbayar`, `sisa`, `tanggal_terbit`, `jatuh_tempo`, `status`, `catatan` | Daftar Piutang (*receivable*) & Hutang (*payable*) usaha |
| `TutupKasir` | `id`, `tanggal`, `akun`, `saldo_sistem`, `saldo_aktual`, `selisih`, `catatan` | Histori Tutup Kasir Harian & rekonsiliasi selisih kas |
| `KatalogUsaha` | `id`, `jenis`, `sku`, `nama`, `satuan`, `harga_default`, `aktif`, `updated_at` | Master katalog barang & jasa untuk pencatatan penjualan & struk |

> **Isolasi Workspace Pribadi**: Data dari workspace `personal` tidak pernah ditulis ke Family Spreadsheet v2 (kecuali pengguna secara eksplisit menautkan Personal Spreadsheet terpisah).

---

## 2. Skema Backend API & Telegram Bot — v1 (`SHEET_TABS`)

Digunakan oleh `apps/api` dan Telegram Bot (diinisialisasi via `npm run setup:sheets`).

### Tab 1: `master_categories`
Menyimpan daftar pos anggaran keluarga.

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `category_id` | String (PK) | `CAT-POKOK-01` | ID unik kategori |
| `group` | String | `Kebutuhan Pokok` | Kelompok besar kategori |
| `name` | String | `Belanja Harian & Dapur` | Nama pos anggaran |
| `type` | Enum | `EXPENSE` / `INCOME` / `SAVING` | Jenis arus kas |
| `icon` | String | `shopping-cart` | Nama ikon untuk UI |
| `is_active` | Boolean | `TRUE` / `FALSE` | Nonaktifkan tanpa menghapus histori |

### Tab 2: `master_users`
Menyimpan daftar anggota keluarga yang berhak mengakses bot & aplikasi mode backend.

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `user_id` | String (PK) | `USR-01` | ID unik user |
| `name` | String | `Ayah` | Nama tampilan di transaksi |
| `role` | Enum | `ADMIN` / `MEMBER` | Peran anggota keluarga |
| `telegram_user_id` | String | `123456789` | ID numerik Telegram untuk whitelist |
| `email` | String | `ayah@email.com` | Opsional email anggota |
| `is_active` | Boolean | `TRUE` | Status aktif anggota |

### Tab 3: `budget_plans`
Menyimpan perencanaan anggaran per tahun, bulan, dan kategori.

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `plan_id` | String (PK) | `PLN-2026-01-CAT-POKOK-01` | ID unik rencana |
| `fiscal_year` | Integer | `2026` | Tahun anggaran |
| `month` | Integer (1-12) | `1` | Bulan anggaran |
| `category_id` | String (FK) | `CAT-POKOK-01` | Referensi ke `master_categories` |
| `initial_amount` | Integer | `3000000` | Anggaran awal (tidak pernah ditimpa saat revisi legacy) |
| `revised_amount` | Integer / Blank | `3500000` | Nilai revisi legacy (opsional) |
| `effective_amount` | Integer / Formula | `=IF(ISBLANK(F2), E2, F2)` | Anggaran aktif yang dipakai monitoring |
| `notes` | String | `Alokasi normal` | Catatan perencanaan |
| `updated_at` | ISO-8601 | `2026-01-01T08:00:00Z` | Waktu perubahan terakhir |

### Tab 4: `budget_revisions` *(Legacy / Backward-Compatible)*
Audit trail untuk Revisi Semester (*deprecated* di UI Mobile, tetap didukung di `apps/api` untuk arsip data lama).

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `revision_id` | String (PK) | `REV-2026-S2-001` | ID unik revisi |
| `fiscal_year` | Integer | `2026` | Tahun anggaran |
| `semester` | Enum | `S1` / `S2` | Semester target revisi |
| `category_id` | String (FK) | `CAT-PEND-01` | Kategori yang direvisi |
| `old_amount` | Integer | `2000000` | Nominal sebelum revisi |
| `new_amount` | Integer | `2750000` | Nominal sesudah revisi |
| `delta` | Integer | `750000` | Selisih (`new_amount - old_amount`) |
| `reason` | String | `Kenaikan uang pangkal sekolah` | Alasan revisi |
| `approved_by` | String | `Ayah & Ibu` | Pihak yang menyetujui |
| `approved_at` | ISO-8601 | `2026-06-28T10:15:00Z` | Timestamp persetujuan |

### Tab 5: `transactions`
Menyimpan seluruh catatan realisasi harian dari Telegram Bot maupun Mobile App (mode backend).

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `tx_id` | String (PK) | `TX-1765930000000` | ID unik transaksi |
| `tx_date` | String (`YYYY-MM-DD`) | `2026-12-17` | Tanggal transaksi pada struk |
| `fiscal_year` | Integer | `2026` | Tahun transaksi |
| `month` | Integer (1-12) | `12` | Bulan transaksi |
| `category_id` | String (FK) | `CAT-POKOK-01` | Referensi ke `master_categories` |
| `amount` | Integer | `125000` | Total nominal transaksi (Rupiah) |
| `merchant` | String | `Indomaret` | Nama toko / penerima |
| `description` | String | `Beras, minyak, telur` | Keterangan singkat |
| `payment_method` | String | `QRIS` | `CASH` / `QRIS` / `DEBIT` / `TRANSFER` / `CC` |
| `source` | Enum | `TELEGRAM_PHOTO` | `TELEGRAM_PHOTO` / `TELEGRAM_TEXT` / `MOBILE_APP` |
| `recorded_by` | String | `Ibu` | Nama pencatat |
| `drive_file_id` | String | `1AbCdEf...` | File ID evident di Google Drive |
| `drive_file_url` | URL | `https://drive.google.com/...` | Link buka foto struk |
| `status` | Enum | `CONFIRMED` | `CONFIRMED` / `PENDING_REVIEW` |
| `created_at` | ISO-8601 | `2026-12-17T07:30:00Z` | Waktu pencatatan ke sistem |

### Tab 6 (Opsional): `summary_view`
Tab baca-saja (*read-only*) berisi formula Google Sheets (`SUMIFS`) agar anggota keluarga yang membuka Google Sheets langsung tetap bisa melihat ringkasan Plan vs Actual.

---

## 3. Struktur Folder Google Drive (Evident & Backup Terenkripsi)

### A. Bukti Struk (`uploadReceiptEvidence` / Mobile Drive Client)
Subfolder otomatis dibuat berdasarkan tahun dan bulan saat foto struk diunggah:

```text
Budget-Hub-Evident/ (GOOGLE_DRIVE_FOLDER_ID)
└── 2026/
    ├── 01-Januari/
    │   └── 2026-01-15_TX-1768450000_Indomaret_125000.jpg
    ├── 02-Februari/
    └── 12-Desember/
        └── 2026-12-17_TX-1765930000_Superindo_340000.jpg
```

**Konvensi Penamaan File**:
`<YYYY-MM-DD>_<tx_id>_<MerchantSanitized>_<amount>.<ext>`

### B. Backup Terenkripsi Mobile Standalone
Aplikasi mobile mengekspor `BackupV2Snapshot` (`schema_version = 2`) dan mengenkripsinya ke format `budgethub-encrypted-backup-v1` (SHA-256 iterative KDF + CTR + HMAC-SHA256) sebelum diunggah ke Google Drive atau dibagikan secara lokal.
