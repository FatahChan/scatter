import { DurableObject } from "cloudflare:workers";
import {
  addPlayer,
  advance,
  answerClaim,
  claimTag,
  cleanName,
  createGame,
  endGame,
  eventIsFor,
  nextWakeAt,
  removePlayer,
  setTeam,
  shuffleTeams,
  startGame,
  tagSelf,
  updateLocation,
  updateSettings,
  viewFor,
  type Result,
} from "../shared/game";
import type { GameState, Team } from "../shared/types";
import { MAX_CLIP_BYTES, MAX_CLIP_MS, type ChatLine, type ClientMsg, type PushSub, type ServerMsg } from "../shared/protocol";
import { keyStore, sendTickle, type VapidKeys } from "./push";

/** Games (and everything in them) are deleted this long after creation. */
const GAME_TTL_MS = 7 * 24 * 3600_000;
const LOC_MIN_INTERVAL_MS = 2_000;
const PERSIST_EVERY_MS = 10_000;
const MAX_CHAT = 60;

interface Notice {
  title: string;
  body: string;
  t: number;
  kind: string;
}

interface Stored {
  game: GameState;
  tokens: Record<string, string>;
  push: Record<string, PushSub>;
  notices: Record<string, Notice[]>;
  lastNotice: Record<string, Notice>;
  chat: Record<Team, ChatLine[]>;
  alertedSeq: number;
  origin: string;
}

interface Attachment {
  pid: string;
}

const randomId = (bytes = 12) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

