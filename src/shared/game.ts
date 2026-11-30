/**
 * Game rules. Every function takes the current time explicitly and mutates
 * `state` in place, so the same code runs in the Durable Object and in tests.
 */
import { distance, inside, shrinkCircle, type LatLng } from "./geo";
import {
  DEFAULT_SETTINGS,
  type EventKind,
  type GameState,
  type GameView,
  type Player,
  type PlayerView,
  type Settings,
  type Team,
} from "./types";

export const MAX_PLAYERS = 40;
const MIN = 60_000;
const TRACK_EVERY_MS = 15_000;
const MAX_TRACK_POINTS = 1_000;
const MAX_EVENTS = 60;
const MAX_PINGS = 60;
/** faster than this between fixes counts as a suspicious jump (m/s) */
const MAX_PLAUSIBLE_SPEED = 15;
/** fixes worse than this are too fuzzy to judge zone membership */
const MAX_ZONE_CHECK_ACCURACY = 150;
const SHRINK_WARNING_MS = 60_000;

export type Result = { ok: true } | { ok: false; error: string };
const ok: Result = { ok: true };
const fail = (error: string): Result => ({ ok: false, error });

/* ---------------- randomness (seeded, stored in state) ---------------- */

function rand(state: GameState): number {
  // mulberry32
  let t = (state.seed = (state.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/* ---------------- setup ---------------- */

export function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const n = name.replace(/\s+/g, " ").trim().slice(0, 20);
  return n.length ? n : null;
}

function newPlayer(id: string, name: string, team: Team, now: number): Player {
  return {
    id,
    name,
    team,
    status: "in",
    joinedAt: now,
    loc: null,
    outSince: null,
    exposed: false,
    connected: false,
    visible: true,
    taggedAt: null,
    taggedBy: null,
    suspicious: 0,
    track: [],
  };
}

export function createGame(
  code: string,
  hostId: string,
  hostName: string,
  now: number,
  seed: number,
): GameState {
  return {
    code,
    createdAt: now,
    hostId,
    phase: "lobby",
    settings: { ...DEFAULT_SETTINGS },
    players: { [hostId]: newPlayer(hostId, hostName, "hunter", now) },
    startedAt: null,
    headStartEndsAt: null,
    endsAt: null,
    endedAt: null,
    zone: null,
    nextZone: null,
    nextShrinkAt: null,
    shrinkWarned: false,
    nextPingAt: null,
    pings: [],
    claims: [],
    events: [],
    eventSeq: 0,
    winner: null,
    endReason: null,
    seed,
  };
}

export function addPlayer(state: GameState, id: string, name: string, now: number): Result {
  if (state.phase !== "lobby") return fail("This game has already started.");
  if (Object.keys(state.players).length >= MAX_PLAYERS) return fail("This game is full.");
  if (state.players[id]) return ok;
  state.players[id] = newPlayer(id, name, "runner", now);
  emit(state, now, "join", `${name} joined`, "", "all", false);
  return ok;
}

export function removePlayer(state: GameState, actorId: string, targetId: string): Result {
  if (state.phase !== "lobby") return fail("Players can only be removed in the lobby.");
  if (actorId !== state.hostId && actorId !== targetId) return fail("Only the host can remove players.");
  if (targetId === state.hostId) return fail("The host can't leave their own game.");
  delete state.players[targetId];
  return ok;
}

export function setTeam(state: GameState, actorId: string, targetId: string, team: Team): Result {
  if (state.phase !== "lobby") return fail("Teams are locked once the game starts.");
  if (actorId !== state.hostId && actorId !== targetId) return fail("Only the host can move other players.");
  const p = state.players[targetId];
  if (!p) return fail("No such player.");
  if (team !== "hunter" && team !== "runner") return fail("Unknown team.");
  p.team = team;
  return ok;
}

/** Shuffle everyone into teams, roughly one hunter per four players. */
export function shuffleTeams(state: GameState, actorId: string): Result {
  if (state.phase !== "lobby") return fail("Teams are locked once the game starts.");
  if (actorId !== state.hostId) return fail("Only the host can shuffle teams.");
  const ids = Object.keys(state.players);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rand(state) * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const hunters = Math.max(1, Math.round(ids.length / 4));
  ids.forEach((id, i) => (state.players[id].team = i < hunters ? "hunter" : "runner"));
  return ok;
}

const clamp = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function updateSettings(state: GameState, actorId: string, patch: Partial<Settings>): Result {
  if (actorId !== state.hostId) return fail("Only the host can change the rules.");
  if (state.phase !== "lobby") return fail("Rules are locked once the game starts.");
  const s = state.settings;
  const n: Settings = {
    roundMinutes: clamp(patch.roundMinutes, 1, 240, s.roundMinutes),
    headStartMinutes: clamp(patch.headStartMinutes, 0, 30, s.headStartMinutes),
    pingIntervalMinutes: clamp(patch.pingIntervalMinutes, 0, 60, s.pingIntervalMinutes),
    zoneEnabled: typeof patch.zoneEnabled === "boolean" ? patch.zoneEnabled : s.zoneEnabled,
    zoneCenter: patch.zoneCenter === undefined ? s.zoneCenter : validLatLng(patch.zoneCenter),
    zoneRadius: clamp(patch.zoneRadius, 50, 20_000, s.zoneRadius),
    shrinkIntervalMinutes: clamp(patch.shrinkIntervalMinutes, 0, 60, s.shrinkIntervalMinutes),
    shrinkFactor: clamp(patch.shrinkFactor, 0.3, 0.95, s.shrinkFactor),
    minZoneRadius: clamp(patch.minZoneRadius, 20, 5_000, s.minZoneRadius),
    outOfZoneGraceSeconds: clamp(patch.outOfZoneGraceSeconds, 0, 300, s.outOfZoneGraceSeconds),
    taggedBecome:
      patch.taggedBecome === "hunter" || patch.taggedBecome === "out" ? patch.taggedBecome : s.taggedBecome,
  };
  state.settings = n;
  return ok;
}

function validLatLng(v: unknown): LatLng | null {
  if (!v || typeof v !== "object") return null;
  const { lat, lng } = v as LatLng;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/* ---------------- running the game ---------------- */

const ids = (state: GameState, pred: (p: Player) => boolean) =>
  Object.values(state.players).filter(pred).map((p) => p.id);
const team = (state: GameState, t: Team) => ids(state, (p) => p.team === t);

export function startGame(state: GameState, actorId: string, now: number): Result {
  if (actorId !== state.hostId) return fail("Only the host can start the game.");
  if (state.phase !== "lobby") return fail("The game has already started.");
  const players = Object.values(state.players);
  if (!players.some((p) => p.team === "hunter")) return fail("You need at least one hunter.");
  if (!players.some((p) => p.team === "runner")) return fail("You need at least one runner.");
  const s = state.settings;

  if (s.zoneEnabled) {
    const center = s.zoneCenter ?? state.players[state.hostId].loc;
    if (!center) return fail("Set the zone center on the map first (or allow location access).");
    state.zone = { center: { lat: center.lat, lng: center.lng }, radius: s.zoneRadius };
    planNextZone(state);
  }

  state.phase = "headstart";
  state.startedAt = now;
  state.headStartEndsAt = now + s.headStartMinutes * MIN;
  state.endsAt = state.headStartEndsAt + s.roundMinutes * MIN;
  state.nextPingAt = s.pingIntervalMinutes > 0 ? state.headStartEndsAt + s.pingIntervalMinutes * MIN : null;
  state.nextShrinkAt =
    state.nextZone && s.shrinkIntervalMinutes > 0
      ? state.headStartEndsAt + s.shrinkIntervalMinutes * MIN
      : null;
  if (!state.nextShrinkAt) state.nextZone = null;

  emit(state, now, "start", "Game on!", "", team(state, "hunter"), true);
  if (state.headStartEndsAt > now) {
    emit(
      state,
      now,
      "start",
      "Go hide!",
      `You have ${s.headStartMinutes} min before the hunters come.`,
      team(state, "runner"),
      true,
    );
  }
  advance(state, now);
  return ok;
}

function planNextZone(state: GameState) {
  const s = state.settings;
  const z = state.zone;
  if (!z || z.radius <= s.minZoneRadius + 1) {
    state.nextZone = null;
    return;
  }
  const r = Math.max(s.minZoneRadius, z.radius * s.shrinkFactor);
  state.nextZone = shrinkCircle(z, r, () => rand(state));
}

export function updateLocation(
  state: GameState,
  playerId: string,
  fix: { lat: number; lng: number; acc: number },
  now: number,
): Result {
  const p = state.players[playerId];
  if (!p) return fail("Unknown player.");
  if (!validLatLng(fix)) return fail("Bad location.");
  const acc = clamp(fix.acc, 0, 10_000, 9_999);

  if (p.loc && state.phase !== "lobby") {
    const dt = (now - p.loc.t) / 1000;
    const d = distance(p.loc, fix);
    // ignore jitter that fits inside the reported accuracy
    if (dt > 0 && d > acc + p.loc.acc && d / dt > MAX_PLAUSIBLE_SPEED) p.suspicious++;
  }
  p.loc = { lat: fix.lat, lng: fix.lng, acc, t: now };

  if (state.phase === "headstart" || state.phase === "active") {
    const last = p.track[p.track.length - 1];
    if (!last || now - last[2] >= TRACK_EVERY_MS) {
      p.track.push([fix.lat, fix.lng, now]);
      if (p.track.length > MAX_TRACK_POINTS) p.track.splice(0, p.track.length - MAX_TRACK_POINTS);
    }
  }

  checkZone(state, p, now);
  advance(state, now);
  return ok;
}

function checkZone(state: GameState, p: Player, now: number) {
  if (p.team !== "runner" || p.status !== "in" || !state.zone || !p.loc) return;
  if (state.phase !== "active") return;
  if (p.loc.acc > MAX_ZONE_CHECK_ACCURACY) return;
  const out = !inside(p.loc, state.zone);
  if (out && p.outSince === null) {
    p.outSince = now;
    const g = state.settings.outOfZoneGraceSeconds;
    emit(state, now, "out-of-zone", "You're outside the zone!", `Get back in within ${g}s or the hunters see you live.`, [p.id], true);
  } else if (!out && p.outSince !== null) {
    const wasExposed = p.exposed;
    p.outSince = null;
    p.exposed = false;
    if (wasExposed) {
      emit(state, now, "back-in-zone", `${p.name} is back in the zone`, "Live tracking stopped.", team(state, "hunter"), false);
      emit(state, now, "back-in-zone", "Back in the zone", "The hunters lost your live location.", [p.id], false);
    }
  }
}

export function tagSelf(state: GameState, runnerId: string, now: number, hunterId: string | null = null): Result {
  const p = state.players[runnerId];
  if (!p) return fail("Unknown player.");
  if (state.phase !== "active") return fail("Tags only count once the head start is over.");
  if (p.team !== "runner" || p.status !== "in") return fail("Only free runners can be tagged.");
  if (hunterId && state.players[hunterId]?.team !== "hunter") hunterId = null;

  p.status = "tagged";
  p.taggedAt = now;
  p.taggedBy = hunterId;
  p.outSince = null;
  p.exposed = false;
  state.claims = state.claims.filter((c) => c.runnerId !== runnerId);
  const by = hunterId ? ` by ${state.players[hunterId].name}` : "";
  emit(state, now, "tagged", `${p.name} was tagged${by}`, `${freeRunners(state).length} runners left.`, "all", true);

  if (state.settings.taggedBecome === "hunter") {
    p.team = "hunter";
    p.status = "in";
  }
  if (freeRunners(state).length === 0) finish(state, now, "hunter", "Every runner was tagged.");
  return ok;
}

const freeRunners = (state: GameState) =>
  Object.values(state.players).filter((p) => p.team === "runner" && p.status === "in");

/** A hunter says they tagged someone; the runner confirms or denies. */
export function claimTag(state: GameState, hunterId: string, runnerId: string, now: number, claimId: string): Result {
  const h = state.players[hunterId];
  const r = state.players[runnerId];
  if (state.phase !== "active") return fail("Tags only count once the head start is over.");
  if (!h || h.team !== "hunter") return fail("Only hunters can tag.");
  if (!r || r.team !== "runner" || r.status !== "in") return fail("That runner isn't free.");
  if (state.claims.some((c) => c.runnerId === runnerId && c.hunterId === hunterId)) return ok;
  state.claims.push({ id: claimId, hunterId, runnerId, t: now });
  emit(state, now, "tag-claim", `${h.name} says they tagged you`, "Confirm or deny in the app.", [runnerId], true);
  return ok;
}

export function answerClaim(state: GameState, runnerId: string, claimId: string, accept: boolean, now: number): Result {
  const c = state.claims.find((x) => x.id === claimId);
  if (!c || c.runnerId !== runnerId) return fail("No such tag.");
  state.claims = state.claims.filter((x) => x.id !== claimId);
  if (accept) return tagSelf(state, runnerId, now, c.hunterId);
  const r = state.players[runnerId];
  emit(state, now, "tag-denied", `${r?.name ?? "The runner"} denied the tag`, "Sort it out in person.", [c.hunterId], true);
  return ok;
}

export function endGame(state: GameState, actorId: string, now: number): Result {
  if (actorId !== state.hostId) return fail("Only the host can end the game.");
  if (state.phase === "lobby" || state.phase === "ended") return fail("The game isn't running.");
  finish(state, now, freeRunners(state).length ? "runner" : "hunter", "The host ended the game.");
  return ok;
}

function finish(state: GameState, now: number, winner: Team, reason: string) {
  state.phase = "ended";
  state.endedAt = now;
  state.winner = winner;
  state.endReason = reason;
  state.nextPingAt = null;
  state.nextShrinkAt = null;
  state.claims = [];
  const title = winner === "runner" ? "Runners win!" : "Hunters win!";
  emit(state, now, "end", title, reason, "all", true);
}

/** Process everything that is due at `now`. Safe to call any time. */
export function advance(state: GameState, now: number): void {
  if (state.phase === "lobby" || state.phase === "ended") return;
  const s = state.settings;

  if (state.phase === "headstart" && now >= state.headStartEndsAt!) {
    state.phase = "active";
    emit(state, state.headStartEndsAt!, "headstart-over", "Head start is over", "The hunt is on.", "all", true);
    for (const p of Object.values(state.players)) checkZone(state, p, now);
  }
  if (state.phase !== "active") return;

  // the round ends at endsAt; anything scheduled after that never happens
  const horizon = Math.min(now, state.endsAt!);

  if (state.nextShrinkAt && !state.shrinkWarned && horizon >= state.nextShrinkAt - SHRINK_WARNING_MS) {
    state.shrinkWarned = true;
    emit(state, horizon, "zone-warning", "Zone shrinks in 1 minute", "Check the map for the next circle.", "all", true);
  }
  while (state.nextShrinkAt && horizon >= state.nextShrinkAt) {
    const at = state.nextShrinkAt;
    state.zone = state.nextZone;
    planNextZone(state);
    state.nextShrinkAt = state.nextZone ? at + s.shrinkIntervalMinutes * MIN : null;
    state.shrinkWarned = false;
    emit(state, at, "zone-shrunk", "The zone shrank", state.nextZone ? "" : "That's the final circle.", "all", true);
    for (const p of Object.values(state.players)) checkZone(state, p, now);
  }

  while (state.nextPingAt && horizon >= state.nextPingAt) {
    const at = state.nextPingAt;
    const runners = freeRunners(state)
      .filter((p) => p.loc)
      .map((p) => ({ id: p.id, lat: p.loc!.lat, lng: p.loc!.lng, at: p.loc!.t }));
    state.pings.push({ t: at, runners });
    if (state.pings.length > MAX_PINGS) state.pings.shift();
    state.nextPingAt = at + s.pingIntervalMinutes * MIN;
    emit(state, at, "ping", "Ping!", `${runners.length} runner locations revealed.`, team(state, "hunter"), true);
    emit(state, at, "pinged", "You were pinged", "The hunters just saw where you are.", ids(state, (p) => p.team === "runner" && p.status === "in"), true);
  }

  const grace = s.outOfZoneGraceSeconds * 1000;
  for (const p of freeRunners(state)) {
    if (p.outSince !== null && !p.exposed && now >= p.outSince + grace) {
      p.exposed = true;
      emit(state, now, "exposed", `${p.name} left the zone`, "You can see them live until they're back in.", team(state, "hunter"), true);
      emit(state, now, "exposed", "You're exposed!", "Hunters see you live until you're back in the zone.", [p.id], true);
    }
  }

  if (now >= state.endsAt!) {
    const left = freeRunners(state).length;
    finish(
      state,
      state.endsAt!,
      left ? "runner" : "hunter",
      left ? `Time's up. ${left} runner${left === 1 ? "" : "s"} survived.` : "Time's up.",
    );
  }
}

/** When the server should next call `advance`. */
export function nextWakeAt(state: GameState): number | null {
  if (state.phase === "lobby" || state.phase === "ended") return null;
  const times: number[] = [state.endsAt!];
  if (state.phase === "headstart") times.push(state.headStartEndsAt!);
  if (state.nextPingAt) times.push(state.nextPingAt);
  if (state.nextShrinkAt) times.push(state.shrinkWarned ? state.nextShrinkAt : state.nextShrinkAt - SHRINK_WARNING_MS);
  const grace = state.settings.outOfZoneGraceSeconds * 1000;
  for (const p of Object.values(state.players))
    if (p.outSince !== null && !p.exposed && p.status === "in") times.push(p.outSince + grace);
  return Math.min(...times);
}

function emit(
  state: GameState,
  t: number,
  kind: EventKind,
  title: string,
  body: string,
  to: string[] | "all",
  alert: boolean,
) {
  if (Array.isArray(to) && to.length === 0) return;
  state.events.push({ id: ++state.eventSeq, t, kind, title, body, to, alert });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
}

export const eventIsFor = (e: { to: string[] | "all" }, playerId: string) =>
  e.to === "all" || e.to.includes(playerId);

/* ---------------- visibility ---------------- */

export function viewFor(state: GameState, me: string): GameView {
  const viewer = state.players[me];
  const ended = state.phase === "ended";
  const lastPing = state.pings[state.pings.length - 1] ?? null;
  const zone = state.zone;

  const players: PlayerView[] = Object.values(state.players).map((p) => {
    let loc: PlayerView["loc"] = null;
    const sameTeam = viewer && viewer.team === p.team;
    if (p.loc) {
      if (p.id === me || ended || sameTeam) loc = { ...p.loc, live: true };
      else if (viewer?.team === "hunter" && p.team === "runner" && p.status === "in") {
        if (p.exposed) loc = { ...p.loc, live: true };
        else {
          const seen = lastPing?.runners.find((r) => r.id === p.id);
          if (seen) loc = { lat: seen.lat, lng: seen.lng, acc: 0, t: seen.at, live: false };
        }
      }
    }
    const canSeeZoneStatus = p.id === me || sameTeam || ended || p.exposed;
    return {
      id: p.id,
      name: p.name,
      team: p.team,
      status: p.status,
      connected: p.connected,
      loc,
      outOfZone: canSeeZoneStatus && p.outSince !== null,
      exposed: p.exposed,
      suspicious: me === state.hostId || ended ? p.suspicious : 0,
    };
  });

  // runners never learn anything about hunters beyond names
  const visiblePlayers =
    viewer?.team === "runner" && !ended
      ? players.map((p) => (p.team === "hunter" && p.id !== me ? { ...p, loc: null } : p))
      : players;

  return {
    code: state.code,
    me,
    hostId: state.hostId,
    phase: state.phase,
    settings: state.settings,
    players: visiblePlayers,
    startedAt: state.startedAt,
    headStartEndsAt: state.headStartEndsAt,
    endsAt: state.endsAt,
    endedAt: state.endedAt,
    zone,
    nextZone: state.nextZone,
    nextShrinkAt: state.nextShrinkAt,
    nextPingAt: state.nextPingAt,
    lastPingAt: lastPing?.t ?? null,
    claims: state.claims.filter((c) => c.runnerId === me || c.hunterId === me),
    events: state.events.filter((e) => eventIsFor(e, me)).slice(-30),
    winner: state.winner,
    endReason: state.endReason,
    replay: ended
      ? {
          tracks: Object.fromEntries(Object.values(state.players).map((p) => [p.id, p.track])),
          pings: state.pings,
        }
      : null,
  };
}
