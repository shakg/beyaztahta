import { useEffect, useMemo, useRef, useState } from "react";
import { api, type BoardInfo } from "./api";
import { Dialog } from "./Board";
import { H, W, isEmpty, place, type Doc } from "./board";
import type { PlainNode } from "./boardFile";
import { layout } from "./fit";
import { stroke } from "./Ink";
import { READY_MADE, withIds, type Template } from "./templates";

/** A small drawing of a layout. */
function Preview({ board }: { board: PlainNode }) {
  const { cells, lines } = useMemo(() => place(withIds(board)), [board]);
  return (
    <svg className="preview" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {lines.map(({ line, rect: r }) => (
        <path
          key={line.id}
          className={line.color}
          d={line.dir === "v" ? stroke(line.id, "v", line.pos, r.y, r.h) : stroke(line.id, "h", r.x, line.pos, r.w)}
        />
      ))}
      {cells.map(({ cell, rect }) => {
        if (!cell.title) return null;
        const { title, underline } = layout(cell, rect);
        return (
          <text
            key={cell.id}
            className={`hand ${cell.title.color}`}
            x={title.x + underline.x}
            y={title.y + title.size * 0.9}
            fontSize={title.size}
          >
            {cell.title.text}
          </text>
        );
      })}
    </svg>
  );
}

interface Props {
  boardId: string;
  boardName: string;
  doc?: Doc;
  /** Puts a layout on the open board. Missing for people who can't write on it. */
  onUse?(board: PlainNode, replace: boolean): void;
}

/** Starts boards from a layout, and keeps the ones people save. */
export function Templates(p: Props) {
  const [own, setOwn] = useState<Template[]>();
  const [open, setOpen] = useState<Template>();
  const [name, setName] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = () =>
    api<Template[]>("GET", "/api/templates").then(
      (list) => {
        setOwn(list);
        setError("");
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => void load(), []);

  const save = async () => {
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const made = await api<Template>("POST", "/api/templates", { name, from: p.boardId });
      setName("");
      setSaved(`Saved as “${made.name}”.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  const grid = (list: Template[]) => (
    <ul className="templates">
      {list.map((t) => (
        <li key={t.id}>
          <button onClick={() => setOpen(t)}>
            <Preview board={t.board} />
            <span>{t.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <section>
        <h3>Your templates</h3>
        {own && own.length > 0 && grid(own)}
        <form
          className="fieldrow"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            required
            maxLength={60}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setSaved("");
            }}
            placeholder="Name of a new template"
            aria-label="Name of a new template"
          />
          <button disabled={busy}>Save this board</button>
        </form>
        <p className="fine" role="status">
          {saved || "Saves its lines, titles, text sizes and alignment. The writing, stickers and post-its stay out. Only you see it."}
        </p>
      </section>
      <section>
        <h3>Ready-made</h3>
        {grid(READY_MADE)}
      </section>
      {open && (
        <Use
          {...p}
          template={open}
          mine={own?.includes(open) ?? false}
          onChanged={() => {
            setOpen(undefined);
            void load();
          }}
          onClose={() => setOpen(undefined)}
        />
      )}
    </>
  );
}

/** One template up close: start a board from it, or change it if it is the person's own. */
function Use(p: Props & { template: Template; mine: boolean; onChanged(): void; onClose(): void }) {
  const { template: t, onUse } = p;
  const [name, setName] = useState(t.name);
  const [asking, setAsking] = useState<"replace" | "delete">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/templates/${t.id}`;
  // Or the dialog puts the focus on the name, which brings up the keyboard on phones.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), [asking]);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
      setAsking(undefined);
      setBusy(false);
    }
  };
  const occupied =
    p.doc !== undefined && ((p.doc.items?.length ?? 0) > 0 || place(p.doc.root).cells.some(({ cell }) => !isEmpty(cell)));

  if (asking) {
    const replacing = asking === "replace";
    return (
      <Dialog key={asking} label={replacing ? "Replace this board" : "Delete this template"} onClose={p.onClose}>
        <h2>{replacing ? `Replace everything on “${p.boardName}”?` : `Delete “${t.name}”?`}</h2>
        <p>
          {replacing
            ? "Its lines, writing, stickers and post-its go, for everyone who shares it. You can undo this right after."
            : "Boards you made from it stay as they are. This can’t be undone."}
        </p>
        <div className="buttons">
          <button onClick={() => setAsking(undefined)}>Keep it</button>
          <button
            className="primary"
            disabled={busy || (replacing && !onUse)}
            onClick={() =>
              replacing
                ? onUse?.(t.board, true)
                : attempt(async () => {
                    await api("DELETE", path);
                    p.onChanged();
                  })
            }
          >
            {replacing ? "Replace board" : "Delete template"}
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog key="use" label={t.name} onClose={p.onClose}>
      <div className="use">
        <h2 ref={title} tabIndex={-1}>
          {t.name}
        </h2>
        {t.about && <p>{t.about}</p>}
        <Preview board={t.board} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(async () => {
              const made = await api<BoardInfo>("POST", "/api/boards", { name, board: t.board });
              location.href = `/b/${made.id}`;
            });
          }}
        >
          <label>
            {p.mine ? "Name" : "Name of the new board"}
            <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="buttons">
            {p.mine && (
              <>
                <button type="button" className="delete" disabled={busy} onClick={() => setAsking("delete")}>
                  Delete
                </button>
                <button
                  type="button"
                  disabled={busy || !name.trim() || name.trim() === t.name}
                  onClick={() =>
                    attempt(async () => {
                      await api("PATCH", path, { name });
                      p.onChanged();
                    })
                  }
                >
                  Rename
                </button>
              </>
            )}
            <span />
            {onUse && (
              <button type="button" disabled={busy} onClick={() => (occupied ? setAsking("replace") : onUse(t.board, false))}>
                Use on this board
              </button>
            )}
            <button className="primary" disabled={busy}>
              New board
            </button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
