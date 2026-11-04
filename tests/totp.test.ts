import { describe, it, expect } from "vitest";
import {
  generateTOTPSecret,
  generateTOTPCode,
  verifyTOTPCode,
  getOTPAuthURI,
  generateBackupCodes,
  hashBackupCode,
  verifyBackupCode,
} from "@/lib/totp";

describe("TOTP Two-Factor Authentication Engine", () => {
  it("should generate a valid Base32 secret", () => {
    const secret = generateTOTPSecret();
    expect(secret).toBeDefined();
    expect(secret.length).toBeGreaterThanOrEqual(16);
    expect(/^[A-Z2-7]+$/.test(secret)).toBe(true);
  });

  it("should generate a 6-digit code matching the current time window", () => {
    const secret = generateTOTPSecret();
    const code = generateTOTPCode(secret);

    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTOTPCode(code, secret)).toBe(true);
  });

  it("should verify valid code within ±1 window drift tolerance", () => {
    const secret = generateTOTPSecret();
    const currentCount = Math.floor(Date.now() / 1000 / 30);

    const prevCode = generateTOTPCode(secret, currentCount - 1);
    const currCode = generateTOTPCode(secret, currentCount);
    const nextCode = generateTOTPCode(secret, currentCount + 1);

    expect(verifyTOTPCode(prevCode, secret)).toBe(true);
    expect(verifyTOTPCode(currCode, secret)).toBe(true);
    expect(verifyTOTPCode(nextCode, secret)).toBe(true);
  });

  it("should reject expired code outside window tolerance", () => {
    const secret = generateTOTPSecret();
    const currentCount = Math.floor(Date.now() / 1000 / 30);

    const expiredCode = generateTOTPCode(secret, currentCount - 5);
    expect(verifyTOTPCode(expiredCode, secret)).toBe(false);
  });

  it("should construct valid otpauth URI for authenticator QR codes", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const uri = getOTPAuthURI("user@example.com", secret, "Campus Tent");

    expect(uri).toContain("otpauth://totp/");
    expect(uri).toContain("user%40example.com");
    expect(uri).toContain("secret=JBSWY3DPEHPK3PXP");
    expect(uri).toContain("issuer=Campus%20Tent");
  });

  it("should generate, hash and verify single-use backup recovery codes", () => {
    const codes = generateBackupCodes(8);
    expect(codes.length).toBe(8);

    const hashedCodes = codes.map((c) => hashBackupCode(c));
    const testCode = codes[0];

    const matchIndex = verifyBackupCode(testCode, hashedCodes);
    expect(matchIndex).toBe(0);

    const badMatch = verifyBackupCode("INVALID-CODE-XXXX", hashedCodes);
    expect(badMatch).toBe(-1);
  });
});
