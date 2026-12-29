import type { Mark } from "./board";

// Bold, italic and struck through writing. The text itself stays plain: marks say
// which letters look different. In here they are one number per letter.

export type Kind = "b" | "i" | "s";
export const BIT: Record<Kind, number> = { b: 1, i: 2, s: 4 };

/** The bits of every UTF-16 unit of a text. */
export function toBits(length: number, marks?: Mark[]): number[] {
  const bits = new Array<number>(length).fill(0);
  for (const m of marks ?? []) {
    bits.fill((m.b ? BIT.b : 0) | (m.i ? BIT.i : 0) | (m.s ? BIT.s : 0), m.from, m.to);
  }
  return bits;
}

function fromBits(bits: number[]): Mark[] | undefined {
  const marks: Mark[] = [];
  for (let from = 0; from < bits.length; ) {
    let to = from + 1;
    while (to < bits.length && bits[to] === bits[from]) to++;
    const on = bits[from];
    if (on) {
      marks.push({ from, to, ...(on & BIT.b && { b: true }), ...(on & BIT.i && { i: true }), ...(on & BIT.s && { s: true }) });
    }
    from = to;
  }
  return marks.length ? marks : undefined;
}

export const sameMarks = (a: Mark[] = [], b: Mark[] = []) =>
  a === b ||
  (a.length === b.length &&
    a.every((m, i) => {
      const o = b[i];
      return m.from === o.from && m.to === o.to && !m.b === !o.b && !m.i === !o.i && !m.s === !o.s;
    }));

interface Marked {
  text: string;
  marks?: Mark[];
}

/** What a selection has in common. With nothing selected, what would be typed there gets. */
export function bitsAt({ text, marks }: Marked, from: number, to: number): number {
  const bits = toBits(text.length, marks);
  if (from === to) return bits[from - 1] ?? 0;
  let common = BIT.b | BIT.i | BIT.s;
  let seen = false;
  for (let i = from; i < to; i++) {
    if (!text[i].trim()) continue; // spaces look the same either way
    common &= bits[i];
    seen = true;
  }
  return seen ? common : 0;
}

/** Turns a mark on for a selection, or off if all of it had it. */
export function toggle(ink: Marked, from: number, to: number, kind: Kind): Mark[] | undefined {
  const off = bitsAt(ink, from, to) & BIT[kind];
  return fromBits(
    toBits(ink.text.length, ink.marks).map((b, i) => (i < from || i >= to ? b : off ? b & ~BIT[kind] : b | BIT[kind])),
  );
}

/** Moves the marks along with what was typed. caret is where it ended, pen the bits for new letters if chosen. */
export function retype(old: Marked, text: string, caret: number, pen?: number): Mark[] | undefined {
  if (!old.marks && !pen) return undefined;
  const bits = toBits(old.text.length, old.marks);
  let tail = Math.min(text.length - caret, old.text.length);
  if (old.text.slice(old.text.length - tail) !== text.slice(text.length - tail)) tail = 0;
  const most = Math.min(old.text.length, text.length) - tail;
  let head = 0;
  while (head < most && old.text[head] === text[head]) head++;
  const end = old.text.length - tail;
  // Like the letter it follows, or like the first one it replaces.
  const like = pen ?? (head < end ? bits[head] : (bits[head - 1] ?? 0));
  const added = new Array<number>(text.length - tail - head).fill(like);
  return fromBits([...bits.slice(0, head), ...added, ...bits.slice(end)]);
}
