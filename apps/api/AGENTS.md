---
description: Backend rules for apps/api.
---

# AGENTS.md — `apps/api`

- **ESM**: Use `.js` extensions on all relative TypeScript imports.
- **Validation**: Validate all API inputs and Gemini JSON outputs with Zod schemas from `@budget-hub/shared`.
- **Sheets Quota**: Never call Sheets API inside per-row loops; batch read/write and invalidate `cache.ts` on every write.
- **Drive Evidence**: Upload via `uploadReceiptEvidence()` into `YYYY/MM-NamaBulan/` as `<YYYY-MM-DD>_<tx_id>_<Merchant>_<amount>.<ext>`.
- **Telegram Bot**: Keep dual-mode (`polling` / `webhook`) intact; require inline confirmation before writing AI receipts; never log tokens/keys.
- **Verify**: Run `npm run typecheck && npm run build:api`.
