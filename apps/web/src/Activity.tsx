import { useEffect, useState } from "react";
import { api } from "./api";

interface Entry {
  id: string;
  name: string;
  at: number;
  kind: string;
  before: string;
  after: string;
}
interface Page {
  entries: Entry[];
  /** Where the older entries start, if there are any. */
  next: string;
}

const DID: Record<string, string> = {
  stick: "added",
  peel: "removed",
  eraseCell: "erased a space",
  deleteCell: "deleted a space",
  wipe: "wiped the board",
  template: "replaced the board with a template",
  undo: "brought back",
};

/** The part that differs between two texts, in whole words. */
function changed(before: string, after: string): [string, string] {
  const a = before.split(/(\s+)/);
  const b = after.split(/(\s+)/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const part = (words: string[]) => words.slice(start, words.length - end).join("").trim();
  return [part(a), part(b)];
}

function describe(e: Entry): { did: string; gone: string; added: string } {
  if (e.kind !== "write") return { did: DID[e.kind] ?? "changed the board", gone: e.before, added: e.after };
  const [gone, added] = changed(e.before, e.after);
  const did = gone && added ? "changed" : gone ? "erased" : added ? "wrote" : "changed the spacing";
  return { did, gone, added };
}

function day(at: number): string {
  const date = new Date(at);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" });
}

export function Activity(p: { path: string }) {
  const [entries, setEntries] = useState<Entry[]>();
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = async (before = "") => {
    setLoading(true);
    setError("");
    try {
      const page = await api<Page>("GET", `${p.path}/activity${before && `?before=${before}`}`);
      setEntries((old = []) => {
        const have = new Set(old.map((e) => e.id));
        return before ? [...old, ...page.entries.filter((e) => !have.has(e.id))] : page.entries;
      });
      setNext(page.next);
    } catch (e) {
      setError((e as Error).message);
    }
    setLoading(false);
  };
  useEffect(() => void load(), [p.path]);

  const days: [string, Entry[]][] = [];
  for (const e of entries ?? []) {
    const name = day(e.at);
    if (days.at(-1)?.[0] !== name) days.push([name, []]);
    days.at(-1)![1].push(e);
  }

  return (
    <>
      <p className="fine">Who wrote and erased what in the last 30 days. Only you can see this.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {entries?.length === 0 && <p>Nothing yet.</p>}
      {days.map(([name, list]) => (
        <section key={name}>
          <h3>{name}</h3>
          <ul className="rows activity">
            {list.map((e) => {
              const { did, gone, added } = describe(e);
              return (
                <li key={e.id}>
                  <time dateTime={new Date(e.at).toISOString()}>
                    {new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </time>
                  <div className="who">
                    <b>{e.name}</b> {did}
                    {gone && <del>{gone}</del>}
                    {gone && added && <span className="to">to</span>}
                    {added && <ins>{added}</ins>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {next && (
        <button className="older" disabled={loading} onClick={() => load(next)}>
          Show older
        </button>
      )}
    </>
  );
}
