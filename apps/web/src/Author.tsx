import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Cell, Field } from "./board";

export const HOVER = 3000; // ms the mouse stays on some writing before its author shows

/** Names by user id. A deleted account has none. */
const names = new Map<string, string | undefined>();

/** Who wrote a cell, one field of it, or a post-it. */
export const authors = (c: Pick<Cell, "title" | "text">, field?: Field): string[] => [
  ...new Set([field !== "text" && c.title, field !== "title" && c.text].flatMap((i) => (i ? (i.by ?? [""]) : []))),
];

/** Says who wrote something, once their names are known. */
export function WrittenBy(p: { board: string; by: string[]; me: string }) {
  const [failed, setFailed] = useState(false);
  const [, redraw] = useState(0);
  const people = p.by.filter((id) => id !== "");
  const missing = people.filter((id) => id !== p.me && !names.has(id)).join();
  useEffect(() => {
    if (!missing) return;
    let gone = false;
    api<Record<string, string>>("GET", `/api/boards/${p.board}/authors`).then(
      (found) => {
        for (const id of missing.split(",")) names.set(id, found[id]);
        if (!gone) redraw((n) => n + 1);
      },
      () => !gone && setFailed(true),
    );
    return () => void (gone = true);
  }, [missing, p.board]);

  if (missing) return failed ? "Couldn’t load who wrote this" : "Written by …";
  if (people.length === 0) return "No record of who wrote this";
  const list = people.map((id) => (id === p.me ? "you" : (names.get(id) ?? "a deleted account")));
  const all = new Intl.ListFormat("en").format(list);
  return `Written by ${all}${people.length < p.by.length ? ", and earlier by someone not recorded" : ""}`;
}

/** The label next to the mouse, kept on the screen. */
export function AuthorLabel(p: { x: number; y: number; board: string; by: string[]; me: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: p.x, top: p.y });
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => {
      const room = el.parentElement!;
      const below = p.y + 20;
      const left = Math.max(8, Math.min(p.x + 10, room.clientWidth - el.offsetWidth - 8));
      setAt({ left, top: below + el.offsetHeight + 8 > room.clientHeight ? p.y - el.offsetHeight - 12 : below });
    };
    const seen = new ResizeObserver(fit); // it grows when the names arrive
    seen.observe(el);
    fit();
    return () => seen.disconnect();
  }, [p.x, p.y]);
  return (
    <div ref={ref} className="author" role="status" style={at}>
      <WrittenBy board={p.board} by={p.by} me={p.me} />
    </div>
  );
}
