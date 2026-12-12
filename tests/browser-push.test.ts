import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidPushDevice } from "../lib/push-device";

const keys = { p256dh: "B" + "A".repeat(86), auth: "A".repeat(22) };

describe("browser push subscriptions", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/browser-token",
    "https://updates.push.services.mozilla.com/wpush/v2/browser-token",
    "https://web.push.apple.com/browser-token",
  ])("accepts a supported browser endpoint %s", (endpoint) => {
    expect(isValidPushDevice({ endpoint, keys })).toBe(true);
  });

  it.each([
    "https://fcm.googleapis.com.example.com/browser-token",
    "https://web.push.apple.com@localhost/browser-token",
    "https://127.0.0.1/browser-token",
    "http://web.push.apple.com/browser-token",
    "https://web.push.apple.com:8080/browser-token",
    "https://web.push.apple.com/browser-token#fragment",
  ])("rejects an invalid destination %s", (endpoint) => {
    expect(isValidPushDevice({ endpoint, keys })).toBe(false);
  });

  it("rejects malformed encryption keys", () => {
    expect(isValidPushDevice({ endpoint: "https://web.push.apple.com/abc", keys: { ...keys, auth: "invalid" } })).toBe(false);
  });
});

const provider = vi.hoisted(() => ({
  get: vi.fn(),
  hget: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
  send: vi.fn(),
}));

vi.mock("@upstash/redis", () => ({ Redis: { fromEnv: () => provider } }));
vi.mock("web-push", () => ({
  generateVAPIDKeys: vi.fn(),
  sendNotification: provider.send,
}));

describe("Marketplace announcement", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.invalid");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test");
    vi.stubEnv("VERCEL_ENV", "");
    provider.get.mockImplementation(async (key: string) =>
      key.endsWith(":vapid") ? { publicKey: "public", privateKey: "private" } : "student",
    );
  });

  afterEach(() => vi.unstubAllEnvs());

  it("only sends once for concurrent saves of the same browser subscription", async () => {
    provider.hget.mockResolvedValue({
      endpoint: "https://web.push.apple.com/browser-token",
      keys,
      preferences: { chat: false, property: false, marketplace: true },
    });
    provider.set.mockResolvedValueOnce("OK").mockResolvedValueOnce(null).mockResolvedValueOnce("OK");
    const { sendMarketplaceAlert } = await import("../lib/browser-push");
    await Promise.all([
      sendMarketplaceAlert("student", "device"),
      sendMarketplaceAlert("student", "device"),
    ]);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(provider.send.mock.calls[0][1])).toMatchObject({
      title: "Campus Tent marketplace is coming",
      url: "/marketplace",
    });
  });

  it("skips subscriptions that opted out of announcements", async () => {
    provider.hget.mockResolvedValue({ preferences: { marketplace: false } });
    const { sendMarketplaceAlert } = await import("../lib/browser-push");
    await sendMarketplaceAlert("student", "device");
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("sends a fixed test notification to the selected subscription", async () => {
    const endpoint = "https://web.push.apple.com/browser-token";
    provider.hget.mockResolvedValue({ endpoint, keys });
    const { sendTestPush } = await import("../lib/browser-push");
    expect(await sendTestPush("student", "device")).toBe(true);
    expect(provider.hget).toHaveBeenCalledWith(expect.stringContaining(":user:student"), "device");
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(provider.send.mock.calls[0][1])).toMatchObject({
      title: "Campus Tent test notification",
    });
  });

  it("skips test delivery if the browser is no longer owned by the account", async () => {
    provider.hget.mockResolvedValue({ endpoint: "https://web.push.apple.com/browser-token", keys });
    provider.get.mockResolvedValueOnce({ publicKey: "public", privateKey: "private" }).mockResolvedValueOnce("another-account");
    const { sendTestPush } = await import("../lib/browser-push");
    expect(await sendTestPush("student", "device")).toBe(false);
    expect(provider.send).not.toHaveBeenCalled();
  });
});
