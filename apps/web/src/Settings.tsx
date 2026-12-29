import { useEffect, useState, type ReactNode } from "react";
import { api, type BoardInfo, type LinkRole, type Session, type User } from "./api";
import { Dialog } from "./Board";
import { CloseIcon } from "./icons";
import type { Role } from "./live";

interface Props {
  boardId: string;
  user: User;
  session: Session;
  role?: Role;
  onChange(): void;
  onClose(): void;
  children?: ReactNode;
}

export function Settings(p: Props) {
  const [board, setBoard] = useState<BoardInfo>();
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);
  const path = `/api/boards/${p.boardId}`;
  const link = `${location.origin}/b/${p.boardId}`;

  const run = async (work: () => Promise<BoardInfo>) => {
    setError("");
    try {
      const b = await work();
      setBoard(b);
      setName(b.name);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  useEffect(() => void run(() => api("GET", path)), [path, p.role]);

  const setMember = (address: string, r: string) => run(() => api("PUT", `${path}/members`, { email: address, role: r }));
  const others = p.session.boards ?? [];

  return (
    <Dialog label="Settings" onClose={p.onClose}>
      <header>
        <h2>{board?.role === "owner" ? "Share this board" : "Settings"}</h2>
        <form method="dialog">
          <button className="plain" aria-label="Close">
            <CloseIcon />
          </button>
        </form>
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {board?.role === "owner" && (
        <>
          <section>
            <form
              className="invite"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await setMember(email, role)) setEmail("");
              }}
            >
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Teammate’s Google email"
                aria-label="Teammate’s Google email"
              />
              <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="What they can do">
                <option value="editor">Can write</option>
                <option value="viewer">Can view</option>
              </select>
              <button className="primary">Add</button>
            </form>
            {board.members && board.members.length > 0 && (
              <ul>
                {board.members.map((m) => (
                  <li key={m.email}>
                    <span className="who">
                      {m.name || m.email}
                      <small>{m.name ? m.email : "Hasn’t signed in yet"}</small>
                    </span>
                    <select
                      value={m.role}
                      aria-label={`What ${m.email} can do`}
                      onChange={(e) => setMember(m.email, e.target.value)}
                    >
                      <option value="editor">Can write</option>
                      <option value="viewer">Can view</option>
                    </select>
                    <button
                      className="plain"
                      aria-label={`Remove ${m.email}`}
                      title="Remove"
                      onClick={() => run(() => api("DELETE", `${path}/members/${encodeURIComponent(m.email)}`))}
                    >
                      <CloseIcon />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="fine">No email is sent, so pass them the link yourself.</p>
          </section>

          <section className="row">
            <label>
              Anyone with the link
              <select
                value={board.linkRole}
                onChange={(e) => run(() => api("PATCH", path, { linkRole: e.target.value as LinkRole }))}
              >
                <option value="none">Has no access</option>
                <option value="viewer">Can view</option>
                <option value="editor">Can write</option>
              </select>
            </label>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  setError(`Copy this link: ${link}`);
                }
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </button>
          </section>

          <section>
            <form
              className="row"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => api("PATCH", path, { name }))) p.onChange();
              }}
            >
              <label>
                Board name
                <input value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} />
              </label>
              <button disabled={name.trim() === board.name}>Rename</button>
            </form>
          </section>
        </>
      )}

      {board && board.role !== "owner" && (
        <section>
          <p>
            <b>{board.name}</b> belongs to {board.owner}. You can {board.role === "editor" ? "write on" : "view"} it.
          </p>
        </section>
      )}

      {(others.length > 1 || board?.role !== "owner") && (
        <section>
          <h3>Boards</h3>
          <ul>
            {others.map((b) => (
              <li key={b.id}>
                <a href={`/b/${b.id}`} aria-current={b.id === p.boardId ? "page" : undefined}>
                  {b.name}
                  <small>{b.role === "owner" ? "Yours" : `Shared by ${b.owner}`}</small>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {p.children}

      <footer>
        <span>{p.user.email}</span>
        <button
          className="plain"
          onClick={async () => {
            try {
              await api("POST", "/auth/logout");
              location.href = "/";
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Sign out
        </button>
      </footer>
    </Dialog>
  );
}
