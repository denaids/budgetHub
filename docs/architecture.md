# Arsitektur Sistem — Budget-Hub Family

Dokumen ini menjelaskan arsitektur teknis **Hybrid Monorepo** untuk **Budget-Hub Family**: aplikasi mobile **Offline-First Standalone** (`apps/mobile`) sebagai jalur utama, didukung oleh **Backend API & Telegram Bot** (`apps/api`) sebagai kanal komplementer opsional.

---

## 1. Gambaran Umum Arsitektur

```mermaid
flowchart LR
    subgraph MobileApp["apps/mobile (React Native + Expo + SQLite v2)"]
        UI["UI Screens & Quick Actions<br/>(Home, Budget, Activity, Reports, Family, Panduan, Settings)"]
        SVC["Domain & Sync Engine<br/>(Multi-Workspace, Ledger, Conflict Detector)"]
        DB[("SQLite v2<br/>Primary SSoT")]
        SEC["Expo SecureStore<br/>(OAuth Tokens, BYOK Key, PIN Hash)"]
        ADP["Integration Adapters<br/>(OAuth, Sheets, Drive, Gemini)"]
    end

    subgraph OptionalBackend["apps/api (Opsional: Hono + grammY)"]
        BOT["Telegram Bot<br/>(Whitelist Middleware)"]
        REST["REST API & Cache"]
    end

    subgraph GoogleCloud["Google Cloud & AI"]
        OAUTH["Google OAuth 2.0 + PKCE"]
        GS["Shared Google Spreadsheet<br/>(Family Sync Transport)"]
        GD["Google Drive<br/>(Encrypted Backup & Struk)"]
        GEM["Gemini Flash-Lite<br/>(Receipt OCR Draft)"]
    end

    UI --> SVC
    SVC <--> DB
    SVC <--> SEC
    SVC --> ADP
    ADP -->|"Native PKCE"| OAUTH
    ADP <-->|"Append-Only ChangeLog / State"| GS
    ADP <-->|"AES/Authenticated Encrypted Backup & Struk"| GD
    ADP -->|"BYOK Image Draft"| GEM
    ADP -.->|"Opsional Mode Backend"| REST
    BOT --> GEM
    BOT --> GD
    BOT --> GS
    REST <--> GS
```

---

## 2. Prinsip Desain & Kepemilikan Data

1. **Local-First & Offline-First (`apps/mobile`)**:
   - SQLite di setiap perangkat adalah *source of truth* utama perangkat tersebut. Seluruh fitur pencatatan akun, transaksi (`income`, `expense`, `transfer`), anggaran bulanan, laporan, dan panduan bekerja penuh tanpa internet.
   - Mode default adalah **Standalone** (tanpa ketergantungan VPS/server kustom).
2. **Multi-Workspace Isolation & Explicit Bridge (`personal`, `family`, `business`)**:
   - Setiap entitas bisnis memiliki `workspace_id`. Workspace **Personal** dan **Family** bersifat wajib (`is_mandatory = 1`, terkunci oleh trigger SQLite), sedangkan workspace **Business** (*Ruang Usaha*) bersifat dinamis (dapat ditambah, diubah namanya, dan diarsipkan melalui `WorkspaceManagerModal`).
   - Data workspace **Personal** bersifat privat di perangkat (dan backup terenkripsi milik user), serta **dilarang keras** masuk ke `sync_queue_v2` secara otomatis.
   - Workspace **Family** bertukar data antar-perangkat melalui satu Google Spreadsheet bersama (`ChangeLog` append-only + tab entitas berversi), termasuk tab direktori `Workspaces` untuk menyebarkan daftar ruang usaha.
   - Workspace **Business** (*Ruang Usaha*) memiliki akun dan kategori default usaha sendiri (`DEFAULT_BUSINESS_CATEGORIES`), **Laporan Laba Rugi (P&L)** (`calculateBusinessPnL`: Omzet, HPP, Laba Kotor, OPEX, Laba Bersih, serta pemisahan **Belanja Modal / CapEx** agar pembelian aset tidak mendistorsi OPEX), jembatan atomik **Setor Modal / Tarik Prive** (`Personal ↔ Business`), pencatatan **Piutang & Hutang Tempo** (`business_invoices`), **Tutup Kasir Harian & Rekonsiliasi Saldo** (`business_cash_closes`), serta generator **Bukti Bayar / Kwitansi** (`BusinessReceiptModal`, ekspor teks & `.html`); ruang usaha dapat dihubungkan ke Google Spreadsheet terpisah per usaha dengan protokol `ChangeLog` yang sama (`shouldEnqueueForWorkspace(type) === true` untuk `family` dan `business`).
   - **Jembatan Eksplisit (`FR-WS-05`)**: Pengguna dapat secara eksplisit melakukan (a) **Setor / Kontribusi Pribadi → Kas Keluarga** (atomik mengurangi akun pribadi secara lokal & mencatat pemasukan iuran di Family), (b) **Catat Talangan / Bagikan Transaksi ke Keluarga** (termasuk dukungan akun `Talangan Anggota` untuk reimburse), serta (c) melihat **Ringkasan Kekayaan Gabungan** (`Pribadi + Keluarga`) yang dihitung murni secara lokal di layar HP sendiri.
