import { sameMarks } from "./marks";
import { H, W, type Ink, type Rect } from "./board";

// Things stuck on the board: post-its and stickers. The names, sizes and limits
// mirror apps/server/items.go.

export const NOTE = 200;
export const STICKER = 120;
const MIN_NOTE = 120;
const MIN_STICKER = 60;
const MAX_SIZE = 600;
export const MAX_ITEMS = 100;
export const MAX_NOTE = 200;

export const PAPERS = ["yellow", "pink", "blue", "green"] as const;
export type Paper = (typeof PAPERS)[number];

export const STICKERS = [
  "star",
  "heart",
  "smile",
  "thumb",
  "tick",
  "cross",
  "question",
  "warning",
  "bulb",
  "fire",
  "flag",
  "clock",
] as const;
export type Sticker = (typeof STICKERS)[number];

/** What an item is, without where it is. */
export type Look = { kind: Sticker; paper?: undefined } | { kind: "note"; paper: Paper };

/** x and y are the top left corner. size is the width and height, if it was changed. */
export type Item = Look & { id: string; x: number; y: number; size?: number; text?: Ink };

type Sized = Pick<Item, "kind" | "size">;

export const sizeOf = (i: Sized) => i.size ?? (i.kind === "note" ? NOTE : STICKER);

/** The nearest size it can have. */
export const fitSize = (i: Sized, size: number) =>
  Math.round(Math.max(i.kind === "note" ? MIN_NOTE : MIN_STICKER, Math.min(size, MAX_SIZE)));

/** One step larger or smaller, around its middle. */
export function step(i: Item, by: 1 | -1): { size: number; x: number; y: number } {
  const old = sizeOf(i);
  const size = fitSize(i, old * 1.25 ** by);
  const off = (old - size) / 2;
  return { size, ...within({ kind: i.kind, size }, i.x + off, i.y + off) };
}

export const itemRect = (i: Item): Rect => ({ x: i.x, y: i.y, w: sizeOf(i), h: sizeOf(i) });

/** Keeps an item whole on the board. */
export function within(i: Sized, x: number, y: number): { x: number; y: number } {
  const size = sizeOf(i);
  const clamp = (n: number, full: number) => Math.round(Math.max(0, Math.min(n, full - size)));
  return { x: clamp(x, W), y: clamp(y, H) };
}

export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join("");

/** How crooked something was stuck on, in degrees. The same for everyone. */
export function tilt({ id, kind }: Item): number {
  let n = 7;
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return ((n % 1000) / 999 - 0.5) * (kind === "note" ? 6 : 20);
}

export const nameOf = (l: Look) =>
  l.kind === "note" ? `${l.paper[0].toUpperCase()}${l.paper.slice(1)} post-it` : NAMES[l.kind];

const NAMES: Record<Sticker, string> = {
  star: "Star",
  heart: "Heart",
  smile: "Smile",
  thumb: "Thumbs up",
  tick: "Done",
  cross: "No",
  question: "Question",
  warning: "Warning",
  bulb: "Idea",
  fire: "Fire",
  flag: "Flag",
  clock: "Waiting",
};

