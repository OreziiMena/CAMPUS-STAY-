import type { PushDevice } from "./push-types";

const pushHosts = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

export function isValidPushDevice(device: unknown): device is PushDevice {
  if (typeof device !== "object" || device === null || !("endpoint" in device) || !("keys" in device)) {
    return false;
  }

  const { endpoint, keys } = device;
  if (typeof endpoint !== "string" || endpoint.length > 2048 || typeof keys !== "object" || keys === null) {
    return false;
  }

  try {
    const url = new URL(endpoint);
    const allowedHost = pushHosts.has(url.hostname) || url.hostname.endsWith(".push.apple.com") ||
      url.hostname.endsWith(".notify.windows.com");
    if (url.protocol !== "https:" || !allowedHost || url.username || url.password || url.port || url.hash ||
        url.pathname === "/" || url.href !== endpoint) return false;
  } catch {
    return false;
  }

  return "p256dh" in keys && typeof keys.p256dh === "string" && /^B[A-Za-z0-9_-]{86}$/.test(keys.p256dh) &&
    "auth" in keys && typeof keys.auth === "string" && /^[A-Za-z0-9_-]{22}$/.test(keys.auth);
}
