import { FAMILY_WORKSPACE_ID, addOrUpdateFamilyMember } from "../db/repositories";
import { saveIntegrationConfig } from "./integrationConfig";
import type { FamilyInvite } from "./inviteLink";

/**
 * Applies a parsed invite locally. Family accounts use full Drive scope
 * so the member can reach the owner's shared folder.
 */
export async function applyFamilyInvite(invite: FamilyInvite): Promise<void> {
  await saveIntegrationConfig({
    googleSheetId: invite.sheetId,
    googleDriveFolderId: invite.folderId,
    useFullDriveScope: true,
  });
}

function nameFromEmail(email: string): string {
  return email.split("@")[0]?.trim() || email;
}

/** Records an invited member locally; the next sync projects it onto the `Members` tab. */
export async function recordInvitedMember(email: string): Promise<void> {
  await addOrUpdateFamilyMember({
    workspaceId: FAMILY_WORKSPACE_ID,
    displayName: nameFromEmail(email),
    email,
    role: "member",
  });
}
