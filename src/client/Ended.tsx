import { useMemo, useState } from "react";
import type { GameProps } from "./GameScreen";
import { GameMap, type MapPlayer } from "./GameMap";
import { clock } from "./format";
import { forgetCreds } from "./api";
import { navigate } from "./App";

export function Ended({ view, creds }: GameProps) {
  const start = view.startedAt ?? 0;
  const end = view.endedAt ?? start;
  const [t, setT] = useState(end);
  const replay = view.replay!;

  // where everyone was at time t (last track point at or before t)
  const players: MapPlayer[] = useMemo(() => {
    const out: MapPlayer[] = [];
    for (const p of view.players) {
      const pts = (replay.tracks[p.id] ?? []).filter((x) => x[2] <= t);
      const last = pts[pts.length - 1];
      if (!last) continue;
      out.push({
        id: p.id,
        name: p.name,
        team: p.team,
        lat: last[0],
        lng: last[1],
        t: last[2],
        live: true,
        me: p.id === view.me,
        tagged: p.status === "tagged" && !!p.loc && t >= end,
        exposed: false,
      });
    }
    return out;
  }, [t, view.players, replay, view.me, end]);

  const tracks = useMemo(
    () =>
      view.players.map((p) => ({
        team: p.team,
        points: (replay.tracks[p.id] ?? []).filter((x) => x[2] <= t),
      })),
    [t, view.players, replay],
  );

  const me = view.players.find((p) => p.id === view.me);
  const won = me && view.winner === me.team;
  const runners = view.players.filter((p) => p.team === "runner");

  return (
    <main className="page ended">
      <header className={`result ${view.winner}`}>
        <span className="eyebrow">{won ? "You won" : "Game over"}</span>
        <h1>{view.winner === "runner" ? "Runners win!" : "Hunters win!"}</h1>
        <p>{view.endReason}</p>
      </header>

      <section className="card">
        <h2>Replay</h2>
        <GameMap className="replay-map" cooperative players={players} zone={view.zone} tracks={tracks} now={t} />
        <input
          type="range"
          min={start}
          max={end}
          step={5000}
          value={t}
          onChange={(e) => setT(+e.target.value)}
          aria-label="Replay time"
        />
        <p className="muted small">
          {clock(t - start)} / {clock(end - start)} · {replay.pings.length} pings
        </p>
      </section>

      <section className="card">
        <h2>Runners</h2>
        <ul className="runner-list">
          {runners.map((r) => (
            <li key={r.id} className={r.status === "tagged" ? "tagged" : ""}>
              <span className="pname">{r.name}</span>
              <span className="muted small">{r.status === "tagged" ? "tagged" : "survived"}</span>
              {r.suspicious > 2 && <span className="warn-tag">GPS jumps ×{r.suspicious}</span>}
            </li>
          ))}
        </ul>
      </section>

      <button
        className="btn primary big"
        onClick={() => {
          forgetCreds(creds.code);
          navigate("/");
        }}
      >
        Play again
      </button>
    </main>
  );
}
