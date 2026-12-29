import type { Cell, Field, Placed } from "./board";
import { MoreIcon } from "./icons";
import type { ReactNode } from "react";

/** The spaces of the board as a list, in text that is large enough to read on a phone. */
export function Spaces(p: {
  cells: Placed["cells"];
  canWrite: boolean;
  onWrite(cell: Cell): void;
  onMenu(id: string): void;
}) {
  const shown = p.canWrite ? p.cells : p.cells.filter(({ cell }) => cell.title || cell.text);
  return (
    <section className="panel spaces" aria-label="Spaces on the board">
      {shown.map(({ cell }) => {
        const words = (
          <>
            {cell.title && <b className={`hand ${cell.title.color}`}>{cell.title.text}</b>}
            {cell.text && <span className={`hand ${cell.text.color}`}>{cell.text.text}</span>}
            {!cell.title && !cell.text && <span className="blank">Tap to write</span>}
          </>
        );
        return (
          <div key={cell.id} className="space">
            {p.canWrite ? (
              <button className="words" onClick={() => p.onWrite(cell)}>
                {words}
              </button>
            ) : (
              <div className="words">{words}</div>
            )}
            {p.canWrite && (
              <button className="more-button" aria-label="Rows, columns and more" onClick={() => p.onMenu(cell.id)}>
                <MoreIcon />
              </button>
            )}
          </div>
        );
      })}
      {p.canWrite && p.cells.length > 1 && (
        <p className="hint">On the board, drag a space to move it, or the handle on a line to resize.</p>
      )}
    </section>
  );
}

// Pressing these must not close the keyboard.
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** Writing on a phone: what is being written, and a way out. */
export function Composer(p: { field: Field; onField(f: Field): void; onDone(): void; children: ReactNode }) {
  return (
    <section className="panel" aria-label="Writing">
      <div className="composerbar">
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
        <button className="primary" onMouseDown={keepFocus} onClick={p.onDone}>
          Done
        </button>
      </div>
      {p.children}
    </section>
  );
}
