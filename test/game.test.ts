import { describe, expect, test } from "bun:test";
import {
  addPlayer,
  advance,
  answerClaim,
  claimTag,
  createGame,
  endGame,
  nextWakeAt,
  setTeam,
  startGame,
  tagSelf,
  updateLocation,
  updateSettings,
  viewFor,
} from "../src/shared/game";
import { destination, distance, inside, shrinkCircle } from "../src/shared/geo";

const MIN = 60_000;
const CENTER = { lat: 51.5, lng: -0.12 };
const T0 = 1_000_000;

function setup(extra: Parameters<typeof updateSettings>[2] = {}) {
  const s = createGame("ABCDEF", "h", "Hana", T0, 42);
  addPlayer(s, "r1", "Rui", T0);
  addPlayer(s, "r2", "Rio", T0);
  updateSettings(s, "h", { zoneCenter: CENTER, zoneRadius: 500, ...extra });
  return s;
}
const near = (m: number, brg = 0) => ({ ...destination(CENTER, m, brg), acc: 5 });

describe("geo", () => {
  test("destination and distance agree", () => {
    const p = destination(CENTER, 1234, 77);
    expect(distance(CENTER, p)).toBeCloseTo(1234, 0);
  });
  test("shrunk circle always fits inside the old one", () => {
    const outer = { center: CENTER, radius: 1000 };
    for (let i = 0; i < 200; i++) {
      const c = shrinkCircle(outer, 600, Math.random);
      expect(distance(outer.center, c.center) + c.radius).toBeLessThanOrEqual(1000.5);
    }
  });
});

describe("lobby", () => {
  test("host is a hunter, joiners are runners", () => {
    const s = setup();
    expect(s.players.h.team).toBe("hunter");
    expect(s.players.r1.team).toBe("runner");
  });
  test("only the host changes rules", () => {
    const s = setup();
    expect(updateSettings(s, "r1", { roundMinutes: 5 }).ok).toBe(false);
    expect(updateSettings(s, "h", { roundMinutes: 999 }).ok).toBe(true);
    expect(s.settings.roundMinutes).toBe(240);
  });
  test("cannot start without runners", () => {
    const s = setup();
    setTeam(s, "h", "r1", "hunter");
    setTeam(s, "h", "r2", "hunter");
    expect(startGame(s, "h", T0).ok).toBe(false);
  });
  test("cannot join after start", () => {
    const s = setup();
    startGame(s, "h", T0);
    expect(addPlayer(s, "x", "X", T0).ok).toBe(false);
  });
});

describe("timeline", () => {
  test("head start, pings, shrink and time up", () => {
    const s = setup({ headStartMinutes: 2, pingIntervalMinutes: 3, shrinkIntervalMinutes: 4, roundMinutes: 10 });
    expect(startGame(s, "h", T0).ok).toBe(true);
    expect(s.phase).toBe("headstart");
    updateLocation(s, "r1", near(100), T0 + 1000);

    advance(s, T0 + 2 * MIN);
    expect(s.phase).toBe("active");

    // first ping 3 min after head start
    advance(s, T0 + 5 * MIN);
    expect(s.pings.length).toBe(1);
    expect(s.pings[0].runners.map((r) => r.id)).toEqual(["r1"]);

    // shrink 4 min after head start
    const before = s.zone!.radius;
    advance(s, T0 + 6 * MIN);
    expect(s.zone!.radius).toBeLessThan(before);

    advance(s, T0 + 12 * MIN);
    expect(s.phase).toBe("ended");
    expect(s.winner).toBe("runner");
    expect(nextWakeAt(s)).toBeNull();
  });

  test("advance catches up after a long gap without skipping pings", () => {
    const s = setup({ headStartMinutes: 0, pingIntervalMinutes: 1, roundMinutes: 5, shrinkIntervalMinutes: 0 });
    startGame(s, "h", T0);
    advance(s, T0 + 4.5 * MIN);
    expect(s.pings.length).toBe(4);
  });

  test("nextWakeAt points at the earliest scheduled thing", () => {
    const s = setup({ headStartMinutes: 2, pingIntervalMinutes: 3, shrinkIntervalMinutes: 10 });
    startGame(s, "h", T0);
    expect(nextWakeAt(s)).toBe(T0 + 2 * MIN);
  });
});

