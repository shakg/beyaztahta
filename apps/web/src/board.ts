// The shape of a board. Units are millimetres of a real 200 x 100 cm whiteboard.
// The limits mirror apps/server/doc.go.

import { sameMarks } from "./marks";
import { reuseItems, type Item } from "./items";

export const W = 2000;
export const H = 1000;
export const MIN_W = 220;
export const MIN_H = 140;
export const MAX_TITLE = 60;
export const MAX_TEXT = 1500;

export type Color = "black" | "blue" | "red" | "green";
export type Dir = "v" | "h";
export type Side = "left" | "right" | "top" | "bottom" | "swap";
export type Field = "title" | "text";

export const COLORS: Color[] = ["black", "blue", "red", "green"];

/** Part of a text that is bold, italic or struck through. Marks are in order and don't overlap. */
export interface Mark {
  from: number;
  to: number;
  b?: boolean;
  i?: boolean;
  s?: boolean;
}
export interface Ink {
  text: string;
  color: Color;
  marks?: Mark[];
  /** Ids of the people who wrote it. "" stands for someone from before this was kept. */
  by?: string[];
}
export const MIN_FONT = 12;
export const MAX_FONT = 200;
/** How the writing in a space looks. What is missing has the default: large, from the top left. */
export interface Style {
  titleSize?: number;
  textSize?: number;
  align?: "center" | "right";
  valign?: "middle" | "bottom";
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Cell {
  id: string;
  dir?: undefined;
  title?: Ink;
  text?: Ink;
  style?: Style;
}
export interface Line {
  id: string;
  dir: Dir;
  pos: number;
  color: Color;
  a: Node;
  b: Node;
}
export type Node = Cell | Line;

export interface Doc {
  root: Node;
  smudges: (Rect & { color: Color })[];
  /** Post-its and stickers. The last one lies on top. */
  items?: Item[];
}

export interface Placed {
  /** beside: the direction of the line that made the cell. The whole board has none. */
  cells: { cell: Cell; rect: Rect; beside?: Dir }[];
  lines: { line: Line; rect: Rect }[];
}

export const isEmpty = (c: Cell) => !c.title && !c.text;

/** Works out where every cell and line sits on the board. */
export function place(root: Node): Placed {
  const out: Placed = { cells: [], lines: [] };
  const walk = (n: Node, r: Rect, beside?: Dir) => {
    if (!n.dir) {
      out.cells.push({ cell: n, rect: r, beside });
      return;
    }
    out.lines.push({ line: n, rect: r });
    if (n.dir === "v") {
      walk(n.a, { ...r, w: n.pos - r.x }, "v");
      walk(n.b, { ...r, x: n.pos, w: r.x + r.w - n.pos }, "v");
    } else {
      walk(n.a, { ...r, h: n.pos - r.y }, "h");
      walk(n.b, { ...r, y: n.pos, h: r.y + r.h - n.pos }, "h");
    }
  };
  walk(root, { x: 0, y: 0, w: W, h: H });
  return out;
}

/** Returns a copy of the tree with one node replaced. Everything beside the way there stays the same object. */
export function replace(n: Node, id: string, fn: (n: Node) => Node): Node {
  if (n.id === id) return fn(n);
  if (!n.dir) return n;
  const a = replace(n.a, id, fn);
  const b = a === n.a ? replace(n.b, id, fn) : n.b;
  return a === n.a && b === n.b ? n : { ...n, a, b };
}

export function withInk(c: Cell, field: Field, ink?: Ink): Cell {
  return { ...c, [field]: ink?.text.trim() ? ink : undefined };
}

const sameInk = (a?: Ink, b?: Ink) => a?.text === b?.text && a?.color === b?.color && sameMarks(a?.marks, b?.marks) && a?.by?.join() === b?.by?.join();

const sameStyle = (a: Style = {}, b: Style = {}) =>
  a.titleSize === b.titleSize && a.textSize === b.textSize && a.align === b.align && a.valign === b.valign;

const sameCell = (a: Cell, b: Cell) =>
  a.id === b.id && sameInk(a.title, b.title) && sameInk(a.text, b.text) && sameStyle(a.style, b.style);

function reuseNode(old: Node, next: Node): Node {
  if (!old.dir || !next.dir) {
    return !old.dir && !next.dir && sameCell(old, next) ? old : next;
  }
  const a = reuseNode(old.a, next.a);
  const b = reuseNode(old.b, next.b);
  const same = old.id === next.id && old.dir === next.dir && old.pos === next.pos && old.color === next.color;
  return same && a === old.a && b === old.b ? old : { ...next, a, b };
}

/** The new board, but with the old objects where nothing changed, so that those parts aren't drawn again. */
export function reuse(old: Doc | undefined, next: Doc): Doc {
  if (!old) return next;
  const smudges = JSON.stringify(old.smudges) === JSON.stringify(next.smudges) ? old.smudges : next.smudges;
  return { root: reuseNode(old.root, next.root), smudges, items: reuseItems(old.items, next.items) };
}

export function canSplit(r: Rect, dir: Dir): boolean {
  return dir === "v" ? r.w >= 2 * MIN_W : r.h >= 2 * MIN_H;
}

/** The part of a cell that keeps its writing after a split. */
export function firstHalf(r: Rect, dir: Dir): Rect {
  return dir === "v" ? { ...r, w: r.w / 2 } : { ...r, h: r.h / 2 };
}

/** How far a line can move before it would squeeze a neighbour. */
export function range(line: Line, r: Rect): [number, number] {
  const seen = (n: Node, acc: number, pick: (a: number, b: number) => number): number => {
    if (!n.dir) return acc;
    const here = n.dir === line.dir ? pick(acc, n.pos) : acc;
    return seen(n.b, seen(n.a, here, pick), pick);
  };
  const [from, to, gap] = line.dir === "v" ? [r.x, r.x + r.w, MIN_W] : [r.y, r.y + r.h, MIN_H];
  return [seen(line.a, from, Math.max) + gap, seen(line.b, to, Math.min) - gap];
}

/** Pulls a dragged line onto halves, thirds, quarters and the other lines. */
export function snap(pos: number, dir: Dir, others: number[]): number {
  const full = dir === "v" ? W : H;
  const stops = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4].map((f) => f * full).concat(others);
  const near = stops.reduce((a, b) => (Math.abs(b - pos) < Math.abs(a - pos) ? b : a));
  return Math.round(Math.abs(near - pos) < 14 ? near : pos);
}

