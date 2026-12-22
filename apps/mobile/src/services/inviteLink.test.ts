import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildInviteLink, isValidEmail, parseInviteLink } from "./inviteLink";

describe("Family invite link", () => {
  const invite = { sheetId: "1AbCdEfGhIjKlMnOp", folderId: "0BxYzWvUtSrQpOnMl", workspaceId: "family" };

  it("round-trips and carries only IDs", () => {
    const link = buildInviteLink(invite);
    assert.deepEqual(parseInviteLink(link), invite);
    assert.ok(!/token|secret|key|pin/i.test(link));
  });

  it("rejects malformed links and bad IDs", () => {
    assert.equal(parseInviteLink("https://evil.example/join?v=1"), null);
    assert.equal(parseInviteLink("budgethub://join?v=2&sheet=1AbCdEfGhIjKlMnOp"), null);
    assert.equal(parseInviteLink("budgethub://join?v=1&sheet=short"), null);
    assert.equal(parseInviteLink("budgethub://join?v=1&sheet=1AbCdEfGhIjKlMnOp&folder=../x"), null);
  });

  it("validates email", () => {
    assert.equal(isValidEmail("a@b.co"), true);
    assert.equal(isValidEmail("not-an-email"), false);
  });
});
