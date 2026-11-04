import crypto from "crypto";
import { getAuthSecret } from "./auth-secret";

/**
 * Derives a deterministic 32-byte key from the application AUTH_SECRET
 */
function getDerivedKey(): Buffer {
  const secret = getAuthSecret();
  return crypto.createHash("sha256").update(secret).digest();
}

/**
 * Encrypts plaintext using AES-256-GCM with a random 12-byte initialization vector.
 * Returns format: "enc:<iv_hex>:<tag_hex>:<ciphertext_hex>"
 */
export function encryptData(plaintext: string): string {
  if (!plaintext) return plaintext;
  const key = getDerivedKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return `enc:${iv.toString("hex")}:${tag.toString("hex")}:${ciphertext.toString("hex")}`;
}

/**
 * Decrypts data encrypted with encryptData.
 * Backwards-compatible: if the input does not start with "enc:", returns it as-is.
 */
export function decryptData(data: string | null | undefined): string {
  if (!data) return "";
  if (!data.startsWith("enc:")) {
    // Legacy plaintext backward compatibility
    return data;
  }

  const parts = data.split(":");
  if (parts.length !== 4) {
    throw new Error("Invalid encrypted payload structure.");
  }

  const [, ivHex, tagHex, cipherHex] = parts;
  const key = getDerivedKey();
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const ciphertext = Buffer.from(cipherHex, "hex");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}
