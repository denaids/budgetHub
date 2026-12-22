/**
 * Family invite link. Contains ONLY non-secret identifiers (Sheet/Folder IDs).
 * Never put OAuth tokens, Gemini key, API secret or PIN in here.
 */
export interface FamilyInvite {
  sheetId: string;
  folderId: string;
  workspaceId: string;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/;
const INVITE_PREFIX = "budgethub://join";

export function buildInviteLink(invite: FamilyInvite): string {
  const q = new URLSearchParams({
    v: "1",
    sheet: invite.sheetId,
    folder: invite.folderId,
    ws: invite.workspaceId,
  });
  return `${INVITE_PREFIX}?${q.toString()}`;
}

/** Returns null when the link is malformed or contains unexpected characters. */
export function parseInviteLink(raw: string): FamilyInvite | null {
  const text = raw.trim();
  if (!text.startsWith(`${INVITE_PREFIX}?`)) return null;
  const params = new URLSearchParams(text.slice(INVITE_PREFIX.length + 1));
  if (params.get("v") !== "1") return null;
  const sheetId = params.get("sheet") ?? "";
  const folderId = params.get("folder") ?? "";
  const workspaceId = params.get("ws") ?? "family";
  if (!ID_PATTERN.test(sheetId)) return null;
  if (folderId && !ID_PATTERN.test(folderId)) return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) return null;
  return { sheetId, folderId, workspaceId };
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
