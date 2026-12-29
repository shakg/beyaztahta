import { useCallback, useEffect, useRef, useState } from "react";
import { replace, reuse, withInk, type Color, type Dir, type Doc, type Field, type Ink, type Mark, type Side, type Style } from "./board";
import type { PlainNode } from "./boardFile";
import { within, type Item, type Look } from "./items";
import { firstBoard } from "./start";

export type Role = "owner" | "editor" | "viewer";

export interface Person {
  conn: string;
  name: string;
  writing: string;
}

export type Op =
  | { t: "focus"; id: string }
  | { t: "split"; id: string; dir: Dir; color: Color }
  | { t: "write"; id: string; field: Field; text: string; color: Color; marks?: Mark[] }
  | { t: "style"; id: string; style: Style } // no id: every space
  | { t: "template"; board: PlainNode; replace: boolean }
  | { t: "move"; id: string; pos: number }
  | { t: "place"; id: string; to: string; side: Side }
  | ({ t: "stick"; id: string; x: number; y: number } & Look)
  | { t: "shift"; id: string; x: number; y: number }
  | { t: "resize"; id: string; size: number; x: number; y: number }
  | { t: "eraseLine" | "eraseCell" | "deleteCell" | "peel"; id: string }
  | { t: "wipe" | "undo" };

export interface Refusal {
  op: string;
  id: string;
  message: string;
}

type Message =
  | { t: "hello"; conn: string; role: Role; name: string }
  | { t: "state"; doc: Doc }
  | { t: "ink"; id: string; field: Field; ink: Ink | null }
  | { t: "people"; people: Person[] }
  | { t: "undoable"; op: string }
  | ({ t: "refused" } & Refusal);

interface Handlers {
  onRefused(r: Refusal): void;
  onUndoable(op: string): void;
  /** Runs each time the connection is up, the first time and after a drop. */
  onOpen(): void;
}

const NO_ACCESS = 4403;

const write = (d: Doc, id: string, field: Field, ink?: Ink): Doc => ({
  ...d,
  root: replace(d.root, id, (n) => (n.dir ? n : withInk(n, field, ink))),
  items: d.items?.some((i) => i.id === id)
    ? d.items.map((i) => (i.id === id ? { ...i, text: ink?.text.trim() ? ink : undefined } : i))
    : d.items,
});

const shift = (d: Doc, id: string, x: number, y: number): Doc => {
  const item = d.items?.find((i) => i.id === id);
  return item ? { ...d, items: [...d.items!.filter((i) => i !== item), { ...item, ...within(item, x, y) }] } : d;
};

/** Keeps one board in step with the server, reconnecting whenever the line drops. */
export function useLive(boardId: string, handlers: Handlers) {
  const [doc, setDoc] = useState(() => firstBoard(boardId)?.doc);
  const [me, setMe] = useState<{ conn: string; role: Role; name: string } | undefined>(() => {
    const b = firstBoard(boardId);
    return b && { conn: "", role: b.role, name: b.name };
  });
  const [people, setPeople] = useState<Person[]>([]);
  const [status, setStatus] = useState<"opening" | "open" | "connecting" | "denied">("opening");
  const socket = useRef<WebSocket>(undefined);
  const saved = useRef(doc);
  const on = useRef(handlers);
  on.current = handlers;

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let wait = 500;
    let first = true;

    const connect = () => {
      timer = 0;
      const url = new URL(`/api/boards/${boardId}/live`, location.href);
      url.search = "patches"; // send only the writing that changed, where possible
      if (first) url.search += "&opened"; // the server remembers which board was opened last
      first = false;
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(url);
      socket.current = ws;

      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as Message;
        switch (m.t) {
          case "hello":
            wait = 500;
            setMe(m);
            setStatus((was) => {
              if (was !== "open") queueMicrotask(() => on.current.onOpen());
              return "open";
            });
            break;
          case "state":
            saved.current = reuse(saved.current, m.doc);
            setDoc(saved.current);
            break;
          case "ink":
            if (!saved.current) break;
            saved.current = write(saved.current, m.id, m.field, m.ink ?? undefined);
            setDoc(saved.current);
            break;
          case "people":
            setPeople(m.people);
            break;
          case "undoable":
            on.current.onUndoable(m.op);
            break;
          case "refused":
            setDoc(saved.current); // drop what we assumed would work
            on.current.onRefused(m);
        }
      };
      ws.onclose = async (e) => {
        if (stopped) return;
        socket.current = undefined;
        setPeople([]);
        if (e.code === NO_ACCESS) {
          setStatus("denied");
          return;
        }
        setStatus("connecting");
        // A signed-out browser gets no close code, so ask.
        const res = await fetch(`/api/boards/${boardId}`).catch(() => undefined);
        if (stopped) return;
        if (res?.status === 401) {
          location.reload();
          return;
        }
        timer = window.setTimeout(connect, wait);
        wait = Math.min(wait * 2, 8000);
      };
    };
    connect();
    // A phone that wakes up shouldn't sit out the rest of the wait.
    const hurry = () => {
      if (!timer || document.visibilityState !== "visible") return;
      clearTimeout(timer);
      wait = 500;
      connect();
    };
    addEventListener("online", hurry);
    document.addEventListener("visibilitychange", hurry);
    return () => {
      stopped = true;
      removeEventListener("online", hurry);
      document.removeEventListener("visibilitychange", hurry);
      clearTimeout(timer);
      socket.current?.close();
    };
  }, [boardId]);

  const send = useCallback((op: Op) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify(op));
    if (op.t === "write") {
      // Show our own ink without waiting for the round trip.
      setDoc((d) => d && write(d, op.id, op.field, { text: op.text, color: op.color, marks: op.marks }));
    } else if (op.t === "stick") {
      const { t, ...item } = op;
      setDoc((d) => d && { ...d, items: [...(d.items ?? []), item as Item] });
    } else if (op.t === "resize") {
      const { id, size, x, y } = op;
      setDoc((d) => d && { ...d, items: d.items?.map((i) => (i.id === id ? { ...i, size, x, y } : i)) });
    } else if (op.t === "shift") {
      setDoc((d) => d && shift(d, op.id, op.x, op.y));
    } else if (op.t === "style" && op.id) {
      setDoc((d) => d && { ...d, root: replace(d.root, op.id, (n) => (n.dir ? n : { ...n, style: op.style })) });
    } else if (op.t === "move") {
      setDoc((d) => d && { ...d, root: replace(d.root, op.id, (n) => (n.dir ? { ...n, pos: op.pos } : n)) });
    }
  }, []);

  return { doc, me, people, status, send };
}
