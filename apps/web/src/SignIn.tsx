import { useState } from "react";
import { api, type Session } from "./api";
import { Frame } from "./Frame";
import { InkFilter, Writing, stroke } from "./Ink";
import { useCompact } from "./useCompact";

export function SignIn(p: { session: Session }) {
  const compact = useCompact();
  const next = location.pathname.startsWith("/b/") ? location.pathname : "/";
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState(
    new URLSearchParams(location.search).has("signin") ? "Google sign-in didn’t finish. Try again." : "",
  );

  const door = (
    <div className="door">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {p.session.google && (
        <a className="google" href={`/auth/google?next=${encodeURIComponent(next)}`}>
          <GoogleMark /> Sign in with Google
        </a>
      )}
      {p.session.dev && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api("POST", "/auth/dev", { email, name });
              location.href = next;
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <input type="email" required placeholder="Email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <input placeholder="Name" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary">Test sign-in</button>
        </form>
      )}
      {!p.session.google && !p.session.dev && (
        <p>Sign-in isn’t set up yet. Add the Google keys described in the README, then restart.</p>
      )}
      {p.session.pages && <PageLinks />}
    </div>
  );

  return (
    <main className={`app${compact ? " compact" : ""}`}>
      <InkFilter />
      <Frame
        surface={
          <>
            <div className="block" style={{ left: 90, top: 70, width: 1700 }}>
              <Writing text="beyaztahta" color="black" size={210} seed="beyaztahta" />
            </div>
            <svg className="lines" aria-hidden="true">
              <path className="drawn blue" pathLength={1} d={stroke("beyaztahta", "h", 96, 330, 860, 9)} />
            </svg>
            <div className="block" style={{ left: 96, top: 390, width: 1300 }}>
              <Writing text={"A whiteboard like the real one.\nWhen it’s full, erase something."} color="blue" size={74} seed="tag" />
            </div>
          </>
        }
        overlay={compact ? undefined : () => door}
        tray={null}
      />
      {compact && <section className="panel">{door}</section>}
    </main>
  );
}

export const PageLinks = () => (
  <nav className="pages">
    <a href="/about">About</a>
    <a href="/privacy">Privacy policy</a>
    <a href="/terms">Terms</a>
  </nav>
);

const GoogleMark = () => (
  <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.500c3.540 0 6.710 1.220 9.210 3.600l6.850-6.850C35.900 2.380 30.470 0 24 0 14.620 0 6.510 5.380 2.560 13.220l7.980 6.190C12.430 13.720 17.740 9.500 24 9.500z" />
    <path fill="#4285F4" d="M46.980 24.550c0-1.570-.15-3.090-.38-4.550H24v9.020h12.940c-.58 2.960-2.260 5.480-4.780 7.180l7.730 6c4.510-4.180 7.090-10.360 7.090-17.650z" />
    <path fill="#FBBC05" d="M10.530 28.590c-.48-1.450-.76-2.990-.76-4.590s.27-3.140.76-4.590l-7.980-6.190C.92 16.460 0 20.120 0 24c0 3.880.92 7.540 2.560 10.780l7.970-6.190z" />
    <path fill="#34A853" d="M24 48c6.480 0 11.930-2.130 15.890-5.810l-7.730-6c-2.150 1.450-4.920 2.300-8.160 2.300-6.260 0-11.570-4.220-13.470-9.910l-7.980 6.190C6.510 42.620 14.620 48 24 48z" />
  </svg>
);
