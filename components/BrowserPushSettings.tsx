"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { disableBrowserPush, getBrowserPushSettings, saveBrowserPush, sendBrowserPushTest } from "@/app/actions/browser-push";
import type { PushPreferences } from "@/lib/push-types";
import styles from "./BrowserPushSettings.module.css";

const categories = [
  ["chat", "Chat replies"],
  ["property", "Property availability updates"],
  ["marketplace", "Marketplace announcements"],
] as const;

const noAlerts = { chat: false, property: false, marketplace: false };
const initialSettings = { chat: true, property: true, marketplace: true };

function decodePublicKey(key: string) {
  const value = key.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(value.padEnd(Math.ceil(value.length / 4) * 4, "=")), (byte) => byte.charCodeAt(0));
}

export default function BrowserPushSettings({ marketplace = false }: { marketplace?: boolean }) {
  const registration = useRef<ServiceWorkerRegistration>(null);
  const publicKey = useRef("");
  const [state, setState] = useState<"loading" | "ready" | "signed-out" | "unavailable" | "unsupported">("loading");
  const [preferences, setPreferences] = useState<PushPreferences>(initialSettings);
  const [saved, setSaved] = useState<PushPreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState("unsupported");
        return;
      }

      await navigator.serviceWorker.register("/push-sw.js", { scope: "/", updateViaCache: "none" });
      const worker = await navigator.serviceWorker.ready;
      const subscription = await worker.pushManager.getSubscription();
      const result = await getBrowserPushSettings(subscription?.endpoint);
      if (cancelled) return;
      if (result.status === "ready") {
        registration.current = worker;
        publicKey.current = result.publicKey;
        setSaved(result.preferences);
        setPreferences(result.preferences ?? initialSettings);
      }
      setState(result.status);
    }

    void initialize().catch(() => {
      if (!cancelled) setState("unavailable");
    });
    return () => { cancelled = true; };
  }, []);

  async function enable(next: PushPreferences) {
    const worker = registration.current;
    if (!worker || busy) return;
    const hasAlerts = next.chat || next.property || next.marketplace;
    setBusy(true);
    setMessage("");
    try {
      if (!hasAlerts) {
        const subscription = await worker.pushManager.getSubscription();
        if (subscription) {
          const result = await disableBrowserPush(subscription.endpoint);
          if (!result.success) throw new Error("Could not turn off browser notifications.");
          await subscription.unsubscribe();
        }
        setSaved(null);
        setPreferences(initialSettings);
        setMessage("Browser notifications are off.");
        return;
      }

      if (Notification.permission === "denied") {
        setMessage("Allow notifications in your browser or device settings, then try again.");
        return;
      }

      // Invoke subscribe directly from the click so iOS preserves the user gesture.
      const subscription = await worker.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodePublicKey(publicKey.current),
      });
      const result = await saveBrowserPush(subscription.toJSON(), next);
      if (!result.success) throw new Error(result.error || "Could not save browser notifications.");
      setSaved(next);
      setPreferences(next);
      setMessage("Notification preferences saved.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setMessage("Notification permission was declined. You can enable it in your browser or device settings.");
      } else {
        setMessage(error instanceof Error ? error.message : "Could not update browser notifications.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const subscription = await registration.current?.pushManager.getSubscription();
      if (!subscription) throw new Error("Enable notifications on this device first.");
      const result = await sendBrowserPushTest(subscription.endpoint);
      if (!result.success) throw new Error(result.error || "Could not send the test notification.");
      setMessage("Test sent to this browser. Check your device’s notifications.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not send the test notification.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-label={marketplace ? "Marketplace notifications" : "Browser notifications"}>
      {!marketplace && <h3>Browser notifications</h3>}
      {state === "loading" && <p role="status">Checking browser notifications…</p>}
      {state === "unsupported" && (
        <p>On iPhone or iPad, add Campus Tent to your Home Screen and open it from there to enable notifications. On other devices, use a browser that supports Web Push.</p>
      )}
      {state === "signed-out" && <Link href="/auth/login">Sign in to enable notifications</Link>}
      {state === "unavailable" && <p>Browser notifications are currently unavailable.</p>}
      {state === "ready" && (
        marketplace ? (
          <>
            {!saved && <p>Get Marketplace announcements, chat replies, and property updates.</p>}
            <button
              type="button"
              disabled={busy}
              onClick={() => enable(saved ? { ...saved, marketplace: !saved.marketplace } : initialSettings)}
            >
              {saved?.marketplace ? "Turn off Marketplace alerts" : saved ? "Notify me about Marketplace" : "Enable notifications"}
            </button>
          </>
        ) : (
          <>
            <fieldset disabled={busy}>
              <legend className={styles.legend}>Notify me about</legend>
              {categories.map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={preferences[key]}
                    onChange={(event) => setPreferences({ ...preferences, [key]: event.target.checked })}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <div className={styles.actions}>
              <button
                type="button"
                disabled={busy || (!saved && !(preferences.chat || preferences.property || preferences.marketplace))}
                onClick={() => enable(preferences)}
              >
                {saved ? "Save notification preferences" : "Enable browser notifications"}
              </button>
              {saved && <button type="button" disabled={busy} onClick={() => enable(noAlerts)}>Turn off</button>}
            </div>
          </>
        )
      )}
      {state === "ready" && saved && (
        <button type="button" disabled={busy} onClick={sendTest}>Send test notification</button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
