import { useMemo, useState } from "react";
import { distance, inside } from "../shared/geo";
import type { GameProps } from "./GameScreen";
import { GameMap, type MapPlayer } from "./GameMap";
import { ago, clock, meters } from "./format";
import { useTick } from "./useGame";
import { isSimulating, simulateMove } from "./useLocation";
import { HideMode } from "./HideMode";
import { Radio } from "./Radio";
import { Sheet } from "./InstallGuide";
import { Rules } from "./Home";

export function Play({ game, view, loc }: GameProps) {
  useTick(1000);
  const now = game.serverNow();
  const me = view.players.find((p) => p.id === view.me)!;
  const isHost = view.me === view.hostId;
  const hunter = me.team === "hunter";
  const tagged = me.status === "tagged";
  const [panel, setPanel] = useState<null | "radio" | "menu" | "rules">(null);
  const [hiding, setHiding] = useState(false);
  const [confirmTag, setConfirmTag] = useState(false);

  const headstart = view.phase === "headstart";
  const mainTimer = headstart ? view.headStartEndsAt! - now : view.endsAt! - now;

  const myPos = loc.fix ?? (me.loc ? { ...me.loc, at: me.loc.t } : null);
  const outLocally = !!(view.zone && myPos && !inside(myPos, view.zone));
  const toEdge = view.zone && myPos ? view.zone.radius - distance(myPos, view.zone.center) : null;

  const mapPlayers: MapPlayer[] = useMemo(() => {
    const list: MapPlayer[] = [];
    for (const p of view.players) {
      const isMe = p.id === view.me;
      const src = isMe && loc.fix ? { lat: loc.fix.lat, lng: loc.fix.lng, t: now, live: true } : p.loc;
      if (!src) continue;
      list.push({
        id: p.id,
        name: p.name,
        team: p.team,
        lat: src.lat,
        lng: src.lng,
        t: src.t,
        live: src.live,
        me: isMe,
        tagged: p.status === "tagged",
        exposed: p.exposed,
      });
    }
    return list;
    // `now` changes every second; markers only need it for the "x ago" badges
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.players, view.me, loc.fix, Math.floor(now / 5000)]);

  const runners = view.players.filter((p) => p.team === "runner");
  const freeRunners = runners.filter((p) => p.status === "in");
  const claimForMe = view.claims.find((c) => c.runnerId === view.me);
  const claimer = claimForMe && view.players.find((p) => p.id === claimForMe.hunterId);

  return (
    <div className={`play ${hunter ? "is-hunter" : "is-runner"}`}>
      <GameMap
        className="play-map"
        players={mapPlayers}
        zone={view.zone}
        nextZone={view.nextZone}
        focus={myPos}
        now={now}
        onPick={isSimulating() ? simulateMove : undefined}
      />

      <header className="hud">
        <div className="hud-main">
          <span className={`chip ${me.team}`}>{tagged ? "Tagged" : hunter ? "Hunter" : "Runner"}</span>
          <div className="hud-timer">
            <span className="eyebrow">{headstart ? (hunter ? "Hunters released in" : "Head start") : "Time left"}</span>
            <b>{clock(mainTimer)}</b>
          </div>
          <button className="icon-btn" onClick={() => setPanel("menu")} aria-label="Menu">
            ☰
          </button>
        </div>
        <div className="hud-sub">
          {view.nextPingAt && <span>Ping in {clock(view.nextPingAt - now)}</span>}
          {view.nextShrinkAt && <span>Shrink in {clock(view.nextShrinkAt - now)}</span>}
          <span>
            {freeRunners.length}/{runners.length} runners free
          </span>
        </div>
      </header>

      {!hunter && !tagged && !headstart && outLocally && (
        <div className={`alert-strip ${me.exposed ? "exposed" : "warn"}`}>
          {me.exposed ? "You're exposed: hunters see you live. Get back in the zone!" : "You're outside the zone! Get back in."}
        </div>
      )}
      {hunter && headstart && <div className="alert-strip info">Stay put. Runners are hiding.</div>}
      {loc.status !== "ok" && (
        <div className="alert-strip warn">
          {loc.status === "denied" ? "Location is blocked. Your team can't see you." : "Waiting for GPS…"}
          {loc.status === "idle" && (
            <button className="btn small" onClick={loc.enable}>
              Allow
            </button>
          )}
        </div>
      )}

      <section className="dock">
        {toEdge !== null && !tagged && (
          <p className="dock-line">
            {toEdge >= 0 ? `${meters(toEdge)} to the zone edge` : `${meters(-toEdge)} outside the zone`}
            {view.lastPingAt && hunter && <> · last ping {ago(now - view.lastPingAt)}</>}
          </p>
        )}

        {hunter && !headstart && (
          <ul className="runner-list">
            {runners.map((r) => (
              <li key={r.id} className={r.status === "tagged" ? "tagged" : ""}>
                <span className="pname">{r.name}</span>
                <span className="muted small">
                  {r.status === "tagged"
                    ? "tagged"
                    : r.exposed
                      ? "LIVE · out of zone"
                      : r.loc
                        ? `seen ${ago(now - r.loc.t)}`
                        : "not seen yet"}
                </span>
                {r.status === "in" && !tagged && (
                  <button
                    className="btn small"
                    disabled={view.claims.some((c) => c.runnerId === r.id)}
                    onClick={() => confirm(`Did you tag ${r.name}?`) && game.send({ type: "claimTag", runnerId: r.id })}
                  >
                    {view.claims.some((c) => c.runnerId === r.id) ? "Waiting…" : "Tagged"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="dock-actions">
          {!hunter && !tagged && (
            <>
              <button className="btn big" onClick={() => setHiding(true)}>
                Hide mode
              </button>
              <button className="btn big danger" disabled={headstart} onClick={() => setConfirmTag(true)}>
                I got tagged
              </button>
            </>
          )}
          {tagged && <p className="muted">You're out. Watch your team and cheer them on.</p>}
          <button className="btn big radio-btn" onClick={() => setPanel("radio")}>
            Radio{game.clips.length ? ` (${game.clips.length})` : ""}
          </button>
        </div>
      </section>

      {confirmTag && (
        <Sheet title="Got tagged?" onClose={() => setConfirmTag(false)}>
          <p>Only tap this if a hunter really tagged you. Everyone will be told.</p>
          <button
            className="btn primary big danger"
            onClick={() => {
              game.send({ type: "tagSelf" });
              setConfirmTag(false);
            }}
          >
            Yes, I'm tagged
          </button>
        </Sheet>
      )}

      {claimForMe && (
        <Sheet title="Tag claimed" onClose={() => {}}>
          <p>
            <b>{claimer?.name ?? "A hunter"}</b> says they tagged you.
          </p>
          <div className="row">
            <button
              className="btn big danger"
              onClick={() => game.send({ type: "answerClaim", claimId: claimForMe.id, accept: true })}
            >
              Yes, they got me
            </button>
            <button
              className="btn big"
              onClick={() => game.send({ type: "answerClaim", claimId: claimForMe.id, accept: false })}
            >
              No they didn't
            </button>
          </div>
        </Sheet>
      )}

      {panel === "radio" && (
        <Sheet title={`${hunter ? "Hunter" : "Runner"} radio`} onClose={() => setPanel(null)}>
          <Radio game={game} me={view.me} />
        </Sheet>
      )}
      {panel === "menu" && (
        <Sheet title={`Game ${view.code}`} onClose={() => setPanel(null)}>
          <div className="stack">
            <button className="btn" onClick={() => setPanel("rules")}>
              How to play
            </button>
            {isHost && (
              <button
                className="btn danger"
                onClick={() => confirm("End the game for everyone now?") && game.send({ type: "end" })}
              >
                End game for everyone
              </button>
            )}
          </div>
        </Sheet>
      )}
      {panel === "rules" && (
        <Sheet title="How to play" onClose={() => setPanel(null)}>
          <Rules />
        </Sheet>
      )}

      {hiding && (
        <HideMode
          onExit={() => setHiding(false)}
          timeLeft={mainTimer}
          headstart={headstart}
          out={outLocally}
          exposed={me.exposed}
          nextPing={view.nextPingAt ? view.nextPingAt - now : null}
          lastToast={game.toasts[game.toasts.length - 1]?.title ?? null}
        />
      )}
    </div>
  );
}
