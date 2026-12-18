export interface AllocationBucket {
  id: string;
  label: string;
  percentage: number;
  mapped_groups: string[];
  guidance: string;
}

export interface BudgetBestPracticeTemplate {
  id: string;
  name: string;
  subtitle: string;
  recommended_for: string;
  buckets: AllocationBucket[];
}

export interface FinancialHealthRule {
  id: string;
  title: string;
  target: string;
  description: string;
}

export interface CalculatedAllocationItem {
  id: string;
  label: string;
  percentage: number;
  amount: number;
  mapped_groups: string[];
  guidance: string;
}

export const FAMILY_BUDGET_TEMPLATES: BudgetBestPracticeTemplate[] = [
  {
    id: "id-40-30-20-10",
    name: "40 / 30 / 20 / 10 (Keluarga Indonesia)",
    subtitle: "Paling seimbang untuk keluarga dengan cicilan & kewajiban sosial",
    recommended_for: "Keluarga dengan KPR/cicilan kendaraan, tanggungan anak, serta alokasi zakat/orang tua.",
    buckets: [
      {
        id: "needs",
        label: "Kebutuhan Pokok & Rutin",
        percentage: 40,
        mapped_groups: ["Kebutuhan Pokok", "Transportasi", "Kesehatan"],
        guidance: "Belanja dapur, listrik/air/internet, BBM, obat & BPJS.",
      },
      {
        id: "debt",
        label: "Cicilan & Kewajiban (Maks 30%)",
        percentage: 30,
        mapped_groups: ["Cicilan & Kewajiban", "Pendidikan"],
        guidance: "Total cicilan rumah/kendaraan sebaiknya tidak melebihi 30% penghasilan bersih.",
      },
      {
        id: "saving",
        label: "Tabungan, Dana Darurat & Investasi",
        percentage: 20,
        mapped_groups: ["Tabungan & Investasi"],
        guidance: "Sisihkan di awal gajian (pay yourself first) untuk dana darurat & masa depan anak.",
      },
      {
        id: "social_life",
        label: "Sosial, Ibadah & Lifestyle",
        percentage: 10,
        mapped_groups: ["Sosial & Ibadah", "Lifestyle & Keluarga"],
        guidance: "Zakat, sedekah, orang tua, serta rekreasi keluarga tanpa rasa bersalah.",
      },
    ],
  },
  {
    id: "classic-50-30-20",
    name: "50 / 30 / 20 (Klasik Bebas Cicilan)",
    subtitle: "Sederhana dan fleksibel untuk keluarga tanpa cicilan besar",
    recommended_for: "Keluarga muda atau rumah tangga yang sudah bebas cicilan konsumtif.",
    buckets: [
      {
        id: "needs",
        label: "Kebutuhan Pokok & Pendidikan",
        percentage: 50,
        mapped_groups: ["Kebutuhan Pokok", "Transportasi", "Pendidikan", "Kesehatan"],
        guidance: "Seluruh biaya hidup wajib bulanan agar rumah tangga berjalan tenang.",
      },
      {
        id: "wants",
        label: "Lifestyle, Sosial & Fleksibel",
        percentage: 30,
        mapped_groups: ["Lifestyle & Keluarga", "Sosial & Ibadah"],
        guidance: "Makan di luar, liburan, hobi, dan berbagi ke keluarga besar.",
      },
      {
        id: "saving",
        label: "Tabungan & Investasi",
        percentage: 20,
        mapped_groups: ["Tabungan & Investasi"],
        guidance: "Dana darurat, dana pendidikan jangka panjang, dan dana pensiun.",
      },
    ],
  },
  {
    id: "tight-60-20-20",
    name: "60 / 20 / 20 (Fokus Stabilitas)",
    subtitle: "Saat biaya pokok & pendidikan sedang tinggi",
    recommended_for: "Masa transisi (anak masuk sekolah baru, cicilan awal, atau single-income family).",
    buckets: [
      {
        id: "essentials",
        label: "Biaya Hidup, Cicilan & Pendidikan",
        percentage: 60,
        mapped_groups: ["Kebutuhan Pokok", "Cicilan & Kewajiban", "Pendidikan", "Transportasi", "Kesehatan"],
        guidance: "Prioritaskan kebutuhan esensial dan kurangi pos impulsif sementara.",
      },
      {
        id: "saving",
        label: "Dana Darurat & Proteksi",
        percentage: 20,
        mapped_groups: ["Tabungan & Investasi"],
        guidance: "Jaga konsistensi menabung minimal 20% agar ketahanan keluarga tetap aman.",
      },
      {
        id: "flexible",
        label: "Sosial & Hiburan Terukur",
        percentage: 20,
        mapped_groups: ["Sosial & Ibadah", "Lifestyle & Keluarga"],
        guidance: "Tetap sediakan ruang rekreasi sederhana agar seluruh anggota keluarga tidak jenuh.",
      },
    ],
  },
];

export const FAMILY_FINANCIAL_HEALTH_RULES: FinancialHealthRule[] = [
  {
    id: "emergency-fund",
    title: "Dana Darurat Keluarga",
    target: "6x – 12x Pengeluaran Bulanan",
    description:
      "Minimal 6x pengeluaran bulanan (pasangan tanpa anak) atau 9–12x pengeluaran bulanan (memiliki anak). Simpan di instrumen likuid terpisah dari rekening belanja.",
  },
  {
    id: "debt-ratio",
    title: "Batas Aman Cicilan (DSR)",
    target: "≤ 30% Penghasilan Bersih",
    description:
      "Total seluruh cicilan (KPR, kendaraan, kartu kredit) tidak boleh melebihi 30% penghasilan agar arus kas bulanan tidak tercekik.",
  },
  {
    id: "saving-ratio",
    title: "Rasio Tabungan & Investasi",
    target: "≥ 20% Penghasilan Bersih",
    description:
      "Terapkan prinsip 'sisihkan di awal, bukan sisanya di akhir bulan' segera setelah menerima gaji.",
  },
  {
    id: "semester-review",
    title: "Evaluasi & Revisi Semester",
    target: "Setiap Bulan Juni / Juli",
    description:
      "Bandingkan realisasi Semester 1 dengan rencana awal. Lakukan realokasi antar pos untuk Semester 2 tanpa menghapus baseline awal agar histori tetap akurat.",
  },
  {
    id: "transparency",
    title: "Transparansi Pasangan",
    target: "1 Grup Telegram + 1 Dashboard",
    description:
      "Catat realisasi harian via foto struk di Grup Telegram keluarga agar suami & istri memiliki visibilitas yang sama secara real-time.",
  },
];

export function calculateBudgetAllocation(
  monthlyIncome: number,
  templateId: string
): CalculatedAllocationItem[] {
  const safeIncome = Number.isFinite(monthlyIncome) && monthlyIncome > 0 ? monthlyIncome : 0;
  const template =
    FAMILY_BUDGET_TEMPLATES.find((t) => t.id === templateId) ?? FAMILY_BUDGET_TEMPLATES[0];

  return template.buckets.map((bucket) => ({
    id: bucket.id,
    label: bucket.label,
    percentage: bucket.percentage,
    amount: Math.round((safeIncome * bucket.percentage) / 100),
    mapped_groups: bucket.mapped_groups,
    guidance: bucket.guidance,
  }));
}
