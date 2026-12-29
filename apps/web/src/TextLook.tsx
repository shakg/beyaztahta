import type { ReactNode } from "react";
import type { Cell, Rect, Size, Style } from "./board";
import { SIZES, layout } from "./fit";
import { AlignIcon, VAlignIcon } from "./icons";

const SIZE_NAMES: [Size, string, string][] = [
  ["s", "S", "Small"],
  ["m", "M", "Medium"],
  ["l", "L", "Large"],
  ["xl", "XL", "Extra large"],
];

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
  const sizes = (field: "title" | "text") =>
    SIZE_NAMES.map(([size, shown, name]) => ({
      name,
      shown,
      on: (style[field] ?? "l") === size,
      pick: () => set({ [field]: size === "l" ? undefined : size }),
    }));

  const now = layout(p.cell, p.rect);
  const smaller = (["title", "text"] as const).filter((f) => p.cell[f] && now[f].size < SIZES[f][style[f] ?? "l"]);
  const names = smaller.map((f) => (f === "title" ? "title" : "content")).join(" and ");

  return (
    <div className="look">
      <Row title="Title size" choices={sizes("title")} />
      <Row title="Content size" choices={sizes("text")} />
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
      {names && <p>The {names} had to be smaller to fit this space.</p>}
      {p.onAll && (
        <button type="button" onClick={p.onAll}>
          Use for every space
        </button>
      )}
    </div>
  );
}
