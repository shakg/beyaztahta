import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  H,
  MAX_TEXT,
  MAX_TITLE,
  W,
  canSplit,
  firstHalf,
  isEmpty,
  place,
  range,
  replace,
  snap,
  withInk,
  type Cell,
  type Color,
  type Dir,
  type Field,
  type Line,
  type Rect,
} from "./board";
import { layout } from "./fit";
import { Frame } from "./Frame";
import { AddIcon, CloseIcon, EraseIcon, LineIcon, TitleIcon, WriteIcon } from "./icons";
import { InkFilter, Writing, stroke, swipe } from "./Ink";
import { useLive } from "./live";
import { Settings } from "./Settings";
import { Tray } from "./Tray";
import { useCompact, useVisibleArea } from "./useCompact";
import type { Session, User } from "./api";

// "Row" draws a line from top to bottom, as the board was specified.
// Swap the two values to give the names their spreadsheet meaning.
const LINE_FOR: Record<"row" | "column", Dir> = { row: "v", column: "h" };

const FULL = "This space is full. Erase something first.";

interface Editing {
  id: string;
  field: Field;
  text: string;
  color: Color;
}
interface Notice {
  text: string;
  undo?: boolean;
}

export function Board(p: { id: string; user: User; session: Session; onSessionChange(): void }) {
  const compact = useCompact();
  const area = useVisibleArea();
  const [color, setColor] = useState<Color>("black");
  const [active, setActive] = useState("");
  const [adding, setAdding] = useState(false);
  const [ghost, setGhost] = useState<Dir>();
  const [editing, setEditing] = useState<Editing>();
  const [drag, setDrag] = useState<{ id: string; pos: number }>();
  const [notice, setNotice] = useState<Notice>();
  const [dialog, setDialog] = useState<"settings" | "wipe">();

  const now = useRef(editing);
  now.current = editing;
  const unsent = useRef(0);

  const live = useLive(p.id, {
    onOpen() {
      const e = now.current;
      if (!e) return;
      live.send({ t: "focus", id: e.id });
      live.send({ t: "write", ...e });
    },
    onRefused(r) {
      setNotice({ text: r.message });
      if (now.current?.id === r.id && (r.op === "focus" || r.op === "write")) {
        clearTimeout(unsent.current);
        setEditing(undefined);
      }
    },
    onErased: () => setNotice({ text: "Erased.", undo: true }),
  });
  const { doc, me, people, send } = live;
  const ready = live.status === "open";
  const canWrite = ready && me !== undefined && me.role !== "viewer";

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), notice.undo ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    document.title = me ? `${me.name} | whiteb` : "whiteb";
  }, [me]);

  const view = useMemo(() => {
    if (!doc) return undefined;
    let root = doc.root;
    if (drag) root = replace(root, drag.id, (n) => (n.dir ? { ...n, pos: drag.pos } : n));
    if (editing) {
      root = replace(root, editing.id, (n) => (n.dir ? n : withInk(n, editing.field, editing)));
    }
    return place(root);
  }, [doc, drag, editing]);

  const cellAt = (id: string) => view?.cells.find((c) => c.cell.id === id);
  const selected = cellAt(active);
  const selectedLine = view?.lines.find((l) => l.line.id === active);

  const pick = useCallback((id: string) => {
    setActive(id);
    setAdding(false);
    setGhost(undefined);
  }, []);

  const flush = () => {
    clearTimeout(unsent.current);
    unsent.current = 0;
    if (now.current) send({ t: "write", ...now.current });
  };

  const finish = () => {
    if (!now.current) return;
    if (unsent.current) flush();
    send({ t: "focus", id: "" });
    now.current = undefined;
    setEditing(undefined);
  };

  const write = (cell: Cell, field: Field) => {
    if (!canWrite) return;
    finish();
    pick(cell.id);
    const ink = cell[field];
    const next = { id: cell.id, field, text: ink?.text ?? "", color: ink?.color ?? color };
    setColor(next.color);
    send({ t: "focus", id: cell.id });
    now.current = next;
    setEditing(next);
  };

  /** Takes in what was typed, unless it no longer fits. Returns whether it did. */
  const type = (text: string): boolean => {
    const e = now.current;
    const spot = e && cellAt(e.id);
    if (!e || !spot) return false;
    const limit = e.field === "title" ? MAX_TITLE : MAX_TEXT;
    if (text.length > e.text.length) {
      const after = layout(withInk(spot.cell, e.field, { ...e, text }), spot.rect, e.field === "title");
      if (!after.fits || Array.from(text).length > limit) {
        setNotice({ text: FULL });
        return false;
      }
    }
    const next = { ...e, text };
    now.current = next;
    setEditing(next);
    if (!unsent.current) unsent.current = window.setTimeout(flush, 120);
    return true;
  };

  const takeMarker = (c: Color) => {
    setColor(c);
    if (!now.current) return;
    now.current = { ...now.current, color: c };
    setEditing(now.current);
    flush();
  };

  const split = (cell: Cell, rect: Rect, dir: Dir) => {
    if (!canSplit(rect, dir)) {
      setNotice({ text: "There is no room for another line here." });
      return;
    }
    if (!isEmpty(cell) && !layout(cell, firstHalf(rect, dir)).fits) {
      setNotice({ text: "What’s written here wouldn’t fit in half the space. Erase something first." });
      return;
    }
    pick("");
    send({ t: "split", id: cell.id, dir, color });
  };

  const eraseLine = (id: string) => {
    pick("");
    send({ t: "eraseLine", id });
  };

  /** Where a dragged line may go: snapped, in range, and without squeezing text out. */
  const settle = (line: Line, rect: Rect, wanted: number, free = false): number => {
    const others = view!.lines.filter((l) => l.line.dir === line.dir && l.line.id !== line.id).map((l) => l.line.pos);
    const [lo, hi] = range(line, rect);
    const pos = Math.min(hi, Math.max(lo, free ? wanted : snap(wanted, line.dir, others)));
    const moved = place(replace(doc!.root, line.id, (n) => (n.dir ? { ...n, pos } : n)));
    const squeezed = moved.cells.some((c) => !isEmpty(c.cell) && !layout(c.cell, c.rect).fits);
    return squeezed ? line.pos : pos;
  };

  const actions = (cell: Cell, rect: Rect) => (
    <Actions
      cell={cell}
      adding={adding}
      onWrite={() => write(cell, "text")}
      onTitle={() => write(cell, "title")}
      onAdd={() => setAdding(true)}
      onBack={() => {
        setAdding(false);
        setGhost(undefined);
      }}
      onSplit={(d) => split(cell, rect, d)}
      onPreview={setGhost}
      onErase={() => {
        pick("");
        send({ t: "eraseCell", id: cell.id });
      }}
    />
  );

  const editor = (className: string, block?: { size: number }) =>
    editing && (
      <Editor
        key={`${editing.id}/${editing.field}`}
        className={className}
        value={editing.text}
        color={editing.color}
        size={block?.size}
        label={editing.field === "title" ? "Title" : "Writing on the board"}
        singleLine={editing.field === "title"}
        onType={type}
        onDone={(e) => {
          const cell = cellAt(editing.id)?.cell;
          if (e === "enter" && cell) write(cell, "text");
          else finish();
        }}
      />
    );

  if (live.status === "denied") {
    return <NoAccess user={p.user} />;
  }

  const surface = (
    <>
      <svg className="smudges" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {doc?.smudges.map((s, i) => (
          <path key={i} className={s.color} d={swipe(`${s.x}/${s.y}`, s.x, s.y, s.w, s.h)} />
        ))}
      </svg>
      <svg className="lines" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {view?.lines.map(({ line, rect }) => (
          <path
            key={line.id}
            className={`drawn ${line.color}`}
            pathLength={1}
            d={
              line.dir === "v"
                ? stroke(line.id, "v", line.pos, rect.y + 7, rect.h - 14)
                : stroke(line.id, "h", rect.x + 7, line.pos, rect.w - 14)
            }
          />
        ))}
        {ghost && selected && (
          <path
            className={`ghost ${color}`}
            d={
              ghost === "v"
                ? stroke("ghost", "v", selected.rect.x + selected.rect.w / 2, selected.rect.y + 7, selected.rect.h - 14)
                : stroke("ghost", "h", selected.rect.x + 7, selected.rect.y + selected.rect.h / 2, selected.rect.w - 14)
            }
          />
        )}
      </svg>
      {view?.cells.map(({ cell, rect }) => {
        const mine = editing?.id === cell.id ? editing.field : undefined;
        const l = layout(cell, rect, mine === "title");
        const box = (b: Rect) => ({ left: b.x, top: b.y, width: b.w, height: b.h });
        return (
          <div key={cell.id}>
            {(cell.title || mine === "title") && (
              <div className="block title" style={box(l.title)}>
                {cell.title && <Writing {...cell.title} size={l.title.size} seed={`${cell.id}t`} />}
                {cell.title && (
                  <svg className="underline" aria-hidden="true">
                    <path className={cell.title.color} d={stroke(cell.id, "h", 2, 8, l.underline, 4)} />
                  </svg>
                )}
                {mine === "title" && !compact && editor("inplace", l.title)}
              </div>
            )}
            <div className="block" style={box(l.text)}>
              {cell.text && <Writing {...cell.text} size={l.text.size} seed={cell.id} />}
              {mine === "text" && !compact && editor("inplace", l.text)}
            </div>
          </div>
        );
      })}
    </>
  );

  const overlay = (scale: number) => (
    <>
      {view?.cells.map(({ cell, rect }) => {
        const writer = people.find((x) => x.writing === cell.id && x.conn !== me?.conn);
        const busy = editing?.id === cell.id;
        const on = active === cell.id && canWrite && !busy && !drag;
        return (
          <div
            key={cell.id}
            className={`cell${on && compact ? " picked" : ""}${busy ? " busy" : ""}`}
            style={{ left: rect.x * scale, top: rect.y * scale, width: rect.w * scale, height: rect.h * scale }}
            role="group"
            aria-label={cell.title?.text ?? cell.text?.text.slice(0, 80) ?? "Empty space"}
            tabIndex={canWrite ? 0 : -1}
            onPointerEnter={(e) => e.pointerType === "mouse" && !compact && active !== cell.id && pick(cell.id)}
            onPointerLeave={(e) => e.pointerType === "mouse" && !compact && pick("")}
            onFocus={() => active !== cell.id && !editing && pick(cell.id)}
            onClick={(e) => {
              if (e.target !== e.currentTarget) return;
              if (compact) {
                finish();
                pick(cell.id);
              } else if (!isEmpty(cell)) {
                const y = (e.clientY - e.currentTarget.getBoundingClientRect().top) / scale + rect.y;
                const onTitle = cell.title && y < layout(cell, rect).text.y;
                write(cell, onTitle ? "title" : "text");
              }
            }}
            onDoubleClick={() => !compact && isEmpty(cell) && write(cell, "text")}
          >
            {writer ? (
              <span className="writer">{writer.name} is writing</span>
            ) : (
              on && !compact && <div className={`controls${isEmpty(cell) ? "" : " low"}`}>{actions(cell, rect)}</div>
            )}
          </div>
        );
      })}
      {canWrite &&
        !editing &&
        view?.lines.map(({ line, rect }) => (
          <LineHandle
            key={line.id}
            line={line}
            rect={rect}
            scale={scale}
            picked={active === line.id}
            compact={compact}
            settle={(pos, free) => settle(line, rect, pos, free)}
            onDrag={(pos) => setDrag(pos === undefined ? undefined : { id: line.id, pos })}
            onMove={(pos) => send({ t: "move", id: line.id, pos })}
            onPick={() => pick(line.id)}
            onErase={() => eraseLine(line.id)}
          />
        ))}
    </>
  );

  return (
    <main className={`app${compact ? " compact" : ""}`} style={{ height: area.height, top: area.top }}>
      <InkFilter />
      <Frame
        surface={surface}
        overlay={overlay}
        tray={
          <Tray
            canWrite={canWrite}
            color={color}
            people={people}
            self={me?.conn}
            onColor={takeMarker}
            onWipe={() => {
              finish();
              setDialog("wipe");
            }}
            onSettings={() => {
              finish();
              setDialog("settings");
            }}
          />
        }
      />

      {compact && canWrite && (
        <section className="panel" aria-label="Selected space">
          {editing ? (
            <>
              {editor("composer")}
              <button className="primary" onMouseDown={(e) => e.preventDefault()} onClick={finish}>
                Done
              </button>
            </>
          ) : selected ? (
            <>
              {actions(selected.cell, selected.rect)}
              {!isEmpty(selected.cell) && (
                <div className="readout">
                  {selected.cell.title && (
                    <button className={`title ${selected.cell.title.color}`} onClick={() => write(selected.cell, "title")}>
                      {selected.cell.title.text}
                    </button>
                  )}
                  {selected.cell.text && (
                    <button className={selected.cell.text.color} onClick={() => write(selected.cell, "text")}>
                      {selected.cell.text.text}
                    </button>
                  )}
                </div>
              )}
            </>
          ) : selectedLine ? (
            <div className="actions">
              <button onClick={() => eraseLine(selectedLine.line.id)}>
                <EraseIcon /> Erase line
              </button>
            </div>
          ) : (
            <p className="hint">Tap the board where you want to write.</p>
          )}
        </section>
      )}

      {!ready && doc && <div className="notice">Reconnecting…</div>}
      {ready && notice && (
        <div className="notice" role="status">
          {notice.text}
          {notice.undo && (
            <button
              onClick={() => {
                send({ t: "undo" });
                setNotice(undefined);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}

      {dialog === "settings" && (
        <Settings
          boardId={p.id}
          user={p.user}
          session={p.session}
          role={me?.role}
          onChange={p.onSessionChange}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === "wipe" && (
        <Dialog label="Wipe the board" onClose={() => setDialog(undefined)}>
          <h2>Wipe the whole board?</h2>
          <p>Everything on it goes, for everyone who shares it.</p>
          <div className="buttons">
            <button onClick={() => setDialog(undefined)}>Keep it</button>
            <button
              className="primary"
              onClick={() => {
                pick("");
                send({ t: "wipe" });
                setDialog(undefined);
              }}
            >
              Wipe board
            </button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

function Actions(p: {
  cell: Cell;
  adding: boolean;
  onWrite(): void;
  onTitle(): void;
  onAdd(): void;
  onBack(): void;
  onSplit(d: Dir): void;
  onPreview(d?: Dir): void;
  onErase(): void;
}) {
  if (!p.adding) {
    return (
      <div className="actions">
        <button onClick={p.onWrite}>
          <WriteIcon /> Write
        </button>
        <button onClick={p.onAdd}>
          <AddIcon /> Add
        </button>
        {!isEmpty(p.cell) && (
          <button onClick={p.onErase}>
            <EraseIcon /> Erase
          </button>
        )}
      </div>
    );
  }
  const line = (name: "row" | "column", label: string) => {
    const dir = LINE_FOR[name];
    return (
      <button
        title={dir === "v" ? "Draws a line from top to bottom" : "Draws a line from left to right"}
        onPointerEnter={() => p.onPreview(dir)}
        onPointerLeave={() => p.onPreview(undefined)}
        onFocus={() => p.onPreview(dir)}
        onBlur={() => p.onPreview(undefined)}
        onClick={() => p.onSplit(dir)}
      >
        <LineIcon dir={dir} /> {label}
      </button>
    );
  };
  return (
    <div className="actions">
      {line("row", "Row")}
      {line("column", "Column")}
      {!p.cell.title && (
        <button onClick={p.onTitle}>
          <TitleIcon /> Title
        </button>
      )}
      <button className="back" aria-label="Back" title="Back" onClick={p.onBack}>
        <CloseIcon />
      </button>
    </div>
  );
}

function Editor(p: {
  className: string;
  value: string;
  color: Color;
  size?: number;
  label: string;
  singleLine: boolean;
  onType(text: string): boolean;
  onDone(how: "enter" | "leave"): void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const caret = useRef(p.value.length);
  useEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      className={`hand ${p.className} ${p.color}`}
      style={{ fontSize: p.size }}
      value={p.value}
      rows={p.singleLine ? 1 : undefined}
      aria-label={p.label}
      placeholder={p.className === "composer" ? p.label : undefined}
      spellCheck={false}
      autoComplete="off"
      onSelect={(e) => (caret.current = e.currentTarget.selectionStart)}
      onChange={(e) => {
        const el = e.currentTarget;
        const back = caret.current;
        const text = p.singleLine ? el.value.replace(/\n/g, " ") : el.value;
        if (!p.onType(text)) requestAnimationFrame(() => el.setSelectionRange(back, back));
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const enter = e.key === "Enter";
        if (e.key === "Escape" || (enter && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          p.onDone("leave");
        } else if (enter && p.singleLine) {
          e.preventDefault();
          p.onDone("enter");
        }
      }}
      onBlur={() => p.onDone("leave")}
    />
  );
}

function LineHandle(p: {
  line: Line;
  rect: Rect;
  scale: number;
  picked: boolean;
  compact: boolean;
  settle(pos: number, free?: boolean): number;
  onDrag(pos?: number): void;
  onMove(pos: number): void;
  onPick(): void;
  onErase(): void;
}) {
  const { line, rect, scale } = p;
  const v = line.dir === "v";
  const from = useRef<{ at: number; pos: number; moved: boolean }>(undefined);
  const grip = p.compact ? 28 : 16;
  const style = v
    ? { left: line.pos * scale - grip / 2, top: rect.y * scale, width: grip, height: rect.h * scale }
    : { left: rect.x * scale, top: line.pos * scale - grip / 2, width: rect.w * scale, height: grip };
  return (
    <div
      className={`handle ${line.dir}${p.picked ? " picked" : ""}`}
      style={style}
      role="separator"
      aria-orientation={v ? "vertical" : "horizontal"}
      aria-label="Line. Arrow keys move it, Delete erases it."
      aria-valuenow={line.pos}
      aria-valuemin={0}
      aria-valuemax={v ? W : H}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { at: v ? e.clientX : e.clientY, pos: line.pos, moved: false };
      }}
      onPointerMove={(e) => {
        const f = from.current;
        if (!f) return;
        const by = (v ? e.clientX : e.clientY) - f.at;
        if (!f.moved && Math.abs(by) < 4) return;
        f.moved = true;
        p.onDrag(p.settle(f.pos + by / scale));
      }}
      onPointerUp={() => {
        const f = from.current;
        from.current = undefined;
        if (!f) return;
        if (f.moved) p.onMove(line.pos);
        else p.onPick();
        p.onDrag(undefined);
      }}
      onPointerCancel={() => {
        from.current = undefined;
        p.onDrag(undefined);
      }}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -10, ArrowUp: -10, ArrowRight: 10, ArrowDown: 10 }[e.key];
        if (step) {
          e.preventDefault();
          p.onMove(p.settle(line.pos + step, true));
        } else if (e.key === "Delete" || e.key === "Backspace") {
          p.onErase();
        }
      }}
    >
      {!p.compact && (
        <button className="eraseline" tabIndex={-1} onClick={p.onErase}>
          <EraseIcon /> Erase line
        </button>
      )}
    </div>
  );
}

export function Dialog(p: { label: string; onClose(): void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current!.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-label={p.label}
      onClose={p.onClose}
      onClick={(e) => e.target === e.currentTarget && ref.current!.close()}
    >
      <div className="sheet">{p.children}</div>
    </dialog>
  );
}

function NoAccess(p: { user: User }) {
  return (
    <main className="app">
      <div className="closed">
        <h1>You don’t have access to this board</h1>
        <p>
          Ask its owner to add <b>{p.user.email}</b> in the board’s settings.
        </p>
        <a className="primary" href="/">
          Open my board
        </a>
      </div>
    </main>
  );
}
