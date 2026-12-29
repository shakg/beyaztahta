import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  H,
  MAX_TEXT,
  MAX_TITLE,
  W,
  afterMove,
  canSplit,
  dropArea,
  firstHalf,
  isEmpty,
  place,
  range,
  replace,
  sideAt,
  snap,
  withInk,
  type Cell,
  type Color,
  type Dir,
  type Field,
  type Line,
  type Placed,
  type Rect,
  type Side,
} from "./board";
import { AuthorLabel, HOVER, WrittenBy, authors } from "./Author";
import { caretAt, inkAt, layout } from "./fit";
import { Frame, type Focus } from "./Frame";
import { DeleteIcon, EraseIcon, GripIcon, LineIcon, TitleIcon } from "./icons";
import { InkFilter } from "./Ink";
import { useLive, type Op } from "./live";
import { Stroke, Surface } from "./Surface";
import { Tray } from "./Tray";
import { useCompact, useVisibleArea } from "./useCompact";
import type { Session, User } from "./api";
import type { HTMLAttributes, ReactNode } from "react";

// "Row" draws a line from top to bottom, as the board was specified.
// Swap the two values to give the names their spreadsheet meaning.
const LINE_FOR: Record<"row" | "column", Dir> = { row: "v", column: "h" };

const nameFor = (dir: Dir) => (LINE_FOR.row === dir ? "row" : "column");

const FULL = "This space is full. Erase something first.";

const loadSettings = () => import("./Settings");
const Settings = lazy(async () => {
  try {
    return { default: (await loadSettings()).Settings };
  } catch {
    location.reload(); // the app was updated since this page was opened
    return new Promise<never>(() => {});
  }
});

/** What to call something that can be undone, when it isn't an erase. */
const DONE: Record<string, string | undefined> = { place: "Moved." };

interface Editing {
  id: string;
  field: Field;
  text: string;
  color: Color;
  /** Where on the screen it was clicked, to put the caret there. */
  at?: { x: number; y: number };
}
/** An open menu: what it is for, and where on the screen it was asked for. */
interface MenuAt {
  id: string;
  x: number;
  y: number;
}
/** A cell being dragged, and where it would land. */
interface Moving {
  id: string;
  x: number;
  y: number;
  drop?: { to: string; side: Side; area: Rect; problem?: string };
}
const asOp = ({ id, field, text, color }: Editing): Op => ({ t: "write", id, field, text, color });

interface Notice {
  text: string;
  undo?: boolean;
}

