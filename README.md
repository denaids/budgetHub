# Budget-Hub (Keuangan Keluarga)

Aplikasi mobile (**Android & iOS**) untuk monitoring realisasi anggaran keluarga secara end-to-end:
**Perencanaan → Revisi Semester → Realisasi (Mobile & Telegram Bot) → Evident Struk di Google Drive → Database Google Sheets**.

## Struktur Monorepo

- `apps/api` — Backend REST API (Hono + TypeScript), Telegram Bot (grammY), AI Receipt Parser (Gemini 2.5 Flash), integrasi Google Sheets & Google Drive.
- `apps/mobile` — Aplikasi Mobile React Native + Expo (Android & iOS).
- `packages/shared` — Shared TypeScript types, validasi Zod, dan definisi struktur tab Google Sheets.
- `docs/` — Dokumentasi teknis lengkap:
  - `docs/architecture.md` — Arsitektur sistem, alur data, keamanan, dan caching.
  - `docs/sheets-schema.md` — Skema 6 tab Google Sheets & struktur folder Google Drive.
  - `docs/api-contract.md` — Kontrak REST API (Monitoring, Planning, Revisi Semester, Transaksi).
  - `docs/telegram-commands.md` — Spesifikasi perintah & alur upload foto struk Telegram Bot.
  - `docs/family-budget-best-practices.md` — Panduan best practice alokasi & kesehatan keuangan keluarga.
  - `docs/setup-guide.md` — Panduan setup Google Cloud, Google Sheets, Google Drive, Telegram Bot, dan Gemini API.
  - `docs/deployment-guide.md` — Panduan deploy backend 24/7 (Docker + Webhook) & build Android/iOS via Expo EAS.
- `AGENTS.md` & `.agents/skills/` — Pedoman & workspace skills untuk AI coding agent (`AGENTS.md`, `apps/api/AGENTS.md`, `apps/mobile/AGENTS.md`).

## Quick Start

1. Salin `.env.example` menjadi `.env` lalu lengkapi kredensial (lihat `docs/setup-guide.md`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Inisialisasi tab, header, dan kategori default di Google Sheets Anda secara otomatis:
   ```bash
   npm run setup:sheets
   ```
4. Jalankan backend API + Telegram Bot (mode polling lokal):
   ```bash
   npm run dev:api
   ```
5. Jalankan aplikasi mobile (scan QR via Expo Go di Android/iOS):
   ```bash
   npm run dev:mobile
   ```
