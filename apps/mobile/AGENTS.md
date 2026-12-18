---
description: Mobile rules for apps/mobile (Android & iOS).
---

# AGENTS.md — `apps/mobile`

- **Cross-Platform**: Support Android and iOS; use `SafeAreaView`, responsive layouts, and `keyboardType="numeric"` for all money inputs.
- **Offline-First SQLite**: Read UI state from `src/db/`. Write mutations to SQLite (`sync_status = 'PENDING_SYNC'`) + `sync_queue` first, then sync via `syncService.ts`. Never overwrite `PENDING_SYNC` records during server pull.
- **Sync & API**: Display clear `sync_status` badges (`SYNCED` green, `PENDING_SYNC` yellow, `SYNC_FAILED`/`CONFLICT` red). Call backend only via `src/lib/api.ts`.
- **Formatting & Colors**: Rupiah `Rp 1.250.000` (`toLocaleString("id-ID")`), API dates `YYYY-MM-DD`. Budget status: `SAFE` `<75%` `#16A34A`, `WARNING` `75-95%` `#D97706`, `OVER` `>95%` `#DC2626`.
- **States**: Every screen must handle `loading`, `empty`, and `error` with retry.
