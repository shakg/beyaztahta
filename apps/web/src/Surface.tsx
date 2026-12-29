import { memo, type ReactNode } from "react";
import { H, W, type Cell, type Color, type Dir, type Doc, type Field, type Placed, type Rect } from "./board";
import { layout, type Block } from "./fit";
import type { Item } from "./items";
import { Stuck } from "./Sticky";
import { Writing, stroke, swipe } from "./Ink";

// What is drawn on the board. Each part is drawn again only when it changed itself:
// the ink filter is slow, and typing or dragging changes one or two parts at a time.

const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

const Smudges = memo(function Smudges(p: { list: Doc["smudges"] }) {
  return (
    <svg className="smudges" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {p.list.map((s, i) => (
        <path key={i} className={s.color} d={swipe(`${s.x}/${s.y}`, s.x, s.y, s.w, s.h)} />
      ))}
    </svg>
  );
});

const STRIP = 40; // a line's own little picture is this wide, for the ink filter to work on

interface StrokeProps {
  seed: string;
  dir: Dir;
  pos: number;
  /** The area the line crosses from side to side. */
  rect: Rect;
  color: Color;
  ghost?: boolean;
}

export const Stroke = memo(
  function Stroke({ seed, dir, pos, rect, color, ghost }: StrokeProps) {
    const v = dir === "v";
    const box = v
      ? { left: pos - STRIP / 2, top: rect.y, width: STRIP, height: rect.h }
      : { left: rect.x, top: pos - STRIP / 2, width: rect.w, height: STRIP };
    const d = v ? stroke(seed, "v", STRIP / 2, 7, rect.h - 14) : stroke(seed, "h", 7, STRIP / 2, rect.w - 14);
    return (
      <svg className="line" style={box} aria-hidden="true">
        <path className={`${ghost ? "ghost" : "drawn"} ${color}`} pathLength={1} d={d} />
      </svg>
    );
  },
  (a, b) =>
    a.seed === b.seed &&
    a.dir === b.dir &&
    a.pos === b.pos &&
    a.color === b.color &&
    a.ghost === b.ghost &&
    sameRect(a.rect, b.rect),
);

const place = (b: Block) => ({ left: b.x, top: b.y, width: b.w, height: b.h, textAlign: b.align });

interface SpaceProps {
  cell: Cell;
  rect: Rect;
  /** What is being written in here, if anything, and where to do that. */
  field?: Field;
  editor?(block: Block): ReactNode;
}

const Space = memo(
  function Space({ cell, rect, field, editor }: SpaceProps) {
    const l = layout(cell, rect, field);
    return (
      <div className={l.cut ? "cut" : undefined}>
        {(cell.title || field === "title") && (
          <div className="block title" style={place(l.title)}>
            {cell.title && <Writing text={cell.title.text} color={cell.title.color} marks={cell.title.marks} size={l.title.size} seed={`${cell.id}t`} />}
            {cell.title && (
              <svg className="underline" aria-hidden="true">
                <path className={cell.title.color} d={stroke(cell.id, "h", l.underline.x + 2, 8, l.underline.w, 4)} />
              </svg>
            )}
            {field === "title" && editor?.(l.title)}
          </div>
        )}
        <div className="block" style={place(l.text)}>
          {cell.text && <Writing text={cell.text.text} color={cell.text.color} marks={cell.text.marks} size={l.text.size} seed={cell.id} />}
          {field === "text" && editor?.(l.text)}
        </div>
      </div>
    );
  },
  (a, b) => a.cell === b.cell && a.field === b.field && a.editor === b.editor && sameRect(a.rect, b.rect),
);

export function Surface(p: {
  view?: Placed;
  smudges?: Doc["smudges"];
  items?: Item[];
  editing?: { id: string; field: Field };
  editor(block: Block): ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      {p.smudges && <Smudges list={p.smudges} />}
      {p.view?.lines.map(({ line, rect }) => (
        <Stroke key={line.id} seed={line.id} dir={line.dir} pos={line.pos} rect={rect} color={line.color} />
      ))}
      {p.children}
      {p.view?.cells.map(({ cell, rect }) => {
        const mine = p.editing?.id === cell.id;
        return (
          <Space
            key={cell.id}
            cell={cell}
            rect={rect}
            field={mine ? p.editing!.field : undefined}
            editor={mine ? p.editor : undefined}
          />
        );
      })}
      {p.items?.map((i) => <Stuck key={i.id} item={i} straight={p.editing?.id === i.id} />)}
    </>
  );
}
