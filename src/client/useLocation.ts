import { useEffect, useRef, useState } from "react";
import type { LatLng } from "../shared/geo";

export interface MyFix extends LatLng {
  acc: number;
  at: number;
}

export type LocStatus = "idle" | "asking" | "ok" | "denied" | "unavailable";

/**
 * Dev-only: tap the map to move yourself. Lets you test a whole game from a
 * desk with several tabs. Never enabled in production builds.
 */
export const SIM_AVAILABLE = import.meta.env.DEV;
let simListeners: ((p: LatLng) => void)[] = [];
export function isSimulating() {
  return SIM_AVAILABLE && sessionStorage.getItem("scatter:sim") === "1";
}
export function setSimulating(on: boolean) {
  sessionStorage.setItem("scatter:sim", on ? "1" : "0");
  location.reload();
}
export function simulateMove(p: LatLng) {
  sessionStorage.setItem("scatter:simpos", JSON.stringify(p));
  simListeners.forEach((l) => l(p));
}

/**
 * Watches the device position while `active` and reports it through `onFix`.
 * Re-sends at least every 20s so the server knows we are still around.
 */
export function useLocation(active: boolean, onFix: (f: MyFix) => void) {
  const [fix, setFix] = useState<MyFix | null>(null);
  const [status, setStatus] = useState<LocStatus>("idle");
  const cb = useRef(onFix);
  cb.current = onFix;
  const [want, setWant] = useState(() => {
    try {
      return localStorage.getItem("scatter:locok") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!active || !want) return;
    let lastSent = 0;
    let latest: MyFix | null = null;
    const report = (f: MyFix, force = false) => {
      latest = f;
      setFix(f);
      setStatus("ok");
      const now = Date.now();
      if (force || now - lastSent > 3000) {
        lastSent = now;
        cb.current(f);
      }
    };

    if (isSimulating()) {
      const saved = sessionStorage.getItem("scatter:simpos");
      if (saved) report({ ...JSON.parse(saved), acc: 5, at: Date.now() }, true);
      const l = (p: LatLng) => report({ ...p, acc: 5, at: Date.now() }, true);
      simListeners.push(l);
      const t = setInterval(() => latest && report({ ...latest, at: Date.now() }, true), 20_000);
      return () => {
        simListeners = simListeners.filter((x) => x !== l);
        clearInterval(t);
      };
    }

    if (!("geolocation" in navigator)) {
      setStatus("unavailable");
      return;
    }
    setStatus((s) => (s === "ok" ? s : "asking"));
    const onPos = (p: GeolocationPosition) =>
      report({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: p.timestamp });
    const onErr = (e: GeolocationPositionError) => {
      if (e.code === e.PERMISSION_DENIED) setStatus("denied");
    };
    const id = navigator.geolocation.watchPosition(onPos, onErr, {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 30_000,
    });
    // watchPosition goes quiet when you stand still; poke it so the server stays current
    const t = setInterval(() => {
      navigator.geolocation.getCurrentPosition(
        (p) =>
          report({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: p.timestamp }, true),
        onErr,
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
      );
    }, 20_000);
    return () => {
      navigator.geolocation.clearWatch(id);
      clearInterval(t);
    };
  }, [active, want]);

  const enable = () => {
    try {
      localStorage.setItem("scatter:locok", "1");
    } catch {
      /* ignore */
    }
    setWant(true);
  };

  return { fix, status: want ? status : ("idle" as LocStatus), enable };
}
