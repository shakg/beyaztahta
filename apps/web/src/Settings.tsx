import { useEffect, useRef, useState, type ReactNode } from "react";
import { Activity } from "./Activity";
import { api, type BoardInfo, type LinkRole, type Session, type User } from "./api";
import { Dialog } from "./Board";
import type { Doc } from "./board";
import type { PlainNode } from "./boardFile";
import { BoardsIcon, ChevronIcon, CloseIcon, ExportIcon, HistoryIcon, PencilIcon, PeopleIcon, PersonIcon, TemplateIcon } from "./icons";
import type { Role } from "./live";
import "./settings.css";
import { Templates } from "./Templates";
import { Export, Import } from "./Transfer";

interface Props {
  boardId: string;
  user: User;
  session: Session;
  role?: Role;
  doc?: Doc;
  onChange(): void;
  /** Puts a template on this board. Missing for people who can't write on it. */
  onTemplate?(board: PlainNode, replace: boolean): void;
  onClose(): void;
}

type Page = "sharing" | "activity" | "name" | "export" | "boards" | "templates" | "account";

const TITLES: Record<Page, string> = {
  sharing: "Sharing",
  activity: "Activity",
  name: "Rename or delete",
  export: "Export",
  boards: "All boards",
  templates: "Templates",
  account: "Account",
};

/** Who can open a board, in a few words. */
function access(b: BoardInfo): string {
  if (b.role !== "owner") return b.role === "editor" ? "You can write" : "You can view";
  if (b.linkRole && b.linkRole !== "none") return "Anyone with the link";
  const others = b.members?.length ?? 0;
  if (others === 0) return "Only you";
  return others === 1 ? "You and 1 other" : `You and ${others} others`;
}

