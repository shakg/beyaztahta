import { useState, type ReactNode } from "react";
import { MAX_FONT, MIN_FONT, type Cell, type Field, type Rect, type Style } from "./board";
import { STOPS, chosen, layout } from "./fit";
import { AlignIcon, MinusIcon, PlusIcon, VAlignIcon } from "./icons";

interface Choice {
  name: string;
  shown: ReactNode;
  on: boolean;
  pick(): void;
}

const Row = (p: { title: string; choices: Choice[] }) => (
  <fieldset>
    <legend>{p.title}</legend>
    {p.choices.map((c) => (
      <button key={c.name} type="button" aria-label={c.name} title={c.name} aria-pressed={c.on} onClick={c.pick}>
        {c.shown}
      </button>
    ))}
  </fieldset>
);

/** A font size to type, with buttons beside it. */
function SizeRow(p: { title: string; size: number; full: boolean; onPick(size: number): void }) {
  const [typed, setTyped] = useState<string>();
  const step = (by: 1 | -1) => {
    const next = by > 0 ? STOPS.find((s) => s > p.size) : STOPS.filter((s) => s < p.size).at(-1);
    setTyped(undefined);
    if (next && !(by > 0 && p.full)) p.onPick(next);
  };
  return (
    <fieldset>
      <legend>{p.title}</legend>
      <button type="button" aria-label={`${p.title}: smaller`} disabled={p.size <= MIN_FONT} onClick={() => step(-1)}>
        <MinusIcon />
      </button>
      <input
        inputMode="numeric"
        aria-label={p.title}
        value={typed ?? p.size}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const digits = e.currentTarget.value.replace(/\D/g, "").slice(0, 3);
          setTyped(digits);
          const size = Number(digits);
          if (size >= MIN_FONT && size <= MAX_FONT) p.onPick(size);
        }}
        onBlur={() => setTyped(undefined)}
        onKeyDown={(e) => {
          if (e.key === "Enter") setTyped(undefined);
          const by = ({ ArrowUp: 1, ArrowDown: -1 } as const)[e.key as "ArrowUp"];
          if (by) {
            e.preventDefault();
            step(by);
          }
          if (e.key.startsWith("Arrow")) e.stopPropagation(); // the menu moves between buttons with these
        }}
      />
      <button
        type="button"
        aria-label={`${p.title}: bigger`}
        disabled={p.full || p.size >= MAX_FONT}
        onClick={() => step(1)}
      >
        <PlusIcon />
      </button>
    </fieldset>
  );
}

/** The text size and alignment of one space. Every choice shows on the board right away. */
export function TextLook(p: {
  cell: Cell;
  rect: Rect;
  onChange(s: Style): void;
  /** Gives every space on the board the same look. */
  onAll?(): void;
}) {
  const style = p.cell.style ?? {};
  const set = (change: Partial<Style>) => p.onChange({ ...style, ...change });
  const resized = (field: Field, size: number): Style =>
    field === "title" ? { ...style, titleSize: size } : { ...style, textSize: size };
  const sizeIn = (field: Field, look: Style) => layout({ ...p.cell, style: look }, p.rect)[field].size;

  // The number is the size on the board, not the chosen one, or the buttons would seem to do nothing.
  const about = (field: Field) => {
    const wanted = chosen(field, style);
    if (!p.cell[field]) return { size: wanted, full: false, wanted };
    const size = sizeIn(field, style);
    const next = STOPS.find((s) => s > size);
    return { size, full: next !== undefined && sizeIn(field, resized(field, next)) <= size, wanted };
  };
  const title = about("title");
  const text = about("text");
  const note = (name: string, { size, full, wanted }: typeof title) =>
    full && (
      <p>
        {name}: {size} is the biggest that fits.{size < wanted && ` You chose ${wanted}.`}
      </p>
    );

  return (
    <div className="look">
      <SizeRow title="Title size" size={title.size} full={title.full} onPick={(n) => p.onChange(resized("title", n))} />
      {note("Title", title)}
      <SizeRow title="Content size" size={text.size} full={text.full} onPick={(n) => p.onChange(resized("text", n))} />
      {note("Content", text)}
      <Row
        title="Alignment"
        choices={(["left", "center", "right"] as const).map((to) => ({
          name: `Align ${to}`,
          shown: <AlignIcon to={to} />,
          on: (style.align ?? "left") === to,
          pick: () => set({ align: to === "left" ? undefined : to }),
        }))}
      />
      <Row
        title="Position"
        choices={(["top", "middle", "bottom"] as const).map((to) => ({
          name: `${to[0].toUpperCase()}${to.slice(1)}`,
          shown: <VAlignIcon to={to} />,
          on: (style.valign ?? "top") === to,
          pick: () => set({ valign: to === "top" ? undefined : to }),
        }))}
      />
      {p.onAll && (
        <button type="button" onClick={p.onAll}>
          Use for every space
        </button>
      )}
    </div>
  );
}
