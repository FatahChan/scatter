import type { Settings, Team, GameView } from "./types";

/** Same shape as the DOM PushSubscriptionJSON, defined here so the Worker can use it. */
export interface PushSub {
  endpoint?: string;
  expirationTime?: number | null;
  keys?: Record<string, string>;
}

/** Messages the browser sends over the game WebSocket. */
export type ClientMsg =
  | { type: "loc"; lat: number; lng: number; acc: number }
  | { type: "visibility"; visible: boolean }
  | { type: "settings"; patch: Partial<Settings> }
  | { type: "team"; playerId: string; team: Team }
  | { type: "shuffle" }
  | { type: "kick"; playerId: string }
  | { type: "start" }
  | { type: "end" }
  | { type: "tagSelf" }
  | { type: "claimTag"; runnerId: string }
  | { type: "answerClaim"; claimId: string; accept: boolean }
  | { type: "chat"; text: string }
  | { type: "radio"; mime: string; data: string; ms: number }
  | { type: "push"; subscription: PushSub | null }
  | { type: "ping" };

export interface RadioClip {
  id: string;
  from: string;
  name: string;
  t: number;
  mime: string;
  data: string; // base64
  ms: number;
}

export interface ChatLine {
  id: string;
  from: string;
  name: string;
  t: number;
  text: string;
}

/** Messages the server sends. */
export type ServerMsg =
  | { type: "state"; view: GameView; serverTime: number }
  | { type: "radio"; clip: RadioClip }
  | { type: "chat"; line: ChatLine }
  | { type: "history"; chat: ChatLine[] }
  | { type: "error"; error: string }
  | { type: "kicked" }
  | { type: "pong"; serverTime: number };

export const MAX_CLIP_MS = 15_000;
export const MAX_CLIP_BYTES = 400_000; // base64 chars

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;
export const isGameCode = (c: string) =>
  c.length === CODE_LENGTH && [...c].every((ch) => CODE_ALPHABET.includes(ch));
