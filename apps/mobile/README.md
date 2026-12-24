# Budget Hub Family — Mobile App (`apps/mobile`)

Aplikasi mobile **local-first & standalone** (React Native + Expo) untuk manajemen keuangan **Pribadi**, **Keluarga**, dan **Ruang Usaha** di Android & iOS (bilingual Bahasa Indonesia / English).

## Identitas & Tema Brand
- **Nama Aplikasi**: `Budget Hub Family` (`package` / `bundleIdentifier`: `com.family.budgethub`, scheme: `budgethub`, `com.family.budgethub`)
- **Palet Warna (`src/theme/colors.ts`)**:
  - Primary: `#0B4F9C`
  - Secondary / Success: `#22C55E`
  - Accent: `#F59E0B`
  - Surface: `#EFF6FF` | Background: `#F8FAFC`
  - Text: `#0A2540` | Muted: `#64748B` | Border: `#E2E8F0` | Danger: `#DC2626`
- **Tipografi**: `Inter` (`@expo-google-fonts/inter` — Regular, Medium, SemiBold, Bold)
- **Aset Native**:
  - `assets/brand/` — Logo SVG/PNG, `app-icon-1024.png`, `adaptive-icon-foreground.png`, `favicon-192.png`
  - `assets/bootsplash/` — Aset `react-native-bootsplash` untuk Android & iOS EAS prebuild
  - `assets/icons/` & `assets/splash/` — Ikon fitur SVG & master splash screen

## Fitur & Arsitektur Utama
- **Database Lokal SQLite v2 (`src/db/migrations.ts`, `user_version = 8`)**: Integer rupiah, `PRAGMA foreign_keys = ON`, multi-workspace (`personal`, `family`, `business`), target tabungan (`savings_goals`), piutang/hutang usaha (`business_invoices`), tutup kasir harian (`business_cash_closes`), serta antrean sinkronisasi (`sync_queue_v2`) dan resolusi konflik (`sync_conflicts`).
- **Navigasi Utama (`App.tsx`)**: 5 tab (`Home`, `Budget`, `Activity`, `Reports`, `Family`) + Global Quick Actions (`Expense`, `Income`, `Transfer`, `Scan Struk`) + akses cepat `Panduan` (`BestPracticeScreen`) & `Settings`.
- **Integrasi Standalone (`src/services/`)**:
  - **Google OAuth 2.0 PKCE** (`googleAuthMobile.ts`, redirect URI `com.family.budgethub:/oauthredirect`)
  - **Google Sheets v2 & Drive** (`familySheetsV2Client.ts`, `googleSheetsClient.ts`, `googleDriveClient.ts`)
  - **BYOK Gemini OCR** (`geminiReceiptMobile.ts`, default `gemini-3.5-flash-lite` dengan auto-fallback & input model kustom)
  - **Keamanan & Backup Terenkripsi** (`integrationConfig.ts` via `expo-secure-store`, `cryptoBackup.ts` Encrypt-then-MAC)

## Menjalankan & Build
```bash
# Development server (dari root monorepo)
npm run dev:mobile

# Typecheck & unit test mobile
npm --workspace=@budget-hub/mobile run typecheck
npm --workspace=@budget-hub/mobile run test

# Build Android APK via EAS (preview / production)
cd apps/mobile
eas build -p android --profile production
```
