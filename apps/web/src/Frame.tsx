import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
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

/** How many times wider than the screen the board is on phones held upright. */
const NEAR = 3;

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

/** The board on the wall. It fits the screen whole, except on phones held upright: those show a part and swipe. */
export function Frame(p: {
  surface: ReactNode;
  overlay?: (scale: number) => ReactNode;
  tray: ReactNode;
  /** On phones: the space being written in. The rest of the board moves out of view meanwhile. */
  focus?: Focus;
  /** Show the board larger than would fit, and swipe for the rest. */
  near?: boolean;
  /** What scrolls then. */
  pane?: RefObject<HTMLDivElement | null>;
}) {
  const own = useRef<HTMLDivElement>(null);
  const pane = p.pane ?? own;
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
  const near = p.near && !p.focus;
  const { scale, x, y } =
    p.focus && room.h > 0
      ? aim(p.focus, room.w, room.h, whole)
      : { scale: near ? Math.max(whole, (NEAR * room.w) / W) : whole, x: 0, y: 0 };
  const cropped = p.focus || near;
  const w = cropped ? Math.min(room.w, W * scale) : W * scale;
  const h = cropped ? Math.min(room.h, H * scale) : H * scale;

  // Zooming in on a space and back must not lose the place. Both are in board units.
  const corner = useRef({ x: 0, y: 0 });
  /** Where the pane was last put. It may be short of the corner while the tray and minimap still change size. */
  const put = useRef({ x: 0, y: 0 });
  const visited = useRef<Rect>(undefined);
  if (p.focus) visited.current = p.focus.rect;
  useLayoutEffect(() => {
    if (!near || room.w <= 0) return;
    const r = visited.current;
    visited.current = undefined;
    /** Stays where it was, unless that shows less than half of the space just left. */
    const back = (was: number, seen: number, from: number, size: number) =>
      Math.min(from + size, was + seen) - Math.max(from, was) < Math.min(size, seen) / 2 ? from : was;
    if (r) {
      corner.current = {
        x: back(corner.current.x, w / scale, r.x, r.w),
        y: back(corner.current.y, h / scale, r.y, r.h),
      };
    }
    const el = pane.current!;
    el.scrollTo(corner.current.x * scale, corner.current.y * scale);
    put.current = { x: el.scrollLeft, y: el.scrollTop };
  }, [near, scale, w, h]);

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
              ref={pane}
              className={`pane${near ? " near" : ""}`}
              onScroll={(e) => {
                const { scrollLeft, scrollTop } = e.currentTarget;
                if (scrollLeft === put.current.x && scrollTop === put.current.y) return;
                put.current = { x: -1, y: -1 };
                if (near) corner.current = { x: scrollLeft / scale, y: scrollTop / scale };
              }}
            >
              <div className="all" style={{ width: near ? W * scale : w, height: near ? H * scale : h }}>
                <div
                  className="surface"
                  style={{ width: W, height: H, transform: `translate(${-x * scale}px, ${-y * scale}px) scale(${scale})` }}
                  // Pressing beside the text being written keeps it open.
                  onMouseDown={(e) => !(e.target instanceof HTMLTextAreaElement) && e.preventDefault()}
                >
                  {p.surface}
                </div>
                <div className="shine" style={{ width: w, height: h }} />
                {room.w > 0 && p.overlay && (
                  <div className="overlay" style={{ left: -x * scale, top: -y * scale }}>
                    {p.overlay(scale)}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="tray" ref={tray}>
          {p.tray}
        </div>
      </div>
    </div>
  );
}
