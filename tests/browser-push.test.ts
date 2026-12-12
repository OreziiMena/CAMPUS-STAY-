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
  hgetall: vi.fn(),
  hset: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
  eval: vi.fn(),
  expire: vi.fn(),
  findMany: vi.fn(),
  send: vi.fn(),
}));

vi.mock("@upstash/redis", () => ({ Redis: { fromEnv: () => provider } }));
vi.mock("web-push", () => ({
  generateVAPIDKeys: vi.fn(),
  sendNotification: provider.send,
}));
vi.mock("../lib/prisma", () => ({ default: { user: { findMany: provider.findMany } } }));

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

  it("broadcasts to opted-in devices and reuses receipts after an interrupted batch", async () => {
    const campaign = {
      id: "campaign", title: "Announcement", body: "See what's new.", url: "/marketplace",
      cursor: null, startedAt: "2026-12-12T00:00:00Z", status: "sending", accepted: 0, failed: 0,
    };
    provider.get.mockImplementation(async (key: string) => {
      if (key.endsWith(":active")) return { ...campaign };
      if (key.endsWith(":vapid")) return { publicKey: "public", privateKey: "private" };
      return "student";
    });
    provider.set.mockResolvedValue("OK");
    provider.eval.mockResolvedValue(1);
    provider.expire.mockResolvedValue(1);
    provider.findMany.mockResolvedValue([{ id: "student" }]);
    provider.hgetall.mockResolvedValue({
      optedIn: { endpoint: "https://web.push.apple.com/one", keys, preferences: { marketplace: true } },
      optedOut: { endpoint: "https://web.push.apple.com/two", keys, preferences: { marketplace: false } },
      alreadySent: { endpoint: "https://web.push.apple.com/three", keys, preferences: { marketplace: true } },
    });
    provider.hget.mockImplementation(async (_key: string, field: string) =>
      field === "student:alreadySent" ? "accepted" : null,
    );
    const { sendPushBroadcastBatch } = await import("../lib/browser-push");
    expect(await sendPushBroadcastBatch("campaign")).toMatchObject({ status: "complete", accepted: 2, failed: 0 });
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(provider.send.mock.calls[0][0]).toMatchObject({ endpoint: "https://web.push.apple.com/one" });
    expect(JSON.parse(provider.send.mock.calls[0][1])).toMatchObject({
      title: "Announcement",
      url: "/marketplace",
    });
  });

  it("blocks concurrent broadcast batches when the lease is held", async () => {
    provider.set.mockResolvedValue(null);
    const { sendPushBroadcastBatch } = await import("../lib/browser-push");
    await expect(sendPushBroadcastBatch("campaign")).rejects.toThrow("being updated");
    expect(provider.findMany).not.toHaveBeenCalled();
    expect(provider.send).not.toHaveBeenCalled();
  });
});
