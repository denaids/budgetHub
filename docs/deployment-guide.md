# Panduan Deployment & Build Android / iOS — Budget-Hub

---

## 1. Deploy Backend API & Telegram Bot (24/7)

Backend (`apps/api`) dapat di-deploy menggunakan Docker ([apps/api/Dockerfile](file:///d:/DATA/Projects/budget-hub/apps/api/Dockerfile)) ke **Railway**, **Render**, atau **Google Cloud Run**.

### Environment Variables Production
Pastikan seluruh variabel di `.env.example` terpasang di platform hosting, dengan penyesuaian mode Webhook Telegram:
```env
NODE_ENV=production
PORT=4000
TELEGRAM_BOT_MODE=webhook
TELEGRAM_WEBHOOK_SECRET=string_acak_panjang_tanpa_spasi
```

### Daftarkan Webhook Telegram
Setelah server online (misal `https://budget-hub-api.up.railway.app`), panggil API Telegram sekali lewat browser atau `curl`:
```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://budget-hub-api.up.railway.app/webhook/telegram","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
```

---

## 2. Build Aplikasi Mobile Android & iOS (Expo EAS)

Karena menggunakan **Expo EAS Build**, Anda dapat membangun file `.apk` (Android) maupun `.ipa` (iOS) langsung dari Windows tanpa memerlukan Mac.

### Langkah Build
1. Install EAS CLI & login:
   ```bash
   npm install -g eas-cli
   eas login
   ```
2. Set URL backend production di `apps/mobile/.env` (atau EAS Secrets):
   ```env
   EXPO_PUBLIC_API_URL=https://budget-hub-api.up.railway.app
   EXPO_PUBLIC_API_SECRET=<APP_API_SECRET_SAMA_DENGAN_BACKEND>
   ```
3. Build **Android APK** (siap install langsung di HP keluarga):
   ```bash
   cd apps/mobile
   eas build -p android --profile preview
   ```
4. Build **iOS (.ipa)** (membutuhkan Apple Developer Account untuk instalasi/TestFlight):
   ```bash
   cd apps/mobile
   eas build -p ios --profile production
   ```
