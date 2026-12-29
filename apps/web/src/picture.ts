import latin from "./fonts/caveat-brush-latin.woff2?url";
import latinExt from "./fonts/caveat-brush-latin-ext.woff2?url";
import { COLORS, H, W, place, type Doc, type Ink } from "./board";
import { layout, layoutNote, type Block } from "./fit";
import { NOTE, boxOf, drawing, sizeOf, tilt } from "./items";
import { drift, stroke, swipe } from "./Ink";
import { BIT, toBits } from "./marks";

// The board as a picture that needs nothing else: the handwriting is inside the
// file. Geometry, ink filter and colours all come from what the screen uses.

const FRAME = 12;
const PNG_SCALE = 2;
const BOLD = 0.042; // as in .ink .bold
const FONTS = "'Caveat Brush','Caveat Brush Ext','Comic Sans MS',cursive";

const escape = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|\p{Surrogate}/gu, "") // not allowed in XML
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

async function dataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("font");
  const font = await res.blob();
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(font);
  });
}

// Scripts whose letters join or reorder have to stay whole words. The rest go
// letter by letter, as on the board.
const JOINED =
  /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{M}\u200c\u200d]+/uy;

function* pieces(text: string): Generator<{ at: number; text: string }> {
  const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (let at = 0; at < text.length; ) {
    JOINED.lastIndex = at;
    const piece = JOINED.exec(text)?.[0] ?? letters.segment(text.slice(at))[Symbol.iterator]().next().value!.segment;
    yield { at, text: piece };
    at += piece.length;
  }
}

/** Has the browser wrap the text as it does on the board, then notes where each letter landed. */
function letters(ink: Ink, block: Block, seed: string, oneLine: boolean, paint: string): string {
  const box = document.createElement("div");
  box.className = "rulerbox";
  const page = document.createElement("div");
  page.className = "hand ruler";
  page.style.cssText = `font-size:${block.size}px;width:${block.w}px;white-space:${oneLine ? "pre" : "pre-wrap"};text-align:${block.align ?? "left"}`;
  const words = document.createTextNode(ink.text);
  const mark = document.createElement("span"); // no height, so its bottom is the baseline
  mark.style.display = "inline-block";
  box.append(page);
  document.body.append(box);
  try {
    page.append(mark);
    const top = page.getBoundingClientRect().top;
    const left = page.getBoundingClientRect().left;
    const baseline = mark.getBoundingClientRect().bottom - top;
    const lineHeight = page.getBoundingClientRect().height;
    page.replaceChildren(words);

    const sway = drift(ink.text, seed);
    // Offsets into the string count UTF-16 units, the drift counts characters.
    const nth = new Map<number, number>();
    let unit = 0;
    Array.from(ink.text).forEach((ch, i) => {
      nth.set(unit, i);
      unit += ch.length;
    });

    const spot = document.createRange();
    let out = "";
    const bits = toBits(ink.text.length, ink.marks);
    const strikes: { line: number; from: number; to: number }[] = [];
    let strike: (typeof strikes)[number] | undefined;
    for (const { at, text } of pieces(ink.text)) {
      if (!(bits[at] & BIT.s)) strike = undefined;
      if (!text.trim()) continue;
      spot.setStart(words, at);
      spot.setEnd(words, at + text.length);
      const r = spot.getBoundingClientRect();
      const line = Math.round((r.top + r.height / 2 - top) / lineHeight - 0.5);
      const { off, wet } = sway[nth.get(at) ?? 0];
      const x = (r.left - left).toFixed(1);
      const y = (line * lineHeight + baseline + off * block.size).toFixed(1);
      const ink = Math.min(1, wet).toFixed(2);
      const bold = bits[at] & BIT.b ? ` stroke="${paint}" stroke-width="${block.size * BOLD}" stroke-opacity="${ink}"` : "";
      const italic = bits[at] & BIT.i ? ` font-style="italic"` : "";
      out += `<tspan x="${x}" y="${y}" fill-opacity="${ink}"${bold}${italic}>${escape(text)}</tspan>`;
      if (bits[at] & BIT.s) {
        if (strike?.line !== line) strikes.push((strike = { line, from: r.left - left, to: 0 }));
        strike.to = r.right - left;
      }
    }
    const through = strikes.map(({ line, from, to }) => {
      const y = line * lineHeight + baseline - block.size * 0.27;
      return `<path stroke="${paint}" stroke-width="${block.size * 0.07}" d="${stroke(`${seed}${line}/${from}`, "h", from, y, to - from, block.size * 0.04)}"/>`;
    });
    return `<text font-size="${block.size}" fill="${paint}">${out}</text>${through.join("")}`;
  } finally {
    box.remove();
  }
}

