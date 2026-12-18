---
description: Concise AI agent rules for Budget-Hub monorepo.
---

# AGENTS.md — Budget-Hub

- Output concise summaries/micro-diffs only; no conversational filler; never dump full files unless requested.
- **Stack**: `packages/shared` (Zod/types/Sheets constants), `apps/api` (Hono, grammY, Gemini, Sheets/Drive), `apps/mobile` (Expo Android/iOS + SQLite), `docs/`.
- **Secrets**: Never hardcode credentials or commit `.env` / `service-account.json`. Read all secrets via `apps/api/src/config/env.ts`.
- **Boundary**: Mobile must NEVER call Google Sheets/Drive or Gemini directly; route all cloud/AI calls through `apps/api`.
- **Schema SSoT**: Update `packages/shared/src/schemas.ts` & `sheets.ts` first, run `npm run build:shared`, then sync `docs/sheets-schema.md` & `docs/api-contract.md`.
- **Semester Revision**: NEVER overwrite `initial_amount` in `budget_plans`. Write to `revised_amount`, update `effective_amount`, and append to `budget_revisions`.
- **Security**: Keep `telegram_user_id` whitelist middleware active on all bot handlers.
- **Language**: Use concise Bahasa Indonesia for UI, bot replies, and docs; English for code identifiers, DB columns, and API routes.
- **Verify**: Run `npm run build:shared && npm run build:api` before reporting completion.
