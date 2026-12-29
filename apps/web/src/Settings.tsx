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
  const [boards, setBoards] = useState(p.session.boards ?? []);
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState(false);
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
  const own = boards.filter((b) => b.role === "owner");
  const shared = boards.filter((b) => b.role !== "owner");

  // Boards may have been shared or renamed since the page loaded.
  useEffect(() => {
    api<Session>("GET", "/api/session").then(
      (s) => s.boards && setBoards(s.boards),
      () => {},
    );
  }, [board?.name]);

  const list = (title: string, items: BoardInfo[]) => (
    <>
      <h3>{title}</h3>
      <ul className="boards">
        {items.map((b) => (
          <li key={b.id}>
            <a href={`/b/${b.id}`} aria-current={b.id === p.boardId ? "page" : undefined}>
              {b.name}
              {b.role !== "owner" && (
                <small>
                  {b.owner}, {b.role === "editor" ? "can write" : "can view"}
                </small>
              )}
            </a>
          </li>
        ))}
      </ul>
    </>
  );

  return (
    <Dialog label="Settings" onClose={p.onClose}>
      <header>
        <h2>Settings</h2>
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

      <section>
        {list("Your boards", own)}
        <form
          className="invite"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            try {
              const b = await api<BoardInfo>("POST", "/api/boards", { name: newName });
              location.href = `/b/${b.id}`;
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          <input
            required
            maxLength={60}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Name of a new board"
            aria-label="Name of a new board"
          />
          <button>Create</button>
        </form>
      </section>
      {shared.length > 0 && <section>{list("Shared with you", shared)}</section>}

      {board?.role === "owner" && (
        <>
          <section>
            <h3>Share “{board.name}”</h3>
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
            {own.length > 1 && (
              <button className="plain delete" onClick={() => setDeleting(true)}>
                Delete this board
              </button>
            )}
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

      {deleting && board && (
        <Dialog label="Delete this board" onClose={() => setDeleting(false)}>
          <h2>Delete “{board.name}”?</h2>
          <p>Everything on it goes, for everyone who shares it. This can’t be undone.</p>
          <div className="buttons">
            <button onClick={() => setDeleting(false)}>Keep it</button>
            <button
              className="primary"
              onClick={async () => {
                try {
                  await api("DELETE", path);
                  location.href = "/";
                } catch (e) {
                  setDeleting(false);
                  setError((e as Error).message);
                }
              }}
            >
              Delete board
            </button>
          </div>
        </Dialog>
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
