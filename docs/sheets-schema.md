# Skema Google Sheets & Google Drive — Budget-Hub Family

Dokumen ini mendokumentasikan dua generasi skema tab Google Sheets yang didukung di monorepo:
1. **Skema v2 (Family Workspace Standalone Sync)** — digunakan oleh `apps/mobile` untuk sinkronisasi multi-perangkat berbasis event log (`ChangeLog`) yang aman terhadap konkurensi.
2. **Skema v1 (Legacy & Kompatibilitas `apps/api` / Telegram Bot)** — tetap dipertahankan agar backend API & Telegram Bot berjalan tanpa perubahan breaking.

---

## 1. Skema v2 — Family & Business Workspace Sync (`apps/mobile` Standalone)

Satu file Google Spreadsheet per **Family Workspace** (dan masing-masing **Business Workspace** dinamis yang dihubungkan) dengan **11 tab** berversi (`FAMILY_SHEET_V2_TABS`):

| Tab | Kolom Header | Fungsi |
| :--- | :--- | :--- |
| `_meta` | `key, value, updated_at` | Menyimpan `schema_version` (`2`), `workspace_id`, `workspace_name`, `created_at` |
| `Members` | `id, workspace_id, user_id, display_name, email, role, status, joined_at, updated_at` | Daftar anggota keluarga di workspace |
| `Accounts` | `id, workspace_id, name, type, opening_balance, is_archived, revision, updated_at, deleted_at` | Proyeksi daftar akun/dompet keluarga |
| `Categories` | `id, workspace_id, group_name, name, type, parent_id, icon, color, is_system, is_archived, revision, updated_at, deleted_at` | Proyeksi kategori pemasukan & pengeluaran |
| `Transactions` | `id, workspace_id, type, account_id, destination_account_id, category_id, amount, transaction_date, merchant, note, payment_method, payer_user_id, beneficiary_user_id, source, status, created_by_user_id, revision, origin_device_id, created_at, updated_at, deleted_at, savings_goal_id` | Proyeksi transaksi `posted`, alokasi transfer tabungan & tombstone |
| `TransactionItems` | `id, transaction_id, name, quantity_milli, unit_price, line_total, updated_at` | Detail item baris struk (opsional) |
| `Budgets` | `id, workspace_id, name, period_type, period_start, period_end, revision, updated_at, deleted_at` | Header anggaran periode bulanan |
| `BudgetLines` | `id, budget_id, category_id, amount, notes, updated_at` | Alokasi anggaran per kategori |
| `SavingsGoals` | `id, workspace_id, name, target_amount, current_amount, target_date, linked_account_id, revision, updated_at, deleted_at` | Target tabungan, saldo terkumpul, & due date keluarga |
| `Workspaces` | `id, name, type, spreadsheet_id, currency_code, timezone, is_mandatory, revision, updated_at, deleted_at` | Direktori ruang usaha dinamis (khusus di GSheet Keluarga) beserta ID spreadsheet masing-masing |
| `ChangeLog` | `event_id, workspace_id, entity_type, entity_id, operation, revision, base_revision, origin_device_id, actor_user_id, occurred_at, schema_version, payload_json` | **Append-only event log** sumber sinkronisasi incremental antar perangkat |

### Tab Tambahan Khusus Ruang Usaha (`business`)
Saat memproyeksikan snapshot pada spreadsheet workspace bertipe `business`, aplikasi otomatis menambahkan & memperbarui 3 tab pembukuan siap-buka:
- `LabaRugiBulanan`: `bulan, omzet, hpp, laba_kotor, gross_margin_pct, opex, laba_bersih, net_margin_pct, setor_modal, tarik_prive, capex`
- `PiutangHutang`: `id, jenis, pihak, total, terbayar, sisa, tanggal_terbit, jatuh_tempo, status, catatan`
- `TutupKasir`: `id, tanggal, akun, saldo_sistem, saldo_aktual, selisih, catatan`

---

## 2. Skema v1 — Kompatibilitas `apps/api` & Telegram Bot

Definisi konstanta berada di [packages/shared/src/sheets.ts](file:///d:/DATA/Projects/budget-hub/packages/shared/src/sheets.ts) dan dapat diinisialisasi via `npm run setup:sheets`:

- `master_categories`: `category_id, group, name, type, icon, is_active`
- `master_users`: `user_id, name, role, telegram_user_id, email, is_active`
- `budget_plans`: `plan_id, fiscal_year, month, category_id, initial_amount, revised_amount, effective_amount, notes, updated_at`
- `budget_revisions` *(Deprecated di UI Mobile, dipertahankan untuk arsip & API)*: `revision_id, fiscal_year, semester, category_id, old_amount, new_amount, delta, reason, approved_by, approved_at`
- `transactions`: `tx_id, tx_date, fiscal_year, month, category_id, amount, merchant, description, payment_method, source, recorded_by, drive_file_id, drive_file_url, status, created_at`

---

## 3. Struktur Folder Google Drive

```text
Budget-Hub-Family/ (drive_folder_id)
├── Backups/
│   └── budgethub-backup-2026-12-21T09-00-00Z.bhbak.json  (Terenkripsi)
└── 2026/
    ├── 01-Januari/
    │   └── 2026-01-15_<tx_id>_Indomaret_125000.jpg
    └── 12-Desember/
```

- File backup yang diunggah ke folder `Backups/` wajib dalam format **terenkripsi** (`.bhbak.json`).
- Upload foto struk bersifat **opsional** sesuai preferensi privasi pengguna di menu Settings.
