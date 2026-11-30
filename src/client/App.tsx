import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { isGameCode } from "../shared/protocol";
import { Home } from "./Home";
import { InstallGuide } from "./InstallGuide";

// the map library is big; only load it once you're in a game
const GameScreen = lazy(() =>
  import("./GameScreen")
    .then((m) => {
      sessionStorage.removeItem("scatter:reloaded");
      return { default: m.GameScreen };
    })
    .catch((e) => {
      // After a redeploy the old file names are gone. Reload once to pick up the new ones.
      if (!sessionStorage.getItem("scatter:reloaded")) {
        sessionStorage.setItem("scatter:reloaded", "1");
        location.reload();
        return new Promise<never>(() => {});
      }
      throw e;
    }),
);

/** Shows a way out instead of a blank screen if something crashes. */
class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="page center">
        <h1>Something went wrong</h1>
        <p className="muted">{this.state.error.message}</p>
        <button className="btn primary big" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}

export function navigate(path: string) {
  history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const l = () => setPath(location.pathname);
    window.addEventListener("popstate", l);
    return () => window.removeEventListener("popstate", l);
  }, []);
  return path;
}

export function App() {
  const path = usePath();
  const m = path.match(/^\/g\/([A-Za-z0-9]+)\/?$/);
  if (m && isGameCode(m[1].toUpperCase()))
    return (
      <Crash>
      <Suspense
        fallback={
          <main className="page center">
            <div className="spinner" />
          </main>
        }
      >
        <GameScreen key={m[1]} code={m[1].toUpperCase()} />
      </Suspense>
      </Crash>
    );
  if (path === "/install")
    return (
      <main className="page">
        <a className="back" href="/" onClick={(e) => (e.preventDefault(), navigate("/"))}>
          ← Scatter
        </a>
        <h1>Install Scatter</h1>
        <InstallGuide link={location.origin} />
      </main>
    );
  return <Home />;
}
