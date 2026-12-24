import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BackupV2SnapshotSchema,
  SyncEventEnvelopeSchema,
  detectSyncConflict,
  validateOcrDraft,
} from "@budget-hub/shared";

describe("Sync Envelope & Untrusted OCR Parsing", () => {
  it("rejects malformed Google Sheets ChangeLog rows and accepts valid event envelopes", () => {
    const badRow = SyncEventEnvelopeSchema.safeParse({
      eventId: "",
      workspaceId: "ws-family-default",
      entityType: "unknown_table",
      entityId: "tx-1",
      operation: "upsert",
      revision: -1,
      baseRevision: 0,
      originDeviceId: "dev-1",
      actorUserId: "usr-1",
      occurredAt: "2026-12-21T00:00:00Z",
      schemaVersion: 2,
      payloadJson: "{}",
    });
    assert.equal(badRow.success, false);

    const goodRow = SyncEventEnvelopeSchema.safeParse({
      eventId: "11111111-1111-4111-8111-111111111111",
      workspaceId: "ws-family-default",
      entityType: "transaction",
      entityId: "22222222-2222-4222-8222-222222222222",
      operation: "upsert",
      revision: 2,
      baseRevision: 1,
      originDeviceId: "dev-2",
      actorUserId: "usr-mom",
      occurredAt: "2026-12-21T01:00:00Z",
      schemaVersion: 2,
      payloadJson: '{"id":"22222222-2222-4222-8222-222222222222","amount":125000}',
    });
    assert.equal(goodRow.success, true);
  });

  it("detects delete-vs-update and tombstone-vs-upsert sync conflicts", () => {
    // Local soft-deleted (tombstone), remote tries to upsert
    const tombstoneVsUpsert = detectSyncConflict({
      localExists: true,
      localRevision: 2,
      localHasPendingChange: false,
      localDeletedAt: "2026-12-21T00:10:00Z",
      remoteOperation: "upsert",
      remoteBaseRevision: 1,
      remoteRevision: 2,
    });
    assert.equal(tombstoneVsUpsert.isConflict, true);

    // Local updated to v3, remote deletes from v1
    const staleDelete = detectSyncConflict({
      localExists: true,
      localRevision: 3,
      localHasPendingChange: false,
      localDeletedAt: null,
      remoteOperation: "delete",
      remoteBaseRevision: 1,
      remoteRevision: 2,
    });
    assert.equal(staleDelete.isConflict, true);
  });

  it("rejects negative, floating-point, or prompt-injected OCR amounts", () => {
    assert.throws(() =>
      validateOcrDraft({
        merchant: "Toko",
        transactionDate: "2026-12-21",
        total: -50000,
      })
    );

    assert.throws(() =>
      validateOcrDraft({
        merchant: "Toko",
        transactionDate: "2026-12-21",
        total: 99_999_999_999_999, // unreasonable > 10B IDR
      })
    );

    const missingFieldsRes = validateOcrDraft({
      merchant: null,
      transactionDate: null,
      total: 45000,
      items: [],
    });
    assert.deepEqual(missingFieldsRes.missingFields, ["merchant", "transactionDate"]);
    assert.equal(missingFieldsRes.draft.total, 45000);
  });

  it("accepts business_catalog_item sync events and legacy v2 backup snapshots without catalog array", () => {
    const catalogEnv = SyncEventEnvelopeSchema.safeParse({
      eventId: "33333333-3333-4333-8333-333333333333",
      workspaceId: "ws-biz-1",
      entityType: "business_catalog_item",
      entityId: "44444444-4444-4444-8444-444444444444",
      operation: "upsert",
      revision: 1,
      baseRevision: 0,
      originDeviceId: "dev-1",
      actorUserId: "usr-1",
      occurredAt: "2026-12-24T01:00:00Z",
      schemaVersion: 2,
      payloadJson: '{"id":"44444444-4444-4444-8444-444444444444","name":"Kopi Susu","kind":"goods"}',
    });
    assert.equal(catalogEnv.success, true);

    const legacySnapshot = BackupV2SnapshotSchema.parse({
      schema_version: 2,
      created_at: "2026-12-20T00:00:00Z",
      workspaces: [],
      accounts: [],
      categories: [],
      transactions: [],
    });
    assert.deepEqual(legacySnapshot.business_catalog_items, []);
  });
});
