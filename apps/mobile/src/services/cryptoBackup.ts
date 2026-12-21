import {
  EncryptedBackupEnvelopeSchema,
  type EncryptedBackupEnvelope,
} from "@budget-hub/shared";

// ---------------------------------------------------------------------------
// Pure Portable SHA-256, HMAC-SHA256, Iterative KDF & Encrypt-then-MAC (CTR)
// Works identically across Android, iOS, Expo Go, Dev Builds, and Node tests.
// ---------------------------------------------------------------------------

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Bytes(message: Uint8Array): Uint8Array {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLenHi = Math.floor((message.length * 8) / 0x100000000);
  const bitLenLo = (message.length * 8) >>> 0;
  const paddedLen = (((message.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[message.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K256[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const normalizedKey = key.length > blockSize ? sha256Bytes(key) : key;
  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(normalizedKey);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i += 1) {
    oKeyPad[i] = keyBlock[i]! ^ 0x5c;
    iKeyPad[i] = keyBlock[i]! ^ 0x36;
  }

  const inner = new Uint8Array(blockSize + data.length);
  inner.set(iKeyPad);
  inner.set(data, blockSize);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(blockSize + innerHash.length);
  outer.set(oKeyPad);
  outer.set(innerHash, blockSize);
  return sha256Bytes(outer);
}

function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(arr);
    return arr;
  }
  for (let i = 0; i < length; i += 1) {
    arr[i] = Math.floor(Math.random() * 256);
  }
  return arr;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) throw new Error("Format hex tidak valid.");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const val = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(val)) throw new Error("Karakter hex tidak valid.");
    out[i] = val;
  }
  return out;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array): string {
  let result = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const triplet = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    result +=
      B64_CHARS[(triplet >> 18) & 63]! +
      B64_CHARS[(triplet >> 12) & 63]! +
      B64_CHARS[(triplet >> 6) & 63]! +
      B64_CHARS[triplet & 63]!;
  }
  if (i < bytes.length) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const triplet = (b0 << 16) | (b1 << 8);
    result += B64_CHARS[(triplet >> 18) & 63]! + B64_CHARS[(triplet >> 12) & 63]!;
    result += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 63]! + "=" : "==";
  }
  return result;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[\r\n\s]/g, "");
  if (clean.length % 4 !== 0) throw new Error("Format Base64 tidak valid.");
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const outLen = (clean.length * 3) / 4 - pad;
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]!);
    const c1 = B64_CHARS.indexOf(clean[i + 1]!);
    const c2 = clean[i + 2] === "=" ? 0 : B64_CHARS.indexOf(clean[i + 2]!);
    const c3 = clean[i + 3] === "=" ? 0 : B64_CHARS.indexOf(clean[i + 3]!);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error("Karakter Base64 tidak valid.");
    }
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < outLen) out[outIdx++] = (triplet >> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triplet >> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triplet & 0xff;
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function deriveKeys(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): { encKey: Uint8Array; macKey: Uint8Array } {
  const encoder = new TextEncoder();
  const passBytes = encoder.encode(passphrase);
  let block = hmacSha256(passBytes, salt);
  for (let i = 1; i < iterations; i += 1) {
    block = hmacSha256(passBytes, block);
  }
  const encKey = hmacSha256(block, encoder.encode("budgethub-enc-v1"));
  const macKey = hmacSha256(block, encoder.encode("budgethub-mac-v1"));
  return { encKey, macKey };
}

function xorCtrStream(data: Uint8Array, encKey: Uint8Array, nonce: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  const counterBlock = new Uint8Array(nonce.length + 4);
  counterBlock.set(nonce);
  const view = new DataView(counterBlock.buffer);

  let blockIndex = 0;
  for (let offset = 0; offset < data.length; offset += 32) {
    view.setUint32(nonce.length, blockIndex, false);
    const keystream = hmacSha256(encKey, counterBlock);
    const chunkLen = Math.min(32, data.length - offset);
    for (let j = 0; j < chunkLen; j += 1) {
      out[offset + j] = data[offset + j]! ^ keystream[j]!;
    }
    blockIndex += 1;
  }
  return out;
}

const DEFAULT_KDF_ITERATIONS = 15_000;

export function encryptBackupPayload(plaintextJson: string, passphrase: string): EncryptedBackupEnvelope {
  if (!passphrase || passphrase.trim().length < 6) {
    throw new Error("Kata sandi enkripsi backup minimal 6 karakter.");
  }
  const salt = randomBytes(16);
  const nonce = randomBytes(16);
  const { encKey, macKey } = deriveKeys(passphrase, salt, DEFAULT_KDF_ITERATIONS);

  const plainBytes = new TextEncoder().encode(plaintextJson);
  const cipherBytes = xorCtrStream(plainBytes, encKey, nonce);

  const authBuffer = new Uint8Array(salt.length + nonce.length + cipherBytes.length);
  authBuffer.set(salt, 0);
  authBuffer.set(nonce, salt.length);
  authBuffer.set(cipherBytes, salt.length + nonce.length);
  const macHex = bytesToHex(hmacSha256(macKey, authBuffer));

  return EncryptedBackupEnvelopeSchema.parse({
    format: "budgethub-encrypted-backup-v1",
    kdf: "sha256-iter-v1",
    iterations: DEFAULT_KDF_ITERATIONS,
    salt_hex: bytesToHex(salt),
    nonce_hex: bytesToHex(nonce),
    ciphertext_b64: bytesToBase64(cipherBytes),
    mac_hex: macHex,
    created_at: new Date().toISOString(),
  });
}

export function decryptBackupPayload(
  rawEnvelope: unknown,
  passphrase: string
): string {
  const env = EncryptedBackupEnvelopeSchema.parse(rawEnvelope);
  const salt = hexToBytes(env.salt_hex);
  const nonce = hexToBytes(env.nonce_hex);
  const cipherBytes = base64ToBytes(env.ciphertext_b64);

  const { encKey, macKey } = deriveKeys(passphrase, salt, env.iterations);

  const authBuffer = new Uint8Array(salt.length + nonce.length + cipherBytes.length);
  authBuffer.set(salt, 0);
  authBuffer.set(nonce, salt.length);
  authBuffer.set(cipherBytes, salt.length + nonce.length);
  const expectedMacHex = bytesToHex(hmacSha256(macKey, authBuffer));

  if (!constantTimeEqualHex(expectedMacHex, env.mac_hex)) {
    throw new Error("Kata sandi backup salah atau file backup telah rusak/dimodifikasi.");
  }

  const plainBytes = xorCtrStream(cipherBytes, encKey, nonce);
  return new TextDecoder().decode(plainBytes);
}

// ---------------------------------------------------------------------------
// PIN Salted Hash Helpers (for SecureStore PIN lock)
// ---------------------------------------------------------------------------

export function hashPinWithSalt(pin: string, existingSaltHex?: string): string {
  const salt = existingSaltHex ? hexToBytes(existingSaltHex) : randomBytes(16);
  const saltHex = bytesToHex(salt);
  const { macKey } = deriveKeys(`budgethub-pin:${pin.trim()}`, salt, 5_000);
  return `${saltHex}:${bytesToHex(macKey)}`;
}

export function verifySaltedPinHash(pin: string, storedRecord: string): boolean {
  const [saltHex, expectedHash] = storedRecord.split(":");
  if (!saltHex || !expectedHash) return false;
  const computed = hashPinWithSalt(pin, saltHex);
  return constantTimeEqualHex(computed, storedRecord);
}
