import { useEffect, useState } from "react";
import { forgetCreds, joinGame, lastName, loadCreds, type Creds } from "./api";
import { navigate } from "./App";
import { useGame, type Toast } from "./useGame";
import { useLocation } from "./useLocation";
import { currentPush } from "./pwa";
import { Lobby } from "./Lobby";
import { Play } from "./Play";
import { Ended } from "./Ended";

export function GameScreen({ code }: { code: string }) {
  const [creds, setCreds] = useState<Creds | null>(() => loadCreds(code));
  if (!creds) return <JoinForm code={code} onJoined={setCreds} />;
  return <Connected creds={creds} />;
}

function JoinForm({ code, onJoined }: { code: string; onJoined: (c: Creds) => void }) {
  const [name, setName] = useState(lastName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="page">
      <a className="back" href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>
        ← Scatter
      </a>
      <h1>
        Join <span className="code">{code}</span>
      </h1>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return setError("Enter your name.");
          setBusy(true);
          setError(null);
          try {
            onJoined(await joinGame(code, name.trim()));
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>Your name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoFocus autoComplete="nickname" />
        </label>
        <button className="btn primary big" disabled={busy}>
          {busy ? "Joining…" : "Join game"}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
    </main>
  );
}

function Connected({ creds }: { creds: Creds }) {
  const game = useGame(creds);
  const { view, status, send } = game;
  const loc = useLocation(status === "open" && view?.phase !== "ended", (f) =>
    send({ type: "loc", lat: f.lat, lng: f.lng, acc: f.acc }),
  );

  // re-register an existing push subscription on every connect
  useEffect(() => {
    if (status !== "open") return;
    currentPush(creds).then((sub) => sub && send({ type: "push", subscription: sub }));
  }, [status, creds, send]);

  if (status === "kicked" || status === "gone") {
    return (
      <main className="page">
        <h1>{status === "kicked" ? "You were removed" : "Game not found"}</h1>
        <p className="muted">
          {status === "kicked"
            ? "The host removed you from this game."
            : "This game doesn't exist anymore. Games are deleted after 7 days."}
        </p>
        <button
          className="btn primary"
          onClick={() => {
            forgetCreds(creds.code);
            navigate("/");
          }}
        >
          Back to start
        </button>
      </main>
    );
  }

  if (!view) {
    return (
      <main className="page center">
        <div className="spinner" />
        <p className="muted">Connecting…</p>
      </main>
    );
  }

  const props = { game, view, creds, loc };
  return (
    <>
      {status !== "open" && <div className="conn-bar">Reconnecting…</div>}
      {game.error && <div className="error-bar">{game.error}</div>}
      <Toasts toasts={game.toasts} />
      {view.phase === "lobby" && <Lobby {...props} />}
      {(view.phase === "headstart" || view.phase === "active") && <Play {...props} />}
      {view.phase === "ended" && <Ended {...props} />}
    </>
  );
}

function Toasts({ toasts }: { toasts: Toast[] }) {
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast k-${t.kind}`}>
          <b>{t.title}</b>
          {t.body && <span>{t.body}</span>}
        </div>
      ))}
    </div>
  );
}

export type GameProps = {
  game: ReturnType<typeof useGame>;
  view: NonNullable<ReturnType<typeof useGame>["view"]>;
  creds: Creds;
  loc: ReturnType<typeof useLocation>;
};
