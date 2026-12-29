import { useRef, useState } from "react";
import { api, type BoardInfo } from "./api";
import type { Doc } from "./board";
import { MAX_FILE, fromJSON, toJSON } from "./boardFile";
import { toPNG, toSVG } from "./picture";

function download(blob: Blob, file: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** A board name as a file name that every system accepts. */
const fileName = (name: string) =>
  name
    .replace(/[\p{C}\\/:*?"<>|]+/gu, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "") || "beyaztahta";

const KINDS = [
  { kind: "png", use: "A picture, for chats and slides" },
  { kind: "svg", use: "A picture that stays sharp at any size" },
  { kind: "json", use: "A backup you can import again" },
] as const;

/** Saves the board to a file. */
export function Export(p: { doc: Doc; name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async (kind: "svg" | "png" | "json") => {
    setError("");
    setBusy(true);
    try {
      let blob: Blob;
      if (kind === "json") blob = new Blob([toJSON(p.doc, p.name)], { type: "application/json" });
      else {
        const svg = await toSVG(p.doc, p.name);
        blob = kind === "svg" ? new Blob([svg], { type: "image/svg+xml" }) : await toPNG(svg);
      }
      download(blob, `${fileName(p.name)}.${kind}`);
    } catch {
      setError("The export didn’t work. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ul className="rows">
        {KINDS.map(({ kind, use }) => (
          <li key={kind}>
            <span className="who">
              {kind.toUpperCase()}
              <small>{use}</small>
            </span>
            <button disabled={busy} aria-label={`Export ${kind.toUpperCase()}`} onClick={() => save(kind)}>
              Export
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** Opens an exported JSON file as a new board. */
export function Import() {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const open = async (file: File) => {
    setError("");
    setBusy(true);
    try {
      if (file.size > MAX_FILE) throw new Error("Can’t import this file. It’s too big to be a board.");
      const { name, board, items } = fromJSON(await file.text());
      const short = Array.from(name.trim()).slice(0, 60).join("");
      const made = await api<BoardInfo>("POST", "/api/boards", { name: short || "Imported board", board, items });
      location.href = `/b/${made.id}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="import">
        <span>Or open a JSON export as a new board.</span>
        <button disabled={busy} onClick={() => picker.current!.click()}>
          Import JSON
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = ""; // so the same file can be picked again
          if (file) void open(file);
        }}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
