import type { Cell, Field, Rect, Style } from "./board";
import { NOTE } from "./items";

// People write smaller as a space fills up. These are the sizes they go through,
// from the one chosen for the space. Past the last one, the space is full.
const STEPS: Record<Field, number[]> = {
  title: [100, 84, 68, 58, 48, 40, 34, 28, 24, 20],
  text: [80, 66, 54, 46, 40, 34, 29, 25, 22, 19],
};
/** The font sizes that - and + go through. Any size in between can be typed. */
export const STOPS = [
  12, 14, 16, 18, 20, 22, 25, 28, 31, 34, 37, 40, 44, 48, 54, 60, 68, 76, 84, 92, 100, 120, 140, 160, 180, 200,
];
const DOWN = STOPS.filter((s) => s > 18).reverse();
/** The size that writing has when none is chosen and there is room. */
const DEFAULT: Record<Field, number> = { title: 68, text: 54 };
/** The size chosen for a space, which is the most the writing in it gets. */
export const chosen = (field: Field, style?: Style) =>
  (field === "title" ? style?.titleSize : style?.textSize) ?? DEFAULT[field];
// Nobody gets this small by writing, but a space can end up with more than it holds, such
// as when a line between two full ones is erased. It still has to stay inside.
const TINY = [16, 13, 10, 8, 6];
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
  ruler.style.textAlign = "";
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
  const ruler = rule(block.size, block.w);
  if (singleLine) ruler.style.whiteSpace = "pre";
  ruler.style.textAlign = block.align ?? "";
  const mark = document.createElement("span");
  ruler.replaceChildren(text.slice(0, pos), mark, `${text.slice(pos)}\u200b`);
  const at = { x: block.x + mark.offsetLeft, y: block.y + mark.offsetTop };
  return { ...at, w: 2, h: block.size * 1.16 };
}

export interface Block extends Rect {
  size: number;
  align?: Style["align"];
}
export interface Layout {
  title: Block;
  text: Block;
  /** The line under the title, from the left of its block. */
  underline: { x: number; w: number };
  /** Whether it fits at a size that people can write in. */
  fits: boolean;
  /** Not even the smallest size fits, so the rest has to be cut off. */
  cut: boolean;
}

/** How far aligned writing starts from the left, given the room beside it. */
const indent = (spare: number, align: Style["align"]) =>
  align === "right" ? spare : align === "center" ? spare / 2 : 0;

const titleHeight = (size: number) => (size ? Math.ceil(size * 1.16) + 22 : 0);

/** Picks the largest sizes that fit. The text gives way first, then the title. */
function sizes(cell: Cell, w: number, h: number, room: number, titled: boolean) {
  const from = (field: Field) => {
    const start = chosen(field, cell.style);
    // Finer steps under a chosen size, to end up as close to it as possible.
    const steps = cell.style?.[`${field}Size`] ? DOWN : STEPS[field];
    return [start, ...steps.filter((s) => s < start)];
  };
  const words = cell.title?.text ?? "";
  const body = cell.text?.text ?? "";
  const wide = (s: number) => measure(words, s, null) <= w - 8;
  const high = (title: number) => (s: number) => measure(body, s, w) <= room - titleHeight(title);

  const titles = titled ? from("title").filter((s) => s <= h / 3 && wide(s)) : [0];
  for (const title of titles) {
    const text = from("text").find(high(title));
    if (text) return { title, text, fits: true, cut: false };
  }
  const title = titles.at(-1) ?? TINY.find(wide);
  const tiny = TINY.filter((s) => s < chosen("text", cell.style));
  const least = title ?? TINY[TINY.length - 1];
  const text = [...from("text"), ...tiny].find(high(least));
  return { title: least, text: text ?? TINY[TINY.length - 1], fits: false, cut: title === undefined || !text };
}

/** Lays out a cell. writing is the part being written, which gets room even while it is empty. */
export function layout(cell: Cell, r: Rect, writing?: Field): Layout {
  const x = r.x + PAD_X;
  const w = r.w - 2 * PAD_X;
  const room = r.h - 2 * PAD_Y;
  const { align, valign } = cell.style ?? {};
  const titled = cell.title !== undefined || writing === "title";
  const size = sizes(cell, w, r.h, room, titled);

  let y = r.y + PAD_Y;
  if (valign) {
    const body = cell.text || writing === "text" ? measure(cell.text?.text ?? "", size.text, w) : 0;
    const left = Math.max(0, room - titleHeight(size.title) - body);
    y += Math.round(valign === "middle" ? left / 2 : left);
  }
  const top = y + titleHeight(size.title);
  const line = cell.title ? Math.min(w, measure(cell.title.text, size.title, null) + 14) : 0;
  return {
    title: { x, y, w, h: Math.ceil(size.title * 1.16), size: size.title, align },
    text: { x, y: top, w, h: r.y + r.h - PAD_Y - top, size: size.text, align },
    underline: { x: indent(w - line, align), w: line },
    fits: size.fits,
    cut: size.cut,
  };
}

/** Which writing in a cell is at a point on the board, if any. */
export function inkAt(cell: Cell, r: Rect, x: number, y: number): Field | undefined {
  const l = layout(cell, r);
  const title = l.title.x + l.underline.x;
  if (cell.title && x >= title && x <= title + l.underline.w && y >= l.title.y && y <= l.title.y + l.title.h) {
    return "title";
  }
  if (!cell.text) return undefined;
  const { y: top, w, size, align } = l.text;
  const { text } = cell.text;
  const wide = Math.min(w, measure(text, size, null));
  const left = l.text.x + indent(w - wide, align);
  const on =
    x >= left && x <= left + wide && y >= top && y <= top + measure(text, size, w);
  return on ? "text" : undefined;
}

/** Lays out a post-it. The block is relative to the post-it. */
export function layoutNote(text: string): Block & { fits: boolean } {
  const w = NOTE - 28;
  const h = NOTE - 26;
  const size = NOTE_SIZES.find((s) => measure(text, s, w) <= h);
  return { x: 14, y: 12, w, h, size: size ?? NOTE_SIZES[NOTE_SIZES.length - 1], fits: size !== undefined };
}
