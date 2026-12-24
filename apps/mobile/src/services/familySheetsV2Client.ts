import {
  BUSINESS_ACCOUNTING_SHEET_HEADERS,
  BUSINESS_ACCOUNTING_SHEET_TABS,
  FAMILY_SHEETS_V2_VERSION,
  FAMILY_SHEET_V2_HEADERS,
  FAMILY_SHEET_V2_TABS,
  SyncEventEnvelopeSchema,
  buildBusinessCashCloseSheetRows,
  buildBusinessCatalogSheetRows,
  buildBusinessInvoiceSheetRows,
  buildBusinessMonthlyPnLRows,
  type SyncEventEnvelope,
} from "@budget-hub/shared";
import type {
  FamilySheetRepository,
  FamilySheetSnapshotProjection,
  PullChangeLogResult,
} from "./adapters";
import { getValidGoogleAccessToken } from "./googleAuthMobile";
import { getIntegrationConfig, saveIntegrationConfig } from "./integrationConfig";

const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";

async function sheetsV2Fetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getValidGoogleAccessToken();
  const res = await fetch(`${SHEETS_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    const body = await res.text();
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `GOOGLE_PERMISSION_ERROR (${res.status}): Izin akses Google Spreadsheet ditolak atau kedaluwarsa.`
      );
    }
    if (res.status === 429) {
      throw new Error("GOOGLE_RATE_LIMIT (429): Kuota Google Sheets tercapai, coba sesaat lagi.");
    }
    throw new Error(`Google Sheets API (${res.status}): ${body.slice(0, 180)}`);
  }

  return (await res.json()) as T;
}

async function requireConfiguredSpreadsheetId(): Promise<string> {
  const cfg = await getIntegrationConfig();
  if (!cfg.googleSheetId) {
    throw new Error(
      "Spreadsheet Keluarga belum dihubungkan. Buat atau masukkan Google Sheet ID di tab Family / Pengaturan."
    );
  }
  return cfg.googleSheetId;
}

export async function createFamilySpreadsheetV2Mobile(
  title = "Budget-Hub Family Workspace"
): Promise<{ spreadsheetId: string }> {
  const created = await sheetsV2Fetch<{ spreadsheetId: string }>("", {
    method: "POST",
    body: JSON.stringify({
      properties: { title },
    }),
  });
  await saveIntegrationConfig({ googleSheetId: created.spreadsheetId });
  return { spreadsheetId: created.spreadsheetId };
}

export class GoogleFamilySheetRepository implements FamilySheetRepository {
  /** Each workspace (Keluarga / Usaha X) is bound to its own spreadsheet. */
  constructor(private readonly boundSpreadsheetId?: string) {}

  private async resolveSpreadsheetId(): Promise<string> {
    if (this.boundSpreadsheetId && this.boundSpreadsheetId.trim()) {
      return this.boundSpreadsheetId.trim();
    }
    return requireConfiguredSpreadsheetId();
  }

  async ensureFamilySchema(
    workspaceId: string,
    workspaceName: string
  ): Promise<{ spreadsheetId: string }> {
    const spreadsheetId = await this.resolveSpreadsheetId();
    const meta = await sheetsV2Fetch<{
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(`/${encodeURIComponent(spreadsheetId)}`);

    const existingTitles = new Set(
      (meta.sheets ?? []).map((s) => s.properties?.title ?? "")
    );

    const missingTabs = Object.values(FAMILY_SHEET_V2_TABS).filter(
      (t) => !existingTitles.has(t)
    );

    if (missingTabs.length > 0) {
      await sheetsV2Fetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      });
    }

    // Batch-check headers across all v2 tabs
    const ranges = Object.values(FAMILY_SHEET_V2_TABS)
      .map((t) => `ranges=${encodeURIComponent(`${t}!A1:Z1`)}`)
      .join("&");
    const batchHeaders = await sheetsV2Fetch<{
      valueRanges?: Array<{ range?: string; values?: string[][] }>;
    }>(`/${encodeURIComponent(spreadsheetId)}/values:batchGet?${ranges}`);

    const updates: Array<{ range: string; values: string[][] }> = [];
    const tabList = Object.values(FAMILY_SHEET_V2_TABS);

    tabList.forEach((tabName, idx) => {
      const existingHeader = batchHeaders.valueRanges?.[idx]?.values?.[0];
      const expectedHeader = FAMILY_SHEET_V2_HEADERS[tabName];
      if (!existingHeader || existingHeader.length < expectedHeader.length) {
        updates.push({
          range: `${tabName}!A1`,
          values: [expectedHeader],
        });
      }
    });

    if (updates.length > 0) {
      await sheetsV2Fetch(
        `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        {
          method: "POST",
          body: JSON.stringify({
            valueInputOption: "RAW",
            data: updates,
          }),
        }
      );
    }

    // Validate or initialize _meta rows
    const metaRowsRes = await sheetsV2Fetch<{ values?: string[][] }>(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("_meta!A2:C10")}`
    );
    const metaMap = new Map<string, string>();
    for (const r of metaRowsRes.values ?? []) {
      if (r[0]) metaMap.set(r[0], r[1] ?? "");
    }

    if (metaMap.has("schema_version")) {
      const remoteVer = Number(metaMap.get("schema_version"));
      if (Number.isFinite(remoteVer) && remoteVer > FAMILY_SHEETS_V2_VERSION) {
        throw new Error(
          `Versi skema Spreadsheet (${remoteVer}) lebih baru dari aplikasi ini (v${FAMILY_SHEETS_V2_VERSION}). Harap perbarui aplikasi.`
        );
      }
    } else {
      const now = new Date().toISOString();
      await sheetsV2Fetch(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("_meta!A2")}:append?valueInputOption=RAW`,
        {
          method: "POST",
          body: JSON.stringify({
            values: [
              ["schema_version", String(FAMILY_SHEETS_V2_VERSION), now],
              ["workspace_id", workspaceId, now],
              ["workspace_name", workspaceName, now],
            ],
          }),
        }
      );
    }

    return { spreadsheetId };
  }

  async appendEventsToChangeLog(
    events: readonly SyncEventEnvelope[]
  ): Promise<{ appended: number; deduplicated: number }> {
    if (events.length === 0) return { appended: 0, deduplicated: 0 };
    const spreadsheetId = await this.resolveSpreadsheetId();

    // Check existing event IDs in ChangeLog!A2:A for idempotent retry after network timeout
    const existingIdsRes = await sheetsV2Fetch<{ values?: string[][] }>(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("ChangeLog!A2:A")}`
    );
    const existingEventIds = new Set(
      (existingIdsRes.values ?? []).map((r) => r[0]).filter(Boolean)
    );

    const freshEvents = events.filter((ev) => !existingEventIds.has(ev.eventId));
    const deduplicated = events.length - freshEvents.length;

    if (freshEvents.length > 0) {
      const rows = freshEvents.map((ev) => [
        ev.eventId,
        ev.workspaceId,
        ev.entityType,
        ev.entityId,
        ev.operation,
        String(ev.revision),
        String(ev.baseRevision),
        ev.originDeviceId,
        ev.actorUserId,
        ev.occurredAt,
        String(ev.schemaVersion),
        ev.payloadJson,
      ]);

      await sheetsV2Fetch(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("ChangeLog!A:L")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        {
          method: "POST",
          body: JSON.stringify({ values: rows }),
        }
      );
    }

    return { appended: freshEvents.length, deduplicated };
  }

  async pullEventsFromChangeLog(
    fromRowCursor: number,
    batchSize = 200
  ): Promise<PullChangeLogResult> {
    const spreadsheetId = await this.resolveSpreadsheetId();
    const startRow = Math.max(2, Math.floor(fromRowCursor));
    const endRow = startRow + Math.max(10, batchSize) - 1;

    const res = await sheetsV2Fetch<{ values?: unknown[][] }>(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`ChangeLog!A${startRow}:L${endRow}`)}`
    );

    const rawRows = res.values ?? [];
    if (rawRows.length === 0) {
      return {
        events: [],
        nextCursorRow: startRow,
        skippedMalformedCount: 0,
      };
    }

    const validEvents: SyncEventEnvelope[] = [];
    let skippedMalformedCount = 0;

    for (const row of rawRows) {
      if (!row || !row[0]) {
        skippedMalformedCount += 1;
        continue;
      }
      const candidate = {
        eventId: String(row[0] ?? ""),
        workspaceId: String(row[1] ?? ""),
        entityType: String(row[2] ?? ""),
        entityId: String(row[3] ?? ""),
        operation: String(row[4] ?? ""),
        revision: Number(row[5]),
        baseRevision: Number(row[6] ?? 0),
        originDeviceId: String(row[7] ?? ""),
        actorUserId: String(row[8] ?? ""),
        occurredAt: String(row[9] ?? ""),
        schemaVersion: Number(row[10] ?? 2),
        payloadJson: String(row[11] ?? "{}"),
      };

      const parsed = SyncEventEnvelopeSchema.safeParse(candidate);
      if (parsed.success) {
        validEvents.push(parsed.data);
      } else {
        skippedMalformedCount += 1;
      }
    }

    return {
      events: validEvents,
      nextCursorRow: startRow + rawRows.length,
      skippedMalformedCount,
    };
  }

  /**
   * Projects latest materialized views onto human-readable entity tabs using batchUpdate
   * while `ChangeLog` remains the authoritative append-only sync event log.
   */
  async projectSnapshotTabs(snapshot: FamilySheetSnapshotProjection): Promise<void> {
    const spreadsheetId = await this.resolveSpreadsheetId();

    const clearRanges = [
      FAMILY_SHEET_V2_TABS.MEMBERS,
      FAMILY_SHEET_V2_TABS.ACCOUNTS,
      FAMILY_SHEET_V2_TABS.CATEGORIES,
      FAMILY_SHEET_V2_TABS.TRANSACTIONS,
      FAMILY_SHEET_V2_TABS.TRANSACTION_ITEMS,
      FAMILY_SHEET_V2_TABS.BUDGETS,
      FAMILY_SHEET_V2_TABS.BUDGET_LINES,
      FAMILY_SHEET_V2_TABS.SAVINGS_GOALS,
      FAMILY_SHEET_V2_TABS.WORKSPACES,
    ].map((t) => `${t}!A2:Z`);

    await sheetsV2Fetch(
      `/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
      {
        method: "POST",
        body: JSON.stringify({ ranges: clearRanges }),
      }
    );

    const data: Array<{ range: string; values: (string | number)[][] }> = [];

    if (snapshot.members.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.MEMBERS}!A2`,
        values: snapshot.members.map((m) => [
          m.id,
          m.workspace_id,
          m.user_id,
          m.display_name,
          m.email,
          m.role,
          m.status,
          m.joined_at ?? "",
          m.updated_at,
        ]),
      });
    }

    if (snapshot.accounts.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.ACCOUNTS}!A2`,
        values: snapshot.accounts.map((a) => [
          a.id,
          a.workspace_id,
          a.name,
          a.type,
          a.opening_balance,
          a.is_archived ? "TRUE" : "FALSE",
          a.revision,
          a.updated_at,
          a.deleted_at ?? "",
        ]),
      });
    }

    if (snapshot.categories.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.CATEGORIES}!A2`,
        values: snapshot.categories.map((c) => [
          c.id,
          c.workspace_id,
          c.group_name,
          c.name,
          c.type,
          c.parent_id ?? "",
          c.icon,
          c.color ?? "",
          c.is_system ? "TRUE" : "FALSE",
          c.is_archived ? "TRUE" : "FALSE",
          c.revision,
          c.updated_at,
          c.deleted_at ?? "",
        ]),
      });
    }

    if (snapshot.transactions.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.TRANSACTIONS}!A2`,
        values: snapshot.transactions.map((t) => [
          t.id,
          t.workspace_id,
          t.type,
          t.account_id ?? "",
          t.destination_account_id ?? "",
          t.category_id ?? "",
          t.amount,
          t.transaction_date,
          t.merchant,
          t.note,
          t.payment_method,
          t.payer_user_id ?? "",
          t.beneficiary_user_id ?? "",
          t.source,
          t.status,
          t.created_by_user_id,
          t.revision,
          t.origin_device_id,
          t.created_at,
          t.updated_at,
          t.deleted_at ?? "",
          t.savings_goal_id ?? "",
          t.subtotal_amount ?? "",
          t.discount_type ?? "",
          t.discount_value ?? "",
          t.discount_amount ?? 0,
        ]),
      });
    }

    if (snapshot.transactionItems && snapshot.transactionItems.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.TRANSACTION_ITEMS}!A2`,
        values: snapshot.transactionItems.map((it) => [
          it.id,
          it.transaction_id,
          it.name,
          it.quantity_milli ?? "",
          it.unit_price ?? "",
          it.line_total ?? "",
          it.updated_at,
          it.catalog_item_id ?? "",
          it.item_kind ?? "goods",
          it.unit_label ?? "pcs",
          it.discount_type ?? "",
          it.discount_value ?? "",
          it.discount_amount ?? 0,
          it.line_subtotal ?? "",
        ]),
      });
    }

    if (snapshot.budgets.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.BUDGETS}!A2`,
        values: snapshot.budgets.map((b) => [
          b.id,
          b.workspace_id,
          b.name,
          b.period_type,
          b.period_start,
          b.period_end,
          b.revision,
          b.updated_at,
          b.deleted_at ?? "",
        ]),
      });
    }

    if (snapshot.budgetLines.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.BUDGET_LINES}!A2`,
        values: snapshot.budgetLines.map((l) => [
          l.id,
          l.budget_id,
          l.category_id,
          l.amount,
          l.notes,
          l.updated_at,
        ]),
      });
    }

    if (snapshot.savingsGoals.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.SAVINGS_GOALS}!A2`,
        values: snapshot.savingsGoals.map((g) => [
          g.id,
          g.workspace_id,
          g.name,
          g.target_amount,
          g.current_amount ?? 0,
          g.target_date ?? "",
          g.linked_account_id ?? "",
          g.revision,
          g.updated_at,
          g.deleted_at ?? "",
        ]),
      });
    }

    if (snapshot.workspaceDirectory && snapshot.workspaceDirectory.length > 0) {
      data.push({
        range: `${FAMILY_SHEET_V2_TABS.WORKSPACES}!A2`,
        values: snapshot.workspaceDirectory.map((w) => [
          w.id,
          w.name,
          w.type,
          w.spreadsheet_id ?? "",
          w.currency_code,
          w.timezone,
          w.is_mandatory ? "TRUE" : "FALSE",
          w.revision,
          w.updated_at,
          w.deleted_at ?? "",
        ]),
      });
    }

    if (data.length > 0) {
      await sheetsV2Fetch(
        `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        {
          method: "POST",
          body: JSON.stringify({
            valueInputOption: "RAW",
            data,
          }),
        }
      );
    }

    if (snapshot.workspaceType === "business") {
      await this.projectBusinessAccountingTabs(spreadsheetId, snapshot);
    }
  }

  private async projectBusinessAccountingTabs(
    spreadsheetId: string,
    snapshot: FamilySheetSnapshotProjection
  ): Promise<void> {
    const bizTabList = Object.values(BUSINESS_ACCOUNTING_SHEET_TABS);
    const meta = await sheetsV2Fetch<{
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(`/${encodeURIComponent(spreadsheetId)}`);
    const existingTitles = new Set(
      (meta.sheets ?? []).map((s) => s.properties?.title ?? "")
    );
    const missingBizTabs = bizTabList.filter((t) => !existingTitles.has(t));
    if (missingBizTabs.length > 0) {
      await sheetsV2Fetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          requests: missingBizTabs.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      });
    }

    await sheetsV2Fetch(
      `/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
      {
        method: "POST",
        body: JSON.stringify({
          ranges: bizTabList.map((t) => `${t}!A1:Z`),
        }),
      }
    );

    const pnlRows = buildBusinessMonthlyPnLRows(
      snapshot.transactions,
      snapshot.categories
    );
    const invoiceRows = buildBusinessInvoiceSheetRows(
      snapshot.businessInvoices ?? []
    );
    const cashCloseRows = buildBusinessCashCloseSheetRows(
      snapshot.businessCashCloses ?? [],
      snapshot.accounts
    );
    const catalogRows = buildBusinessCatalogSheetRows(
      snapshot.businessCatalogItems ?? []
    );

    await sheetsV2Fetch(
      `/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      {
        method: "POST",
        body: JSON.stringify({
          valueInputOption: "RAW",
          data: [
            {
              range: `${BUSINESS_ACCOUNTING_SHEET_TABS.PNL_MONTHLY}!A1`,
              values: [
                BUSINESS_ACCOUNTING_SHEET_HEADERS.LabaRugiBulanan,
                ...pnlRows,
              ],
            },
            {
              range: `${BUSINESS_ACCOUNTING_SHEET_TABS.INVOICES}!A1`,
              values: [
                BUSINESS_ACCOUNTING_SHEET_HEADERS.PiutangHutang,
                ...invoiceRows,
              ],
            },
            {
              range: `${BUSINESS_ACCOUNTING_SHEET_TABS.CASH_CLOSES}!A1`,
              values: [
                BUSINESS_ACCOUNTING_SHEET_HEADERS.TutupKasir,
                ...cashCloseRows,
              ],
            },
            {
              range: `${BUSINESS_ACCOUNTING_SHEET_TABS.CATALOG}!A1`,
              values: [
                BUSINESS_ACCOUNTING_SHEET_HEADERS.KatalogUsaha,
                ...catalogRows,
              ],
            },
          ],
        }),
      }
    );
  }
}

export const defaultFamilySheetRepository: FamilySheetRepository =
  new GoogleFamilySheetRepository();

/**
 * Creates a brand-new standalone Google Spreadsheet for a dynamic workspace (e.g. "Usaha A").
 * Does NOT touch the global Keluarga sheet setting.
 */
export async function createWorkspaceSpreadsheetMobile(title: string): Promise<string> {
  const created = await sheetsV2Fetch<{ spreadsheetId: string }>("", {
    method: "POST",
    body: JSON.stringify({ properties: { title } }),
  });
  return created.spreadsheetId;
}
