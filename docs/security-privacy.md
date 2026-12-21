# Keamanan & Privasi — Budget-Hub Family

Dokumen ini menetapkan kontrol keamanan, model ancaman, dan batasan privasi pada **Budget-Hub Family**.

## 1. Model Ancaman & Mitigasi

| Ancaman | Kontrol Mitigasi |
| :--- | :--- |
| Ponsel hilang / dipinjam | Kunci aplikasi dengan **PIN Hash** di `SecureStore` (bukan plaintext di SQLite). |
| Kebocoran data pribadi ke keluarga | Isolasi `workspace_id`: workspace `personal` tidak pernah masuk antrean sinkronisasi Family Spreadsheet. |
| Ekstraksi token / API key dari DB | OAuth `accessToken`, `refreshToken`, BYOK Gemini API Key, dan secret disimpan eksklusif di **Expo SecureStore** tanpa fallback ke tabel SQLite plaintext. |
| Baris Google Sheets rusak / dimanipulasi | Seluruh data dari Sheets divalidasi runtime dengan skema **Zod** sebelum menyentuh SQLite. |
| Prompt injection / halusinasi struk AI | Output Gemini diperlakukan sebagai **draft tidak dipercaya**; validasi aritmatika lokal + konfirmasi eksplisit pengguna sebelum `posted`. |
| File backup bocor di cloud | File backup dienkripsi terlebih dahulu (authenticated encryption berbasis passphrase pengguna) sebelum diunggah ke Google Drive. |
| Kegagalan / korupsi saat Restore | Validasi skema + pembuatan **Recovery Point otomatis** sebelum menimpa database (`REPLACE`). |
| Eksposur link publik Drive | Upload struk & backup menggunakan izin privat/folder keluarga; aplikasi tidak pernah membuka *public link sharing* secara default. |

---

## 2. Pengungkapan Risiko BYOK (Bring Your Own Key)

Pada mode Standalone tanpa server, pengguna memasukkan sendiri **Gemini API Key** di perangkat:
- Key disimpan terenkripsi di `expo-secure-store` (Keystore Android / Keychain iOS) dan tidak pernah ditulis ke kode sumber, log, maupun Google Sheets.
- **Peringatan Transparan**: Aplikasi mobile tidak dapat menjamin kerahasiaan mutlak pada perangkat yang sudah di-*root*/*jailbreak* atau terinfeksi malware tingkat sistem. Pengguna dapat menonaktifkan fitur OCR atau menghapus API key kapan saja dari menu **Settings**.

---

## 3. Batasan Model Kepercayaan Google Sheets Keluarga

- Izin akses Google Sheets dan Google Drive adalah batas otorisasi cloud yang sebenarnya.
- Peran di dalam aplikasi (`owner`, `admin`, `member`, `viewer`) berfungsi sebagai aturan UX/bisnis di aplikasi, namun anggota keluarga yang diberi akses **Editor** langsung ke Google Spreadsheet tetap dapat mengubah sel di luar aplikasi.
- Model ini dirancang untuk **kolaborasi keluarga terpercaya**, bukan kontrol akses multi-tenant adversarial.

---

## 4. Privasi Secara Default

- Foto struk tetap tersimpan lokal kecuali pengguna mengaktifkan opsi **Upload Struk ke Google Drive**.
- Tidak ada SDK iklan atau analitik pihak ketiga.
- Log aplikasi melakukan redaksi otomatis terhadap token, API key, dan payload finansial sensitif.
