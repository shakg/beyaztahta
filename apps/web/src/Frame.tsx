import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { H, W } from "./board";

const EDGE = 9; // width of the aluminium frame on screen

/** The board on the wall. It always fits the screen whole, so there is nothing to scroll. */
export function Frame(p: { surface: ReactNode; overlay?: (scale: number) => ReactNode; tray: ReactNode }) {
  const room = useRef<HTMLDivElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);

  useLayoutEffect(() => {
    const fit = () => {
      if (!room.current || !tray.current) return;
      const w = room.current.clientWidth - 2 * EDGE;
      const h = room.current.clientHeight - 2 * EDGE - tray.current.offsetHeight;
      setScale(Math.max(0.05, Math.min(w / W, h / H)));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(room.current!);
    watch.observe(tray.current!);
    return () => watch.disconnect();
  }, []);

  const w = W * scale;
  const h = H * scale;
  return (
    <div className="wall" ref={room}>
      <div className="mount" style={{ width: w + 2 * EDGE }}>
        <div className="frame" style={{ width: w + 2 * EDGE, height: h + 2 * EDGE, padding: EDGE }}>
          <i className="corner" />
          <i className="corner" />
          <i className="corner" />
          <i className="corner" />
          <div className="glass" style={{ width: w, height: h }}>
            <div
              className="surface"
              style={{ width: W, height: H, transform: `scale(${scale})` }}
              // Pressing beside the text being written keeps it open.
              onMouseDown={(e) => !(e.target instanceof HTMLTextAreaElement) && e.preventDefault()}
            >
              {p.surface}
            </div>
            <div className="shine" />
            {scale > 0 && p.overlay && <div className="overlay">{p.overlay(scale)}</div>}
          </div>
        </div>
        <div className="tray" ref={tray}>
          {p.tray}
        </div>
      </div>
    </div>
  );
}
