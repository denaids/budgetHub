# Panduan Best Practice Budget Keluarga — Budget-Hub

Panduan ini menjadi referensi standar di dalam fitur **Panduan** aplikasi mobile Budget-Hub (`packages/shared/src/bestPractices.ts` & `apps/mobile/src/screens/BestPracticeScreen.tsx`) agar keluarga dapat menyusun, memantau, dan merevisi anggaran secara sehat dan terukur.

---

## 1. Template Alokasi Anggaran Keluarga

| Metode | Komposisi | Paling Cocok Untuk |
| :--- | :--- | :--- |
| **40 / 30 / 20 / 10 (Keluarga Indonesia)** | 40% Kebutuhan Pokok, 30% Cicilan & Pendidikan, 20% Tabungan/Investasi, 10% Sosial/Zakat & Lifestyle | Keluarga dengan KPR/cicilan, anak sekolah, dan kewajiban sosial/orang tua |
| **50 / 30 / 20 (Klasik)** | 50% Kebutuhan Pokok & Pendidikan, 30% Lifestyle & Sosial, 20% Tabungan/Investasi | Keluarga tanpa cicilan besar |
| **60 / 20 / 20 (Stabilitas)** | 60% Biaya Hidup/Cicilan/Pendidikan, 20% Dana Darurat & Proteksi, 20% Fleksibel & Sosial | Masa transisi biaya tinggi / *single-income family* |

---

## 2. Lima Aturan Emas Kesehatan Keuangan Keluarga

1. **Dana Darurat (6x – 12x Pengeluaran Bulanan)**:
   - 6x pengeluaran bulanan untuk pasangan tanpa anak.
   - 9x – 12x pengeluaran bulanan untuk keluarga dengan anak.
2. **Batas Aman Cicilan / Debt Service Ratio (≤ 30%)**:
   - Total seluruh cicilan rumah, kendaraan, dan kartu kredit tidak melebihi 30% penghasilan bersih.
3. **Rasio Tabungan & Investasi (≥ 20%)**:
   - Sisihkan di awal gajian (*pay yourself first*), bukan menyisakan di akhir bulan.
4. **Evaluasi Bulanan & Penyesuaian Berkala**:
   - Pantau indikator warna di dashboard (`< 75%` Hijau, `75–95%` Kuning, `> 95%` Merah) pada tab **Budget** dan **Reports**.
   - Lakukan evaluasi berkala setiap bulan atau pertengahan tahun (Juni / Juli) dengan menyesuaikan target bulanan di periode berikutnya *(catatan: fitur legacy **Revisi Semester** kini bersifat arsip read-only di aplikasi mobile tanpa menghapus `initial_amount` pada data lama)*.
5. **Transparansi Suami & Istri**:
   - Gunakan sinkronisasi **Workspace Keluarga (Google Sheets v2)** dan/atau Grup Telegram Keluarga (opsional) agar pasangan memiliki visibilitas realisasi yang sama secara real-time, sambil tetap menjaga privasi **Workspace Pribadi** masing-masing.
