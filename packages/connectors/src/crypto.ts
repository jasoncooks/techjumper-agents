import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

const KEY_VERSION_PREFIX = "v1";
let warnedDevKey = false;

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function parseKey(value: string | Buffer): Buffer {
  const key = typeof value === "string"
    ? /^[0-9a-fA-F]{64}$/.test(value)
      ? Buffer.from(value, "hex")
      : Buffer.from(value, "base64")
    : Buffer.from(value);
  if (key.length !== 32) throw new Error("CREDENTIALS_ENCRYPTION_KEY must be 32 bytes (base64 or hex)");
  return key;
}

export function resolveEncryptionKey(value?: string | Buffer): Buffer {
  const configured = value ?? process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (configured !== undefined && configured !== null && configured !== "") {
    try {
      return parseKey(configured);
    } catch (error) {
      if (isProduction()) throw error instanceof Error ? error : new Error(String(error));
      if (!warnedDevKey) {
        warnedDevKey = true;
        console.warn("CREDENTIALS_ENCRYPTION_KEY is invalid; using the labeled development key");
      }
    }
  }
  if (isProduction()) throw new Error("CREDENTIALS_ENCRYPTION_KEY is required in production");
  if (!warnedDevKey) {
    warnedDevKey = true;
    console.warn("CREDENTIALS_ENCRYPTION_KEY is not set; using the labeled development key (not for production)");
  }
  return createHash("sha256").update("techjumper-development-credentials-key").digest();
}

export function assertEncryptionKeyConfigured(): void {
  resolveEncryptionKey();
}

export function encryptSecret(plaintext: string, keyInput?: string | Buffer): string {
  const key = resolveEncryptionKey(keyInput);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [KEY_VERSION_PREFIX, iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(":");
}

export function decryptSecret(ciphertext: string, keyInput?: string | Buffer): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4) throw new Error("invalid encrypted secret");
  const [version, ivPart, tagPart, payloadPart] = parts;
  if (version !== KEY_VERSION_PREFIX) throw new Error(`unsupported secret version: ${version ?? "unknown"}`);
  const key = resolveEncryptionKey(keyInput);
  const iv = Buffer.from(ivPart ?? "", "base64");
  const tag = Buffer.from(tagPart ?? "", "base64");
  const payload = Buffer.from(payloadPart ?? "", "base64");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("invalid encrypted secret");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload), decipher.final()]).toString("utf8");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
