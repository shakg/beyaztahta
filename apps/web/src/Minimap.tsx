import { memo, useLayoutEffect, useRef, type RefObject } from "react";
import { H, W, type Cell, type Ink, type Placed, type Rect } from "./board";
import { layout, layoutNote, type Block } from "./fit";
import { NOTE, sizeOf, type Item } from "./items";
import { Picture } from "./Sticky";

// Plain text and boxes, without the ink filter or a node per letter: it is too small to tell.

function Words({ ink, block }: { ink: Ink; block: Block }) {
  return (
    <div
      className={`hand block words ${ink.color}`}
      style={{ left: block.x, top: block.y, width: block.w, height: block.h, fontSize: block.size, textAlign: block.align }}
    >
      {ink.text}
    </div>
  );
}

const Space = memo(
  function Space({ cell, rect }: { cell: Cell; rect: Rect }) {
    const l = layout(cell, rect);
    return (
      <>
        {cell.title && <Words ink={cell.title} block={l.title} />}
        {cell.text && <Words ink={cell.text} block={l.text} />}
      </>
    );
  },
  (a, b) =>
    a.cell === b.cell && a.rect.x === b.rect.x && a.rect.y === b.rect.y && a.rect.w === b.rect.w && a.rect.h === b.rect.h,
);

const Thing = memo(function Thing({ item }: { item: Item }) {
  const size = sizeOf(item);
  return (
    <div className="block" style={{ left: item.x, top: item.y, width: size, height: size }}>
      <Picture kind={item.kind} paper={item.paper} />
      {item.kind === "note" && item.text && (
        <div className="zoomed" style={{ transform: `scale(${size / NOTE})` }}>
          <Words ink={item.text} block={layoutNote(item.text.text)} />
        </div>
      )}
    </div>
  );
});

const THICK = 9;

/** The whole board, small. The lens is the part on show: drag it, or tap where to go. */
export function Minimap(p: { pane: RefObject<HTMLDivElement | null>; view?: Placed; items?: Item[] }) {
  /** Larger than the map, so that a finger finds it. */
  const area = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLDivElement>(null);
  const whole = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLDivElement>(null);
  /** How far into the lens it was grabbed. */
  const grab = useRef<{ x: number; y: number }>(undefined);

  // Straight to the page, not through the state: this runs for every frame of a swipe.
  useLayoutEffect(() => {
    const pane = p.pane.current!;
    const follow = () => {
      const { scrollLeft, scrollTop, scrollWidth, scrollHeight, clientWidth, clientHeight } = pane;
      if (!scrollWidth || !scrollHeight) return;
      lens.current!.style.left = `${(scrollLeft / scrollWidth) * 100}%`;
      lens.current!.style.top = `${(scrollTop / scrollHeight) * 100}%`;
      lens.current!.style.height = `${(clientHeight / scrollHeight) * 100}%`;
      lens.current!.style.width = `${(clientWidth / scrollWidth) * 100}%`;
      area.current!.ariaValueNow = String(Math.round((scrollLeft / Math.max(1, scrollWidth - clientWidth)) * 100));
    };
    const fit = () => {
      whole.current!.style.transform = `scale(${map.current!.clientWidth / W})`;
      follow();
    };
    fit();
    // Or the browser takes a drag here for a fling, and ignores the next tap to stop it.
    const mine = (e: TouchEvent) => e.preventDefault();
    area.current!.addEventListener("touchmove", mine, { passive: false });
    pane.addEventListener("scroll", follow, { passive: true });
    const watch = new ResizeObserver(fit);
    watch.observe(map.current!);
    watch.observe(pane);
    watch.observe(pane.firstElementChild!);
    return () => {
      pane.removeEventListener("scroll", follow);
      watch.disconnect();
    };
  }, []);

  const go = (x: number, y: number) => {
    const box = map.current!.getBoundingClientRect();
    const pane = p.pane.current!;
    const { x: gx, y: gy } = grab.current!;
    pane.scrollLeft = ((x - box.left - gx) / box.width) * pane.scrollWidth;
    pane.scrollTop = ((y - box.top - gy) / box.height) * pane.scrollHeight;
  };

  return (
    <div
      ref={area}
      className="minimap"
      role="slider"
      tabIndex={0}
      aria-label="Part of the board on show"
      aria-valuemin={0}
      aria-valuemax={100}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const box = lens.current!.getBoundingClientRect();
        const { clientX: x, clientY: y } = e;
        const inside = x >= box.left && x <= box.right;
        grab.current = { x: inside ? x - box.left : box.width / 2, y: y - box.top };
        if (y < box.top || y > box.bottom) grab.current.y = box.height / 2;
        go(x, y);
      }}
      onPointerMove={(e) => grab.current !== undefined && go(e.clientX, e.clientY)}
      onPointerUp={() => (grab.current = undefined)}
      onPointerCancel={() => (grab.current = undefined)}
      onKeyDown={(e) => {
        const by = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key];
        if (!by) return;
        e.preventDefault();
        p.pane.current!.scrollBy(by[0], by[1]);
      }}
    >
      <div ref={map} className="map">
        <div ref={whole} className="whole" style={{ width: W, height: H }} aria-hidden="true">
          {p.view?.lines.map(({ line, rect }) => (
            <i
              key={line.id}
              className={line.color}
              style={
                line.dir === "v"
                  ? { left: line.pos - THICK / 2, top: rect.y, width: THICK, height: rect.h }
                  : { left: rect.x, top: line.pos - THICK / 2, width: rect.w, height: THICK }
              }
            />
          ))}
          {p.view?.cells.map(({ cell, rect }) => <Space key={cell.id} cell={cell} rect={rect} />)}
          {p.items?.map((i) => <Thing key={i.id} item={i} />)}
        </div>
        <div ref={lens} className="lens" />
      </div>
    </div>
  );
}
