import { COLORS, type Color } from "./board";
import { GearIcon } from "./icons";
import type { Person } from "./live";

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
  onColor(c: Color): void;
  onWipe(): void;
  onSettings(): void;
}

// Reaching for a marker must not take the caret away from the board.
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** The ledge under the board: markers, eraser, who is here, settings. */
export function Tray(p: Props) {
  const shown = p.people.slice(0, 5);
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
          <button className="eraser" aria-label="Wipe the board" title="Wipe the board" onClick={p.onWipe}>
            <i />
          </button>
        </div>
      ) : (
        <span className="traynote">You can view this board</span>
      )}
      {p.hint && <span className="traynote">Click the board to write. Right-click to add a row or column.</span>}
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
    </>
  );
}
