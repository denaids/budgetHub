# Protokol Offline & Sinkronisasi — Budget-Hub Family

Dokumen ini menjelaskan protokol pertukaran data workspace **Family** melalui Google Sheets pada mode Standalone (`apps/mobile`).

## 1. Prinsip Dasar

- **Local Write First**: Semua transaksi disimpan dalam transaksi SQLite terlebih dahulu; kegagalan jaringan tidak pernah menghambat pencatatan transaksi.
- **Isolasi Ketat Personal vs Family**: Mutasi pada workspace `personal` **tidak pernah** menghasilkan baris di `sync_queue_v2`.
- **Append-Only Event Log**: Menggantikan pola destruktif clear-and-rewrite (`replaceSheetRows`) dengan log perubahan `ChangeLog` ber-ID unik (`eventId` UUID) agar aman terhadap retry dan multi-perangkat.
- **Tanpa Silent Overwrite**: Konflik revisi pada entitas yang sama tidak ditimpa diam-diam dengan *last-write-wins*, melainkan direkam ke `sync_conflicts` untuk ditinjau pengguna.

---

## 2. Amplop Event (`SyncEventEnvelope`)

Setiap event di `sync_queue_v2` dan tab `ChangeLog` Google Sheets memiliki struktur:

| Field | Keterangan |
| :--- | :--- |
| `eventId` | UUID unik event (kunci idempotensi) |
| `workspaceId` | UUID workspace `family` atau `business` |
| `entityType` | `account` \| `category` \| `transaction` \| `budget` \| `budget_line` \| `savings_goal` \| `workspace` \| `business_catalog_item` |
| `entityId` | UUID entitas |
| `operation` | `upsert` \| `delete` (tombstone) |
| `revision` | Integer revisi baru entitas (`base_revision + 1`) |
| `baseRevision` | Integer revisi sebelum perubahan (`0` untuk record baru) |
| `originDeviceId` | UUID perangkat pengirim |
| `actorUserId` | ID pengguna pembuat perubahan |
| `occurredAt` | Timestamp UTC ISO-8601 |
| `schemaVersion` | Versi skema payload (saat ini `2`) |
| `payloadJson` | JSON tervalidasi Zod (tanpa token/data rahasia) |

---

## 3. Siklus Push & Pull

### A. Local Save
1. Buka transaksi SQLite (`withTransactionAsync`).
2. Validasi invariant bisnis (nominal integer positif, akun asal != tujuan pada transfer, dsb.).
3. Simpan entitas dengan `revision = old_revision + 1`.
4. Jika `shouldEnqueueForWorkspace(workspace.type)` bernilai `true` (`workspace.type !== 'personal'`, yaitu `family` atau `business`), masukkan event ke `sync_queue_v2` (`status = 'pending'`).
5. Commit transaksi SQLite & perbarui UI.

### B. Push (`sync_queue_v2` → Sheets `ChangeLog` & Snapshot Tabs)
1. Ambil batch event `pending` atau `failed` yang `next_attempt_at <= now`.
2. Cek `eventId` terakhir di `ChangeLog` untuk mencegah duplikasi saat retry akibat timeout.
3. Append batch ke tab `ChangeLog` (`valueInputOption=RAW`) dan perbarui proyeksi tab entitas terkait.
4. Jika berhasil: tandai item queue `completed` (atau hapus setelah tercatat).
5. Jika gagal sementara (429 / 5xx / offline): naikkan `attempt_count` dan jadwalkan `next_attempt_at` dengan **bounded exponential backoff + jitter** (`min(300s, 2^attempt * 2s + jitter)`).

### C. Pull (Sheets `ChangeLog` → SQLite)
1. Baca baris `ChangeLog` mulai dari `last_pulled_cursor + 1` dalam batch.
2. Validasi `schemaVersion`, `workspaceId`, dan `payloadJson` menggunakan Zod. Baris tidak valid ditolak tanpa merusak DB lokal.
3. Abaikan event yang berasal dari `originDeviceId` sendiri atau `eventId` yang sudah pernah diterapkan.
4. Cek kondisi konflik terhadap state lokal:
   - Jika entitas lokal memiliki perubahan `pending` yang belum ter-push pada `entityId` yang sama, **atau**
   - `event.baseRevision < local.revision` (terjadi percabangan edit / delete-vs-update bersamaan):
   - Simpan kedua versi ke `sync_conflicts`, tandai status konflik, dan pertahankan record lokal terakhir yang valid sampai user memilih resolusi.
5. Jika tidak konflik: terapkan perubahan ke SQLite secara atomik (termasuk mengganti `transaction_items` secara atomik bila event `transaction` membawa array `items`) dan majukan `last_pulled_cursor`.

### D. Auto-Sync Periodik (Dapat Dinonaktifkan)
- Aplikasi mobile mendukung **Auto-Sync Periodik** saat aplikasi berada di *foreground* (`AppState === "active"`) untuk workspace yang aktif dan terhubung Google Sheets (Keluarga, Usaha, atau Pribadi yang secara eksplisit terhubung Sheet khusus).
- Pengguna dapat mengaktifkan/menonaktifkan fitur ini kapan saja melalui **Pengaturan** maupun tab **Family**, serta memilih interval (2, 5, 15, atau 30 menit; default 5 menit).
- Auto-sync otomatis berhenti sementara bila status izin Google adalah `PERMISSION_EXPIRED` hingga pengguna melakukan login/izin ulang.

---

## 4. Resolusi Konflik

Pada layar **Family → Conflict Review**, pengguna melihat perbandingan nilai **Lokal** vs **Remote** dan memilih:
- **Gunakan Versi Lokal (`keep_local`)**: Menulis revisi baru `max(localRev, remoteRev) + 1` dengan payload lokal lalu mengirim event baru ke `ChangeLog`.
- **Terima Versi Remote (`accept_remote`)**: Menerapkan payload remote ke SQLite dengan revisi `max(localRev, remoteRev) + 1` dan membatalkan antrean lokal yang bertabrakan.

---

## 5. Keterbatasan Konkurensi Google Sheets

Google Sheets bukan database transaksional ACID. Apabila dua perangkat melakukan `append` ke `ChangeLog` pada milidetik yang sama, Google Sheets menangani penambahan baris secara berurutan, namun urutan baris tidak menjamin kausalitas. Oleh karena itu deteksi konflik mengandalkan pasangan `(baseRevision, revision, originDeviceId)` dan idempotensi `eventId`, bukan nomor baris semata.