// Stickers are drawn in a 100 x 100 box. The outline is what gets the white edge
// and the shadow. The board and the exported pictures use the same drawing.
const round = "M50 12a38 38 0 1 1 0 76a38 38 0 1 1 0-76z";
const ART: Record<Sticker, { outline: string; fill: string; more?: string }> = {
  star: {
    outline: "M50 11 61.500 36.500 89 39.500 68.500 58 74.500 85.500 50 71.500 25.500 85.500 31.500 58 11 39.500 38.500 36.500z",
    fill: "#f8b81c",
    more: '<path d="M47 27 39.500 43.500 25 45.500" stroke="#fff" stroke-opacity=".65" stroke-width="5"/>',
  },
  heart: {
    outline: "M50 86C24 67 11 53 11 35.500 11 23 20 14.500 31 14.500c8 0 15 4.500 19 11.500 4-7 11-11.500 19-11.500 11 0 20 8.500 20 21C89 53 76 67 50 86z",
    fill: "#e23b48",
    more: '<path d="M21 37c0-7 4-12 10-12.500" stroke="#fff" stroke-opacity=".65" stroke-width="5"/>',
  },
  smile: {
    outline: round,
    fill: "#ffcf33",
    more: '<path d="M38 38v7M62 38v7" stroke="#4a3410" stroke-width="7"/><path d="M30 57c4 10 11 15 20 15s16-5 20-15z" fill="#4a3410" stroke="#4a3410" stroke-width="3"/><path d="M40 68c3-3 17-3 20 0-5 4-15 4-20 0z" fill="#e8505b"/>',
  },
  thumb: {
    outline: "M13 47h20L45 17c1-4 4-6 7-5 7 1 10 7 9 13l-3 15h20c7 0 11 6 9 12l-8 27c-1 5-5 8-10 8H13z",
    fill: "#ffc83d",
    more: '<path d="M13 47h18v40H13z" fill="#2f6fb5"/><path d="M64 55h20M62 70h18" stroke="#c98a10" stroke-width="3.5"/>',
  },
  tick: { outline: round, fill: "#1f9d5b", more: '<path d="M32 52l13 13 24-29" stroke="#fff" stroke-width="10"/>' },
  cross: { outline: round, fill: "#d7343c", more: '<path d="M36 36l28 28M64 36 36 64" stroke="#fff" stroke-width="10"/>' },
  question: {
    outline: round,
    fill: "#2f6fd0",
    more: '<path d="M38 40c0-8 5-13 12-13s12 5 12 11c0 9-12 9-12 19M50 71v.1" stroke="#fff" stroke-width="9"/>',
  },
  warning: {
    outline: "M50 15 90 84H10z",
    fill: "#ffc21a",
    more: '<path d="M50 40v20M50 72v.1" stroke="#33290b" stroke-width="9"/>',
  },
  bulb: {
    outline: "M50 9c17 0 28 12 28 27 0 11-6 17-10 23-3 4-4 7-4 11v12c0 5-4 9-9 9H45c-5 0-9-4-9-9V70c0-4-1-7-4-11-4-6-10-12-10-23C22 21 33 9 50 9z",
    fill: "#ffd63a",
    more: '<path d="M36 70h28v12c0 5-4 9-9 9H45c-5 0-9-4-9-9z" fill="#87939a"/><path d="M37 79h26" stroke="#5d686e" stroke-width="3"/><path d="M42 68V48l-5-7M58 68V48l5-7M42 48h16" stroke="#b67a00" stroke-width="3.5"/>',
  },
  fire: {
    outline: "M53 8c3 15 25 25 25 50 0 19-12 32-28 32S22 78 22 60c0-13 7-20 11-29 5 3 7 7 8 12 8-9 13-20 12-35z",
    fill: "#f2652a",
    more: '<path d="M52 45c2 10 13 15 13 28 0 10-6 17-15 17s-15-7-15-16c0-8 5-11 8-17 3 2 4 4 5 7 3-6 5-11 4-19z" fill="#ffd03b"/>',
  },
  flag: {
    outline: "M24 12c4 0 5 2 5 5 14-7 26 6 55-1-5 12-5 21 0 34-29 7-41-6-55 1v33c0 3-2 5-5 5s-5-2-5-5V17c0-3 1-5 5-5z",
    fill: "#e23b48",
    more: '<path d="M24 17v67" stroke="#4c565b" stroke-width="9"/>',
  },
  clock: {
    outline: round,
    fill: "#2f6fd0",
    more: '<circle cx="50" cy="50" r="28" fill="#fff"/><path d="M50 33v18l12 7" stroke="#26343c" stroke-width="6"/>',
  },
};

export const PAPER: Record<Paper, string> = { yellow: "#ffe873", pink: "#ffb6d0", blue: "#a9ddf7", green: "#c5ec9c" };

/** The drawing as SVG, in a box of 100 for stickers and NOTE for post-its. Made only of the constants above. */
export function drawing(l: Look): string {
  const start = '<g fill="none" stroke-linecap="round" stroke-linejoin="round">';
  if (l.kind === "note") {
    // The glue holds the top. The bottom curls up, so the shadow shows there.
    return `${start}<path d="M5 60H196L199 206Q100 194 3 207z" fill="#1b2a2c" fill-opacity=".1"/><path d="M4 100H197L197 203Q100 193 6 204z" fill="#1b2a2c" fill-opacity=".14"/><path d="M0 0H200V200Q100 196 0 200z" fill="${PAPER[l.paper]}"/><path d="M0 0H200V34H0z" fill="#1b2a2c" fill-opacity=".045"/></g>`;
  }
  const { outline, fill, more = "" } = ART[l.kind];
  return `${start}<path transform="translate(1 3)" d="${outline}" stroke="#1b2a2c" stroke-opacity=".2" stroke-width="12"/><path d="${outline}" fill="#fff" stroke="#fff" stroke-width="11"/><path d="${outline}" fill="${fill}"/>${more}</g>`;
}

export const boxOf = (l: Look) => (l.kind === "note" ? NOTE : 100);

/** The new items, but with the old objects where nothing changed. */
export function reuseItems(old: Item[] = [], next: Item[] = []): Item[] {
  const was = new Map(old.map((i) => [i.id, i]));
  const items = next.map((i) => {
    const o = was.get(i.id);
    const same =
      o &&
      o.kind === i.kind &&
      o.paper === i.paper &&
      o.x === i.x &&
      o.y === i.y &&
      o.size === i.size &&
      o.text?.text === i.text?.text &&
      o.text?.color === i.text?.color &&
      sameMarks(o.text?.marks, i.text?.marks) &&
      o.text?.by?.join() === i.text?.by?.join();
    return same ? o : i;
  });
  return items.length === old.length && items.every((i, n) => i === old[n]) ? old : items;
}
