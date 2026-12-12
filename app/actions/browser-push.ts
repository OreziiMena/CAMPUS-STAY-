"use server";

import { after } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "./auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { isValidPushDevice } from "@/lib/push-device";
import {
  getPushPreferences, getPushPublicKey, PUSH_DEVICE_COOKIE, pushDeviceId,
  removePushDevice, savePushDevice, sendMarketplaceAlert, sendTestPush,
} from "@/lib/browser-push";
import type { PushPreferences } from "@/lib/push-types";

export async function getBrowserPushSettings(endpoint?: string) {
  const user = await getCurrentUser();
  if (!user) return { status: "signed-out" } as const;
  try {
    const publicKey = await getPushPublicKey();
    if (!publicKey) return { status: "unavailable" } as const;
    const preferences = typeof endpoint === "string" && endpoint.length <= 2048
      ? await getPushPreferences(user.id, pushDeviceId(endpoint))
      : null;
    return { status: "ready", publicKey, preferences } as const;
  } catch {
    return { status: "unavailable" } as const;
  }
}

export async function saveBrowserPush(device: unknown, preferences: PushPreferences) {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Sign in to enable browser notifications." };
  if (!isValidPushDevice(device) || !preferences ||
      typeof preferences.chat !== "boolean" || typeof preferences.property !== "boolean" ||
      typeof preferences.marketplace !== "boolean" ||
      !(preferences.chat || preferences.property || preferences.marketplace)) {
    return { success: false, error: "Choose at least one notification type and try again." };
  }

  const rate = await checkRateLimit("browser-push-preferences", 12, 5, user.id);
  if (!rate.success) return { success: false, error: rate.error };

  try {
    if (!await getPushPublicKey()) return { success: false, error: "Browser notifications are unavailable." };
    const saved = await savePushDevice(user.id, device, {
      chat: preferences.chat, property: preferences.property, marketplace: preferences.marketplace,
    });
    if (!saved) return { success: false, error: "This account has reached its browser notification limit." };

    const id = pushDeviceId(device.endpoint);
    const cookieStore = await cookies();
    cookieStore.set(PUSH_DEVICE_COOKIE, id, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 365,
    });
    if (preferences.marketplace) {
      after(() => sendMarketplaceAlert(user.id, id).catch(() => console.warn("Marketplace push failed")));
    }
    return { success: true };
  } catch {
    return { success: false, error: "Could not save browser notifications. Try again." };
  }
}

export async function disableBrowserPush(endpoint: string) {
  const user = await getCurrentUser();
  if (!user || typeof endpoint !== "string" || endpoint.length > 2048) return { success: false };
  try {
    const id = pushDeviceId(endpoint);
    await removePushDevice(user.id, id);
    const cookieStore = await cookies();
    if (cookieStore.get(PUSH_DEVICE_COOKIE)?.value === id) cookieStore.delete(PUSH_DEVICE_COOKIE);
    return { success: true };
  } catch {
    return { success: false };
  }
}

export async function sendBrowserPushTest(endpoint: string) {
  const user = await getCurrentUser();
  if (!user || typeof endpoint !== "string" || endpoint.length > 2048) {
    return { success: false, error: "Enable notifications on this device first." };
  }

  const rate = await checkRateLimit("browser-push-test", 3, 5, user.id);
  if (!rate.success) return { success: false, error: rate.error };

  try {
    if (await sendTestPush(user.id, pushDeviceId(endpoint))) return { success: true };
    return { success: false, error: "Could not reach this browser subscription. Check your permissions and enable notifications again." };
  } catch {
    return { success: false, error: "Could not send the test notification. Try again." };
  }
}
