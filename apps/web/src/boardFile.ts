import { COLORS, H, MAX_TEXT, MAX_TITLE, MIN_H, MIN_W, W, type Color, type Dir, type Ink, type Node, type Rect } from "./board";

// The JSON a board is exported to and imported from. It holds the lines and the
// writing, but no ids: importing makes a new board with its own.

export const MAX_FILE = 200 << 10; // bytes. The server takes 256 KB with the request around it.

export interface PlainCell {
  title?: Ink;
  text?: Ink;
}
export interface PlainLine {
  dir: Dir;
  pos: number;
  color: Color;
  a: PlainNode;
  b: PlainNode;
}
export type PlainNode = PlainCell | PlainLine;

export interface BoardFile {
  app: "beyaztahta";
  version: 1;
  name: string;
  board: PlainNode;
}

const plainInk = (i?: Ink): Ink | undefined => i && { text: i.text, color: i.color };

const plain = (n: Node): PlainNode =>
  n.dir
    ? { dir: n.dir, pos: n.pos, color: n.color, a: plain(n.a), b: plain(n.b) }
    : { title: plainInk(n.title), text: plainInk(n.text) };

export function toJSON(root: Node, name: string): string {
  const file: BoardFile = { app: "beyaztahta", version: 1, name, board: plain(root) };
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

function ink(v: unknown, limit: number): Ink | undefined {
  if (v === undefined || v === null) return undefined;
  const { text, color: c } = fields(v, "Some writing");
  if (typeof text !== "string") throw new BadFile("Some writing is missing or malformed.");
  if (Array.from(text).length > limit) throw new BadFile("Some writing in it is too long for one space.");
  return { text, color: color(c) };
}

/** Rebuilds a space or line from the parts we know, so nothing else gets through. */
function node(v: unknown, r: Rect): PlainNode {
  const n = fields(v, "Part of the board");
  if (n.dir === undefined) return { title: ink(n.title, MAX_TITLE), text: ink(n.text, MAX_TEXT) };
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
    };
  } catch (e) {
    throw new Error(`Can’t import this file. ${e instanceof BadFile ? e.message : "It’s damaged."}`);
  }
}
