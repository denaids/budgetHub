import {
  DEFAULT_FAMILY_CATEGORIES,
  DEFAULT_WORKSPACE_ACCOUNTS,
  generateUuid,
} from "@budget-hub/shared";
import type * as SQLite from "expo-sqlite";
import { SQLITE_SCHEMA_STATEMENTS } from "./schema";

export const CURRENT_DB_VERSION = 9;

export const DEFAULT_LOCAL_USER_ID = "usr-local-owner";
export const PERSONAL_WORKSPACE_ID = "ws-personal-default";
export const FAMILY_WORKSPACE_ID = "ws-family-default";

const V2_DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    google_subject TEXT UNIQUE,
    email TEXT,
    display_name TEXT,
    photo_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    device_name TEXT,
    platform TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('personal', 'family')),
    owner_user_id TEXT NOT NULL,
    currency_code TEXT NOT NULL DEFAULT 'IDR',
    timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS workspace_members (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
    status TEXT NOT NULL CHECK (status IN ('active', 'invited', 'removed')),
    joined_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(workspace_id, user_id)
  );`,

  `CREATE TABLE IF NOT EXISTS workspace_integrations (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('google_sheets', 'google_drive')),
    spreadsheet_id TEXT,
    drive_folder_id TEXT,
    configuration_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(workspace_id, provider)
  );`,

  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('cash', 'bank', 'ewallet', 'other')),
    opening_balance INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    origin_device_id TEXT NOT NULL DEFAULT 'local-device',
    deleted_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    group_name TEXT NOT NULL DEFAULT 'Lainnya',
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    parent_id TEXT,
    icon TEXT NOT NULL DEFAULT 'tag',
    color TEXT,
    is_system INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    origin_device_id TEXT NOT NULL DEFAULT 'local-device',
    deleted_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
    account_id TEXT REFERENCES accounts(id),
    destination_account_id TEXT REFERENCES accounts(id),
    category_id TEXT REFERENCES categories(id),
    savings_goal_id TEXT REFERENCES savings_goals(id) ON DELETE SET NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    transaction_date TEXT NOT NULL,
    merchant TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'CASH',
    payer_user_id TEXT,
    beneficiary_user_id TEXT,
    source TEXT NOT NULL CHECK (source IN ('manual', 'ocr', 'import')) DEFAULT 'manual',
    status TEXT NOT NULL CHECK (status IN ('posted', 'draft')) DEFAULT 'posted',
    created_by_user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    origin_device_id TEXT NOT NULL DEFAULT 'local-device',
    deleted_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS transaction_items (
    id TEXT PRIMARY KEY NOT NULL,
    transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    quantity_milli INTEGER,
    unit_price INTEGER,
    line_total INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS budgets (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    period_type TEXT NOT NULL DEFAULT 'monthly',
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    origin_device_id TEXT NOT NULL DEFAULT 'local-device',
    deleted_at TEXT,
    UNIQUE(workspace_id, period_type, period_start)
  );`,

  `CREATE TABLE IF NOT EXISTS budget_lines (
    id TEXT PRIMARY KEY NOT NULL,
    budget_id TEXT NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    category_id TEXT NOT NULL REFERENCES categories(id),
    amount INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(budget_id, category_id)
  );`,

  `CREATE TABLE IF NOT EXISTS savings_goals (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    target_amount INTEGER NOT NULL CHECK (target_amount > 0),
    current_amount INTEGER NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
    target_date TEXT,
    linked_account_id TEXT REFERENCES accounts(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS goal_contributions (
    id TEXT PRIMARY KEY NOT NULL,
    goal_id TEXT NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
    transaction_id TEXT REFERENCES transactions(id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    contribution_date TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
    local_uri TEXT,
    drive_file_id TEXT,
    drive_file_url TEXT,
    mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
    file_size INTEGER,
    checksum TEXT,
    upload_status TEXT NOT NULL CHECK (upload_status IN ('local_only', 'pending_upload', 'uploaded', 'failed')) DEFAULT 'local_only',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sync_queue_v2 (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
    revision INTEGER NOT NULL DEFAULT 1,
    base_revision INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'conflict')) DEFAULT 'pending',
    last_error_code TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS sync_applied_events (
    event_id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sync_metadata (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    last_pulled_cursor TEXT,
    last_success_at TEXT,
    last_attempt_at TEXT,
    status TEXT NOT NULL DEFAULT 'IDLE',
    updated_at TEXT NOT NULL,
    UNIQUE(workspace_id, provider)
  );`,

  `CREATE TABLE IF NOT EXISTS sync_conflicts (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    base_revision INTEGER NOT NULL DEFAULT 0,
    local_revision INTEGER NOT NULL DEFAULT 1,
    remote_revision INTEGER NOT NULL DEFAULT 1,
    local_payload_json TEXT NOT NULL,
    remote_payload_json TEXT NOT NULL,
    detected_at TEXT NOT NULL,
    resolution TEXT CHECK (resolution IN ('keep_local', 'accept_remote', 'merged')),
    resolved_at TEXT
  );`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    actor_user_id TEXT,
    device_id TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_v2_tx_ws_date ON transactions (workspace_id, transaction_date DESC);`,
  `CREATE INDEX IF NOT EXISTS idx_v2_tx_ws_cat_date ON transactions (workspace_id, category_id, transaction_date);`,
  `CREATE INDEX IF NOT EXISTS idx_v2_tx_acc_date ON transactions (account_id, transaction_date);`,
  `CREATE INDEX IF NOT EXISTS idx_v2_acc_ws ON accounts (workspace_id);`,
  `CREATE INDEX IF NOT EXISTS idx_v2_cat_ws ON categories (workspace_id);`,
  `CREATE INDEX IF NOT EXISTS idx_v2_sync_queue_status ON sync_queue_v2 (workspace_id, status, next_attempt_at);`,
  `CREATE INDEX IF NOT EXISTS idx_v2_sync_conflicts_ws ON sync_conflicts (workspace_id, resolved_at);`,
];

async function seedWorkspaceDefaults(
  db: SQLite.SQLiteDatabase,
  workspaceId: string,
  deviceId: string,
  now: string
): Promise<void> {
  for (const acc of DEFAULT_WORKSPACE_ACCOUNTS) {
    const accId = `${workspaceId}-acc-${acc.suffix}`;
    await db.runAsync(
      `INSERT OR IGNORE INTO accounts (
        id, workspace_id, name, type, opening_balance, is_archived,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1, ?, NULL)`,
      [accId, workspaceId, acc.name, acc.type, acc.opening_balance, now, now, deviceId]
    );
  }

  for (const row of DEFAULT_FAMILY_CATEGORIES) {
    const legacyCode = row[0];
    const catId = `${workspaceId}-${legacyCode}`;
    const mappedType = row[3] === "INCOME" ? "income" : "expense";
    await db.runAsync(
      `INSERT OR IGNORE INTO categories (
        id, workspace_id, group_name, name, type, parent_id, icon, color,
        is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 1, ?, ?, ?, 1, ?, NULL)`,
      [
        catId,
        workspaceId,
        row[1],
        row[2],
        mappedType,
        row[4],
        row[5] === "TRUE" ? 0 : 1,
        now,
        now,
        deviceId,
      ]
    );
  }
}

async function migrateV1DataIntoV2(
  db: SQLite.SQLiteDatabase,
  deviceId: string,
  now: string
): Promise<void> {
  const sheetIdRow = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM sync_meta WHERE key = 'google_sheet_id'"
  );
  const driveIdRow = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM sync_meta WHERE key = 'google_drive_folder_id'"
  );
  const hasSheetConfigured = Boolean(sheetIdRow?.value?.trim());
  const targetWsId = hasSheetConfigured ? FAMILY_WORKSPACE_ID : PERSONAL_WORKSPACE_ID;

  if (sheetIdRow?.value?.trim()) {
    await db.runAsync(
      `INSERT OR REPLACE INTO workspace_integrations (
        id, workspace_id, provider, spreadsheet_id, drive_folder_id, configuration_json, created_at, updated_at
      ) VALUES (?, ?, 'google_sheets', ?, NULL, NULL, ?, ?)`,
      [`${FAMILY_WORKSPACE_ID}-int-sheets`, FAMILY_WORKSPACE_ID, sheetIdRow.value.trim(), now, now]
    );
  }
  if (driveIdRow?.value?.trim()) {
    await db.runAsync(
      `INSERT OR REPLACE INTO workspace_integrations (
        id, workspace_id, provider, spreadsheet_id, drive_folder_id, configuration_json, created_at, updated_at
      ) VALUES (?, ?, 'google_drive', NULL, ?, NULL, ?, ?)`,
      [`${FAMILY_WORKSPACE_ID}-int-drive`, FAMILY_WORKSPACE_ID, driveIdRow.value.trim(), now, now]
    );
  }

  // Migrate legacy categories
  const legacyCats = await db.getAllAsync<{
    category_id: string;
    group_name: string;
    name: string;
    type: string;
    icon: string;
    is_active: number;
    local_updated_at: string;
  }>("SELECT category_id, group_name, name, type, icon, is_active, local_updated_at FROM local_categories");

  for (const c of legacyCats) {
    const v2CatId = `${targetWsId}-${c.category_id}`;
    const v2Type = c.type === "INCOME" ? "income" : "expense";
    await db.runAsync(
      `INSERT OR REPLACE INTO categories (
        id, workspace_id, group_name, name, type, parent_id, icon, color,
        is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 0, ?, ?, ?, 1, ?, NULL)`,
      [
        v2CatId,
        targetWsId,
        c.group_name,
        c.name,
        v2Type,
        c.icon,
        c.is_active === 1 ? 0 : 1,
        c.local_updated_at || now,
        c.local_updated_at || now,
        deviceId,
      ]
    );
  }

  // Build category type lookup for migrating transactions
  const v2Cats = await db.getAllAsync<{ id: string; type: "income" | "expense" }>(
    "SELECT id, type FROM categories WHERE workspace_id = ?",
    [targetWsId]
  );
  const catTypeMap = new Map(v2Cats.map((c) => [c.id, c.type]));

  // Migrate legacy transactions -> INTEGER rupiah
  const legacyTxs = await db.getAllAsync<{
    tx_id: string;
    tx_date: string;
    category_id: string;
    amount: number;
    merchant: string;
    description: string;
    payment_method: string;
    source: string;
    recorded_by: string;
    drive_file_id: string;
    drive_file_url: string;
    local_receipt_uri: string | null;
    status: string;
    created_at: string;
  }>("SELECT * FROM local_transactions");

  for (const t of legacyTxs) {
    const intAmount = Math.max(1, Math.round(Number(t.amount) || 0));
    const v2CatId = `${targetWsId}-${t.category_id}`;
    const txType = catTypeMap.get(v2CatId) ?? "expense";
    const pm = (t.payment_method || "CASH").toUpperCase();
    const accSuffix =
      pm === "QRIS" || pm === "EWALLET"
        ? "ewallet"
        : pm === "DEBIT" || pm === "TRANSFER" || pm === "CC"
          ? "bank"
          : "cash";
    const accountId = `${targetWsId}-acc-${accSuffix}`;
    const v2Source = t.source === "TELEGRAM_PHOTO" ? "ocr" : "manual";
    const v2Status = t.status === "PENDING_REVIEW" ? "draft" : "posted";

    await db.runAsync(
      `INSERT OR IGNORE INTO transactions (
        id, workspace_id, type, account_id, destination_account_id, category_id,
        amount, transaction_date, merchant, note, payment_method,
        payer_user_id, beneficiary_user_id, source, status, created_by_user_id,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 1, ?, NULL)`,
      [
        t.tx_id,
        targetWsId,
        txType,
        accountId,
        catTypeMap.has(v2CatId) ? v2CatId : null,
        intAmount,
        t.tx_date,
        t.merchant || "",
        t.description || "",
        pm,
        v2Source,
        v2Status,
        t.recorded_by || DEFAULT_LOCAL_USER_ID,
        t.created_at || now,
        t.created_at || now,
        deviceId,
      ]
    );

    if (t.local_receipt_uri || t.drive_file_id) {
      await db.runAsync(
        `INSERT OR IGNORE INTO receipts (
          id, workspace_id, transaction_id, local_uri, drive_file_id, drive_file_url,
          mime_type, file_size, checksum, upload_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'image/jpeg', NULL, NULL, ?, ?, ?)`,
        [
          `rcp-${t.tx_id}`,
          targetWsId,
          t.tx_id,
          t.local_receipt_uri ?? null,
          t.drive_file_id || null,
          t.drive_file_url || null,
          t.drive_file_id ? "uploaded" : "local_only",
          t.created_at || now,
          t.created_at || now,
        ]
      );
    }
  }

  // Migrate legacy budget_plans -> budgets + budget_lines (using effective_amount as integer)
  const legacyPlans = await db.getAllAsync<{
    plan_id: string;
    fiscal_year: number;
    month: number;
    category_id: string;
    effective_amount: number;
    notes: string;
    updated_at: string;
  }>("SELECT plan_id, fiscal_year, month, category_id, effective_amount, notes, updated_at FROM local_budget_plans");

  for (const p of legacyPlans) {
    const mm = String(p.month).padStart(2, "0");
    const periodStart = `${p.fiscal_year}-${mm}-01`;
    const lastDay = new Date(p.fiscal_year, p.month, 0).getDate();
    const periodEnd = `${p.fiscal_year}-${mm}-${String(lastDay).padStart(2, "0")}`;
    const budgetId = `${targetWsId}-bud-${p.fiscal_year}-${mm}`;
    const v2CatId = `${targetWsId}-${p.category_id}`;

    if (!catTypeMap.has(v2CatId)) continue;

    await db.runAsync(
      `INSERT OR IGNORE INTO budgets (
        id, workspace_id, name, period_type, period_start, period_end,
        created_at, updated_at, revision, origin_device_id, deleted_at
      ) VALUES (?, ?, ?, 'monthly', ?, ?, ?, ?, 1, ?, NULL)`,
      [
        budgetId,
        targetWsId,
        `Anggaran ${p.fiscal_year}-${mm}`,
        periodStart,
        periodEnd,
        p.updated_at || now,
        p.updated_at || now,
        deviceId,
      ]
    );

    const intAmount = Math.max(0, Math.round(Number(p.effective_amount) || 0));
    await db.runAsync(
      `INSERT OR REPLACE INTO budget_lines (
        id, budget_id, category_id, amount, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        `${budgetId}-${p.category_id}`,
        budgetId,
        v2CatId,
        intAmount,
        p.notes || "",
        p.updated_at || now,
        p.updated_at || now,
      ]
    );
  }

  // Persist default active workspace selection if not already set
  const existingWs = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM sync_meta WHERE key = 'active_workspace_id'"
  );
  if (!existingWs?.value) {
    const defaultWs =
      hasSheetConfigured || legacyTxs.length > 0 ? targetWsId : PERSONAL_WORKSPACE_ID;
    await db.runAsync(
      "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('active_workspace_id', ?)",
      [defaultWs]
    );
  }
}

