# Keputusan Arsitektur & Risiko Terbuka — Budget-Hub Family

Dokumen ini mencatat keputusan produk/teknis yang telah ditetapkan beserta batasan risiko yang dikomunikasikan secara eksplisit.

## 1. Keputusan yang Telah Ditetapkan (2026-12-21)

| Topik | Keputusan | Alasan & Dampak |
| :--- | :--- | :--- |
| **`apps/api` & Telegram Bot** | **Tetap dipertahankan** di monorepo | Memungkinkan keluarga tetap mencatat via Telegram Bot 24/7 atau mode backend opsional, sementara `apps/mobile` berdiri penuh secara offline-first standalone. |
| **Panduan Keuangan Keluarga** | **Tetap dipertahankan** (`BestPracticeScreen`) | Memberi nilai edukasi & kalkulator alokasi cepat (`50/30/20`, dsb.) langsung di aplikasi. |
| **Revisi Semester (`Revisi S2`)** | **Deprecated** di Mobile UI | Digantikan oleh manajemen budget bulanan standar; tabel/data lama tidak dihapus dan hanya ditampilkan sebagai arsip baca-saja bila ada histori. |
| **Representasi Uang** | **Integer Rupiah (`INTEGER`)** | Menghindari selisih pembulatan floating point (`REAL`) pada seluruh perhitungan saldo & budget. |
| **Multi-Workspace** | **`personal`, `family`, & dinamis `business` (Ruang Usaha)** di satu perangkat | Memisahkan catatan keuangan pribadi (lokal), spreadsheet bersama keluarga, serta ruang usaha dinamis (`is_mandatory = 0`) yang masing-masing dapat memiliki spreadsheet sendiri dengan direktori tersinkron di tab `Workspaces` Keluarga. |
| **Strategi Sync Sheets v2** | **Append-only `ChangeLog`** + proyeksi tab | Menggantikan `replaceSheetRows` (clear-all) yang berisiko kehilangan data saat dua anggota keluarga sinkron bersamaan. |
| **Model Gemini Default** | Configurable Flash-Lite (`gemini-3.5-flash-lite` / `gemini-3.5-flash` dengan fallback otomatis) | Hemat biaya/kuota pada skema BYOK pengguna dan tetap bisa diganti dari menu Settings tanpa update aplikasi. |
| **OAuth Scopes** | `openid`, `userinfo.email`, `userinfo.profile`, `spreadsheets`, `drive.file` (dengan opsi fallback `drive` bila mengakses folder bersama yang dibuat di luar aplikasi) | Menggunakan `drive.file` sebagai default minimum scope; jika anggota keluarga perlu mengakses folder bersama yang tidak dibuat oleh app client yang sama, dokumentasikan kebutuhan pembagian file/picker. |
| **Enkripsi Backup Cloud** | Authenticated encryption berbasis kunci turunan passphrase pengguna | Memastikan file backup di Google Drive tidak tersimpan dalam bentuk JSON plaintext. |

---

## 2. Risiko yang Diketahui & Batasan MVP

1. **Batas Kepercayaan Shared Spreadsheet**: Anggota keluarga dengan izin Editor pada Google Sheet dapat mengedit baris secara manual di luar aplikasi. Validasi Zod melindungi aplikasi dari crash akibat baris rusak, namun bukan pengganti otorisasi server multi-tenant.
2. **Keamanan BYOK di Perangkat**: Penyimpanan Gemini API Key di `SecureStore` melindungi data *at-rest*, namun perangkat yang telah di-*root* tetap memiliki risiko ekstraksi memori.
3. **Siklus Hidup Background OS Mobile**: Sinkronisasi otomatis dijamin berjalan saat aplikasi dibuka, kembali aktif, setelah mutasi online, atau ditekan manual—bukan daemon background terus-menerus.
