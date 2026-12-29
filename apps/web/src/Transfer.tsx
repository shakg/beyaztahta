import { useRef, useState } from "react";
import { isEmpty, place, type Doc, type Node } from "./board";
import { MAX_FILE, fromJSON, toJSON, type PlainNode } from "./boardFile";
import { layout } from "./fit";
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

const fits = (root: PlainNode) => place(root as Node).cells.every((c) => layout(c.cell, c.rect).fits);

/** The part of settings that saves the board to a file and loads one. */
export function Transfer(p: { doc: Doc; name: string; onImport?(root: PlainNode): void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState<{ root: PlainNode; file: string; fits: boolean }>();
  const blank = !p.doc.root.dir && isEmpty(p.doc.root);

  const save = async (kind: "svg" | "png" | "json") => {
    setError("");
    setBusy(true);
    try {
      let blob: Blob;
      if (kind === "json") blob = new Blob([toJSON(p.doc.root, p.name)], { type: "application/json" });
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

  const open = async (file: File) => {
    setError("");
    setWaiting(undefined);
    try {
      if (file.size > MAX_FILE) throw new Error("Can’t import this file. It’s too big to be a board.");
      const root = fromJSON(await file.text()).board;
      const ok = fits(root);
      if (blank && ok) p.onImport?.(root);
      else setWaiting({ root, file: file.name, fits: ok });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section aria-label="Export and import">
      <h3>Export and import</h3>
      <div className="transfer">
        {(["png", "svg", "json"] as const).map((kind) => (
          <button key={kind} disabled={busy} aria-label={`Export ${kind.toUpperCase()}`} onClick={() => save(kind)}>
            {kind.toUpperCase()}
          </button>
        ))}
        {p.onImport && (
          <button disabled={busy} onClick={() => picker.current!.click()}>
            Import JSON
          </button>
        )}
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
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {waiting && p.onImport && (
        <div role="alert">
          <p>
            {blank ? "Import" : "Replace this board with"} <b>{waiting.file}</b>?{" "}
            {!blank && "Everything on it goes, for everyone who shares it. "}
            {!waiting.fits && "Some writing in the file is too long for its space and will spill over."}
          </p>
          <div className="buttons">
            <button onClick={() => setWaiting(undefined)}>Cancel</button>
            <button className="primary" onClick={() => p.onImport!(waiting.root)}>
              {blank ? "Import" : "Replace board"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
