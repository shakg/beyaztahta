import type { Cell, Field, Rect } from "./board";
import { NOTE } from "./items";

// People write smaller as a space fills up. These are the sizes they go through;
// past the last one, the space is full.
const TEXT_SIZES = [54, 46, 40, 34, 29, 25];
const TITLE_SIZES = [68, 58, 48, 40, 34, 28];
const NOTE_SIZES = [44, 38, 33, 29, 25, 22, 19];
const PAD_X = 18;
const PAD_Y = 12;

let ruler: HTMLDivElement | undefined;
let cache = new Map<string, number>();

/** Loads the handwriting before anything is measured with it. */
export async function loadHandwriting() {
  await Promise.all([
    document.fonts.load('40px "Caveat Brush"', "Ag"),
    document.fonts.load('40px "Caveat Brush"', "ğŞ"),
  ]).catch(() => undefined);
  cache = new Map();
}

function rule(size: number, width: number | null): HTMLDivElement {
  if (!ruler) {
    ruler = document.createElement("div");
    ruler.className = "hand ruler";
    // Clipped by a box of no size, or phones would widen the page to fit it.
    const box = document.createElement("div");
    box.className = "rulerbox";
    box.setAttribute("aria-hidden", "true");
    box.append(ruler);
    document.body.append(box);
  }
  ruler.style.fontSize = `${size}px`;
  ruler.style.width = width === null ? "max-content" : `${width}px`;
  ruler.style.whiteSpace = width === null ? "pre" : "pre-wrap";
  return ruler;
}

function measure(text: string, size: number, width: number | null): number {
  const key = `${size}|${width}|${text}`;
  const known = cache.get(key);
  if (known !== undefined) return known;
  const ruler = rule(size, width);
  // A trailing newline takes up a line in the editor but not in a div.
  ruler.textContent = text.endsWith("\n") || text === "" ? `${text}x` : text;
  const box = width === null ? ruler.offsetWidth : ruler.offsetHeight;
  if (cache.size > 3000) cache.clear();
  cache.set(key, box);
  return box;
}

/** Where the caret stands in a block of writing, in board units. */
export function caretAt(text: string, pos: number, block: Block, singleLine: boolean): Rect {
  const ruler = rule(block.size, singleLine ? null : block.w);
  const mark = document.createElement("span");
  ruler.replaceChildren(text.slice(0, pos), mark, `${text.slice(pos)}\u200b`);
  const at = { x: block.x + mark.offsetLeft, y: block.y + mark.offsetTop };
  return { ...at, w: 2, h: block.size * 1.16 };
}

export interface Block extends Rect {
  size: number;
}
export interface Layout {
  title: Block;
  text: Block;
  underline: number;
  fits: boolean;
}

/** Lays out a cell. withTitle keeps room for a title that is still being typed. */
export function layout(cell: Cell, r: Rect, withTitle = false): Layout {
  const x = r.x + PAD_X;
  const w = r.w - 2 * PAD_X;
  let y = r.y + PAD_Y;
  let fits = true;

  const title: Block = { x, y, w, h: 0, size: Math.min(TITLE_SIZES[0], r.h / 3) };
  let underline = 0;
  if (cell.title || withTitle) {
    const words = cell.title?.text ?? "";
    const sizes = TITLE_SIZES.filter((s) => s <= r.h / 3);
    const size = sizes.find((s) => measure(words, s, null) <= w - 8);
    fits = size !== undefined;
    title.size = size ?? TITLE_SIZES[TITLE_SIZES.length - 1];
    title.h = Math.ceil(title.size * 1.16);
    underline = words ? Math.min(w, measure(words, title.size, null) + 14) : 0;
    y += title.h + 22;
  }

  const text: Block = { x, y, w, h: r.y + r.h - y - 12, size: TEXT_SIZES[0] };
  const body = cell.text?.text ?? "";
  const size = TEXT_SIZES.find((s) => measure(body, s, w) <= text.h);
  text.size = size ?? TEXT_SIZES[TEXT_SIZES.length - 1];
  if (body && size === undefined) fits = false;
  return { title, text, underline, fits };
}

/** Which writing in a cell is at a point on the board, if any. */
export function inkAt(cell: Cell, r: Rect, x: number, y: number): Field | undefined {
  const l = layout(cell, r);
  if (cell.title && x >= l.title.x && x <= l.title.x + l.underline && y >= l.title.y && y <= l.title.y + l.title.h) {
    return "title";
  }
  if (!cell.text) return undefined;
  const { x: left, y: top, w, size } = l.text;
  const { text } = cell.text;
  const on =
    x >= left && x <= left + Math.min(w, measure(text, size, null)) && y >= top && y <= top + measure(text, size, w);
  return on ? "text" : undefined;
}

/** Lays out a post-it. The block is relative to the post-it. */
export function layoutNote(text: string): Block & { fits: boolean } {
  const w = NOTE - 28;
  const h = NOTE - 26;
  const size = NOTE_SIZES.find((s) => measure(text, s, w) <= h);
  return { x: 14, y: 12, w, h, size: size ?? NOTE_SIZES[NOTE_SIZES.length - 1], fits: size !== undefined };
}
