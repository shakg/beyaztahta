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
  type Ink,
  type Line,
  type Mark,
  type Placed,
  type Rect,
  type Side,
} from "./board";
import { AuthorLabel, HOVER, WrittenBy, authors } from "./Author";
import { caretAt, inkAt, layout, layoutNote } from "./fit";
import { Frame, type Focus } from "./Frame";
import { DeleteIcon, EraseIcon, GripIcon, LineIcon, MinusIcon, PencilIcon, PlusIcon, StickerIcon, TextIcon, TitleIcon } from "./icons";
import { InkFilter } from "./Ink";
import { Minimap } from "./Minimap";
import { MAX_ITEMS, MAX_NOTE, NOTE, fitSize, itemRect, nameOf, newId, sizeOf, step, within, type Item as Thing, type Look } from "./items";
import { useLive, type Op } from "./live";
import { BIT, bitsAt, retype, toggle, type Kind } from "./marks";
import { Corner, Sheet, Stamp, useEscape } from "./Sticky";
import { Stroke, Surface } from "./Surface";
import { TextLook } from "./TextLook";
import { Tray } from "./Tray";
import { useCompact, useUpright, useVisibleArea } from "./useCompact";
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
const DONE: Record<string, string | undefined> = { place: "Moved.", peel: "Removed.", style: "Every space looks like this now.", template: "The template is on the board." };