export async function runDatabaseMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync("PRAGMA journal_mode = WAL;");
  await db.execAsync("PRAGMA foreign_keys = ON;");

  const versionRow = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version;");
  const currentVersion = versionRow?.user_version ?? 0;

  if (currentVersion < 1) {
    for (const stmt of SQLITE_SCHEMA_STATEMENTS) {
      await db.execAsync(stmt);
    }
    await db.execAsync("PRAGMA user_version = 1;");
  }

  if (currentVersion < 2) {
    const now = new Date().toISOString();
    await db.withTransactionAsync(async () => {
      for (const stmt of V2_DDL_STATEMENTS) {
        await db.execAsync(stmt);
      }

      let devRow = await db.getFirstAsync<{ value: string }>(
        "SELECT value FROM sync_meta WHERE key = 'origin_device_id'"
      );
      const deviceId = devRow?.value || generateUuid();
      if (!devRow?.value) {
        await db.runAsync(
          "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('origin_device_id', ?)",
          [deviceId]
        );
      }

      await db.runAsync(
        `INSERT OR IGNORE INTO users (id, google_subject, email, display_name, photo_url, created_at, updated_at)
         VALUES (?, NULL, NULL, 'Pemilik Perangkat', NULL, ?, ?)`,
        [DEFAULT_LOCAL_USER_ID, now, now]
      );

      await db.runAsync(
        `INSERT OR IGNORE INTO devices (id, user_id, device_name, platform, created_at, last_seen_at)
         VALUES (?, ?, 'Perangkat Utama', 'mobile', ?, ?)`,
        [deviceId, DEFAULT_LOCAL_USER_ID, now, now]
      );

      // Personal Workspace
      await db.runAsync(
        `INSERT OR IGNORE INTO workspaces (
          id, name, type, owner_user_id, currency_code, timezone, created_at, updated_at, deleted_at
        ) VALUES (?, 'Pribadi (Personal)', 'personal', ?, 'IDR', 'Asia/Jakarta', ?, ?, NULL)`,
        [PERSONAL_WORKSPACE_ID, DEFAULT_LOCAL_USER_ID, now, now]
      );
      await db.runAsync(
        `INSERT OR IGNORE INTO workspace_members (
          id, workspace_id, user_id, display_name, email, role, status, joined_at, created_at, updated_at
        ) VALUES (?, ?, ?, 'Saya', '', 'owner', 'active', ?, ?, ?)`,
        [`${PERSONAL_WORKSPACE_ID}-mbr-owner`, PERSONAL_WORKSPACE_ID, DEFAULT_LOCAL_USER_ID, now, now, now]
      );

      // Family Workspace
      await db.runAsync(
        `INSERT OR IGNORE INTO workspaces (
          id, name, type, owner_user_id, currency_code, timezone, created_at, updated_at, deleted_at
        ) VALUES (?, 'Keluarga (Family)', 'family', ?, 'IDR', 'Asia/Jakarta', ?, ?, NULL)`,
        [FAMILY_WORKSPACE_ID, DEFAULT_LOCAL_USER_ID, now, now]
      );
      await db.runAsync(
        `INSERT OR IGNORE INTO workspace_members (
          id, workspace_id, user_id, display_name, email, role, status, joined_at, created_at, updated_at
        ) VALUES (?, ?, ?, 'Keluarga', '', 'owner', 'active', ?, ?, ?)`,
        [`${FAMILY_WORKSPACE_ID}-mbr-owner`, FAMILY_WORKSPACE_ID, DEFAULT_LOCAL_USER_ID, now, now, now]
      );

      await seedWorkspaceDefaults(db, PERSONAL_WORKSPACE_ID, deviceId, now);
      await seedWorkspaceDefaults(db, FAMILY_WORKSPACE_ID, deviceId, now);
      await migrateV1DataIntoV2(db, deviceId, now);
    });

    await db.execAsync("PRAGMA user_version = 2;");
  }

  if (currentVersion < 3) {
    await db.withTransactionAsync(async () => {
      const cols = await db.getAllAsync<{ name: string }>(
        "PRAGMA table_info(savings_goals);"
      );
      const hasCurrentAmount = cols.some((c) => c.name === "current_amount");
      if (!hasCurrentAmount) {
        await db.execAsync(
          "ALTER TABLE savings_goals ADD COLUMN current_amount INTEGER NOT NULL DEFAULT 0;"
        );
      }

      await db.runAsync(
        `UPDATE savings_goals
         SET current_amount = MAX(
           current_amount,
           COALESCE((SELECT SUM(amount) FROM goal_contributions WHERE goal_id = savings_goals.id), 0)
         )`
      );
    });

    await db.execAsync("PRAGMA user_version = 3;");
  }

  if (currentVersion < 4) {
    await db.withTransactionAsync(async () => {
      const txCols = await db.getAllAsync<{ name: string }>(
        "PRAGMA table_info(transactions);"
      );
      if (!txCols.some((c) => c.name === "savings_goal_id")) {
        await db.execAsync(
          "ALTER TABLE transactions ADD COLUMN savings_goal_id TEXT REFERENCES savings_goals(id) ON DELETE SET NULL;"
        );
      }
    });

    await db.execAsync("PRAGMA user_version = 4;");
  }

  if (currentVersion < 5) {
    // Rebuild `workspaces` to (a) allow type 'business', (b) add is_mandatory + revision.
    // PRAGMA foreign_keys cannot be toggled inside a transaction, so wrap around it.
    await db.execAsync("PRAGMA foreign_keys = OFF;");
    try {
      await db.withTransactionAsync(async () => {
        await db.execAsync(`CREATE TABLE workspaces_new (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('personal', 'family', 'business')),
          owner_user_id TEXT NOT NULL,
          currency_code TEXT NOT NULL DEFAULT 'IDR',
          timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          is_mandatory INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 1
        );`);
        await db.execAsync(`INSERT INTO workspaces_new (
          id, name, type, owner_user_id, currency_code, timezone,
          created_at, updated_at, deleted_at, is_mandatory, revision
        ) SELECT
          id, name, type, owner_user_id, currency_code, timezone,
          created_at, updated_at, deleted_at,
          CASE WHEN type IN ('personal', 'family') THEN 1 ELSE 0 END, 1
        FROM workspaces;`);
        await db.execAsync("DROP TABLE workspaces;");
        await db.execAsync("ALTER TABLE workspaces_new RENAME TO workspaces;");

        // DB-level lock: Pribadi & Keluarga (is_mandatory = 1) can never be renamed,
        // re-typed, archived, or deleted - regardless of which code path tries to.
        await db.execAsync(`CREATE TRIGGER IF NOT EXISTS trg_workspaces_mandatory_no_update
          BEFORE UPDATE OF name, type, deleted_at, is_mandatory ON workspaces
          WHEN OLD.is_mandatory = 1
          BEGIN
            SELECT RAISE(ABORT, 'Workspace wajib (Pribadi/Keluarga) bersifat permanen dan tidak dapat diubah.');
          END;`);
        await db.execAsync(`CREATE TRIGGER IF NOT EXISTS trg_workspaces_mandatory_no_delete
          BEFORE DELETE ON workspaces
          WHEN OLD.is_mandatory = 1
          BEGIN
            SELECT RAISE(ABORT, 'Workspace wajib (Pribadi/Keluarga) tidak dapat dihapus.');
          END;`);
      });
    } finally {
      await db.execAsync("PRAGMA foreign_keys = ON;");
    }

    await db.execAsync("PRAGMA user_version = 5;");
  }

  if (currentVersion < 6) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS business_invoices (
        id TEXT PRIMARY KEY NOT NULL,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('receivable', 'payable')),
        counterparty_name TEXT NOT NULL,
        total_amount INTEGER NOT NULL CHECK (total_amount > 0),
        paid_amount INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
        issue_date TEXT NOT NULL,
        due_date TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('unpaid', 'partial', 'paid', 'cancelled')) DEFAULT 'unpaid',
        category_id TEXT REFERENCES categories(id),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        origin_device_id TEXT NOT NULL DEFAULT 'local-device',
        deleted_at TEXT
      );`);
      await db.execAsync(
        "CREATE INDEX IF NOT EXISTS idx_biz_invoices_ws_due ON business_invoices (workspace_id, status, due_date);"
      );
    });

    await db.execAsync("PRAGMA user_version = 6;");
  }

  if (currentVersion < 7) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS business_cash_closes (
        id TEXT PRIMARY KEY NOT NULL,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        close_date TEXT NOT NULL,
        expected_balance INTEGER NOT NULL,
        actual_balance INTEGER NOT NULL,
        discrepancy INTEGER NOT NULL,
        adjustment_tx_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
        note TEXT NOT NULL DEFAULT '',
        closed_by_user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        origin_device_id TEXT NOT NULL DEFAULT 'local-device',
        deleted_at TEXT
      );`);
      await db.execAsync(
        "CREATE INDEX IF NOT EXISTS idx_biz_cash_closes_ws_date ON business_cash_closes (workspace_id, close_date DESC);"
      );
    });

    await db.execAsync("PRAGMA user_version = 7;");
  }

  if (currentVersion < 8) {
    await db.withTransactionAsync(async () => {
      const devRow = await db.getFirstAsync<{ value: string }>(
        "SELECT value FROM sync_meta WHERE key = 'origin_device_id'"
      );
      const originDeviceId = devRow?.value || "local-device";
      const bizWorkspaces = await db.getAllAsync<{ id: string }>(
        "SELECT id FROM workspaces WHERE type = 'business' AND deleted_at IS NULL;"
      );
      const now = new Date().toISOString();
      for (const ws of bizWorkspaces) {
        const catId = `${ws.id}-CAT-BIZ-CAPEX-01`;
        await db.runAsync(
          `INSERT OR IGNORE INTO categories (
            id, workspace_id, group_name, name, type, parent_id, icon, color,
            is_system, is_archived, created_at, updated_at, revision, origin_device_id, deleted_at
          ) VALUES (?, ?, 'Belanja Modal (CapEx)', 'Pembelian Aset & Peralatan', 'expense', NULL, 'package', NULL, 0, 0, ?, ?, 1, ?, NULL);`,
          [catId, ws.id, now, now, originDeviceId]
        );
      }
    });

    await db.execAsync("PRAGMA user_version = 8;");
  }

  if (currentVersion < 9) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS business_catalog_items (
        id TEXT PRIMARY KEY NOT NULL,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('goods', 'service')) DEFAULT 'goods',
        sku TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        unit_label TEXT NOT NULL DEFAULT 'pcs',
        default_price INTEGER NOT NULL DEFAULT 0 CHECK (default_price >= 0),
        default_category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        origin_device_id TEXT NOT NULL DEFAULT 'local-device',
        deleted_at TEXT
      );`);
      await db.execAsync(
        "CREATE INDEX IF NOT EXISTS idx_biz_catalog_ws ON business_catalog_items (workspace_id, is_active, kind, name);"
      );

      const txCols = await db.getAllAsync<{ name: string }>("PRAGMA table_info(transactions);");
      const txColSet = new Set(txCols.map((c) => c.name));
      if (!txColSet.has("subtotal_amount")) {
        await db.execAsync("ALTER TABLE transactions ADD COLUMN subtotal_amount INTEGER;");
      }
      if (!txColSet.has("discount_type")) {
        await db.execAsync("ALTER TABLE transactions ADD COLUMN discount_type TEXT;");
      }
      if (!txColSet.has("discount_value")) {
        await db.execAsync("ALTER TABLE transactions ADD COLUMN discount_value INTEGER;");
      }
      if (!txColSet.has("discount_amount")) {
        await db.execAsync(
          "ALTER TABLE transactions ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0;"
        );
      }

      const itemCols = await db.getAllAsync<{ name: string }>(
        "PRAGMA table_info(transaction_items);"
      );
      const itemColSet = new Set(itemCols.map((c) => c.name));
      if (!itemColSet.has("catalog_item_id")) {
        await db.execAsync(
          "ALTER TABLE transaction_items ADD COLUMN catalog_item_id TEXT REFERENCES business_catalog_items(id) ON DELETE SET NULL;"
        );
      }
      if (!itemColSet.has("item_kind")) {
        await db.execAsync(
          "ALTER TABLE transaction_items ADD COLUMN item_kind TEXT NOT NULL DEFAULT 'goods';"
        );
      }
      if (!itemColSet.has("unit_label")) {
        await db.execAsync(
          "ALTER TABLE transaction_items ADD COLUMN unit_label TEXT NOT NULL DEFAULT 'pcs';"
        );
      }
      if (!itemColSet.has("discount_type")) {
        await db.execAsync("ALTER TABLE transaction_items ADD COLUMN discount_type TEXT;");
      }
      if (!itemColSet.has("discount_value")) {
        await db.execAsync("ALTER TABLE transaction_items ADD COLUMN discount_value INTEGER;");
      }
      if (!itemColSet.has("discount_amount")) {
        await db.execAsync(
          "ALTER TABLE transaction_items ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0;"
        );
      }
      if (!itemColSet.has("line_subtotal")) {
        await db.execAsync("ALTER TABLE transaction_items ADD COLUMN line_subtotal INTEGER;");
      }
    });

    await db.execAsync("PRAGMA user_version = 9;");
  }
}