export class GameRoom extends DurableObject<Env> {
  private data: Stored | null = null;
  private lastSent = new WeakMap<WebSocket, string>();
  private lastLocAt = new Map<string, number>();
  private lastPersist = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.data = (await ctx.storage.get<Stored>("data")) ?? null;
    });
  }

  /* ---------------- RPC from the Worker ---------------- */

  async create(code: string, rawName: string): Promise<{ playerId: string; token: string } | { error: string } | null> {
    if (this.data) return null; // code already taken
    const name = cleanName(rawName);
    if (!name) return { error: "Pick a name." };
    const now = Date.now();
    const playerId = randomId(8);
    const token = randomId();
    this.data = {
      game: createGame(code, playerId, name, now, crypto.getRandomValues(new Uint32Array(1))[0]),
      tokens: { [playerId]: token },
      push: {},
      notices: {},
      lastNotice: {},
      chat: { hunter: [], runner: [] },
      alertedSeq: 0,
      origin: "",
    };
    await this.persist();
    await this.ctx.storage.setAlarm(now + GAME_TTL_MS);
    return { playerId, token };
  }

  async join(
    rawName: string,
    playerId?: string,
    token?: string,
  ): Promise<{ playerId: string; token: string } | { error: string }> {
    const d = this.data;
    if (!d) return { error: "No game with that code." };
    if (playerId && token && d.tokens[playerId] === token && d.game.players[playerId]) {
      return { playerId, token };
    }
    const name = cleanName(rawName);
    if (!name) return { error: "Pick a name." };
    const id = randomId(8);
    const res = addPlayer(d.game, id, name, Date.now());
    if (!res.ok) return { error: res.error };
    d.tokens[id] = randomId();
    await this.afterChange(true);
    return { playerId: id, token: d.tokens[id] };
  }

  /** Called by the service worker after a push tickle. */
  async takeNotices(playerId: string, token: string): Promise<Notice[] | null> {
    const d = this.data;
    if (!d || d.tokens[playerId] !== token) return null;
    const queue = d.notices[playerId] ?? [];
    if (!queue.length) {
      // a second tickle arrived after we already drained the queue: browsers
      // must still show something, so repeat the last notice (same tag, no dupes)
      return d.lastNotice[playerId] ? [d.lastNotice[playerId]] : [];
    }
    d.notices[playerId] = [];
    d.lastNotice[playerId] = queue[queue.length - 1];
    await this.persist();
    return queue;
  }

  /* ---------------- WebSockets ---------------- */

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const d = this.data;
    if (!d) return new Response("No such game", { status: 404 });
    const pid = url.searchParams.get("pid") ?? "";
    const token = url.searchParams.get("token") ?? "";
    if (!d.game.players[pid] || d.tokens[pid] !== token) return new Response("Not in this game", { status: 403 });
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });

    if (!d.origin) d.origin = url.origin;
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [pid]);
    server.serializeAttachment({ pid } satisfies Attachment);
    d.game.players[pid].connected = true;
    d.game.players[pid].visible = true;

    const team = d.game.players[pid].team;
    this.send(server, { type: "history", chat: d.chat[team] });
    await this.afterChange(true);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const d = this.data;
    if (!d || typeof raw !== "string") return;
    const { pid } = ws.deserializeAttachment() as Attachment;
    const g = d.game;
    if (!g.players[pid]) {
      this.send(ws, { type: "kicked" });
      ws.close(4001, "removed");
      return;
    }
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const now = Date.now();
    let res: Result = { ok: true };
    let important = true;

    switch (msg.type) {
      case "ping":
        this.send(ws, { type: "pong", serverTime: now });
        return;
      case "loc": {
        const last = this.lastLocAt.get(pid) ?? 0;
        if (now - last < LOC_MIN_INTERVAL_MS) return;
        this.lastLocAt.set(pid, now);
        const before = g.eventSeq;
        res = updateLocation(g, pid, msg, now);
        important = g.eventSeq !== before;
        break;
      }
      case "visibility":
        g.players[pid].visible = !!msg.visible;
        important = false;
        break;
      case "settings":
        res = updateSettings(g, pid, msg.patch ?? {});
        break;
      case "team":
        res = setTeam(g, pid, msg.playerId, msg.team);
        break;
      case "shuffle":
        res = shuffleTeams(g, pid);
        break;
      case "kick": {
        res = removePlayer(g, pid, msg.playerId);
        if (res.ok) {
          delete d.tokens[msg.playerId];
          delete d.push[msg.playerId];
          for (const s of this.ctx.getWebSockets(msg.playerId)) {
            this.send(s, { type: "kicked" });
            s.close(4001, "removed");
          }
        }
        break;
      }
      case "start":
        res = startGame(g, pid, now);
        break;
      case "end":
        res = endGame(g, pid, now);
        break;
      case "tagSelf":
        res = tagSelf(g, pid, now);
        break;
      case "claimTag":
        res = claimTag(g, pid, msg.runnerId, now, randomId(6));
        break;
      case "answerClaim":
        res = answerClaim(g, pid, msg.claimId, !!msg.accept, now);
        break;
      case "chat": {
        const text = typeof msg.text === "string" ? msg.text.trim().slice(0, 280) : "";
        if (!text) return;
        const p = g.players[pid];
        const line: ChatLine = { id: randomId(6), from: pid, name: p.name, t: now, text };
        d.chat[p.team].push(line);
        if (d.chat[p.team].length > MAX_CHAT) d.chat[p.team].shift();
        this.toTeam(p.team, { type: "chat", line });
        break;
      }
      case "radio": {
        const p = g.players[pid];
        if (typeof msg.data !== "string" || msg.data.length > MAX_CLIP_BYTES) {
          res = { ok: false, error: "Clip too long." };
          break;
        }
        const clip = {
          id: randomId(6),
          from: pid,
          name: p.name,
          t: now,
          mime: String(msg.mime).slice(0, 60),
          data: msg.data,
          ms: Math.min(MAX_CLIP_MS, Number(msg.ms) || 0),
        };
        this.toTeam(p.team, { type: "radio", clip }, pid);
        return;
      }
      case "push":
        if (msg.subscription?.endpoint) d.push[pid] = msg.subscription;
        else delete d.push[pid];
        break;
      default:
        return;
    }

    if (!res.ok) this.send(ws, { type: "error", error: res.error });
    await this.afterChange(important);
  }

  async webSocketClose(ws: WebSocket) {
    await this.dropSocket(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.dropSocket(ws);
  }

  private async dropSocket(ws: WebSocket) {
    const d = this.data;
    if (!d) return;
    const { pid } = (ws.deserializeAttachment() as Attachment | null) ?? { pid: "" };
    const p = d.game.players[pid];
    if (!p) return;
    const others = this.ctx.getWebSockets(pid).filter((s) => s !== ws && s.readyState === WebSocket.OPEN);
    if (others.length === 0) {
      p.connected = false;
      p.visible = false;
    }
    await this.afterChange(true);
  }

  /* ---------------- timers ---------------- */

  async alarm() {
    const d = this.data;
    if (!d) return;
    const now = Date.now();
    if (now >= d.game.createdAt + GAME_TTL_MS) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4004, "game expired");
      this.data = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    advance(d.game, now);
    await this.afterChange(true);
  }

  /* ---------------- fan-out ---------------- */

  private async afterChange(important: boolean) {
    const d = this.data;
    if (!d) return;
    advance(d.game, Date.now());
    this.broadcastViews();
    await this.sendAlerts();
    await this.schedule();
    if (important || Date.now() - this.lastPersist > PERSIST_EVERY_MS) await this.persist();
    else if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.persist(), PERSIST_EVERY_MS);
  }

  private broadcastViews() {
    const d = this.data!;
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const { pid } = ws.deserializeAttachment() as Attachment;
      if (!d.game.players[pid]) continue;
      const json = JSON.stringify(viewFor(d.game, pid));
      if (this.lastSent.get(ws) === json) continue;
      this.lastSent.set(ws, json);
      try {
        ws.send(`{"type":"state","serverTime":${now},"view":${json}}`);
      } catch {
        /* socket closing */
      }
    }
  }

  private async sendAlerts() {
    const d = this.data!;
    const fresh = d.game.events.filter((e) => e.id > d.alertedSeq && e.alert);
    d.alertedSeq = d.game.eventSeq;
    if (!fresh.length) return;

    const targets: string[] = [];
    for (const p of Object.values(d.game.players)) {
      if (!d.push[p.id] || (p.connected && p.visible)) continue;
      const mine = fresh.filter((e) => eventIsFor(e, p.id));
      if (!mine.length) continue;
      const queue = (d.notices[p.id] ??= []);
      for (const e of mine) queue.push({ title: e.title, body: e.body, t: e.t, kind: e.kind });
      if (queue.length > 10) queue.splice(0, queue.length - 10);
      targets.push(p.id);
    }
    if (!targets.length) return;

    let keys: VapidKeys;
    try {
      keys = await keyStore(this.env).getKeys();
    } catch (e) {
      console.warn("no vapid keys", e);
      return;
    }
    const subject = d.origin || "https://scatter.invalid";
    await Promise.all(
      targets.map(async (pid) => {
        const alive = await sendTickle(d.push[pid], keys, subject);
        if (!alive) delete d.push[pid];
      }),
    );
  }

  private async schedule() {
    const d = this.data!;
    const expiry = d.game.createdAt + GAME_TTL_MS;
    const wake = nextWakeAt(d.game);
    const at = Math.min(expiry, wake ?? expiry);
    const current = await this.ctx.storage.getAlarm();
    if (current !== at) await this.ctx.storage.setAlarm(Math.max(at, Date.now() + 50));
  }

  private async persist() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.data) return;
    this.lastPersist = Date.now();
    await this.ctx.storage.put("data", this.data);
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* closing */
    }
  }

  private toTeam(team: Team, msg: ServerMsg, except?: string) {
    const g = this.data!.game;
    const json = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      const { pid } = ws.deserializeAttachment() as Attachment;
      if (pid === except || g.players[pid]?.team !== team) continue;
      try {
        ws.send(json);
      } catch {
        /* closing */
      }
    }
  }
}
