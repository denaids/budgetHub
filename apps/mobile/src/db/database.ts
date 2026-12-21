import { generateUuid } from "@budget-hub/shared";
import * as SQLite from "expo-sqlite";
import { PERSONAL_WORKSPACE_ID, runDatabaseMigrations } from "./migrations";

const DB_NAME = "budget_hub_local.db";

let dbInstance: SQLite.SQLiteDatabase | null = null;
let initPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db = await SQLite.openDatabaseAsync(DB_NAME);
    await runDatabaseMigrations(db);
    dbInstance = db;
    return db;
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

export async function getSyncMeta(key: string): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM sync_meta WHERE key = ?",
    [key]
  );
  return row?.value ?? null;
}

export async function setSyncMeta(key: string, value: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    "INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)",
    [key, value]
  );
}

export async function deleteSyncMeta(key: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM sync_meta WHERE key = ?", [key]);
}

export async function getOrCreateDeviceId(): Promise<string> {
  const existing = await getSyncMeta("origin_device_id");
  if (existing) return existing;
  const generated = generateUuid();
  await setSyncMeta("origin_device_id", generated);
  return generated;
}

export async function getActiveWorkspaceId(): Promise<string> {
  const saved = await getSyncMeta("active_workspace_id");
  return saved || PERSONAL_WORKSPACE_ID;
}

export async function setActiveWorkspaceId(workspaceId: string): Promise<void> {
  await setSyncMeta("active_workspace_id", workspaceId);
}
