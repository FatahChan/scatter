import { lazy, Suspense, useEffect, useState } from "react";
import { isGameCode } from "../shared/protocol";
import { Home } from "./Home";
import { InstallGuide } from "./InstallGuide";

// the map library is big; only load it once you're in a game
const GameScreen = lazy(() => import("./GameScreen").then((m) => ({ default: m.GameScreen })));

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
      <Suspense
        fallback={
          <main className="page center">
            <div className="spinner" />
          </main>
        }
      >
        <GameScreen key={m[1]} code={m[1].toUpperCase()} />
      </Suspense>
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
