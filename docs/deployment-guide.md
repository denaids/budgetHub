# Panduan Deployment & Build Android / iOS — Budget-Hub

---

## 1. Build Aplikasi Mobile Android & iOS (Expo EAS)

Aplikasi mobile (`apps/mobile`) bersifat **standalone-capable**, sehingga Anda dapat langsung membangun dan memasang APK/IPA di HP keluarga tanpa harus men-deploy server backend terlebih dahulu.

### Prasyarat & Persiapan
1. Install EAS CLI & login:
   ```bash
   npm install -g eas-cli
   eas login
   ```
2. Aset native **`react-native-bootsplash`** (`apps/mobile/assets/bootsplash/android` & `ios`) dan konfigurasi ikon brand (`apps/mobile/assets/brand/`) sudah disertakan di repositori untuk proses EAS prebuild.
3. *(Opsional)* Set konfigurasi default di `apps/mobile/.env` atau **EAS Secrets**:
   - Untuk **Mode Standalone** (dapat juga diisi langsung di layar Pengaturan aplikasi tanpa rebuild):
     ```env
     EXPO_PUBLIC_GOOGLE_CLIENT_ID=<ANDROID_OR_IOS_OAUTH_CLIENT_ID>
     EXPO_PUBLIC_GOOGLE_SHEET_ID=<OPTIONAL_DEFAULT_SHEET_ID>
     EXPO_PUBLIC_GOOGLE_DRIVE_FOLDER_ID=<OPTIONAL_DEFAULT_DRIVE_FOLDER_ID>
     ```
   - Untuk **Mode Backend Opsional**:
     ```env
     EXPO_PUBLIC_API_URL=https://budget-hub-api.up.railway.app
     EXPO_PUBLIC_API_SECRET=<APP_API_SECRET_SAMA_DENGAN_BACKEND>
     ```

### Profil Build (`apps/mobile/eas.json`)
Baik profil `preview` maupun `production` dikonfigurasi menghasilkan file **Android `.apk`** (`"buildType": "apk"`) agar mudah diinstal langsung di perangkat keluarga:

- **Build Android APK (Preview / Internal)**:
  ```bash
  cd apps/mobile
  eas build -p android --profile preview
  ```
- **Build Android APK (Production, auto-increment version)**:
  ```bash
  cd apps/mobile
  eas build -p android --profile production
  ```
- **Build iOS (`.ipa`, membutuhkan Apple Developer Account untuk instalasi/TestFlight)**:
  ```bash
  cd apps/mobile
  eas build -p ios --profile production
  ```

> **Catatan OAuth Android**: Setelah build pertama dengan EAS keystore, ambil sidik jari **SHA-1** dari kredensial EAS (`eas credentials -p android`) lalu daftarkan pada Android OAuth Client ID di Google Cloud Console dengan package `com.family.budgethub` dan redirect URI `com.family.budgethub:/oauthredirect`.

---

## 2. Deploy Backend API & Telegram Bot (Opsional, 24/7)

Langkah ini **hanya diperlukan** jika keluarga menggunakan **Telegram Bot** atau menjalankan mobile dalam `mode: "backend"`.

Backend (`apps/api`) dapat di-deploy menggunakan Docker ([apps/api/Dockerfile](../apps/api/Dockerfile)) ke **Railway**, **Render**, atau **Google Cloud Run**.

### Environment Variables Production
Pastikan seluruh variabel di `.env.example` terpasang di platform hosting, dengan penyesuaian mode Webhook Telegram:
```env
NODE_ENV=production
PORT=4000
TELEGRAM_BOT_MODE=webhook
TELEGRAM_WEBHOOK_SECRET=string_acak_panjang_tanpa_spasi
GEMINI_MODEL=gemini-3.5-flash-lite
```

### Daftarkan Webhook Telegram
Setelah server online (misal `https://budget-hub-api.up.railway.app`), panggil API Telegram sekali lewat browser atau `curl`:
```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://budget-hub-api.up.railway.app/webhook/telegram","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
```
