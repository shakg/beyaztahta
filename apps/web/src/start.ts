import type { Session } from "./api";
import type { Doc } from "./board";
import type { Role } from "./live";

interface Start {
  session: Session;
  board?: { id: string; name: string; role: Role; doc: Doc };
}

/** What the server put in the page to save the first round trips. The dev server doesn't. */
const start = JSON.parse(document.getElementById("start")?.textContent ?? "null") as Start | null;

let session = start?.session;

/** The session that came with the page. Only once, because it gets old. */
export function firstSession(): Session | undefined {
  const s = session;
  session = undefined;
  return s;
}

/** The board as it was when the page was sent, to show until the live one arrives. */
export const firstBoard = (id: string) => (start?.board?.id === id ? start.board : undefined);