3. **Jalur Komplementer (`apps/api` & Telegram Bot)**:
   - Dipertahankan untuk keluarga yang juga ingin mencatat transaksi cepat via chat/foto grup Telegram 24/7 atau menghubungkan mobile ke `mode: "backend"`.
4. **Human Confirmation atas Output AI**:
   - Gemini Flash-Lite hanya menghasilkan **draft ekstraksi struk** yang tidak dipercaya (*untrusted input*). Aplikasi memvalidasi skema dan aritmatika secara lokal, serta mewajibkan review/konfirmasi user sebelum transaksi berstatus `posted`.
5. **Status Fitur Existing**:
   - **Panduan Keuangan Keluarga** (`BestPracticeScreen`) tetap dipertahankan.
   - **Revisi Semester (`Revisi S2`)** berstatus **Deprecated** di mobile UI (dilepas dari navigasi utama, hanya tersedia sebagai arsip baca-saja apabila terdapat data lama; tetap kompatibel di `apps/api`).

---

## 3. Lapisan Aplikasi Mobile (`apps/mobile`)

- **Presentation (`src/screens/`, `src/components/`)**: Navigasi 5 tab utama (`Home`, `Budget`, `Activity`, `Reports`, `Family`), Global Quick Actions (`Expense`, `Income`, `Transfer`, `Scan Struk`), serta akses `Panduan` dan `Settings`. Komponen UI tidak memanggil HTTP Google/Gemini secara langsung.
- **Domain & Repositories (`src/db/`, `packages/shared/`)**: Kalkulasi uang integer rupiah, rekonstruksi saldo akun (opening balance + income - expense ± transfer), evaluasi budget bulanan, dan validasi Zod.
- **Migrations (`src/db/migrations.ts`)**: Migrasi SQLite berversi (`PRAGMA user_version`) dengan `PRAGMA foreign_keys = ON`, termasuk migrasi otomatis data v1 (`local_*`) ke workspace default v2 tanpa kehilangan data.
- **Integration Adapters (`src/services/adapters.ts`)**: Kontrak `GoogleAuthProvider`, `FamilySheetRepository`, `DriveFileStorage`, dan `ReceiptExtractionProvider`.
- **Sync Engine (`src/db/syncService.ts`)**: Antrean `sync_queue` durable, batch push/pull `ChangeLog`, idempotency berdasarkan `eventId`, exponential backoff, serta deteksi konflik berbasis `revision` ke tabel `sync_conflicts`.
- **Security (`src/services/integrationConfig.ts`, `src/services/cryptoBackup.ts`)**: Penyimpanan token/key/PIN hash khusus di `SecureStore` (tanpa fallback plaintext SQLite), enkripsi file backup sebelum unggah ke Drive, dan pembuatan *recovery point* otomatis sebelum restore `REPLACE`.