export function Settings(p: Props) {
  const [board, setBoard] = useState<BoardInfo>();
  const [boards, setBoards] = useState(p.session.boards ?? []);
  const [picked, setPicked] = useState<Page>("sharing");
  /** On phones: whether the picked page is open, rather than the list of them. */
  const [inside, setInside] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [name, setName] = useState("");
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const path = `/api/boards/${p.boardId}`;
  const link = `${location.origin}/b/${p.boardId}`;

  const attempt = async (work: () => Promise<void>) => {
    setError("");
    try {
      await work();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const run = (work: () => Promise<BoardInfo>) =>
    attempt(async () => {
      const b = await work();
      setBoard(b);
      setName(b.name);
    });
  useEffect(() => void run(() => api("GET", path)), [path, p.role]);

  // Boards may have been shared or renamed since the page loaded.
  useEffect(() => {
    api<Session>("GET", "/api/session").then(
      (s) => s.boards && setBoards(s.boards),
      () => {},
    );
  }, [board?.name]);

  // On phones the button that was pressed is gone now, so move the focus along.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    if (!inside) nav.current!.querySelector<HTMLElement>("[aria-current]")?.focus();
    else if (!nav.current!.offsetParent) title.current!.focus();
  }, [inside]);
  const go = (page: Page | undefined) => {
    moved.current = true;
    setError("");
    if (page) setPicked(page);
    setInside(page !== undefined);
  };

  const setMember = (address: string, r: string) =>
    run(() => api("PUT", `${path}/members`, { email: address, role: r }));
  const own = boards.filter((b) => b.role === "owner");
  const shared = boards.filter((b) => b.role !== "owner");
  const owner = board?.role === "owner";
  const page = (picked === "name" || picked === "activity") && board && !owner ? "sharing" : picked;
  const boardName = board?.name ?? boards.find((b) => b.id === p.boardId)?.name ?? "This board";

  const tab = (id: Page, icon: ReactNode, now?: string) => (
    <button data-page={id} aria-current={page === id ? "page" : undefined} onClick={() => go(id)}>
      {icon}
      <span>
        {TITLES[id]}
        {now && <small>{now}</small>}
      </span>
      <ChevronIcon />
    </button>
  );

  const list = (heading: string, items: BoardInfo[]) => (
    <section>
      <h3>{heading}</h3>
      <ul className="boards">
        {items.map((b) => (
          <li key={b.id}>
            <a href={`/b/${b.id}`} aria-current={b.id === p.boardId ? "page" : undefined}>
              <span className="who">
                {b.name}
                {b.role !== "owner" && (
                  <small>
                    {b.owner}, {b.role === "editor" ? "can write" : "can view"}
                  </small>
                )}
              </span>
              {b.id === p.boardId && <em>Open now</em>}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );

  const pages: Record<Page, () => ReactNode> = {
    sharing: () =>
      board &&
      (owner ? (
        <>
          <section>
            <h3>Add a person</h3>
            <form
              className="fieldrow invite"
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
                placeholder="Their Google email"
                aria-label="Their Google email"
              />
              <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="What they can do">
                <option value="editor">Can write</option>
                <option value="viewer">Can view</option>
              </select>
              <button className="primary">Add</button>
            </form>
            <p className="fine">No email is sent, so pass them the link yourself.</p>
          </section>
          <section>
            <h3>Board link</h3>
            <div className="fieldrow">
              <select
                className="wide"
                aria-label="What anyone with the link can do"
                value={board.linkRole}
                onChange={(e) => run(() => api("PATCH", path, { linkRole: e.target.value as LinkRole }))}
              >
                <option value="none">Only added people</option>
                <option value="viewer">Anyone with it can view</option>
                <option value="editor">Anyone with it can write</option>
              </select>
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
            </div>
          </section>
          <section>
            <h3>People</h3>
            <ul className="rows">
              <li>
                <span className="who">
                  {p.user.name || p.user.email} (you)
                  <small>{p.user.email}</small>
                </span>
                Owner
              </li>
              {board.members?.map((m) => (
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
          </section>
        </>
      ) : (
        <p>
          This board belongs to {board.owner}. You can {board.role === "editor" ? "write on" : "view"} it. Only its
          owner can change who has access.
        </p>
      )),

    activity: () => <Activity path={path} />,

    name: () =>
      board && (
        <>
          <section>
            <h3>Board name</h3>
            <form
              className="fieldrow"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => api("PATCH", path, { name }))) p.onChange();
              }}
            >
              <input
                value={name}
                maxLength={60}
                required
                aria-label="Board name"
                onChange={(e) => setName(e.target.value)}
              />
              <button disabled={name.trim() === board.name}>Rename</button>
            </form>
          </section>
          <section>
            <h3>Delete this board</h3>
            {own.length > 1 ? (
              <button className="delete" onClick={() => setDeleting(true)}>
                Delete board
              </button>
            ) : (
              <p className="fine">This is your only board, so it can’t be deleted.</p>
            )}
          </section>
        </>
      ),

    export: () => p.doc && <Export doc={p.doc} name={boardName} />,

    boards: () => (
      <>
        {list("Your boards", own)}
        {shared.length > 0 && list("Shared with you", shared)}
        <section>
          <h3>New board</h3>
          <form
            className="fieldrow"
            onSubmit={(e) => {
              e.preventDefault();
              void attempt(async () => {
                const b = await api<BoardInfo>("POST", "/api/boards", { name: newName });
                location.href = `/b/${b.id}`;
              });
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
          <div className="import">
            <span>Or start from a ready layout.</span>
            <button onClick={() => go("templates")}>Templates</button>
          </div>
          <Import />
        </section>
      </>
    ),

    templates: () => <Templates boardId={p.boardId} boardName={boardName} doc={p.doc} onUse={p.onTemplate} />,

    account: () => (
      <section>
        <ul className="rows">
          <li>
            <span className="who">
              {p.user.name || p.user.email}
              <small>{p.user.email}</small>
            </span>
            <button
              onClick={() =>
                attempt(async () => {
                  await api("POST", "/auth/logout");
                  location.href = "/";
                })
              }
            >
              Sign out
            </button>
          </li>
        </ul>
      </section>
    ),
  };

  return (
    <Dialog label="Settings" onClose={p.onClose}>
      <div className={`settings${inside ? " inside" : ""}`}>
        <nav ref={nav} aria-label="Settings">
          <h2>Settings</h2>
          <h3 title={boardName}>{boardName}</h3>
          {tab("sharing", <PeopleIcon />, board ? access(board) : error ? "Couldn’t load" : "…")}
          {owner && tab("activity", <HistoryIcon />, "Who wrote and erased what")}
          {owner && tab("name", <PencilIcon />)}
          {tab("export", <ExportIcon />, "PNG, SVG or JSON")}
          <h3>You</h3>
          {tab("boards", <BoardsIcon />, boards.length === 1 ? "1 board" : `${boards.length} boards`)}
          {tab("templates", <TemplateIcon />, "Layouts to start from")}
          {tab("account", <PersonIcon />, p.user.email)}
        </nav>

        <div className="page">
          <header>
            <button className="plain back" aria-label="Back to all settings" onClick={() => go(undefined)}>
              <ChevronIcon />
            </button>
            <h2 ref={title} tabIndex={-1}>
              {TITLES[page]}
            </h2>
            <form method="dialog">
              <button className="plain" aria-label="Close">
                <CloseIcon />
              </button>
            </form>
          </header>
          <div className="body" key={page}>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {pages[page]()}
          </div>
        </div>
      </div>

      {deleting && board && (
        <Dialog label="Delete this board" onClose={() => setDeleting(false)}>
          <h2>Delete “{board.name}”?</h2>
          <p>Everything on it goes, for everyone who shares it. This can’t be undone.</p>
          <div className="buttons">
            <button onClick={() => setDeleting(false)}>Keep it</button>
            <button
              className="primary"
              onClick={async () => {
                const gone = await attempt(async () => {
                  await api("DELETE", path);
                  location.href = "/";
                });
                if (!gone) setDeleting(false);
              }}
            >
              Delete board
            </button>
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}
