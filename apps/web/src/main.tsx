import "@fontsource/caveat-brush/latin.css";
import "@fontsource/caveat-brush/latin-ext.css";
import "@fontsource-variable/instrument-sans";
import "./styles.css";

import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type Session } from "./api";
import { Board } from "./Board";
import { loadHandwriting } from "./fit";
import { SignIn } from "./SignIn";

function App() {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [s] = await Promise.all([api<Session>("GET", "/api/session"), loadHandwriting()]);
      // "/" is your own board, which the server lists first.
      if (s.user && s.boards && !location.pathname.startsWith("/b/")) {
        history.replaceState(null, "", `/b/${s.boards[0].id}`);
      }
      setSession(s);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (error) {
    return (
      <main className="app">
        <div className="closed">
          <h1>{error}</h1>
          <button className="primary" onClick={load}>
            Try again
          </button>
        </div>
      </main>
    );
  }
  if (!session) return null;
  if (!session.user) return <SignIn session={session} />;
  return <Board id={location.pathname.split("/")[2]} user={session.user} session={session} onSessionChange={load} />;
}

createRoot(document.getElementById("root")!).render(<App />);
