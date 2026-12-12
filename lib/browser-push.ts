import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { isValidPushDevice } from "./push-device";
import type { PushDevice, PushPreferences } from "./push-types";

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

export async function sendTestPush(userId: string, deviceId: string) {
  if (!redis) return false;
  const device = await redis.hget<Subscription>(userPrefix + userId, deviceId);
  if (!device) return false;
  const keys = await getVapidKeys();
  if (!keys) return false;

  return deliver(userId, deviceId, device, keys, {
    title: "Campus Tent test notification",
    body: "Browser notifications are working on this device.",
    url: "/",
    tag: "campus-tent-test",
  });
}
