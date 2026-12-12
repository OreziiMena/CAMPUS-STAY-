import { createHash, randomUUID } from "node:crypto";
import { Redis } from "@upstash/redis";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { isValidPushDevice } from "./push-device";
import type { PushBroadcastDraft, PushBroadcastProgress, PushDevice, PushPreferences } from "./push-types";
import prisma from "./prisma";

const redis = process.env.VERCEL_ENV !== "preview" &&
  process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  ? Redis.fromEnv()
  : null;

const prefix = `campus-tent:push:${process.env.NODE_ENV === "production" ? "prod" : "dev"}`;
const userPrefix = `${prefix}:user:`;
const vapidKey = `${prefix}:vapid`;
export const PUSH_DEVICE_COOKIE = "campus_push_device";

type Subscription = PushDevice & { preferences: PushPreferences };
type Vapid = ReturnType<typeof generateVAPIDKeys>;
type Alert = { title: string; body: string; url: string; tag: string };

export const marketplaceAlert: Alert = {
  title: "Campus Tent marketplace is coming",
  body: "See what’s coming to Campus Tent.",
  url: "/marketplace",
  tag: "marketplace-coming-v1",
};

export function pushDeviceId(endpoint: string) {
  return createHash("sha256").update(endpoint).digest("hex");
}

function ownerKey(deviceId: string) {
  return `${prefix}:owner:${deviceId}`;
}

async function getVapidKeys(): Promise<Vapid | null> {
  if (!redis) return null;
  const saved = await redis.get<Vapid>(vapidKey);
  if (saved) return saved;

  // Keep the same signing key across deployments and concurrent cold starts.
  const generated = generateVAPIDKeys();
  const created = await redis.set(vapidKey, generated, { nx: true });
  return created ? generated : redis.get<Vapid>(vapidKey);
}

export async function getPushPublicKey() {
  return (await getVapidKeys())?.publicKey ?? null;
}

export async function getPushPreferences(userId: string, deviceId: string) {
  if (!redis) return null;
  const device = await redis.hget<Subscription>(userPrefix + userId, deviceId);
  return device?.preferences ?? null;
}

export async function savePushDevice(userId: string, device: PushDevice, preferences: PushPreferences) {
  if (!redis) return false;
  const id = pushDeviceId(device.endpoint);
  const subscription: Subscription = { endpoint: device.endpoint, keys: device.keys, preferences };
  // A shared browser can have one active account owner for the same endpoint.
  const saved = await redis.eval<string[], number>(
    `local previousOwner = redis.call("GET", KEYS[1])
     if redis.call("HEXISTS", KEYS[2], ARGV[1]) == 0 and redis.call("HLEN", KEYS[2]) >= 12 then
       return 0
     end
     if previousOwner and previousOwner ~= ARGV[2] then
       redis.call("HDEL", ARGV[3] .. previousOwner, ARGV[1])
     end
     redis.call("SET", KEYS[1], ARGV[2])
     redis.call("HSET", KEYS[2], ARGV[1], ARGV[4])
     return 1`,
    [ownerKey(id), userPrefix + userId],
    [id, userId, userPrefix, JSON.stringify(subscription)],
  );
  return saved === 1;
}

export async function removePushDevice(userId: string, deviceId: string) {
  if (!redis || !/^[a-f0-9]{64}$/.test(deviceId)) return;
  await redis.eval(
    `if redis.call("GET", KEYS[1]) == ARGV[1] then redis.call("DEL", KEYS[1]) end
     return redis.call("HDEL", KEYS[2], ARGV[2])`,
    [ownerKey(deviceId), userPrefix + userId],
    [userId, deviceId],
  );
}

async function deliver(userId: string, deviceId: string, subscription: Subscription, keys: Vapid, alert: Alert) {
  if (!redis || !isValidPushDevice(subscription) ||
      await redis.get<string>(ownerKey(deviceId)) !== userId) return false;
  try {
    await sendNotification(subscription, JSON.stringify(alert), {
      vapidDetails: { subject: "mailto:support@campustent.com", ...keys },
      TTL: 60 * 60,
      timeout: 8000,
    });
    return true;
  } catch (error) {
    const status = typeof error === "object" && error !== null && "statusCode" in error
      ? error.statusCode
      : undefined;
    if (status === 404 || status === 410) {
      await removePushDevice(userId, deviceId);
    } else {
      console.warn("Browser push delivery failed", typeof status === "number" ? status : "network error");
    }
    return false;
  }
}

export async function sendMarketplaceAlert(userId: string, deviceId: string) {
  if (!redis) return;
  const device = await redis.hget<Subscription>(userPrefix + userId, deviceId);
  if (!device?.preferences.marketplace) return;

  const keys = await getVapidKeys();
  if (!keys) return;
  const marker = `${prefix}:sent:${marketplaceAlert.tag}:${deviceId}`;
  // Concurrent saves must not send the same announcement twice.
  if (!await redis.set(marker, "pending", { nx: true, ex: 60 })) return;
  try {
    if (await deliver(userId, deviceId, device, keys, marketplaceAlert)) {
      await redis.set(marker, "sent");
      return;
    }
  } catch {
    console.warn("Marketplace push could not be delivered");
  }
  await redis.del(marker);
}

