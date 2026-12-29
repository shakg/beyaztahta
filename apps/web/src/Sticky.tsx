import { memo, useEffect, useRef, useState } from "react";
import { H, W } from "./board";
import { layoutNote } from "./fit";
import { Writing } from "./Ink";
import { NOTE, PAPERS, STICKERS, boxOf, drawing, nameOf, sizeOf, tilt, within, type Item, type Look } from "./items";

/** A sticker or an empty post-it. */
export const Picture = memo(function Picture({ kind, paper }: { kind: Look["kind"]; paper?: Look["paper"] }) {
  const look = { kind, paper } as Look;
  const box = boxOf(look);
  return (
    <svg
      className="picture"
      viewBox={`0 0 ${box} ${box}`}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: drawing(look) }}
    />
  );
});

/** An item as it lies on the board. It hangs straight while it is written on. */
export const Stuck = memo(function Stuck({ item, straight }: { item: Item; straight: boolean }) {
  const size = sizeOf(item);
  const l = item.kind === "note" && item.text ? layoutNote(item.text.text) : undefined;
  return (
    <div
      className="stuck"
      style={{ left: item.x, top: item.y, width: size, height: size, rotate: straight ? "none" : `${tilt(item).toFixed(2)}deg` }}
    >
      <Picture kind={item.kind} paper={item.paper} />
      {l && (
        <div className="zoomed" style={{ transform: `scale(${size / NOTE})` }}>
          <div className="block" style={{ left: l.x, top: l.y, width: l.w, height: l.h }}>
            <Writing text={item.text!.text} color={item.text!.color} marks={item.text!.marks} size={l.size} seed={item.id} />
          </div>
        </div>
      )}
    </div>
  );
});

/** Covers the board while something is held, ready to be stuck on. */
export function Stamp(p: { look: Look; scale: number; onStamp(x: number, y: number): void; onCancel(): void }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const { kind } = p.look;
  const size = sizeOf(p.look);
  const spot = (e: React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return within(p.look, (e.clientX - box.left) / p.scale - size / 2, (e.clientY - box.top) / p.scale - size / 2);
  };
  return (
    <div
      className="stamp"
      style={{ width: W * p.scale, height: H * p.scale }}
      onPointerMove={(e) => e.pointerType === "mouse" && setAt(spot(e))}
      onPointerLeave={() => setAt(undefined)}
      onClick={(e) => {
        const { x, y } = spot(e);
        p.onStamp(x, y);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        p.onCancel();
      }}
    >
      {at && (
        <div
          className="held"
          style={{ left: at.x * p.scale, top: at.y * p.scale, width: size * p.scale, height: size * p.scale }}
        >
          <Picture kind={kind} paper={p.look.paper} />
        </div>
      )}
    </div>
  );
}

/** Runs onEscape while mounted. */
export function useEscape(on: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && onEscape();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [on]);
}

/** The corner to pull for another size. by is how far it was pulled, on the screen. */
export function Corner(p: { onStart(): void; onPull(by: number): void; onEnd(): void; onCancel(): void }) {
  const from = useRef(0);
  const [pulling, setPulling] = useState(false);
  const stop = (then: () => void) => {
    if (!pulling) return;
    setPulling(false);
    then();
  };
  useEscape(pulling, () => stop(p.onCancel));
  return (
    <span
      className="pull"
      title="Drag to resize"
      onPointerDown={(e) => {
        e.stopPropagation(); // or it would move
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = e.clientX + e.clientY;
        setPulling(true);
        p.onStart();
      }}
      onPointerMove={(e) => pulling && p.onPull((e.clientX + e.clientY - from.current) / 2)}
      onPointerUp={() => stop(p.onEnd)}
      onPointerCancel={() => stop(p.onCancel)}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

const NOTES: Look[] = PAPERS.map((paper) => ({ kind: "note", paper }));
const ALL: Look[] = STICKERS.map((kind) => ({ kind }));

/** The pad of post-its and the sheet of stickers to pick from. */
export function Sheet(p: { onPick(l: Look): void }) {
  const row = (label: string, looks: Look[]) => (
    <div className="looks" role="group" aria-label={label}>
      {looks.map((l) => (
        <button key={nameOf(l)} role="menuitem" aria-label={nameOf(l)} title={nameOf(l)} onClick={() => p.onPick(l)}>
          <Picture kind={l.kind} paper={l.paper} />
        </button>
      ))}
    </div>
  );
  return (
    <>
      {row("Post-its", NOTES)}
      {row("Stickers", ALL)}
    </>
  );
}
