import type { Circle, LatLng } from "./geo";

export type Team = "hunter" | "runner";
export type Phase = "lobby" | "headstart" | "active" | "ended";

export interface Settings {
  roundMinutes: number;
  headStartMinutes: number;
  /** 0 disables pings */
  pingIntervalMinutes: number;
  zoneEnabled: boolean;
  zoneCenter: LatLng | null;
  zoneRadius: number;
  shrinkIntervalMinutes: number;
  /** each shrink multiplies the radius by this */
  shrinkFactor: number;
  minZoneRadius: number;
  outOfZoneGraceSeconds: number;
  /** what happens to a runner once tagged */
  taggedBecome: "out" | "hunter";
}

export const DEFAULT_SETTINGS: Settings = {
  roundMinutes: 30,
  headStartMinutes: 5,
  pingIntervalMinutes: 5,
  zoneEnabled: true,
  zoneCenter: null,
  zoneRadius: 600,
  shrinkIntervalMinutes: 6,
  shrinkFactor: 0.7,
  minZoneRadius: 75,
  outOfZoneGraceSeconds: 30,
  taggedBecome: "out",
};

export interface Fix {
  lat: number;
  lng: number;
  /** accuracy in meters */
  acc: number;
  /** server receive time, ms */
  t: number;
}

export type TrackPoint = [lat: number, lng: number, t: number];

export interface Player {
  id: string;
  name: string;
  team: Team;
  status: "in" | "tagged";
  joinedAt: number;
  loc: Fix | null;
  /** runner: when first seen outside the zone in the current excursion */
  outSince: number | null;
  /** runner: out of zone past the grace period, so hunters see them live */
  exposed: boolean;
  connected: boolean;
  /** app in foreground */
  visible: boolean;
  taggedAt: number | null;
  taggedBy: string | null;
  /** count of implausible GPS jumps */
  suspicious: number;
  track: TrackPoint[];
}

export interface PingSnapshot {
  t: number;
  runners: { id: string; lat: number; lng: number; at: number }[];
}

export interface TagClaim {
  id: string;
  hunterId: string;
  runnerId: string;
  t: number;
}

export type EventKind =
  | "join"
  | "start"
  | "headstart-over"
  | "ping"
  | "pinged"
  | "zone-warning"
  | "zone-shrunk"
  | "out-of-zone"
  | "exposed"
  | "back-in-zone"
  | "tagged"
  | "tag-claim"
  | "tag-denied"
  | "end";

export interface GameEvent {
  id: number;
  t: number;
  kind: EventKind;
  title: string;
  body: string;
  /** player ids, or everybody */
  to: string[] | "all";
  /** buzz / send a push notification if the app is in the background */
  alert: boolean;
}

export interface GameState {
  code: string;
  createdAt: number;
  hostId: string;
  phase: Phase;
  settings: Settings;
  players: Record<string, Player>;
  startedAt: number | null;
  headStartEndsAt: number | null;
  endsAt: number | null;
  endedAt: number | null;
  zone: Circle | null;
  nextZone: Circle | null;
  nextShrinkAt: number | null;
  shrinkWarned: boolean;
  nextPingAt: number | null;
  pings: PingSnapshot[];
  claims: TagClaim[];
  events: GameEvent[];
  eventSeq: number;
  winner: Team | null;
  endReason: string | null;
  seed: number;
}

/* ---------- what a single player is allowed to see ---------- */

export interface PlayerView {
  id: string;
  name: string;
  team: Team;
  status: "in" | "tagged";
  connected: boolean;
  /** location this viewer may see; `live` false means it is a ping snapshot */
  loc: (Fix & { live: boolean }) | null;
  outOfZone: boolean;
  exposed: boolean;
  suspicious: number;
}

export interface GameView {
  code: string;
  me: string;
  hostId: string;
  phase: Phase;
  settings: Settings;
  players: PlayerView[];
  startedAt: number | null;
  headStartEndsAt: number | null;
  endsAt: number | null;
  endedAt: number | null;
  zone: Circle | null;
  nextZone: Circle | null;
  nextShrinkAt: number | null;
  nextPingAt: number | null;
  lastPingAt: number | null;
  claims: TagClaim[];
  events: GameEvent[];
  winner: Team | null;
  endReason: string | null;
  /** only once the game has ended */
  replay: { tracks: Record<string, TrackPoint[]>; pings: PingSnapshot[] } | null;
}