export async function sendUserPush(userId: string, category: "chat" | "property", alert: Alert) {
  if (!redis) return;
  const devices = await redis.hgetall<Record<string, Subscription>>(userPrefix + userId);
  const recipients = Object.entries(devices ?? {}).filter(([, subscription]) => subscription.preferences[category]);
  if (!recipients.length) return;
  const keys = await getVapidKeys();
  if (!keys) return;
  await Promise.allSettled(recipients.map(([id, subscription]) => deliver(userId, id, subscription, keys, alert)));
}

type Campaign = PushBroadcastProgress & { cursor: string | null; startedAt: string };
const campaignKey = `${prefix}:broadcast:active`;
const campaignLock = `${prefix}:broadcast:lock`;

function progress(campaign: Campaign | null): PushBroadcastProgress | null {
  if (!campaign) return null;
  const { id, status, title, body, url, accepted, failed } = campaign;
  return { id, status, title, body, url, accepted, failed };
}

async function withCampaignLock<T>(work: (store: Redis) => Promise<T>) {
  if (!redis) throw new Error("Browser notifications are unavailable.");
  const token = randomUUID();
  if (!await redis.set(campaignLock, token, { nx: true, ex: 90 })) {
    throw new Error("A broadcast is being updated. Wait a moment and continue.");
  }
  try {
    return await work(redis);
  } finally {
    await redis.eval(
      `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end
       return 0`,
      [campaignLock],
      [token],
    ).catch(() => console.warn("Browser push broadcast lock release failed"));
  }
}

export async function getPushBroadcast() {
  if (!redis) throw new Error("Browser notifications are unavailable.");
  return progress(await redis.get<Campaign>(campaignKey));
}

export async function createPushBroadcast(draft: PushBroadcastDraft) {
  return withCampaignLock(async (store) => {
    const existing = await store.get<Campaign>(campaignKey);
    if (existing?.status === "sending") {
      throw new Error("Continue the current broadcast before starting another.");
    }
    const campaign: Campaign = {
      ...draft,
      id: randomUUID(),
      cursor: null,
      startedAt: new Date().toISOString(),
      status: "sending",
      accepted: 0,
      failed: 0,
    };
    await store.set(campaignKey, campaign);
    return progress(campaign)!;
  });
}

export async function sendPushBroadcastBatch(id: string) {
  return withCampaignLock(async (store) => {
    const campaign = await store.get<Campaign>(campaignKey);
    if (!campaign || campaign.id !== id) throw new Error("This broadcast is no longer current.");
    if (campaign.status === "complete") return progress(campaign)!;

    const keys = await getVapidKeys();
    if (!keys) throw new Error("Browser notifications are unavailable.");
    const batchSize = 8;
    const users = await prisma.user.findMany({
      where: {
        deletedAt: null,
        createdAt: { lte: new Date(campaign.startedAt) },
        ...(campaign.cursor ? { id: { gt: campaign.cursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: batchSize,
      select: { id: true },
    });
    const outcomesKey = `${prefix}:broadcast:outcomes:${id}`;
    const alert = { title: campaign.title, body: campaign.body, url: campaign.url, tag: `broadcast-${id}` };
    const results = await Promise.allSettled(users.map(async ({ id: userId }) => {
      const subscriptions = await store.hgetall<Record<string, Subscription>>(userPrefix + userId);
      const eligible = Object.entries(subscriptions ?? {}).filter(([, device]) => device.preferences.marketplace);
      return Promise.allSettled(eligible.map(async ([deviceId, subscription]) => {
        const receiptId = `${userId}:${deviceId}`;
        const receipt = await store.hget<"accepted" | "failed">(outcomesKey, receiptId);
        if (receipt) return receipt;
        const outcome = await deliver(userId, deviceId, subscription, keys, alert) ? "accepted" : "failed";
        await store.hset(outcomesKey, { [receiptId]: outcome });
        return outcome;
      }));
    }));

    for (const user of results) {
      if (user.status === "rejected") throw user.reason;
      for (const receipt of user.value) {
        if (receipt.status === "rejected") throw receipt.reason;
        campaign[receipt.value] += 1;
      }
    }
    campaign.cursor = users.at(-1)?.id ?? campaign.cursor;
    if (users.length < batchSize) campaign.status = "complete";
    await store.set(campaignKey, campaign);
    if (campaign.status === "complete") await store.expire(outcomesKey, 60 * 60 * 24 * 7).catch(() => {});
    return progress(campaign)!;
  });
}
