import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { H, W, type Rect } from "./board";

const EDGE = 9; // width of the aluminium frame on screen

/** What to zoom in on, in board units. */
export interface Focus {
  rect: Rect;
  /** The size of the writing, to bring it to a readable size. Without it, all of rect is shown. */
  size?: number;
  /** The most to zoom in when there is no size. */
  most?: number;
  /** The caret, which has to stay in sight. */
  caret?: Rect;
}

// The smallest and largest that zoomed writing gets, in pixels.
const READABLE = 18;
const LARGE = 27;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

/** Which part of the board to show in a window of w by h pixels. */
function aim(f: Focus, w: number, h: number, whole: number) {
  const fill = Math.min(w / f.rect.w, h / f.rect.h);
  const scale = Math.max(whole, f.size ? clamp(fill, READABLE / f.size, LARGE / f.size) : Math.min(fill, f.most ?? 1));
  // Starts at the edge of the space, and follows the caret once that would leave the window.
  const start = (from: number, seen: number, end: number, full: number) =>
    clamp(Math.max(from, end - seen), 0, Math.max(0, full - seen));
  const c = f.caret;
  return {
    scale,
    x: start(f.rect.x, w / scale, c ? c.x + c.w + 24 : 0, W),
    y: start(f.rect.y, h / scale, c ? c.y + c.h + 12 : 0, H),
  };
}

/** The board on the wall. It always fits the screen whole, so there is nothing to scroll. */
export function Frame(p: {
  surface: ReactNode;
  overlay?: (scale: number) => ReactNode;
  tray: ReactNode;
  /** On phones: the space being written in. The rest of the board moves out of view meanwhile. */
  focus?: Focus;
}) {
  const wall = useRef<HTMLDivElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const fit = () => {
      if (!wall.current || !tray.current) return;
      const w = wall.current.clientWidth - 2 * EDGE;
      const h = wall.current.clientHeight - 2 * EDGE - tray.current.offsetHeight;
      setRoom((was) => (was.w === w && was.h === h ? was : { w, h }));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(wall.current!);
    watch.observe(tray.current!);
    return () => watch.disconnect();
  }, []);

  const whole = Math.max(0.05, Math.min(room.w / W, room.h / H));
  const { scale, x, y } = p.focus && room.h > 0 ? aim(p.focus, room.w, room.h, whole) : { scale: whole, x: 0, y: 0 };
  const w = p.focus ? Math.min(room.w, W * scale) : W * scale;
  const h = p.focus ? Math.min(room.h, H * scale) : H * scale;
  return (
    <div className="wall" ref={wall}>
      <div className="mount" style={{ width: w + 2 * EDGE }}>
        <div className="frame" style={{ width: w + 2 * EDGE, height: h + 2 * EDGE, padding: EDGE }}>
          <i className="corner" />
          <i className="corner" />
          <i className="corner" />
          <i className="corner" />
          <div className="glass" style={{ width: w, height: h }}>
            <div
              className="surface"
              style={{ width: W, height: H, transform: `translate(${-x * scale}px, ${-y * scale}px) scale(${scale})` }}
              // Pressing beside the text being written keeps it open.
              onMouseDown={(e) => !(e.target instanceof HTMLTextAreaElement) && e.preventDefault()}
            >
              {p.surface}
            </div>
            <div className="shine" />
            {room.w > 0 && p.overlay && (
              <div className="overlay" style={{ left: -x * scale, top: -y * scale }}>
                {p.overlay(scale)}
              </div>
            )}
          </div>
        </div>
        <div className="tray" ref={tray}>
          {p.tray}
        </div>
      </div>
    </div>
  );
}
