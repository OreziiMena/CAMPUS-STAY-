import { describe, it, expect } from "vitest";
import { escapeHtml, sanitizeUrl } from "@/lib/email-sanitizer";

describe("Email Content & URL Sanitizer", () => {
  it("should escape unsafe HTML characters in strings", () => {
    const raw = `<script>alert("xss")</script> & 'test'`;
    const escaped = escapeHtml(raw);

    expect(escaped).toBe("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#039;test&#039;");
    expect(escaped).not.toContain("<script>");
  });

  it("should handle empty or null strings safely", () => {
    expect(escapeHtml("")).toBe("");
  });

  it("should accept valid http, https, and relative URLs", () => {
    expect(sanitizeUrl("https://campustent.com/properties")).toBe("https://campustent.com/properties");
    expect(sanitizeUrl("http://localhost:3000/auth")).toBe("http://localhost:3000/auth");
    expect(sanitizeUrl("/dashboard")).toBe("/dashboard");
    expect(sanitizeUrl("mailto:support@campustent.com")).toBe("mailto:support@campustent.com");
  });

  it("should reject malicious javascript: and data: pseudo-protocols", () => {
    expect(sanitizeUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeUrl("vbscript:msgbox(1)")).toBeNull();
  });
});