interface Editing {
  id: string;
  field: Field;
  text: string;
  color: Color;
  marks?: Mark[];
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
/** The sheet of stickers, open. With a spot, what is picked goes there. Otherwise it is held, to be stamped. */
interface SheetAt {
  x: number;
  y: number;
  spot?: { x: number; y: number };
}
const asOp = ({ id, field, text, color, marks }: Editing): Op => ({ t: "write", id, field, text, color, marks });

interface Notice {
  text: string;
  undo?: boolean;
}

export function Board(p: { id: string; user: User; session: Session; onSessionChange(): void }) {
  const compact = useCompact();
  const upright = useUpright();
  const pane = useRef<HTMLDivElement>(null);
  const area = useVisibleArea();
  const [color, setColor] = useState<Color>("black");
  const [menu, setMenu] = useState<MenuAt>();
  /** The space whose text size and alignment are being chosen. */
  const [look, setLook] = useState<MenuAt>();
  const [ghost, setGhost] = useState<Dir>();
  const [editing, setEditing] = useState<Editing>();
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState({ from: 0, to: 0 });
  /** Bold, italic or struck through for what is typed next, if chosen with nothing selected. */
  const [pen, setPen] = useState<number>();
  /** The space someone who can only view is reading up close, on a phone. */
  const [reading, setReading] = useState<string>();
  const [drag, setDrag] = useState<{ id: string; pos: number }>();
  const [moving, setMoving] = useState<Moving>();
  const [sheet, setSheet] = useState<SheetAt>();
  const [holding, setHolding] = useState<Look>();
  /** An item being dragged, or pulled to another size. */
  const [carrying, setCarrying] = useState<{ id: string; x: number; y: number; size?: number }>();
  /** Where in the item it was grabbed. */
  const grab = useRef({ x: 0, y: 0 });
  /** How large it was when its corner was grabbed. */
  const pulled = useRef(0);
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
      if (now.current?.id === r.id && (r.op === "focus" || r.op === "write" || r.op === "stick")) {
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

  const items = useMemo(() => {
    let list = doc?.items;
    if (carrying) list = list?.map((i) => (i.id === carrying.id ? { ...i, ...carrying } : i));
    if (editing) list = list?.map((i) => (i.id === editing.id ? { ...i, text: editing } : i));
    return list;
  }, [doc?.items, carrying, editing]);
  const itemAt = (id: string) => items?.find((i) => i.id === id);
  const menuItem = menu && itemAt(menu.id);

  const cellAt = (id: string) => view?.cells.find((c) => c.cell.id === id);
  const menuCell = menu && cellAt(menu.id);
  const lookCell = look && cellAt(look.id);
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
  const authorCell =
    author && !menu && !editing && !moving && !carrying && !holding && (itemAt(author.id) ?? cellAt(author.id)?.cell);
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
    setLook(undefined);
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

  const write = (cell: Cell, field: Field, at?: Editing["at"]) => writeOn(cell.id, field, cell[field], at);

  const writeOn = (id: string, field: Field, ink?: Ink, at?: Editing["at"]) => {
    if (!canWrite) return;
    finish();
    closeMenu();
    // On phones the board zooms in, so nothing stays where it was tapped.
    const text = ink?.text ?? "";
    const next = { id, field, text, color: ink?.color ?? color, marks: ink?.marks, at: compact ? undefined : at };
    onCaret(text.length, text.length, text.length);
    setColor(next.color);
    send({ t: "focus", id });
    now.current = next;
    setEditing(next);
  };

  /** Follows the caret, and the selection it is the moving end of. */
  const onCaret = (at: number, from: number, to: number) => {
    setCaret(at);
    setPicked((was) => (was.from === from && was.to === to ? was : { from, to }));
    setPen(undefined);
  };

  /** Bold, italic or struck through: for the selection, or else for what is typed next. */
  const mark = (kind: Kind) => {
    const e = now.current;
    const el = document.querySelector<HTMLTextAreaElement>(".inplace");
    if (!e || !el) return;
    const { selectionStart: from, selectionEnd: to } = el;
    if (from === to) {
      setPen((pen ?? bitsAt(e, from, to)) ^ BIT[kind]);
      return;
    }
    now.current = { ...e, marks: toggle(e, from, to, kind) };
    setEditing(now.current);
    flush();
  };

  /** Takes in what was typed, unless it no longer fits. Returns whether it did. */
  const type = (text: string, caret: number): boolean => {
    const e = now.current;
    const spot = e && cellAt(e.id);
    const note = e && itemAt(e.id);
    if (!e || (!spot && !note)) return false;
    const limit = note ? MAX_NOTE : e.field === "title" ? MAX_TITLE : MAX_TEXT;
    if (text.length > e.text.length) {
      const after = spot
        ? layout(withInk(spot.cell, e.field, { ...e, text }), spot.rect, e.field)
        : layoutNote(text);
      if (!after.fits || Array.from(text).length > limit) {
        setNotice({ text: note ? "This post-it is full." : FULL });
        return false;
      }
    }
    const next = { ...e, text, marks: retype(e, text, caret, pen) };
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

  /** Turns a point on the screen into one on the board. */
  const toBoard = (x: number, y: number) => {
    const box = document.querySelector(".surface")!.getBoundingClientRect();
    return { x: ((x - box.left) / box.width) * W, y: ((y - box.top) / box.width) * W };
  };

  const openSheet = (at: SheetAt) => {
    finish();
    setHolding(undefined);
    if (canWrite) setSheet(at);
  };

  const stick = (look: Look, x: number, y: number) => {
    if (!canWrite) return;
    if ((doc?.items?.length ?? 0) >= MAX_ITEMS) {
      setHolding(undefined);
      setNotice({ text: "The board is full of stickers and post-its. Remove one first." });
      return;
    }
    const id = newId();
    send({ t: "stick", id, ...look, ...within(look, x, y) });
    if (look.kind !== "note") return;
    setHolding(undefined); // one at a time: a post-it is there to be written on
    writeOn(id, "text");
  };
  const stickAround = (look: Look, x: number, y: number) => {
    const half = sizeOf(look) / 2;
    stick(look, x - half, y - half);
  };
  useEscape(holding !== undefined, () => setHolding(undefined));

  const resize = (i: Thing, by: 1 | -1) => {
    const next = step(i, by);
    if (next.size !== sizeOf(i)) send({ t: "resize", id: i.id, ...next });
  };

  const thingItems = (i: Thing): Item[] => [
    ...(i.kind === "note"
      ? [{ icon: <PencilIcon />, label: "Write on it", run: () => writeOn(i.id, "text", i.text) }]
      : []),
    {
      icon: <DeleteIcon />,
      label: i.kind === "note" ? "Remove post-it" : "Remove sticker",
      run: () => send({ t: "peel", id: i.id }),
    },
  ];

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

  const cellItems = ({ cell, rect, beside }: Placed["cells"][number]): Item[] => {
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
      {
        icon: <TextIcon />,
        label: "Text size and alignment",
        run: () => setLook(menu),
      },
      {
        icon: <StickerIcon />,
        label: "Add sticker or post-it",
        run: () => menu && openSheet({ x: menu.x, y: menu.y, spot: toBoard(menu.x, menu.y) }),
      },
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
        onCaret={onCaret}
        onMark={mark}
        onMenu={(x, y) => openMenu(editing.id, x, y)}
        onDone={(e) => {
          if (now.current?.id !== editing.id) return; // a new post-it already took over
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
    <Surface view={view} smudges={doc?.smudges} items={items} editing={editing} editor={editor}>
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
            className={`cell${(menu ?? look)?.id === cell.id ? " picked" : ""}${busy ? " busy" : ""}${canWrite ? " open" : ""}${moving?.id === cell.id ? " lifted" : ""}`}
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
                    start: () => {
                      closeMenu();
                      finish();
                    },
                    move: (x, y, box) => dragCell(cell.id, x, y, box, rect, scale),
                    end: dropCell,
                    cancel: () => setMoving(undefined),
                  }
                : undefined
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.target === e.currentTarget) {
                e.preventDefault(); // or the Enter lands in the editor
                if (holding) stickAround(holding, rect.x + rect.w / 2, rect.y + rect.h / 2);
                else write(cell, "text");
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
      {/* In a fixed order, so that one which moves to the top keeps the keyboard. */}
      {items
        ?.map((item, layer) => ({ item, layer }))
        .sort((a, b) => (a.item.id < b.item.id ? -1 : 1))
        .map(({ item, layer }) => {
          const note = item.kind === "note";
          // Large enough for a finger, even if the board is small.
          const size = Math.max(sizeOf(item) * scale, compact ? 36 : 0);
          const off = (size - sizeOf(item) * scale) / 2;
          const style = { left: item.x * scale - off, top: item.y * scale - off, width: size, height: size, zIndex: 2 + layer };
          if (editing?.id === item.id) {
            const l = layoutNote(editing.text);
            return (
              <div
                key={item.id}
                className="thing"
                style={style}
                onMouseDown={(e) => !(e.target instanceof HTMLTextAreaElement) && e.preventDefault()}
              >
                <div className="zoomed" style={{ transform: `scale(${(scale * sizeOf(item)) / NOTE})` }}>
                  <div className="block" style={{ left: l.x, top: l.y, width: l.w, height: l.h }}>
                    {editor(l)}
                  </div>
                </div>
              </div>
            );
          }
          const writer = people.find((x) => x.writing === item.id && x.conn !== me?.conn);
          return (
            <Pressable
              key={item.id}
              className={`thing${canWrite ? " open" : ""}${menu?.id === item.id ? " picked" : ""}${carrying?.id === item.id ? " lifted" : ""}${canWrite || note ? "" : " fixed"}`}
              style={style}
              role="group"
              aria-label={`${nameOf(item)}${item.text ? `: ${item.text.text}` : ""}`}
              aria-description={canWrite ? "Arrow keys move it, plus and minus resize it, Delete removes it." : undefined}
              tabIndex={canWrite ? 0 : -1}
              onMouseDown={(e) => compact && editing && e.preventDefault()}
              onPress={(x, y) => {
                if (canWrite && note) writeOn(item.id, "text", item.text, { x, y });
                else if (canWrite) openMenu(item.id, x, y);
                else if (compact) setReading(reading ? undefined : item.id);
              }}
              onMenu={(x, y) => openMenu(item.id, x, y)}
              onPointerMoveCapture={(e) => {
                if (e.pointerType === "mouse" && !e.buttons)
                  hoverOver(item.id, item.text && "text", e.clientX, e.clientY);
              }}
              onPointerDownCapture={forget}
              onMouseLeave={() => {
                forget();
                hover.current = undefined;
              }}
              drag={
                canWrite && !(compact && editing)
                  ? {
                      start: (x, y) => {
                        closeMenu();
                        finish();
                        const p = toBoard(x, y);
                        grab.current = { x: p.x - item.x, y: p.y - item.y };
                      },
                      move: (x, y) => {
                        const p = toBoard(x, y);
                        setCarrying({ id: item.id, ...within(item, p.x - grab.current.x, p.y - grab.current.y) });
                      },
                      end: () => {
                        if (carrying) send({ t: "shift", ...carrying });
                        setCarrying(undefined);
                      },
                      cancel: () => setCarrying(undefined),
                    }
                  : undefined
              }
              onKeyDown={(e) => {
                if (!canWrite) return;
                const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
                if (dx || dy) {
                  e.preventDefault();
                  send({ t: "shift", id: item.id, ...within(item, item.x + dx * 20, item.y + dy * 20) });
                } else if (!e.ctrlKey && !e.metaKey && ["+", "=", "-"].includes(e.key)) {
                  resize(item, e.key === "-" ? -1 : 1);
                } else if (e.key === "Delete" || e.key === "Backspace") {
                  send({ t: "peel", id: item.id });
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  if (note) writeOn(item.id, "text", item.text);
                  else openMenu(item.id, box.left + box.width / 2, box.top + box.height / 2);
                }
              }}
            >
              {writer && <span className="writer">{writer.name} is writing</span>}
              {canWrite && !compact && !writer && (
                <Corner
                  onStart={() => {
                    finish();
                    grab.current = { x: item.x, y: item.y };
                    pulled.current = sizeOf(item);
                  }}
                  onPull={(by) => {
                    const size = fitSize(item, pulled.current + by / scale);
                    const { x, y } = grab.current;
                    setCarrying({ id: item.id, size, ...within({ kind: item.kind, size }, x, y) });
                  }}
                  onEnd={() => {
                    if (carrying?.size) send({ t: "resize", ...carrying, size: carrying.size });
                    setCarrying(undefined);
                  }}
                  onCancel={() => setCarrying(undefined)}
                />
              )}
            </Pressable>
          );
        })}
      {holding && canWrite && (
        <Stamp look={holding} scale={scale} onStamp={(x, y) => stick(holding, x, y)} onCancel={() => setHolding(undefined)} />
      )}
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
  const closeNote = compact ? itemAt(editing?.id ?? reading ?? "") : undefined;
  let focus: Focus | undefined = close && { rect: close.rect };
  if (closeNote) {
    const r = itemRect(closeNote);
    focus = { rect: { x: r.x - 15, y: r.y - 15, w: r.w + 30, h: r.h + 30 }, most: Math.max(1, NOTE / r.w) };
  } else if (close && editing) {
    const title = editing.field === "title";
    const l = layout(close.cell, close.rect, editing.field);
    const block = title ? l.title : l.text;
    focus = { rect: close.rect, size: block.size, caret: caretAt(editing.text, caret, block, title) };
  }

  const near = compact && upright && !focus;

  return (
    <main
      className={`app${compact ? " compact" : ""}${focus ? " close" : ""}${near ? " upright" : ""}`}
      style={{ height: area.height, top: area.top }}
    >
      <InkFilter />
      <Frame
        surface={surface}
        overlay={overlay}
        focus={focus}
        near={near}
        pane={pane}
        tray={
          <Tray
            canWrite={me !== undefined && me.role !== "viewer"}
            hint={canWrite && !compact && view?.lines.length === 0 && !editing && !notice}
            color={color}
            holding={holding !== undefined}
            onStickers={(x, y) => (holding ? setHolding(undefined) : openSheet({ x, y }))}
            people={people}
            writing={
              compact && editing
                ? {
                    field: closeNote ? undefined : editing.field,
                    onField: (f) => close && write(close.cell, f),
                    onDone: finish,
                  }
                : undefined
            }
            format={
              editing && { on: pen ?? bitsAt(editing, picked.from, Math.min(picked.to, editing.text.length)), onToggle: mark }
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

      {near && <Minimap pane={pane} view={view} items={items} />}

      {/* Held upright the board needs the room, so only while it is blank. */}
      {compact && !focus && (!near || view?.lines.length === 0) && (
        <p className="hint">
          {near && "Swipe to look around. "}
          {canWrite
            ? "Tap a space to write. Hold it to add a row or column, or hold and drag to move it."
            : "Tap a space to read it up close. Hold it to see who wrote it."}
        </p>
      )}

      {moving && (
        <div className="carried hand" style={{ left: moving.x, top: moving.y - area.top }}>
          {cellAt(moving.id)?.cell.title?.text ?? cellAt(moving.id)?.cell.text?.text.split("\n")[0] ?? "Empty space"}
        </div>
      )}

      {sheet && (
        <Popup
          x={sheet.x}
          y={sheet.y - area.top}
          atBottom={compact}
          name="Stickers and post-its"
          onClose={() => setSheet(undefined)}
        >
          <Sheet
            onPick={(look) => {
              setSheet(undefined);
              if (sheet.spot) stickAround(look, sheet.spot.x, sheet.spot.y);
              else {
                setNotice(undefined);
                setHolding(look);
              }
            }}
          />
        </Popup>
      )}

      {menu && (menuCell || menuLine || menuItem) && (
        <Menu
          x={menu.x}
          y={menu.y - area.top}
          atBottom={compact}
          name={
            menuCell
              ? (menuCell.cell.title?.text ?? menuCell.cell.text?.text.split("\n")[0] ?? "Empty space")
              : menuItem
                ? nameOf(menuItem)
                : "Line"
          }
          about={
            menuItem?.text ? (
              <WrittenBy board={p.id} by={authors(menuItem)} me={p.user.id} />
            ) : (
              menuCell &&
              !isEmpty(menuCell.cell) && <WrittenBy board={p.id} by={authors(menuCell.cell)} me={p.user.id} />
            )
          }
          items={
            menuCell
              ? cellItems(menuCell)
              : menuItem
                ? thingItems(menuItem)
                : [{ icon: <EraseIcon />, label: "Erase line", run: () => askErase(menu.id) }]
          }
          resize={menuItem && ((by) => resize(menuItem, by))}
          onClose={closeMenu}
        />
      )}

      {author && authorOf.length > 0 && (
        <AuthorLabel x={author.x} y={author.y - area.top} board={p.id} by={authorOf} me={p.user.id} />
      )}

      {canWrite && look && lookCell && (
        <Popup
          x={look.x}
          y={look.y - area.top}
          beside
          atBottom={compact}
          name="Text size and alignment"
          onClose={() => setLook(undefined)}
        >
          <TextLook
            cell={lookCell.cell}
            rect={lookCell.rect}
            onChange={(style) => send({ t: "style", id: look.id, style })}
            onAll={
              view!.cells.length > 1 ? () => send({ t: "style", id: "", style: lookCell.cell.style ?? {} }) : undefined
            }
          />
        </Popup>
      )}

      {live.status === "connecting" && doc && <div className="notice">Reconnecting…</div>}
      {ready && holding && !notice && (
        <div className="notice" role="status">
          {`${compact ? "Tap" : "Click"} the board to stick it on.`}
          <button onClick={() => setHolding(undefined)}>{holding.kind === "note" ? "Cancel" : "Done"}</button>
        </div>
      )}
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
            onTemplate={
              canWrite
                ? (board, replace) => {
                    send({ t: "template", board, replace });
                    setDialog(undefined);
                  }
                : undefined
            }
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

/** A panel that opens where it was asked for, or on phones at the bottom of the screen. */
function Popup(p: {
  x: number;
  y: number;
  /** On phones it opens within reach of the thumb, not under the finger. */
  atBottom: boolean;
  /** Next to the picked space where there is room, so that it stays in sight. */
  beside?: boolean;
  name: string;
  onClose(): void;
  onPointerDown?(): void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const outside = useRef(false);
  const [at, setAt] = useState({ left: p.x, top: p.y });
  useLayoutEffect(() => {
    const el = ref.current!;
    const room = el.parentElement!.parentElement!;
    const space = p.beside ? document.querySelector(".cell.picked")?.getBoundingClientRect() : undefined;
    let left = p.x + 2;
    if (space && space.right + el.offsetWidth + 16 <= room.clientWidth) left = space.right + 8;
    else if (space && space.left - el.offsetWidth - 16 >= 0) left = space.left - el.offsetWidth - 8;
    const place = () => setAt({
      left: Math.max(8, Math.min(left, room.clientWidth - el.offsetWidth - 8)),
      top: Math.max(8, Math.min(p.y + 2, room.clientHeight - el.offsetHeight - 8)),
    });
    place();
    const watch = new ResizeObserver(place); // what is in it can grow
    watch.observe(el);
    el.focus({ preventScroll: true });
    return () => watch.disconnect();
  }, [p.x, p.y]);
  return (
    <div
      className="backdrop"
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.pointerType === "mouse") p.onClose();
        else outside.current = true;
      }}
      // For a finger only now, or the same tap would go on to write in the space below.
      onClick={(e) => e.target === e.currentTarget && outside.current && p.onClose()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        ref={ref}
        className={`menu${p.atBottom ? " low" : ""}`}
        role="menu"
        aria-label={p.name}
        onPointerDown={p.onPointerDown}
        tabIndex={-1}
        style={p.atBottom ? undefined : at}
        onKeyDown={(e) => {
          if (e.key === "Escape" || e.key === "Tab") {
            e.preventDefault();
            p.onClose();
          }
          const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll("button")];
          const now = all.indexOf(document.activeElement as HTMLButtonElement);
          all[now < 0 ? (step > 0 ? 0 : all.length - 1) : (now + step + all.length) % all.length].focus();
        }}
      >
        {p.atBottom && <p className="menuname">{p.name}</p>}
        {p.children}
      </div>
    </div>
  );
}

interface MenuProps extends Omit<Parameters<typeof Popup>[0], "children"> {
  items: Item[];
  /** A line under the items, for what there is to know. */
  about?: ReactNode;
  /** For things with a size. The menu stays open meanwhile. */
  resize?(by: 1 | -1): void;
}

function Menu({ items, about, resize, ...p }: MenuProps) {
  const pressed = useRef(false);
  return (
    <Popup {...p} onPointerDown={() => (pressed.current = true)}>
      {items.map((i) => (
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
      {resize && (
        <div className="stepper" role="group" aria-label="Size">
          <span>Size</span>
          {([-1, 1] as const).map((by) => (
            <button
              key={by}
              role="menuitem"
              aria-label={by < 0 ? "Smaller" : "Larger"}
              onClick={(e) => (e.detail === 0 || pressed.current) && resize(by)}
            >
              {by < 0 ? <MinusIcon /> : <PlusIcon />}
            </button>
          ))}
        </div>
      )}
      {about && <p className="about">{about}</p>}
    </Popup>
  );
}

const HOLD = 450; // ms a finger stays down before the menu opens

interface PressProps extends HTMLAttributes<HTMLDivElement> {
  onPress(x: number, y: number, box: DOMRect): void;
  onMenu(x: number, y: number): void;
  drag?: {
    /** Where it was grabbed, on the screen. */
    start(x: number, y: number): void;
    move(x: number, y: number, box: DOMRect): void;
    end(): void;
    cancel(): void;
  };
}

const EDGE = 36; // px from the side of the board where dragging something scrolls it

/**
 * Click or tap to press. Right-click, or hold a finger still, for the menu.
 * A mouse drags right away. A finger has to hold first, because a swipe looks around the board.
 */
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
  // Holding already opened the menu. If the finger then moves, it is a drag, and must not scroll.
  // React listens passively, so this can't be a prop.
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const still = (e: TouchEvent) => held.current && e.cancelable && e.preventDefault();
    const node = el.current!;
    node.addEventListener("touchmove", still, { passive: false });
    return () => node.removeEventListener("touchmove", still);
  }, []);

  // At the side of the board, it scrolls along for as long as the finger stays there.
  const finger = useRef({ x: 0, y: 0 });
  const dragNow = useRef(drag);
  dragNow.current = drag;
  useEffect(() => {
    if (!dragging) return;
    const pane = el.current!.closest(".pane")!;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const { x, y } = finger.current;
      const box = pane.getBoundingClientRect();
      const by = (at: number, from: number, to: number) =>
        Math.max(-10, Math.min((Math.min(0, at - from - EDGE) + Math.max(0, at - to + EDGE)) / 3, 10));
      const { scrollLeft, scrollTop } = pane;
      pane.scrollBy(by(x, box.left, box.right), by(y, box.top, box.bottom));
      if (pane.scrollLeft !== scrollLeft || pane.scrollTop !== scrollTop) dragNow.current?.move(x, y, el.current!.getBoundingClientRect());
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [dragging]);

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
      ref={el}
      onPointerDown={(e) => {
        stop();
        held.current = false;
        from.current = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined;
        // Hold on to the pointer now: a quick drag leaves the cell before its first move.
        if (drag && from.current) e.currentTarget.setPointerCapture(e.pointerId);
        finger.current = { x: e.clientX, y: e.clientY };
        if (e.pointerType === "mouse" || !e.isPrimary) return;
        const { clientX: x, clientY: y } = e;
        const timer = window.setTimeout(() => {
          held.current = true;
          if (from.current) from.current = { ...finger.current };
          navigator.vibrate?.(12);
          onMenu(x, y);
        }, HOLD);
        hold.current = { timer, x, y };
      }}
      onPointerMove={(e) => {
        if (e.isPrimary) finger.current = { x: e.clientX, y: e.clientY };
        const h = hold.current;
        if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) stop();
        const f = from.current;
        if (!drag || !f) return;
        if (!dragging) {
          if (Math.hypot(e.clientX - f.x, e.clientY - f.y) < 8) return;
          if (e.pointerType !== "mouse" && !held.current) {
            if (!hold.current) from.current = undefined; // a swipe
            return;
          }
          held.current = true; // so that letting go doesn't count as a click
          setDragging(true);
          drag.start(f.x, f.y);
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

function shortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): Kind | undefined {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return undefined;
  const key = e.key.toLowerCase();
  if (e.shiftKey) return key === "x" ? "s" : undefined;
  return key === "b" ? "b" : key === "i" || key === "ı" ? "i" : undefined; // the I key on a Turkish keyboard gives ı
}

function Editor(p: {
  value: string;
  at?: { x: number; y: number };
  color: Color;
  size?: number;
  label: string;
  singleLine: boolean;
  onType(text: string, caret: number): boolean;
  onCaret(at: number, from: number, to: number): void;
  onMark(kind: Kind): void;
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
        const { selectionStart: from, selectionEnd: to, selectionDirection } = e.currentTarget;
        p.onCaret(selectionDirection === "backward" ? from : to, from, to);
      }}
      onChange={(e) => {
        const el = e.currentTarget;
        const back = caret.current;
        const text = p.singleLine ? el.value.replace(/\n/g, " ") : el.value;
        if (p.onType(text, el.selectionEnd)) p.onCaret(el.selectionEnd, el.selectionEnd, el.selectionEnd);
        else requestAnimationFrame(() => el.setSelectionRange(back, back));
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const kind = shortcut(e);
        if (kind) {
          e.preventDefault();
          p.onMark(kind);
          return;
        }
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
        // Holding a finger on the text selects a word, to make it bold for example.
        if ((e.nativeEvent as PointerEvent).pointerType === "touch") return;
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
  const grip = p.compact ? 30 : 16;
  // For fingers only the middle of the line can be grabbed, so that taps beside it still write.
  const length = (v ? rect.h : rect.w) * scale;
  const reach = p.compact ? Math.min(48, length) : length;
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
