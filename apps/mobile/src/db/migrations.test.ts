import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import type * as SQLite from "expo-sqlite";
import {
  CURRENT_DB_VERSION,
  DEFAULT_LOCAL_USER_ID,
  FAMILY_WORKSPACE_ID,
  PERSONAL_WORKSPACE_ID,
  runDatabaseMigrations,
} from "./migrations";

interface NodeSqliteStatement {
  run: (...params: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
}

interface NodeSqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => NodeSqliteStatement;
  close: () => void;
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (location: string) => NodeSqliteDatabase;
};

function createInMemoryExpoSqliteMock(): {
  db: SQLite.SQLiteDatabase;
  raw: NodeSqliteDatabase;
} {
  const raw = new DatabaseSync(":memory:");
  let txDepth = 0;

  const mock = {
    async execAsync(source: string): Promise<void> {
      raw.exec(source);
    },
    async runAsync(
      source: string,
      params: unknown[] = []
    ): Promise<SQLite.SQLiteRunResult> {
      const normalized = Array.isArray(params) ? params : [params];
      const res = raw.prepare(source).run(...normalized);
      return {
        changes: Number(res.changes),
        lastInsertRowId: Number(res.lastInsertRowid),
      };
    },
    async getFirstAsync<T>(source: string, params: unknown[] = []): Promise<T | null> {
      const normalized = Array.isArray(params) ? params : [params];
      const row = raw.prepare(source).get(...normalized);
      return row ? ({ ...(row as Record<string, unknown>) } as T) : null;
    },
    async getAllAsync<T>(source: string, params: unknown[] = []): Promise<T[]> {
      const normalized = Array.isArray(params) ? params : [params];
      return raw
        .prepare(source)
        .all(...normalized)
        .map((r) => ({ ...(r as Record<string, unknown>) }) as T);
    },
    async withTransactionAsync(task: () => Promise<void>): Promise<void> {
      const savepoint = `sp_${txDepth++}`;
      raw.exec(`SAVEPOINT ${savepoint};`);
      try {
        await task();
        raw.exec(`RELEASE SAVEPOINT ${savepoint};`);
      } catch (err) {
        raw.exec(`ROLLBACK TO SAVEPOINT ${savepoint};`);
        raw.exec(`RELEASE SAVEPOINT ${savepoint};`);
        throw err;
      } finally {
        txDepth--;
      }
    },
  };

  return { db: mock as unknown as SQLite.SQLiteDatabase, raw };
}

describe("SQLite v2 Database Migrations", () => {
  it("migrates cleanly from fresh v0 to CURRENT_DB_VERSION and seeds mandatory workspaces", async () => {
    const { db, raw } = createInMemoryExpoSqliteMock();
    try {
      await runDatabaseMigrations(db);

      const ver = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version;");
      assert.equal(ver?.user_version, CURRENT_DB_VERSION);

      const workspaces = await db.getAllAsync<{ id: string; type: string; is_mandatory: number }>(
        "SELECT id, type, is_mandatory FROM workspaces ORDER BY type ASC"
      );
      assert.deepEqual(workspaces, [
        { id: FAMILY_WORKSPACE_ID, type: "family", is_mandatory: 1 },
        { id: PERSONAL_WORKSPACE_ID, type: "personal", is_mandatory: 1 },
      ]);
    } finally {
      raw.close();
    }
  });

  it("upgrades v7 database with existing business workspace to v8 and seeds CapEx category without missing-column error", async () => {
    const { db, raw } = createInMemoryExpoSqliteMock();
    try {
      await runDatabaseMigrations(db);

      // Simulate a v7 installation that already created a business workspace prior to v8
      const bizId = "ws-biz-warung-01";
      const now = "2026-12-23T00:00:00.000Z";
      await db.runAsync(
        `INSERT INTO workspaces (
          id, name, type, owner_user_id, currency_code, timezone,
          created_at, updated_at, deleted_at, is_mandatory, revision
        ) VALUES (?, 'Warung Kopi', 'business', ?, 'IDR', 'Asia/Jakarta', ?, ?, NULL, 0, 1)`,
        [bizId, DEFAULT_LOCAL_USER_ID, now, now]
      );
      await db.execAsync("PRAGMA user_version = 7;");

      // Re-run migrations as if upgrading APK from v7 -> v8
      await runDatabaseMigrations(db);

      const ver = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version;");
      assert.equal(ver?.user_version, 8);

      const capexCat = await db.getFirstAsync<{
        id: string;
        group_name: string;
        name: string;
        origin_device_id: string;
      }>("SELECT id, group_name, name, origin_device_id FROM categories WHERE id = ?", [
        `${bizId}-CAT-BIZ-CAPEX-01`,
      ]);
      assert.ok(capexCat);
      assert.equal(capexCat.group_name, "Belanja Modal (CapEx)");
      assert.equal(capexCat.name, "Pembelian Aset & Peralatan");
      assert.ok(capexCat.origin_device_id.length > 0);
    } finally {
      raw.close();
    }
  });
});
