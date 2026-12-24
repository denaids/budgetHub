# Panduan Setup Kredensial — Budget-Hub

Budget-Hub mendukung dua jalur operasional:
1. **Jalur A — Mobile Standalone (Direkomendasikan)**: Aplikasi mobile bekerja penuh secara offline-first (SQLite) dan terhubung langsung ke Google Sheets, Google Drive, serta Gemini AI tanpa perlu menyewa server backend.
2. **Jalur B — Backend API & Telegram Bot (Opsional)**: Tambahkan server `apps/api` jika keluarga ingin mencatat struk lewat Telegram Bot atau memakai `mode: "backend"`.

---

## Jalur A: Setup Mobile Standalone (Tanpa Server Backend)

### 1. Google Cloud OAuth 2.0 Client ID (Google Sheets & Drive)
1. Buka [Google Cloud Console](https://console.cloud.google.com/) dan buat/pilih project (misal `budget-hub-family`).
2. Aktifkan API berikut melalui **APIs & Services → Library**:
   - **Google Sheets API**
   - **Google Drive API**
3. Konfigurasikan **OAuth Consent Screen** (External / Testing, tambahkan email anggota keluarga sebagai *Test Users* selama aplikasi belum dipublikasikan).
4. Buka **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Pilih tipe **Android** (package name: `com.family.budgethub`, isi SHA-1 keystore EAS/debug) dan/atau **iOS** (bundle ID: `com.family.budgethub`).
   - Pastikan skema redirect URI native aplikasi adalah:
     ```text
     com.family.budgethub:/oauthredirect
     ```
   - Salin **Client ID** yang dihasilkan.
5. Masukkan Client ID tersebut langsung di aplikasi mobile pada menu **Pengaturan → Integrasi Google** (atau opsional melalui `EXPO_PUBLIC_GOOGLE_CLIENT_ID` saat build).
6. Login dengan akun Google di aplikasi. Secara default aplikasi meminta scope minimal (`spreadsheets` & `drive.file`). Jika Anda bergabung ke folder Google Drive bersama yang dibuat di luar aplikasi, aktifkan opsi scope Drive penuh di menu **Pengaturan**.

### 2. BYOK Gemini API Key (Scan Struk AI di Mobile)
1. Buka [Google AI Studio](https://aistudio.google.com/apikey) dan klik **Create API Key**.
2. Buka menu **Pengaturan → AI Scan Struk (Gemini BYOK)** di aplikasi mobile dan tempelkan API Key Anda (disimpan aman di `expo-secure-store`, tidak dikirim ke server pihak ketiga).
3. Model default adalah **`gemini-3.5-flash-lite`** (mendukung *auto-fallback* dan input nama model kustom di Pengaturan).

### 3. Variabel Lingkungan Mobile (Opsional)
Anda dapat membuat `apps/mobile/.env` jika ingin mengisi nilai awal otomatis saat development/build:
```env
EXPO_PUBLIC_GOOGLE_CLIENT_ID=
EXPO_PUBLIC_GOOGLE_SHEET_ID=
EXPO_PUBLIC_GOOGLE_DRIVE_FOLDER_ID=
```
*(Semua nilai di atas juga dapat diatur langsung dari layar Pengaturan di dalam aplikasi tanpa rebuild.)*

---

## Jalur B: Setup Backend API & Telegram Bot (Opsional)

Ikuti langkah berikut jika Anda ingin menjalankan `apps/api`, `npm run setup:sheets`, dan Telegram Bot.

### 1. Google Cloud Service Account (Sheets & Drive API)
1. Di project Google Cloud yang sama, pastikan **Google Sheets API** dan **Google Drive API** sudah aktif.
2. Buka **IAM & Admin → Service Accounts → Create Service Account** (misal nama: `budget-hub-bot`).
3. Klik Service Account → tab **Keys → Add Key → Create new key (JSON)**.
4. Salin dari file JSON ke `.env` di root monorepo (salin dari `.env.example`):
   - `client_email` → `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `private_key` → `GOOGLE_PRIVATE_KEY` (dalam tanda kutip `"..."`, ganti baris baru dengan `\n`).

### 2. Siapkan Google Sheets & Google Drive (untuk Backend v1)
1. **Google Sheets**:
   - Buat 1 file Google Spreadsheet baru (misal `Budget-Hub-Keluarga`).
   - Klik **Share** → tambahkan `client_email` sebagai **Editor**.
   - Salin `<GOOGLE_SHEET_ID>` dari URL spreadsheet ke `.env`.
2. **Google Drive**:
   - Buat 1 folder root baru (misal `Budget-Hub-Evident`).
   - Klik kanan → **Share** → tambahkan `client_email` sebagai **Editor**.
   - Salin `<GOOGLE_DRIVE_FOLDER_ID>` dari URL folder ke `.env`.
3. Inisialisasi 5 tab + header + kategori default secara otomatis:
   ```bash
   npm run setup:sheets
   ```

### 3. Buat Telegram Bot (`@BotFather`)
1. Buka Telegram, cari `@BotFather`, lalu kirim `/newbot`.
2. Salin token ke `TELEGRAM_BOT_TOKEN` di `.env`.
3. Jalankan `npm run dev:api`, lalu kirim `/start` ke bot untuk melihat **Telegram User ID** Anda.
4. Masukkan ID anggota keluarga (dipisahkan koma) ke `TELEGRAM_ALLOWED_USER_IDS` di `.env` (dan/atau daftarkan di tab `master_users` Google Sheets).

### 4. Gemini API Key untuk Backend
1. Salin API Key dari [Google AI Studio](https://aistudio.google.com/apikey) ke `.env`:
   ```env
   GEMINI_API_KEY=your_api_key
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```
2. Jika ingin menghubungkan Mobile App ke Backend API (`mode: "backend"`), isi juga `APP_API_SECRET` di `.env` serta `EXPO_PUBLIC_API_URL` & `EXPO_PUBLIC_API_SECRET` (atau isi langsung di menu Pengaturan mobile).
