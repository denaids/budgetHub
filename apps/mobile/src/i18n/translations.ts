export const translations = {
  id: {
    appName: 'budgetHub Family', greeting: 'Halo', totalBudget: 'Total Anggaran Bulan Ini',
    expenses: 'Pengeluaran', budget: 'Anggaran', reports: 'Laporan', family: 'Keluarga',
    savingsGoal: 'Target Tabungan', transactions: 'Transaksi', settings: 'Pengaturan',
    tagline: 'Kelola keuangan bersama, capai tujuan bersama',
  },
  en: {
    appName: 'budgetHub Family', greeting: 'Hello', totalBudget: 'Total Monthly Budget',
    expenses: 'Expenses', budget: 'Budget', reports: 'Reports', family: 'Family',
    savingsGoal: 'Savings Goal', transactions: 'Transactions', settings: 'Settings',
    tagline: 'Manage money together, achieve goals together',
  },
} as const;
export type Language = keyof typeof translations;
