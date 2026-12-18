---
name: sheets-schema-update
description: Prosedur standar saat menambah atau mengubah tab/kolom database Google Sheets di Budget-Hub agar shared types, backend, dan dokumentasi selalu sinkron.
---

# Skill: Update Skema Google Sheets (Budget-Hub)

Gunakan skill ini setiap kali ada perubahan struktur tab atau kolom pada database Google Sheets.

## Langkah Wajib

1. **Perbarui `@budget-hub/shared` terlebih dahulu**:
   - Edit `packages/shared/src/sheets.ts` (`SHEET_TABS`, `SHEET_HEADERS`, atau `DEFAULT_FAMILY_CATEGORIES`).
   - Edit `packages/shared/src/schemas.ts` untuk memperbarui skema Zod dan tipe TypeScript terkait.
2. **Build ulang shared package**:
   ```bash
   npm run build:shared
   ```
3. **Sinkronkan Service Backend (`apps/api`)**:
   - Perbarui mapping kolom di `apps/api/src/services/sheetsService.ts`.
   - Pastikan urutan kolom array yang ditulis (`append` / `update`) sama persis dengan `SHEET_HEADERS`.
   - Jaga aturan immutability: jangan menimpa `initial_amount` pada operasi revisi semester.
4. **Perbarui Dokumentasi**:
   - Sinkronkan tabel kolom di `docs/sheets-schema.md`.
   - Jika memengaruhi payload API, perbarui `docs/api-contract.md`.
5. **Verifikasi**:
   ```bash
   npm run build:shared && npm run build:api
   ```
