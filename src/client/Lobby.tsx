import { useEffect, useMemo, useRef, useState } from "react";
import type { Settings, Team } from "../shared/types";
import { forgetCreds } from "./api";
import { navigate } from "./App";
import type { GameProps } from "./GameScreen";
import { GameMap, type MapPlayer } from "./GameMap";
import { InstallGuide, Sheet } from "./InstallGuide";
import { Rules } from "./Home";
import { meters } from "./format";
import { enablePush, hasPushSubscription, preparePush, pushState, type PushState } from "./pwa";
import { isSimulating, setSimulating, SIM_AVAILABLE, simulateMove } from "./useLocation";

const opts = (xs: number[], fmt: (n: number) => string) => xs.map((v) => ({ v, label: fmt(v) }));
const min = (n: number) => (n === 0 ? "Off" : `${n} min`);

export function Lobby({ game, view, creds, loc }: GameProps) {
  const isHost = view.me === view.hostId;
  const s = view.settings;
  const me = view.players.find((p) => p.id === view.me)!;
  const [sheet, setSheet] = useState<null | "install" | "rules" | "share">(null);
  const [push, setPush] = useState<PushState>(pushState);
  const shareUrl = `${location.origin}/g/${view.code}`;

  const patch = (p: Partial<Settings>) => game.send({ type: "settings", patch: p });

  // radius slider: update locally while dragging, send when it settles
  const [radius, setRadius] = useState(s.zoneRadius);
  useEffect(() => setRadius(s.zoneRadius), [s.zoneRadius]);
  const radiusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onRadius = (r: number) => {
    setRadius(r);
    clearTimeout(radiusTimer.current);
    radiusTimer.current = setTimeout(() => patch({ zoneRadius: r }), 250);
  };

  // The zone starts where the host is, unless they pick a spot. Save it as soon as we
  // know it so every player previews the same zone.
  const hostFix = isHost && loc.fix ? { lat: loc.fix.lat, lng: loc.fix.lng } : null;
  useEffect(() => {
    if (hostFix && !s.zoneCenter) patch({ zoneCenter: hostFix });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!hostFix, s.zoneCenter]);
  const center = s.zoneCenter ?? hostFix;
  const previewZone = s.zoneEnabled && center ? { center, radius } : null;

  const mapPlayers: MapPlayer[] = useMemo(
    () =>
      view.players
        .filter((p) => p.loc)
        .map((p) => ({
          id: p.id,
          name: p.name,
          team: p.team,
          lat: p.loc!.lat,
          lng: p.loc!.lng,
          t: p.loc!.t,
          live: true,
          me: p.id === view.me,
          tagged: false,
          exposed: false,
        })),
    [view.players, view.me],
  );

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Join my Scatter game", text: `Game code ${view.code}`, url: shareUrl });
        return;
      } catch {
        /* cancelled */
      }
    }
    setSheet("share");
  };

  const turnOnPush = async () => {
    if (push === "needs-install") return setSheet("install");
    setPushError(null);
    try {
      const sub = await enablePush(creds);
      if (sub) {
        game.send({ type: "push", subscription: sub });
        setSubscribed(true);
      } else if (Notification.permission !== "granted") setPushError("Alerts are blocked. Allow notifications for Scatter, then retry.");
    } catch (e) {
      const msg = (e as Error)?.message || String(e);
      setPushError(
        /denied|not allowed/i.test(msg)
          ? `This device refused alerts (${msg}). Check Settings → Notifications → Scatter, then retry.`
          : `Alerts failed: ${msg}`,
      );
    }
    setPush(pushState());
  };
  const [pushError, setPushError] = useState<string | null>(null);
  // permission alone isn't enough: make sure a subscription really exists
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  useEffect(() => {
    hasPushSubscription().then(setSubscribed);
  }, [push]);
  useEffect(preparePush, []);
  const pushOn = push === "on" && subscribed === true && !pushError;

  const leave = () => {
    if (!confirm("Leave this game?")) return;
    game.send({ type: "kick", playerId: view.me });
    forgetCreds(creds.code);
    navigate("/");
  };

  const teams: Team[] = ["hunter", "runner"];
  const hunters = view.players.filter((p) => p.team === "hunter").length;
  const runners = view.players.length - hunters;
  const canStart = hunters > 0 && runners > 0 && (!s.zoneEnabled || !!center);

  return (
    <main className="page lobby">
      <header className="lobby-head">
        <div>
          <span className="eyebrow">Game code</span>
          <div className="code big-code">{view.code}</div>
        </div>
        <button className="btn primary" onClick={share}>
          Invite
        </button>
      </header>

      <section className="checklist">
        <Check
          ok={loc.status === "ok"}
          title="Location"
          detail={
            loc.status === "denied"
              ? "Blocked. Allow location for this site in your browser settings."
              : loc.status === "unavailable"
                ? "This browser can't share location."
                : loc.status === "ok"
                  ? `Sharing (±${Math.round(loc.fix!.acc)} m)`
                  : "Needed to play."
          }
          action={loc.status === "idle" ? { label: "Allow", run: loc.enable } : undefined}
        />
        <Check
          ok={pushOn}
          title="Alerts"
          detail={
            pushError
              ? pushError
              : pushOn
              ? "You'll get pings and zone alerts in the background."
              : push === "on" && subscribed === null
              ? "Checking…"
              : push === "on"
              ? "Get alerts when your phone is locked."
              : push === "needs-install"
                ? "On iPhone, install Scatter to your Home Screen first."
                : push === "denied"
                  ? "Blocked in browser settings."
                  : push === "unsupported"
                    ? "Not supported here. Keep Scatter open during the game."
                    : "Get alerts when your phone is locked."
          }
          action={
            push === "off" || push === "needs-install" || pushError || (push === "on" && subscribed === false)
              ? { label: push === "needs-install" ? "How?" : pushError ? "Retry" : "Turn on", run: turnOnPush }
              : undefined
          }
        />
        {SIM_AVAILABLE && (
          <Check
            ok={isSimulating()}
            title="Dev: fake GPS"
            detail={isSimulating() ? "Tap the map to move yourself." : "Test from a desk with several tabs."}
            action={{ label: isSimulating() ? "Off" : "On", run: () => setSimulating(!isSimulating()) }}
          />
        )}
      </section>

      <section className="teams">
        {teams.map((t) => (
          <div key={t} className={`team-col ${t}`}>
            <h2>
              {t === "hunter" ? "Hunters" : "Runners"} <span className="count">{t === "hunter" ? hunters : runners}</span>
            </h2>
            <ul>
              {view.players
                .filter((p) => p.team === t)
                .map((p) => (
                  <li key={p.id} className={p.connected ? "" : "offline"}>
                    <span className="pname">
                      {p.name}
                      {p.id === view.hostId && <em> host</em>}
                      {p.id === view.me && <em> you</em>}
                    </span>
                    {(isHost || p.id === view.me) && (
                      <button
                        className="mini"
                        onClick={() =>
                          game.send({ type: "team", playerId: p.id, team: t === "hunter" ? "runner" : "hunter" })
                        }
                        aria-label={`Move ${p.name} to ${t === "hunter" ? "runners" : "hunters"}`}
                      >
                        {t === "hunter" ? "→" : "←"}
                      </button>
                    )}
                    {isHost && p.id !== view.hostId && (
                      <button
                        className="mini danger"
                        onClick={() => confirm(`Remove ${p.name}?`) && game.send({ type: "kick", playerId: p.id })}
                        aria-label={`Remove ${p.name}`}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </section>
      {isHost && view.players.length > 2 && (
        <button className="btn ghost" onClick={() => game.send({ type: "shuffle" })}>
          Shuffle teams
        </button>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Play zone</h2>
          {isHost && (
            <label className="switch">
              <input type="checkbox" checked={s.zoneEnabled} onChange={(e) => patch({ zoneEnabled: e.target.checked })} />
              <span>{s.zoneEnabled ? "On" : "Off"}</span>
            </label>
          )}
        </div>
        {s.zoneEnabled ? (
          <>
            <GameMap
              className="lobby-map"
              players={mapPlayers}
              zone={previewZone}
              focus={center}
              followZone
              cooperative
              now={game.serverNow()}
              onPick={(p) => {
                if (isSimulating()) simulateMove(p);
                else if (isHost) patch({ zoneCenter: p });
              }}
            />
            <p className="muted small">
              {isHost
                ? isSimulating()
                  ? "Fake GPS is on: tapping moves you. Use the button below to center the zone on yourself."
                  : "Tap the map to move the zone's center."
                : "The host picks the zone."}
            </p>
            {isHost && (
              <>
                <label className="field">
                  <span>
                    Starting size <b>{meters(radius * 2)}</b> across
                  </span>
                  <input type="range" min={100} max={3000} step={50} value={radius} onChange={(e) => onRadius(+e.target.value)} />
                </label>
                {loc.fix && (
                  <button className="btn ghost" onClick={() => patch({ zoneCenter: { lat: loc.fix!.lat, lng: loc.fix!.lng } })}>
                    Center on me
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <p className="muted">No zone: play anywhere. Pings still reveal runners.</p>
        )}
      </section>

      <section className="card">
        <h2>Rules</h2>
        <div className="settings">
          <Pick label="Round length" value={s.roundMinutes} disabled={!isHost} options={opts([10, 15, 20, 30, 45, 60, 90, 120], min)} onChange={(v) => patch({ roundMinutes: v })} />
          <Pick label="Head start" value={s.headStartMinutes} disabled={!isHost} options={opts([0, 1, 2, 3, 5, 10, 15], min)} onChange={(v) => patch({ headStartMinutes: v })} />
          <Pick label="Ping hunters every" value={s.pingIntervalMinutes} disabled={!isHost} options={opts([0, 1, 2, 3, 5, 8, 10, 15], min)} onChange={(v) => patch({ pingIntervalMinutes: v })} />
          {s.zoneEnabled && (
            <>
              <Pick label="Zone shrinks every" value={s.shrinkIntervalMinutes} disabled={!isHost} options={opts([0, 2, 3, 4, 5, 6, 8, 10, 15], min)} onChange={(v) => patch({ shrinkIntervalMinutes: v })} />
              <Pick label="Each shrink keeps" value={s.shrinkFactor} disabled={!isHost} options={opts([0.5, 0.6, 0.7, 0.8, 0.9], (f) => `${Math.round(f * 100)}% of size`)} onChange={(v) => patch({ shrinkFactor: v })} />
              <Pick label="Smallest zone" value={s.minZoneRadius} disabled={!isHost} options={opts([25, 50, 75, 100, 150, 250, 500], (r) => `${meters(r * 2)} across`)} onChange={(v) => patch({ minZoneRadius: v })} />
              <Pick label="Out-of-zone grace" value={s.outOfZoneGraceSeconds} disabled={!isHost} options={opts([0, 10, 20, 30, 60, 120], (n) => `${n} s`)} onChange={(v) => patch({ outOfZoneGraceSeconds: v })} />
            </>
          )}
          <label className="pick">
            <span>Tagged runners</span>
            <select
              value={s.taggedBecome}
              disabled={!isHost}
              onChange={(e) => patch({ taggedBecome: e.target.value as Settings["taggedBecome"] })}
            >
              <option value="out">Are out</option>
              <option value="hunter">Join the hunters</option>
            </select>
          </label>
        </div>
      </section>

      <div className="lobby-actions">
        {isHost ? (
          <>
            <button className="btn primary big" disabled={!canStart} onClick={() => game.send({ type: "start" })}>
              Start game
            </button>
            {!canStart && (
              <p className="muted small">
                {hunters === 0
                  ? "Need at least one hunter."
                  : runners === 0
                    ? "Need at least one runner. Invite some friends!"
                    : "Set the zone center (allow location or tap the map)."}
              </p>
            )}
          </>
        ) : (
          <p className="waiting">Waiting for the host to start… You're a <b className={`t-${me.team}`}>{me.team}</b>.</p>
        )}
        <div className="row">
          <button className="link" onClick={() => setSheet("rules")}>
            How to play
          </button>
          {!isHost && (
            <button className="link danger" onClick={leave}>
              Leave game
            </button>
          )}
        </div>
      </div>

      {sheet === "install" && (
        <Sheet title="Install Scatter" onClose={() => setSheet(null)}>
          <InstallGuide link={shareUrl} />
        </Sheet>
      )}
      {sheet === "rules" && (
        <Sheet title="How to play" onClose={() => setSheet(null)}>
          <Rules />
        </Sheet>
      )}
      {sheet === "share" && (
        <Sheet title="Invite players" onClose={() => setSheet(null)}>
          <p>
            Code <span className="code">{view.code}</span>, or send this link:
          </p>
          <input className="copy-field" readOnly value={shareUrl} onFocus={(e) => e.target.select()} />
          <button
            className="btn"
            onClick={() => navigator.clipboard?.writeText(shareUrl).then(() => setSheet(null))}
          >
            Copy link
          </button>
        </Sheet>
      )}
    </main>
  );
}

function Check({
  ok,
  title,
  detail,
  action,
}: {
  ok: boolean;
  title: string;
  detail: string;
  action?: { label: string; run: () => void };
}) {
  return (
    <div className={`check ${ok ? "ok" : ""}`}>
      <span className="check-dot">{ok ? "✓" : "•"}</span>
      <div className="check-text">
        <b>{title}</b>
        <span>{detail}</span>
      </div>
      {action && (
        <button className="btn small" onClick={action.run}>
          {action.label}
        </button>
      )}
    </div>
  );
}

function Pick({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  options: { v: number; label: string }[];
  onChange: (v: number) => void;
  disabled: boolean;
}) {
  const all = options.some((o) => o.v === value) ? options : [...options, { v: value, label: String(value) }];
  return (
    <label className="pick">
      <span>{label}</span>
      <select value={value} disabled={disabled} onChange={(e) => onChange(+e.target.value)}>
        {all.map((o) => (
          <option key={o.v} value={o.v}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
