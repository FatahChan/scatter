import { useEffect, useState } from "react";
import { vapidKey, type Creds } from "./api";

/* ---------------- platform detection ---------------- */

export type Platform =
  | "installed"
  | "android"
  | "ios-safari"
  | "ios-other"
  | "in-app"
  | "desktop";

export function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function detectPlatform(): Platform {
  if (isStandalone()) return "installed";
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (/FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|musical_ly|Bytedance|WhatsApp|Telegram|MicroMessenger|; wv\)/i.test(ua))
    return "in-app";
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) ? "ios-other" : "ios-safari";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

/* ---------------- install prompt (Chrome / Android) ---------------- */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e as BeforeInstallPromptEvent;
  installListeners.forEach((l) => l());
});
window.addEventListener("appinstalled", () => {
  deferred = null;
  installListeners.forEach((l) => l());
});

export function useInstallPrompt() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    installListeners.add(l);
    return () => void installListeners.delete(l);
  }, []);
  return deferred
    ? async () => {
        await deferred!.prompt();
        await deferred!.userChoice;
        deferred = null;
        installListeners.forEach((l) => l());
      }
    : null;
}

/* ---------------- service worker + push ---------------- */

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (import.meta.env.DEV) return; // keep dev reloads simple
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("sw failed", e));
  });
}

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export type PushState = "unsupported" | "needs-install" | "off" | "on" | "denied";

export function pushState(): PushState {
  if (!pushSupported()) {
    const p = detectPlatform();
    return p === "ios-safari" || p === "ios-other" ? "needs-install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" ? "on" : "off";
}

/*
 * Safari only lets pushManager.subscribe() run while the tap is still
 * "fresh": any await before it (permission prompt, fetching the key,
 * waiting for the worker) and it fails with "User denied push permission".
 * So the worker and key are fetched ahead of time, and subscribe() is the
 * very first thing the tap does. It shows the permission prompt itself.
 */
let prepared: { reg: ServiceWorkerRegistration; key: Uint8Array<ArrayBuffer> } | null = null;

export function preparePush() {
  if (!pushSupported() || prepared) return;
  Promise.all([navigator.serviceWorker.ready, vapidKey()])
    .then(([reg, key]) => (prepared = { reg, key: urlB64ToUint8Array(key) }))
    .catch((e) => console.warn("push prep failed", e));
}

/** Call straight from a tap handler. Subscribes and tells the service worker who we are. */
export async function enablePush(creds: Creds): Promise<PushSubscriptionJSON | null> {
  if (!pushSupported()) return null;
  let sub: PushSubscription;
  if (prepared) {
    sub = await prepared.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: prepared.key });
  } else {
    // not ready yet (slow network): fine on Chrome, Safari may refuse
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return null;
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("the app's background worker didn't start; reload and try again")), 10_000),
      ),
    ]);
    sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(await vapidKey()) }));
  }
  tellServiceWorker(creds);
  return sub.toJSON();
}

/** True only if this device really has a push subscription, not just permission. */
export async function hasPushSubscription(): Promise<boolean> {
  if (!pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!(await reg?.pushManager.getSubscription());
  } catch {
    return false;
  }
}

/** Existing subscription, if notifications were already enabled earlier. */
export async function currentPush(creds: Creds): Promise<PushSubscriptionJSON | null> {
  if (!pushSupported() || Notification.permission !== "granted") return null;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) tellServiceWorker(creds);
  return sub?.toJSON() ?? null;
}

function tellServiceWorker(creds: Creds) {
  navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: "creds", creds }));
}

function urlB64ToUint8Array(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/* ---------------- keep the screen on ---------------- */

export function useWakeLock(on: boolean) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const get = async () => {
      try {
        lock = await navigator.wakeLock.request("screen");
        if (cancelled) return lock.release();
        setHeld(true);
        lock.addEventListener("release", () => setHeld(false));
      } catch {
        setHeld(false);
      }
    };
    get();
    // the lock is dropped whenever the page is hidden; grab it again on return
    const onVis = () => document.visibilityState === "visible" && get();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      lock?.release().catch(() => {});
      setHeld(false);
    };
  }, [on]);
  return held;
}