describe("zone", () => {
  test("runner outside the zone is exposed after the grace period", () => {
    const s = setup({ headStartMinutes: 0, shrinkIntervalMinutes: 0, outOfZoneGraceSeconds: 30 });
    startGame(s, "h", T0);
    updateLocation(s, "r1", near(800), T0 + 1000);
    expect(s.players.r1.outSince).toBe(T0 + 1000);
    expect(viewFor(s, "h").players.find((p) => p.id === "r1")!.loc).toBeNull();

    expect(nextWakeAt(s)).toBe(T0 + 31_000);
    advance(s, T0 + 31_000);
    expect(s.players.r1.exposed).toBe(true);
    expect(viewFor(s, "h").players.find((p) => p.id === "r1")!.loc!.live).toBe(true);

    updateLocation(s, "r1", near(100), T0 + 40_000);
    expect(s.players.r1.exposed).toBe(false);
    expect(viewFor(s, "h").players.find((p) => p.id === "r1")!.loc).toBeNull();
  });

  test("no zone penalty during the head start", () => {
    const s = setup({ headStartMinutes: 5 });
    startGame(s, "h", T0);
    updateLocation(s, "r1", near(900), T0 + 1000);
    expect(s.players.r1.outSince).toBeNull();
    advance(s, T0 + 5 * MIN);
    expect(s.players.r1.outSince).toBe(T0 + 5 * MIN);
  });

  test("inaccurate fixes don't count against you", () => {
    const s = setup({ headStartMinutes: 0 });
    startGame(s, "h", T0);
    updateLocation(s, "r1", { ...near(900), acc: 400 }, T0 + 1000);
    expect(s.players.r1.outSince).toBeNull();
  });
});

describe("visibility", () => {
  test("runners never see hunters", () => {
    const s = setup({ headStartMinutes: 0 });
    startGame(s, "h", T0);
    updateLocation(s, "h", near(10), T0 + 1);
    const v = viewFor(s, "r1");
    expect(v.players.find((p) => p.id === "h")!.loc).toBeNull();
  });
  test("teammates see each other live", () => {
    const s = setup({ headStartMinutes: 0 });
    startGame(s, "h", T0);
    updateLocation(s, "r2", near(10), T0 + 1);
    expect(viewFor(s, "r1").players.find((p) => p.id === "r2")!.loc!.live).toBe(true);
  });
  test("hunters see the ping snapshot, not the live position", () => {
    const s = setup({ headStartMinutes: 0, pingIntervalMinutes: 1, shrinkIntervalMinutes: 0 });
    startGame(s, "h", T0);
    updateLocation(s, "r1", near(50), T0 + 1000);
    advance(s, T0 + MIN);
    updateLocation(s, "r1", near(300, 90), T0 + MIN + 5000);
    const seen = viewFor(s, "h").players.find((p) => p.id === "r1")!.loc!;
    expect(seen.live).toBe(false);
    expect(distance(seen, near(50))).toBeLessThan(1);
  });
  test("everything is revealed once the game ends", () => {
    const s = setup({ headStartMinutes: 0 });
    startGame(s, "h", T0);
    updateLocation(s, "h", near(10), T0 + 1);
    endGame(s, "h", T0 + 2);
    const v = viewFor(s, "r1");
    expect(v.players.find((p) => p.id === "h")!.loc).not.toBeNull();
    expect(v.replay).not.toBeNull();
  });
});

describe("tagging", () => {
  test("self tag, and the last tag ends the game for the hunters", () => {
    const s = setup({ headStartMinutes: 0 });
    startGame(s, "h", T0);
    expect(tagSelf(s, "r1", T0 + 1).ok).toBe(true);
    expect(s.phase).toBe("active");
    expect(tagSelf(s, "r1", T0 + 2).ok).toBe(false);
    tagSelf(s, "r2", T0 + 3);
    expect(s.phase).toBe("ended");
    expect(s.winner).toBe("hunter");
  });
  test("no tags during the head start", () => {
    const s = setup({ headStartMinutes: 5 });
    startGame(s, "h", T0);
    expect(tagSelf(s, "r1", T0 + 1).ok).toBe(false);
  });
  test("hunter claim needs the runner to confirm", () => {
    const s = setup({ headStartMinutes: 0 });
    startGame(s, "h", T0);
    claimTag(s, "h", "r1", T0 + 1, "c1");
    expect(s.players.r1.status).toBe("in");
    expect(viewFor(s, "r1").claims.length).toBe(1);
    expect(answerClaim(s, "r2", "c1", true, T0 + 2).ok).toBe(false);
    answerClaim(s, "r1", "c1", true, T0 + 2);
    expect(s.players.r1.status).toBe("tagged");
    expect(s.players.r1.taggedBy).toBe("h");
  });
  test("tagged runners can join the hunters", () => {
    const s = setup({ headStartMinutes: 0, taggedBecome: "hunter" });
    startGame(s, "h", T0);
    tagSelf(s, "r1", T0 + 1);
    expect(s.players.r1.team).toBe("hunter");
  });
});

describe("gps sanity", () => {
  test("teleporting is flagged", () => {
    const s = setup({ headStartMinutes: 0 });
    startGame(s, "h", T0);
    updateLocation(s, "r1", near(10), T0 + 1000);
    updateLocation(s, "r1", near(400, 180), T0 + 3000);
    expect(s.players.r1.suspicious).toBe(1);
    expect(inside(s.players.r1.loc!, s.zone!)).toBe(true);
  });
});
