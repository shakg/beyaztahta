import { COLORS, type Color, type Field } from "./board";
import { GearIcon } from "./icons";
import type { Person } from "./live";
import { BIT, type Kind } from "./marks";
import type { ReactNode } from "react";
import { Picture } from "./Sticky";

const MAGNETS = ["#d8a21b", "#2f6fb5", "#b8433f", "#3f8558", "#6d5a9c"];

function magnetColor(name: string) {
  let n = 0;
  for (const c of name) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return MAGNETS[n % MAGNETS.length];
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? "")
    .join("")
    .toLocaleUpperCase();

interface Props {
  canWrite: boolean;
  /** Show how the board works, while it is still blank. */
  hint?: boolean;
  color: Color;
  people: Person[];
  self?: string;
  /** On phones, while writing: choose the title or the text, and finish. Post-its have no title, so no field. */
  writing?: { field?: Field; onField(f: Field): void; onDone(): void };
  /** While writing: what the selection looks like, in bits, and how to change it. */
  format?: { on: number; onToggle(k: Kind): void };
  onColor(c: Color): void;
  /** Something from the sheet of stickers is in hand. */
  holding: boolean;
  onStickers(x: number, y: number): void;
  onWipe(): void;
  onSettings(): void;
}

// Reaching for a marker must not take the caret away from the board.
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** The ledge under the board: markers, eraser, who is here, settings. */
export function Tray(p: Props) {
  return (
    <>
      {p.canWrite ? (
        <div className="markers" role="group" aria-label="Marker colour">
          {COLORS.map((c) => (
            <button
              key={c}
              className={`marker ${c}`}
              aria-pressed={p.color === c}
              aria-label={`${c[0].toUpperCase()}${c.slice(1)} marker`}
              title={`${c[0].toUpperCase()}${c.slice(1)} marker`}
              onMouseDown={keepFocus}
              onClick={() => p.onColor(c)}
            >
              <i className="tip" />
              <i className="barrel" />
              <i className="cap" />
            </button>
          ))}
          {!p.writing && (
            <>
              <button
                className="pad"
                aria-label="Stickers and post-its"
                title="Stickers and post-its"
                aria-pressed={p.holding}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  p.onStickers(box.left, box.top);
                }}
              >
                <Picture kind="note" paper="yellow" />
                <Picture kind="star" />
              </button>
              <button className="eraser" aria-label="Wipe the board" title="Wipe the board" onClick={p.onWipe}>
                <i />
              </button>
            </>
          )}
        </div>
      ) : (
        <span className="traynote">You can view this board</span>
      )}
      {!p.writing && p.format && <Format {...p.format} />}
      {p.hint && <span className="traynote">Click the board to write. Right-click to add a row or column.</span>}
      {p.writing ? <WritingButtons {...p.writing} format={p.format} /> : <People {...p} />}
    </>
  );
}

const LOOKS: [Kind, string, string, ReactNode][] = [
  ["b", "Bold", "B", <b>B</b>],
  ["i", "Italic", "I", <em>I</em>],
  ["s", "Strikethrough", "Shift+X", <s>S</s>],
];
const CTRL = /Mac|iP(hone|ad)/.test(navigator.platform) ? "Cmd" : "Ctrl";

function Format(p: NonNullable<Props["format"]>) {
  return (
    <div className="format" role="group" aria-label="Letters">
      {LOOKS.map(([kind, name, key, shown]) => (
        <button
          key={kind}
          aria-label={name}
          title={`${name} (${CTRL}+${key})`}
          aria-pressed={(p.on & BIT[kind]) !== 0}
          onMouseDown={keepFocus}
          onClick={() => p.onToggle(kind)}
        >
          {shown}
        </button>
      ))}
    </div>
  );
}

function WritingButtons(p: NonNullable<Props["writing"]> & Pick<Props, "format">) {
  return (
    <>
    <button className="primary done" onMouseDown={keepFocus} onClick={p.onDone}>
      Done
    </button>
    <div className="writingbar">
      {p.field && (
        <div className="fields" role="group" aria-label="What to write">
          {(["title", "text"] as const).map((f) => (
            <button
              key={f}
              aria-pressed={p.field === f}
              onMouseDown={keepFocus}
              onClick={() => p.field !== f && p.onField(f)}
            >
              {f === "title" ? "Title" : "Text"}
            </button>
          ))}
        </div>
      )}
      {p.format && <Format {...p.format} />}
    </div>
    </>
  );
}

function People(p: Props) {
  const shown = p.people.slice(0, 5);
  return (
    <div className="people">
      {shown.map((m) => (
        <span
          key={m.conn}
          className="magnet"
          style={{ background: magnetColor(m.name) }}
          title={m.conn === p.self ? `${m.name} (you)` : m.name}
        >
          {initials(m.name)}
        </span>
      ))}
      {p.people.length > shown.length && <span className="more">+{p.people.length - shown.length}</span>}
      <button className="gear" aria-label="Settings and sharing" title="Settings and sharing" onClick={p.onSettings}>
        <GearIcon />
      </button>
    </div>
  );
}