export async function toSVG(doc: Doc, name: string): Promise<string> {
  const css = getComputedStyle(document.documentElement);
  const paint = Object.fromEntries(COLORS.map((c) => [c, css.getPropertyValue(`--${c}`).trim()]));
  const marker = new XMLSerializer().serializeToString(document.getElementById("marker")!);
  const { cells, lines } = place(doc.root);

  // The filter covers a share of what it is put on, so each group holds an
  // invisible box the size of the element on the board.
  const inked = (x: number, y: number, w: number, h: number, body: string) =>
    `<g transform="translate(${x} ${y})" filter="url(#marker)"><rect width="${w}" height="${h}" fill="none"/>${body}</g>`;
  const writing = (ink: Ink, b: Block, seed: string, oneLine: boolean) =>
    inked(
      b.x,
      b.y,
      b.w,
      b.h,
      letters(ink, b, seed, oneLine, paint[ink.color]),
    );

  const smudges = doc.smudges
    .map((s) => `<path opacity=".045" stroke="${paint[s.color]}" d="${swipe(`${s.x}/${s.y}`, s.x, s.y, s.w, s.h)}"/>`)
    .join("");
  const drawn = lines
    .map(({ line, rect }) => {
      const d =
        line.dir === "v"
          ? stroke(line.id, "v", line.pos, rect.y + 7, rect.h - 14)
          : stroke(line.id, "h", rect.x + 7, line.pos, rect.w - 14);
      return `<path stroke="${paint[line.color]}" d="${d}"/>`;
    })
    .join("");
  const written = cells
    .map(({ cell, rect }, i) => {
      const l = layout(cell, rect);
      let out = "";
      if (cell.title) {
        const y = l.title.y + l.title.h - 2;
        out += writing(cell.title, l.title, `${cell.id}t`, true);
        out += `<path transform="translate(${l.title.x} ${y})" stroke="${paint[cell.title.color]}" stroke-width="5.5" d="${stroke(cell.id, "h", l.underline.x + 2, 8, l.underline.w, 4)}"/>`;
      }
      if (cell.text) out += writing(cell.text, l.text, cell.id, false);
      if (!l.cut) return out;
      const { x, y, w, h } = rect;
      return `<clipPath id="cell${i}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath><g clip-path="url(#cell${i})">${out}</g>`;
    })
    .join("\n");

  const stuck = (doc.items ?? [])
    .map((i) => {
      const size = sizeOf(i);
      const turn = `translate(${i.x} ${i.y}) rotate(${tilt(i).toFixed(2)} ${size / 2} ${size / 2})`;
      const words = i.text ? writing(i.text, layoutNote(i.text.text), i.id, false) : "";
      return `<g transform="${turn}"><g transform="scale(${size / boxOf(i)})">${drawing(i)}</g>${words && `<g transform="scale(${size / NOTE})">${words}</g>`}</g>`;
    })
    .join("\n");

  const all = cells.map(({ cell }) => `${cell.title?.text ?? ""}${cell.text?.text ?? ""}`).concat((doc.items ?? []).map((i) => i.text?.text ?? "")).join("");
  const faces = [`@font-face{font-family:'Caveat Brush';src:url(${await dataUrl(latin)}) format('woff2')}`];
  if (/[^\u0000-\u00ff]/.test(all)) {
    faces.push(`@font-face{font-family:'Caveat Brush Ext';src:url(${await dataUrl(latinExt)}) format('woff2')}`);
  }

  const w = W + 2 * FRAME;
  const h = H + 2 * FRAME;
  const corners = [
    "",
    `translate(${w} 0) scale(-1 1)`,
    `translate(0 ${h}) scale(1 -1)`,
    `translate(${w} ${h}) scale(-1 -1)`,
  ]
    .map((t) => `<path transform="${t}" d="M0 26V9A9 9 0 0 1 9 0H26V26z" fill="url(#cap)"/>`)
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-FRAME} ${-FRAME} ${w} ${h}" width="${w}" height="${h}">
<title>${escape(name)}</title>
<defs>
<style>${faces.join("")}text{font-family:${FONTS};font-kerning:none;font-variant-ligatures:none}</style>
${marker}
<filter id="blur" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="11"/></filter>
<linearGradient id="alu" x2="0" y2="1"><stop stop-color="#eef1f2"/><stop offset=".02" stop-color="#cfd5d7"/><stop offset=".98" stop-color="#b9c1c4"/><stop offset="1" stop-color="#dfe4e5"/></linearGradient>
<linearGradient id="cap" x2="1" y2="1"><stop stop-color="#596267"/><stop offset="1" stop-color="#3a4246"/></linearGradient>
<clipPath id="board"><rect width="${W}" height="${H}"/></clipPath>
</defs>
<g transform="translate(${-FRAME} ${-FRAME})"><rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="9" fill="url(#alu)" stroke="#7d878b" stroke-width="2"/>${corners}</g>
<rect x="-1" y="-1" width="${W + 2}" height="${H + 2}" fill="${css.getPropertyValue("--board").trim()}" stroke="#6f797d" stroke-width="2"/>
<g clip-path="url(#board)" fill="none" stroke-linecap="round" stroke-linejoin="round">
<g filter="url(#blur)" stroke-width="44">${smudges}</g>
<g stroke-width="7">${lines.length ? inked(0, 0, W, H, drawn) : ""}</g>
${written}
${stuck}
</g>
</svg>
`;
}

export async function toPNG(svg: string): Promise<Blob> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth * PNG_SCALE;
  canvas.height = img.naturalHeight * PNG_SCALE;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("canvas");
  // Safari can paint a picture before the font inside it is ready. The first
  // painting starts the font, the second has it.
  pen.drawImage(img, 0, 0, canvas.width, canvas.height);
  await new Promise((r) => setTimeout(r, 150));
  pen.clearRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((done, fail) =>
    canvas.toBlob((b) => (b ? done(b) : fail(new Error("canvas"))), "image/png"),
  );
}
