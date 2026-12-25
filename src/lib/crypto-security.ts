/**
 * Authenticated Web Crypto Security Utilities
 * Zero-dependency module leveraging standard Web Crypto API (SubtleCrypto).
 * Provides PBKDF2-SHA256 key derivation and authenticated AES-GCM-256 encryption.
 */

export interface EncryptedPayload {
  version: 1;
  algorithm: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64
  iv: string; // base64
  ciphertext: string; // base64 (includes 128-bit auth tag)
}

const DEFAULT_ITERATIONS = 100_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;
const KEY_BIT_LENGTH = 256;
const TAG_BIT_LENGTH = 128;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = globalThis.atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is not available in this environment');
  }
  return subtle;
}

/**
 * Encrypts a plaintext string with a passphrase using PBKDF2-SHA256 and AES-GCM-256.
 * Returns a serialized JSON string representing EncryptedPayload.
 */
export async function encryptSecret(plaintext: string, passphrase: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));

  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  const key = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: DEFAULT_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: KEY_BIT_LENGTH },
    false,
    ['encrypt', 'decrypt']
  );

  const encryptedBuffer = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      tagLength: TAG_BIT_LENGTH,
    },
    key,
    encoder.encode(plaintext)
  );

  const payload: EncryptedPayload = {
    version: 1,
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: DEFAULT_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };

  return JSON.stringify(payload);
}

/**
 * Decrypts a serialized EncryptedPayload using the provided passphrase.
 * Throws an Error if authentication fails or payload is tampered.
 */
export async function decryptSecret(payloadString: string, passphrase: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();

  let payload: EncryptedPayload;
  try {
    payload = JSON.parse(payloadString);
  } catch {
    throw new Error('Invalid encrypted payload format');
  }

  if (
    !payload ||
    payload.version !== 1 ||
    payload.algorithm !== 'AES-GCM-256' ||
    payload.kdf !== 'PBKDF2-SHA256' ||
    typeof payload.salt !== 'string' ||
    typeof payload.iv !== 'string' ||
    typeof payload.ciphertext !== 'string' ||
    typeof payload.iterations !== 'number' ||
    !Number.isInteger(payload.iterations) ||
    payload.iterations < MIN_ITERATIONS ||
    payload.iterations > MAX_ITERATIONS
  ) {
    throw new Error('Unsupported or malformed encrypted payload');
  }

  const salt = base64ToBytes(payload.salt);
  const iv = base64ToBytes(payload.iv);
  const ciphertext = base64ToBytes(payload.ciphertext);

  if (salt.byteLength !== SALT_BYTE_LENGTH || iv.byteLength !== IV_BYTE_LENGTH) {
    throw new Error('Unsupported or malformed encrypted payload');
  }

  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  const key = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: payload.iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: KEY_BIT_LENGTH },
    false,
    ['encrypt', 'decrypt']
  );

  try {
    const decryptedBuffer = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        tagLength: TAG_BIT_LENGTH,
      },
      key,
      ciphertext as BufferSource
    );
    return new TextDecoder().decode(decryptedBuffer);
  } catch {
    throw new Error('Decryption failed: invalid passphrase or corrupted payload');
  }
}

/**
 * Computes a standard SHA-256 cryptographic digest of a secret string, returning lowercase hex.
 */
export async function hashSecret(secret: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const digestBuffer = await subtle.digest('SHA-256', encoder.encode(secret));
  const digestBytes = Array.from(new Uint8Array(digestBuffer));
  return digestBytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Generates cryptographically secure random token formatted as a hexadecimal string.
 * @param byteLength Number of random bytes to generate (default: 32 bytes -> 64 hex characters)
 */
export function generateSecureToken(byteLength: number = 32): string {
  if (byteLength <= 0 || !Number.isInteger(byteLength)) {
    throw new Error('byteLength must be a positive integer');
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(byteLength));
  const array = Array.from(bytes);
  return array.map((b) => b.toString(16).padStart(2, '0')).join('');
}
