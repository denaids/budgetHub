export const translations = {
  id: {
    appName: 'Budget Hub Family', greeting: 'Halo', totalBudget: 'Total Anggaran Bulan Ini',
    expenses: 'Pengeluaran', budget: 'Anggaran', reports: 'Laporan', family: 'Keluarga',
    savingsGoal: 'Target Tabungan', transactions: 'Transaksi', settings: 'Pengaturan',
    tagline: 'Plan. Track. Grow.',
  },
  en: {
    appName: 'Budget Hub Family', greeting: 'Hello', totalBudget: 'Total Monthly Budget',
    expenses: 'Expenses', budget: 'Budget', reports: 'Reports', family: 'Family',
    savingsGoal: 'Savings Goal', transactions: 'Transactions', settings: 'Settings',
    tagline: 'Plan. Track. Grow.',
  },
} as const;
export type Language = keyof typeof translations;
