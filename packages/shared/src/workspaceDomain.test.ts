import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  WorkspaceDirectoryEntrySchema,
  WorkspaceSchema,
  assertWorkspaceMutable,
  shouldEnqueueForWorkspace,
  validateCustomWorkspaceName,
} from "./index.js";

describe("Dynamic business workspaces & mandatory lock", () => {
  it("locks mandatory workspaces and only allows custom ones to be mutated", () => {
    assert.throws(() => assertWorkspaceMutable({ name: "Keluarga", is_mandatory: true }));
    assert.doesNotThrow(() => assertWorkspaceMutable({ name: "Usaha A", is_mandatory: false }));
  });

  it("rejects reserved / invalid custom workspace names", () => {
    assert.equal(validateCustomWorkspaceName("  Usaha   A "), "Usaha A");
    assert.throws(() => validateCustomWorkspaceName("Pribadi"));
    assert.throws(() => validateCustomWorkspaceName("keluarga"));
    assert.throws(() => validateCustomWorkspaceName("A"));
  });

  it("syncs business workspaces but never personal; sqlite int flag parses to boolean", () => {
    assert.equal(shouldEnqueueForWorkspace("business"), true);
    assert.equal(shouldEnqueueForWorkspace("family"), true);
    assert.equal(shouldEnqueueForWorkspace("personal"), false);

    const ws = WorkspaceSchema.parse({
      id: "ws-biz-1",
      name: "Usaha A",
      type: "business",
      owner_user_id: "usr-1",
      created_at: "2026-12-22T00:00:00Z",
      updated_at: "2026-12-22T00:00:00Z",
      is_mandatory: 0,
    });
    assert.equal(ws.is_mandatory, false);
    assert.equal(WorkspaceSchema.parse({ ...ws, is_mandatory: 1 }).is_mandatory, true);
  });

  it("directory entry can never spoof a mandatory workspace type", () => {
    const base = {
      id: "ws-biz-1",
      name: "Usaha A",
      owner_user_id: "usr-1",
      created_at: "2026-12-22T00:00:00Z",
      updated_at: "2026-12-22T00:00:00Z",
    };
    assert.equal(WorkspaceDirectoryEntrySchema.safeParse({ ...base, type: "business" }).success, true);
    assert.equal(WorkspaceDirectoryEntrySchema.safeParse({ ...base, type: "family" }).success, false);
    assert.equal(WorkspaceDirectoryEntrySchema.safeParse({ ...base, type: "personal" }).success, false);
  });
});
