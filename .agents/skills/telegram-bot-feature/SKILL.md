---
name: telegram-bot-feature
description: Prosedur standar menambah command atau alur interaksi baru pada Telegram Bot Budget-Hub (apps/api/src/bot/telegramBot.ts).
---

# Skill: Pengembangan Fitur Telegram Bot (Budget-Hub)

Gunakan skill ini saat menambahkan command (`/saldo`, `/rekap`, `/batal`, dll.) atau handler pesan/callback baru di Telegram Bot.

## Checklist Implementasi

1. **Keamanan & Whitelist**:
   - Pastikan handler berada di bawah middleware whitelist `TELEGRAM_ALLOWED_USER_IDS` di `apps/api/src/bot/telegramBot.ts`.
   - Cek `isGoogleConfigured()` sebelum mengakses Sheets/Drive agar pesan error ramah pengguna.
2. **UX Bahasa Indonesia & Format Rupiah**:
   - Format seluruh nominal dengan `amount.toLocaleString("id-ID")` (contoh: `Rp 125.000`).
   - Gunakan tombol inline (`InlineKeyboard`) untuk aksi yang menulis/menghapus data.
   - Berikan feedback cepat (misal `🔍 Memproses...`) jika proses memanggil Google API atau Gemini AI.
3. **Dual-Mode Compatibility**:
   - Jangan menulis kode yang hanya jalan di polling; pastikan seluruh handler kompatibel dengan mode `webhook`.
4. **Dokumentasi & Verifikasi**:
   - Perbarui daftar perintah di `docs/telegram-commands.md`.
   - Jalankan `npm run build:api` untuk memastikan tidak ada error TypeScript.
