# Budget-Hub Family

Aplikasi keuangan pribadi & keluarga (**Android & iOS**) berbasis **Offline-First SQLite** dengan kolaborasi keluarga melalui **Google Sheets & Google Drive**, ekstraksi struk **Gemini Flash-Lite (BYOK)**, serta dukungan komplementer **Backend API & Telegram Bot**.

## Arsitektur Hybrid Monorepo

- `apps/mobile` — Aplikasi Mobile **Standalone & Offline-First** (React Native + Expo + TypeScript + SQLite v2, schema v7):
  - Multi-workspace: **Personal** (wajib, terisolasi lokal), **Family** (wajib, tersinkron via Google Sheets), serta **Business / Ruang Usaha** dinamis (dapat dibuat/diarsipkan dengan spreadsheet terpisah & direktori tersinkron via Family).
  - Manajemen Akun (Kas, Bank, E-Wallet), Transaksi (`Income`, `Expense`, `Transfer`), Budget Bulanan, Target Tabungan, dan Laporan.
  - Google OAuth 2.0 + PKCE native, Encrypted Drive Backup + Recovery Point, Append-only `ChangeLog` Sync + Conflict Review, dan Gemini OCR Draft-First.
  - Fitur **Panduan** (kalkulator alokasi & 5 aturan emas keuangan keluarga) tetap dipertahankan; fitur *Revisi Semester (S2)* berstatus **Deprecated** (hanya arsip baca-saja untuk data lama).
- `apps/api` — Backend REST API opsional (Hono + TypeScript) & **Telegram Bot** (grammY) untuk pencatatan struk/chat keluarga 24/7 via grup/chat Telegram.
- `packages/shared` — Shared TypeScript types, skema Zod, template panduan finansial, kalkulasi domain, dan konstanta tab Google Sheets.
- `docs/` — Dokumentasi teknis:
  - [docs/architecture.md](docs/architecture.md) — Arsitektur hybrid (Mobile Standalone + Optional API/Telegram Bot).
  - [docs/data-model.md](docs/data-model.md) — Model data SQLite v2 (Multi-Workspace, Accounts, Integer Money, Migrations).
  - [docs/sync-protocol.md](docs/sync-protocol.md) — Protokol sinkronisasi offline, append-only `ChangeLog`, & resolusi konflik.
  - [docs/security-privacy.md](docs/security-privacy.md) — Model ancaman, SecureStore, BYOK disclosure, & enkripsi backup.
  - [docs/sheets-schema.md](docs/sheets-schema.md) — Skema Google Sheets (v2 Family Sync & v1 Legacy/Telegram Bot) + Google Drive.
  - [docs/open-decisions.md](docs/open-decisions.md) — Catatan keputusan arsitektur, validasi teknis, dan risiko.
  - [docs/api-contract.md](docs/api-contract.md) & [docs/telegram-commands.md](docs/telegram-commands.md) — Kontrak REST API & perintah Telegram Bot.
  - [docs/family-budget-best-practices.md](docs/family-budget-best-practices.md), [docs/setup-guide.md](docs/setup-guide.md), [docs/deployment-guide.md](docs/deployment-guide.md).

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Build shared package & jalankan verifikasi:
   ```bash
   npm run build:shared
   npm run typecheck
   npm test
   ```
3. Jalankan aplikasi mobile (mode Standalone bekerja langsung tanpa server):
   ```bash
   npm run dev:mobile
   ```
4. *(Opsional)* Jalankan backend API + Telegram Bot (salin `.env.example` → `.env` terlebih dahulu):
   ```bash
   npm run setup:sheets
   npm run dev:api
   ```
