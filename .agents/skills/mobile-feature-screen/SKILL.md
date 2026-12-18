---
name: mobile-feature-screen
description: Prosedur standar membuat atau memperbarui layar di aplikasi mobile Android/iOS React Native Expo (apps/mobile).
---

# Skill: Pengembangan Layar Mobile App (Budget-Hub)

Gunakan skill ini saat membangun fitur UI baru di `apps/mobile` (Monitoring, Realisasi, Perencanaan, Revisi Semester).

## Checklist Implementasi

1. **Gunakan Tipe Shared**:
   - Impor tipe response/request dari `@budget-hub/shared` agar selaras dengan backend.
2. **Offline-First SQLite & Sinkronisasi**:
   - Baca data dari SQLite lokal (`apps/mobile/src/db/`) terlebih dahulu agar layar langsung terbuka tanpa menunggu jaringan.
   - Tulis perubahan ke SQLite dengan `sync_status = 'PENDING_SYNC'` + `sync_queue` (lihat `syncService.ts`), lalu panggil sinkronisasi ke backend via `apiFetch()` di `apps/mobile/src/lib/api.ts`.
   - Tampilkan indikator `sync_status` pada daftar transaksi/rencana serta tombol *Sinkronkan* untuk retry item `SYNC_FAILED`.
   - Jangan pernah memanggil Google Sheets/Drive atau Gemini langsung dari mobile.
3. **Konsistensi UI Keuangan Keluarga**:
   - Indikator warna serapan budget:
     - `SAFE` (`< 75%`): Hijau (`#16A34A`)
     - `WARNING` (`75%–95%`): Kuning/Amber (`#D97706`)
     - `OVER` (`> 95%`): Merah (`#DC2626`)
   - Sediakan state `loading`, `empty`, dan `error` dengan tombol muat ulang.
   - Gunakan `SafeAreaView` dan layout responsif untuk Android & iOS.
4. **Input Nominal & Upload Struk**:
   - Gunakan `keyboardType="numeric"` untuk semua field uang.
   - Untuk upload evident dari mobile, gunakan `expo-image-picker` dan kirim sebagai `multipart/form-data` ke backend `POST /api/transactions`.
