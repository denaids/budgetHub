---
description: Concise AI agent rules for Budget-Hub monorepo.
---

# AGENTS.md — Budget-Hub

- Output concise summaries/micro-diffs only; no conversational filler; never dump full files unless requested.
- **Stack**: `packages/shared` (Zod/types/Sheets constants & domain helpers), `apps/mobile` (Offline-first standalone Expo Android/iOS + SQLite v2), `apps/api` (Optional Hono REST API & grammY Telegram Bot), `docs/`.
- **Architecture & Boundary**:
  - `apps/mobile` is **local-first & standalone-capable** (SQLite primary SSoT; direct Google OAuth PKCE, Sheets, Drive, and BYOK Gemini behind replaceable adapter interfaces).
  - `apps/api` + Telegram Bot remain supported as an optional/complementary channel (`mode: "backend"` or bot capture). Never break `apps/api` builds when evolving mobile standalone features.
- **Financial Invariants**:
  - Store money as **integer rupiah (`INTEGER`)**; never use floating point for financial calculations.
  - Scope every business record by `workspace_id` (`personal` vs `family`). **Never** enqueue `personal` workspace records into Family Sheets sync.
  - Represent `transfer` distinctly from `income` and `expense` (atomic value movement between two accounts).
  - Use UUIDs, monotonic `revision`, and soft delete tombstones (`deleted_at`) for syncable records. Never silently overwrite conflicting edits—record in `sync_conflicts` for user review.
  - Gemini OCR output is an **untrusted draft**; require explicit user confirmation before posting.
- **Secrets**: Never hardcode credentials, commit `.env` / `service-account.json`, or fallback tokens/API keys/PIN to plaintext SQLite. Use `expo-secure-store` on mobile and `apps/api/src/config/env.ts` on API.
- **Schema SSoT**: Update `packages/shared/src/schemas.ts` & `sheets.ts` first, use versioned SQLite migrations in `apps/mobile/src/db/`, run `npm run build:shared`, then sync `docs/`.
- **Deprecated Feature**: Semester Revision (`Revisi S2`) is **deprecated** in mobile UI (kept read-only/archive for legacy records and backward-compatible in `apps/api`; never overwrite `initial_amount` on legacy `budget_plans`). Keep `Panduan` (`BestPracticeScreen`) active.
- **Security**: Keep `telegram_user_id` whitelist middleware active on all bot handlers.
- **Language**: Use concise Bahasa Indonesia for UI (with EN i18n readiness), bot replies, and docs; English for code identifiers, DB columns, and API routes.
- **Verify**: Run `npm run build:shared && npm run build:api && npm run typecheck && npm test` before reporting completion.
