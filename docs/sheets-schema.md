# Skema Database Google Sheets & Google Drive

Budget-Hub menggunakan **1 file Google Spreadsheet** sebagai database utama agar transparan, mudah diaudit manual oleh anggota keluarga, dan memiliki *Version History* bawaan Google.

> Definisi nama tab & header secara kode berada di `packages/shared/src/sheets.ts` dan dapat diinisialisasi otomatis lewat perintah `npm run setup:sheets`.

---

## 1. Daftar Tab (Worksheets)

### Tab 1: `master_categories`
Menyimpan daftar pos anggaran keluarga.

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `category_id` | String (PK) | `CAT-POKOK-01` | ID unik kategori |
| `group` | String | `Kebutuhan Pokok` | Kelompok besar kategori |
| `name` | String | `Belanja Harian & Dapur` | Nama pos anggaran |
| `type` | Enum | `EXPENSE` / `INCOME` / `SAVING` | Jenis arus kas |
| `icon` | String | `shopping-cart` | Nama ikon untuk UI Mobile |
| `is_active` | Boolean | `TRUE` / `FALSE` | Nonaktifkan tanpa menghapus histori |

### Tab 2: `master_users`
Menyimpan daftar anggota keluarga yang berhak mengakses aplikasi & bot.

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `user_id` | String (PK) | `USR-01` | ID unik user |
| `name` | String | `Ayah` | Nama tampilan di transaksi |
| `role` | Enum | `ADMIN` / `MEMBER` | `ADMIN` dapat menyetujui revisi semester |
| `telegram_user_id` | String | `123456789` | ID numerik Telegram untuk whitelist |
| `email` | String | `ayah@email.com` | Opsional untuk login Google |
| `is_active` | Boolean | `TRUE` | Status aktif anggota |

### Tab 3: `budget_plans`
Menyimpan perencanaan anggaran per tahun, bulan, dan kategori.

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `plan_id` | String (PK) | `PLN-2026-01-CAT-POKOK-01` | ID unik rencana |
| `fiscal_year` | Integer | `2026` | Tahun anggaran |
| `month` | Integer (1-12) | `1` | Bulan anggaran |
| `category_id` | String (FK) | `CAT-POKOK-01` | Referensi ke `master_categories` |
| `initial_amount` | Number | `3000000` | Anggaran awal (tidak diubah saat revisi) |
| `revised_amount` | Number / Blank | `3500000` | Diisi saat ada Revisi Semester |
| `effective_amount` | Number / Formula | `=IF(ISBLANK(F2), E2, F2)` | Anggaran aktif yang dipakai monitoring |
| `notes` | String | `Alokasi normal` | Catatan perencanaan |
| `updated_at` | ISO-8601 | `2026-01-01T08:00:00Z` | Waktu perubahan terakhir |

### Tab 4: `budget_revisions`
Audit trail khusus untuk **Revisi Semester** (misal evaluasi Semester 1 dan penyesuaian anggaran Semester 2).

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `revision_id` | String (PK) | `REV-2026-S2-001` | ID unik revisi |
| `fiscal_year` | Integer | `2026` | Tahun anggaran |
| `semester` | Enum | `S1` / `S2` | Semester target revisi |
| `category_id` | String (FK) | `CAT-PEND-01` | Kategori yang direvisi |
| `old_amount` | Number | `2000000` | Nominal sebelum revisi |
| `new_amount` | Number | `2750000` | Nominal sesudah revisi |
| `delta` | Number | `750000` | Selisih (`new_amount - old_amount`) |
| `reason` | String | `Kenaikan uang pangkal sekolah` | Alasan revisi wajib diisi |
| `approved_by` | String | `Ayah & Ibu` | Pihak yang menyetujui |
| `approved_at` | ISO-8601 | `2026-06-28T10:15:00Z` | Timestamp persetujuan |

### Tab 5: `transactions`
Menyimpan seluruh catatan realisasi harian dari Telegram maupun Mobile App.

| Kolom | Tipe | Contoh | Keterangan |
| :--- | :--- | :--- | :--- |
| `tx_id` | String (PK) | `TX-1765930000000` | ID unik transaksi |
| `tx_date` | String (`YYYY-MM-DD`) | `2026-12-17` | Tanggal transaksi pada struk |
| `fiscal_year` | Integer | `2026` | Tahun transaksi |
| `month` | Integer (1-12) | `12` | Bulan transaksi |
| `category_id` | String (FK) | `CAT-POKOK-01` | Referensi ke `master_categories` |
| `amount` | Number | `125000` | Total nominal transaksi (Rupiah) |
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
Tab baca-saja (*read-only*) berisi formula Google Sheets (`SUMIFS`) agar anggota keluarga yang membuka Google Sheets langsung tetap bisa melihat ringkasan Plan vs Actual tanpa membuka aplikasi.

---

## 2. Struktur Folder Google Drive (Evident)

Backend otomatis membuat subfolder berdasarkan tahun dan bulan saat foto struk diunggah:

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
