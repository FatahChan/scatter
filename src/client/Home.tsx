import { useState } from "react";
import { CODE_LENGTH, isGameCode } from "../shared/protocol";
import { createGame, joinGame, lastGame, lastName } from "./api";
import { navigate } from "./App";
import { InstallBanner, InstallGuide, Sheet } from "./InstallGuide";

export function Home() {
  const [name, setName] = useState(lastName);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showInstall, setShowInstall] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [resume] = useState(lastGame);

  const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);

  const run = async (kind: "create" | "join") => {
    setError(null);
    if (!name.trim()) return setError("Enter your name first.");
    setBusy(kind);
    try {
      const creds = kind === "create" ? await createGame(name.trim()) : await joinGame(cleanCode, name.trim());
      navigate(`/g/${creds.code}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  return (
    <main className="page home">
      <InstallBanner onOpen={() => setShowInstall(true)} />
      <header className="hero">
        <div className="logo" aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <h1>Scatter</h1>
        <p className="tagline">Hide and seek for the real world. The zone shrinks. Don't get caught.</p>
      </header>

      {resume && (
        <button className="btn primary big resume" onClick={() => navigate(`/g/${resume}`)}>
          Back to game <span className="code">{resume}</span>
        </button>
      )}

      <label className="field">
        <span>Your name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={20}
          placeholder="e.g. Sam"
          autoComplete="nickname"
        />
      </label>

      <section className="card">
        <h2>Join a game</h2>
        <form
          className="join-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (isGameCode(cleanCode)) run("join");
          }}
        >
          <input
            className="code-input"
            value={cleanCode}
            onChange={(e) => setCode(e.target.value)}
            placeholder="CODE"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-label="Game code"
          />
          <button className="btn primary" disabled={!isGameCode(cleanCode) || !!busy}>
            {busy === "join" ? "Joining…" : "Join"}
          </button>
        </form>
      </section>

      <div className="or">or</div>

      <button className="btn big" disabled={!!busy} onClick={() => run("create")}>
        {busy === "create" ? "Creating…" : "Host a new game"}
      </button>

      {error && <p className="error">{error}</p>}

      <nav className="home-links">
        <button className="link" onClick={() => setShowRules(true)}>
          How to play
        </button>
        <button className="link" onClick={() => setShowInstall(true)}>
          Install the app
        </button>
      </nav>

      {showInstall && (
        <Sheet title="Install Scatter" onClose={() => setShowInstall(false)}>
          <InstallGuide link={location.origin} />
        </Sheet>
      )}
      {showRules && (
        <Sheet title="How to play" onClose={() => setShowRules(false)}>
          <Rules />
        </Sheet>
      )}
    </main>
  );
}

export function Rules() {
  return (
    <div className="rules">
      <p>
        <b className="t-runner">Runners</b> hide. <b className="t-hunter">Hunters</b> seek. Everyone plays outside with
        their phone.
      </p>
      <ol>
        <li>The host shares a 6-letter code and sets the rules. Everyone joins and picks a team.</li>
        <li>Runners get a head start to hide. Hunters wait.</li>
        <li>
          Every few minutes the hunters get a <b>ping</b>: each runner's location pops up on their map, marked with how
          old it is. In between, they're guessing.
        </li>
        <li>
          The play zone <b>shrinks</b> over time. The dashed circle shows where it's going next. Stay outside it for
          more than 30 seconds and the hunters see you <b>live</b> until you're back in.
        </li>
        <li>
          Tag someone in person. The runner taps <b>I got tagged</b>, or the hunter claims the tag and the runner
          confirms.
        </li>
        <li>Runners still free when time runs out win. Tag everyone first and the hunters win.</li>
      </ol>
      <p className="muted">
        Each team sees its own players live and can talk on team radio. Runners never see hunters. Play somewhere safe,
        watch for traffic, and stay off private property.
      </p>
    </div>
  );
}
