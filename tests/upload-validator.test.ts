import { describe, it, expect } from "vitest";
import { validateFileBuffer } from "@/lib/upload-validator";

describe("Upload File Signature Validator", () => {
  it("should validate a valid JPEG buffer", () => {
    // FF D8 FF E0 + padding
    const jpegBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01]);
    const res = validateFileBuffer(jpegBuffer, "image");

    expect(res.valid).toBe(true);
    expect(res.detectedType).toBe("JPEG");
    expect(res.canonicalMime).toBe("image/jpeg");
  });

  it("should validate a valid PNG buffer", () => {
    // 89 50 4E 47 0D 0A 1A 0A + padding
    const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const res = validateFileBuffer(pngBuffer, "image");

    expect(res.valid).toBe(true);
    expect(res.detectedType).toBe("PNG");
    expect(res.canonicalMime).toBe("image/png");
  });

  it("should validate a valid PDF buffer for documents", () => {
    // %PDF (25 50 44 46) + padding
    const pdfBuffer = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x35, 0x0a, 0x25, 0xd0, 0xd4]);
    const res = validateFileBuffer(pdfBuffer, "document");

    expect(res.valid).toBe(true);
    expect(res.detectedType).toBe("PDF");
    expect(res.canonicalMime).toBe("application/pdf");
  });

  it("should reject executable or arbitrary text disguised as an image", () => {
    const textBuffer = Buffer.from("Hello world, this is a plain text file not an image");
    const res = validateFileBuffer(textBuffer, "image");

    expect(res.valid).toBe(false);
    expect(res.error).toContain("Corrupt or unrecognized file format");
  });

  it("should enforce maximum size restrictions", () => {
    const largeBuffer = Buffer.alloc(11 * 1024 * 1024);
    // Even if header is JPEG
    largeBuffer[0] = 0xff;
    largeBuffer[1] = 0xd8;
    largeBuffer[2] = 0xff;
    largeBuffer[3] = 0xe0;

    const res = validateFileBuffer(largeBuffer, "image", 10 * 1024 * 1024);
    expect(res.valid).toBe(false);
    expect(res.error).toContain("File size exceeds");
  });
});
