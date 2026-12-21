---
trigger: always_on
description: Financial-domain invariants for Budget-Hub Family.
---

# Financial Domain Rules

- Store monetary amounts as integer rupiah (`INTEGER`); never use floating point for money.
- A transfer (`transfer`) is not income or expense and must atomically move value between source and destination accounts.
- OCR output is an untrusted draft; require explicit user review and confirmation before posting.
- Every business record in mobile SQLite v2 must be scoped to a `workspace_id` (`personal` or `family`).
- Personal workspace data must never enter the Family synchronization queue.
- Never silently overwrite conflicting financial records during synchronization; persist conflicts in `sync_conflicts` for user resolution.
- Use soft deletion/tombstones (`deleted_at`) and monotonic `revision` integers for syncable records.
- Add tests for financial calculations, migrations, and data-integrity behavior whenever domain logic changes.
