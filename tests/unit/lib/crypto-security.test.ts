import { describe, expect, it } from 'vitest';
import {
  encryptSecret,
  decryptSecret,
  hashSecret,
  generateSecureToken,
  type EncryptedPayload,
} from '@/lib/crypto-security';

describe('crypto-security utility', () => {
  const secretText = 'Confidential Note Data: 🔒 Alpha-123456';
  const passphrase = 'SuperSecurePassphrase_2026!';

  it('performs roundtrip encryption and decryption successfully', async () => {
    const encrypted = await encryptSecret(secretText, passphrase);
    expect(typeof encrypted).toBe('string');

    const parsed: EncryptedPayload = JSON.parse(encrypted);
    expect(parsed.version).toBe(1);
    expect(parsed.algorithm).toBe('AES-GCM-256');
    expect(parsed.kdf).toBe('PBKDF2-SHA256');
    expect(parsed.iterations).toBe(100_000);
    expect(parsed.salt).toBeTruthy();
    expect(parsed.iv).toBeTruthy();
    expect(parsed.ciphertext).toBeTruthy();

    const decrypted = await decryptSecret(encrypted, passphrase);
    expect(decrypted).toBe(secretText);
  });

  it('generates distinct salt and IV across multiple encryptions of identical plaintext', async () => {
    const enc1 = await encryptSecret(secretText, passphrase);
    const enc2 = await encryptSecret(secretText, passphrase);

    const parsed1: EncryptedPayload = JSON.parse(enc1);
    const parsed2: EncryptedPayload = JSON.parse(enc2);

    expect(parsed1.salt).not.toBe(parsed2.salt);
    expect(parsed1.iv).not.toBe(parsed2.iv);
    expect(parsed1.ciphertext).not.toBe(parsed2.ciphertext);

    expect(await decryptSecret(enc1, passphrase)).toBe(secretText);
    expect(await decryptSecret(enc2, passphrase)).toBe(secretText);
  });

  it('rejects decryption when an incorrect passphrase is provided', async () => {
    const encrypted = await encryptSecret(secretText, passphrase);
    await expect(decryptSecret(encrypted, 'WrongPassphrase!')).rejects.toThrow(
      /Decryption failed/i
    );
  });

  it('rejects decryption when ciphertext or auth tag is tampered', async () => {
    const encrypted = await encryptSecret(secretText, passphrase);
    const parsed: EncryptedPayload = JSON.parse(encrypted);

    // Tamper with the base64 ciphertext
    const rawCipher = globalThis.atob(parsed.ciphertext);
    const tamperedCipher =
      rawCipher.slice(0, -1) +
      String.fromCharCode((rawCipher.charCodeAt(rawCipher.length - 1) ^ 0xff));
    parsed.ciphertext = globalThis.btoa(tamperedCipher);

    await expect(decryptSecret(JSON.stringify(parsed), passphrase)).rejects.toThrow(
      /Decryption failed/i
    );
  });

  it('rejects malformed or invalid payload JSON', async () => {
    await expect(decryptSecret('not-json', passphrase)).rejects.toThrow(
      /Invalid encrypted payload format/i
    );

    const invalidPayload = JSON.stringify({
      version: 2,
      algorithm: 'AES-CBC',
    });
    await expect(decryptSecret(invalidPayload, passphrase)).rejects.toThrow(
      /Unsupported or malformed encrypted payload/i
    );
  });

  it('rejects out-of-range iterations, non-integer iterations, and wrong salt/IV lengths', async () => {
    const encrypted = await encryptSecret(secretText, passphrase);
    const base: EncryptedPayload = JSON.parse(encrypted);

    for (const badIter of [99_999, 2_000_001, 100_000.5]) {
      await expect(
        decryptSecret(JSON.stringify({ ...base, iterations: badIter }), passphrase)
      ).rejects.toThrow(/Unsupported or malformed encrypted payload/i);
    }
    await expect(
      decryptSecret(JSON.stringify({ ...base, salt: globalThis.btoa('short') }), passphrase)
    ).rejects.toThrow(/Unsupported or malformed encrypted payload/i);
    await expect(
      decryptSecret(JSON.stringify({ ...base, iv: globalThis.btoa('short') }), passphrase)
    ).rejects.toThrow(/Unsupported or malformed encrypted payload/i);
  });

  it('computes accurate SHA-256 cryptographic digests', async () => {
    const hash = await hashSecret('hello world');
    // Known SHA-256 for "hello world"
    expect(hash).toBe('b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9');
  });

  it('generates cryptographically secure random tokens of requested length', () => {
    const token1 = generateSecureToken(16);
    expect(token1).toHaveLength(32); // 16 bytes = 32 hex chars
    expect(/^[0-9a-f]{32}$/.test(token1)).toBe(true);

    const token2 = generateSecureToken(32);
    expect(token2).toHaveLength(64); // 32 bytes = 64 hex chars
    expect(/^[0-9a-f]{64}$/.test(token2)).toBe(true);

    expect(token1).not.toBe(token2);

    expect(() => generateSecureToken(0)).toThrow(/positive integer/i);
    expect(() => generateSecureToken(-5)).toThrow(/positive integer/i);
  });
});
