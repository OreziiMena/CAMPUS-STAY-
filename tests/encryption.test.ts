import { describe, it, expect } from "vitest";
import { encryptData, decryptData } from "@/lib/encryption";

describe("AES-256-GCM Encryption Utility", () => {
  it("should encrypt plaintext into an enc format", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const encrypted = encryptData(secret);

    expect(encrypted).toBeDefined();
    expect(encrypted.startsWith("enc:")).toBe(true);
    const parts = encrypted.split(":");
    expect(parts.length).toBe(4); // ["enc", iv, tag, ciphertext]
  });

  it("should successfully roundtrip encrypt and decrypt secret", () => {
    const rawSecret = "JBSWY3DPEHPK3PXP";
    const encrypted = encryptData(rawSecret);
    const decrypted = decryptData(encrypted);

    expect(decrypted).toBe(rawSecret);
  });

  it("should gracefully handle legacy plaintext without enc:v1 prefix", () => {
    const legacyPlain = "LEGACY_PLAINTEXT_SECRET_12345";
    const decrypted = decryptData(legacyPlain);

    expect(decrypted).toBe(legacyPlain);
  });

  it("should handle empty strings and falsy values safely", () => {
    expect(encryptData("")).toBe("");
    expect(decryptData("")).toBe("");
  });

  it("should fail or reject tampered ciphertext", () => {
    const encrypted = encryptData("SUPER_SECRET");
    const tampered = encrypted.slice(0, -4) + "0000";

    expect(() => decryptData(tampered)).toThrow();
  });
});
