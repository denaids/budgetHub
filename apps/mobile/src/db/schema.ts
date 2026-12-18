/**
 * Skema SQLite Lokal untuk Budget-Hub Mobile (Offline-First).
 * Setiap tabel utama menyimpan kolom `sync_status` ('SYNCED' | 'PENDING_SYNC' | 'SYNC_FAILED' | 'CONFLICT')
 * agar data tetap dapat dibaca/ditulis saat offline dan disinkronkan otomatis ke Google Sheets & Drive.
 */
export const SQLITE_SCHEMA_STATEMENTS: string[] = [
  `PRAGMA journal_mode = WAL;`,

  `CREATE TABLE IF NOT EXISTS local_categories (
    category_id TEXT PRIMARY KEY NOT NULL,
    group_name TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT 'tag',
    is_active INTEGER NOT NULL DEFAULT 1,
    sync_status TEXT NOT NULL DEFAULT 'SYNCED',
    local_updated_at TEXT NOT NULL,
    last_synced_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS local_budget_plans (
    plan_id TEXT PRIMARY KEY NOT NULL,
    fiscal_year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    category_id TEXT NOT NULL,
    initial_amount REAL NOT NULL DEFAULT 0,
    revised_amount REAL,
    effective_amount REAL NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'SYNCED',
    sync_error TEXT,
    last_synced_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS local_budget_revisions (
    revision_id TEXT PRIMARY KEY NOT NULL,
    fiscal_year INTEGER NOT NULL,
    semester TEXT NOT NULL,
    category_id TEXT NOT NULL,
    old_amount REAL NOT NULL,
    new_amount REAL NOT NULL,
    delta REAL NOT NULL,
    reason TEXT NOT NULL,
    approved_by TEXT NOT NULL,
    approved_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'SYNCED',
    sync_error TEXT,
    last_synced_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS local_transactions (
    tx_id TEXT PRIMARY KEY NOT NULL,
    tx_date TEXT NOT NULL,
    fiscal_year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    category_id TEXT NOT NULL,
    amount REAL NOT NULL,
    merchant TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'CASH',
    source TEXT NOT NULL DEFAULT 'MOBILE_APP',
    recorded_by TEXT NOT NULL,
    drive_file_id TEXT NOT NULL DEFAULT '',
    drive_file_url TEXT NOT NULL DEFAULT '',
    local_receipt_uri TEXT,
    status TEXT NOT NULL DEFAULT 'CONFIRMED',
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING_SYNC',
    sync_error TEXT,
    last_synced_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    local_file_uri TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sync_meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_tx_period ON local_transactions (fiscal_year, month);`,
  `CREATE INDEX IF NOT EXISTS idx_tx_sync_status ON local_transactions (sync_status);`,
  `CREATE INDEX IF NOT EXISTS idx_plans_period ON local_budget_plans (fiscal_year, month);`,
  `CREATE INDEX IF NOT EXISTS idx_sync_queue_entity ON sync_queue (entity_type, entity_id);`,
];
