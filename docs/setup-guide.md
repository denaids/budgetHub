# Panduan Setup Kredensial Budget-Hub

Ikuti langkah berikut sebelum menjalankan `npm run setup:sheets` dan `npm run dev:api`.

---

## 1. Google Cloud Service Account (Sheets & Drive API)

1. Buka [Google Cloud Console](https://console.cloud.google.com/) dan buat project baru (misal: `budget-hub-family`).
2. Aktifkan dua API berikut melalui menu **APIs & Services → Library**:
   - **Google Sheets API**
   - **Google Drive API**
3. Buka **IAM & Admin → Service Accounts → Create Service Account**:
   - Beri nama misal `budget-hub-bot`.
   - Setelah dibuat, klik Service Account tersebut → tab **Keys → Add Key → Create new key (JSON)**.
4. Dari file JSON yang terunduh, salin:
   - `client_email` → masukkan ke `GOOGLE_SERVICE_ACCOUNT_EMAIL` di `.env`
   - `private_key` → masukkan ke `GOOGLE_PRIVATE_KEY` di `.env` (pastikan berada dalam tanda kutip `"..."` dengan `\n`).

---

## 2. Siapkan Google Sheets & Google Drive

1. **Google Sheets**:
   - Buat 1 file Google Spreadsheet kosong baru (misal: `Budget-Hub-Keluarga`).
   - Klik **Share** → tambahkan email Service Account (`client_email`) sebagai **Editor**.
   - Salin `GOOGLE_SHEET_ID` dari URL browser: `https://docs.google.com/spreadsheets/d/<GOOGLE_SHEET_ID>/edit`.
2. **Google Drive**:
   - Buat 1 folder root baru (misal: `Budget-Hub-Evident`).
   - Klik kanan folder → **Share** → tambahkan email Service Account (`client_email`) sebagai **Editor**.
   - Salin `GOOGLE_DRIVE_FOLDER_ID` dari URL folder: `https://drive.google.com/drive/folders/<GOOGLE_DRIVE_FOLDER_ID>`.
3. Jalankan perintah berikut untuk membuat 5 tab + header + kategori default keluarga secara otomatis:
   ```bash
   npm run setup:sheets
   ```

---

## 3. Buat Telegram Bot (`@BotFather`)

1. Buka Telegram, cari `@BotFather`, lalu kirim `/newbot`.
2. Ikuti instruksi nama & username bot (akhiran `bot`, misal `keluarga_budget_hub_bot`).
3. Salin token yang diberikan ke `TELEGRAM_BOT_TOKEN` di `.env`.
4. Jalankan `npm run dev:api`, lalu kirim `/start` ke bot Anda. Bot akan menampilkan **Telegram User ID** Anda.
5. Masukkan Telegram User ID Anda & pasangan ke `TELEGRAM_ALLOWED_USER_IDS` di `.env` (dipisahkan koma) agar bot hanya bisa diakses oleh keluarga.

---

## 4. Gemini API Key (AI Pembaca Struk)

1. Buka [Google AI Studio](https://aistudio.google.com/apikey) dan klik **Create API Key**.
2. Salin key tersebut ke `GEMINI_API_KEY` di `.env`.
