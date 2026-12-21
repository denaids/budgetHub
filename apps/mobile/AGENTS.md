---
description: Mobile rules for apps/mobile (Android & iOS).
---

# AGENTS.md — `apps/mobile`

- **Cross-Platform**: Support Android and iOS; use `SafeAreaView`, responsive layouts, and `keyboardType="numeric"` for all money inputs.
- **Local-First SQLite v2**:
  - Always enable `PRAGMA foreign_keys = ON` and evolve schema exclusively through versioned migrations in `src/db/migrations.ts`.
  - Store all monetary amounts as integer rupiah (`INTEGER`).
  - Scope all business queries and mutations by active `workspace_id` (`personal` | `family`). Never enqueue `personal` records into `sync_queue`.
- **Integrations & Security**:
  - Access Google OAuth, Sheets, Drive, and Gemini exclusively through service/adapter interfaces (`src/services/adapters.ts`), never raw HTTP from UI components.
  - Store OAuth tokens, BYOK Gemini API key, and PIN hash in `expo-secure-store`—never fallback to plaintext SQLite.
  - Encrypt backups before uploading to Google Drive and create an automatic recovery point before `REPLACE` restore.
  - Treat Gemini OCR results as editable `draft` inputs; never auto-post or silently guess account/category without user confirmation.
- **Navigation & UX**:
  - Primary tabs: `Home`, `Budget`, `Activity`, `Reports`, `Family` + Global Quick Actions (`Expense`, `Income`, `Transfer`, `Scan Struk`).
  - Keep `Panduan` (`BestPracticeScreen`) and `Settings` accessible from top navigation. `Revisi S2` is deprecated (read-only archive only when legacy data exists).
  - Clearly surface sync states (`SYNCED`, `PENDING`, `ERROR`, `CONFLICT`) and unresolved `sync_conflicts`.
- **Formatting & States**: Rupiah `Rp 1.250.000` (`toLocaleString("id-ID")`), dates `YYYY-MM-DD`, timestamps UTC ISO-8601. Every screen must handle `loading`, `empty`, and `error` with retry.
