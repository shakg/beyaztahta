import { memo, type ReactNode } from "react";
import type { Color, Dir, Mark } from "./board";
import { BIT, sameMarks, toBits } from "./marks";

/** Small repeatable randomness, so everyone sees the same hand. */
function wobble(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296 - 0.5;
  };
}

/** How far each character sits off the baseline, in ems, and how much ink it got. */
export function drift(text: string, seed: string): { off: number; wet: number }[] {
  const next = wobble(seed);
  let off = 0;
  return Array.from(text, () => {
    off = off * 0.7 + next() * 0.045;
    return { off, wet: 0.95 + next() * 0.1 };
  });
}

interface WritingProps {
  text: string;
  color: Color;
  marks?: Mark[];
  size: number;
  seed: string;
}

/** Text in marker. Letters drift off the baseline and vary in ink, without changing how lines wrap. */
export const Writing = memo(
  function Writing(p: WritingProps) {
    const sway = drift(p.text, p.seed);
    const bits = p.marks && toBits(p.text.length, p.marks);
    const out: ReactNode[] = [];
    let struck: ReactNode[] | undefined;
    let unit = 0;
    Array.from(p.text).forEach((ch, i) => {
      const { off, wet } = sway[i];
      const on = bits?.[unit] ?? 0;
      unit += ch.length;
      if (!(on & BIT.s)) struck = undefined;
      else if (!struck) out.push(<s key={`s${i}`}>{(struck = [])}</s>); // one line through all of it, spaces too
      (struck ?? out).push(
        ch === "\n" || ch === " " ? (
          ch
        ) : (
          // Paler through its colour: opacity would give every letter a layer of its own.
          <span
            key={i}
            className={on & 3 ? `${on & BIT.b ? "bold " : ""}${on & BIT.i ? "italic" : ""}` : undefined}
            style={{
              top: `${off.toFixed(3)}em`,
              color: wet < 1 ? `color-mix(in srgb, var(--ink) ${Math.round(wet * 100)}%, transparent)` : undefined,
            }}
          >
            {ch}
          </span>
        ),
      );
    });
    return (
      <div className={`hand ink ${p.color}`} style={{ fontSize: p.size }}>
        {out}
      </div>
    );
  },
  (a, b) =>
    a.text === b.text && a.color === b.color && a.size === b.size && a.seed === b.seed && sameMarks(a.marks, b.marks),
);

/** A line drawn by hand: nearly straight, never quite. */
export function stroke(seed: string, dir: Dir, x: number, y: number, length: number, sway = 3.2): string {
  const next = wobble(seed);
  const steps = Math.max(3, Math.round(length / 140));
  const at = (along: number, off: number) =>
    dir === "v" ? `${(x + off).toFixed(1)} ${(y + along).toFixed(1)}` : `${(x + along).toFixed(1)} ${(y + off).toFixed(1)}`;
  let d = `M${at(0, next() * sway)}`;
  for (let i = 1; i <= steps; i++) {
    const mid = ((i - 0.5) / steps) * length;
    d += `Q${at(mid, next() * sway * 1.6)} ${at((i / steps) * length, next() * sway)}`;
  }
  return d;
}

/** The path an eraser takes back and forth over an area. */
export function swipe(seed: string, x: number, y: number, w: number, h: number): string {
  const next = wobble(seed);
  const turns = Math.max(1, Math.round(h / 62));
  let d = `M${x} ${(y + next() * 16).toFixed(0)}`;
  for (let i = 1; i <= turns; i++) {
    const side = i % 2 ? x + w * (0.92 + next() * 0.2) : x + w * (0.04 + next() * 0.12);
    const down = y + (i / turns) * h;
    d += `Q${(x + w / 2).toFixed(0)} ${(down - 50 + next() * 40).toFixed(0)} ${side.toFixed(0)} ${(down + next() * 24).toFixed(0)}`;
  }
  return d;
}

/** Marker ink on a glossy board: slightly ragged edges and uneven coverage. */
export function InkFilter() {
  return (
    <svg className="defs" aria-hidden="true">
      <filter id="marker" x="-3%" y="-3%" width="106%" height="106%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="4" result="edge" />
        <feDisplacementMap in="SourceGraphic" in2="edge" scale="2.2" xChannelSelector="R" yChannelSelector="G" result="shape" />
        <feTurbulence type="fractalNoise" baseFrequency="0.22 0.05" numOctaves="2" seed="9" />
        <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1.5 0 0 0 0.27" result="cover" />
        <feComposite in="shape" in2="cover" operator="in" />
      </filter>
    </svg>
  );
}
