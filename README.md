# Budget-Hub Family (Keuangan Pribadi, Keluarga & Ruang Usaha)

Aplikasi mobile **local-first & standalone** (**Android & iOS**) untuk pencatatan, penganggaran, target tabungan, dan kolaborasi keuangan keluarga serta ruang usaha:
**SQLite v2 Lokal (SSoT) → Multi-Workspace (`Pribadi`, `Keluarga`, `Ruang Usaha`) → Sinkronisasi Google Sheets v2 (`ChangeLog`) → Backup Terenkripsi & Bukti Struk di Google Drive → AI Scan Struk BYOK Gemini (`gemini-3.5-flash-lite`)**, dengan dukungan opsional **Backend REST API & Telegram Bot**.

## Struktur Monorepo

- `apps/mobile` — Aplikasi Mobile React Native + Expo (Android & iOS, standalone-capable, SQLite v2 `user_version = 8`, Google OAuth PKCE, BYOK Gemini OCR, tema **Budget Hub Family**).
- `apps/api` — Backend REST API opsional (Hono + TypeScript), Telegram Bot (grammY), AI Receipt Parser (Gemini `gemini-3.5-flash-lite`), integrasi Google Sheets v1 & Google Drive.
- `packages/shared` — Shared TypeScript types, validasi Zod, fungsi domain keuangan murni (`familyDomain.ts`, `workspaceDomain.ts`), panduan best practice, dan definisi skema Google Sheets.
- `docs/` — Dokumentasi teknis lengkap:
  - `docs/architecture.md` — Arsitektur local-first dual-mode, invarian domain keuangan, SQLite v2, keamanan, dan protokol sinkronisasi `ChangeLog`.
  - `docs/sheets-schema.md` — Skema Google Sheets v2 (11 tab + 3 tab Akuntansi Ruang Usaha), skema Backend/Telegram v1, dan struktur folder Google Drive.
  - `docs/api-contract.md` — Kontrak REST API opsional (`apps/api`).
  - `docs/telegram-commands.md` — Spesifikasi perintah & alur upload foto struk Telegram Bot.
  - `docs/family-budget-best-practices.md` — Panduan best practice alokasi & kesehatan keuangan keluarga.
  - `docs/setup-guide.md` — Panduan setup Mobile Standalone (Google OAuth PKCE & BYOK Gemini) dan setup opsional Backend + Telegram Bot.
  - `docs/deployment-guide.md` — Panduan build Android APK / iOS IPA via Expo EAS & deploy opsional backend 24/7 (Docker + Webhook).
- `AGENTS.md` & `.agents/` — Pedoman, aturan domain keuangan, & workspace skills untuk AI coding agent (`AGENTS.md`, `apps/api/AGENTS.md`, `apps/mobile/AGENTS.md`).

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Jalankan Aplikasi Mobile (Standalone — Tanpa Server Backend)
```bash
npm run dev:mobile
```
Scan QR via Expo Go atau jalankan Development Build di Android/iOS. Konfigurasi Google OAuth Client ID, Google Sheets/Drive, dan BYOK Gemini API Key dapat diisi langsung melalui menu **Pengaturan** di dalam aplikasi (lihat `docs/setup-guide.md`).

### 3. (Opsional) Jalankan Backend API & Telegram Bot
1. Salin `.env.example` menjadi `.env` lalu lengkapi kredensial Service Account, Telegram Bot, dan Gemini API Key (lihat `docs/setup-guide.md`).
2. Inisialisasi tab, header, dan kategori default Google Sheets v1 secara otomatis:
   ```bash
   npm run setup:sheets
   ```
3. Jalankan backend API + Telegram Bot (mode polling lokal):
   ```bash
   npm run dev:api
   ```

## Verifikasi Build & Pengujian

```bash
npm run build:shared && npm run build:api && npm run typecheck && npm test
```
