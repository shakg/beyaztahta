import { COLORS, H, MAX_FONT, MAX_TEXT, MAX_TITLE, MIN_FONT, MIN_H, MIN_W, W, type Color, type Dir, type Doc, type Ink, type Mark, type Node, type Rect, type Style } from "./board";
import { MAX_ITEMS, MAX_NOTE, PAPERS, STICKERS, fitSize, within, type Item, type Look } from "./items";

// The JSON a board is exported to and imported from. It holds the lines, the
// writing and what is stuck on, but no ids: importing makes a new board with its own.

export const MAX_FILE = 200 << 10; // bytes. The server takes 256 KB with the request around it.

export interface PlainCell {
  title?: Ink;
  text?: Ink;
  style?: Style;
}
export interface PlainLine {
  dir: Dir;
  pos: number;
  color: Color;
  a: PlainNode;
  b: PlainNode;
}
export type PlainNode = PlainCell | PlainLine;

export type PlainItem = Omit<Item, "id">;

export interface BoardFile {
  app: "beyaztahta";
  version: 1;
  name: string;
  board: PlainNode;
  /** Files from before there were stickers don't have it. */
  items?: PlainItem[];
}

const plainInk = (i?: Ink): Ink | undefined => i && { text: i.text, color: i.color, marks: i.marks };

const plain = (n: Node): PlainNode =>
  n.dir
    ? { dir: n.dir, pos: n.pos, color: n.color, a: plain(n.a), b: plain(n.b) }
    : { title: plainInk(n.title), text: plainInk(n.text), style: n.style && { ...n.style } };

export function toJSON(doc: Doc, name: string): string {
  const items = doc.items?.map(({ id, ...i }) => ({ ...i, text: plainInk(i.text) }));
  const file: BoardFile = { app: "beyaztahta", version: 1, name, board: plain(doc.root), items };
  return `${JSON.stringify(file, null, 2)}\n`;
}

class BadFile extends Error {}

const fields = (v: unknown, what: string): Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new BadFile(`${what} is missing or malformed.`);
  return v as Record<string, unknown>;
};

const color = (v: unknown): Color => {
  if (!COLORS.includes(v as Color)) throw new BadFile("It uses a colour the board doesn’t have.");
  return v as Color;
};

function marks(v: unknown, length: number): Mark[] | undefined {
  if (v === undefined || v === null) return undefined;
  let end = 0;
  if (!Array.isArray(v)) throw new BadFile("Some bold or italic writing in it is damaged.");
  return v.map((one) => {
    const { from, to, b, i, s } = fields(one, "Some bold or italic writing");
    const place = typeof from === "number" && typeof to === "number" && Number.isInteger(from) && Number.isInteger(to);
    if (!place || from < end || to <= from || to > length || ![b, i, s].includes(true)) {
      throw new BadFile("Some bold or italic writing in it is damaged.");
    }
    end = to;
    return { from, to, b: b === true || undefined, i: i === true || undefined, s: s === true || undefined };
  });
}

function ink(v: unknown, limit: number): Ink | undefined {
  if (v === undefined || v === null) return undefined;
  const { text, color: c, marks: raw } = fields(v, "Some writing");
  if (typeof text !== "string") throw new BadFile("Some writing is missing or malformed.");
  if (Array.from(text).length > limit) throw new BadFile("Some writing in it is too long for one space.");
  return { text, color: color(c), marks: marks(raw, text.length) };
}

function style(v: unknown): Style | undefined {
  if (v === undefined || v === null) return undefined;
  const s = fields(v, "The look of some writing");
  const pick = <T extends string>(value: unknown, ...known: T[]): T | undefined => {
    if (value === undefined || known.includes(value as T)) return value as T | undefined;
    throw new BadFile("It uses an alignment the board doesn’t have.");
  };
  // Older exports have names instead of numbers.
  const size = (value: unknown, name: unknown, names: Record<string, number>): number | undefined => {
    if (value === undefined && name === undefined) return undefined;
    const n = value ?? names[String(name)];
    if (typeof n === "number" && Number.isInteger(n) && n >= MIN_FONT && n <= MAX_FONT) return n;
    throw new BadFile("It uses a text size the board doesn’t have.");
  };
  return {
    titleSize: size(s.titleSize, s.title, { s: 34, m: 48, xl: 100 }),
    textSize: size(s.textSize, s.text, { s: 25, m: 40, xl: 80 }),
    align: pick(s.align, "center", "right"),
    valign: pick(s.valign, "middle", "bottom"),
  };
}

/** Rebuilds a space or line from the parts we know, so nothing else gets through. */
function node(v: unknown, r: Rect): PlainNode {
  const n = fields(v, "Part of the board");
  if (n.dir === undefined) return { title: ink(n.title, MAX_TITLE), text: ink(n.text, MAX_TEXT), style: style(n.style) };
  if (n.dir !== "v" && n.dir !== "h") throw new BadFile("A line in it has no valid direction.");
  const { dir, pos } = n;
  const [from, to, gap] = dir === "v" ? [r.x, r.x + r.w, MIN_W] : [r.y, r.y + r.h, MIN_H];
  if (typeof pos !== "number" || !(pos >= from + gap && pos <= to - gap)) {
    throw new BadFile("Its lines are too close together or off the board.");
  }
  const [a, b] =
    dir === "v"
      ? [{ ...r, w: pos - r.x }, { ...r, x: pos, w: to - pos }]
      : [{ ...r, h: pos - r.y }, { ...r, y: pos, h: to - pos }];
  return { dir, pos, color: color(n.color), a: node(n.a, a), b: node(n.b, b) };
}

function item(v: unknown): PlainItem {
  const i = fields(v, "A sticker or post-it");
  const { x, y } = i;
  if (typeof x !== "number" || typeof y !== "number") throw new BadFile("A sticker or post-it in it has no place.");
  let look: Look;
  if (i.kind === "note") {
    const paper = PAPERS.find((p) => p === i.paper);
    if (!paper) throw new BadFile("It uses a paper colour the board doesn’t have.");
    look = { kind: "note", paper };
  } else {
    const kind = STICKERS.find((s) => s === i.kind);
    if (!kind) throw new BadFile("It uses a sticker the board doesn’t have.");
    look = { kind };
  }
  const text = look.kind === "note" ? ink(i.text, MAX_NOTE) : undefined;
  const size = typeof i.size === "number" ? fitSize(look, i.size) : undefined;
  return { ...look, size, ...within({ kind: look.kind, size }, x, y), text };
}

function items(v: unknown): PlainItem[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_ITEMS) throw new BadFile("Its stickers and post-its are malformed or too many.");
  return v.map(item);
}

/** Reads an exported board. Throws an Error with a message for the person. */
export function fromJSON(json: string): BoardFile {
  try {
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      throw new BadFile("It isn’t valid JSON.");
    }
    const file = fields(raw, "The board");
    if (file.app !== "beyaztahta") throw new BadFile("It isn’t a board exported from here.");
    if (file.version !== 1) throw new BadFile("It comes from a newer version of the app.");
    return {
      app: "beyaztahta",
      version: 1,
      name: typeof file.name === "string" ? file.name : "",
      board: node(file.board, { x: 0, y: 0, w: W, h: H }),
      items: items(file.items),
    };
  } catch (e) {
    throw new Error(`Can’t import this file. ${e instanceof BadFile ? e.message : "It’s damaged."}`);
  }
}
