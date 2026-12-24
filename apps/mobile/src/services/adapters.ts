import type {
  Account,
  BudgetLine,
  BusinessCashClose,
  BusinessCatalogItem,
  BusinessInvoice,
  MonthlyBudget,
  SavingsGoal,
  SyncEventEnvelope,
  TransactionItem,
  ValidatedOcrDraftResult,
  V2Category,
  V2Transaction,
  Workspace,
  WorkspaceMember,
} from "@budget-hub/shared";
import type { DriveBackupFileItem } from "./googleDriveClient";

export interface GoogleAuthProvider {
  getValidAccessToken(): Promise<string>;
  signOut(): Promise<void>;
}

export interface PullChangeLogResult {
  events: SyncEventEnvelope[];
  nextCursorRow: number;
  skippedMalformedCount: number;
}

export interface WorkspaceDirectoryRow {
  id: string;
  name: string;
  type: string;
  spreadsheet_id: string | null;
  currency_code: string;
  timezone: string;
  is_mandatory: boolean;
  revision: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface FamilySheetSnapshotProjection {
  workspaceId: string;
  workspaceName: string;
  workspaceType?: Workspace["type"];
  workspaceDirectory?: WorkspaceDirectoryRow[];
  members: WorkspaceMember[];
  accounts: Account[];
  categories: V2Category[];
  transactions: V2Transaction[];
  transactionItems?: TransactionItem[];
  budgets: MonthlyBudget[];
  budgetLines: BudgetLine[];
  savingsGoals: SavingsGoal[];
  businessInvoices?: BusinessInvoice[];
  businessCashCloses?: BusinessCashClose[];
  businessCatalogItems?: BusinessCatalogItem[];
}

export interface FamilySheetRepository {
  ensureFamilySchema(workspaceId: string, workspaceName: string): Promise<{ spreadsheetId: string }>;
  appendEventsToChangeLog(events: readonly SyncEventEnvelope[]): Promise<{ appended: number; deduplicated: number }>;
  pullEventsFromChangeLog(fromRowCursor: number, batchSize?: number): Promise<PullChangeLogResult>;
  projectSnapshotTabs(snapshot: FamilySheetSnapshotProjection): Promise<void>;
}

export interface DriveFileStorage {
  uploadReceipt(params: {
    localUri: string;
    mimeType: string;
    fileName: string;
    fiscalYear: number;
    month: number;
  }): Promise<{ fileId: string; webViewLink: string }>;
  uploadEncryptedBackup(params: {
    fileName: string;
    encryptedJson: string;
  }): Promise<{ fileId: string; name: string }>;
  listEncryptedBackups(): Promise<DriveBackupFileItem[]>;
  downloadEncryptedBackup(fileId: string): Promise<string>;
}

export interface ReceiptExtractionProvider {
  extractReceiptDraft(params: {
    localUri: string;
    mimeType?: string;
    categories?: ReadonlyArray<Pick<V2Category, "id" | "name" | "group_name" | "type">>;
    userHint?: string;
  }): Promise<ValidatedOcrDraftResult>;
}