/** Which side of a cell a point is nearest to. The middle means trading places. */
export function sideAt(r: Rect, x: number, y: number): Side {
  const fx = (x - r.x) / r.w;
  const fy = (y - r.y) / r.h;
  if (fx > 0.3 && fx < 0.7 && fy > 0.3 && fy < 0.7) return "swap";
  const gaps: [number, Side][] = [
    [fx, "left"],
    [1 - fx, "right"],
    [fy, "top"],
    [1 - fy, "bottom"],
  ];
  return gaps.reduce((a, b) => (b[0] < a[0] ? b : a))[1];
}

/** The part of a cell that something dropped on that side would take. */
export function dropArea(r: Rect, side: Side): Rect {
  if (side === "swap") return r;
  const half = side === "left" || side === "right" ? { ...r, w: r.w / 2 } : { ...r, h: r.h / 2 };
  if (side === "right") half.x += r.w / 2;
  if (side === "bottom") half.y += r.h / 2;
  return half;
}

/** What the board would look like after a move, or undefined if there is no room. Mirrors place in doc.go. */
export function afterMove(root: Node, id: string, to: string, side: Side): Node | undefined {
  const at = (n: Node, want: string) => place(n).cells.find((c) => c.cell.id === want);
  const moved = at(root, id)?.cell;
  const target = at(root, to)?.cell;
  if (!moved || !target || id === to) return undefined;
  if (side === "swap") {
    const trade = (n: Node): Node =>
      n.dir ? { ...n, a: trade(n.a), b: trade(n.b) } : n.id === id ? target : n.id === to ? moved : n;
    return trade(root);
  }
  const without = (n: Node): Node =>
    !n.dir ? n : n.a.id === id ? n.b : n.b.id === id ? n.a : { ...n, a: without(n.a), b: without(n.b) };
  const rest = without(root);
  const r = at(rest, to)!.rect;
  const dir: Dir = side === "left" || side === "right" ? "v" : "h";
  if (!canSplit(r, dir)) return undefined;
  const first = side === "left" || side === "top";
  return replace(rest, to, (n) => ({
    id: "moving",
    dir,
    pos: dir === "v" ? r.x + r.w / 2 : r.y + r.h / 2,
    color: "black",
    a: first ? moved : n,
    b: first ? n : moved,
  }));
}
