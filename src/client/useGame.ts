import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatLine, ClientMsg, RadioClip, ServerMsg } from "../shared/protocol";
import type { GameEvent, GameView } from "../shared/types";
import type { Creds } from "./api";

export type ConnStatus = "connecting" | "open" | "reconnecting" | "kicked" | "gone";

export interface Toast {
  id: number;
  title: string;
  body: string;
  kind: string;
}

export function useGame(creds: Creds) {
  const [view, setView] = useState<GameView | null>(null);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [clips, setClips] = useState<RadioClip[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const offset = useRef(0);
  const seenEvent = useRef<number | null>(null);
  const queue = useRef<ClientMsg[]>([]);

  const pushToast = useCallback((e: GameEvent | Toast) => {
    const t: Toast = { id: e.id, title: e.title, body: e.body, kind: e.kind };
    setToasts((ts) => [...ts.filter((x) => x.id !== t.id), t].slice(-3));
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== t.id)), 6000);
  }, []);

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const q = new URLSearchParams({ pid: creds.playerId, token: creds.token });
      const ws = new WebSocket(`${proto}//${location.host}/api/games/${creds.code}/ws?${q}`);
      wsRef.current = ws;
      let opened = false;

      ws.onopen = () => {
        opened = true;
        retry = 0;
        setStatus("open");
        for (const m of queue.current.splice(0)) ws.send(JSON.stringify(m));
        ws.send(JSON.stringify({ type: "visibility", visible: document.visibilityState === "visible" }));
        heartbeat = setInterval(() => ws.readyState === 1 && ws.send('{"type":"ping"}'), 25_000);
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as ServerMsg;
        switch (msg.type) {
          case "state": {
            offset.current = msg.serverTime - Date.now();
            const v = msg.view;
            const last = v.events[v.events.length - 1]?.id ?? 0;
            if (seenEvent.current === null) seenEvent.current = last;
            else {
              for (const e of v.events) {
                if (e.id <= seenEvent.current) continue;
                pushToast(e);
                if (e.alert) navigator.vibrate?.([180, 90, 180]);
              }
              seenEvent.current = Math.max(seenEvent.current, last);
            }
            setView(v);
            break;
          }
          case "pong":
            offset.current = msg.serverTime - Date.now();
            break;
          case "history":
            setChat(msg.chat);
            break;
          case "chat":
            setChat((c) => [...c, msg.line].slice(-60));
            break;
          case "radio":
            setClips((c) => [...c, msg.clip].slice(-10));
            navigator.vibrate?.(60);
            break;
          case "error":
            setError(msg.error);
            setTimeout(() => setError(null), 4000);
            break;
          case "kicked":
            closed = true;
            setStatus("kicked");
            break;
        }
      };
      ws.onclose = (ev) => {
        clearInterval(heartbeat);
        if (closed) return;
        if (ev.code === 4001) return setStatus("kicked");
        if (ev.code === 4004) return setStatus("gone");
        // a 403/404 upgrade failure never opens: the game or our seat is gone
        if (!opened && retry >= 3) return setStatus("gone");
        setStatus("reconnecting");
        retry++;
        timer = setTimeout(connect, Math.min(10_000, 500 * 2 ** retry));
      };
    };

    connect();

    const onVis = () => {
      const visible = document.visibilityState === "visible";
      const ws = wsRef.current;
      if (ws?.readyState === 1) ws.send(JSON.stringify({ type: "visibility", visible }));
      // phones often kill sockets in the background; reconnect immediately on return
      if (visible && ws && ws.readyState > 1) {
        clearTimeout(timer);
        retry = 0;
        connect();
      }
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", onVis);
      wsRef.current?.close();
    };
  }, [creds.code, creds.playerId, creds.token, pushToast]);

  const send = useCallback((msg: ClientMsg) => {
    const ws = wsRef.current;
    if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
    else if (msg.type !== "loc" && msg.type !== "ping") queue.current.push(msg);
  }, []);

  const serverNow = useCallback(() => Date.now() + offset.current, []);

  return { view, status, error, toasts, chat, clips, send, serverNow, dismissClip: (id: string) => setClips((c) => c.filter((x) => x.id !== id)) };
}

/** Re-render every `ms` so countdowns tick. */
export function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}
