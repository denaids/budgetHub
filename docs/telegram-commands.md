# Spesifikasi Interaksi Telegram Bot — Budget-Hub

Telegram Bot dirancang agar anggota keluarga dapat mencatat pengeluaran dalam hitungan detik tanpa perlu membuka aplikasi mobile.

---

## 1. Keamanan Akses (Whitelist Gabungan)

- Bot memverifikasi `ctx.from.id` terhadap gabungan:
  1. `TELEGRAM_ALLOWED_USER_IDS` di `.env`, dan
  2. Kolom `telegram_user_id` pada baris aktif (`is_active = TRUE`) di tab `master_users` Google Sheets.
- Jika cocok dengan `master_users`, nama pencatat (`recorded_by`) otomatis menggunakan `master_users.name` (misal: `Ayah`, `Ibu`).
- Pesan dari pengguna yang tidak terdaftar ditolak otomatis sambil menampilkan ID Telegram pengguna tersebut agar mudah didaftarkan admin keluarga.
- **Tips Keluarga**: Bot dapat dimasukkan ke grup khusus *"Keuangan Keluarga"* (matikan *Group Privacy* di `@BotFather` jika ingin bot membaca foto/pesan tanpa reply).

---

## 2. Daftar Perintah (Commands)

| Command | Format | Fungsi | Status |
| :--- | :--- | :--- | :--- |
| `/start` / `/help` | `/start` atau `/help` | Menampilkan panduan singkat, daftar perintah, & Telegram User ID | Tersedia |
| `/catat` | `/catat <nominal> <kategori> <keterangan>` | Catat transaksi cepat tanpa foto struk (mendukung `rb`, `k`, `jt`) | Tersedia |
| `/saldo` | `/saldo [kategori]` | Cek sisa budget, progress bar, & status (`🟢`/`🟡`/`🔴`) bulan berjalan | Tersedia |
| `/rekap` | `/rekap [hari\|minggu\|bulan]` | Ringkasan realisasi pengeluaran per kategori & per anggota keluarga | Tersedia |
| `/kategori` | `/kategori` | Menampilkan daftar pos anggaran aktif beserta ID kategorinya | Tersedia |
| `/batal` | `/batal` | Menghapus transaksi terakhir yang dicatat oleh user dengan konfirmasi inline | Tersedia |

### Contoh Penggunaan `/catat`
Bot mendukung format nominal natural bahasa Indonesia (`75000`, `75.000`, `75rb`, `75k`, `1.5jt`, `1,5jt`):
```text
/catat 75rb makan Bakso dan es teh keluarga
/catat 150000 bbm Pertamax mobil
/catat 1.5jt spp Uang sekolah bulan Desember
```

---

## 3. Alur Upload Foto Struk Otomatis

1. Pengguna mengirim **foto struk belanja** atau **screenshot bukti transfer / QRIS**.
   - Pengguna boleh menambahkan *caption* opsional (misal: `belanja bulanan` atau `obat anak`) untuk membantu AI memilih kategori lebih akurat.
2. Bot membalas: `🔍 Membaca struk belanja dengan AI...`
3. Gemini 3.5 Flash-Lite (default `GEMINI_MODEL=gemini-3.5-flash-lite`) mengekstrak data menjadi pratinjau (data sementara berlaku 15 menit):
   ```text
   🧾 Hasil Pembacaan Struk
   • Tanggal: 2026-12-17
   • Toko: Indomaret
   • Total: Rp 125.000
   • Kategori: Belanja Harian & Dapur
   • Pembayaran: QRIS
   • Catatan: Beras 5kg, minyak goreng, telur

   Simpan transaksi ini?
   [ ✅ Simpan ] [ 📂 Ganti Kategori ]
   [ ❌ Batal ]
   ```
4. Jika tebakan kategori AI belum tepat, pengguna bisa menekan **`[ 📂 Ganti Kategori ]`** untuk memilih pos anggaran dari daftar kategori aktif sebelum menyimpan.
5. Saat pengguna klik **`[ ✅ Simpan ]`**:
   - Foto diunggah ke Google Drive (`Budget-Hub-Evident/2026/12-Desember/...`).
   - Data ditulis ke tab `transactions` Google Sheets dengan `source = TELEGRAM_PHOTO` melalui mekanisme anti-duplikasi (`createTransactionIdempotent`).
   - Bot membalas konfirmasi berisi ID transaksi, tautan Google Drive, dan **peringatan budget otomatis** jika serapan kategori tersebut menyentuh:
     - 🟡 **Waspada Budget** (`75% – 95%`)
     - 🔴 **PERINGATAN BUDGET** (`> 95%`)