export function Board(p: { id: string; user: User; session: Session; onSessionChange(): void }) {
  const compact = useCompact();
  const area = useVisibleArea();
  const [color, setColor] = useState<Color>("black");
  const [menu, setMenu] = useState<MenuAt>();
  const [ghost, setGhost] = useState<Dir>();
  const [editing, setEditing] = useState<Editing>();
  const [caret, setCaret] = useState(0);
  /** The space someone who can only view is reading up close, on a phone. */
  const [reading, setReading] = useState<string>();
  const [drag, setDrag] = useState<{ id: string; pos: number }>();
  const [moving, setMoving] = useState<Moving>();
  const [notice, setNotice] = useState<Notice>();
  /** Whose writing to tell about, and where on the screen. */
  const [author, setAuthor] = useState<{ id: string; field?: Field; x: number; y: number }>();
  const [dialog, setDialog] = useState<"settings" | "wipe" | { remove: "line" | "row" | "column"; id: string }>();

  const now = useRef(editing);
  now.current = editing;
  const unsent = useRef(0);

  const live = useLive(p.id, {
    onOpen() {
      const e = now.current;
      if (!e) return;
      live.send({ t: "focus", id: e.id });
      live.send(asOp(e));
    },
    onRefused(r) {
      setNotice({ text: r.message });
      if (now.current?.id === r.id && (r.op === "focus" || r.op === "write")) {
        clearTimeout(unsent.current);
        setEditing(undefined);
      }
    },
    onUndoable: (op) => setNotice({ text: DONE[op] ?? "Erased.", undo: true }),
  });
  const { doc, me, people, send } = live;
  const ready = live.status === "open";
  const canWrite = ready && me !== undefined && me.role !== "viewer";

  // Settings aren't needed to show the board, so they come after it.
  useEffect(() => {
    if (ready) loadSettings().catch(() => undefined);
  }, [ready]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), notice.undo ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    document.title = me ? `${me.name} | beyaztahta` : "beyaztahta";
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
  const menuCell = menu && cellAt(menu.id);
  const menuLine = menu && view?.lines.find((l) => l.line.id === menu.id);

  // The mouse resting on some writing. Kept out of the state, or every move would redraw the board.
  const hover = useRef<{ on: string; x: number; y: number; timer: number }>(undefined);
  const forget = () => {
    clearTimeout(hover.current?.timer);
    if (author) setAuthor(undefined);
  };
  const hoverOver = (id: string, field: Field | undefined, x: number, y: number) => {
    const on = field ? `${id}/${field}` : "";
    if (hover.current?.on === on) {
      Object.assign(hover.current, { x, y });
      return;
    }
    forget();
    const h = { on, x, y, timer: 0 };
    if (field) h.timer = window.setTimeout(() => setAuthor({ id, field, x: h.x, y: h.y }), HOVER);
    hover.current = h;
  };
  useEffect(() => () => clearTimeout(hover.current?.timer), []);
  // Without a mouse nothing moves away from the label, so it goes by itself.
  useEffect(() => {
    if (!author || author.field) return;
    const t = setTimeout(() => setAuthor(undefined), 4000);
    return () => clearTimeout(t);
  }, [author]);
  const authorCell = author && !menu && !editing && !moving && cellAt(author.id)?.cell;
  const authorOf = authorCell ? authors(authorCell, author.field) : [];

  const closeMenu = () => {
    setMenu(undefined);
    setGhost(undefined);
  };

  const openMenu = (id: string, x: number, y: number) => {
    forget();
    if (!canWrite) {
      setAuthor({ id, x, y }); // no menu to show it in
      return;
    }
    finish();
    setGhost(undefined);
    setMenu({ id, x, y });
  };

  const flush = () => {
    clearTimeout(unsent.current);
    unsent.current = 0;
    if (now.current) send(asOp(now.current));
  };

  const finish = () => {
    if (!now.current) return;
    if (unsent.current) flush();
    send({ t: "focus", id: "" });
    now.current = undefined;
    setEditing(undefined);
  };

  const write = (cell: Cell, field: Field, at?: Editing["at"]) => {
    if (!canWrite) return;
    finish();
    closeMenu();
    const ink = cell[field];
    // On phones the board zooms in, so nothing stays where it was tapped.
    const next = { id: cell.id, field, text: ink?.text ?? "", color: ink?.color ?? color, at: compact ? undefined : at };
    setCaret(next.text.length);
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
    send({ t: "split", id: cell.id, dir, color });
  };

  const askErase = (id: string) => setDialog({ remove: "line", id });
  const ask = typeof dialog === "object" ? dialog : undefined;

  /** Where a dragged line may go: snapped, in range, and without squeezing text out. */
  const settle = (line: Line, rect: Rect, wanted: number, free = false): number => {
    const others = view!.lines.filter((l) => l.line.dir === line.dir && l.line.id !== line.id).map((l) => l.line.pos);
    const [lo, hi] = range(line, rect);
    const pos = Math.min(hi, Math.max(lo, free ? wanted : snap(wanted, line.dir, others)));
    const moved = place(replace(doc!.root, line.id, (n) => (n.dir ? { ...n, pos } : n)));
    const squeezed = moved.cells.some((c) => !isEmpty(c.cell) && !layout(c.cell, c.rect).fits);
    return squeezed ? line.pos : pos;
  };

  const items = ({ cell, rect, beside }: Placed["cells"][number]): Item[] => {
    const line = (name: "row" | "column"): Item => {
      const dir = LINE_FOR[name];
      return {
        icon: <LineIcon dir={dir} />,
        label: `Add ${name}`,
        run: () => split(cell, rect, dir),
        onHover: (on) => setGhost(on ? dir : undefined),
      };
    };
    const list = [
      line("row"),
      line("column"),
      { icon: <TitleIcon />, label: cell.title ? "Edit title" : "Add title", run: () => write(cell, "title") },
    ];
    if (!isEmpty(cell)) {
      list.push({
        icon: <EraseIcon />,
        label: "Erase writing",
        run: () => send({ t: "eraseCell", id: cell.id }),
      });
    }
    if (beside) {
      const name = nameFor(beside);
      list.push({
        icon: <DeleteIcon />,
        label: `Delete ${name}`,
        run: () => setDialog({ remove: name, id: cell.id }),
      });
    }
    return list;
  };

  /** A click writes: in the title if it landed there, otherwise in the text. */
  const clickCell = (cell: Cell, rect: Rect, y: number, at: Editing["at"]) => {
    const onTitle = cell.title && y < layout(cell, rect).text.y;
    write(cell, onTitle ? "title" : "text", at);
  };

  /** Follows a dragged cell. x and y are on the screen, box is the cell it started from. */
  const dragCell = (id: string, x: number, y: number, box: DOMRect, rect: Rect, scale: number) => {
    const bx = (x - box.left) / scale + rect.x;
    const by = (y - box.top) / scale + rect.y;
    const over = view!.cells.find(
      ({ rect: r, cell }) => cell.id !== id && bx >= r.x && bx < r.x + r.w && by >= r.y && by < r.y + r.h,
    );
    let drop: Moving["drop"];
    if (over) {
      const side = sideAt(over.rect, bx, by);
      const next = afterMove(doc!.root, id, over.cell.id, side);
      const full = next && place(next).cells.some((c) => !isEmpty(c.cell) && !layout(c.cell, c.rect).fits);
      drop = {
        to: over.cell.id,
        side,
        area: dropArea(over.rect, side),
        problem: !next ? "There is no room here." : full ? "The writing wouldn’t fit there." : undefined,
      };
    }
    setMoving({ id, x, y, drop });
  };

  const dropCell = () => {
    const m = moving;
    setMoving(undefined);
    if (!m?.drop) return;
    if (m.drop.problem) setNotice({ text: m.drop.problem });
    else send({ t: "place", id: m.id, to: m.drop.to, side: m.drop.side });
  };

  const editor = (block: { size: number }) =>
    editing && (
      <Editor
        key={`${editing.id}/${editing.field}`}
        value={editing.text}
        at={editing.at}
        color={editing.color}
        size={block.size}
        label={editing.field === "title" ? "Title" : "Writing on the board"}
        singleLine={editing.field === "title"}
        onType={type}
        onCaret={setCaret}
        onMenu={(x, y) => openMenu(editing.id, x, y)}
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
    <Surface view={view} smudges={doc?.smudges} editing={editing} editor={editor}>
      {ghost && menuCell && (
        <Stroke
          seed="ghost"
          dir={ghost}
          pos={ghost === "v" ? menuCell.rect.x + menuCell.rect.w / 2 : menuCell.rect.y + menuCell.rect.h / 2}
          rect={menuCell.rect}
          color={color}
          ghost
        />
      )}
    </Surface>
  );

  const overlay = (scale: number) => (
    <>
      {view?.cells.map((spot) => {
        const { cell, rect } = spot;
        const writer = people.find((x) => x.writing === cell.id && x.conn !== me?.conn);
        const busy = editing?.id === cell.id;
        return (
          <Pressable
            key={cell.id}
            className={`cell${menu?.id === cell.id ? " picked" : ""}${busy ? " busy" : ""}${canWrite ? " open" : ""}${moving?.id === cell.id ? " lifted" : ""}`}
            style={{ left: rect.x * scale, top: rect.y * scale, width: rect.w * scale, height: rect.h * scale }}
            role="group"
            aria-label={cell.title?.text ?? cell.text?.text.slice(0, 80) ?? "Empty space"}
            aria-description={canWrite ? "Enter writes here. Right-click for more." : undefined}
            tabIndex={canWrite ? 0 : -1}
            // On phones, going from one space to the next should keep the keyboard up.
            onMouseDown={(e) => (busy || (compact && editing)) && e.preventDefault()}
            onPress={(x, y, box) => {
              if (canWrite) clickCell(cell, rect, (y - box.top) / scale + rect.y, { x, y });
              else if (compact) setReading(reading ? undefined : cell.id);
            }}
            onMenu={(x, y) => openMenu(cell.id, x, y)}
            onPointerMoveCapture={(e) => {
              if (e.pointerType !== "mouse" || e.buttons) return;
              const box = e.currentTarget.getBoundingClientRect();
              const x = (e.clientX - box.left) / scale + rect.x;
              const y = (e.clientY - box.top) / scale + rect.y;
              hoverOver(cell.id, inkAt(cell, rect, x, y), e.clientX, e.clientY);
            }}
            onPointerDownCapture={forget}
            onMouseLeave={() => {
              forget();
              hover.current = undefined;
            }}
            drag={
              canWrite && view.lines.length > 0 && !(compact && editing)
                ? {
                    start: finish,
                    move: (x, y, box) => dragCell(cell.id, x, y, box, rect, scale),
                    end: dropCell,
                    cancel: () => setMoving(undefined),
                  }
                : undefined
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.target === e.currentTarget) {
                e.preventDefault(); // or the Enter lands in the editor
                write(cell, "text");
              }
            }}
          >
            {canWrite && !compact && view.lines.length > 0 && !writer && (
              <span className="grip" title="Drag to move this space">
                <GripIcon />
              </span>
            )}
            {writer && <span className="writer">{writer.name} is writing</span>}
          </Pressable>
        );
      })}
      {moving?.drop && (
        <div
          className={`drop${moving.drop.problem ? " bad" : ""}`}
          style={{
            left: moving.drop.area.x * scale,
            top: moving.drop.area.y * scale,
            width: moving.drop.area.w * scale,
            height: moving.drop.area.h * scale,
          }}
        >
          {moving.drop.problem ?? (moving.drop.side === "swap" ? "Swap places" : "")}
        </div>
      )}
      {canWrite &&
        !moving &&
        !editing &&
        view?.lines.map(({ line, rect }) => (
          <LineHandle
            key={line.id}
            line={line}
            rect={rect}
            scale={scale}
            picked={menu?.id === line.id}
            compact={compact}
            settle={(pos, free) => settle(line, rect, pos, free)}
            onDrag={(pos) => setDrag(pos === undefined ? undefined : { id: line.id, pos })}
            onMove={(pos) => send({ t: "move", id: line.id, pos })}
            onMenu={(x, y) => openMenu(line.id, x, y)}
            onErase={() => askErase(line.id)}
          />
        ))}
    </>
  );

  // On a phone the whole board is too small to read, so it zooms in on one space.
  const close = compact ? cellAt(editing?.id ?? reading ?? "") : undefined;
  let focus: Focus | undefined = close && { rect: close.rect };
  if (close && editing) {
    const title = editing.field === "title";
    const l = layout(close.cell, close.rect, title);
    const block = title ? l.title : l.text;
    focus = { rect: close.rect, size: block.size, caret: caretAt(editing.text, caret, block, title) };
  }

  return (
    <main
      className={`app${compact ? " compact" : ""}${focus ? " close" : ""}`}
      style={{ height: area.height, top: area.top }}
    >
      <InkFilter />
      <Frame
        surface={surface}
        overlay={overlay}
        focus={focus}
        tray={
          <Tray
            canWrite={me !== undefined && me.role !== "viewer"}
            hint={canWrite && !compact && view?.lines.length === 0 && !editing && !notice}
            color={color}
            people={people}
            writing={
              compact && editing
                ? {
                    field: editing.field,
                    onField: (f) => close && write(close.cell, f),
                    onDone: finish,
                  }
                : undefined
            }
            self={me?.conn}
            onColor={takeMarker}
            onWipe={() => {
              finish();
              if (canWrite) setDialog("wipe");
            }}
            onSettings={() => {
              finish();
              setDialog("settings");
            }}
          />
        }
      />

      {compact && !focus && (
        <p className="hint">
          {canWrite
            ? "Tap a space to write in it. Hold it to add a row or column. Drag it to move it."
            : "Tap a space to read it up close. Hold it to see who wrote it."}
        </p>
      )}

      {moving && (
        <div className="carried hand" style={{ left: moving.x, top: moving.y - area.top }}>
          {cellAt(moving.id)?.cell.title?.text ?? cellAt(moving.id)?.cell.text?.text.split("\n")[0] ?? "Empty space"}
        </div>
      )}

      {menu && (menuCell || menuLine) && (
        <Menu
          x={menu.x}
          y={menu.y - area.top}
          atBottom={compact}
          name={menuCell ? (menuCell.cell.title?.text ?? menuCell.cell.text?.text.split("\n")[0] ?? "Empty space") : "Line"}
          about={
            menuCell &&
            !isEmpty(menuCell.cell) && <WrittenBy board={p.id} by={authors(menuCell.cell)} me={p.user.id} />
          }
          items={
            menuCell
              ? items(menuCell)
              : [{ icon: <EraseIcon />, label: "Erase line", run: () => askErase(menu.id) }]
          }
          onClose={closeMenu}
        />
      )}

      {author && authorOf.length > 0 && (
        <AuthorLabel x={author.x} y={author.y - area.top} board={p.id} by={authorOf} me={p.user.id} />
      )}

      {live.status === "connecting" && doc && <div className="notice">Reconnecting…</div>}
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
        <Suspense>
          <Settings
            boardId={p.id}
            user={p.user}
            session={p.session}
            role={me?.role}
            doc={doc}
            onChange={p.onSessionChange}
            onClose={() => setDialog(undefined)}
          />
        </Suspense>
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
                send({ t: "wipe" });
                setDialog(undefined);
              }}
            >
              Wipe board
            </button>
          </div>
        </Dialog>
      )}
      {ask && (
        <Dialog label={`Delete ${ask.remove}`} onClose={() => setDialog(undefined)}>
          <h2>{ask.remove === "line" ? "Erase this line?" : `Delete this ${ask.remove}?`}</h2>
          <p>
            {ask.remove === "line"
              ? "The spaces on both sides become one. What’s written in them stays."
              : "Everything written in it goes too, and the space next to it takes its place."}
          </p>
          <div className="buttons">
            <button onClick={() => setDialog(undefined)}>Keep it</button>
            <button
              className="primary"
              onClick={() => {
                send({ t: ask.remove === "line" ? "eraseLine" : "deleteCell", id: ask.id });
                setDialog(undefined);
              }}
            >
              {ask.remove === "line" ? "Erase line" : `Delete ${ask.remove}`}
            </button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

interface Item {
  icon: ReactNode;
  label: string;
  run(): void;
  onHover?(on: boolean): void;
}

function Menu(p: {
  x: number;
  y: number;
  /** On phones it opens within reach of the thumb, not under the finger. */
  atBottom: boolean;
  name: string;
  /** A line under the items, for what there is to know. */
  about?: ReactNode;
  items: Item[];
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const [at, setAt] = useState({ left: p.x, top: p.y });
  useLayoutEffect(() => {
    const el = ref.current!;
    const room = el.parentElement!.parentElement!;
    setAt({
      left: Math.max(8, Math.min(p.x + 2, room.clientWidth - el.offsetWidth - 8)),
      top: Math.max(8, Math.min(p.y + 2, room.clientHeight - el.offsetHeight - 8)),
    });
    el.focus({ preventScroll: true });
  }, [p.x, p.y]);
  return (
    <div
      className="backdrop"
      onPointerDown={(e) => e.target === e.currentTarget && p.onClose()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        ref={ref}
        className={`menu${p.atBottom ? " low" : ""}`}
        role="menu"
        aria-label={p.name}
        onPointerDown={() => (pressed.current = true)}
        tabIndex={-1}
        style={p.atBottom ? undefined : at}
        onKeyDown={(e) => {
          if (e.key === "Escape" || e.key === "Tab") {
            e.preventDefault();
            p.onClose();
          }
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll("button")];
          const now = all.indexOf(document.activeElement as HTMLButtonElement);
          all[now < 0 ? (step > 0 ? 0 : all.length - 1) : (now + step + all.length) % all.length].focus();
        }}
      >
        {p.atBottom && <p className="menuname">{p.name}</p>}
        {p.items.map((i) => (
          <button
            key={i.label}
            role="menuitem"
            onPointerEnter={() => i.onHover?.(true)}
            onPointerLeave={() => i.onHover?.(false)}
            onFocus={() => i.onHover?.(true)}
            onBlur={() => i.onHover?.(false)}
            onClick={(e) => {
              // The finger whose long press opened this menu may lift on top of an item.
              if (e.detail > 0 && !pressed.current) return;
              p.onClose();
              i.run();
            }}
          >
            {i.icon} {i.label}
          </button>
        ))}
        {p.about && <p className="about">{p.about}</p>}
      </div>
    </div>
  );
}

const HOLD = 450; // ms a finger stays down before the menu opens

interface PressProps extends HTMLAttributes<HTMLDivElement> {
  onPress(x: number, y: number, box: DOMRect): void;
  onMenu(x: number, y: number): void;
  drag?: {
    start(): void;
    move(x: number, y: number, box: DOMRect): void;
    end(): void;
    cancel(): void;
  };
}

/** Click or tap to press. Right-click, or hold a finger still, for the menu. */
function Pressable({ onPress, onMenu, drag, ...rest }: PressProps) {
  const hold = useRef<{ timer: number; x: number; y: number }>(undefined);
  const held = useRef(false);
  const stop = () => {
    clearTimeout(hold.current?.timer);
    hold.current = undefined;
  };
  useEffect(() => stop, []);

  const from = useRef<{ x: number; y: number }>(undefined);
  const [dragging, setDragging] = useState(false);
  const cancel = () => {
    from.current = undefined;
    if (dragging) drag?.cancel();
    setDragging(false);
  };
  const cancelNow = useRef(cancel);
  cancelNow.current = cancel;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancelNow.current();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [dragging]);

  return (
    <div
      {...rest}
      onPointerDown={(e) => {
        stop();
        held.current = false;
        from.current = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined;
        // Hold on to the pointer now: a quick drag leaves the cell before its first move.
        if (drag && from.current) e.currentTarget.setPointerCapture(e.pointerId);
        if (e.pointerType === "mouse" || !e.isPrimary) return;
        const { clientX: x, clientY: y } = e;
        const timer = window.setTimeout(() => {
          held.current = true;
          from.current = undefined;
          navigator.vibrate?.(12);
          onMenu(x, y);
        }, HOLD);
        hold.current = { timer, x, y };
      }}
      onPointerMove={(e) => {
        const h = hold.current;
        if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) stop();
        const f = from.current;
        if (!drag || !f) return;
        if (!dragging) {
          if (Math.hypot(e.clientX - f.x, e.clientY - f.y) < 8) return;
          held.current = true; // so that letting go doesn't count as a click
          setDragging(true);
          drag.start();
        }
        drag.move(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
      }}
      onPointerUp={() => {
        stop();
        from.current = undefined;
        if (!dragging) return;
        setDragging(false);
        drag?.end();
      }}
      onPointerCancel={() => {
        stop();
        cancel();
      }}
      onPointerLeave={stop}
      onContextMenu={(e) => {
        e.preventDefault();
        // Android sends this for a long press too. Our own timer may have been first.
        if (held.current) return;
        held.current = hold.current !== undefined;
        stop();
        onMenu(e.clientX, e.clientY);
      }}
      onClick={(e) => {
        if (held.current) held.current = false;
        else onPress(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
      }}
    />
  );
}

function Editor(p: {
  value: string;
  at?: { x: number; y: number };
  color: Color;
  size?: number;
  label: string;
  singleLine: boolean;
  onType(text: string): boolean;
  onCaret(pos: number): void;
  onMenu(x: number, y: number): void;
  onDone(how: "enter" | "leave"): void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const caret = useRef(p.value.length);
  useEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    const hit = p.at && document.caretPositionFromPoint?.(p.at.x, p.at.y);
    const spot = hit && hit.offsetNode === el ? hit.offset : el.value.length;
    el.setSelectionRange(spot, spot);
    caret.current = spot;
  }, []);
  return (
    <textarea
      ref={ref}
      className={`hand inplace ${p.color}`}
      style={{ fontSize: p.size }}
      value={p.value}
      rows={p.singleLine ? 1 : undefined}
      aria-label={p.label}
      spellCheck={false}
      autoComplete="off"
      onSelect={(e) => {
        caret.current = e.currentTarget.selectionStart;
        // The end that moves: where a selection is being pulled to.
        p.onCaret(e.currentTarget.selectionDirection === "backward" ? caret.current : e.currentTarget.selectionEnd);
      }}
      onChange={(e) => {
        const el = e.currentTarget;
        const back = caret.current;
        const text = p.singleLine ? el.value.replace(/\n/g, " ") : el.value;
        if (p.onType(text)) p.onCaret(el.selectionEnd);
        else requestAnimationFrame(() => el.setSelectionRange(back, back));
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
      onContextMenu={(e) => {
        e.preventDefault();
        p.onMenu(e.clientX, e.clientY);
      }}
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
  onMenu(x: number, y: number): void;
  onErase(): void;
}) {
  const { line, rect, scale } = p;
  const v = line.dir === "v";
  const from = useRef<{ at: number; pos: number; moved: boolean }>(undefined);
  const hold = useRef(0);
  useEffect(() => () => clearTimeout(hold.current), []);
  const grip = p.compact ? 40 : 16;
  // For fingers only the middle of the line can be grabbed, so that taps beside it still write.
  const length = (v ? rect.h : rect.w) * scale;
  const reach = p.compact ? Math.min(72, length) : length;
  const start = (v ? rect.y : rect.x) * scale + (length - reach) / 2;
  const style = v
    ? { left: line.pos * scale - grip / 2, top: start, width: grip, height: reach }
    : { left: start, top: line.pos * scale - grip / 2, width: reach, height: grip };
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
        if (e.pointerType === "mouse") return;
        const { clientX: x, clientY: y } = e;
        hold.current = window.setTimeout(() => {
          from.current = undefined;
          p.onMenu(x, y);
        }, HOLD);
      }}
      onPointerMove={(e) => {
        const f = from.current;
        if (!f) return;
        const by = (v ? e.clientX : e.clientY) - f.at;
        if (!f.moved && Math.abs(by) < 4) return;
        f.moved = true;
        clearTimeout(hold.current);
        p.onDrag(p.settle(f.pos + by / scale));
      }}
      onPointerUp={(e) => {
        clearTimeout(hold.current);
        const f = from.current;
        from.current = undefined;
        if (!f) return;
        if (f.moved) p.onMove(line.pos);
        else p.onMenu(e.clientX, e.clientY);
        p.onDrag(undefined);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        clearTimeout(hold.current);
        from.current = undefined;
        p.onMenu(e.clientX, e.clientY);
      }}
      onPointerCancel={() => {
        clearTimeout(hold.current);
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
    />
  );
}

export function Dialog(p: { label: string; onClose(): void; children: ReactNode }) {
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
