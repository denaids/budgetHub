import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decryptBackupPayload,
  encryptBackupPayload,
  hashPinWithSalt,
  verifySaltedPinHash,
} from "./cryptoBackup";

describe("Encrypted Backup & PIN Security", () => {
  it("encrypts and decrypts backup JSON identically", () => {
    const payload = JSON.stringify({
      schema_version: 2,
      note: "Data rahasia keluarga Rp 15.000.000",
    });
    const envelope = encryptBackupPayload(payload, "KeluargaBahagia2026");
    assert.equal(envelope.format, "budgethub-encrypted-backup-v1");
    assert.ok(!envelope.ciphertext_b64.includes("Keluarga"));

    const decrypted = decryptBackupPayload(envelope, "KeluargaBahagia2026");
    assert.equal(decrypted, payload);
  });

  it("rejects wrong passphrase and tampered ciphertext", () => {
    const envelope = encryptBackupPayload('{"secret":123}', "PassphraseBenar123");
    assert.throws(() => decryptBackupPayload(envelope, "PassphraseSalah999"));

    const tampered = {
      ...envelope,
      ciphertext_b64: "AAAA" + envelope.ciphertext_b64.slice(4),
    };
    assert.throws(() => decryptBackupPayload(tampered, "PassphraseBenar123"));
  });

  it("hashes and verifies PIN with random salt without storing plaintext", () => {
    const hashed = hashPinWithSalt("246810");
    assert.ok(!hashed.includes("246810"));
    assert.equal(verifySaltedPinHash("246810", hashed), true);
    assert.equal(verifySaltedPinHash("111111", hashed), false);
  });
});
