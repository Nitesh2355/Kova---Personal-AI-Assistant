import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

export interface EncryptedSecretPayload {
  encryptedKey: string;
  iv: string;
  authTag: string;
}

export class EncryptionConfigError extends Error {
  readonly code = 'ENCRYPTION_NOT_CONFIGURED';
  constructor(message: string) {
    super(message);
    this.name = 'EncryptionConfigError';
  }
}

/**
 * Derives a 32-byte AES-256 key strictly from process.env.ENCRYPTION_SECRET.
 * Accepts:
 * - 64-character hex string (exact 32 bytes, e.g. `openssl rand -hex 32`)
 * - 44-character base64 string decoding to 32 bytes (e.g. `openssl rand -base64 32`)
 * - Any high-entropy passphrase >= 32 characters (SHA-256 hashed to 32 bytes)
 *
 * Fails closed if ENCRYPTION_SECRET is missing or too short; never uses a hardcoded fallback.
 */
function resolveMasterKey(): Buffer {
  const raw = process.env.ENCRYPTION_SECRET?.trim() || '';
  if (!raw || raw.length < 32) {
    throw new EncryptionConfigError(
      'Server encryption secret (ENCRYPTION_SECRET) is not configured. Add a 32-byte random ENCRYPTION_SECRET in your server environment.',
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  if (/^[A-Za-z0-9+/=]{43,48}$/.test(raw)) {
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === 32) {
      return decoded;
    }
  }

  return createHash('sha256').update(raw, 'utf8').digest();
}

export function isEncryptionConfigured(): boolean {
  try {
    resolveMasterKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypts a plaintext API key using AES-256-GCM with a fresh random 12-byte IV
 * and additional authenticated data (AAD) binding the ciphertext to user + provider.
 */
export function encryptApiKey(plaintext: string, aad: string): EncryptedSecretPayload {
  const cleaned = plaintext.trim();
  if (!cleaned) {
    throw new Error('API key cannot be empty.');
  }

  const masterKey = resolveMasterKey();
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, masterKey, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(cleaned, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedKey: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

/**
 * Decrypts a stored AES-256-GCM API key strictly on the server immediately before use.
 */
export function decryptApiKey(payload: EncryptedSecretPayload, aad: string): string {
  const masterKey = resolveMasterKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  const ciphertext = Buffer.from(payload.encryptedKey, 'base64');

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Stored credential metadata is malformed.');
  }

  const decipher = createDecipheriv(ALGORITHM, masterKey, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Produces a safe, non-reversible masked display value such as `sk-••••••••1234` or `AIza••••••••9x2Q`.
 */
export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 8) {
    return '••••••••';
  }
  const suffix = trimmed.slice(-4);
  if (trimmed.startsWith('sk-proj-')) {
    return `sk-proj-••••••••${suffix}`;
  }
  if (trimmed.startsWith('sk-')) {
    return `sk-••••••••${suffix}`;
  }
  if (trimmed.startsWith('AIza')) {
    return `AIza••••••••${suffix}`;
  }
  const prefix = trimmed.slice(0, 3);
  return `${prefix}••••••••${suffix}`;
}

/**
 * Scrubs any known API key patterns or auth tokens from error messages before logging or returning.
 */
export function sanitizeSecretText(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/sk-(?:proj-|or-v1-|live-|test-|ant-)?[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\b(?:gsk|xai|nvapi|r8|hf)_[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bxai-[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}
